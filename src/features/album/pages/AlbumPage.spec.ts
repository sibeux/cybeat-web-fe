import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import AlbumPage from './AlbumPage.vue'
import type { Song } from '../types/song.types'

const mockRoute = reactive({
  name: 'album',
  params: { type: 'playlist', id: '1' },
  query: {},
})

const mockRouter = {
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}

vi.mock('vue-router', () => ({
  useRoute: () => mockRoute,
  useRouter: () => mockRouter,
}))

const mockGetSongsV2 = vi.fn()
vi.mock('../api/album.api', () => ({
  albumApi: {
    getSongsV2: (...args: unknown[]) => mockGetSongsV2(...args),
  },
}))

const mockPlaylistList = vi.fn()
vi.mock('@/features/dashboard/api/playlist.api', () => ({
  playlistApi: {
    list: (...args: unknown[]) => mockPlaylistList(...args),
    update: vi.fn(),
  },
}))

const mockPinStatus = vi.fn()
vi.mock('../api/pin.api', () => ({
  pinApi: {
    status: (...args: unknown[]) => mockPinStatus(...args),
  },
}))

vi.mock('../api/playlist-tracks.api', () => ({
  playlistTracksApi: {
    add: vi.fn(),
    addMany: vi.fn(),
    remove: vi.fn(),
    removeMany: vi.fn(),
  },
}))

vi.mock('@/features/catalog/api/catalog.api', () => ({
  catalogApi: {
    getAlbum: vi.fn(),
    updateCatalog: vi.fn(),
  },
}))

vi.mock('@/features/artist/api/artist.api', () => ({
  artistApi: {
    getAllArtists: vi.fn(),
  },
}))

vi.mock('@/core/shared/composables/useTitle', () => ({
  useTitle: vi.fn(),
}))

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id_music: 1,
    title: 'Track One',
    artist: 'Artist One',
    album: 'Secret Old Album Title',
    cover: null,
    bg_color: '#222222',
    music_quality: 'lossless',
    sample_rate: '44.1',
    codec_name: 'flac',
    ...overrides,
  } as Song
}

function mountAlbumPage() {
  return mount(AlbumPage, {
    props: { embedded: true },
    global: {
      plugins: [createPinia()],
      directives: {
        'img-cache': () => {},
      },
      stubs: {
        ArtistLinks: true,
        Transition: false,
      },
    },
  })
}

describe('AlbumPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockRoute.name = 'album'
    mockRoute.params = { type: 'playlist', id: '1' }
    mockRoute.query = {}
    window.history.replaceState({}, '', '/')

    mockPinStatus.mockResolvedValue({ data: { data: { pinned: false } } })
    mockPlaylistList.mockResolvedValue({
      data: {
        data: [
          { id: 1, title: 'Playlist One', cover: null },
          { id: 2, title: 'Playlist Two', cover: null },
        ],
      },
    })
    mockGetSongsV2.mockResolvedValue({
      data: {
        data: [makeSong()],
        meta: { total: 1, has_more: false, next_cursor: null },
      },
    })
  })

  it.each([
    ['category', 'Category'],
    ['playlist', 'Playlist'],
    ['album', 'Album'],
  ])('displays "%s" hero type badge as "%s"', async (routeType, expectedLabel) => {
    mockRoute.params = { type: routeType, id: '1' }

    const wrapper = mountAlbumPage()
    await flushPromises()

    expect(wrapper.find('.album-page__hero-type').text()).toBe(expectedLabel)
  })

  it('does not flash previous playlist song album title while switching playlists', async () => {
    mockRoute.params = { type: 'playlist', id: '1' }
    window.history.replaceState({ albumName: 'Playlist One' }, '', '/playlist/1')

    const wrapper = mountAlbumPage()
    await flushPromises()

    expect(wrapper.find('.album-page__hero-title').text()).toBe('Playlist One')
    expect(wrapper.findAll('tbody .song-list__tr')).toHaveLength(1)

    // Delay the next playlist metadata & songs responses so we can inspect the in-flight state.
    const nextPlaylistDeferred = createDeferred<{ data: { data: Array<{ id: number; title: string; cover: null }> } }>()
    const nextSongsDeferred = createDeferred<{ data: { data: Song[]; meta: { total: number; has_more: boolean; next_cursor: null } } }>()
    mockPlaylistList.mockReturnValueOnce(nextPlaylistDeferred.promise)
    mockGetSongsV2.mockReturnValueOnce(nextSongsDeferred.promise)

    window.history.replaceState({}, '', '/playlist/2')
    mockRoute.params = { type: 'playlist', id: '2' }
    await wrapper.vm.$nextTick()

    const titleWhileLoading = wrapper.find('.album-page__hero-title').text()
    expect(titleWhileLoading).not.toBe('Secret Old Album Title')
    expect(wrapper.findAll('tbody .song-list__tr')).toHaveLength(0)
    expect(wrapper.find('.album-page__state').text()).toContain('Loading songs...')
    expect(wrapper.text()).not.toContain('No songs found.')

    nextPlaylistDeferred.resolve({
      data: {
        data: [
          { id: 1, title: 'Playlist One', cover: null },
          { id: 2, title: 'Playlist Two', cover: null },
        ],
      },
    })
    nextSongsDeferred.resolve({
      data: {
        data: [makeSong({ id_music: 2, title: 'Track Two', album: 'Second Album' })],
        meta: { total: 1, has_more: false, next_cursor: null },
      },
    })
    await flushPromises()

    expect(wrapper.find('.album-page__hero-title').text()).toBe('Playlist Two')
  })

  it('does not flash previous category song album title while switching categories', async () => {
    mockRoute.params = { type: 'category', id: '1' }
    window.history.replaceState({ albumName: 'IndoPride' }, '', '/category/1')

    const wrapper = mountAlbumPage()
    await flushPromises()

    expect(wrapper.find('.album-page__hero-title').text()).toBe('IndoPride')

    const nextSongsDeferred = createDeferred<{ data: { data: Song[]; meta: { total: number; has_more: boolean; next_cursor: null } } }>()
    mockGetSongsV2.mockReturnValueOnce(nextSongsDeferred.promise)

    window.history.replaceState({}, '', '/category/2')
    mockRoute.params = { type: 'category', id: '2' }
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.album-page__hero-title').text()).not.toBe('Secret Old Album Title')
    expect(wrapper.findAll('tbody .song-list__tr')).toHaveLength(0)

    nextSongsDeferred.resolve({
      data: {
        data: [makeSong({ id_music: 3, title: 'Track Three', album: 'Another Album' })],
        meta: { total: 1, has_more: false, next_cursor: null },
      },
    })
    await flushPromises()

    expect(wrapper.find('.album-page__hero-title').text()).not.toBe('Another Album')
  })
})
