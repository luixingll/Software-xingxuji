<script setup>
import { ArrowRight, CalendarDays, Timer, X } from 'lucide-vue-next'

defineProps({ name: { type: String, required: true }, greeting: { type: String, required: true },
  dateText: { type: String, required: true }, birthday: Boolean })
const emit = defineEmits(['dismiss'])
</script>

<template>
  <section class="welcome-banner" :class="{ 'welcome-birthday': birthday }" aria-labelledby="welcome-title">
    <div v-if="birthday" class="birthday-sky" aria-hidden="true">
      <span v-for="meteor in 6" :key="meteor" class="birthday-meteor"></span>
    </div>
    <div class="welcome-inner">
      <p class="welcome-date"><CalendarDays :size="15" :stroke-width="1.7" />{{ dateText }}</p>
      <h1 id="welcome-title">{{ birthday ? '生日快乐' : greeting }}，{{ name }}</h1>
      <p v-if="birthday" class="birthday-wish">今天可以不厉害，但一定要开心。</p>
      <RouterLink class="btn welcome-button" to="/study"><Timer :size="17" /> 开始专注 <ArrowRight :size="16" /></RouterLink>
    </div>
    <button v-if="birthday" type="button" class="icon-btn birthday-dismiss" aria-label="关闭今天的生日问候"
      title="关闭今天的生日问候" @click="emit('dismiss')"><X :size="18" /></button>
  </section>
</template>

<style scoped>
.welcome-birthday::before {
  background: linear-gradient(100deg,rgb(63 45 55 / 92%),rgb(91 68 70 / 48%) 65%,rgb(148 111 87 / 14%));
}
.welcome-birthday .welcome-inner { position: relative; z-index: 1; padding-inline-end: clamp(3.4rem,8vw,5rem); }
.birthday-wish { margin: -.2rem 0 .86rem; color: #f1e2df; font-size: .93rem; overflow-wrap: anywhere; }
.birthday-dismiss { position: absolute; z-index: 2; top: .55rem; right: .55rem; min-width: 44px; min-height: 44px; color: #f1e2df; }
.welcome-inner h1 { overflow-wrap: anywhere; }

.birthday-sky {
  position: absolute;
  inset: 0;
  pointer-events: none;
  mask-image: linear-gradient(90deg, transparent 12%, #000 56%);
  background:
    radial-gradient(circle at 63% 19%, rgb(252 223 192 / 63%) 0 .8px, transparent 2.4px),
    radial-gradient(circle at 71% 35%, rgb(236 228 255 / 55%) 0 .6px, transparent 1.9px),
    radial-gradient(circle at 76% 13%, rgb(255 236 211 / 74%) 0 1px, transparent 3px),
    radial-gradient(circle at 83% 49%, rgb(245 230 249 / 52%) 0 .8px, transparent 2.1px),
    radial-gradient(circle at 88% 24%, rgb(255 241 224 / 63%) 0 .7px, transparent 2.2px),
    radial-gradient(circle at 94% 38%, rgb(243 230 255 / 64%) 0 .8px, transparent 2.5px);
}
.birthday-meteor {
  --distance: clamp(9rem, 25vw, 23rem);
  --trail: rgb(231 214 252 / 58%);
  --peak: .78;
  position: absolute;
  top: var(--top);
  left: var(--left);
  width: var(--length, clamp(4rem, 12vw, 9rem));
  height: 2px;
  border-radius: 1rem;
  transform-origin: right center;
  opacity: 0;
  background: linear-gradient(90deg, transparent, var(--trail) 82%, #fff4df);
  animation: birthday-meteor-flight var(--cycle) linear var(--delay) infinite;
}
.birthday-meteor::after {
  content: "";
  position: absolute;
  right: 0;
  top: -.5px;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: #fff5e9;
  box-shadow: 0 0 6px 1px var(--trail);
}
.birthday-meteor:nth-child(1) { --left: 68%; --top: 4%; --cycle: 8.4s; --delay: -.43s; }
.birthday-meteor:nth-child(2) { --left: 83%; --top: 20%; --cycle: 10.3s; --delay: -7.8s; --trail: rgb(255 212 171 / 62%); }
.birthday-meteor:nth-child(3) { --left: 49%; --top: 5%; --cycle: 11.1s; --delay: -6.4s; --length: 4.5rem; --peak: .56; }
.birthday-meteor:nth-child(4) { --left: 92%; --top: 4%; --cycle: 9.5s; --delay: -5.7s; --length: 7.5rem; }
.birthday-meteor:nth-child(5) { --left: 65%; --top: 25%; --cycle: 12.7s; --delay: -11.4s; --trail: rgb(255 218 179 / 64%); }
.birthday-meteor:nth-child(6) { --left: 78%; --top: 8%; --cycle: 7.1s; --delay: -2.8s; --length: 3.75rem; --peak: .56; }

@keyframes birthday-meteor-flight {
  0% { opacity: 0; transform: translate3d(0, 0, 0) rotate(142deg); }
  3% { opacity: var(--peak); }
  19%, 100% { opacity: 0; transform: translate3d(calc(-1 * var(--distance)), calc(.78 * var(--distance)), 0) rotate(142deg); }
}

@media (prefers-reduced-motion: reduce) {
  .birthday-meteor { animation: none; }
}
</style>
