<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { usePlayerStore } from '../store/player.store'
import { useLyricsStore } from '@/features/lyrics/store/lyrics.store'
import { useAuthStore } from '@/features/auth/index'
import { useSnackbarStore } from '@/core/shared/stores/snackbar.store'
import { playlistTracksApi } from '../api/playlist-tracks.api'
import { playlistApi, type PlaylistOption } from '@/features/dashboard/api/playlist.api'
import type { Song } from '../types/song.types'
import ArtistLinks from '@/features/artist/components/ArtistLinks.vue'

const router = useRouter()
const playerStore = usePlayerStore()
const lyricsStore = useLyricsStore()
const authStore = useAuthStore()
const snackbar = useSnackbarStore()
const { 
  currentSong: song, 
  currentAlbum,
  repeatMode, 
  isShuffle, 
  isPlaying, 
  currentTime, 
  duration, 
  bufferedTime, 
  isLoadingStream, 
  volume 
} = storeToRefs(playerStore)

const albumRoute = computed(() => {
  if (!song.value) return null

  const album = currentAlbum.value
  const type = String(album?.type || '').toLowerCase()
  const id = Number(album?.id)
  if (['album', 'category', 'playlist'].includes(type) && Number.isInteger(id) && id > 0) {
    return { name: 'album', params: { type, id } }
  }

  const sourceType = String(song.value.source_album_type || '').toLowerCase()
  const sourceId = Number(song.value.source_album_id)
  if (['album', 'category', 'playlist'].includes(sourceType) && Number.isInteger(sourceId) && sourceId > 0) {
    return { name: 'album', params: { type: sourceType, id: sourceId } }
  }

  const linkedAlbumId = Number(song.value.linked_album_id)
  if (Number.isInteger(linkedAlbumId) && linkedAlbumId > 0) {
    return { name: 'album', params: { type: 'album', id: linkedAlbumId } }
  }

  return null
})

