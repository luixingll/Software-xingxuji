<script setup>
import { computed, onMounted, ref } from 'vue'
import { ArrowLeft, Check, Eye, PencilLine, X } from 'lucide-vue-next'
import PhotoUploader from '../records/PhotoUploader.vue'
import DiaryMoodWeather from './DiaryMoodWeather.vue'
import { diaryMarkdown, diaryWeekday, diaryWordCount, markdownInline } from '../../lib/diary.js'
import { discardDiaryDraft, fetchDiaryDay } from '../../repository/index.ts'
import { useDiaryAutosave } from './useDiaryAutosave.js'
import { displayDate } from '../../utils/chinadate.js'

const props = defineProps({ day: { type: String, required: true }, entry: Object, calendar: Object, remoteAvailable: Boolean })
const emit = defineEmits(['close','saved','reload'])
const dialog = ref(null)
const uploader = ref(null)
const photosBusy = ref(false)
const preview = ref(false)
const tagInput = ref('')
const tagError = ref('')
const closing = ref(false)
const reloadError = ref('')
const { id, draft, initialImages, busy, dirty, conflict, error, storageError, status, save, stop } = useDiaryAutosave({
  day: props.day, entry: props.entry, calendar: props.calendar, remoteAvailable: props.remoteAvailable, uploader, photosBusy,
  onSaved: row => emit('saved', row),
})
const savedPaths = new Set((props.entry?.images ?? []).map(photo => photo.path))
const stagedPaths = initialImages.map(photo => photo.path).filter(path => path && !savedPaths.has(path))
const locked = computed(() => busy.value || photosBusy.value || closing.value)
const count = computed(() => diaryWordCount(draft.content))
const blocks = computed(() => preview.value ? diaryMarkdown(draft.content).map(block => ({
  ...block, content: block.type === 'p' ? markdownInline(block.lines.join('\n')) : block.lines.map(markdownInline),
})) : [])

onMounted(() => dialog.value.showModal())

function addTag() {
  tagError.value = ''
  const tag = tagInput.value.trim()
  if (!tag) return
  if (!draft.tags.includes(tag)) {
    if (draft.tags.length >= 20 || Array.from(tag).length > 30) {
      tagError.value = '最多添加 20 个标签，每个标签最多 30 字。'
      return
    }
    draft.tags = [...draft.tags, tag]
  }
  tagInput.value = ''
}

async function close(manual = false) {
  if (locked.value) return
  closing.value = true
  try {
    if (manual && tagInput.value.trim()) {
      addTag()
      if (tagError.value) return
    }
    const saved = !dirty.value || await save({ manual })
    if (saved || (!manual && !storageError.value)) emit('close', { saved })
  } finally { closing.value = false }
}

async function reload() {
  if (locked.value || !window.confirm('载入最新版本会清除当前本机草稿。需要留存的文字可以先复制。确定载入吗？')) return
  closing.value = true
  reloadError.value = ''
  try {
    const latest = await fetchDiaryDay(props.day)
    await discardDiaryDraft(props.day, latest)
    stop()
    emit('reload')
  } catch (cause) {
    reloadError.value = cause.message || '暂时无法载入最新版本。'
  } finally { closing.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="diary-editor" aria-labelledby="diary-writing-date" @cancel.prevent="close()">
    <header class="diary-writing-header">
      <button class="btn btn-quiet diary-touch" type="button" aria-label="关闭日记编辑器" :disabled="locked" @click="close()">
        <ArrowLeft :size="17" aria-hidden="true" /><span>关闭</span>
      </button>
      <div class="diary-writing-date tabular-nums">
        <h2 id="diary-writing-date">{{ displayDate(day, draft.calendar_date) }}</h2><span>{{ diaryWeekday(day) }}</span>
      </div>
      <button class="btn btn-primary diary-touch" type="button" :disabled="locked || conflict" @click="close(true)">
        <Check :size="17" aria-hidden="true" /> 保存
      </button>
    </header>
    <div class="diary-writing-body">
      <div class="diary-writing-status">
        <p class="muted tabular-nums" role="status">{{ busy ? '正在同步…' : status }}</p>
        <span class="muted tabular-nums">{{ count }} 字</span>
      </div>
      <p v-if="storageError" class="status-error" role="alert">{{ storageError }}</p>
      <div v-if="conflict" class="diary-clock-note" role="alert">
        <p>这一天的日记已在别处更新，本机草稿已保留。</p>
        <button type="button" class="btn btn-quiet diary-touch" :disabled="locked" @click="reload">载入最新版本</button>
        <p v-if="reloadError" class="status-error">{{ reloadError }}</p>
      </div>
      <p v-else-if="error" class="status-error" role="alert">{{ error }}</p>
      <input v-model="draft.title" class="diary-writing-title" type="text" maxlength="160" aria-label="标题（选填）" placeholder="标题（选填）" />
      <div class="diary-mode-line">
        <button class="btn btn-quiet diary-touch" type="button" :aria-pressed="preview" @click="preview = !preview">
          <PencilLine v-if="preview" :size="15" aria-hidden="true" /><Eye v-else :size="15" aria-hidden="true" />{{ preview ? '继续写作' : '预览 Markdown' }}
        </button>
      </div>
      <textarea v-if="!preview" v-model="draft.content" class="diary-writing-text" maxlength="60000" aria-label="日记正文"
        placeholder="今天发生了什么？" rows="14"></textarea>
      <div v-else class="diary-writing-text diary-markdown" aria-label="正文预览">
        <p v-if="!blocks.length" class="muted">还没有正文。</p>
        <template v-for="(block, index) in blocks" :key="index">
          <p v-if="block.type === 'p'"><template v-for="(part, i) in block.content" :key="i"><strong v-if="part.bold">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></p>
          <component :is="block.type" v-else>
            <li v-for="(line, i) in block.content" :key="i">
              <template v-for="(part, j) in line" :key="j"><strong v-if="part.bold">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template>
            </li>
          </component>
        </template>
      </div>

      <DiaryMoodWeather v-model:mood="draft.mood" v-model:weather="draft.weather" />
      <PhotoUploader ref="uploader" kind="diary" :record-id="id" :limit="9" :images="initialImages" :staged-paths="stagedPaths" preserve-draft
        :disabled="busy || closing" @busy="photosBusy = $event" @change="draft.images = $event" />
      <div class="diary-tag-editor">
        <label class="field">标签<input v-model="tagInput" maxlength="30" placeholder="输入后按回车" @keydown.enter.prevent="addTag" /></label>
        <button type="button" class="btn btn-quiet diary-touch" :disabled="!tagInput.trim()" @click="addTag">添加</button>
      </div>
      <p v-if="tagError" class="status-error" role="alert">{{ tagError }}</p>
      <ul v-if="draft.tags.length" class="diary-tags" aria-label="已添加标签">
        <li v-for="tag in draft.tags" :key="tag">
          <button type="button" class="btn btn-quiet diary-touch" :aria-label="`移除标签 ${tag}`"
            @click="draft.tags = draft.tags.filter(item => item !== tag)">{{ tag }} <X :size="14" aria-hidden="true" /></button>
        </li>
      </ul>
      <label class="diary-privacy diary-touch">
        <input v-model="draft.is_private" type="checkbox" role="switch" :true-value="false" :false-value="true" />
        <span>允许出现在今日动态<small class="muted">开启后只显示「写了一篇日记」。</small></span>
      </label>
    </div>
  </dialog>
</template>
