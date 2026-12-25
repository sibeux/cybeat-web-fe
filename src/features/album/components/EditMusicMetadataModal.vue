<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { musicAdminApi, type EditableMusicMetadata } from '../api/music-admin.api'
import { useArtistLookup } from '@/features/artist/composables/useArtistLookup'
import type { ArtistCatalogItem } from '@/features/artist/types'
import type { Song } from '../types/song.types'

const props = defineProps<{
  open: boolean
  song: Song | null
}>()

const emit = defineEmits<{
  close: []
  updated: [music: EditableMusicMetadata]
}>()

const isLoading = ref(false)
const isSaving = ref(false)
const errorMessage = ref('')

const title = ref('')
const artist = ref('')
const cover = ref('')
const discNumber = ref(1)
const selectedArtists = ref<ArtistCatalogItem[]>([])
const artistSearchQuery = ref('')

const codecName = ref('')
const musicQuality = ref('')
const sampleRate = ref('')
const bitRate = ref('')
const bitsPerRawSample = ref('')

const {
  results: artistResults,
  isSearching: isSearchingArtists,
  error: artistSearchError,
  search: searchArtists,
  cancel: cancelArtistSearch,
} = useArtistLookup()

const mergedArtistOptions = computed(() => {
  const map = new Map<number, ArtistCatalogItem>()
  for (const item of selectedArtists.value) {
    map.set(item.id_artist, item)
  }
  for (const item of artistResults.value) {
    map.set(item.id_artist, item)
  }
  return Array.from(map.values())
})

const canSave = computed(() =>
  !isLoading.value &&
  !isSaving.value &&
  Boolean(props.song) &&
  title.value.trim().length > 0 &&
  artist.value.trim().length > 0 &&
  Number.isInteger(discNumber.value) &&
  discNumber.value >= 1 &&
  discNumber.value <= 999,
)

function populateFromSong(song: Song): void {
  title.value = song.title || ''
  artist.value = song.artist || ''
  cover.value = song.cover || ''
  discNumber.value = song.disc_number || 1
  selectedArtists.value = (song.artists || []).map((a) => ({
    id_artist: a.id_artist,
    name: a.name,
    song_count: 0,
  }))
  codecName.value = song.codec_name || ''
  musicQuality.value = song.music_quality || ''
  sampleRate.value = song.sample_rate || ''
  bitRate.value = song.bit_rate || ''
  bitsPerRawSample.value = song.bits_per_raw_sample || ''
}

function populateFromServer(music: EditableMusicMetadata): void {
  title.value = music.title || ''
  artist.value = music.artist || ''
  cover.value = music.cover || ''
  discNumber.value = music.disc_number || 1
  selectedArtists.value = (music.artists || []).map((a) => ({
    id_artist: a.id_artist,
    name: a.name,
    song_count: 0,
  }))
  codecName.value = music.codec_name || ''
  musicQuality.value = music.music_quality || ''
  sampleRate.value = music.sample_rate || ''
  bitRate.value = music.bit_rate || ''
  bitsPerRawSample.value = music.bits_per_raw_sample || ''
}

let previousBodyOverflow: string | null = null
let previousDocumentOverflow: string | null = null
let previousBodyPaddingRight: string | null = null
let isScrollLocked = false

function lockPageScroll(): void {
  if (isScrollLocked || typeof document === 'undefined' || typeof window === 'undefined') return
  previousBodyOverflow = document.body.style.overflow
  previousDocumentOverflow = document.documentElement.style.overflow
  previousBodyPaddingRight = document.body.style.paddingRight
  const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth
  document.body.style.overflow = 'hidden'
  document.documentElement.style.overflow = 'hidden'
  if (scrollbarWidth > 0) {
    const currentPadding = Number.parseFloat(getComputedStyle(document.body).paddingRight) || 0
    document.body.style.paddingRight = `${currentPadding + scrollbarWidth}px`
  }
  isScrollLocked = true
}

function restorePageScroll(): void {
  if (!isScrollLocked || typeof document === 'undefined') return
  document.body.style.overflow = previousBodyOverflow ?? ''
  document.documentElement.style.overflow = previousDocumentOverflow ?? ''
  document.body.style.paddingRight = previousBodyPaddingRight ?? ''
  previousBodyOverflow = null
  previousDocumentOverflow = null
  previousBodyPaddingRight = null
  isScrollLocked = false
}

