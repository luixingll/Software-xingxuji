<script setup>
import { ArrowRight, BookOpen, ChartColumn, Sparkle, Timer } from 'lucide-vue-next'
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { hideNativeSplash } from '../utils/nativeSplash.js'

const route = useRoute(), router = useRouter()
const step = ref(0)
const features = [
  { title:'记录', text:'收藏书页、旅途与日常片刻', icon:BookOpen },
  { title:'专注', text:'计时、安排待办，记录投入的时间', icon:Timer },
  { title:'回望', text:'按月份和年份回看自己的记录', icon:ChartColumn },
]
let touchStart = null

function enter() {
  if (route.query.guide === '1') return router.replace({ name:'archive-settings' })
  return router.replace({ name:'login' })
}
function next() {
  if (step.value < 2) step.value++
  else void enter()
}
function swipe(event) {
  const touch = event.changedTouches[0]
  if (!touchStart || !touch) return
  const dx = touch.clientX - touchStart.clientX, dy = touch.clientY - touchStart.clientY
  touchStart = null
  if (Math.abs(dx) > Math.max(45,Math.abs(dy))) step.value = Math.max(0,Math.min(2,step.value + (dx < 0 ? 1 : -1)))
}
onMounted(hideNativeSplash)
</script>

<template>
  <main class="mobile-welcome" @touchstart.passive="touchStart=$event.touches[0]" @touchend.passive="swipe">
    <header class="welcome-top">
      <span class="guide-brand"><Sparkle :size="19" :stroke-width="1.6" aria-hidden="true" /> 星序集</span>
      <button type="button" class="guide-skip" @click="enter">跳过</button>
    </header>
    <div class="welcome-stage">
      <Transition name="guide" mode="out-in">
        <section v-if="step===0" key="brand" class="welcome-copy">
          <h1>留下的痕迹<br><em>会连成星轨</em></h1>
          <p>把日子过成可回看的坐标</p>
        </section>
        <section v-else-if="step===1" key="features" class="welcome-copy">
          <h1>记录你的日常</h1>
          <ul class="guide-features">
            <li v-for="item in features" :key="item.title">
              <component :is="item.icon" :size="24" aria-hidden="true" />
              <div><strong>{{ item.title }}</strong><small>{{ item.text }}</small></div>
            </li>
          </ul>
        </section>
        <section v-else key="start" class="welcome-copy">
          <h1>从今天开始</h1>
          <p>记录默认保存在本机</p>
        </section>
      </Transition>
    </div>
    <footer class="welcome-bottom">
      <div class="guide-dots" role="group" aria-label="引导页码">
        <button v-for="n in 3" :key="n" type="button" :aria-label="`第 ${n} 页`" :aria-current="step===n-1 ? 'step' : undefined"
          @click="step=n-1"><i></i></button>
      </div>
      <button class="btn guide-next" type="button" @click="next">{{ step===2 ? '进入星序集' : '继续' }} <ArrowRight :size="18" aria-hidden="true" /></button>
    </footer>
  </main>
</template>

<style scoped>
.mobile-welcome { position:relative; min-height:100dvh; isolation:isolate; display:grid; grid-template-rows:auto 1fr auto;
  padding:calc(14px + var(--sx-safe-top)) max(24px,var(--sx-safe-right)) calc(18px + var(--sx-safe-bottom)) max(24px,var(--sx-safe-left));
  color:#f9f1ee; background:#171222;
  background-image:linear-gradient(180deg,#100b1a96 0%,transparent 25%,transparent 34%,#1510208c 60%,#130f1def 89%),var(--sky-art);
  background-size:cover; background-position:75% center; }
.welcome-top { display:flex; justify-content:space-between; gap:12px; align-items:center; min-height:44px; }
.guide-brand { display:inline-flex; gap:9px; align-items:center; font:700 19px/1.2 var(--serif); letter-spacing:.14em; }
.guide-brand svg { color:#f6dcb9; }
.guide-skip { color:#eee1e9; min-height:44px; min-width:44px; text-align:end; font-size:13px; }
.welcome-stage { display:grid; align-items:end; justify-items:center; min-height:300px; padding-block:16vh 22px; }
.welcome-copy { width:min(100%,26rem); text-align:left; }
.welcome-copy h1 { text-wrap:balance; font:650 clamp(32px,11vw,54px)/1.16 var(--serif); letter-spacing:.045em; text-shadow:0 2px 16px #120c20a8; }
.welcome-copy h1 em { font-style:normal; color:#f7d7af; }
.welcome-copy p { margin:12px 0 0; color:#efe2ec; font-size:14px; }
.guide-features { margin:16px 0 0; list-style:none; padding:5px 14px; text-align:left; border-radius:14px; background:#181324dc; border:1px solid #e0c9e038; }
.guide-features li { display:flex; align-items:center; min-height:57px; gap:13px; }
.guide-features li+li { border-top:1px solid #e0c9e038; }
.guide-features svg { color:#f7d7af; flex:none; }
.guide-features strong,.guide-features small { display:block; }
.guide-features small { color:#e4d4e4; font-size:12px; }
.welcome-bottom { display:grid; width:min(100%,26rem); gap:6px; margin-inline:auto; }
.welcome-bottom .guide-next { min-height:50px; border-radius:13px; background:#f4dec6; color:#282033; font-size:15px; }
.welcome-bottom .guide-next:hover { background:#fff2df; }
.guide-dots { display:flex; }
.guide-dots button { display:grid; place-items:center; width:34px; height:36px; }
.guide-dots i { width:7px; height:7px; background:#f5d4a8; opacity:.45; border-radius:50%; }
.guide-dots [aria-current] i { width:23px; opacity:1; border-radius:8px; }
.guide-enter-active,.guide-leave-active { transition:opacity 150ms ease,transform 150ms ease; }
.guide-enter-from { opacity:0; transform:translateX(16px); }
.guide-leave-to { opacity:0; transform:translateX(-16px); }
@media(min-width:760px) {
  .mobile-welcome { padding-inline:clamp(40px,7vw,110px); background-position:center 48%;
    background-image:linear-gradient(90deg,#130e21e3,transparent 68%),linear-gradient(0deg,#130e21c7,transparent 53%),var(--sky-art); }
  .welcome-stage,.welcome-bottom { justify-items:start; margin-inline:0; }
  .welcome-bottom > * { width:100%; }
}
@media(max-height:600px) { .welcome-stage { min-height:245px; padding-block:40px 16px; } }
@media(prefers-reduced-motion:reduce) { .guide-enter-active,.guide-leave-active { transition:none; } }
</style>
