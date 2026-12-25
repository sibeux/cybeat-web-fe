<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { artistApi } from '../api/artist.api'
import { useArtistLookup } from '../composables/useArtistLookup'
import type { ArtistCatalogItem, ArtistMapResult } from '../types'
import { artistError } from '../utils/artistError'

const props = defineProps<{
  open: boolean
  musicIds: number[]
}>()

const emit = defineEmits<{
  close: []
  mapped: [result: ArtistMapResult]
}>()

const searchQuery = ref('')
const selectedArtists = ref<ArtistCatalogItem[]>([])
const isSaving = ref(false)
const errorMessage = ref('')

const {
  results: searchResults,
  isSearching,
  error: searchError,
  search,
  cancel: cancelSearch,
} = useArtistLookup()

const mergedOptions = computed(() => {
  const map = new Map<number, ArtistCatalogItem>()
  for (const artist of selectedArtists.value) {
    map.set(artist.id_artist, artist)
  }
  for (const artist of searchResults.value) {
    map.set(artist.id_artist, artist)
  }
  return Array.from(map.values())
})

const canSave = computed(() =>
  !isSaving.value &&
  props.musicIds.length > 0 &&
  selectedArtists.value.length > 0,
)

const submitLabel = computed(() => {
  if (isSaving.value) return 'Mapping…'
  const artistCount = selectedArtists.value.length
  const songCount = props.musicIds.length
  if (artistCount === 0) return 'Map artists'
  return `Map ${artistCount} artist${artistCount === 1 ? '' : 's'} to ${songCount} song${songCount === 1 ? '' : 's'}`
})

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      searchQuery.value = ''
      selectedArtists.value = []
      errorMessage.value = ''
      search('')
    } else {
      cancelSearch()
    }
  },
)

function onSearchInput(event: Event): void {
  searchQuery.value = (event.target as HTMLInputElement).value
  search(searchQuery.value)
}

function isSelected(artistId: number): boolean {
  return selectedArtists.value.some((artist) => artist.id_artist === artistId)
}

function toggleArtist(artist: ArtistCatalogItem): void {
  if (isSelected(artist.id_artist)) {
    selectedArtists.value = selectedArtists.value.filter((item) => item.id_artist !== artist.id_artist)
  } else {
    selectedArtists.value = [...selectedArtists.value, artist]
  }
  errorMessage.value = ''
}

function close(): void {
  if (isSaving.value) return
  emit('close')
}

