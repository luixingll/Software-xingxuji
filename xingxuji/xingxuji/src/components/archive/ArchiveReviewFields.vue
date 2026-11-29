<script setup>
import { computed } from 'vue'
import { archiveSchemas } from '../../lib/ai/archiveValidation.js'

const props = defineProps({ draft:Object, warnings:Array, editing:Boolean })
const fieldLabels = {
  title:'任务名称',plan_date:'计划日期',subject:'科目',priority:'优先级',note:'备注',remind_time:'提醒时间',
  habit_name:'习惯名称',check_date:'打卡日期',check_time:'打卡时间',record_date:'记录日期',record_time:'记录时间',
  book_title:'书名',author:'作者',excerpt:'原文摘录',rating:'评分（1–5）',
  project:'运动项目',sport_type:'运动类型',duration_min:'时长（分钟）',distance_km:'距离（公里）',body_feeling:'身体感受',repetitions:'次数',intensity:'强度',
  movie_title:'影片',mood:'观影感受',destination:'目的地',category:'行程分类',date_range:'行程日期',
  budget:'预算',hotel:'住宿',expenses:'花费明细',prep_items:'准备事项',people:'参与人',
  return_date:'返程日期',relation:'关系',location:'地点',meal_type:'餐饮',expense:'花费',occasion:'场合',content:'随笔正文',tags:'标签',
}
const options = {
  priority:{high:'高',normal:'普通',low:'低'},
  sport_type:{run:'跑步',ride:'骑行',swim:'游泳',gym:'健身',other:'其他运动'},
  category:{plan:'行程规划',expense:'花费',prep_item:'行前准备',hotel:'住宿',food:'餐饮',ticket:'门票',shopping:'购物'},
}
const types = { plan_date:'date',record_date:'date',check_date:'date',return_date:'date',check_time:'time',record_time:'time',
  remind_time:'time',rating:'number',duration_min:'number',distance_km:'number',repetitions:'number',budget:'number',expense:'number' }
const listFields = ['people','prep_items','tags']
const longFields = ['note','content','excerpt','body_feeling']
const keys = computed(()=>archiveSchemas[props.draft.module].fields)
const issuesFor = key => props.warnings.filter(issue=>issue.field===key)
function display(key,value) {
  if (Array.isArray(value)) return key==='expenses'
    ? value.map(row=>`${row.item} ${row.amount} ${row.currency}`).join(' / ')
    : value.join('、')
  return options[key]?.[value] ?? value
}
function inputValue(key,event) {
  const input=event.target
  if (listFields.includes(key)) return input.value.split(/[、,，\n]+/).map(word=>word.trim()).filter(Boolean)
  if (types[key]==='number') return input.value===''?null:input.valueAsNumber
  return input.value || null
}
</script>

<template>
  <dl class="grid gap-2 sm:grid-cols-2">
    <div v-for="key in keys" :key="key" class="rounded-lg border border-[var(--border)] px-3 py-2"
      :class="{ 'archive-warning':issuesFor(key).length, 'sm:col-span-2':key==='expenses'||key==='content' }">
      <dt class="muted text-sm">{{ fieldLabels[key] }}</dt>
      <dd v-if="!editing" class="whitespace-pre-wrap break-words">{{ display(key,draft.fields[key]) || (draft.fields[key]===0?'0':'—') }}</dd>
      <dd v-else-if="key==='expenses'" class="grid gap-2">
        <div v-for="(row,index) in draft.fields.expenses" :key="index" class="flex flex-wrap gap-2">
          <input v-model="row.item" class="field min-w-0 flex-1" aria-label="项目" placeholder="项目" maxlength="120" />
          <input v-model.number="row.amount" class="field w-28" aria-label="金额" placeholder="金额" type="number" min="0" step="0.01" />
          <select v-model="row.currency" class="field" aria-label="币种"><option>CNY</option><option>USD</option><option>EUR</option><option>JPY</option></select>
          <button type="button" class="btn btn-quiet" @click="draft.fields.expenses.splice(index,1)">移除</button>
        </div>
        <button type="button" class="btn btn-quiet justify-self-start"
          @click="(draft.fields.expenses ??= []).push({item:'',amount:null,currency:'CNY'})">添加花费</button>
      </dd>
      <dd v-else>
        <select v-if="options[key]" v-model="draft.fields[key]" class="field w-full" :aria-label="fieldLabels[key]">
          <option :value="null">请选择</option>
          <option v-for="(label,value) in options[key]" :key="value" :value="value">{{ label }}</option>
        </select>
        <textarea v-else-if="longFields.includes(key)" v-model="draft.fields[key]" class="field w-full" :aria-label="fieldLabels[key]" rows="2" maxlength="2000" />
        <input v-else class="field w-full" :type="types[key] || 'text'" :aria-label="fieldLabels[key]"
          :value="listFields.includes(key)?draft.fields[key]?.join('、'):draft.fields[key]" :step="types[key]==='number'?'any':undefined"
          :min="types[key]==='number'?(key==='rating'?1:0):undefined" :max="key==='rating'?5:undefined"
          @change="draft.fields[key]=inputValue(key,$event)" />
      </dd>
      <dd v-for="issue in issuesFor(key)" :key="issue.message" class="archive-warning-text text-sm">{{ issue.message }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.archive-warning { border-color: #b36f26; }
.archive-warning-text { color: var(--text); }
</style>
