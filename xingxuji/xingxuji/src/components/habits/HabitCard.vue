<script setup>
import { computed, ref } from 'vue'
import { Archive, Bell, Check, Ellipsis, Flame, Pencil, RotateCcw, Trash2, TriangleAlert } from 'lucide-vue-next'
import { localDate, parseDate, shiftDays } from '../../lib/dates.js'
import { habitWindowState } from '../../lib/habits.js'
import { habitFrequency } from './progress.js'
import { checkinLabel, habitIcons, windowLabel } from './presentation.js'

const props = defineProps({
  habit: { type: Object, required: true },
  stats: { type: Object, default: null },
  selected: { type: String, required: true },
  today: { type: String, required: true },
  clock: { type: String, required: true },
  changing: Boolean,
  loading: Boolean,
})

const emit = defineEmits(['edit', 'archive', 'delete', 'check', 'note'])
const menu = ref(null)
const menuButton = ref(null)
const icon = computed(() => (habitIcons.find(item => item.value === props.habit.payload?.icon) ?? habitIcons[0]).component)
const frequency = computed(() => props.stats?.frequency ?? habitFrequency(props.habit))
const checkin = computed(() => {
  const entry = props.stats?.checkin
  return entry ? { ...entry, title: props.habit.title, record_date: props.selected } : null
})
const scheduledWindow = computed(() => windowLabel(props.habit))
const checkinDescription = computed(() => checkin.value ? checkinLabel(checkin.value) : '')
const canCheck = computed(() => (
  props.stats && !props.habit.is_archived && props.selected <= props.today && props.selected >= props.habit.record_date
))
const isMissed = computed(() => (
  !checkin.value && canCheck.value && habitWindowState(props.habit, props.selected, props.today, props.clock) === 'missed'
))
const checkButton = computed(() => checkin.value
  ? (checkin.value.status === 'late' ? '已补卡' : '已打卡')
  : (isMissed.value || (scheduledWindow.value && props.selected < props.today) ? '补卡' : '打卡'))
const archivedOn = computed(() => props.habit.archived_at ? localDate(new Date(props.habit.archived_at)) : '')
const progress = computed(() => props.stats?.progress)
const monthDots = computed(() => {
  const { month, monthDates } = props.stats ?? {}
  if (!month || !monthDates || !progress.value?.goal) return []
  const checked = new Set(monthDates)
  const groups = []
  let week = []
  for (let date = parseDate(month); localDate(date).slice(0,7) === month.slice(0,7); date = shiftDays(date,1)) {
    const label = localDate(date)
    if (date.getUTCDay() === 1 && week.length) { groups.push(week); week = [] }
    if (label >= props.habit.record_date) week.push(label)
  }
  if (week.length) groups.push(week)
  const regular = [], extras = []
  for (const days of groups) {
    if (frequency.value === 7) {
      regular.push(...days.map(date => ({ date, checked:checked.has(date), today:date===props.today })))
      continue
    }
    const goal = Math.ceil(days.length * frequency.value / 7)
    const completed = days.filter(date => checked.has(date))
    for (const date of completed.slice(0,goal)) regular.push({ date, checked:true, today:date===props.today })
    for (let i=completed.length;i<goal;i++) regular.push({ date:'本周待打卡', today:i===completed.length && days.includes(props.today) })
    for (const date of completed.slice(goal)) extras.push({ date, checked:true, extra:true, today:date===props.today })
  }
  return [...regular,...extras]
})
const showPunctuality = computed(() => Boolean(
  props.stats && (scheduledWindow.value || props.stats.punctuality?.onTime > 0 || props.stats.punctuality?.late > 0
    || progress.value?.ontimeDays > 0 || progress.value?.lateDays > 0)
))
const bar = computed(() => {
  if (!progress.value?.days || !progress.value.expected) return null
  const { days, ontimeDays, lateDays, percent } = progress.value
  const visibleWidth = Math.min(100, percent)
  return {
    ontime: visibleWidth * ontimeDays / days,
    late: visibleWidth * lateDays / days,
    ordinary: visibleWidth * Math.max(0, days - ontimeDays - lateDays) / days,
  }
})
const actions = computed(() => [
  { event: 'edit', label: '编辑习惯', icon: Pencil },
  { event: 'archive', label: props.habit.is_archived ? '取消归档' : '归档习惯', icon: props.habit.is_archived ? RotateCcw : Archive },
  { event: 'delete', label: '删除习惯', icon: Trash2 },
])

