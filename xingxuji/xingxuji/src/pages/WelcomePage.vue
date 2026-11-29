<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { createForegroundCountdown } from '../utils/foregroundCountdown.js'
import { nativeActive } from '../utils/nativeLifecycle.js'
import { hideNativeSplash } from '../utils/nativeSplash.js'

const router = useRouter()
const clock = createForegroundCountdown()
const visible = ref(!document.hidden)
const foreground = computed(() => visible.value && nativeActive.value)
const leaving = ref(false)
const introReady = ref(false)
let mounted = false
let disposed = false
const starBands = [
  { count: 18, x: [3, 97], y: [5, 25] },
  { count: 16, x: [4, 96], y: [73, 97] },
  { count: 9, x: [2, 12], y: [27, 73] },
  { count: 9, x: [88, 98], y: [27, 73] },
]
const stars = starBands.flatMap(({ count, x, y }, band) => Array.from({ length: count }, (_, index) => {
  const seed = index + band * 19 + 1
  const fraction = (value, divisor) => (value % divisor) / divisor
  const position = ([start, end], offset) => (start + (end - start) * offset).toFixed(2) + '%'
  return {
    left: position(x, fraction(seed * seed * 17 + seed * 31, 127)),
    top: position(y, fraction(seed * seed * 41 + seed * 19, 131)),
    opacity: .2 + (seed * 3 % 7) * .05,
    '--point': seed % 5 === 0 ? '2px' : '1px',
  }
}))

function refreshClock() {
  if (!mounted || !foreground.value) {
    clock.pause()
    return
  }
  if (!leaving.value) introReady.value = true
  clock.resume()
}
function visibilityChanged() { visible.value = !document.hidden }
function enter() {
  if (leaving.value) return
  leaving.value = true
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  clock.set(reduced ? 0 : 300, () => { void router.replace({ name: 'home' }) })
  refreshClock()
}
watch(foreground, refreshClock, { flush: 'sync' })
onMounted(async () => {
  document.addEventListener('visibilitychange', visibilityChanged)
  await hideNativeSplash()
  if (disposed) return
  mounted = true
  if (!leaving.value) clock.set(3000, enter)
  refreshClock()
})
onUnmounted(() => {
  disposed = true
  clock.stop()
  document.removeEventListener('visibilitychange', visibilityChanged)
})
</script>

<template>
  <main class="mobile-welcome"
    :class="{ 'welcome-intro': introReady, 'welcome-suspended': !foreground, 'welcome-leaving': leaving }">
    <div class="welcome-moon" aria-hidden="true"></div>
    <div class="welcome-stars" aria-hidden="true">
      <i v-for="(point,index) in stars" :key="index" :style="point"></i>
    </div>
    <button type="button" class="welcome-skip" :disabled="leaving" @click="enter">跳过</button>
    <div class="welcome-title">
      <p class="welcome-brand">星序集</p>
      <h1 class="welcome-slogan"><span>生活点滴的记录</span><span>简约但不简单</span></h1>
    </div>
  </main>
</template>

<style scoped>
.mobile-welcome {
  --welcome-ink: #2a2435;
  --welcome-sky: radial-gradient(ellipse at 44% 17%, #fffaf0 0%, #f7f1f5 57%, #ebe4f3 100%);
  --welcome-halo: radial-gradient(ellipse at 71% 26%, #fff8e6 0%, #fff7e3 18%, transparent 63%);
  --welcome-point: #ae8b4f;
  --welcome-scrim: rgb(255 255 255 / 6%);
  position: relative;
  isolation: isolate;
  box-sizing: border-box;
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  overflow: hidden;
  padding: max(16px, var(--sx-safe-top)) max(8%, var(--sx-safe-right))
    max(16px, var(--sx-safe-bottom)) max(8%, var(--sx-safe-left));
  background: var(--welcome-sky);
  color: var(--welcome-ink);
  transition: opacity .3s ease;
}
html[data-theme='dark'] .mobile-welcome {
  --welcome-ink: #edebf2;
  --welcome-sky: radial-gradient(ellipse at 43% 15%, #282440 0%, #191827 57%, #0e0d16 100%);
  --welcome-halo: radial-gradient(ellipse at 71% 26%, #514973 0%, #3d365d 19%, transparent 63%);
  --welcome-point: #d3c4ec;
  --welcome-scrim: rgb(0 0 0 / 8%);
}
.welcome-leaving { opacity: 0; }
.welcome-moon, .welcome-stars { position: absolute; inset: 0; pointer-events: none; z-index: -1; }
.welcome-moon {
  background: var(--welcome-halo);
  opacity: .3;
}
.welcome-stars i {
  position: absolute;
  width: var(--point);
  height: var(--point);
  border-radius: 50%;
  background: var(--welcome-point);
}
.welcome-skip {
  position: absolute;
  top: max(8px, var(--sx-safe-top));
  right: max(12px, var(--sx-safe-right));
  z-index: 2;
  min-width: 44px;
  min-height: 44px;
  color: var(--welcome-ink);
  opacity: .85;
  font-size: 13px;
}
.welcome-skip:hover:not(:disabled), .welcome-skip:focus-visible { opacity: 1; }
.welcome-title {
  position: relative;
  isolation: isolate;
  width: 100%;
  text-align: center;
  margin-block-end: min(9vh, 76px);
}
.welcome-title::before {
  position: absolute;
  z-index: -1;
  inset: -2.5rem -15vw;
  background: radial-gradient(ellipse, var(--welcome-scrim) 0% 37%, transparent 72%);
  content: '';
  pointer-events: none;
}
.welcome-brand {
  margin-block-end: clamp(48px, 12vw, 64px);
  color: var(--welcome-ink);
  font-size: clamp(18px, 4.7vw, 21px);
  font-weight: 500;
  letter-spacing: .15em;
}
.welcome-slogan {
  font-family: var(--serif);
  font-size: clamp(34px, 8.8vw, 40px);
  font-weight: 600;
  line-height: 1.45;
  letter-spacing: .035em;
}
.welcome-slogan span { display: block; white-space: nowrap; }
.welcome-slogan span + span { margin-block-start: 1em; }
.welcome-brand, .welcome-slogan span { opacity: 0; }
.welcome-intro .welcome-brand { animation: brand-in .3s ease-out both; }
.welcome-intro .welcome-slogan span { animation: slogan-in .45s .5s ease-out both; }
.welcome-intro .welcome-slogan span + span { animation-delay: 1s; }
.welcome-intro .welcome-moon { animation: moon-breath 8s ease-in-out infinite; }
.welcome-suspended :is(.welcome-brand, .welcome-slogan span, .welcome-moon) { animation-play-state: paused; }
@keyframes brand-in { from { opacity: 0; } to { opacity: .85; } }
@keyframes slogan-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes moon-breath {
  0%, 100% { opacity: .3; }
  50% { opacity: .43; }
}
@media (prefers-reduced-motion: reduce) {
  .mobile-welcome { transition: none; }
  .mobile-welcome :is(.welcome-brand, .welcome-slogan span, .welcome-moon) { animation: none; }
  .mobile-welcome .welcome-brand { opacity: .85; }
  .mobile-welcome .welcome-slogan span { opacity: 1; }
}
</style>
