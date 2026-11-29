<script setup>
import { computed, nextTick, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { yearMonthLabel } from '../utils/chinadate.js'

const props = defineProps({ month: { type: String, required: true }, today: { type: String, required: true } })
const emit = defineEmits(['month', 'today'])
const dialog = ref(null), trigger = ref(null), draftYear = ref(0), draftMonth = ref(1)
const bounds = ref({})
const years = computed(() => Array.from({ length: 21 }, (_, i) => Number(props.today.slice(0,4)) - 10 + i))

async function open() {
  draftYear.value = Number(props.month.slice(0,4))
  draftMonth.value = Number(props.month.slice(5,7))
  const rect = trigger.value.getBoundingClientRect()
  bounds.value = { '--jump-top': `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 310))}px`,
    '--jump-left': `${Math.max(8, Math.min(rect.left, window.innerWidth - 344))}px` }
  dialog.value.showModal()
  await nextTick()
  dialog.value.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
}
function choose(month) {
  emit('month', `${draftYear.value}-${String(month).padStart(2,'0')}-01`)
  dialog.value.close()
}
</script>

<template>
  <button ref="trigger" type="button" class="month-title" aria-haspopup="dialog" @click="open">
    {{ yearMonthLabel(month) }} <ChevronDown :size="15" />
  </button>
  <Teleport to="body">
    <dialog ref="dialog" closedby="any" class="panel month-jump" :style="bounds" aria-label="选择年月"
      @click.self="dialog.close()">
      <div class="month-jump-inner">
        <nav class="jump-years" aria-label="年份">
          <button v-for="year in years" :key="year" type="button" class="btn btn-quiet"
            :aria-current="draftYear === year" @click="draftYear = year">{{ year }}年</button>
        </nav>
        <div class="jump-months" aria-label="月份">
          <button v-for="number in 12" :key="number" type="button" class="btn btn-quiet"
            :aria-pressed="draftYear === Number(month.slice(0,4)) && number === draftMonth"
            @click="choose(number)">{{ number }}月</button>
        </div>
        <footer class="flex justify-between gap-2">
          <button type="button" class="btn btn-quiet" @click="emit('today'); dialog.close()">回到今天</button>
          <button type="button" class="btn btn-primary" @click="choose(draftMonth)">确定</button>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.month-title { display:inline-flex; align-items:center; justify-content:center; gap:.3rem; min-height:42px; font-weight:700; }
.month-jump { position:fixed; inset:var(--jump-top) auto auto var(--jump-left); margin:0; width:min(336px,calc(100% - 16px)); color:var(--text); max-height:calc(100dvh - 16px); }
.month-jump::backdrop { background:#20192755; }
.month-jump-inner { padding:.85rem; display:grid; gap:.65rem; }
.jump-years { display:flex; gap:.25rem; overflow-x:auto; padding-bottom:.25rem; }
.jump-years .btn { flex:none; white-space:nowrap; }
.jump-months { display:grid; gap:.35rem; grid-template-columns:repeat(4,minmax(0,1fr)); }
.jump-months [aria-pressed=true], .jump-years [aria-current=true] { background:var(--accent-soft); color:var(--accent); }
:global(body:has(.month-jump[open])) { overflow:hidden; }
@media (max-width:640px) {
  .month-jump { inset:auto 0 0; width:100%; max-width:none; border-radius:16px 16px 0 0; }
  .month-jump-inner { padding-bottom:max(.85rem,env(safe-area-inset-bottom)); }
}
</style>
