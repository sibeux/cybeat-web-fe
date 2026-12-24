import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import type { Song } from '../types/song.types'
import { albumApi } from '../api/album.api'
import { logger } from '@/core/infrastructure/logger'
import { useAuthStore } from '@/features/auth'

export interface PlaybackAlbum {
  type: string
  id: number
}

// Helper to resolve cover for Media Session API
const resolveCoverUrl = (cover: string | null) => {
  if (!cover) return 'https://cybeat.sibeux.my.id/assets/images/placeholder_cover_music.png' // Fallback
  if (cover.startsWith('http') || cover.startsWith('data:')) return cover
  if (cover.includes('cover_url=cdncloudflare/')) {
    const match = cover.match(/cover_url=cdncloudflare\/(.*)/);
    if (match && match[1]) return `https://cdn.sibeux.my.id/${match[1]}`;
  }
  return `https://${cover}`
}

export const usePlayerStore = defineStore('player', () => {
  // === Audio Native Instance ===
  const audio = new Audio()

  // === State ===
  const currentSong = ref<Song | null>(null)
  const currentAlbum = ref<PlaybackAlbum | null>(null)
  const playlist = ref<Song[]>([])
  const shuffledPlaylist = ref<Song[]>([])
  const queueIds = ref<number[]>([])
  const shuffledQueueIds = ref<number[]>([])
  const queueContextKey = ref<string | null>(null)
  const songCache = new Map<number, Song>()
  const PREFETCH_BATCH_SIZE = 25
  const PREFETCH_THRESHOLD = 5
  let queueIdsAbortController: AbortController | null = null
  let prefetchAbortController: AbortController | null = null
  let resolveRequestId = 0
  
  const repeatMode = ref<number>(0) // 0: None, 1: All, 2: One
  const isShuffle = ref<boolean>(false)
  const isPlaying = ref(false)
  
  // New playback state
  const currentTime = ref(0)
  const duration = ref(0)
  const bufferedTime = ref(0)
  const isLoadingStream = ref(false)
  
  const getCookie = (name: string) => {
    const value = `; ${document.cookie}`
    const parts = value.split(`; ${name}=`)
    if (parts.length === 2) return parts.pop()?.split(';').shift()
    return null
  }
  
  const setCookie = (name: string, value: string, days = 365) => {
    const d = new Date()
    d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000))
    const expires = `expires=${d.toUTCString()}`
    document.cookie = `${name}=${value};${expires};path=/`
  }
  
  // Perceptual (cubic) volume curve: human hearing is logarithmic, so linear audio.volume
  // sounds way too loud at 1%-10%. Cubic taper gives ultra-fine whisper-quiet control.
  const clampVolume = (vol: number) => Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 1))
  const toPerceptualVolume = (vol: number) => {
    const v = clampVolume(vol)
    return v <= 0 ? 0 : Math.pow(v, 3)
  }

  const initialVolume = getCookie('cybeat_volume') !== null ? clampVolume(Number(getCookie('cybeat_volume'))) : 1
  const volume = ref(initialVolume)
  const lastNonZeroVolume = ref(initialVolume > 0 ? initialVolume : 0.5)
  audio.volume = toPerceptualVolume(volume.value)

  const codecData = ref<{ bits_per_raw_sample: string, sample_rate: string, bit_rate: string, codec_name: string, music_quality: string } | null>(null)
  const dominantColor = ref<{ bg_color: string, text_color: string } | null>(null)

  const activePlaylist = computed(() => isShuffle.value ? shuffledPlaylist.value : playlist.value)
  const isIdQueueActive = computed(() => queueIds.value.length > 0)
  const activeQueueIds = computed(() => isShuffle.value ? shuffledQueueIds.value : queueIds.value)

  const cacheSongs = (items: Song[]) => {
    for (const item of items) {
      if (item && item.id_music) {
        songCache.set(item.id_music, item)
      }
    }
  }

  const getAlbumContextKey = (album: PlaybackAlbum | null) =>
    album && album.type && album.id > 0 ? `${album.type}:${album.id}` : null

  const supportsV2IdQueue = (album: PlaybackAlbum | null) =>
    Boolean(album && ['category', 'playlist', 'album'].includes(album.type) && album.id > 0)

  const collectUpcomingIds = (currentId: number, count: number): number[] => {
    const list = activeQueueIds.value
    if (list.length === 0) return []
    const startIdx = list.indexOf(currentId)
    if (startIdx === -1) return []

    const upcoming: number[] = []
    const maxSteps = Math.min(count, list.length - 1)
    let i = startIdx
    for (let step = 0; step < maxSteps; step++) {
      i++
      if (i >= list.length) {
        if (repeatMode.value === 1 || repeatMode.value === 2) {
          i = 0
        } else {
          break
        }
      }
      if (i === startIdx) break
      upcoming.push(list[i])
    }
    return upcoming
  }

  const prefetchUpcomingMetadata = async (currentId: number) => {
    if (!isIdQueueActive.value) return
    const windowIds = collectUpcomingIds(currentId, PREFETCH_BATCH_SIZE)
    if (windowIds.length === 0) return

    // Only prefetch if fewer than PREFETCH_THRESHOLD immediate tracks are cached
    const nearWindow = windowIds.slice(0, PREFETCH_THRESHOLD)
    const missingNear = nearWindow.some(id => !songCache.has(id))
    const missingIds = windowIds.filter(id => !songCache.has(id))
    if (missingIds.length === 0) return
    if (!missingNear && missingIds.length < PREFETCH_BATCH_SIZE) return

    prefetchAbortController?.abort()
    const controller = new AbortController()
    prefetchAbortController = controller

    try {
      const response = await albumApi.getSongsByIdsV2(missingIds.slice(0, PREFETCH_BATCH_SIZE), controller.signal)
      if (prefetchAbortController !== controller || controller.signal.aborted) return
      cacheSongs(response.data.data || [])
    } catch (err: unknown) {
      const e = err as { name?: string; code?: string }
      if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return
      logger.warn('AudioPlayer', 'Failed to prefetch upcoming metadata', { err })
    }
  }

  const fetchQueueIdsForAlbum = async (album: PlaybackAlbum, activeSong: Song) => {
    const contextKey = getAlbumContextKey(album)
    if (!contextKey || !supportsV2IdQueue(album)) return

    queueIdsAbortController?.abort()
    const controller = new AbortController()
    queueIdsAbortController = controller
    queueContextKey.value = contextKey

    try {
      const response = await albumApi.getSongIdsV2(album.type, album.id, {
        excludeAlac: true,
        signal: controller.signal,
      })
      if (queueIdsAbortController !== controller || controller.signal.aborted) return
      if (queueContextKey.value !== contextKey) return

      const ids = response.data.data || []
      if (ids.length === 0) return

      queueIds.value = ids
      if (isShuffle.value) {
        const others = ids.filter(id => id !== activeSong.id_music)
        shuffledQueueIds.value = [activeSong.id_music, ...shuffleArray(others)]
      }
      if (currentSong.value) {
        void prefetchUpcomingMetadata(currentSong.value.id_music)
      }
    } catch (err: unknown) {
      const e = err as { name?: string; code?: string }
      if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return
      logger.warn('AudioPlayer', `Failed to load v2 song IDs for ${contextKey}`, { err })
    }
  }

  const resolveAndPlayById = async (targetId: number) => {
    const cached = songCache.get(targetId)
    if (cached && !isUnsupportedCodec(cached)) {
      playSong(cached)
      return
    }

    const requestId = ++resolveRequestId
    const upcoming = collectUpcomingIds(targetId, PREFETCH_BATCH_SIZE - 1).filter(id => !songCache.has(id))
    const idsToFetch = [targetId, ...upcoming].slice(0, PREFETCH_BATCH_SIZE)

    isLoadingStream.value = true
    try {
      const response = await albumApi.getSongsByIdsV2(idsToFetch)
      if (requestId !== resolveRequestId) return
      const fetched = response.data.data || []
      cacheSongs(fetched)
      const target = songCache.get(targetId)
      if (target) {
        playSong(target)
      } else {
        isLoadingStream.value = false
      }
    } catch (err) {
      if (requestId !== resolveRequestId) return
      isLoadingStream.value = false
      logger.error('AudioPlayer', `Failed to resolve song metadata for ID ${targetId}`, err)
    }
  }

  // === Native Audio Event Listeners ===
  audio.addEventListener('timeupdate', () => {
    if (audio.src) {
      currentTime.value = audio.currentTime
    }
  })

  audio.addEventListener('progress', () => {
    if (audio.buffered.length > 0) {
      let maxBuffered = 0
      for (let i = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.end(i) > maxBuffered) {
          maxBuffered = audio.buffered.end(i)
        }
      }
      bufferedTime.value = maxBuffered
    }
  })

  audio.addEventListener('loadedmetadata', () => {
    duration.value = audio.duration || 0
    currentTime.value = audio.currentTime || 0
    isLoadingStream.value = false
  })

  audio.addEventListener('ended', () => {
    if (repeatMode.value === 2) {
      audio.currentTime = 0
      audio.play().catch(e => console.error('Playback failed', e))
      isPlaying.value = true
      if (currentSong.value) {
        setRecentsCodecDominantColor(currentSong.value, currentAlbum.value)
      }
    } else {
      const endedSongId = currentSong.value?.id_music
      isPlaying.value = false
      playNext()

      if (repeatMode.value === 1 && currentSong.value?.id_music === endedSongId) {
        audio.currentTime = 0
        audio.play().catch(e => console.error('Playback failed', e))
        isPlaying.value = true
      }
    }
  })

  const isTimeBuffered = (time: number) => {
    try {
      for (let i = 0; i < audio.buffered.length; i++) {
        // Buffer margin of 0.25s
        if (time >= audio.buffered.start(i) && time <= audio.buffered.end(i) + 0.25) {
          return true
        }
      }
    } catch {}
    return false
  }

  const isUnsupportedCodec = (song?: Song | null) => {
    if (!song || !song.codec_name) return false
    return song.codec_name.trim().toLowerCase() === 'alac'
  }

  audio.addEventListener('play', () => { isPlaying.value = true })
  audio.addEventListener('pause', () => { isPlaying.value = false })
  audio.addEventListener('playing', () => {
    isLoadingStream.value = false
    isPlaying.value = true
  })
  audio.addEventListener('waiting', () => {
    if (!isTimeBuffered(audio.currentTime)) {
      isLoadingStream.value = true
    }
  })
  audio.addEventListener('seeked', () => {
    if (isTimeBuffered(audio.currentTime)) {
      isLoadingStream.value = false
    }
  })
  audio.addEventListener('canplay', () => { isLoadingStream.value = false })
  audio.addEventListener('error', (e) => {
    const mediaError = (e.target as HTMLAudioElement)?.error
    console.error('Audio native error:', mediaError?.code, mediaError?.message || mediaError)
    isLoadingStream.value = false
    isPlaying.value = false

    // Auto-skip to next playable song if current track encounters format/decoding error
    if (currentSong.value && activePlaylist.value.length > 0) {
      playNext(true)
    }
  })

  // === Media Session API Integration ===
  const setupMediaSession = (song: Song) => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title,
        artist: song.artist,
        album: 'Cybeat Music',
        artwork: [
          { src: resolveCoverUrl(song.cover), sizes: '512x512', type: 'image/png' },
          { src: resolveCoverUrl(song.cover), sizes: '256x256', type: 'image/png' }
        ]
      });

      navigator.mediaSession.setActionHandler('play', () => togglePlayback());
      navigator.mediaSession.setActionHandler('pause', () => togglePlayback());
      navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
    }
  }

  // === Methods ===
  const shuffleArray = <T>(array: T[]): T[] => {
    const arr = [...array]
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }

  const setRecentsCodecDominantColor = async (song: Song, album: PlaybackAlbum | null) => {
    codecData.value = null
    dominantColor.value = null
    try {
      const response = await albumApi.setRecentMusic({
        music_id: song.id_music,
        album_id: album?.id ?? 0,
        album_type: album?.type ?? 'song'
      })
      if (response.data.status === 'success') {
        if (response.data.codec) codecData.value = response.data.codec
        if (response.data.dominant_color) dominantColor.value = response.data.dominant_color
      }
    } catch (e) {
      console.error('Error setting recent music / fetching codec:', e)
    }
  }

  let loadRequestId = 0
  let currentAbortController: AbortController | null = null
  let currentBlobUrl: string | null = null

  const loadAudioStream = async (song: Song) => {
    const requestId = ++loadRequestId

    // Cancel pending stream request if any
    if (currentAbortController) {
      currentAbortController.abort()
    }
    currentAbortController = new AbortController()

    // Clean up previous blob URL to prevent memory leaks
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl)
      currentBlobUrl = null
    }

    // Reset player state immediately
    currentTime.value = 0
    duration.value = 0
    bufferedTime.value = 0
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    try {
      audio.currentTime = 0
    } catch {}
    
    isPlaying.value = false
    isLoadingStream.value = true

    try {
      const response = await albumApi.getStreamUrl(song.id_music, 'audio', currentAbortController.signal)
      const data = response.data

      if (requestId !== loadRequestId || song.id_music !== currentSong.value?.id_music) return

      let directUrl: string | null = null

      if (data instanceof Blob) {
        currentBlobUrl = URL.createObjectURL(data)
        directUrl = currentBlobUrl
      } else if (typeof data === 'object') {
        directUrl = 
          data?.stream_url || 
          data?.url || 
          data?.data?.stream_url || 
          data?.data?.url || 
          null
      } else if (typeof data === 'string') {
        directUrl = data
      }

      if (directUrl) {
        audio.src = directUrl
        audio.volume = toPerceptualVolume(volume.value)
        setupMediaSession(song)
        
        audio.play()
          .then(() => {
            isPlaying.value = true
            isLoadingStream.value = false
            logger.info('AudioPlayer', `Playing track: "${song.title}" by ${song.artist}`, {
              songId: song.id_music,
              title: song.title,
              artist: song.artist,
              codec: song.codec_name,
            })
          })
          .catch((playErr) => {
            logger.error('AudioPlayer', `Playback initiation failed for "${song.title}"`, playErr, {
              songId: song.id_music,
            })
            console.error('Audio playback failed:', playErr)
            isPlaying.value = false
            isLoadingStream.value = false
          })
      } else {
        logger.warn('AudioPlayer', `No stream URL returned for song "${song.title}"`, { data })
        console.error('No stream URL found in API response:', data)
        isLoadingStream.value = false
      }
    } catch (err: unknown) {
      const e = err as { name?: string; code?: string }
      if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') {
        // Request intentionally aborted, ignore
        return
      }
      if (requestId === loadRequestId) {
        logger.error('AudioPlayer', `Failed to fetch stream URL for "${song.title}"`, err, {
          songId: song.id_music,
        })
        console.error('Error fetching stream URL:', err)
        isLoadingStream.value = false
      }
    }
  }

  const playSong = (song: Song, contextPlaylist: Song[] = [], album: PlaybackAlbum | null = null) => {
    logger.info('AudioPlayer', `Requested song play: "${song.title}"`, {
      songId: song.id_music,
      artist: song.artist,
      albumId: album?.id,
      albumType: album?.type,
    })
    const previousSongId = currentSong.value?.id_music
    currentSong.value = song
    cacheSongs([song, ...contextPlaylist])
    
    const nextContextKey = getAlbumContextKey(album)
    if (album) {
      if (nextContextKey !== queueContextKey.value) {
        queueIdsAbortController?.abort()
        queueIdsAbortController = null
        prefetchAbortController?.abort()
        prefetchAbortController = null
        queueIds.value = []
        shuffledQueueIds.value = []
        queueContextKey.value = nextContextKey
        if (supportsV2IdQueue(album)) {
          void fetchQueueIdsForAlbum(album, song)
        }
      }
      currentAlbum.value = album
    }
    
    if (contextPlaylist.length > 0) {
      playlist.value = contextPlaylist
      if (isShuffle.value) {
        const others = contextPlaylist.filter(s => s.id_music !== song.id_music)
        shuffledPlaylist.value = [song, ...shuffleArray(others)]
      }
    } else if (isShuffle.value && shuffledPlaylist.value.length === 0) {
      const others = playlist.value.filter(s => s.id_music !== song.id_music)
      shuffledPlaylist.value = [song, ...shuffleArray(others)]
    }

    if (isIdQueueActive.value) {
      void prefetchUpcomingMetadata(song.id_music)
    }
    
    if (song.id_music !== previousSongId || !audio.src) {
      currentTime.value = 0
      duration.value = 0
      bufferedTime.value = 0
      loadAudioStream(song)
    } else if (!isPlaying.value) {
      audio.play().catch((playErr) => {
        logger.error('AudioPlayer', 'Playback failed on cached stream, reloading...', playErr)
        loadAudioStream(song)
      })
    }
    
    setRecentsCodecDominantColor(song, currentAlbum.value)
  }

  const togglePlayback = () => {
    if (!currentSong.value || isLoadingStream.value) return
    if (isPlaying.value) {
      audio.pause()
      logger.info('AudioPlayer', `Paused playback: "${currentSong.value.title}"`)
    } else {
      audio.play()
        .then(() => {
          logger.info('AudioPlayer', `Resumed playback: "${currentSong.value?.title}"`)
        })
        .catch(e => {
          logger.error('AudioPlayer', 'Resume playback failed', e)
          console.error('Playback failed', e)
        })
    }
  }

  const seek = (time: number) => {
    try {
      audio.currentTime = time
    } catch (e) {
      console.error('Seek error:', e)
    }
    currentTime.value = time
    if (isTimeBuffered(time)) {
      isLoadingStream.value = false
    }
  }

  const getExactTime = () => (audio.src ? audio.currentTime : currentTime.value)

  const changeVolume = (vol: number) => {
    const clamped = clampVolume(vol)
    audio.volume = toPerceptualVolume(clamped)
    volume.value = clamped
    if (clamped > 0) {
      lastNonZeroVolume.value = clamped
    }
    setCookie('cybeat_volume', clamped.toString())
  }

  const toggleMute = () => {
    if (volume.value > 0) {
      changeVolume(0)
    } else {
      changeVolume(lastNonZeroVolume.value || 0.5)
    }
  }

  const playNext = (autoTriggered = false) => {
    if (!currentSong.value) return

    if (isIdQueueActive.value) {
      const list = activeQueueIds.value
      const idx = list.indexOf(currentSong.value.id_music)
      if (idx !== -1) {
        let nextIdx = idx + 1
        if (nextIdx >= list.length) {
          if (repeatMode.value === 1 || repeatMode.value === 2) {
            nextIdx = 0
          } else {
            if (autoTriggered) {
              isPlaying.value = false
              isLoadingStream.value = false
            }
            return
          }
        }
        void resolveAndPlayById(list[nextIdx])
        return
      }
    }

    if (activePlaylist.value.length === 0) return
    const currentList = activePlaylist.value
    const idx = currentList.findIndex(s => s.id_music === currentSong.value?.id_music)
    
    if (idx !== -1) {
      let nextIdx = -1
      let count = 0
      let i = idx

      while (count < currentList.length) {
        i++
        count++
        if (i >= currentList.length) {
          if (repeatMode.value === 1 || repeatMode.value === 2) {
            i = 0
          } else {
            break
          }
        }

        if (i === idx) break

        const candidate = currentList[i]
        if (!isUnsupportedCodec(candidate)) {
          nextIdx = i
          break
        }
      }

      if (nextIdx !== -1) {
        playSong(currentList[nextIdx])
      } else if (autoTriggered) {
        isPlaying.value = false
        isLoadingStream.value = false
      }
    }
  }

  const playPrev = () => {
    if (!currentSong.value) return

    if (isIdQueueActive.value) {
      const list = activeQueueIds.value
      const idx = list.indexOf(currentSong.value.id_music)
      if (idx !== -1) {
        let prevIdx = idx - 1
        if (prevIdx < 0) {
          if (repeatMode.value === 1 || repeatMode.value === 2) {
            prevIdx = list.length - 1
          } else {
            return
          }
        }
        void resolveAndPlayById(list[prevIdx])
        return
      }
    }

    if (activePlaylist.value.length === 0) return
    const currentList = activePlaylist.value
    const idx = currentList.findIndex(s => s.id_music === currentSong.value?.id_music)
    
    if (idx !== -1) {
      let prevIdx = -1
      let count = 0
      let i = idx

      while (count < currentList.length) {
        i--
        count++
        if (i < 0) {
          if (repeatMode.value === 1 || repeatMode.value === 2) {
            i = currentList.length - 1
          } else {
            break
          }
        }

        if (i === idx) break

        const candidate = currentList[i]
        if (!isUnsupportedCodec(candidate)) {
          prevIdx = i
          break
        }
      }

      if (prevIdx !== -1) {
        playSong(currentList[prevIdx])
      }
    }
  }

  const toggleShuffle = () => {
    isShuffle.value = !isShuffle.value
    if (isShuffle.value && currentSong.value) {
      if (isIdQueueActive.value) {
        const others = queueIds.value.filter(id => id !== currentSong.value?.id_music)
        shuffledQueueIds.value = [currentSong.value.id_music, ...shuffleArray(others)]
        void prefetchUpcomingMetadata(currentSong.value.id_music)
      }
      const others = playlist.value.filter(s => s.id_music !== currentSong.value?.id_music)
      shuffledPlaylist.value = [currentSong.value, ...shuffleArray(others)]
    }
  }

  const toggleRepeat = () => {
    repeatMode.value = (repeatMode.value + 1) % 3
  }

  const closePlayer = () => {
    if (currentAbortController) {
      currentAbortController.abort()
      currentAbortController = null
    }
    if (queueIdsAbortController) {
      queueIdsAbortController.abort()
      queueIdsAbortController = null
    }
    if (prefetchAbortController) {
      prefetchAbortController.abort()
      prefetchAbortController = null
    }
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl)
      currentBlobUrl = null
    }

    currentSong.value = null
    isPlaying.value = false
    currentAlbum.value = null
    playlist.value = []
    shuffledPlaylist.value = []
    queueIds.value = []
    shuffledQueueIds.value = []
    queueContextKey.value = null
    songCache.clear()
    isShuffle.value = false
    repeatMode.value = 0
    currentTime.value = 0
    duration.value = 0
    bufferedTime.value = 0
    isLoadingStream.value = false
    
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }

  // Clear player state, audio, and v2 queue caches on login, logout, or account switch
  const authStore = useAuthStore()
  watch(
    () => `${authStore.isAuthenticated}:${authStore.user?.id ?? ''}`,
    () => {
      closePlayer()
    },
  )

  return {
    currentSong,
    currentAlbum,
    playlist,
    repeatMode,
    isShuffle,
    isPlaying,
    
    currentTime,
    duration,
    bufferedTime,
    isLoadingStream,
    volume,
    
    codecData,
    dominantColor,
    
    playSong,
    togglePlayback,
    seek,
    getExactTime,
    changeVolume,
    toggleMute,
    playNext,
    playPrev,
    toggleShuffle,
    toggleRepeat,
    closePlayer,
    setRecentsCodecDominantColor
  }
})
