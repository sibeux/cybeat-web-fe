import { describe, expect, it } from 'vitest'
import router from './index'
import DashboardPage from '@/features/dashboard/pages/DashboardPage.vue'

describe('router', () => {
  it('renders album/playlist/category route inside DashboardPage so the left sidebar stays mounted', () => {
    const albumRoute = router.getRoutes().find((route) => route.name === 'album')

    expect(albumRoute).toBeDefined()
    expect(albumRoute?.path).toBe('/:type/:id')
    expect(albumRoute?.components?.default).toBe(DashboardPage)
  })
})
