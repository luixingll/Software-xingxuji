<script setup>
import { onBeforeUnmount, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { author, authorFeedbackTemplate } from '../config/author.js'
import { copyText } from '../utils/clipboard.js'
import { openExternal } from '../utils/openExternal.js'
import { isNativePlatform } from '../utils/platform.ts'

defineProps({ standalone: Boolean })

const version = import.meta.env.VITE_APP_VERSION?.trim()
const versionLabel = version ? `v${version}` : '未标注版本'
const feedback = authorFeedbackTemplate(versionLabel)
const email = author.email()
const mailto = `mailto:${email}?subject=${encodeURIComponent(author.emailSubject)}&body=${encodeURIComponent(feedback.replaceAll('\n', '\r\n'))}`
const toast = ref(null)
let toastTimer
let action = 0

function announce(message, failed = false) {
  clearTimeout(toastTimer)
  toast.value = { message, failed, id: action }
  toastTimer = setTimeout(() => { toast.value = null }, 2600)
}

async function copy(value, message = '已复制') {
  const request = ++action
  const copied = await copyText(value)
  if (request === action) announce(copied ? message : '复制失败，请手动选择', !copied)
}

async function openLink(event, url) {
  if (!isNativePlatform()) return
  event.preventDefault()
  const request = ++action
  try {
    await openExternal(url)
  } catch {
    if (request === action) announce('未能打开浏览器，请手动复制网址。', true)
  }
}

onBeforeUnmount(() => { action++; clearTimeout(toastTimer) })
</script>

<template>
  <component :is="standalone ? 'main' : 'section'" class="author-page" :class="{ 'author-standalone': standalone }"
    aria-labelledby="author-name">
    <RouterLink v-if="standalone" class="text-button author-home" :to="{ name: 'home' }">← 星序集</RouterLink>
    <div class="panel author-card">
      <header class="page-heading">
        <h1 id="author-name">{{ author.name }}</h1>
        <p>{{ author.role }}</p>
      </header>
      <div class="author-introduction">
        <p v-for="paragraph in author.introduction" :key="paragraph">{{ paragraph }}</p>
      </div>

      <p class="muted text-sm">影视资料部分来自
        <a class="text-button" href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a> 和 Bangumi。
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </p>
      <section class="author-section" aria-labelledby="author-contact">
        <h2 id="author-contact">联系方式</h2>
        <dl class="author-contacts">
          <div class="author-contact-row">
            <dt>邮箱</dt>
            <dd><a class="text-button author-contact-link" :href="mailto">{{ email }}</a></dd>
            <dd><button class="btn btn-quiet" type="button" aria-label="复制邮箱" @click="copy(email)">复制</button></dd>
          </div>
          <div class="author-contact-row">
            <dt>微信号</dt>
            <dd>{{ author.wechat }}</dd>
            <dd><button class="btn btn-quiet" type="button" aria-label="复制微信号" @click="copy(author.wechat)">复制</button></dd>
          </div>
          <div class="author-contact-row">
            <dt>GitHub 仓库</dt>
            <dd><a class="text-button author-contact-link" :href="author.repositoryUrl" target="_blank" rel="noopener noreferrer"
              @click="openLink($event, author.repositoryUrl)">{{ author.repositoryUrl }}</a></dd>
            <dd><button class="btn btn-quiet" type="button" aria-label="复制仓库链接" @click="copy(author.repositoryUrl)">复制</button></dd>
          </div>
        </dl>
      </section>

      <section class="author-section" aria-labelledby="author-feedback">
        <h2 id="author-feedback">{{ author.feedbackHeading }}</h2>
        <pre class="author-template">{{ feedback }}</pre>
        <div class="author-actions">
          <button class="btn btn-primary" type="button" @click="copy(feedback, '模板已复制，可直接粘贴发送')">复制反馈模板</button>
          <a class="btn btn-quiet" :href="mailto">发邮件给我</a>
        </div>
      </section>
    </div>

    <footer class="author-footer">
      <p>{{ versionLabel }} · 更新于 <time :datetime="author.updatedOn">{{ author.updatedOn }}</time></p>
      <p>{{ author.dataNote }}</p>
    </footer>
    <div class="author-toast" role="status" aria-live="polite" aria-atomic="true">
      <p v-if="toast" :key="toast.id" class="panel" :class="{ 'copy-error': toast.failed }">{{ toast.message }}</p>
    </div>
  </component>
</template>

<style scoped>
.author-page { max-width: 720px; margin-inline: auto; }
.author-standalone {
  padding: calc(20px + var(--sx-safe-top)) calc(16px + var(--sx-safe-right))
    calc(28px + var(--sx-safe-bottom)) calc(16px + var(--sx-safe-left));
}
.author-home { display: inline-flex; align-items: center; min-height: 44px; margin-bottom: 8px; }
.author-card { padding: clamp(16px, 4vw, 32px); }
.author-introduction { display: grid; gap: 0.65rem; font-size: 15px; line-height: 1.85; }
.author-section { margin-top: 22px; padding-top: 19px; border-top: 1px solid var(--line); }
.author-section h2 { font: 700 17px/1.45 var(--serif); }
.author-contacts { display: grid; gap: 4px; margin-top: 8px; }
.author-contact-row { display: grid; grid-template-columns: 5rem minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.author-contact-row dt, .author-footer { color: var(--muted); font-size: 13px; }
.author-contact-row dd { margin: 0; overflow-wrap: anywhere; }
.author-contact-link { display: inline-flex; align-items: center; min-height: 44px; }
.author-card .btn { min-height: 44px; min-width: 44px; }
.author-template {
  margin: 12px 0; padding: 12px; border-radius: 9px; background: var(--surface-alt);
  font: 13px/1.8 ui-monospace, Consolas, var(--sans); white-space: pre-wrap; overflow-wrap: anywhere;
}
.author-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.author-footer { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 4px 16px; }
.author-toast {
  position: fixed; z-index: 5; inset-inline: calc(12px + var(--sx-safe-left)) calc(12px + var(--sx-safe-right));
  bottom: calc(16px + var(--sx-safe-bottom)); display: grid; justify-items: center; pointer-events: none;
}
.author-toast p { padding: 8px 14px; box-shadow: 0 5px 25px #14101d26; }
.copy-error { color: var(--danger); }
</style>
