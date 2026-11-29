<script setup>
import { ArrowLeft } from 'lucide-vue-next'
import { inject } from 'vue'
import { RouterLink } from 'vue-router'

defineProps({
  eyebrowIcon: [Object, Function],
  eyebrowText: String,
  title: { type: String, required: true },
  titleId: String,
  subtitle: String,
  showBack: Boolean,
  backLabel: String,
  backTo: [String,Object],
  sharedBack: Boolean,
})
const appBack = inject('xingxuji-back', null)
</script>

<template>
  <header class="page-heading shared-page-header">
    <div v-if="showBack && backTo" class="page-header-backlinks">
      <button v-if="sharedBack && appBack" class="btn btn-quiet page-header-back" type="button" @click="appBack">
        <ArrowLeft :size="16" aria-hidden="true" /> {{ backLabel }}
      </button>
      <RouterLink v-else :to="backTo" class="btn btn-quiet page-header-back">
        <ArrowLeft :size="16" aria-hidden="true" /> {{ backLabel }}
      </RouterLink>
      <slot name="back-extra" />
    </div>
    <div class="page-header-main">
      <div class="page-header-copy">
        <p v-if="eyebrowText" class="page-header-eyebrow">
          <component :is="eyebrowIcon" v-if="eyebrowIcon" :size="16" aria-hidden="true" />
          <span>{{ eyebrowText }}</span>
        </p>
        <h1 :id="titleId">{{ title }}</h1>
        <p v-if="subtitle" class="page-header-subtitle">{{ subtitle }}</p>
      </div>
      <div v-if="$slots.actions" class="page-header-actions">
        <slot name="actions" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.page-header-backlinks,
.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.page-header-backlinks { margin-bottom: 16px; }
.page-header-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}
.page-header-copy { min-width: 0; overflow-wrap: anywhere; }
.page-header-actions { justify-content: flex-end; margin-inline-start: auto; }
.page-header-back, :slotted(.btn) { min-height: 44px; }
.shared-page-header .page-header-eyebrow {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  color: var(--accent);
  font-size: 13px;
  font-weight: 650;
  letter-spacing: .05em;
}
.page-header-eyebrow > svg { flex: none; }
.shared-page-header .page-header-subtitle { color: var(--muted); }
@media (max-width: 960px) {
  .shared-page-header {
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
  }
}
@media (max-width: 580px) {
  .page-header-main { grid-template-columns: minmax(0, 1fr); }
  .shared-page-header {
    padding-left: calc(3px + env(safe-area-inset-left, 0px));
    padding-right: calc(3px + env(safe-area-inset-right, 0px));
  }
}
</style>
