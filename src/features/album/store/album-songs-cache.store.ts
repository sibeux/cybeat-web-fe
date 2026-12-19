import { defineStore } from 'pinia'
import { watch } from 'vue'
import type { Song } from '../types/song.types'
import { useAuthStore } from '@/features/auth'

const STORAGE_KEY = 'cybeat:album-songs-cache:v1'
const MAX_CACHED_ALBUMS = 100

// Fresh for 2 hours, stale-while-revalidate up to 1 day.
export const ALBUM_SONGS_STALE_TIME_MS = 2 * 60 * 60 * 1000
export const ALBUM_SONGS_MAX_AGE_MS = 24 * 60 * 60 * 1000

export interface AlbumSongsCacheEntry {
  songs: Song[]
  total: number
  fetchedAt: number
}

export interface AlbumSongsCacheLookup {
  entry: AlbumSongsCacheEntry
  isStale: boolean
}

type CacheMap = Record<string, AlbumSongsCacheEntry>

function isValidEntry(value: unknown): value is AlbumSongsCacheEntry {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<AlbumSongsCacheEntry>
  return (
    Array.isArray(candidate.songs) &&
    typeof candidate.total === 'number' &&
    typeof candidate.fetchedAt === 'number' &&
    Number.isFinite(candidate.fetchedAt)
  )
}

function readStorage(): CacheMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const clean: CacheMap = {}
    const now = Date.now()
    for (const [key, entry] of Object.entries(parsed)) {
      if (isValidEntry(entry) && now - entry.fetchedAt <= ALBUM_SONGS_MAX_AGE_MS) {
        clean[key] = entry
      }
    }
    return clean
  } catch {
    return {}
  }
}

function writeStorage(map: CacheMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore quota or private browsing storage errors.
  }
}

function pruneMap(map: CacheMap): CacheMap {
  const entries = Object.entries(map)
  if (entries.length <= MAX_CACHED_ALBUMS) return map
  entries.sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
  return Object.fromEntries(entries.slice(0, MAX_CACHED_ALBUMS))
}

export const useAlbumSongsCacheStore = defineStore('albumSongsCache', () => {
  const authStore = useAuthStore()
  let cache: CacheMap = readStorage()

  const currentRole = (): string => (authStore.user?.role || 'free').toLowerCase()
  const buildKey = (albumId: number): string => `${currentRole()}:${albumId}`

  const clearAll = (): void => {
    cache = {}
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage errors.
    }
  }

  // Clear cached album entries on logout or role switch after session initialization,
  // avoiding accidental cache wipes while restoreSession() is completing.
  watch(
    () => [authStore.isAuthenticated, authStore.user?.role, authStore.isInitializing] as const,
    ([isAuthenticated, role, isInitializing], [prevAuthenticated, prevRole, wasInitializing]) => {
      if (isInitializing || wasInitializing) return
      if (prevAuthenticated !== isAuthenticated || prevRole !== role) {
        clearAll()
      }
    },
    { flush: 'sync' },
  )

  const getEntry = (albumId: number): AlbumSongsCacheLookup | null => {
    if (!albumId || Number.isNaN(albumId)) return null
    const key = buildKey(albumId)
    const entry = cache[key]
    if (!entry) return null

    const age = Date.now() - entry.fetchedAt
    if (age < 0 || age > ALBUM_SONGS_MAX_AGE_MS) {
      delete cache[key]
      writeStorage(cache)
      return null
    }

    return {
      entry,
      isStale: age >= ALBUM_SONGS_STALE_TIME_MS,
    }
  }

  const setEntry = (albumId: number, songs: Song[], total?: number): void => {
    if (!albumId || Number.isNaN(albumId)) return
    const key = buildKey(albumId)
    cache[key] = {
      songs: [...songs],
      total: typeof total === 'number' ? total : songs.length,
      fetchedAt: Date.now(),
    }
    cache = pruneMap(cache)
    writeStorage(cache)
  }

  const updateAlbumName = (albumId: number, name: string): void => {
    if (!albumId || Number.isNaN(albumId)) return
    const key = buildKey(albumId)
    const entry = cache[key]
    if (!entry) return
    cache[key] = {
      ...entry,
      songs: entry.songs.map((song) => ({ ...song, album: name })),
    }
    writeStorage(cache)
  }

  const invalidate = (albumId: number): void => {
    if (!albumId || Number.isNaN(albumId)) return
    const key = buildKey(albumId)
    if (!(key in cache)) return
    delete cache[key]
    writeStorage(cache)
  }

  return {
    getEntry,
    setEntry,
    updateAlbumName,
    invalidate,
    clearAll,
  }
})
