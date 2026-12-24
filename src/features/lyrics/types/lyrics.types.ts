export type LyricsStatus = 'word_synced' | 'synced' | 'plain' | 'instrumental' | 'not_found'

export interface LyricsRecord {
  music_id: number
  status: LyricsStatus
  synced_lyrics: string | null
  plain_lyrics: string | null
  offset_ms: number
  source: string | null
  is_locked: boolean
  updated_at: string | null
}

export interface SaveLyricsPayload {
  music_id: number
  status?: LyricsStatus
  synced_lyrics?: string | null
  plain_lyrics?: string | null
  offset_ms?: number
  source?: string
  is_locked?: boolean
}

export interface ParsedLyricWord {
  text: string
  start: number
  end: number
  leadingSpace: boolean
}

export interface ParsedLyricLine {
  start: number
  end: number
  text: string
  words: ParsedLyricWord[]
}

export interface ParsedLyrics {
  mode: 'word' | 'line' | 'plain' | 'instrumental' | 'empty'
  lines: ParsedLyricLine[]
  plainLines: string[]
}
