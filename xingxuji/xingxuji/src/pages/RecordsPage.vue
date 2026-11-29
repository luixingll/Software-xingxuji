<script setup>
import { ArrowRight, LayoutGrid } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import { recordKinds } from '../components/records/recordKinds.js'
</script>

<template>
  <section aria-labelledby="records-title">
    <PageHeader :eyebrow-icon="LayoutGrid" eyebrow-text="阅读 · 运动 · 观影 · 旅行 · 人情 · 随笔"
      title="万象留痕" title-id="records-title" subtitle="把读过的书、看过的电影、走过的路，还有见过的人，写进生活手账。" />

    <div class="grid grid-cols-1 gap-4">
      <RouterLink
        v-for="(item, kind) in recordKinds"
        :key="kind"
        :to="`/wanxiang/${kind}`"
        class="record-entrance panel"
        :class="`entrance-${kind}`"
      >
        <div class="entrance-top">
          <span class="entrance-icon"><component :is="item.icon" :size="25" aria-hidden="true" /></span>
          <ArrowRight :size="20" class="entrance-arrow" aria-hidden="true" />
        </div>
        <h2>{{ item.name }}</h2>
        <p class="entrance-description">{{ item.description }}</p>
        <span class="entrance-label">{{ item.label }}记录</span>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.record-entrance {
  --record-tone: #586584;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
  padding: clamp(1.2rem, 3vw, 1.85rem);
  color: var(--text);
  text-decoration: none;
  background: linear-gradient(138deg, color-mix(in srgb, var(--record-tone) 9%, var(--surface)), var(--surface) 72%);
  transition: border-color 150ms ease, background-color 150ms ease;
}
.entrance-exercise { --record-tone: #67826e; }
.entrance-movie { --record-tone: #8c6b82; }
.entrance-trip { --record-tone: #9a7851; }
.entrance-social { --record-tone: #9a7167; }
.entrance-essay { --record-tone: #77728f; }
.record-entrance:focus-visible,
.record-entrance:hover {
  border-color: color-mix(in srgb, var(--record-tone) 70%, var(--line));
}
.entrance-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1.4rem;
}
.entrance-icon {
  display: grid;
  width: 3rem;
  height: 3rem;
  place-items: center;
  border-radius: 0.9rem;
  color: color-mix(in srgb, var(--record-tone) 69%, var(--text));
  background: color-mix(in srgb, var(--record-tone) 18%, var(--surface));
}
.entrance-arrow { color: var(--muted); }
.record-entrance h2 {
  margin: 0 0 0.4rem;
  font-family: var(--serif);
  font-size: 1.5rem;
  font-weight: 650;
}
.entrance-description {
  margin: 0;
  color: var(--muted);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.entrance-label {
  display: inline-block;
  margin-top: auto;
  padding-top: 1rem;
  font-size: 0.8rem;
  color: color-mix(in srgb, var(--record-tone) 48%, var(--text));
}
@media (prefers-reduced-motion: reduce) {
  .record-entrance { transition: none; }
}
</style>
