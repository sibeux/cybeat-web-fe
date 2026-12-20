import apiClient from '@/core/infrastructure/http/axios'
import type { ApiSuccessResponse } from '@/core/shared/types/api.types'
import type { Song } from '../types/song.types'

export interface SetRecentMusicPayload {
  music_id: number;
  album_id: number;
  album_type: string;
}

export interface SetRecentMusicResponse {
  status: string;
  message: string;
  codec?: {
    bits_per_raw_sample: string;
    sample_rate: string;
    bit_rate: string;
    codec_name: string;
    music_quality: string;
  } | null;
  dominant_color?: {
    bg_color: string;
    text_color: string;
  } | null;
}

export interface GetSongsParams {
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
  signal?: AbortSignal;
}

export interface GetSongsV2Params extends GetSongsParams {
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
}

export interface SongsV2Meta {
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  total: number | null;
}

export interface SongsV2Response {
  status: 'success';
  data: Song[];
  meta: SongsV2Meta;
}

export interface SongIdsV2Response {
  status: 'success';
  data: number[];
  meta: {
    total: number;
  };
}

export interface SongsByIdsV2Response {
  status: 'success';
  data: Song[];
  meta: {
    requested: number;
    returned: number;
  };
}

export const albumApi = {
  getSongs(type: string, uid: number, options?: GetSongsParams) {
    const params: Record<string, any> = {
      type,
      uid,
    }

    if (options?.search && options.search.trim() !== '') {
      params.search = options.search.trim()
    }

    if (options?.sort) {
      params.sort = options.sort
    }

    if (options?.order) {
      params.order = options.order
    }

    return apiClient.get<ApiSuccessResponse<Song[]>>(`/music/song/`, {
      params,
      signal: options?.signal,
    })
  },
  getSongsV2(type: string, uid: number, options?: GetSongsV2Params) {
    const params: Record<string, any> = {
      type,
      uid,
    }

    if (options?.limit) {
      params.limit = options.limit
    }

    if (options?.cursor) {
      params.cursor = options.cursor
    }

    if (options?.include_total !== undefined) {
      params.include_total = options.include_total ? 1 : 0
    }

    if (options?.search && options.search.trim() !== '') {
      params.search = options.search.trim()
    }

    if (options?.sort) {
      params.sort = options.sort
    }

    if (options?.order) {
      params.order = options.order
    }

    return apiClient.get<SongsV2Response>(`/v2/music/songs/`, {
      params,
      signal: options?.signal,
    })
  },
  getSongIdsV2(type: string, uid: number, options?: { excludeAlac?: boolean; signal?: AbortSignal }) {
    const params: Record<string, any> = {
      type,
      uid,
    }
    if (options?.excludeAlac) {
      params.exclude_alac = 1
    }
    return apiClient.get<SongIdsV2Response>(`/v2/music/songs/ids/`, {
      params,
      signal: options?.signal,
    })
  },
  getSongsByIdsV2(ids: number[], signal?: AbortSignal) {
    return apiClient.post<SongsByIdsV2Response>(`/v2/music/songs/by-ids/`, { ids }, { signal })
  },
  setRecentMusic(payload: SetRecentMusicPayload) {
    const params = new URLSearchParams()
    params.append('music_id', payload.music_id.toString())
    params.append('album_id', payload.album_id.toString())
    params.append('album_type', payload.album_type)

    return apiClient.post<SetRecentMusicResponse>(`/recents_music`, params, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    })
  },
  getStreamUrl(musicId: number, fileType = 'audio', signal?: AbortSignal) {
    return apiClient.get(`/music/stream/`, {
      params: {
        music_id: musicId,
        file_type: fileType,
      },
      signal,
      timeout: 60000,
    })
  },
}
