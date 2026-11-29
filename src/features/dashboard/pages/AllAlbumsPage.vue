<script setup lang="ts">
import { onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import AlbumCatalogPage from '../components/AlbumCatalogPage.vue'
import { useDashboardStore } from '../store/dashboard.store'
import { useTitle } from '@/core/shared/composables/useTitle'

defineProps<{ embedded?: boolean }>()
const dashboardStore = useDashboardStore()
const { albums, isLoading, error, searchQuery } = storeToRefs(dashboardStore)
useTitle(() => 'All Albums ? Cybeat')
const refresh = () => dashboardStore.fetchDashboardData(searchQuery.value, true)
const searchAlbums = (query: string) => {
  searchQuery.value = query
  void dashboardStore.fetchDashboardData(query, true)
}
onMounted(() => dashboardStore.fetchDashboardData(searchQuery.value, false))
</script>

<template>
  <AlbumCatalogPage
    v-model:albums="albums"
    :embedded="embedded"
    :initial-search="searchQuery"
    title="All Albums"
    badge="Catalog"
    subtitle="Browse through all albums available in the catalog"
    :is-loading="isLoading"
    :error="error"
    @refresh="refresh"
    @search="searchAlbums"
  />
</template>
