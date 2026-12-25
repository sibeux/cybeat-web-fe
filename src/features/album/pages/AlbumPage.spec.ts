import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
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

const mountedWrappers: VueWrapper[] = []

function mountAlbumPage() {
  const wrapper = mount(AlbumPage, {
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
  mountedWrappers.push(wrapper)
  return wrapper
}

describe('AlbumPage', () => {
  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
  })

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

  it('separates songs per disc and resets track numbers when an album has multiple discs', async () => {
    mockRoute.params = { type: 'album', id: '10' }
    window.history.replaceState({ albumName: 'Double Disc Album', haveDisc: true }, '', '/album/10')
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Disc 1 Track A', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Disc 2 Track A', disc_number: 2 }),
          makeSong({ id_music: 3, title: 'Disc 1 Track B', disc_number: 1 }),
          makeSong({ id_music: 4, title: 'Disc 2 Track B', disc_number: 2 }),
          makeSong({ id_music: 5, title: 'Disc 2 Track C', disc_number: 2 }),
        ],
        meta: { total: 5, has_more: false, next_cursor: null },
      },
    })

    const wrapper = mountAlbumPage()
    await flushPromises()

    const discHeaders = wrapper.findAll('.song-list__disc-row')
    expect(discHeaders).toHaveLength(2)
    expect(discHeaders[0].text()).toContain('Disc 1')
    expect(discHeaders[0].text()).toContain('2 songs')
    expect(discHeaders[1].text()).toContain('Disc 2')
    expect(discHeaders[1].text()).toContain('3 songs')

    const rows = wrapper.findAll('tbody tr')
    expect(rows.map((r) => (r.classes('song-list__disc-row') ? r.find('.song-list__disc-title').text() : `${r.find('.song-list__td--index').text()}:${r.find('.song-list__title').text()}`))).toEqual([
      'Disc 1',
      '1:Disc 1 Track A',
      '2:Disc 1 Track B',
      'Disc 2',
      '1:Disc 2 Track A',
      '2:Disc 2 Track B',
      '3:Disc 2 Track C',
    ])
  })

  it('auto-detects multi-disc albums from song disc_number even without history.state.haveDisc', async () => {
    mockRoute.params = { type: 'album', id: '11' }
    window.history.replaceState({ albumName: 'Direct URL Album' }, '', '/album/11')
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 10, title: 'Opening', disc_number: 1 }),
          makeSong({ id_music: 11, title: 'Encore', disc_number: 2 }),
        ],
        meta: { total: 2, has_more: false, next_cursor: null },
      },
    })

    const wrapper = mountAlbumPage()
    await flushPromises()

    const discHeaders = wrapper.findAll('.song-list__disc-row')
    expect(discHeaders).toHaveLength(2)
    expect(discHeaders[0].text()).toContain('Disc 1')
    expect(discHeaders[0].text()).toContain('1 song')
    expect(discHeaders[1].text()).toContain('Disc 2')
    expect(discHeaders[1].text()).toContain('1 song')
  })

  it('does not show disc headers for regular single-disc albums or playlists', async () => {
    mockRoute.params = { type: 'album', id: '12' }
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Song A', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Song B', disc_number: 1 }),
        ],
        meta: { total: 2, has_more: false, next_cursor: null },
      },
    })

    const albumWrapper = mountAlbumPage()
    await flushPromises()
    expect(albumWrapper.findAll('.song-list__disc-row')).toHaveLength(0)

    mockRoute.params = { type: 'playlist', id: '1' }
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Playlist Song A', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Playlist Song B', disc_number: 2 }),
        ],
        meta: { total: 2, has_more: false, next_cursor: null },
      },
    })

    const playlistWrapper = mountAlbumPage()
    await flushPromises()
    expect(playlistWrapper.findAll('.song-list__disc-row')).toHaveLength(0)
  })

  it('filters matching songs while preserving disc grouping during search', async () => {
    mockRoute.params = { type: 'album', id: '13' }
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Sunrise', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Midnight', disc_number: 1 }),
          makeSong({ id_music: 3, title: 'Sunset', disc_number: 2 }),
        ],
        meta: { total: 3, has_more: false, next_cursor: null },
      },
    })

    const wrapper = mountAlbumPage()
    await flushPromises()

    await wrapper.find('.album-page__search-input').setValue('sun')

    const discHeaders = wrapper.findAll('.song-list__disc-row')
    expect(discHeaders).toHaveLength(2)
    expect(discHeaders[0].text()).toContain('Disc 1')
    expect(discHeaders[0].text()).toContain('1 song')
    expect(discHeaders[1].text()).toContain('Disc 2')
    expect(discHeaders[1].text()).toContain('1 song')
    expect(wrapper.findAll('tbody .song-list__tr')).toHaveLength(2)
  })

  it('hides sort controls and locks order to default while keeping search for disc albums', async () => {
    mockRoute.params = { type: 'album', id: '14' }
    window.history.replaceState({ albumName: 'Disc Locked Sort', haveDisc: true }, '', '/album/14')
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Zebra', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Alpha', disc_number: 1 }),
          makeSong({ id_music: 3, title: 'Bravo', disc_number: 2 }),
        ],
        meta: { total: 3, has_more: false, next_cursor: null },
      },
    })

    const wrapper = mountAlbumPage()
    await flushPromises()

    expect(wrapper.find('.album-page__search-input').exists()).toBe(true)
    expect(wrapper.find('.album-page__sort-wrapper').exists()).toBe(false)
    expect(wrapper.findAll('.song-list__th--sortable')).toHaveLength(0)
    expect(wrapper.findAll('.song-list__th-arrow')).toHaveLength(0)

    // Clicking headers should not change the locked default order.
    await wrapper.find('.song-list__th--title').trigger('click')
    await wrapper.find('.song-list__th--artist').trigger('click')
    await wrapper.find('.song-list__th--index').trigger('click')

    expect(wrapper.findAll('.song-list__title').map((el) => el.text())).toEqual([
      'Zebra',
      'Alpha',
      'Bravo',
    ])
  })

  it('starts playlist metadata and songs requests in parallel', async () => {
    const playlistDeferred = createDeferred<{ data: { data: Array<{ id: number; title: string; cover: null }> } }>()
    const songsDeferred = createDeferred<{ data: { data: Song[]; meta: { total: number; has_more: boolean; next_cursor: null } } }>()
    mockPlaylistList.mockReturnValueOnce(playlistDeferred.promise)
    mockGetSongsV2.mockReturnValueOnce(songsDeferred.promise)
    mockRoute.params = { type: 'playlist', id: '1' }

    const wrapper = mountAlbumPage()
    await wrapper.vm.$nextTick()

    expect(mockPlaylistList).toHaveBeenCalledTimes(1)
    expect(mockGetSongsV2).toHaveBeenCalledTimes(1)

    playlistDeferred.resolve({
      data: { data: [{ id: 1, title: 'Playlist One', cover: null }] },
    })
    songsDeferred.resolve({
      data: {
        data: [makeSong({ id_music: 1, title: 'Track One' })],
        meta: { total: 1, has_more: false, next_cursor: null },
      },
    })
    await flushPromises()

    expect(wrapper.find('.album-page__hero-title').text()).toBe('Playlist One')
    expect(wrapper.findAll('tbody .song-list__tr')).toHaveLength(1)
  })

  it('keeps sort controls visible for regular non-disc albums', async () => {
    mockRoute.params = { type: 'album', id: '15' }
    mockGetSongsV2.mockResolvedValueOnce({
      data: {
        data: [
          makeSong({ id_music: 1, title: 'Track A', disc_number: 1 }),
          makeSong({ id_music: 2, title: 'Track B', disc_number: 1 }),
        ],
        meta: { total: 2, has_more: false, next_cursor: null },
      },
    })

    const wrapper = mountAlbumPage()
    await flushPromises()

    expect(wrapper.find('.album-page__search-input').exists()).toBe(true)
    expect(wrapper.find('.album-page__sort-wrapper').exists()).toBe(true)
    expect(wrapper.findAll('.song-list__th--sortable')).toHaveLength(3)
  })
})
