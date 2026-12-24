<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { usePlayerStore } from '@/features/album/store/player.store'
import { useAuthStore } from '@/features/auth/index'
import { useSnackbarStore } from '@/core/shared/stores/snackbar.store'
import { useLyricsStore } from '../store/lyrics.store'
import { findActiveLineIndex } from '../utils/lrcParser'
import type { LyricsStatus, ParsedLyricWord } from '../types/lyrics.types'

const playerStore = usePlayerStore()
const authStore = useAuthStore()
const lyricsStore = useLyricsStore()
const snackbar = useSnackbarStore()

const { currentSong, isPlaying, dominantColor } = storeToRefs(playerStore)
const { isOpen, isLoading, isSaving, error, currentLyrics, parsedLyrics } = storeToRefs(lyricsStore)

const isAdmin = computed(() => authStore.user?.role === 'admin')
const isExpanded = ref(false)

// High-precision playback clock driven by requestAnimationFrame (60fps)
const exactTime = ref(0)
let rafId: number | null = null

const effectiveTime = computed(() => {
  const offsetMs = currentLyrics.value?.offset_ms ?? 0
  return exactTime.value + offsetMs / 1000
})

const activeLineIndex = computed(() => {
  if (parsedLyrics.value.mode !== 'word' && parsedLyrics.value.mode !== 'line') return -1
  return findActiveLineIndex(parsedLyrics.value.lines, effectiveTime.value)
})

const stopRaf = () => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

const tickRaf = () => {
  exactTime.value = playerStore.getExactTime()
  if (isOpen.value && isPlaying.value) {
    rafId = requestAnimationFrame(tickRaf)
  } else {
    rafId = null
  }
}

const syncClock = () => {
  exactTime.value = playerStore.getExactTime()
  stopRaf()
  if (isOpen.value && isPlaying.value) {
    rafId = requestAnimationFrame(tickRaf)
  }
}

watch([isOpen, isPlaying], () => {
  syncClock()
})

watch(
  () => playerStore.currentTime,
  (t) => {
    if (!isPlaying.value) {
      exactTime.value = t
    }
  },
)

// Smart auto-scroll
const scrollContainerRef = ref<HTMLElement | null>(null)
const lineRefs = ref<HTMLElement[]>([])
const isUserScrolling = ref(false)
let userScrollTimeout: ReturnType<typeof setTimeout> | null = null

const setLineRef = (el: unknown, index: number) => {
  if (el instanceof HTMLElement) {
    lineRefs.value[index] = el
  }
}

const scrollToActiveLine = (behavior: ScrollBehavior = 'smooth') => {
  const idx = activeLineIndex.value
  if (idx < 0) return
  const target = lineRefs.value[idx]
  if (target) {
    target.scrollIntoView({ behavior, block: 'center' })
  }
}

const markUserScrolling = () => {
  isUserScrolling.value = true
  if (userScrollTimeout) clearTimeout(userScrollTimeout)
  userScrollTimeout = setTimeout(() => {
    isUserScrolling.value = false
  }, 4000)
}

const resumeAutoScroll = () => {
  if (userScrollTimeout) clearTimeout(userScrollTimeout)
  isUserScrolling.value = false
  scrollToActiveLine('smooth')
}

watch(activeLineIndex, (nextIdx, prevIdx) => {
  if (!isOpen.value || isUserScrolling.value || nextIdx < 0 || nextIdx === prevIdx) return
  void nextTick(() => scrollToActiveLine('smooth'))
})

const scrollToTop = () => {
  if (scrollContainerRef.value) {
    scrollContainerRef.value.scrollTop = 0
  }
}

watch(
  () => currentSong.value?.id_music,
  () => {
    lineRefs.value = []
    exactTime.value = 0
    if (userScrollTimeout) {
      clearTimeout(userScrollTimeout)
      userScrollTimeout = null
    }
    isUserScrolling.value = false
    isEditing.value = false
    void nextTick(() => scrollToTop())
  },
)

watch(
  () => currentLyrics.value?.music_id,
  () => {
    if (!isOpen.value) return
    void nextTick(() => {
      if (activeLineIndex.value <= 0) {
        scrollToTop()
      } else {
        scrollToActiveLine('instant')
      }
    })
  },
)

let previousBodyOverflow: string | null = null

const shouldLockBodyScroll = () =>
  isOpen.value && (isExpanded.value || window.innerWidth <= 768)

const updateBodyScrollLock = () => {
  if (shouldLockBodyScroll()) {
    if (previousBodyOverflow === null) {
      previousBodyOverflow = document.body.style.overflow
    }
    document.body.style.overflow = 'hidden'
  } else if (previousBodyOverflow !== null) {
    document.body.style.overflow = previousBodyOverflow
    previousBodyOverflow = null
  }
}

