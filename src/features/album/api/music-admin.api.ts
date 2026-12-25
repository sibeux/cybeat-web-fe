import apiClient from '@/core/infrastructure/http/axios'
import type { ArtistLink } from '../types/song.types'

export interface EditableMusicMetadata {
  id_music: number
  title: string
  artist: string
  artists: ArtistLink[]
  cover: string
  disc_number: number
  metadata_id_music: number | null
  codec_name: string | null
  music_quality: string | null
  sample_rate: string | null
  bit_rate: string | null
  bits_per_raw_sample: string | null
}

export interface UpdateMusicMetadataPayload {
  music_id: number
  title?: string
  artist?: string
  cover?: string | null
  disc_number?: number
  artist_ids?: number[]
  codec_name?: string | null
  music_quality?: string | null
  sample_rate?: string | null
  bit_rate?: string | null
  bits_per_raw_sample?: string | null
}

export const musicAdminApi = {
  getMusic(musicId: number) {
    return apiClient.get<{ status: string; data: { music: EditableMusicMetadata } }>('/admin/musics/edit/', {
      params: { music_id: musicId },
    })
  },

  updateMetadata(payload: UpdateMusicMetadataPayload) {
    return apiClient.patch<{ status: string; message: string; data: { music: EditableMusicMetadata } }>(
      '/admin/musics/edit/',
      payload,
    )
  },
}
