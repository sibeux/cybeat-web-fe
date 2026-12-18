import apiClient from '@/core/infrastructure/http/axios'

interface PlaylistTrackResponse {
  status: string
  message?: string
  added_count?: number
  skipped_count?: number
  removed_count?: number
}

export const playlistTracksApi = {
  add(playlistId: number, songId: number) {
    return apiClient.post<PlaylistTrackResponse>('/music/playlist/tracks.php', {
      playlist_id: playlistId,
      song_id: songId,
    })
  },
  addMany(playlistId: number, songIds: number[]) {
    return apiClient.post<PlaylistTrackResponse>('/music/playlist/tracks.php', {
      playlist_id: playlistId,
      song_ids: songIds,
    })
  },
  remove(playlistId: number, songId: number) {
    return apiClient.delete<PlaylistTrackResponse>('/music/playlist/tracks.php', {
      data: { playlist_id: playlistId, song_ids: [songId] },
    })
  },
  removeMany(playlistId: number, songIds: number[]) {
    return apiClient.delete<PlaylistTrackResponse>('/music/playlist/tracks.php', {
      data: { playlist_id: playlistId, song_ids: songIds },
    })
  },
}