watch(isOpen, (opened) => {
  if (opened) {
    updateBodyScrollLock()
    syncClock()
    void nextTick(() => {
      if (activeLineIndex.value <= 0) {
        scrollToTop()
      } else {
        scrollToActiveLine('instant')
      }
    })
  } else {
    isExpanded.value = false
    updateBodyScrollLock()
    stopRaf()
    isEditing.value = false
  }
})

watch(isExpanded, () => {
  updateBodyScrollLock()
  if (isOpen.value) {
    void nextTick(() => scrollToActiveLine('smooth'))
  }
})

// Word progress calculation (0..100%)
const getWordProgressPct = (word: ParsedLyricWord): number => {
  const t = effectiveTime.value
  if (t <= word.start) return 0
  if (t >= word.end) return 100
  const span = word.end - word.start
  if (span <= 0) return 100
  return Math.min(100, Math.max(0, ((t - word.start) / span) * 100))
}

const isWordActive = (word: ParsedLyricWord): boolean => {
  const t = effectiveTime.value
  return t >= word.start && t < word.end
}

const seekToTimestamp = (targetSec: number) => {
  const offsetSec = (currentLyrics.value?.offset_ms ?? 0) / 1000
  const audioTarget = Math.max(0, targetSec - offsetSec)
  playerStore.seek(audioTarget)
  exactTime.value = audioTarget
  isUserScrolling.value = false
}

// Dynamic background using track's dominant color
const overlayStyle = computed(() => {
  const bg = dominantColor.value?.bg_color || currentSong.value?.bg_color || '#161626'
  return {
    '--lyrics-bg': bg,
  }
})

// Admin quick-editor state
const isEditing = ref(false)
const editStatus = ref<'auto' | LyricsStatus>('auto')
const editSyncedLyrics = ref('')
const editPlainLyrics = ref('')
const editOffsetMs = ref(0)
const fileInputRef = ref<HTMLInputElement | null>(null)

const openEditor = () => {
  const rec = currentLyrics.value
  editStatus.value = rec?.status === 'instrumental' ? 'instrumental' : 'auto'
  editSyncedLyrics.value = rec?.synced_lyrics ?? ''
  editPlainLyrics.value = rec?.plain_lyrics ?? ''
  editOffsetMs.value = rec?.offset_ms ?? 0
  isEditing.value = true
}

const closeEditor = () => {
  isEditing.value = false
}

const triggerFileUpload = () => {
  fileInputRef.value?.click()
}

const handleLrcFileSelected = (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  const reader = new FileReader()
  reader.onload = () => {
    const content = typeof reader.result === 'string' ? reader.result : ''
    if (/\[\d{1,2}:\d{2}/.test(content)) {
      editSyncedLyrics.value = content.trim()
      editStatus.value = 'auto'
    } else {
      editPlainLyrics.value = content.trim()
      editStatus.value = 'auto'
    }
    input.value = ''
  }
  reader.readAsText(file, 'utf-8')
}

const nudgeOffset = (deltaMs: number) => {
  editOffsetMs.value = Math.max(-60000, Math.min(60000, editOffsetMs.value + deltaMs))
}

const handleSaveLyrics = async () => {
  if (!currentSong.value) return
  try {
    const isInstrumental = editStatus.value === 'instrumental'
    await lyricsStore.saveLyrics({
      music_id: currentSong.value.id_music,
      status: editStatus.value === 'auto' ? undefined : editStatus.value,
      synced_lyrics: isInstrumental ? null : editSyncedLyrics.value.trim() || null,
      plain_lyrics: isInstrumental ? null : editPlainLyrics.value.trim() || null,
      offset_ms: editOffsetMs.value,
      source: editSyncedLyrics.value.includes('<') ? 'aligned' : 'manual',
      is_locked: true,
    })
    snackbar.show('Lyrics saved.', 'success')
    isEditing.value = false
  } catch {
    snackbar.show('Failed to save lyrics.', 'error')
  }
}

const handleDeleteLyrics = async () => {
  if (!currentSong.value) return
  try {
    await lyricsStore.deleteLyrics(currentSong.value.id_music)
    snackbar.show('Lyrics cleared.', 'success')
    isEditing.value = false
  } catch {
    snackbar.show('Failed to delete lyrics.', 'error')
  }
}

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && isOpen.value) {
    if (isEditing.value) {
      closeEditor()
    } else if (isExpanded.value) {
      isExpanded.value = false
    } else {
      lyricsStore.close()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('resize', updateBodyScrollLock)
})

