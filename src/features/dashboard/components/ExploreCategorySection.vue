<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { dashboardApi } from '../api/dashboard.api'
import { useDashboardStore } from '../store/dashboard.store'
import type { Album } from '../types/album.types'

const props = withDefaults(
  defineProps<{
    categoryId: number
    categoryName: string
    badgeLabel?: string
    isPlayingAlbum?: (item: Album) => boolean
  }>(),
  {
    badgeLabel: '',
    isPlayingAlbum: () => false,
  },
)

const emit = defineEmits<{
  (e: 'albumClick', item: Album): void
  (e: 'albumContextMenu', payload: { event: MouseEvent; item: Album }): void
}>()

const dashboardStore = useDashboardStore()
const cachedAlbums = dashboardStore.exploreCategories[props.categoryId]

const albums = ref<Album[]>(cachedAlbums ? [...cachedAlbums] : [])
const isLoading = ref(false)
const isInitialLoaded = ref(Boolean(cachedAlbums && cachedAlbums.length > 0))
const error = ref<string | null>(null)
const sectionRef = ref<HTMLElement | null>(null)
const scrollRowRef = ref<HTMLElement | null>(null)
const canScrollPrevious = ref(false)
const canScrollNext = ref(false)

let observer: IntersectionObserver | null = null
let resizeObserver: ResizeObserver | null = null
const requestController = new AbortController()

const DEFAULT_COVER = '/assets/images/placeholder_cover_music.png'

const resolveCoverUrl = (cover: unknown) => {
  if (typeof cover !== 'string' || !cover) return DEFAULT_COVER
  if (cover.startsWith('http') || cover.startsWith('data:')) return cover

  if (cover.includes('cover_url=cdncloudflare/')) {
    const match = cover.match(/cover_url=cdncloudflare\/(.*)/)
    if (match && match[1]) return `https://cdn.sibeux.my.id/${match[1]}`
  }

  return `https://${cover}`
}

const handleCoverError = (e: Event) => {
  const img = e.target as HTMLImageElement
  if (img.dataset.fallbackApplied) return
  img.dataset.fallbackApplied = 'true'
  img.src = DEFAULT_COVER
}

const updateScrollState = () => {
  const row = scrollRowRef.value
  canScrollPrevious.value = !!row && row.scrollLeft > 1
  canScrollNext.value = !!row && row.scrollWidth - row.clientWidth - row.scrollLeft > 1
}

const scrollRow = (direction: number) => {
  const row = scrollRowRef.value
  if (!row) return
  row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: 'smooth' })
}

watch([scrollRowRef, () => albums.value.length], () => {
  resizeObserver?.disconnect()
  updateScrollState()
  const row = scrollRowRef.value
  if (!row || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(updateScrollState)
  resizeObserver.observe(row)
  if (row.firstElementChild) resizeObserver.observe(row.firstElementChild)
}, { flush: 'post' })

const loadAlbums = async (isInitial = false) => {
  if (isInitial && isInitialLoaded.value && albums.value.length > 0) return
  if (isLoading.value) return
  isLoading.value = true
  error.value = null

  try {
    // Muat 10 album untuk carousel horizontal
    const response = await dashboardApi.getExploreAlbums(props.categoryId, 10, null, requestController.signal)
    if (requestController.signal.aborted) return
    const result = response.data.data
    const loaded = result.albums || []

    albums.value = loaded
    dashboardStore.setExploreCategoryAlbums(props.categoryId, loaded)
    isInitialLoaded.value = true
  } catch (err: any) {
    if (requestController.signal.aborted) return
    if (isInitial) {
      error.value = err?.response?.data?.message || err?.message || 'Gagal memuat album'
    }
  } finally {
    isLoading.value = false
  }
}

onMounted(() => {
  window.addEventListener('resize', updateScrollState)

  // Jika sudah ada album dari cache, tidak perlu fetch ulang lagi
  if (isInitialLoaded.value && albums.value.length > 0) {
    return
  }

  if (!('IntersectionObserver' in window)) {
    loadAlbums(true)
    return
  }

  observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && !isInitialLoaded.value) {
          loadAlbums(true)
          if (sectionRef.value && observer) {
            observer.unobserve(sectionRef.value)
          }
        }
      })
    },
    {
      root: null,
      rootMargin: '180px 0px',
      threshold: 0.05,
    },
  )

  if (sectionRef.value) {
    observer.observe(sectionRef.value)
  }
})

onUnmounted(() => {
  requestController.abort()
  window.removeEventListener('resize', updateScrollState)
  resizeObserver?.disconnect()
  if (observer) {
    observer.disconnect()
    observer = null
  }
})
</script>

