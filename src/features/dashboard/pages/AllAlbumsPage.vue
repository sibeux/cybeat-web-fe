<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import axios from 'axios'
import AlbumCatalogPage from '../components/AlbumCatalogPage.vue'
import { useDashboardStore } from '../store/dashboard.store'
import { dashboardApi } from '../api/dashboard.api'
import type { Album, ExploreCategoryInfo } from '../types/album.types'
import { useTitle } from '@/core/shared/composables/useTitle'

defineProps<{ embedded?: boolean }>()

const ALL_ALBUMS_CACHE_ID = 0
const PAGE_LIMIT = 30

const route = useRoute()
const router = useRouter()
const dashboardStore = useDashboardStore()

useTitle(() => 'All Albums • Cybeat')

const initialSearch = typeof route.query.search === 'string' ? route.query.search : ''
const sort = ref<{ mode: 'default' | 'alphabetical' | 'created'; direction: 'asc' | 'desc' }>({
  mode: route.query.sort === 'alphabetical' || route.query.sort === 'created' ? route.query.sort : 'default',
  direction: route.query.order === 'asc' ? 'asc' : 'desc',
})
const sortCacheKey = () => sort.value.mode + ':' + sort.value.direction
const cached = dashboardStore.getExplorePageCache(ALL_ALBUMS_CACHE_ID, initialSearch, sortCacheKey())

const albums = ref<Album[]>(cached ? [...cached.albums] : [])
const categoryInfo = ref<ExploreCategoryInfo | null>(cached ? cached.categoryInfo : null)
const cursor = ref<string | number | null>(cached ? cached.cursor : null)
const hasMore = ref(cached ? cached.hasMore : true)
const isLoading = ref(!cached)
const isLoadingMore = ref(false)
const error = ref<string | null>(null)
const sentinelRef = ref<HTMLElement | null>(null)

let sentinelObserver: IntersectionObserver | null = null
const search = ref(initialSearch)
let requestController: AbortController | null = null

const syncToCache = () => {
  dashboardStore.setExplorePageCache(
    ALL_ALBUMS_CACHE_ID,
    {
      albums: albums.value,
      categoryInfo: categoryInfo.value,
      cursor: cursor.value,
      hasMore: hasMore.value,
    },
    search.value,
    sortCacheKey(),
  )
}

const requestAlbums = async (append = false) => {
  if (append && (isLoading.value || isLoadingMore.value || !hasMore.value || !cursor.value)) return
  requestController?.abort()
  const controller = new AbortController()
  requestController = controller

  if (append) {
    isLoadingMore.value = true
  } else {
    isLoading.value = true
    isLoadingMore.value = false
    error.value = null
    albums.value = []
    cursor.value = null
    hasMore.value = true
  }

  try {
    const response = await dashboardApi.getAllAlbumsCatalog(
      PAGE_LIMIT,
      append ? cursor.value : null,
      controller.signal,
      search.value,
      sort.value,
    )
    if (requestController !== controller || controller.signal.aborted) return
    const result = response.data.data
    categoryInfo.value = result.category
    albums.value = append ? [...albums.value, ...(result.albums || [])] : result.albums || []
    cursor.value = result.next_cursor
    hasMore.value = Boolean(result.has_more)
    syncToCache()
  } catch (err: unknown) {
    if (requestController !== controller || controller.signal.aborted) return
    error.value = axios.isAxiosError(err) ? err.response?.data?.message || err.message : 'Gagal memuat album'
  } finally {
    if (requestController === controller) {
      isLoading.value = false
      isLoadingMore.value = false
    }
  }
}

const fetchInitialAlbums = async (force = false) => {
  if (!force && cached) return
  if (force) dashboardStore.clearExplorePageCache(ALL_ALBUMS_CACHE_ID)
  await requestAlbums()
}

const loadMoreAlbums = () => requestAlbums(true)

const searchAlbums = (query: string) => {
  search.value = query
  void router.replace({ query: { ...route.query, search: query || undefined } })
  const saved = dashboardStore.getExplorePageCache(ALL_ALBUMS_CACHE_ID, query, sortCacheKey())
  if (saved) {
    requestController?.abort()
    requestController = null
    albums.value = [...saved.albums]
    categoryInfo.value = saved.categoryInfo
    cursor.value = saved.cursor
    hasMore.value = saved.hasMore
    isLoading.value = false
    isLoadingMore.value = false
    error.value = null
    return
  }
  void requestAlbums()
}

const changeSort = (value: typeof sort.value) => {
  sort.value = value
  void router.replace({ query: { ...route.query, sort: value.mode, order: value.direction } })
  void requestAlbums()
}

const setupSentinelObserver = () => {
  if (!('IntersectionObserver' in window)) return

  sentinelObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && hasMore.value && !isLoading.value && !isLoadingMore.value) {
          void loadMoreAlbums()
        }
      })
    },
    {
      root: null,
      rootMargin: '300px 0px',
      threshold: 0.1,
    },
  )

  if (sentinelRef.value) {
    sentinelObserver.observe(sentinelRef.value)
  }
}

onMounted(async () => {
  if (!cached) {
    await fetchInitialAlbums()
  }
  setupSentinelObserver()
})

onUnmounted(() => {
  requestController?.abort()
  if (sentinelObserver) {
    sentinelObserver.disconnect()
    sentinelObserver = null
  }
})
</script>

<template>
  <AlbumCatalogPage
    v-model:albums="albums"
    :embedded="embedded"
    :initial-search="initialSearch"
    server-sort
    :initial-sort-mode="sort.mode"
    :initial-sort-direction="sort.direction"
    title="All Albums"
    badge="Catalog"
    subtitle="Browse through all albums available in the catalog"
    :is-loading="isLoading"
    :error="error"
    loaded-count
    @refresh="fetchInitialAlbums(true)"
    @search="searchAlbums"
    @sort="changeSort"
  >
    <div ref="sentinelRef" class="all-albums-page__sentinel">
      <div v-if="isLoadingMore" class="all-albums-page__spinner-wrap" role="status">
        <span class="all-albums-page__spinner"></span>
        <span>Loading more albums...</span>
      </div>
      <div v-else-if="!isLoading && !hasMore && albums.length" class="all-albums-page__end-text">
        You have reached the end of the albums
      </div>
    </div>
  </AlbumCatalogPage>
</template>

<style scoped>
.all-albums-page__sentinel {
  padding: 3rem 0 1rem;
  display: flex;
  justify-content: center;
  align-items: center;
}

.all-albums-page__spinner-wrap {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--color-text-muted, #a1a1aa);
  font-size: 0.875rem;
  font-weight: 500;
}

.all-albums-page__spinner {
  width: 20px;
  height: 20px;
  border: 2px solid rgba(255, 255, 255, 0.2);
  border-top-color: var(--color-primary, #6366f1);
  border-radius: 50%;
  animation: allAlbumsPageSpin 0.7s linear infinite;
}

@keyframes allAlbumsPageSpin {
  to {
    transform: rotate(360deg);
  }
}

.all-albums-page__end-text {
  font-size: 0.875rem;
  color: var(--color-text-muted, #71717a);
  padding: 1rem 1.5rem;
  background: var(--color-surface-raised, rgba(255, 255, 255, 0.03));
  border-radius: 9999px;
  border: 1px solid var(--color-border, rgba(255, 255, 255, 0.06));
}
</style>