function closeMenu(restoreFocus = false) {
  if (!menu.value?.open) return
  menu.value.open = false
  if (restoreFocus) menuButton.value?.focus()
}

function runAction(action) {
  closeMenu(true)
  emit(action, props.habit)
}
</script>

<template>
  <li class="habit-item">
    <div class="habit-top">
      <span class="habit-icon"><component :is="icon" :size="17" aria-hidden="true" /></span>
      <div class="habit-name">
        <strong>{{ habit.title }}</strong>
        <span class="muted">{{ frequency === 7 ? '每日' : `每周 ${frequency} 天` }}</span>
      </div>
      <span v-if="habit.payload?.reminder_enabled" class="habit-reminder-mark muted" title="已开启提醒偏好">
        <Bell :size="14" role="img" aria-label="已开启提醒偏好" />
      </span>
      <div class="desktop-habit-actions">
        <button v-for="action in actions" :key="action.event" class="icon-btn"
          :class="{ 'danger-action': action.event === 'delete' }" type="button" :disabled="changing"
          :aria-label="`${action.label} · ${habit.title}`" :title="action.label" @click="runAction(action.event)">
          <component :is="action.icon" :size="16" />
        </button>
      </div>
      <details ref="menu" class="mobile-habit-actions" data-back-menu @keydown.esc.stop="closeMenu(true)"
        @focusout="!$event.currentTarget.contains($event.relatedTarget) && closeMenu()">
        <summary ref="menuButton" class="icon-btn" :aria-label="`习惯操作 · ${habit.title}`" title="更多操作"><Ellipsis :size="19" /></summary>
        <div class="habit-action-popover">
          <button v-for="action in actions" :key="action.event" class="btn btn-quiet"
            :class="{ 'danger-action': action.event === 'delete' }" type="button" :disabled="changing" @click="runAction(action.event)">
            <component :is="action.icon" :size="16" /> {{ action.label }}
          </button>
        </div>
      </details>
    </div>
    <p v-if="habit.notes" class="habit-notes muted">{{ habit.notes }}</p>
    <p v-if="habit.is_archived" class="habit-secondary muted">
      <template v-if="archivedOn">{{ archivedOn }} 归档 · </template>历史打卡已保留
    </p>
    <template v-else>
      <div class="habit-check-area">
        <button v-if="checkin" class="btn check-habit" :class="`check-${checkin.status ?? 'ordinary'}`"
          type="button" :disabled="changing || loading" :aria-label="`${checkButton} · 查看打卡备注 · ${habit.title}`"
          @click="emit('note', checkin)">
          <Check :size="15" /> {{ checkButton }}
        </button>
        <button v-else class="btn check-habit check-pending" type="button" :disabled="changing || loading || !canCheck"
          :aria-label="`${checkButton} · ${habit.title}`" @click="emit('check', habit)">{{ checkButton }}</button>
        <p v-if="checkinDescription" class="habit-secondary" :class="{ 'late-text': checkin?.status === 'late' }">{{ checkinDescription }}</p>
        <template v-else-if="!checkin && scheduledWindow">
          <p v-if="isMissed" class="habit-secondary missed-text"><TriangleAlert :size="15" /> 今日未打卡</p>
          <p class="habit-secondary muted">{{ scheduledWindow }}</p>
        </template>
      </div>
      <p v-if="checkin?.notes" class="habit-notes muted">打卡备注：{{ checkin.notes }}</p>
      <div v-if="progress" class="habit-metrics">
        <div class="habit-progress-label muted">
          <span><Flame :size="14" /> 连续 {{ stats.streak }} 天</span>
          <span>最长 {{ stats.longestStreak }} 天</span>
          <span v-if="showPunctuality">准时率 {{ stats.onTimeRate }}%</span>
        </div>
        <div class="habit-progress-label muted">
          <span>月度达成 {{ progress.percent }}%</span>
          <span>{{ progress.days }} / {{ progress.expected }} 天</span>
        </div>
        <div v-if="monthDots.length" class="habit-dots" role="img" :aria-label="`本月打卡 ${progress.days} 天，目标 ${progress.expected} 天`">
          <span v-for="(dot,index) in monthDots" :key="index" :title="dot.date" :class="{ filled:dot.checked, today:dot.today, extra:dot.extra }"></span>
        </div>
        <div v-else class="habit-progress-track" role="img" :aria-label="`${habit.title}：月度达成 ${progress.percent}%，按时 ${progress.ontimeDays} 天，超时 ${progress.lateDays} 天`">
          <template v-if="bar">
            <span v-if="bar.ontime" class="bar-ontime" :style="{ width: `${bar.ontime}%` }"></span>
            <span v-if="bar.late" class="bar-late" :style="{ width: `${bar.late}%` }"></span>
            <span v-if="bar.ordinary" class="bar-ordinary" :style="{ width: `${bar.ordinary}%` }"></span>
          </template>
        </div>
        <div v-if="showPunctuality" class="habit-progress-legend muted">
          <span><i class="bar-ontime"></i> 按时 {{ progress.ontimeDays }} 天</span>
          <span><i class="bar-late"></i> 超时 {{ progress.lateDays }} 天</span>
        </div>
      </div>
    </template>
  </li>
