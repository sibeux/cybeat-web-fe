<script setup lang="ts">
  import { onMounted, onUnmounted, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import { useAuthStore } from '@/features/auth/index'
  import { usePlayerStore } from '@/features/album/store/player.store'
  import { SESSION_EXPIRED_EVENT, TOKEN_REFRESHED_EVENT } from '@/core/infrastructure/http/interceptors'
  import { decodeJwtPayload, isTokenExpired } from '@/features/auth/utils/jwt'
  import LoadingSpinner from '@/core/shared/components/LoadingSpinner.vue'
  import MusicPlayerWidget from '@/features/album/components/MusicPlayerWidget.vue'
  import LyricsOverlay from '@/features/lyrics/components/LyricsOverlay.vue'
  import AppSnackbar from '@/core/shared/components/AppSnackbar.vue'

  const router = useRouter()
  const authStore = useAuthStore()
  const playerStore = usePlayerStore()
  const TRANSIENT_RETRY_DELAY_MS = 30_000
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let isRefreshing = false

  /**
   * Application-level session expiration coordinator.
   *
   * The Axios interceptor dispatches SESSION_EXPIRED_EVENT when refresh fails
   * with a definitive auth rejection (401/400). App.vue handles it here — not
   * in the auth store — keeping the feature store free of DOM event dependencies.
   */
  function handleSessionExpired(): void {
    playerStore.closePlayer()
    authStore.clearSession()
    router.push('/login')
  }

  function handleTokenRefreshed(): void {
    authStore.syncFromStorage()
  }

  function handleStorageChange(event: StorageEvent): void {
    if (event.key === null || event.key === 'cybeat:access_token' || event.key === 'cybeat:refresh_token') {
      authStore.syncFromStorage()
    }
  }

  async function refreshIfNeeded(force = false): Promise<boolean> {
    if (isRefreshing || !authStore.isAuthenticated) return false
    isRefreshing = true
    try {
      return await authStore.refreshSession({ force })
    } finally {
      isRefreshing = false
    }
  }

  function handleOnlineOrVisible(): void {
    if (document.visibilityState === 'hidden') return
    if (authStore.isAuthenticated && authStore.accessToken && isTokenExpired(authStore.accessToken)) {
      void refreshIfNeeded(false).then((refreshed) => {
        scheduleTokenRefresh(refreshed ? undefined : TRANSIENT_RETRY_DELAY_MS)
      })
    }
  }

  function scheduleTokenRefresh(overrideDelayMs?: number): void {
    if (refreshTimer) {
      clearTimeout(refreshTimer)
      refreshTimer = null
    }

    const token = authStore.accessToken
    const expiration = token ? decodeJwtPayload(token)?.exp : undefined
    if (!expiration) return

    const computedDelay = expiration * 1_000 - Date.now() - 30_000
    const refreshDelay = overrideDelayMs ?? Math.max(1_000, computedDelay)
    refreshTimer = setTimeout(async () => {
      const refreshed = await refreshIfNeeded(true)
      // If refresh failed transiently (network/5xx), wait before retrying instead of spinning every 1s.
      scheduleTokenRefresh(refreshed ? undefined : TRANSIENT_RETRY_DELAY_MS)
    }, refreshDelay)
  }

  onMounted(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    window.addEventListener(TOKEN_REFRESHED_EVENT, handleTokenRefreshed)
    window.addEventListener('storage', handleStorageChange)
    window.addEventListener('online', handleOnlineOrVisible)
    document.addEventListener('visibilitychange', handleOnlineOrVisible)
  })

  watch(() => authStore.accessToken, () => scheduleTokenRefresh(), { immediate: true })

  onUnmounted(() => {
    window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    window.removeEventListener(TOKEN_REFRESHED_EVENT, handleTokenRefreshed)
    window.removeEventListener('storage', handleStorageChange)
    window.removeEventListener('online', handleOnlineOrVisible)
    document.removeEventListener('visibilitychange', handleOnlineOrVisible)
    if (refreshTimer) clearTimeout(refreshTimer)
  })
</script>

<template>
  <!-- Show a minimal loading screen while session is being restored.
       This prevents auth flicker (dashboard → login → dashboard). -->
  <div v-if="authStore.isInitializing" class="app-init" role="status" aria-label="Memuat aplikasi">
    <div class="app-init__logo" aria-hidden="true">
      <img src="/assets/images/logo.png" alt="Logo" width="48" height="48" class="app-init__logo-img" />
    </div>
    <LoadingSpinner size="sm" label="Memuat aplikasi..." />
  </div>

  <!-- Once session is restored, hand off to the router -->
  <template v-else>
    <RouterView />
    <LyricsOverlay />
    <MusicPlayerWidget />
    <AppSnackbar />
  </template>
</template>