async function submit(): Promise<void> {
  if (!canSave.value) return
  isSaving.value = true
  errorMessage.value = ''
  try {
    const { data } = await artistApi.mapArtists({
      music_ids: props.musicIds,
      artist_ids: selectedArtists.value.map((artist) => artist.id_artist),
    })
    emit('mapped', data.data)
  } catch (error) {
    errorMessage.value = artistError(error)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="map-artists-modal__backdrop" @click.self="close">
      <section class="map-artists-modal" role="dialog" aria-modal="true" aria-labelledby="map-artists-modal-title">
        <header class="map-artists-modal__header">
          <div>
            <span class="map-artists-modal__eyebrow">MAP ARTIST</span>
            <h2 id="map-artists-modal-title">Map artists to selected songs</h2>
            <p>{{ musicIds.length }} song{{ musicIds.length === 1 ? '' : 's' }} selected. Existing links will be preserved.</p>
          </div>
          <button type="button" class="map-artists-modal__close" aria-label="Close" :disabled="isSaving" @click="close">×</button>
        </header>

        <div class="map-artists-modal__body">
          <div v-if="errorMessage" class="map-artists-modal__error" role="alert">{{ errorMessage }}</div>

          <div class="map-artists-modal__selected">
            <div class="map-artists-modal__selected-head">
              <span>Selected artists</span>
              <small>{{ selectedArtists.length }} selected</small>
            </div>
            <div v-if="selectedArtists.length" class="map-artists-modal__chips">
              <button
                v-for="artist in selectedArtists"
                :key="artist.id_artist"
                type="button"
                class="map-artists-modal__chip"
                :disabled="isSaving"
                :aria-label="`Remove ${artist.name}`"
                @click="toggleArtist(artist)"
              >
                <span>{{ artist.name }}</span>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p v-else class="map-artists-modal__empty-inline">Select one or more artists below.</p>
          </div>

          <input
            type="search"
            class="map-artists-modal__search"
            :value="searchQuery"
            placeholder="Search artists…"
            autocomplete="off"
            :disabled="isSaving"
            @input="onSearchInput"
          >

          <div class="map-artists-modal__list" role="group" aria-label="Artist options">
            <div v-if="isSearching" class="map-artists-modal__status" role="status">Searching artists…</div>
            <div v-else-if="searchError" class="map-artists-modal__error">{{ searchError }}</div>
            <template v-else>
              <label
                v-for="artist in mergedOptions"
                :key="artist.id_artist"
                class="map-artists-modal__option"
              >
                <input
                  type="checkbox"
                  :checked="isSelected(artist.id_artist)"
                  :disabled="isSaving"
                  @change="toggleArtist(artist)"
                >
                <span class="map-artists-modal__option-name">{{ artist.name }}</span>
                <small>{{ artist.song_count }} songs</small>
              </label>
              <p v-if="!mergedOptions.length" class="map-artists-modal__empty-inline">
                {{ searchQuery.trim() ? 'No artists found.' : 'Type to search artists.' }}
              </p>
            </template>
          </div>
        </div>

        <footer class="map-artists-modal__footer">
          <button type="button" class="map-artists-modal__cancel" :disabled="isSaving" @click="close">Cancel</button>
          <button type="button" class="map-artists-modal__save" :disabled="!canSave" @click="submit">
            {{ submitLabel }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.map-artists-modal__backdrop { position: fixed; inset: 0; z-index: 1200; display: grid; place-items: center; padding: 1rem; background: rgb(0 0 0 / .62); backdrop-filter: blur(4px); }
.map-artists-modal { width: min(32rem, 100%); max-height: min(86vh, 44rem); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--color-border); border-radius: 1rem; background: var(--color-surface); color: var(--color-text); box-shadow: 0 24px 60px rgb(0 0 0 / .42); }
.map-artists-modal__header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1.15rem 1.25rem .9rem; border-bottom: 1px solid var(--color-border); }
.map-artists-modal__eyebrow { display: inline-block; margin-bottom: .2rem; color: var(--color-primary); font-size: .68rem; font-weight: 800; letter-spacing: .12em; }
.map-artists-modal__header h2 { margin: 0; font-size: 1.1rem; }
.map-artists-modal__header p { margin: .25rem 0 0; color: var(--color-text-muted); font-size: .8rem; }
.map-artists-modal__close { width: 2rem; height: 2rem; border: 0; border-radius: .5rem; background: transparent; color: var(--color-text-muted); font-size: 1.35rem; cursor: pointer; }
.map-artists-modal__close:hover:not(:disabled) { background: var(--color-surface-raised); color: var(--color-text); }
.map-artists-modal__body { display: flex; flex-direction: column; gap: .8rem; padding: 1rem 1.25rem; overflow-y: auto; }
.map-artists-modal__error { padding: .6rem .8rem; border: 1px solid color-mix(in srgb, #ef4444 40%, transparent); border-radius: .6rem; background: color-mix(in srgb, #ef4444 12%, transparent); color: #fca5a5; font-size: .8rem; }
.map-artists-modal__selected { display: flex; flex-direction: column; gap: .45rem; }
.map-artists-modal__selected-head { display: flex; justify-content: space-between; align-items: center; font-size: .78rem; font-weight: 700; }
.map-artists-modal__selected-head small { color: var(--color-text-muted); font-weight: 600; }
.map-artists-modal__chips { display: flex; flex-wrap: wrap; gap: .35rem; }
.map-artists-modal__chip { display: inline-flex; align-items: center; gap: .35rem; padding: .28rem .6rem; border: 1px solid color-mix(in srgb, var(--color-primary) 30%, var(--color-border)); border-radius: 999px; background: var(--color-primary-subtle); color: var(--color-primary); font: inherit; font-size: .75rem; font-weight: 700; cursor: pointer; }
.map-artists-modal__search { width: 100%; padding: .65rem .8rem; border: 1px solid var(--color-border); border-radius: .65rem; background: var(--color-surface-raised); color: var(--color-text); font: inherit; font-size: .86rem; }
.map-artists-modal__search:focus { outline: none; border-color: var(--color-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 16%, transparent); }
.map-artists-modal__list { display: flex; flex-direction: column; max-height: 15rem; overflow-y: auto; border: 1px solid var(--color-border); border-radius: .65rem; background: var(--color-surface-raised); }
.map-artists-modal__option { display: flex; align-items: center; gap: .6rem; padding: .55rem .75rem; border-bottom: 1px solid color-mix(in srgb, var(--color-border) 50%, transparent); font-size: .84rem; cursor: pointer; }
.map-artists-modal__option:last-child { border-bottom: 0; }
.map-artists-modal__option:hover { background: color-mix(in srgb, var(--color-primary) 8%, transparent); }
.map-artists-modal__option input { accent-color: var(--color-primary); cursor: pointer; }
.map-artists-modal__option-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.map-artists-modal__option small { color: var(--color-text-muted); font-size: .72rem; }
.map-artists-modal__status, .map-artists-modal__empty-inline { margin: 0; padding: .65rem .75rem; color: var(--color-text-muted); font-size: .78rem; }
.map-artists-modal__footer { display: flex; justify-content: flex-end; gap: .6rem; padding: .9rem 1.25rem; border-top: 1px solid var(--color-border); background: var(--color-surface-raised); }
.map-artists-modal__cancel { padding: .6rem 1rem; border: 1px solid var(--color-border); border-radius: .6rem; background: transparent; color: var(--color-text); font: inherit; font-size: .82rem; font-weight: 700; cursor: pointer; }
.map-artists-modal__save { padding: .6rem 1.1rem; border: 0; border-radius: .6rem; background: var(--color-primary); color: #05130b; font: inherit; font-size: .82rem; font-weight: 800; cursor: pointer; }
.map-artists-modal__save:disabled { opacity: .5; cursor: not-allowed; }
</style>