</template>

<style scoped>
.habit-item { display: grid; gap: 8px; padding: 12px 0; }
.habit-dots { display:grid; width:min(100%,282px); grid-template-columns:repeat(auto-fill,12px); gap:8px 6px; padding:4px 1px; }
.habit-dots span { width:12px; height:12px; border-radius:50%; border:1px solid color-mix(in srgb,var(--accent) 48%,var(--line)); }
.habit-dots .filled { background:var(--accent); }
.habit-dots .today { outline:1px solid var(--accent); outline-offset:2px; }
.habit-dots .extra { background:color-mix(in srgb,var(--accent) 60%,var(--surface)); }
.habit-item + .habit-item { border-top: 1px solid var(--line); }
.habit-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.habit-icon { width: 34px; height: 34px; display: grid; place-items: center; flex: 0 0 auto; color: var(--accent); background: var(--accent-soft); border-radius: 8px; }
.habit-name { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: .9rem; }
.habit-name span, .habit-secondary { font-size: .75rem; }
.habit-reminder-mark { display: inline-flex; }
.habit-notes { overflow-wrap: anywhere; white-space: pre-wrap; font-size: .8rem; }
.desktop-habit-actions { display: flex; }
.desktop-habit-actions .icon-btn { width: 31px; min-height: 33px; }
.danger-action:hover:not(:disabled) { color: var(--danger); }
.mobile-habit-actions { display: none; position: relative; }
.mobile-habit-actions summary { list-style: none; cursor: pointer; }
.mobile-habit-actions summary::-webkit-details-marker { display: none; }
.habit-action-popover {
  position: absolute; right: 0; z-index: 3; min-width: max-content; padding: 5px; display: grid; gap: 4px;
  border: 1px solid var(--line); border-radius: 10px; background: var(--surface); box-shadow: 0 6px 18px #120c2024;
}
.habit-action-popover .btn { justify-content: start; }
.habit-check-area { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; }
.check-habit { min-height: 34px; padding: 5px 9px; font-size: .78rem; }
.check-pending { border-color: var(--line); background: var(--surface-alt); color: var(--muted); }
.check-pending:hover:not(:disabled), .check-ordinary { border-color: var(--line); background: var(--accent-soft); color: var(--accent); }
.check-on_time { background: var(--accent); color: #fff; }
:global([data-theme="dark"]) .check-on_time { color: #211a2b; }
.check-late { border-color: var(--oat-ink); color: var(--oat-ink); background: var(--oat); }
.late-text { color: var(--oat-ink); }
.missed-text { display: inline-flex; align-items: center; gap: 4px; color: var(--danger); font-weight: 700; }
.habit-metrics { display: grid; gap: 5px; margin-top: 2px; }
.habit-progress-label { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; font-size: .75rem; }
.habit-progress-label span:first-child { display: inline-flex; align-items: center; gap: 3px; }
.habit-progress-track { display: flex; height: 6px; border-radius: 999px; background: var(--surface-alt); box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; }
.bar-ontime { background: var(--chart); }
.bar-late { background: color-mix(in srgb, var(--chart) 40%, var(--surface)); }
.bar-ordinary { background: color-mix(in srgb, var(--muted) 42%, var(--surface)); }
.habit-progress-legend { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: .69rem; }
.habit-progress-legend i { display: inline-block; height: 7px; width: 7px; border-radius: 99px; }
@media (max-width: 720px) {
  .desktop-habit-actions { display: none; }
  .mobile-habit-actions { display: block; }
  .mobile-habit-actions summary { width: 44px; min-height: 44px; }
}
</style>