const formatTime = (time: number) => {
  if (isNaN(time) || time <= 0) return '0:00'
  const m = Math.floor(time / 60)
  const s = Math.floor(time % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

const isDragging = ref(false)
const localTime = ref(0)
const displayTime = computed(() => isDragging.value ? localTime.value : currentTime.value)

// Reset drag & local seek state whenever active song changes
watch(() => song.value?.id_music, () => {
  isDragging.value = false
  localTime.value = 0
})

const progressStyle = computed(() => {
  const dur = duration.value
  if (!dur || dur <= 0) {
    return {
      background: 'rgba(255, 255, 255, 0.2)'
    }
  }
  
  const currentPct = Math.min(100, Math.max(0, (displayTime.value / dur) * 100))
  const bufferedPct = Math.min(100, Math.max(0, (bufferedTime.value / dur) * 100))
  
  return {
    background: `linear-gradient(to right, 
      var(--color-primary) 0%, 
      var(--color-primary) ${currentPct}%, 
      var(--color-primary-ring) ${currentPct}%, 
      var(--color-primary-ring) ${bufferedPct}%, 
      rgba(255,255,255,0.2) ${bufferedPct}%, 
      rgba(255,255,255,0.2) 100%)`
  }
})

const volumeStyle = computed(() => {
  const volPct = volume.value * 100
  return {
    background: `linear-gradient(to right, 
      var(--color-primary) 0%, 
      var(--color-primary) ${volPct}%, 
      rgba(255,255,255,0.2) ${volPct}%, 
      rgba(255,255,255,0.2) 100%)`
  }
})

const onSeekInput = (e: Event) => {
  isDragging.value = true
  const target = e.target as HTMLInputElement
  localTime.value = Number(target.value)
}

const onSeekChange = (e: Event) => {
  const target = e.target as HTMLInputElement
  playerStore.seek(Number(target.value))
  isDragging.value = false
}

const changeVolume = (e: Event) => {
  const target = e.target as HTMLInputElement
  playerStore.changeVolume(Number(target.value))
}

const volumePercent = computed(() => Math.round(volume.value * 100))

const onVolumeWheel = (e: WheelEvent) => {
  e.preventDefault()
  const step = e.shiftKey ? 0.005 : 0.01
  const delta = e.deltaY < 0 ? step : -step
  const next = Math.round((volume.value + delta) * 1000) / 1000
  playerStore.changeVolume(next)
}

// Minimal local fallback for cover resolving in template
const resolveCoverUrl = (cover: string | null) => {
  if (!cover) return ''
  if (cover.startsWith('http') || cover.startsWith('data:')) return cover
  if (cover.includes('cover_url=cdncloudflare/')) {
    const match = cover.match(/cover_url=cdncloudflare\/(.*)/);
    if (match && match[1]) return `https://cdn.sibeux.my.id/${match[1]}`;
  }
  return `https://${cover}`
}

const DEFAULT_COVER = '/assets/images/placeholder_cover_music.png'

const handleCoverError = (e: Event) => {
  const img = e.target as HTMLImageElement
  if (img.dataset.fallbackApplied) return
  img.dataset.fallbackApplied = 'true'
  img.src = DEFAULT_COVER
}

// ── Song Right-Click Context Menu & Playlist Picker ─────────────────────────
const songOptionsMenu = ref<{ song: Song; x: number; y: number; positioned: boolean } | null>(null)
const songOptionsMenuRef = ref<HTMLElement | null>(null)

const isPlaylistPickerOpen = ref(false)
const isLoadingPlaylists = ref(false)
const playlistOptions = ref<PlaylistOption[]>([])
const addingToPlaylistId = ref<number | null>(null)
const removingFromPlaylistId = ref<number | null>(null)
const selectedSongForPlaylist = ref<Song | null>(null)
const playlistPickerError = ref('')

const isPlaylistPickerBusy = computed(
  () => addingToPlaylistId.value !== null || removingFromPlaylistId.value !== null,
)
const playlistsContainingSong = computed(() =>
  playlistOptions.value.filter((playlist) => playlist.contains_song),
)
const playlistsAvailableForSong = computed(() =>
  playlistOptions.value.filter((playlist) => !playlist.contains_song),
)
const activePlaylistId = computed(() => {
  const album = currentAlbum.value
  if (album && String(album.type).toLowerCase() === 'playlist' && Number.isInteger(album.id) && album.id > 0) {
    return album.id
  }
  return null
})

const closeSongOptions = () => {
  songOptionsMenu.value = null
}

const openSongOptions = async (event: MouseEvent) => {
  const activeSong = song.value
  if (!activeSong) return

  const clickX = event.clientX || 8
  const clickY = event.clientY || 8
  songOptionsMenu.value = {
    song: activeSong,
    x: clickX + 6,
    y: clickY + 6,
    positioned: false,
  }

  await nextTick()
  if (songOptionsMenu.value?.song.id_music !== activeSong.id_music || !songOptionsMenuRef.value) return

  const menuBounds = songOptionsMenuRef.value.getBoundingClientRect()
  const edge = 8
  const rightPosition = clickX + 6
  const leftPosition = clickX - menuBounds.width - 6
  const x =
    rightPosition + menuBounds.width <= window.innerWidth - edge ? rightPosition : leftPosition
  const abovePosition = clickY - menuBounds.height - 6
  const belowPosition = clickY + 6
  let y: number
  if (abovePosition >= edge) {
    y = abovePosition
  } else if (belowPosition + menuBounds.height <= window.innerHeight - edge) {
    y = belowPosition
  } else {
    y = Math.max(edge, Math.min(belowPosition, window.innerHeight - menuBounds.height - edge))
  }

  songOptionsMenu.value = {
    song: activeSong,
    x: Math.max(edge, Math.min(x, window.innerWidth - menuBounds.width - edge)),
    y,
    positioned: true,
  }
}

const openPlaylistPicker = async (targetSong: Song) => {
  if (!authStore.isAuthenticated) {
    void router.push('/login')
    return
  }

  selectedSongForPlaylist.value = targetSong
  playlistPickerError.value = ''
  isPlaylistPickerOpen.value = true
  isLoadingPlaylists.value = true
  try {
    const response = await playlistApi.list(targetSong.id_music)
    playlistOptions.value = response.data.data || []
  } catch (requestError: any) {
    playlistPickerError.value =
      requestError?.response?.data?.message || 'Could not load your playlists.'
  } finally {
    isLoadingPlaylists.value = false
  }
}

const closePlaylistPicker = () => {
  if (isPlaylistPickerBusy.value) return
  isPlaylistPickerOpen.value = false
  selectedSongForPlaylist.value = null
  playlistPickerError.value = ''
}

const addSongFromOptions = () => {
  const targetSong = songOptionsMenu.value?.song
  closeSongOptions()
  if (targetSong) void openPlaylistPicker(targetSong)
}

const addSongToPlaylist = async (playlist: PlaylistOption) => {
  const targetSong = selectedSongForPlaylist.value
  if (!targetSong || isPlaylistPickerBusy.value) return

  playlistPickerError.value = ''
  isPlaylistPickerOpen.value = false
  selectedSongForPlaylist.value = null
  snackbar.show(`Added to ${playlist.title}.`, 'success')
  try {
    await playlistTracksApi.add(playlist.id, targetSong.id_music)
  } catch (requestError: any) {
    snackbar.show(
      requestError?.response?.data?.message || 'Could not add this song.',
      'error',
    )
  }
}

const removeSongFromPlaylistPicker = async (playlist: PlaylistOption) => {
  const targetSong = selectedSongForPlaylist.value
  if (!targetSong || isPlaylistPickerBusy.value) return

  playlistPickerError.value = ''
  const previousOptions = playlistOptions.value
  playlistOptions.value = playlistOptions.value.map((item) =>
    item.id === playlist.id ? { ...item, contains_song: false } : item,
  )
  snackbar.show(`Removed from ${playlist.title}.`, 'success')

  try {
    await playlistTracksApi.remove(playlist.id, targetSong.id_music)
  } catch (requestError: any) {
    playlistOptions.value = previousOptions
    snackbar.show(
      requestError?.response?.data?.message || 'Could not remove this song.',
      'error',
    )
  }
}

const removeSongFromOptions = async () => {
  const targetSong = songOptionsMenu.value?.song
  const playlistId = activePlaylistId.value
  closeSongOptions()
  if (!targetSong || !playlistId) return
  if (!authStore.isAuthenticated) {
    void router.push('/login')
    return
  }

  try {
    await playlistTracksApi.remove(playlistId, targetSong.id_music)
    snackbar.show(`Removed "${targetSong.title}" from playlist.`, 'success')
  } catch (requestError: any) {
    snackbar.show(
      requestError?.response?.data?.message || 'Could not remove this song from playlist.',
      'error',
    )
  }
}

const handleGlobalClick = (event: MouseEvent) => {
  const target = event.target as Node | null
  if (songOptionsMenuRef.value && target && !songOptionsMenuRef.value.contains(target)) {
    closeSongOptions()
  }
}

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    if (songOptionsMenu.value) closeSongOptions()
    else if (isPlaylistPickerOpen.value) closePlaylistPicker()
  }
}

