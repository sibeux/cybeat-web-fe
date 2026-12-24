import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { usePlayerStore } from '@/features/album/store/player.store'
import { lyricsApi } from '../api/lyrics.api'
import { parseLyricsRecord } from '../utils/lrcParser'
import type { LyricsRecord, SaveLyricsPayload } from '../types/lyrics.types'

export const useLyricsStore = defineStore('lyrics', () => {
  const playerStore = usePlayerStore()

  const isOpen = ref(false)
  const isLoading = ref(false)
  const isSaving = ref(false)
  const error = ref<string | null>(null)
  const currentLyrics = ref<LyricsRecord | null>(null)

  const cache = new Map<number, LyricsRecord>()
  let abortController: AbortController | null = null

  const parsedLyrics = computed(() => parseLyricsRecord(currentLyrics.value))

  const fetchForTrack = async (musicId: number, force = false) => {
    error.value = null

    if (!force && cache.has(musicId)) {
      currentLyrics.value = cache.get(musicId) ?? null
      return
    }

    abortController?.abort()
    const controller = new AbortController()
    abortController = controller
    isLoading.value = true

    try {
      const response = await lyricsApi.getLyrics(musicId, controller.signal)
      if (abortController !== controller || controller.signal.aborted) return
      const record = response.data.data
      cache.set(musicId, record)
      if (playerStore.currentSong?.id_music === musicId) {
        currentLyrics.value = record
      }
    } catch (err: unknown) {
      const e = err as { name?: string; code?: string }
      if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return
      if (abortController !== controller) return
      error.value = 'Failed to load lyrics.'
      currentLyrics.value = null
    } finally {
      if (abortController === controller) {
        isLoading.value = false
      }
    }
  }

  const saveLyrics = async (payload: SaveLyricsPayload): Promise<LyricsRecord> => {
    isSaving.value = true
    error.value = null
    try {
      const response = await lyricsApi.saveLyrics(payload)
      const saved = response.data.data
      cache.set(saved.music_id, saved)
      if (playerStore.currentSong?.id_music === saved.music_id) {
        currentLyrics.value = saved
      }
      return saved
    } finally {
      isSaving.value = false
    }
  }

  const deleteLyrics = async (musicId: number): Promise<void> => {
    isSaving.value = true
    error.value = null
    try {
      await lyricsApi.deleteLyrics(musicId)
      const emptyRecord: LyricsRecord = {
        music_id: musicId,
        status: 'not_found',
        synced_lyrics: null,
        plain_lyrics: null,
        offset_ms: 0,
        source: null,
        is_locked: false,
        updated_at: null,
      }
      cache.set(musicId, emptyRecord)
      if (playerStore.currentSong?.id_music === musicId) {
        currentLyrics.value = emptyRecord
      }
    } finally {
      isSaving.value = false
    }
  }

  const open = () => {
    if (!playerStore.currentSong) return
    isOpen.value = true
    void fetchForTrack(playerStore.currentSong.id_music)
  }

  const close = () => {
    isOpen.value = false
  }

  const toggle = () => {
    if (isOpen.value) {
      close()
    } else {
      open()
    }
  }

  watch(
    () => playerStore.currentSong?.id_music,
    (nextId) => {
      if (!nextId) {
        abortController?.abort()
        abortController = null
        currentLyrics.value = null
        isOpen.value = false
        return
      }
      if (isOpen.value) {
        void fetchForTrack(nextId)
      } else {
        currentLyrics.value = cache.get(nextId) ?? null
      }
    },
  )

  return {
    isOpen,
    isLoading,
    isSaving,
    error,
    currentLyrics,
    parsedLyrics,
    fetchForTrack,
    saveLyrics,
    deleteLyrics,
    open,
    close,
    toggle,
  }
})
