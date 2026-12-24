<script setup lang="ts">
  import { computed, onUnmounted, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import AlbumCatalogPage from '@/features/dashboard/components/AlbumCatalogPage.vue'
  import type { Album } from '@/features/dashboard/types/album.types'
  import { APP_NAME } from '@/core/app/config/app.config'
  import { useTitle } from '@/core/shared/composables/useTitle'
  import { artistApi } from '../api/artist.api'
  import type { ArtistAlbum, ArtistLink } from '../types'

  defineProps<{ embedded?: boolean }>()

  const route = useRoute()
  const router = useRouter()
  const artistId = computed(() => Number(route.params.id))
  const artist = ref<ArtistLink | null>(null)
  const rawAlbums = ref<ArtistAlbum[]>([])
  const searchQuery = ref(typeof route.query.search === 'string' ? route.query.search : '')
  const isLoading = ref(true)
  const error = ref<string | null>(null)
  let requestController: AbortController | null = null

  useTitle(() => (artist.value ? `${artist.value.name} • Artist` : `Artist • ${APP_NAME}`))

  const catalogAlbums = computed<Album[]>(() => {
    const fallbackAuthor = artist.value?.name || ''
    const q = searchQuery.value.trim().toLowerCase()

    return rawAlbums.value
      .map<Album>((album) => ({
        id: album.id,
        type: 'album',
        title: album.title,
        cover: album.cover,
        bg_color: album.bg_color,
        author: album.author?.trim() || fallbackAuthor,
        played_at: null,
        pin_at: null,
        have_disc: album.have_disc ?? 0,
        created_at: '',
      }))
      .filter((album) => {
        if (!q) return true
        return (
          album.title.toLowerCase().includes(q) ||
          album.author.toLowerCase().includes(q)
        )
      })
  })

  const loadArtist = async () => {
    requestController?.abort()
    requestController = new AbortController()
    artist.value = null
    rawAlbums.value = []
    error.value = null

    if (!Number.isInteger(artistId.value) || artistId.value <= 0) {
      error.value = 'Invalid artist ID.'
      isLoading.value = false
      return
    }

    isLoading.value = true
    try {
      const response = await artistApi.getArtist(artistId.value, requestController.signal)
      artist.value = response.data.data.artist
      rawAlbums.value = response.data.data.albums || []
    } catch (err: any) {
      if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return
      error.value = err.response?.data?.message || err.message || 'Failed to load artist.'
    } finally {
      isLoading.value = false
    }
  }

  const handleSearch = (query: string) => {
    searchQuery.value = query
    void router.replace({ query: { ...route.query, search: query || undefined } })
  }

  watch(
    artistId,
    () => {
      searchQuery.value = typeof route.query.search === 'string' ? route.query.search : ''
      void loadArtist()
    },
    { immediate: true },
  )

  onUnmounted(() => {
    requestController?.abort()
  })
</script>

<template>
  <AlbumCatalogPage
    :key="artistId"
    :albums="catalogAlbums"
    :embedded="embedded"
    :initial-search="searchQuery"
    :title="artist?.name || 'Artist'"
    badge="Artist"
    subtitle="Albums featuring this artist"
    :is-loading="isLoading"
    :error="error"
    @refresh="loadArtist"
    @search="handleSearch"
  />
</template>
