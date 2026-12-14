<script setup>
import CategoryLabel from '../records/CategoryLabel.vue'
import { computed, ref } from 'vue'
import { Shuffle, X } from 'lucide-vue-next'
import { user } from '../../repository/index.ts'
import { localDate } from '../../lib/dates.js'
import { abandonWish, drawWish } from '../../repository/index.ts'

const props = defineProps({ stats: Object })
const emit = defineEmits(['changed'])
const storageKey = `xingxuji:wishlist-drawn:${user.value?.id ?? 'demo'}`
const previous = ref(sessionStorage.getItem(storageKey))
const dialog = ref(null)
const card = ref(null)
const busy = ref(false)
const error = ref('')
const disabled = computed(() => !props.stats?.randomCount ||
  (props.stats.randomCount === 1 && props.stats.onlyRandomId === previous.value))

async function draw() {
  busy.value = true
  error.value = ''
  card.value = null
  try {
    card.value = await drawWish(previous.value)
    if (!card.value) {
      emit('changed')
      error.value = '暂时没有可翻的随缘愿望。'
      return
    }
    previous.value = card.value.id
    sessionStorage.setItem(storageKey, previous.value)
    dialog.value.showModal()
  } catch (cause) { error.value = cause.message || '暂时无法翻卡。' }
  finally { busy.value = false }
}

async function putAside() {
  busy.value = true
  error.value = ''
  try {
    await abandonWish(card.value.id)
    dialog.value.close()
    emit('changed', '已把愿望暂时放下，可在「已归档」找到。')
  } catch (cause) { error.value = cause.message || '暂时无法更新这条愿望。' }
  finally { busy.value = false }
}
</script>

<template>
  <div>
    <button type="button" class="btn btn-quiet wish-touch" :disabled="disabled || busy" @click="draw">
      <Shuffle :size="16" aria-hidden="true" /> 随机翻一张
    </button>
    <p v-if="error && !card" class="muted" role="alert">{{ error }}</p>
    <dialog ref="dialog" class="panel wish-dialog wish-small-dialog" aria-labelledby="wish-random-heading" @cancel="busy && $event.preventDefault()">
      <div v-if="card" class="grid gap-3">
        <header class="wish-dialog-heading">
          <h2 id="wish-random-heading">随机翻一张</h2>
          <button type="button" class="btn btn-quiet wish-touch" aria-label="关闭翻卡" :disabled="busy" @click="dialog.close()"><X :size="17" /></button>
        </header>
        <article class="wish-random-note">
          <CategoryLabel module="wish" :record="card" class="tag"/>
          <h3>{{ card.title }}</h3>
          <p class="muted tabular-nums">许愿于 {{ localDate(new Date(card.created_at)) }}</p>
        </article>
        <p v-if="error" class="muted" role="alert">{{ error }}</p>
        <footer class="flex flex-wrap justify-end gap-2">
          <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" @click="putAside">暂时放下</button>
          <button type="button" class="btn btn-primary wish-touch" :disabled="busy" @click="dialog.close()">还在惦记</button>
        </footer>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.wish-random-note { border: 1px solid var(--line); background: var(--surface-alt); border-radius: .85rem; padding: 1rem; }
.wish-random-note h3 { font: 700 1.4rem var(--serif); margin: .45rem 0; overflow-wrap: anywhere; }
.wish-random-note p { margin: 0; }
</style>
