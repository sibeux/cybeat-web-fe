import type { LyricsRecord, ParsedLyricLine, ParsedLyricWord, ParsedLyrics } from '../types/lyrics.types'

const LINE_TAG_RE = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g
const WORD_TAG_RE = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>/g

function toSeconds(minutes: string, seconds: string, frac?: string): number {
  const m = Number(minutes)
  const s = Number(seconds)
  const f = frac ? Number(frac) / Math.pow(10, frac.length) : 0
  return m * 60 + s + f
}

function parseWordTokens(body: string): ParsedLyricWord[] {
  const matches = Array.from(body.matchAll(WORD_TAG_RE))
  if (matches.length === 0) return []

  const words: ParsedLyricWord[] = []
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i]
    const next = matches[i + 1]
    const start = toSeconds(current[1], current[2], current[3])
    const textStart = (current.index ?? 0) + current[0].length
    const textEnd = next?.index ?? body.length
    const rawSegment = body.slice(textStart, textEnd)

    // Check if there was whitespace immediately before the <mm:ss.xx> tag
    const preTagChar = (current.index ?? 0) > 0 ? body[(current.index ?? 0) - 1] : ''
    const leadingSpace = i > 0 && (preTagChar === ' ' || rawSegment.startsWith(' '))
    const cleanText = rawSegment.trim()

    if (!cleanText) continue

    words.push({
      text: cleanText,
      start,
      end: start, // filled in second pass
      leadingSpace,
    })
  }

  return words
}

export function parseLyricsRecord(record: LyricsRecord | null): ParsedLyrics {
  if (!record) {
    return { mode: 'empty', lines: [], plainLines: [] }
  }

  if (record.status === 'instrumental') {
    return { mode: 'instrumental', lines: [], plainLines: [] }
  }

  const syncedRaw = record.synced_lyrics?.trim() ?? ''
  if (syncedRaw) {
    const parsedLines: ParsedLyricLine[] = []
    let hasWordTags = false

    for (const rawLine of syncedRaw.split(/\r?\n/)) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue

      const lineMatches = Array.from(trimmed.matchAll(LINE_TAG_RE))
      if (lineMatches.length === 0) continue

      // Extract lyric text after the last [mm:ss.xx] tag on this line
      const lastTag = lineMatches[lineMatches.length - 1]
      const bodyStart = (lastTag.index ?? 0) + lastTag[0].length
      const body = trimmed.slice(bodyStart).trim()

      const words = parseWordTokens(body)
      if (words.length > 0) {
        hasWordTags = true
      }

      const plainText = body.replace(WORD_TAG_RE, '').replace(/\s+/g, ' ').trim()
      if (!plainText && words.length === 0) continue

      for (const m of lineMatches) {
        const lineStart = toSeconds(m[1], m[2], m[3])
        parsedLines.push({
          start: words.length > 0 && lineMatches.length === 1 ? words[0].start : lineStart,
          end: lineStart,
          text: plainText,
          words: words.map((w) => ({ ...w })),
        })
      }
    }

    if (parsedLines.length > 0) {
      parsedLines.sort((a, b) => a.start - b.start)

      for (let i = 0; i < parsedLines.length; i++) {
        const line = parsedLines[i]
        const nextLine = parsedLines[i + 1]
        const fallbackLineEnd = nextLine ? Math.max(line.start + 0.5, nextLine.start) : line.start + 5

        if (line.words.length > 0) {
          for (let j = 0; j < line.words.length; j++) {
            const w = line.words[j]
            const nextW = line.words[j + 1]
            if (nextW) {
              w.end = Math.max(w.start + 0.08, nextW.start)
            } else {
              // Cap last word duration so karaoke sweep finishes naturally before long instrumental gaps
              const maxEnd = Math.min(fallbackLineEnd, w.start + 1.6)
              w.end = Math.max(w.start + 0.25, maxEnd)
            }
          }
          line.end = line.words[line.words.length - 1].end
        } else {
          line.end = fallbackLineEnd
        }
      }

      return {
        mode: hasWordTags ? 'word' : 'line',
        lines: parsedLines,
        plainLines: [],
      }
    }
  }

  const plainRaw = record.plain_lyrics?.trim() ?? ''
  if (plainRaw) {
    return {
      mode: 'plain',
      lines: [],
      plainLines: plainRaw.split(/\r?\n/),
    }
  }

  return { mode: 'empty', lines: [], plainLines: [] }
}

/**
 * Binary search for the active lyric line at the given playback time (in seconds).
 * Returns -1 if playback time is before the first lyric line.
 */
export function findActiveLineIndex(lines: ParsedLyricLine[], timeSec: number): number {
  const len = lines.length
  if (len === 0 || timeSec < lines[0].start) return -1

  let lo = 0
  let hi = len - 1
  let result = 0

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].start <= timeSec) {
      result = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  return result
}
