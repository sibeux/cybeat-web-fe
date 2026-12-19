# Album Songs SWR Cache

Client-side Stale-While-Revalidate (SWR) caching for album song listings (`GET /music/song/?type=album&uid={id}`).

## Scope

- **Cached:** `type === 'album'` in `src/features/album/pages/AlbumPage.vue` (search and sort for albums run client-side, so the API response for a given album ID is static).
- **Excluded:** `playlist` and `category` views (server-side search/sort and more frequent mutations).
- **Excluded:** `pinApi.status(...)` (user-specific state; fetched in parallel so it never blocks song list rendering).

## Implementation Files

- **Store:** `src/features/album/store/album-songs-cache.store.ts` (`useAlbumSongsCacheStore`)
- **Consumer:** `src/features/album/pages/AlbumPage.vue`

## Configuration

| Constant | Value | Description |
| --- | --- | --- |
| `STORAGE_KEY` | `cybeat:album-songs-cache:v1` | Versioned `localStorage` key storing the serialized cache map. |
| `MAX_CACHED_ALBUMS` | `100` | Maximum number of cached albums before evicting the oldest entries by `fetchedAt`. |
| `ALBUM_SONGS_STALE_TIME_MS` | `2 * 60 * 60 * 1000` (2 hours) | Fresh window. Hits within 2 hours return immediately without a network request. |
| `ALBUM_SONGS_MAX_AGE_MS` | `24 * 60 * 60 * 1000` (24 hours) | Expiration window. Hits between 2–24 hours render immediately and revalidate silently in the background. Entries older than 24 hours are treated as misses. |

## Cache Lifecycle

```text
Open /album/{id}
   │
   ├── pinApi.status('album', id)   (runs in parallel, non-blocking)
   │
   └── albumSongsCache.getEntry(id)
          ├── Missing / > 24h  → Show loading state → Fetch API → Save to cache
          ├── Fresh (0–2h)     → Render from cache immediately (0 API requests)
          └── Stale (2–24h)    → Render from cache immediately
                                 → Revalidate in background (no spinner)
                                 → On success: update UI & cache
                                 → On failure: keep displaying cached songs
```

## Security & JWT Handling

Why SWR is implemented in the frontend instead of via HTTP `Cache-Control`:

1. **JWT rotation:** Requests attach `Authorization: Bearer <token>`, which rotates on refresh. Frontend cache keys use `${role}:${albumId}` rather than the raw token string, so token refreshes never cause cache misses.
2. **Role isolation:** The backend enforces `is_private` checks (`free` vs `premium`/`admin`). Including `role` in the cache key and clearing the entire cache whenever `authStore.isAuthenticated` or `authStore.user?.role` changes prevents cross-role data leakage on shared browsers.
3. **Backend header stays safe:** The backend endpoint keeps `Cache-Control: no-store`, avoiding any risk of CDNs/proxies caching private album responses under `public`.

## Invalidation & Mutations

- **Auth / role change:** `clearAll()` runs automatically via a synchronous Pinia watcher.
- **Admin edits album (`saveAlbum`):**
  - If `is_private` changes: `invalidate(albumId)` removes the cached entry.
  - Otherwise: `updateAlbumName(albumId, name)` updates cached song album labels in place.
- **Rapid navigation:** `loadSongs` guards state updates with an `AbortController` so late responses from previous albums cannot overwrite the active view.

## Store API

| Method | Signature | Behavior |
| --- | --- | --- |
| `getEntry` | `(albumId: number) => AlbumSongsCacheLookup \| null` | Returns `{ entry, isStale }` if valid and within 24 hours, otherwise `null`. Prunes expired entries on read. |
| `setEntry` | `(albumId: number, songs: Song[], total?: number) => void` | Stores a shallow snapshot of `songs`, `total`, and `Date.now()`, enforces `MAX_CACHED_ALBUMS`, and persists to `localStorage`. |
| `updateAlbumName` | `(albumId: number, name: string) => void` | Updates `song.album` for the cached album entry if present. |
| `invalidate` | `(albumId: number) => void` | Deletes a single album entry from memory and `localStorage`. |
| `clearAll` | `() => void` | Clears both in-memory cache and the `localStorage` key. |

## Storage Considerations

- Typical browser `localStorage` quota is **~5 MB** per origin (shared with auth tokens and app state).
- An average album JSON payload (10–15 tracks with metadata) is **~5–15 KB**, so **100 albums ≈ 0.5–1.5 MB**.
- All `localStorage` reads/writes are wrapped in `try/catch` to handle private browsing restrictions or `QuotaExceededError` gracefully.
- **When to migrate to IndexedDB:** Only if caching expands beyond album songs (e.g., playlists, history, explore, full catalog), retention extends to weeks/permanent, or offline-first/PWA support is added.