watch(
  () => props.open && Boolean(props.song),
  (isOpen) => {
    if (isOpen) {
      lockPageScroll()
    } else {
      restorePageScroll()
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  restorePageScroll()
})

let loadRequestId = 0

watch(
  () => [props.open, props.song?.id_music] as const,
  async ([isOpen, musicId]) => {
    const requestId = ++loadRequestId
    if (!isOpen || !props.song || !musicId) {
      cancelArtistSearch()
      return
    }
    errorMessage.value = ''
    artistSearchQuery.value = ''
    populateFromSong(props.song)
    searchArtists('')
    isLoading.value = true
    try {
      const response = await musicAdminApi.getMusic(musicId)
      if (requestId !== loadRequestId || !props.open) return
      populateFromServer(response.data.data.music)
    } catch (err: any) {
      if (requestId !== loadRequestId) return
      errorMessage.value = err.response?.data?.message || 'Could not load full music metadata.'
    } finally {
      if (requestId === loadRequestId) {
        isLoading.value = false
      }
    }
  },
)

function onArtistSearchInput(event: Event): void {
  artistSearchQuery.value = (event.target as HTMLInputElement).value
  searchArtists(artistSearchQuery.value)
}

function isArtistSelected(artistId: number): boolean {
  return selectedArtists.value.some((item) => item.id_artist === artistId)
}

function toggleArtist(item: ArtistCatalogItem): void {
  if (isArtistSelected(item.id_artist)) {
    selectedArtists.value = selectedArtists.value.filter((a) => a.id_artist !== item.id_artist)
  } else {
    selectedArtists.value = [...selectedArtists.value, item]
  }
}

function close(): void {
  if (isSaving.value) return
  emit('close')
}

async function submit(): Promise<void> {
  if (!canSave.value || !props.song) return
  isSaving.value = true
  errorMessage.value = ''
  try {
    const response = await musicAdminApi.updateMetadata({
      music_id: props.song.id_music,
      title: title.value.trim(),
      artist: artist.value.trim(),
      cover: cover.value.trim(),
      disc_number: discNumber.value,
      artist_ids: selectedArtists.value.map((a) => a.id_artist),
      codec_name: codecName.value.trim() || null,
      music_quality: musicQuality.value.trim() || null,
      sample_rate: sampleRate.value.trim() || null,
      bit_rate: bitRate.value.trim() || null,
      bits_per_raw_sample: bitsPerRawSample.value.trim() || null,
    })
    emit('updated', response.data.data.music)
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Could not update music metadata.'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && song" class="edit-music-modal__backdrop" @click.self="close" @keydown.esc.prevent="close">
      <section class="edit-music-modal" role="dialog" aria-modal="true" aria-labelledby="edit-music-modal-title">
        <header class="edit-music-modal__header">
          <div>
            <span class="edit-music-modal__eyebrow">ADMIN · TRACK</span>
            <h2 id="edit-music-modal-title">Edit music metadata</h2>
            <p>ID #{{ song.id_music }} · Changes apply immediately to the catalog.</p>
          </div>
          <button type="button" class="edit-music-modal__close" aria-label="Close" :disabled="isSaving" @click="close">×</button>
          <div
            class="edit-music-modal__progress"
            :class="{ 'edit-music-modal__progress--active': isLoading }"
            role="status"
            :aria-label="isLoading ? 'Loading latest metadata' : undefined"
            :aria-hidden="!isLoading"
          >
            <div v-if="isLoading" class="edit-music-modal__progress-bar"></div>
          </div>
        </header>

        <form class="edit-music-modal__body" :class="{ 'edit-music-modal__body--loading': isLoading }" @submit.prevent="submit">
          <div v-if="errorMessage" class="edit-music-modal__error" role="alert">{{ errorMessage }}</div>

          <label class="edit-music-modal__field">
            <span>Title <i class="edit-music-modal__req">*</i></span>
            <input v-model="title" type="text" required maxlength="255" :disabled="isSaving || isLoading">
          </label>

          <label class="edit-music-modal__field">
            <span>Artist credit <i class="edit-music-modal__req">*</i></span>
            <input v-model="artist" type="text" required maxlength="255" :disabled="isSaving || isLoading">
          </label>

          <div class="edit-music-modal__row">
            <label class="edit-music-modal__field edit-music-modal__field--grow">
              <span>Cover URL or path</span>
              <input v-model="cover" type="text" maxlength="2048" placeholder="Image URL or path" :disabled="isSaving || isLoading">
            </label>
            <label class="edit-music-modal__field edit-music-modal__field--disc">
              <span>Disc # <i class="edit-music-modal__req">*</i></span>
              <input v-model.number="discNumber" type="number" min="1" max="999" required :disabled="isSaving || isLoading">
            </label>
          </div>

          <fieldset class="edit-music-modal__group" :disabled="isSaving || isLoading">
            <legend>Linked artists <small>({{ selectedArtists.length }} selected)</small></legend>
            <div v-if="selectedArtists.length" class="edit-music-modal__chips">
              <button
                v-for="item in selectedArtists"
                :key="item.id_artist"
                type="button"
                class="edit-music-modal__chip"
                :aria-label="`Remove ${item.name}`"
                @click="toggleArtist(item)"
              >
                <span>{{ item.name }}</span>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <input
              type="search"
              class="edit-music-modal__search"
              :value="artistSearchQuery"
              placeholder="Search artists to link…"
              autocomplete="off"
              @input="onArtistSearchInput"
            >
            <div class="edit-music-modal__artist-list">
              <div v-if="isSearchingArtists" class="edit-music-modal__status">Searching artists…</div>
              <div v-else-if="artistSearchError" class="edit-music-modal__error">{{ artistSearchError }}</div>
              <template v-else>
                <label v-for="item in mergedArtistOptions" :key="item.id_artist" class="edit-music-modal__artist-option">
                  <input type="checkbox" :checked="isArtistSelected(item.id_artist)" @change="toggleArtist(item)">
                  <span>{{ item.name }}</span>
                </label>
                <p v-if="!mergedArtistOptions.length" class="edit-music-modal__empty">No artists found.</p>
              </template>
            </div>
          </fieldset>

          <fieldset class="edit-music-modal__group" :disabled="isSaving || isLoading">
            <legend>Audio metadata <small>(optional)</small></legend>
            <div class="edit-music-modal__grid">
              <label class="edit-music-modal__field">
                <span>Codec</span>
                <input v-model="codecName" type="text" maxlength="64" placeholder="flac, mp3, aac">
              </label>
              <label class="edit-music-modal__field">
                <span>Quality</span>
                <input v-model="musicQuality" type="text" maxlength="64" placeholder="lossless, lossy">
              </label>
              <label class="edit-music-modal__field">
                <span>Sample rate (kHz)</span>
                <input v-model="sampleRate" type="text" maxlength="64" placeholder="44.1, 96">
              </label>
              <label class="edit-music-modal__field">
                <span>Bit rate (kbps)</span>
                <input v-model="bitRate" type="text" maxlength="64" placeholder="320">
              </label>
              <label class="edit-music-modal__field">
                <span>Bit depth</span>
                <input v-model="bitsPerRawSample" type="text" maxlength="64" placeholder="16, 24">
              </label>
            </div>
          </fieldset>

          <footer class="edit-music-modal__footer">
            <button type="button" class="edit-music-modal__cancel" :disabled="isSaving" @click="close">Cancel</button>
            <button type="submit" class="edit-music-modal__save" :disabled="!canSave">
              {{ isSaving ? 'Saving…' : 'Save changes' }}
            </button>
          </footer>
        </form>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.edit-music-modal__backdrop { position: fixed; inset: 0; z-index: 1200; display: grid; place-items: center; padding: 1rem; background: rgb(0 0 0 / .62); backdrop-filter: blur(4px); }
.edit-music-modal { width: min(36rem, 100%); max-height: min(90vh, 52rem); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--color-border); border-radius: 1rem; background: var(--color-surface); color: var(--color-text); box-shadow: 0 24px 60px rgb(0 0 0 / .42); }
.edit-music-modal__header { position: relative; display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1.1rem 1.25rem .85rem; border-bottom: 1px solid var(--color-border); }
.edit-music-modal__progress { position: absolute; right: 0; bottom: -1px; left: 0; height: 2px; overflow: hidden; pointer-events: none; opacity: 0; transition: opacity .2s ease; }
.edit-music-modal__progress--active { opacity: 1; }
.edit-music-modal__progress-bar { width: 40%; height: 100%; border-radius: 999px; background: linear-gradient(90deg, transparent, var(--color-primary), transparent); animation: edit-music-modal-indeterminate 1.15s ease-in-out infinite; }
@keyframes edit-music-modal-indeterminate { 0% { transform: translateX(-100%); } 100% { transform: translateX(350%); } }
.edit-music-modal__eyebrow { display: inline-block; margin-bottom: .2rem; color: var(--color-primary); font-size: .68rem; font-weight: 800; letter-spacing: .12em; }
.edit-music-modal__header h2 { margin: 0; font-size: 1.1rem; }
.edit-music-modal__header p { margin: .25rem 0 0; color: var(--color-text-muted); font-size: .8rem; }
.edit-music-modal__close { width: 2rem; height: 2rem; border: 0; border-radius: .5rem; background: transparent; color: var(--color-text-muted); font-size: 1.35rem; cursor: pointer; }
.edit-music-modal__close:hover:not(:disabled) { background: var(--color-surface-raised); color: var(--color-text); }
.edit-music-modal__body { display: flex; flex-direction: column; gap: .8rem; padding: 1rem 1.25rem; overflow-y: auto; transition: opacity .2s ease; }
.edit-music-modal__body--loading { opacity: .68; }
.edit-music-modal__row { display: flex; gap: .75rem; }
.edit-music-modal__field { display: flex; flex-direction: column; gap: .3rem; font-size: .8rem; font-weight: 600; }
.edit-music-modal__field--grow { flex: 1; min-width: 0; }
.edit-music-modal__field--disc { width: 5.5rem; }
.edit-music-modal__req { color: #f87171; font-style: normal; }
.edit-music-modal__field input, .edit-music-modal__search { width: 100%; padding: .55rem .75rem; border: 1px solid var(--color-border); border-radius: .55rem; background: var(--color-surface-raised); color: var(--color-text); font: inherit; font-size: .85rem; }
.edit-music-modal__field input:focus, .edit-music-modal__search:focus { outline: none; border-color: var(--color-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 16%, transparent); }
.edit-music-modal__group { display: flex; flex-direction: column; gap: .5rem; margin: 0; padding: .75rem; border: 1px solid var(--color-border); border-radius: .7rem; }
.edit-music-modal__group legend { padding: 0 .3rem; font-size: .78rem; font-weight: 700; }
.edit-music-modal__group legend small { color: var(--color-text-muted); font-weight: 600; }
.edit-music-modal__chips { display: flex; flex-wrap: wrap; gap: .35rem; }
.edit-music-modal__chip { display: inline-flex; align-items: center; gap: .3rem; padding: .24rem .55rem; border: 1px solid color-mix(in srgb, var(--color-primary) 30%, var(--color-border)); border-radius: 999px; background: var(--color-primary-subtle); color: var(--color-primary); font: inherit; font-size: .74rem; font-weight: 700; cursor: pointer; }
.edit-music-modal__artist-list { display: flex; flex-direction: column; max-height: 9rem; overflow-y: auto; border: 1px solid var(--color-border); border-radius: .55rem; background: var(--color-surface-raised); }
.edit-music-modal__artist-option { display: flex; align-items: center; gap: .55rem; padding: .45rem .65rem; border-bottom: 1px solid color-mix(in srgb, var(--color-border) 50%, transparent); font-size: .82rem; cursor: pointer; }
.edit-music-modal__artist-option:last-child { border-bottom: 0; }
.edit-music-modal__artist-option input { accent-color: var(--color-primary); cursor: pointer; }
.edit-music-modal__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem; }
.edit-music-modal__error { padding: .6rem .8rem; border: 1px solid color-mix(in srgb, #ef4444 40%, transparent); border-radius: .6rem; background: color-mix(in srgb, #ef4444 12%, transparent); color: #fca5a5; font-size: .8rem; }
.edit-music-modal__status, .edit-music-modal__empty { margin: 0; padding: .45rem .6rem; color: var(--color-text-muted); font-size: .78rem; }
.edit-music-modal__footer { display: flex; justify-content: flex-end; gap: .6rem; padding-top: .75rem; border-top: 1px solid var(--color-border); }
.edit-music-modal__cancel { padding: .55rem .95rem; border: 1px solid var(--color-border); border-radius: .55rem; background: transparent; color: var(--color-text); font: inherit; font-size: .82rem; font-weight: 700; cursor: pointer; }
.edit-music-modal__save { padding: .55rem 1.05rem; border: 0; border-radius: .55rem; background: var(--color-primary); color: #05130b; font: inherit; font-size: .82rem; font-weight: 800; cursor: pointer; }
.edit-music-modal__save:disabled { opacity: .5; cursor: not-allowed; }
</style>