<template>
  <div ref="sectionRef" class="explore-section">
    <div class="explore-section__header">
      <div class="explore-section__title-group">
        <h2 class="explore-section__title">
          Explore {{ categoryName }} New Albums
        </h2>
        <span v-if="badgeLabel" class="explore-section__badge">{{ badgeLabel }}</span>
      </div>

      <!-- Show More inside dashboard -->
      <div class="explore-section__actions">
        <router-link
          :to="{ path: '/', query: { category: categoryId } }"
          class="explore-section__show-more-link"
          title="Show category albums"
        >
          <span>Show More</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </router-link>
      </div>
    </div>

    <!-- Error State -->
    <div v-if="error && !isInitialLoaded" class="explore-section__error">
      <span>{{ error }}</span>
      <button type="button" class="explore-section__retry-btn" @click="loadAlbums(true)">
        Try Again
      </button>
    </div>

    <!-- Skeletons while Initial Loading -->
    <div v-else-if="!isInitialLoaded && isLoading" class="explore-section__scroll-row">
      <div v-for="i in 6" :key="`skel-${i}`" class="explore-skeleton-card explore-section__scroll-item">
        <div class="explore-skeleton-cover"></div>
        <div class="dashboard__album-info">
          <h3 class="dashboard__album-title explore-skeleton-title">&nbsp;</h3>
          <p class="dashboard__album-artist explore-skeleton-subtitle">&nbsp;</p>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div v-else-if="isInitialLoaded && albums.length === 0" class="explore-section__empty">
      There are no albums in this category yet.
    </div>

    <!-- Right Scrollable Row -->
    <div
      v-else
      class="explore-section__scroll-container"
      :class="{
        'explore-section__scroll-container--fade-left': canScrollPrevious,
        'explore-section__scroll-container--fade-right': canScrollNext,
      }"
    >
      <button
        v-show="canScrollPrevious"
        type="button"
        class="explore-section__nav-btn explore-section__nav-btn--previous"
        :disabled="!canScrollPrevious"
        :aria-label="`Previous ${categoryName} albums`"
        title="Previous albums"
        @click="scrollRow(-1)"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
      <button
        v-show="canScrollNext"
        type="button"
        class="explore-section__nav-btn explore-section__nav-btn--next"
        :disabled="!canScrollNext"
        :aria-label="`Next ${categoryName} albums`"
        title="Next albums"
        @click="scrollRow(1)"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
      <div ref="scrollRowRef" class="explore-section__scroll-row" @scroll.passive="updateScrollState">
        <div
          v-for="item in albums"
          :key="item.id"
          class="dashboard__album-card explore-section__scroll-item"
          :class="{ 'dashboard__album-card--playing': isPlayingAlbum(item) }"
          @click="emit('albumClick', item)"
          @contextmenu.prevent.stop="emit('albumContextMenu', { event: $event, item })"
        >
          <div
            class="dashboard__album-cover"
            :style="{ backgroundColor: item.bg_color || 'var(--color-surface-raised)' }"
          >
            <img
              v-img-cache="resolveCoverUrl(item.cover)"
              :alt="item.title"
              loading="lazy"
              @error="handleCoverError"
            />

            <!-- Disc badge -->
            <span v-if="item.have_disc" class="explore-section__disc-badge" title="Have Disc">
              <svg viewBox="0 0 24 24" fill="currentColor" width="12" height="12">
                <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Disc
            </span>

            <div
              v-if="isPlayingAlbum(item)"
              class="dashboard__album-playing-indicator"
              aria-label="Playing now"
            >
              <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
            </div>
          </div>

          <div class="dashboard__album-info">
            <div class="dashboard__album-title-row">
              <svg
                v-if="item.pin_at"
                class="dashboard__album-pin-icon"
                viewBox="0 0 24 24"
                fill="currentColor"
                title="Pinned"
                aria-label="Pinned"
              >
                <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6l.8.8.8-.8v-6H18v-2l-2-2z" />
              </svg>
              <h3
                class="dashboard__album-title"
                :class="{ 'dashboard__album-title--playing': isPlayingAlbum(item) }"
                :title="item.title"
              >
                {{ item.title }}
              </h3>
            </div>
            <p
              class="dashboard__album-artist"
              :class="{ 'dashboard__album-artist--playing': isPlayingAlbum(item) }"
              :title="item.author"
            >
              {{ item.author }}
            </p>
          </div>
        </div>

        <!-- See All card at the end of scrollable row -->
        <router-link
          :to="{ path: '/', query: { category: categoryId } }"
          class="explore-section__see-all-card"
          title="See all category albums"
        >
          <div class="explore-section__see-all-circle">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </div>
          <span class="explore-section__see-all-text">See All</span>
          <span class="explore-section__see-all-sub">{{ categoryName }}</span>
        </router-link>
      </div>
    </div>
  </div>
</template>

<style scoped src="./ExploreSection.css"></style>
