<script setup lang="ts">
import { computed, ref } from 'vue'
import { artistApi } from '../api/artist.api'
import { useArtistLookup } from '../composables/useArtistLookup'
import { artistError } from '../utils/artistError'

const emit = defineEmits<{ changed: [] }>()

const artistName = ref('')
const showSuggestions = ref(false)
const isSaving = ref(false)
const errorMessage = ref('')
const successMessage = ref('')

const {
  results,
  isSearching,
  error: searchError,
  search,
  cancel: cancelSearch,
} = useArtistLookup()

const trimmedName = computed(() => artistName.value.trim())

const nameValidationError = computed(() => {
  if (!trimmedName.value) return ''
  if (trimmedName.value.length > 255) return 'Artist name must be 255 characters or fewer.'
  if (trimmedName.value.includes(',')) return 'Artist name cannot contain commas.'
  return ''
})

const exactMatch = computed(() =>
  results.value.find((artist) => artist.name.trim().toLocaleLowerCase() === trimmedName.value.toLocaleLowerCase()) ?? null,
)

const canSubmit = computed(() =>
  !isSaving.value &&
  !!trimmedName.value &&
  !nameValidationError.value &&
  !exactMatch.value,
)

function onNameInput(event: Event): void {
  artistName.value = (event.target as HTMLInputElement).value
  showSuggestions.value = true
  errorMessage.value = ''
  successMessage.value = ''
  search(artistName.value)
}

async function submitCreate(): Promise<void> {
  if (!canSubmit.value) return
  isSaving.value = true
  errorMessage.value = ''
  successMessage.value = ''
  showSuggestions.value = false
  cancelSearch()

  try {
    const { data } = await artistApi.createArtist({ name: trimmedName.value })
    const artist = data.data.artist
    successMessage.value = `Artist "${artist.name}" (ID #${artist.id_artist}) created successfully.`
    artistName.value = ''
    emit('changed')
  } catch (error) {
    errorMessage.value = artistError(error)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <section class="artist-merge artist-create">
    <div v-if="successMessage" class="artist-merge__notice artist-merge__notice--success" role="status">
      <span class="artist-merge__notice-icon" aria-hidden="true">✓</span>
      <span>{{ successMessage }}</span>
    </div>
    <div v-if="errorMessage" class="artist-merge__notice artist-merge__notice--error" role="alert">
      <span class="artist-merge__notice-icon" aria-hidden="true">!</span>
      <span>{{ errorMessage }}</span>
    </div>

    <section class="artist-merge__card artist-manage__tool-card" aria-labelledby="artist-create-title">
      <div class="artist-merge__card-heading">
        <div>
          <p class="artist-merge__eyebrow">CREATE ARTIST</p>
          <h2 id="artist-create-title">Add a new artist</h2>
        </div>
        <p class="artist-merge__helper">Creates a record in cybeat_artists. Map songs later from the song list multi-select.</p>
      </div>

      <div class="artist-create__form">
        <div class="artist-merge__picker">
          <label for="artist-create-name">Artist name <span>up to 255 characters; commas are not supported</span></label>
          <div class="artist-merge__search-wrap">
            <input
              id="artist-create-name"
              type="text"
              :value="artistName"
              maxlength="255"
              autocomplete="off"
              placeholder="Enter artist name"
              :disabled="isSaving"
              @input="onNameInput"
            >
            <div v-if="showSuggestions && trimmedName" class="artist-merge__options" role="listbox" aria-label="Matching existing artists">
              <div v-if="isSearching" class="artist-merge__option-skeleton" role="status" aria-label="Searching artists"><span v-for="row in 3" :key="row"></span></div>
              <div v-else-if="searchError" class="artist-merge__option-empty">{{ searchError }}</div>
              <template v-else>
                <div v-for="artist in results" :key="artist.id_artist" class="artist-create__suggestion">
                  <span>{{ artist.name }}</span>
                  <small>{{ artist.song_count }} songs</small>
                </div>
                <div v-if="!results.length" class="artist-merge__option-empty">No matching artist found. Ready to create.</div>
              </template>
            </div>
          </div>
          <p v-if="nameValidationError" class="artist-merge__inline-error">{{ nameValidationError }}</p>
          <p v-else-if="exactMatch" class="artist-merge__inline-error">
            Artist "{{ exactMatch.name }}" (#{{ exactMatch.id_artist }}) already exists.
          </p>
        </div>
      </div>

      <div class="artist-merge__card-footer">
        <span>After creating, select songs in any album/category list and click "Map artist".</span>
        <button class="artist-merge__primary" type="button" :disabled="!canSubmit" @click="submitCreate">
          {{ isSaving ? 'Creating…' : 'Create artist' }}
        </button>
      </div>
    </section>
  </section>
</template>

<style scoped>
.artist-create { width: 100%; max-width: none; margin: 0; padding: 0; }
.artist-create__form { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 34rem; gap: 1rem; }
.artist-create__suggestion { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .6rem .8rem; color: var(--color-text-muted); font-size: .82rem; border-bottom: 1px solid color-mix(in srgb, var(--color-border) 50%, transparent); }
.artist-create__suggestion:last-child { border-bottom: 0; }
.artist-create__suggestion small { font-size: .72rem; opacity: .8; }
</style>
