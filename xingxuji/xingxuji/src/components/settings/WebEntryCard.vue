<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { WEB_DOMAIN_BACKUP, WEB_DOMAIN_PRIMARY, WEB_URL_BACKUP, WEB_URL_PRIMARY } from '../../config/links.js'
import { copyText } from '../../utils/clipboard.js'
import { openExternal } from '../../utils/openExternal.js'

const props = defineProps({ signedIn: Boolean, syncEnabled: Boolean })
const subtitle = computed(() => {
  if (!props.signedIn) return '网页版需要登录，注册后即可跨设备使用'
  return props.syncEnabled
    ? '在电脑浏览器里继续记录，数据会同步到云端'
    : '仅打开网页，数据不与本地同步'
})
const entries = [
  { label: '主站', domain: WEB_DOMAIN_PRIMARY, url: WEB_URL_PRIMARY, primary: true },
  { label: '备用', domain: WEB_DOMAIN_BACKUP, url: WEB_URL_BACKUP, primary: false },
]

const toast = ref(null)
let toastTimer
let action = 0

function announce(request, message) {
  if (request !== action) return
  clearTimeout(toastTimer)
  toast.value = { request, message }
  toastTimer = setTimeout(() => { toast.value = null }, 3200)
}

async function open(url) {
  const request = ++action
  if (!props.signedIn) { announce(request,'登录后可访问网页版'); return }
  try {
    await openExternal(url)
  } catch {
    announce(request, '未能打开浏览器，请手动复制网址，也可以尝试备用站。')
  }
}

async function copy(url) {
  const request = ++action
  if (!props.signedIn) { announce(request,'登录后可访问网页版'); return }
  const copied = await copyText(url)
  announce(request, copied ? '网址已复制' : '未能复制网址，请重试。')
}

onBeforeUnmount(() => {
  action++
  clearTimeout(toastTimer)
})
</script>

<template>
  <section class="panel settings-panel web-entry" aria-labelledby="web-entry-heading">
    <header class="web-entry-header">
      <h2 id="web-entry-heading">网页版</h2>
      <button class="btn btn-quiet" type="button" @click="open(WEB_URL_PRIMARY)">打开主站</button>
    </header>
    <p class="web-entry-subtitle">{{ subtitle }}</p>
    <ul class="web-entry-list">
      <li v-for="entry in entries" :key="entry.label" class="web-entry-row">
        <span class="web-entry-label">{{ entry.label }}</span>
        <span class="web-entry-domain" :title="entry.domain">{{ entry.domain }}</span>
        <button type="button" :class="entry.primary ? 'btn btn-quiet web-entry-open' : 'web-entry-text'"
          :aria-label="`打开${entry.label}网址`" @click="open(entry.url)">打开</button>
        <button class="web-entry-text" type="button" :aria-label="`复制${entry.label}网址`"
          @click="copy(entry.url)">复制</button>
        <small v-if="!entry.primary" class="web-entry-hint">主站打不开时再用</small>
      </li>
    </ul>
    <div class="web-entry-toast" role="status" aria-live="polite" aria-atomic="true">
      <p v-if="toast" :key="toast.request" class="panel">{{ toast.message }}</p>
    </div>
  </section>
</template>

<style scoped>
.web-entry { display: grid; gap: 0; }
.web-entry-header { display: flex; align-items: center; justify-content: space-between; gap: var(--settings-field-gap); }
.web-entry-header h2 { font-size: 16px; font-weight: 600; }
.web-entry-subtitle { font-size: 13px; color: var(--muted); }
.web-entry-list { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
.web-entry-row {
  display: grid;
  grid-template-columns: 2em minmax(0, 1fr) 44px 44px;
  align-items: center;
  column-gap: 8px;
  min-width: 0;
}
.web-entry-row + .web-entry-row { margin-top: 4px; }
.web-entry-label, .web-entry-domain, .web-entry-text { font-size: 12px; }
.web-entry-label, .web-entry-text, .web-entry-hint { color: var(--muted); }
.web-entry-domain { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.web-entry-open, .web-entry-text { min-width: 44px; min-height: 44px; padding: 0; }
.web-entry-text:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
.web-entry-hint { grid-column: 2 / -1; justify-self: end; font-size: 11px; }
.web-entry-toast {
  position: fixed;
  z-index: 5;
  inset-inline: calc(12px + var(--sx-safe-left)) calc(12px + var(--sx-safe-right));
  bottom: calc(16px + var(--sx-safe-bottom));
  display: grid;
  justify-items: center;
  pointer-events: none;
}
.web-entry-toast p { padding: 8px 14px; box-shadow: 0 5px 25px #14101d26; }
</style>
