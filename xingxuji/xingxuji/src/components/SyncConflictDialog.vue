<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { conflictMergeFields, resolveSyncDecision, deferSyncDecision } from '../repository/local/sync.ts'

const props = defineProps({ decision: { type:Object, required:true } })
const dialog = ref()
const editing = ref(false)
const busy = ref(false)
const error = ref('')
const reviewed = ref(false)
const fields = reactive({})
const fieldTitles = { title:'标题', notes:'备注', note:'备注', content:'正文', description:'说明', nickname:'昵称',
  bio:'个人简介', motto:'签名', location:'地点', theme:'主题', duration_mode:'时长格式', feeling:'感受', fulfilled_note:'实现记录' }
const keys = computed(() => conflictMergeFields(props.decision))
const themeConflict = computed(() => props.decision.entity === 'profiles' && keys.value.some(key => ['theme','duration_mode'].includes(key)))
const getValue = (side,key) => String(props.decision[side][key] ?? '')
const choices = {
  theme:[['light','浅色'],['dark','深色']],
  duration_mode:[['smart','智能'],['hm','始终时分']],
}
function beginMerge() {
  for (const key of keys.value) {
    const local = getValue('local',key), remote = getValue('remote',key)
    fields[key] = local.includes(remote) ? local : remote.includes(local) ? remote : local
  }
  editing.value = true
  reviewed.value = false
}
async function resolve(selection) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await resolveSyncDecision(selection,fields) }
  catch (cause) { error.value = cause.message || '处理冲突失败，请重试。' }
  finally { busy.value = false }
}
onMounted(() => dialog.value.showModal())
</script>

<template>
  <dialog ref="dialog" class="dialog-card panel sync-decision" aria-labelledby="sync-decision-heading"
    @cancel.prevent="!busy && deferSyncDecision()">
    <div class="dialog-heading"><h2 id="sync-decision-heading">{{ themeConflict ? '主题配置冲突' : '普通记录冲突' }}</h2></div>
    <p>{{ decision.remoteDeleted ? '云端已删除此记录。本机版本仍保留。' : '本机和云端都修改了此记录。请选择要保留的版本。' }}</p>
    <div v-if="editing" class="merge-review">
      <fieldset v-for="key in keys" :key="key" class="conflict-field">
        <legend>{{ fieldTitles[key] }} · 待核对</legend>
        <div class="merge-sides">
          <div><strong>本机</strong><p>{{ getValue('local',key) || '空' }}</p></div>
          <div><strong>云端</strong><p>{{ getValue('remote',key) || '空' }}</p></div>
        </div>
        <label class="field">保留内容
          <select v-if="choices[key]" v-model="fields[key]">
            <option v-for="[value,label] in choices[key]" :key="value" :value="value">{{ label }}</option>
          </select>
          <textarea v-else v-model="fields[key]" rows="3"></textarea>
        </label>
      </fieldset>
      <label class="review-confirm"><input v-model="reviewed" type="checkbox" /> 我已核对高亮字段</label>
    </div>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <div class="conflict-actions">
      <button v-if="editing" type="button" class="btn btn-primary" :disabled="busy || !reviewed" @click="resolve('merge')">确认合并</button>
      <template v-else>
        <button type="button" class="btn btn-quiet" :disabled="busy" @click="resolve('latest')">拉取远端最新</button>
        <button type="button" class="btn btn-primary" :disabled="busy" @click="resolve('duplicate')">将本机修改另存为新记录</button>
        <button v-if="keys.length && !decision.remoteDeleted" type="button" class="btn btn-quiet" :disabled="busy" @click="beginMerge">合并并核对</button>
      </template>
      <button type="button" class="btn btn-quiet" :disabled="busy" @click="editing ? editing = false : deferSyncDecision()">稍后处理</button>
    </div>
  </dialog>
</template>

<style scoped>
.sync-decision { width:min(100% - 2rem,36rem); max-height:min(75dvh,42rem); overflow:auto; margin:auto; padding:clamp(1rem,4vw,1.5rem); }
.sync-decision :is(.merge-review,.conflict-actions) { margin-block-start:.85rem; }
.merge-review { display:grid; gap:.7rem; }
.conflict-field { border:1px solid #b96569; border-radius:.6rem; padding:.55rem; min-width:0; }
.conflict-field legend { padding-inline:.3rem; font-weight:650; }
.merge-sides { display:grid; grid-template-columns:1fr 1fr; gap:.65rem; margin-bottom:.45rem; }
.merge-sides p { white-space:pre-wrap; overflow-wrap:anywhere; }
.conflict-actions { display:flex; gap:.45rem; flex-wrap:wrap; align-items:center; }
.conflict-actions button { min-height:44px; }
.review-confirm { display:flex; gap:.45rem; align-items:center; min-height:44px; }
</style>
