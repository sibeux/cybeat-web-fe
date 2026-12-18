import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/features/auth/index'
import { isTokenExpired } from '@/features/auth/utils/jwt'
import { logger } from '@/core/infrastructure/logger'
import DashboardPage from '@/features/dashboard/pages/DashboardPage.vue'
import NProgress from 'nprogress'
import 'nprogress/nprogress.css'

const CHUNK_RELOAD_KEY = 'cybeat:chunk_reload_at'
const CHUNK_RELOAD_COOLDOWN_MS = 15_000

NProgress.configure({ showSpinner: false })
/**
 * Route meta type augmentation.
 * Enables typed route meta across the application.
 */
declare module 'vue-router' {
  interface RouteMeta {
    /** If true, user must be authenticated to access this route. */
    requiresAuth?: boolean
    /** If true, authenticated users are redirected away (e.g. /login, /register). */
    guestOnly?: boolean
    /** If true, the current user's display role must be admin. API still enforces authorization. */
    adminOnly?: boolean
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) {
      return { ...savedPosition, behavior: 'instant' }
    }
    return { top: 0, behavior: 'instant' }
  },
  routes: [
    // ─── Auth Routes ─────────────────────────────────────────────────────────
    {
      path: '/login',
      name: 'login',
      component: () => import('@/features/auth/pages/LoginPage.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@/features/auth/pages/RegisterPage.vue'),
      meta: { guestOnly: true },
    },

    // ─── Dashboard Route ──────────────────────────────────────────────────────
    {
      path: '/',
      name: 'dashboard',
      component: DashboardPage,
    },

    // ─── History Route ────────────────────────────────────────────────────────
    {
      path: '/history',
      name: 'history',
      component: () => import('@/features/history/pages/HistoryPage.vue'),
    },

    // ─── Album & Explore Route ────────────────────────────────────────────────
    {
      path: '/artist/:id',
      name: 'artist',
      component: () => import('@/features/artist/pages/ArtistPage.vue'),
    },

    {
      path: '/explore/:id',
      name: 'explore-category',
      component: () => import('@/features/dashboard/pages/ExploreCategoryPage.vue'),
    },

    {
      path: '/albums',
      name: 'all-albums',
      component: DashboardPage,
    },

    {
      path: '/:type/:id',
      name: 'album',
      component: () => import('@/features/album/pages/AlbumPage.vue'),
    },

    // ─── Logs Route ───────────────────────────────────────────────────────────
    {
      path: '/logs',
      name: 'logs',
      component: () => import('@/features/logs/pages/LogsPage.vue'),
    },

    {
      path: '/admin/users',
      name: 'admin-users',
      component: () => import('@/features/users/pages/UsersPage.vue'),
      meta: { requiresAuth: true, adminOnly: true },
    },
    {
      path: '/admin/artists',
      name: 'admin-artist-manage',
      component: () => import('@/features/artist/pages/ArtistManagePage.vue'),
      meta: { requiresAuth: true, adminOnly: true },
    },
    {
      path: '/admin/artists/merge',
      redirect: { path: '/admin/artists', query: { tool: 'merge' } },
    },
    {
      path: '/admin/artists/split',
      redirect: { path: '/admin/artists', query: { tool: 'split' } },
    },
    {
      path: '/admin/artists/edit',
      redirect: '/admin/artists',
    },

    // ─── 404 Fallback ─────────────────────────────────────────────────────────
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

/**
 * Navigation Guard
 *
 * Startup sequence guarantee:
 * - `restoreSession()` in main.ts sets `isInitializing = false` before mount.
 * - The router starts navigating only after `app.mount()` is called.
 * - Therefore `isInitializing` is always false by the time this guard runs.
 *
 * Guard behavior:
 * - requiresAuth + not authenticated → /login
 * - guestOnly + authenticated → /
 * - Otherwise → proceed
 */
router.beforeEach(async (to) => {
  NProgress.start()
  const authStore = useAuthStore()

  // Wait for initial session restoration so the guard makes decisions with final auth state.
  if (authStore.isInitializing) {
    await authStore.restoreSession()
  }

  if (authStore.isAuthenticated && authStore.accessToken) {
    if (isTokenExpired(authStore.accessToken)) {
      const refreshed = await authStore.refreshSession()
      if (!refreshed && !authStore.isAuthenticated) {
        logger.warn('RouterGuard', 'Session expired during navigation guard. Redirecting to login')
        return { name: 'login', query: { redirect: to.fullPath } }
      }
    }
  }

  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    logger.info('RouterGuard', `Protected route ${to.path} requires authentication. Redirecting to login`)
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  if (to.meta.adminOnly && authStore.user?.role !== 'admin') {
    logger.warn('RouterGuard', `Blocked non-admin navigation to ${to.path}`)
    return { name: 'dashboard' }
  }

  if (to.meta.guestOnly && authStore.isAuthenticated) {
    return { name: 'dashboard' }
  }

  return true
})

router.afterEach((to) => {
  NProgress.done()
  logger.info('Router', `Navigated to ${to.fullPath} (${String(to.name || 'unnamed')})`)
})

router.onError((error, to) => {
  NProgress.done()
  logger.error('Router', 'Router navigation error', error)

  const message = error instanceof Error ? error.message : String(error)
  const isChunkError =
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('error loading dynamically imported module')

  if (isChunkError && typeof window !== 'undefined') {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
    if (Date.now() - lastReload > CHUNK_RELOAD_COOLDOWN_MS) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
      window.location.assign(to?.fullPath || window.location.href)
    }
  }
})

export default router