watch(() => song.value?.id_music, () => {
  closeSongOptions()
})

onMounted(() => {
  window.addEventListener('click', handleGlobalClick)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onUnmounted(() => {
  window.removeEventListener('click', handleGlobalClick)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <Transition name="player-slide">
    <div v-if="song" class="player-widget" @contextmenu.prevent.stop="openSongOptions($event)">
    <div class="player-widget__info">
      <RouterLink v-if="albumRoute" class="player-widget__cover-link" :to="albumRoute" :aria-label="`Open album for ${song.title}`">
        <img v-img-cache="resolveCoverUrl(song.cover) || DEFAULT_COVER" alt="" class="player-widget__cover" @error="handleCoverError" />
      </RouterLink>
      <img v-else v-img-cache="resolveCoverUrl(song.cover) || DEFAULT_COVER" alt="Cover" class="player-widget__cover" @error="handleCoverError" />
      <div class="player-widget__track-details">
        <h4 class="player-widget__title">
          <RouterLink v-if="albumRoute" class="player-widget__title-link" :to="albumRoute">{{ song.title }}</RouterLink>
          <template v-else>{{ song.title }}</template>
        </h4>
        <span class="player-widget__artist"><ArtistLinks :artists="song.artists" :fallback="song.artist" /></span>
        <span v-if="song.codec_name" class="player-widget__codec">
          {{ song.codec_name }} • {{ song.bit_rate || 'Unknown' }} bps
        </span>
      </div>
    </div>

    <div class="player-widget__controls-container">
      <div class="player-widget__buttons">
        <button class="player-btn player-btn--small" :class="{ 'is-active-repeat-all': repeatMode === 1, 'is-active-repeat-one': repeatMode === 2 }" aria-label="Repeat" @click="playerStore.toggleRepeat()">
          <svg v-if="repeatMode === 0 || repeatMode === 1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="17 1 21 5 17 9"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 23 3 19 7 15"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
          </svg>
          <svg v-else-if="repeatMode === 2" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="17 1 21 5 17 9"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 23 3 19 7 15"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
            <path d="M11 10h1v4"></path>
          </svg>
        </button>
        <button class="player-btn" aria-label="Previous" @click="playerStore.playPrev()">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>
        </button>
        <button class="player-btn player-btn--play" aria-label="Play/Pause" :disabled="isLoadingStream" @click="playerStore.togglePlayback()">
          <svg v-if="isLoadingStream" class="spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="2" x2="12" y2="6"></line><line x1="12" y1="18" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="6" y2="12"></line><line x1="18" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
          </svg>
          <svg v-else-if="!isPlaying" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          <svg v-else viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
        </button>
        <button class="player-btn" aria-label="Next" @click="playerStore.playNext()">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
        </button>
        <button class="player-btn player-btn--small" :class="{ 'is-active-shuffle': isShuffle }" aria-label="Shuffle" @click="playerStore.toggleShuffle()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="16 3 21 3 21 8"></polyline>
            <line x1="4" y1="20" x2="21" y2="3"></line>
            <polyline points="21 16 21 21 16 21"></polyline>
            <line x1="15" y1="15" x2="21" y2="21"></line>
            <line x1="4" y1="4" x2="9" y2="9"></line>
          </svg>
        </button>
      </div>

      <div class="player-widget__progress">
        <span class="player-widget__time">{{ !duration ? '0:00' : formatTime(displayTime) }}</span>
        <input 
          type="range" 
          class="player-widget__seek" 
          :min="0" 
          :max="duration || 100" 
          step="0.01"
          :value="!duration ? 0 : displayTime" 
          :style="progressStyle" 
          :disabled="isLoadingStream && !duration"
          @input="onSeekInput"
          @change="onSeekChange"
        />
        <span class="player-widget__time">{{ !duration ? '--:--' : formatTime(duration) }}</span>
      </div>
    </div>

    <div class="player-widget__extra">
      <button
        class="player-btn player-btn--small"
        :class="{ 'is-active-shuffle': lyricsStore.isOpen }"
        aria-label="Toggle Lyrics"
        title="Lyrics"
        @click="lyricsStore.toggle()"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
          <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
          <line x1="12" y1="19" x2="12" y2="23"></line>
          <line x1="8" y1="23" x2="16" y2="23"></line>
        </svg>
      </button>
      <button
        class="player-btn player-btn--small"
        :aria-label="volume === 0 ? 'Unmute' : 'Mute'"
        :title="volume === 0 ? 'Unmute (0%)' : `Mute (${volumePercent}%)`"
        @click="playerStore.toggleMute()"
      >
        <svg v-if="volume === 0" class="player-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <line x1="23" y1="9" x2="17" y2="15"></line>
          <line x1="17" y1="9" x2="23" y2="15"></line>
        </svg>
        <svg v-else-if="volume < 0.4" class="player-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        </svg>
        <svg v-else class="player-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        </svg>
      </button>
      <input 
        type="range" 
        class="player-widget__volume" 
        min="0" 
        max="1" 
        step="0.005" 
        :value="volume" 
        :style="volumeStyle"
        :title="`Volume: ${volumePercent}% (scroll for ±1%, Shift+scroll for ±0.5%)`"
        @input="changeVolume"
        @wheel="onVolumeWheel"
      />
      <button class="player-btn player-btn--close" aria-label="Close Player" @click="playerStore.closePlayer()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  </div>
  </Transition>

  <Teleport to="body">
    <div
      v-if="songOptionsMenu"
      ref="songOptionsMenuRef"
      class="player-song-context-menu"
      :class="{ 'player-song-context-menu--measuring': !songOptionsMenu.positioned }"
      role="menu"
      :aria-label="`Options for ${songOptionsMenu.song.title}`"
      :style="{ left: `${songOptionsMenu.x}px`, top: `${songOptionsMenu.y}px` }"
      @click.stop
      @contextmenu.prevent
    >
      <div class="player-song-context-menu__heading">
        <strong :title="songOptionsMenu.song.title">{{ songOptionsMenu.song.title }}</strong>
        <span :title="songOptionsMenu.song.artist">{{ songOptionsMenu.song.artist }}</span>
      </div>
      <button type="button" role="menuitem" @click="addSongFromOptions">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
          <path d="M17 5h6m-3-3v6" />
        </svg>
        Add to playlist
      </button>
      <button
        v-if="activePlaylistId"
        type="button"
        class="player-song-context-menu__remove"
        role="menuitem"
        @click="removeSongFromOptions"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
        </svg>
        Remove from playlist
      </button>
    </div>

    <div
      v-if="isPlaylistPickerOpen"
      class="player-playlist-picker-backdrop"
      @click.self="closePlaylistPicker"
      @keydown.esc="closePlaylistPicker"
    >
      <section class="player-playlist-picker" role="dialog" aria-modal="true" aria-labelledby="player-playlist-picker-title">
        <header class="player-playlist-picker__header">
          <div>
            <span class="player-playlist-picker__eyebrow">ADD SONG</span>
            <h2 id="player-playlist-picker-title">Choose a playlist</h2>
            <p v-if="selectedSongForPlaylist" :title="selectedSongForPlaylist.title">
              {{ selectedSongForPlaylist.title }}
            </p>
          </div>
          <button type="button" aria-label="Close" :disabled="isPlaylistPickerBusy" @click="closePlaylistPicker">×</button>
        </header>

        <div v-if="isLoadingPlaylists" class="player-playlist-picker__state" role="status">
          Loading your playlists…
        </div>
        <div v-else-if="playlistOptions.length" class="player-playlist-picker__groups">
          <div v-if="playlistsContainingSong.length" class="player-playlist-picker__group">
            <h3 class="player-playlist-picker__group-title">Already in</h3>
            <div class="player-playlist-picker__list">
              <div
                v-for="playlist in playlistsContainingSong"
                :key="`existing-${playlist.id}`"
                class="player-playlist-picker__item player-playlist-picker__item--existing"
              >
                <span class="player-playlist-picker__item-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <path d="M9 18V5l12-2v13" />
                    <circle cx="6" cy="18" r="3" />
                    <circle cx="18" cy="16" r="3" />
                  </svg>
                </span>
                <span class="player-playlist-picker__item-copy">
                  <strong>{{ playlist.title }}</strong>
                  <small>This song is already here</small>
                </span>
                <button
                  type="button"
                  class="player-playlist-picker__remove-btn"
                  :disabled="isPlaylistPickerBusy"
                  :title="`Remove from ${playlist.title}`"
                  :aria-label="`Remove from ${playlist.title}`"
                  @click="removeSongFromPlaylistPicker(playlist)"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <div v-if="playlistsAvailableForSong.length" class="player-playlist-picker__group">
            <h3 class="player-playlist-picker__group-title">Add to playlist</h3>
            <div class="player-playlist-picker__list">
              <button
                v-for="playlist in playlistsAvailableForSong"
                :key="playlist.id"
                type="button"
                class="player-playlist-picker__item"
                :disabled="isPlaylistPickerBusy"
                @click="addSongToPlaylist(playlist)"
              >
                <span class="player-playlist-picker__item-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <path d="M9 18V5l12-2v13" />
                    <circle cx="6" cy="18" r="3" />
                    <circle cx="18" cy="16" r="3" />
                  </svg>
                </span>
                <span class="player-playlist-picker__item-copy">
                  <strong>{{ playlist.title }}</strong>
                  <small>Your playlist</small>
                </span>
                <svg class="player-playlist-picker__item-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            </div>
          </div>

          <div v-if="!playlistsAvailableForSong.length" class="player-playlist-picker__state player-playlist-picker__state--compact">
            This song is already in all your playlists.
          </div>
        </div>
        <div v-else-if="!playlistPickerError" class="player-playlist-picker__state">
          <strong>No playlists yet</strong>
          <span>Create a playlist first, then add this song.</span>
          <button type="button" @click="closePlaylistPicker(); router.push('/')">Go to playlists</button>
        </div>
        <p v-if="playlistPickerError" class="player-playlist-picker__error" role="alert">{{ playlistPickerError }}</p>
      </section>
    </div>
  </Teleport>
</template>

<style scoped src="./MusicPlayerWidget.css"></style>
