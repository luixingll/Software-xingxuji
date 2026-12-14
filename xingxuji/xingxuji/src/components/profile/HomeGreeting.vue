<script setup>
import { ArrowRight, CalendarDays, Timer, X } from 'lucide-vue-next'

defineProps({ name: { type: String, required: true }, greeting: { type: String, required: true },
  dateText: { type: String, required: true }, birthday: Boolean })
const emit = defineEmits(['dismiss'])
</script>

<template>
  <section class="home-observatory" :class="{ 'welcome-birthday': birthday }" aria-labelledby="welcome-title">
    <div v-if="birthday" class="birthday-sky" aria-hidden="true">
      <span v-for="meteor in 6" :key="meteor" class="birthday-meteor"></span>
    </div>
    <div class="home-greeting-copy">
      <p class="home-greeting-date"><CalendarDays :size="14" :stroke-width="1.65" aria-hidden="true" />{{ dateText }}</p>
      <h1 id="welcome-title" :title="name">
        <span>{{ birthday ? '生日快乐' : greeting }}{{ name ? '，' : '' }}</span><span v-if="name" class="home-greeting-name">{{ name }}</span>
      </h1>
      <p v-if="birthday" class="birthday-wish">今天可以不厉害，但一定要开心。</p>
      <RouterLink class="btn home-greeting-action" to="/study"><Timer :size="17" aria-hidden="true" /> 开始专注 <ArrowRight :size="16" aria-hidden="true" /></RouterLink>
    </div>
    <button v-if="birthday" type="button" class="icon-btn birthday-dismiss" aria-label="关闭今天的生日问候"
      title="关闭今天的生日问候" @click="emit('dismiss')"><X :size="18" /></button>
  </section>
</template>

<style scoped>
.home-observatory {
  position:relative;
  isolation:isolate;
  min-height:clamp(228px,26vw,300px);
  display:grid;
  align-items:start;
  overflow:hidden;
  border-radius:24px;
  padding:clamp(22px,3.7vw,48px);
  color:#fdf4ed;
  background:#20192d;
  background-image:linear-gradient(90deg,#1c152bd9 3%,#1c152b80 42%,transparent 75%),var(--sky-art);
  background-size:cover;
  background-position:72% 51%;
  box-shadow:0 13px 28px #281b3829;
}
.home-greeting-copy { position:relative; min-width:0; width:min(100%,38rem); }
.home-greeting-date { display:flex; align-items:center; gap:7px; white-space:nowrap; color:#f1dcce; font-size:13px; letter-spacing:.04em; }
.home-greeting-copy h1 {
  display:flex; align-items:baseline; column-gap:.13em; margin:10px 0 16px;
  font:650 clamp(24px,6.3vw,48px)/1.25 var(--serif); letter-spacing:.015em;
  white-space:nowrap; text-shadow:0 3px 18px #180b29c0;
}
.home-greeting-name { min-width:0; overflow:hidden; text-overflow:ellipsis; }
.home-greeting-action { min-height:45px; padding-inline:14px; gap:8px; border-radius:10px; background:#f6e4cf; color:#2c2036; white-space:nowrap; }
.home-greeting-action:hover { background:#fff0e1; }
.home-greeting-action:focus-visible,.birthday-dismiss:focus-visible { outline-color:#f6dcb9; }
.birthday-wish { margin:-8px 0 9px; color:#f5e2d4; font-size:13px; overflow-wrap:anywhere; }
.birthday-dismiss { position:absolute; z-index:2; top:8px; right:8px; min-width:44px; min-height:44px; color:#fff2eb; background:#1a132ca6; }
@media(max-width:580px) {
  .home-observatory { min-height:clamp(164px,45vw,214px); align-items:center; padding:18px clamp(16px,5vw,24px);
    background-position:71% 47%; border-radius:20px;
    background-image:linear-gradient(100deg,#1b1329d9,transparent 92%),linear-gradient(180deg,#19112652,transparent 76%),var(--sky-art); }
  .home-greeting-copy h1 { margin-block:8px 12px; }
  .home-greeting-action { min-height:42px; }
  .welcome-birthday .home-greeting-date { margin-inline-end:40px; }
}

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
