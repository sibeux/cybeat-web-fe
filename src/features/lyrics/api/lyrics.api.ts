import apiClient from '@/core/infrastructure/http/axios'
import type { ApiSuccessResponse } from '@/core/shared/types/api.types'
import type { LyricsRecord, SaveLyricsPayload } from '../types/lyrics.types'

export const lyricsApi = {
  getLyrics(musicId: number, signal?: AbortSignal) {
    return apiClient.get<ApiSuccessResponse<LyricsRecord>>('/music/lyrics/', {
      params: { music_id: musicId },
      signal,
    })
  },

  saveLyrics(payload: SaveLyricsPayload) {
    return apiClient.put<ApiSuccessResponse<LyricsRecord>>('/music/lyrics/', payload)
  },

  deleteLyrics(musicId: number) {
    return apiClient.delete<ApiSuccessResponse<{ music_id: number; deleted: boolean }>>('/music/lyrics/', {
      params: { music_id: musicId },
    })
  },
}
