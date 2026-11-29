<script setup>
import { diaryMoods, diaryWeathers } from '../../lib/diary.js'
import { diaryWeatherIcons } from './diaryIcons.js'

const mood = defineModel('mood', { default: null })
const weather = defineModel('weather', { default: null })
</script>

<template>
  <div class="diary-choices">
    <fieldset>
      <legend>心情</legend>
      <div class="diary-choice-row">
        <button v-for="(label, value) in diaryMoods" :key="value" type="button" class="btn diary-touch diary-choice"
          :aria-pressed="mood === value" @click="mood = mood === value ? null : value">
          <span class="diary-mood" :data-mood="value" aria-hidden="true"></span> {{ label }}
        </button>
      </div>
    </fieldset>
    <fieldset>
      <legend>天气</legend>
      <div class="diary-choice-row">
        <button v-for="(label, value) in diaryWeathers" :key="value" type="button" class="btn diary-touch diary-choice"
          :aria-pressed="weather === value" @click="weather = weather === value ? null : value">
          <component :is="diaryWeatherIcons[value]" :size="16" :stroke-width="1.65" aria-hidden="true" /> {{ label }}
        </button>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.diary-choices { display: grid; gap: .75rem; }
fieldset { min-width: 0; }
legend { font-size: .85rem; font-weight: 700; margin-bottom: .25rem; }
.diary-choice-row { display: flex; flex-wrap: wrap; gap: .35rem; }
.diary-choice { color: var(--muted); background: var(--surface-alt); }
.diary-choice[aria-pressed="true"] { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
</style>
