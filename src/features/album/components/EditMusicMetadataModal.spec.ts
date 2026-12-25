import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import EditMusicMetadataModal from './EditMusicMetadataModal.vue'
import type { Song } from '../types/song.types'

const mockGetMusic = vi.fn()
const mockUpdateMetadata = vi.fn()

vi.mock('../api/music-admin.api', () => ({
  musicAdminApi: {
    getMusic: (...args: unknown[]) => mockGetMusic(...args),
    updateMetadata: (...args: unknown[]) => mockUpdateMetadata(...args),
  },
}))

vi.mock('@/features/artist/composables/useArtistLookup', () => ({
  useArtistLookup: () => ({
    results: ref([{ id_artist: 10, name: 'Artist One', song_count: 5 }]),
    isSearching: ref(false),
    error: ref(''),
    search: vi.fn(),
    cancel: vi.fn(),
  }),
}))

const sampleSong: Song = {
  id_music: 42,
  title: 'Old Title',
  artist: 'Artist One',
  artists: [{ id_artist: 10, name: 'Artist One' }],
  cover: 'https://example.com/old.jpg',
  disc_number: 1,
  album: 'Test Album',
  metadata_id_music: 42,
  codec_name: 'flac',
  music_quality: 'lossless',
  sample_rate: '44.1',
  bit_rate: '900',
  bits_per_raw_sample: '16',
  bg_color: null,
  text_color: null,
  cache_music_id: null,
}

describe('EditMusicMetadataModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMusic.mockResolvedValue({
      data: {
        data: {
          music: {
            id_music: 42,
            title: 'Old Title',
            artist: 'Artist One',
            artists: [{ id_artist: 10, name: 'Artist One' }],
            cover: 'https://example.com/old.jpg',
            disc_number: 1,
            metadata_id_music: 42,
            codec_name: 'flac',
            music_quality: 'lossless',
            sample_rate: '44.1',
            bit_rate: '900',
            bits_per_raw_sample: '16',
          },
        },
      },
    })
  })

  it('loads music metadata when opened and submits updated fields', async () => {
    const updatedMusic = {
      id_music: 42,
      title: 'New Title',
      artist: 'Artist One',
      artists: [{ id_artist: 10, name: 'Artist One' }],
      cover: 'https://example.com/new.jpg',
      disc_number: 2,
      metadata_id_music: 42,
      codec_name: 'flac',
      music_quality: 'lossless',
      sample_rate: '96',
      bit_rate: '1800',
      bits_per_raw_sample: '24',
    }
    mockUpdateMetadata.mockResolvedValue({
      data: { status: 'success', message: 'Updated', data: { music: updatedMusic } },
    })

    const wrapper = mount(EditMusicMetadataModal, {
      props: { open: false, song: sampleSong },
      global: { stubs: { Teleport: true } },
    })

    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(mockGetMusic).toHaveBeenCalledWith(42)

    const inputs = wrapper.findAll('input')
    await inputs[0].setValue('New Title')
    await inputs[2].setValue('https://example.com/new.jpg')
    await inputs[3].setValue('2')

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mockUpdateMetadata).toHaveBeenCalledWith(
      expect.objectContaining({
        music_id: 42,
        title: 'New Title',
        artist: 'Artist One',
        cover: 'https://example.com/new.jpg',
        disc_number: 2,
        artist_ids: [10],
      }),
    )
    expect(wrapper.emitted('updated')?.[0]).toEqual([updatedMusic])
  })

  it('displays server error when update fails', async () => {
    mockUpdateMetadata.mockRejectedValue({
      response: { data: { message: 'Title cannot be empty.' } },
    })

    const wrapper = mount(EditMusicMetadataModal, {
      props: { open: false, song: sampleSong },
      global: { stubs: { Teleport: true } },
    })

    await wrapper.setProps({ open: true })
    await flushPromises()

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toBe('Title cannot be empty.')
    expect(wrapper.emitted('updated')).toBeUndefined()
  })

  it('locks background scroll while open and restores it on close', async () => {
    document.body.style.overflow = 'auto'
    document.documentElement.style.overflow = 'auto'

    const wrapper = mount(EditMusicMetadataModal, {
      props: { open: false, song: sampleSong },
      global: { stubs: { Teleport: true } },
    })

    expect(document.body.style.overflow).toBe('auto')

    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.documentElement.style.overflow).toBe('hidden')

    await wrapper.setProps({ open: false })
    expect(document.body.style.overflow).toBe('auto')
    expect(document.documentElement.style.overflow).toBe('auto')

    await wrapper.setProps({ open: true })
    expect(document.body.style.overflow).toBe('hidden')
    wrapper.unmount()
    expect(document.body.style.overflow).toBe('auto')
    expect(document.documentElement.style.overflow).toBe('auto')
  })
})