onUnmounted(() => {
  if (previousBodyOverflow !== null) {
    document.body.style.overflow = previousBodyOverflow
    previousBodyOverflow = null
  }
  stopRaf()
  if (userScrollTimeout) clearTimeout(userScrollTimeout)
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', updateBodyScrollLock)
})
</script>

<template>
  <Transition name="lyrics-slide">
    <aside
      v-if="isOpen && currentSong"
      class="lyrics-overlay"
      :class="{ 'lyrics-overlay--expanded': isExpanded }"
      :style="overlayStyle"
      role="dialog"
      aria-label="Lyrics"
    >
      <div class="lyrics-overlay__backdrop"></div>

      <!-- Top Header -->
      <header class="lyrics-overlay__header">
        <div class="lyrics-overlay__track">
          <div class="lyrics-overlay__track-meta">
            <h2 class="lyrics-overlay__title">{{ currentSong.title }}</h2>
            <p class="lyrics-overlay__artist">{{ currentSong.artist }}</p>
          </div>
          <span v-if="parsedLyrics.mode === 'word'" class="lyrics-badge lyrics-badge--word">Word Sync</span>
          <span v-else-if="parsedLyrics.mode === 'line'" class="lyrics-badge">Synced</span>
          <span v-else-if="parsedLyrics.mode === 'plain'" class="lyrics-badge">Plain</span>
        </div>

        <div class="lyrics-overlay__actions">
          <button
            v-if="isUserScrolling && (parsedLyrics.mode === 'word' || parsedLyrics.mode === 'line')"
            type="button"
            class="lyrics-action-btn lyrics-action-btn--sync"
            @click="resumeAutoScroll"
          >
            Sync
          </button>
          <button
            v-if="isAdmin && !isEditing"
            type="button"
            class="lyrics-action-btn"
            @click="openEditor"
          >
            Edit
          </button>
          <button
            v-else-if="isAdmin && isEditing"
            type="button"
            class="lyrics-action-btn"
            @click="closeEditor"
          >
            View
          </button>
          <button
            type="button"
            class="lyrics-icon-btn lyrics-expand-btn"
            :aria-label="isExpanded ? 'Dock to right panel' : 'Expand fullscreen'"
            :title="isExpanded ? 'Dock to right panel' : 'Expand fullscreen'"
            @click="isExpanded = !isExpanded"
          >
            <svg v-if="!isExpanded" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 3 21 3 21 9"></polyline>
              <polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="4 14 10 14 10 20"></polyline>
              <polyline points="20 10 14 10 14 4"></polyline>
              <line x1="14" y1="10" x2="21" y2="3"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
          </button>
          <button
            type="button"
            class="lyrics-icon-btn"
            aria-label="Close Lyrics"
            title="Close Lyrics"
            @click="lyricsStore.close()"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </header>

      <!-- Admin Editor Mode -->
      <section v-if="isAdmin && isEditing" class="lyrics-editor">
        <div class="lyrics-editor__toolbar">
          <input
            ref="fileInputRef"
            type="file"
            accept=".lrc,.txt"
            class="lyrics-editor__file-input"
            @change="handleLrcFileSelected"
          />
          <button type="button" class="lyrics-action-btn" @click="triggerFileUpload">
            Upload .lrc / .txt
          </button>

          <label class="lyrics-editor__toggle">
            <input
              type="checkbox"
              :checked="editStatus === 'instrumental'"
              @change="editStatus = ($event.target as HTMLInputElement).checked ? 'instrumental' : 'auto'"
            />
            <span>Instrumental</span>
          </label>

          <div class="lyrics-editor__offset">
            <span>Offset (ms):</span>
            <button type="button" class="lyrics-offset-btn" @click="nudgeOffset(-100)">-100</button>
            <input v-model.number="editOffsetMs" type="number" step="50" min="-60000" max="60000" class="lyrics-offset-input" />
            <button type="button" class="lyrics-offset-btn" @click="nudgeOffset(100)">+100</button>
          </div>
        </div>

        <template v-if="editStatus !== 'instrumental'">
          <label class="lyrics-editor__label">
            Synced Lyrics (LRC or Enhanced LRC)
            <textarea
              v-model="editSyncedLyrics"
              class="lyrics-editor__textarea"
              rows="12"
              placeholder="[00:12.40]<00:12.40>When <00:12.75>the <00:12.90>rain..."
            ></textarea>
          </label>

          <label class="lyrics-editor__label">
            Plain Lyrics (Optional fallback)
            <textarea
              v-model="editPlainLyrics"
              class="lyrics-editor__textarea lyrics-editor__textarea--short"
              rows="5"
              placeholder="Unsynced lyrics text..."
            ></textarea>
          </label>
        </template>

        <div class="lyrics-editor__footer">
          <button
            type="button"
            class="lyrics-action-btn lyrics-action-btn--danger"
            :disabled="isSaving"
            @click="handleDeleteLyrics"
          >
            Clear Lyrics
          </button>
          <button
            type="button"
            class="lyrics-action-btn lyrics-action-btn--primary"
            :disabled="isSaving"
            @click="handleSaveLyrics"
          >
            {{ isSaving ? 'Saving...' : 'Save Lyrics' }}
          </button>
        </div>
      </section>

      <!-- Lyrics Display Body -->
      <main
        v-else
        ref="scrollContainerRef"
        class="lyrics-overlay__body"
        @wheel.passive="markUserScrolling"
        @touchstart.passive="markUserScrolling"
      >
        <div v-if="isLoading" class="lyrics-state">
          <div class="lyrics-spinner"></div>
          <p>Loading lyrics...</p>
        </div>

        <div v-else-if="error" class="lyrics-state">
          <p>{{ error }}</p>
          <button
            type="button"
            class="lyrics-action-btn"
            @click="lyricsStore.fetchForTrack(currentSong.id_music, true)"
          >
            Retry
          </button>
        </div>

        <div v-else-if="parsedLyrics.mode === 'instrumental'" class="lyrics-state">
          <svg class="lyrics-state__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M9 18V5l12-2v13"></path>
            <circle cx="6" cy="18" r="3"></circle>
            <circle cx="18" cy="16" r="3"></circle>
          </svg>
          <p class="lyrics-state__heading">Instrumental</p>
          <p class="lyrics-state__sub">Enjoy the music.</p>
        </div>

        <div v-else-if="parsedLyrics.mode === 'empty'" class="lyrics-state">
          <p class="lyrics-state__heading">No lyrics available</p>
          <p class="lyrics-state__sub">Lyrics have not been added for this track yet.</p>
          <button v-if="isAdmin" type="button" class="lyrics-action-btn lyrics-action-btn--primary" @click="openEditor">
            Add Lyrics
          </button>
        </div>

        <!-- Word-Synced (Enhanced LRC) -->
        <div v-else-if="parsedLyrics.mode === 'word'" class="lyrics-lines">
          <p
            v-for="(line, lineIdx) in parsedLyrics.lines"
            :key="`${line.start}-${lineIdx}`"
            :ref="(el) => setLineRef(el, lineIdx)"
            class="lyrics-line lyrics-line--interactive"
            :class="{
              'is-active': lineIdx === activeLineIndex,
              'is-past': activeLineIndex >= 0 && lineIdx < activeLineIndex,
            }"
            @click="seekToTimestamp(line.start)"
          >
            <template v-if="line.words.length > 0">
              <span
                v-for="(word, wordIdx) in line.words"
                :key="`${word.start}-${wordIdx}`"
                class="lyrics-word"
                :class="{
                  'is-word-active': lineIdx === activeLineIndex && isWordActive(word),
                  'is-word-leading-space': word.leadingSpace,
                }"
                :style="
                  lineIdx === activeLineIndex
                    ? { '--word-progress': `${getWordProgressPct(word)}%` }
                    : undefined
                "
                @click.stop="seekToTimestamp(word.start)"
              >{{ word.text }}</span>
            </template>
            <template v-else>{{ line.text }}</template>
          </p>
        </div>

        <!-- Line-Synced (Standard LRC) -->
        <div v-else-if="parsedLyrics.mode === 'line'" class="lyrics-lines">
          <p
            v-for="(line, lineIdx) in parsedLyrics.lines"
            :key="`${line.start}-${lineIdx}`"
            :ref="(el) => setLineRef(el, lineIdx)"
            class="lyrics-line lyrics-line--interactive"
            :class="{
              'is-active': lineIdx === activeLineIndex,
              'is-past': activeLineIndex >= 0 && lineIdx < activeLineIndex,
            }"
            @click="seekToTimestamp(line.start)"
          >
            {{ line.text }}
          </p>
        </div>

        <!-- Plain Lyrics Fallback -->
        <div v-else-if="parsedLyrics.mode === 'plain'" class="lyrics-lines lyrics-lines--plain">
          <p v-for="(text, idx) in parsedLyrics.plainLines" :key="idx" class="lyrics-line lyrics-line--plain">
            {{ text || '\u00A0' }}
          </p>
        </div>
      </main>
    </aside>
  </Transition>
</template>

<style scoped src="./LyricsOverlay.css"></style>
