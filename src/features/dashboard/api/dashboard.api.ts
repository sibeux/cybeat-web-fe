import apiClient from '@/core/infrastructure/http/axios'
import type { ApiSuccessResponse } from '@/core/shared/types/api.types'
import type { MusicDashboardData, ExploreCategoryData, RecentAlbumsData } from '../types/album.types'

// Limit concurrent explore requests so shared-hosting PHP origin isn't flooded on Dashboard mount
const MAX_CONCURRENT_EXPLORE = 2
let activeExploreRequests = 0
const exploreWaiters: Array<() => void> = []

function acquireExploreSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  if (activeExploreRequests < MAX_CONCURRENT_EXPLORE) {
    activeExploreRequests++
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const idx = exploreWaiters.indexOf(grant)
      if (idx !== -1) exploreWaiters.splice(idx, 1)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const grant = () => {
      signal?.removeEventListener('abort', onAbort)
      activeExploreRequests++
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    exploreWaiters.push(grant)
  })
}

function releaseExploreSlot(): void {
  activeExploreRequests = Math.max(0, activeExploreRequests - 1)
  const next = exploreWaiters.shift()
  if (next) next()
}

export const dashboardApi = {
  getSidebar(signal?: AbortSignal) {
    return apiClient.get<ApiSuccessResponse<MusicDashboardData>>('/music/album/sidebar.php', { signal })
  },
  getMusicDashboard(search = '', signal?: AbortSignal) {
    return apiClient.get<ApiSuccessResponse<MusicDashboardData>>('/music/album/', {
      params: search ? { search } : undefined,
      signal,
    })
  },

  async getExploreAlbums(categoryId?: number, limit = 10, cursor?: string | number | null, signal?: AbortSignal, search = '', sort?: { mode: string; direction: 'asc' | 'desc' }, scope?: 'all') {
    await acquireExploreSlot(signal)
    try {
      return await apiClient.get<ApiSuccessResponse<ExploreCategoryData>>('/music/album/explore', {
        params: {
          scope: scope || undefined,
          category_id: scope === 'all' ? undefined : categoryId,
          sort_by: sort?.mode,
          sort_direction: sort?.direction,
          search: search.trim() || undefined,
          limit,
          cursor: cursor ?? undefined,
        },
        signal,
      })
    } finally {
      releaseExploreSlot()
    }
  },

  getAllAlbumsCatalog(limit = 30, cursor?: string | number | null, signal?: AbortSignal, search = '', sort?: { mode: string; direction: 'asc' | 'desc' }) {
    return this.getExploreAlbums(undefined, limit, cursor, signal, search, sort ?? { mode: 'default', direction: 'desc' }, 'all')
  },

  getRecentAlbums(limit = 30, signal?: AbortSignal) {
    return apiClient.get<ApiSuccessResponse<RecentAlbumsData>>('/music/album/recent', {
      params: { limit },
      signal,
    })
  },
}
