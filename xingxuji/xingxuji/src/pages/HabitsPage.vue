<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  Archive, ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2,
} from 'lucide-vue-next'
import { useRoute } from 'vue-router'
import CheckinDeleteDialog from '../components/habits/CheckinDeleteDialog.vue'
import CheckinNoteDialog from '../components/habits/CheckinNoteDialog.vue'
import HabitCard from '../components/habits/HabitCard.vue'
import HabitDeleteDialog from '../components/habits/HabitDeleteDialog.vue'
import HabitEditor from '../components/habits/HabitEditor.vue'
import { PAGE_SIZE } from '../lib/paging.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import CalendarDayTasks from '../components/tasks/CalendarDayTasks.vue'
import MonthJump from '../components/MonthJump.vue'
import PageHeader from '../components/PageHeader.vue'
import DatePickerWithCalendar from '../components/DatePickerWithCalendar.vue'
import ImportantDaysPanel from '../components/important-days/ImportantDaysPanel.vue'
import { checkinLabel } from '../components/habits/presentation.js'
import {
  calendarDayRecords, calendarStatistics, habitStatistics,
  importantDaysInRange, listEntries, saveEntry, saveTask, setArchived, subscribeEntries, taskCalendarMarks,
} from '../repository/index.ts'
import { RECORD_TIME_ZONE, localDate, monthStart, parseDate, recentRecordRange, shiftDays, weekStart } from '../lib/dates.js'
import { shanghaiClock } from '../lib/habits.js'
import { demoMode } from '../repository/index.ts'
import { TASK_DRAG_TYPE } from '../lib/taskRecords.js'
import { rememberedMonth, rememberMonth, toLunar } from '../utils/chinadate.js'

const route = useRoute()
const archivedHabits = computed(() => route.name === 'habits-archived')
const today = ref(localDate())
const clock = ref(shanghaiClock(new Date()))
const monthKey = 'xingxuji:calendar:habits'
const month = ref(parseDate(rememberedMonth(monthKey, today.value)))
const selected = ref(localDate(month.value).slice(0,7) === today.value.slice(0,7) ? today.value : '')
const habits = ref([])
const calendarCounts = ref([])
const taskCounts = ref([])
const importantDates = ref([])
const dragDate = ref(null)
const taskByDate = computed(() => new Map(taskCounts.value.map(mark => [mark.date, mark])))
const taskMoveError = ref('')
const dayLists = ref({})
const habitTotal = ref(0)
const habitDates = ref(null)
const habitDateForm = reactive({ dateFrom: '', dateTo: '' })
const editor = ref(null)
const deleteTarget = ref(null)
const checkinToDelete = ref(null)
const note = ref(null)
const loadingCalendar = ref(false)
const loadingDay = ref(false)
const loadingHabits = ref(false)
const calendarError = ref('')
const dateError = ref('')
const habitError = ref('')
const changes = reactive(new Set())
const calendarPart = new Intl.DateTimeFormat('zh-CN', {
  month: 'long', day: 'numeric', weekday: 'long', timeZone: RECORD_TIME_ZONE,
})
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const moduleLabels = {
  habit: '习惯', checkin: '习惯', focus: '自习', book: '阅读', exercise: '运动', movie: '观影', trip: '旅行',
  task: '任务', countdown: '重要日', social: '情谊', essay:'随笔',
}
const calendarEventLabels = {
  taskDue: '任务截止', bookFinished: '读完', tripEnded: '返程', countdown: '日期',
}
const calendarLegend = [
  { kind: 'onTime', label: '按时打卡' },
  { kind: 'late', label: '超时打卡' },
  { kind: 'ordinary', label: '普通打卡' },
  { kind: 'missed', label: '今日未打卡' },
  { kind: 'other', label: '其他记录' },
]
const dateTitle = computed(() => {
  if (!selected.value) return ''
  const fields = Object.fromEntries(calendarPart.formatToParts(parseDate(selected.value)).map(part => [part.type, part.value]))
  return `${fields.month}月${fields.day}日 · ${fields.weekday.replace('星期','周')}`
})
const firstOfMonth = computed(() => localDate(month.value))
const importantOnDay = computed(() => importantDates.value.filter(item => item.date === selected.value))
const importantDayRows = computed(() => importantOnDay.value.map(item => item.entry))
const firstImportantRows = computed(() => importantDayRows.value.slice(0,PAGE_SIZE))
const importantMarks = computed(() => new Set(importantDates.value.map(item => item.date)))
const dayGroups = [
  { name: '习惯打卡', kinds: ['checkin'] },
  { name: '重要日', kinds: ['countdown'] },
  { name: '其他记录', kinds: ['book','exercise','movie','trip','social','essay'] },
]
function recordsFor(group) {
  if (group.name === '重要日') return firstImportantRows.value
  return dayLists.value[group.name]?.rows ?? []
}
const calendarDays = computed(() => new Map(calendarCounts.value.map(({ date, count, checkins }) => {
  const { onTime = 0, late = 0, ordinary = 0, missed = 0 } = checkins ?? {}
  const counts = { onTime, late, ordinary, missed, other: count - onTime - late - ordinary }
  const markers = calendarLegend.filter(({ kind }) => counts[kind] > 0)
  const summary = [`${count} 条记录`, ...markers
    .filter(({ kind }) => kind !== 'other')
    .map(({ kind, label }) => `${label} ${counts[kind]} 项`)].join('，')
  return [date, { markers, summary, missed }]
})))
const cells = computed(() => {
  const gridStart = weekStart(month.value)
  return Array.from({ length: 42 }, (_, index) => {
    const date = shiftDays(gridStart, index)
    const dateKey = localDate(date)
    return {
      date: dateKey, day: date.getUTCDate(), outside: date.getUTCMonth() !== month.value.getUTCMonth(),
      marks: calendarDays.value.get(dateKey),
      tasks: taskByDate.value.get(dateKey),
    }
  })
})
const missedOnSelectedDay = computed(() => selected.value === today.value ? calendarDays.value.get(selected.value)?.missed ?? 0 : 0)
let calendarRequest = 0
let taskRequest = 0
let dayRequest = 0
let habitRequest = 0
let unsubscribe
let clockInterval

function recordLabel(entry) {
  return `${moduleLabels[entry.kind] ?? '记录'} · ${entry.title}`
}

function moveMonth(offset) {
  const next = new Date(Date.UTC(month.value.getUTCFullYear(), month.value.getUTCMonth() + offset, 1, 12))
  showMonth(localDate(next))
}

function showMonth(value) {
  updateClock()
  month.value = parseDate(value)
  selected.value = ''
  dayLists.value = {}
  rememberMonth(monthKey, value)
}

function chooseDate(value) {
  selected.value = value
  const next = monthStart(parseDate(value))
  if (localDate(next) !== firstOfMonth.value) {
    month.value = next
    rememberMonth(monthKey, localDate(next))
  }
}

function goToday() {
  today.value = localDate()
  chooseDate(today.value)
  rememberMonth(monthKey, null)
}

function dateClick(date) {
  updateClock()
  chooseDate(date)
}

function taskDragOver(event, date) {
  if (!event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  dragDate.value = date
}

async function dropTask(event, date) {
  const id = event.dataTransfer.getData(TASK_DRAG_TYPE)
  dragDate.value = null
  if (!id) return
  event.preventDefault()
  taskMoveError.value = ''
  try {
    await saveTask({ id, plan_date: date })
    dateClick(date)
  } catch (cause) { taskMoveError.value = cause.message }
}

async function loadCalendar() {
  const request = ++calendarRequest
  const marksRequest = ++taskRequest
  loadingCalendar.value = true
  const dateFrom = cells.value[0].date
  const dateTo = cells.value.at(-1).date
  try {
    const [counts, marks, days] = await Promise.all([
      calendarStatistics(dateFrom, dateTo), taskCalendarMarks(dateFrom, dateTo), importantDaysInRange(dateFrom, dateTo),
    ])
    if (request === calendarRequest) {
      calendarCounts.value = counts
      if (taskRequest === marksRequest) taskCounts.value = marks
      importantDates.value = days
      calendarError.value = ''
    }
  } catch (error) {
    if (request === calendarRequest) calendarError.value = error.message
  } finally {
    if (request === calendarRequest) loadingCalendar.value = false
  }
}

const loadDayPage = (group,page) => group.name === '重要日'
  ? Promise.resolve({ rows: importantDayRows.value.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE), total: importantDayRows.value.length })
  : calendarDayRecords(selected.value,page,group.kinds)

async function loadDay() {
  const request = ++dayRequest
  if (!selected.value) { loadingDay.value = false; return }
  loadingDay.value = true
  try {
    const groups = dayGroups.filter(group => group.name !== '重要日')
    const entries = await Promise.all(groups.map(async group => [group.name, await loadDayPage(group,1)]))
    if (request !== dayRequest) return
    dayLists.value = Object.fromEntries(entries)
    dateError.value = ''
  } catch (error) {
    if (request === dayRequest) dateError.value = error.message
  } finally {
    if (request === dayRequest) loadingDay.value = false
  }
}

async function loadHabitPage(page) {
  const day = selected.value
  const archived = archivedHabits.value
  const result = await listEntries({ kind: 'habit', archive: archived ? 'archived' : 'active', page,
    dateFrom: null, dateTo: null, ...habitDates.value })
  const metrics = result.rows.length && !archived && day
    ? await habitStatistics(firstOfMonth.value,day,result.rows.map(row => row.id)) : {}
  return { ...result, rows: result.rows.map(row => ({ ...row, metrics: metrics[row.id] })) }
}

async function loadHabits() {
  const request = ++habitRequest
  loadingHabits.value = true
  try {
    const { rows,total } = await loadHabitPage(1)
    if (request !== habitRequest) return
    habits.value = rows
    habitTotal.value = total
    habitError.value = ''
  } catch (error) {
    if (request === habitRequest) habitError.value = error.message
  } finally {
    if (request === habitRequest) loadingHabits.value = false
  }
}

function setHabitDates() {
  if (habitDateForm.dateFrom && habitDateForm.dateTo && habitDateForm.dateFrom > habitDateForm.dateTo) {
    habitError.value = '开始日期须早于或等于结束日期。'
    return
  }
  habitDates.value = { dateFrom: habitDateForm.dateFrom || null, dateTo: habitDateForm.dateTo || null }
}

function clearHabitDates() {
  Object.assign(habitDateForm, { dateFrom: '', dateTo: '' })
  habitDates.value = null
  habitError.value = ''
}

function useRecentHabitDates() {
  Object.assign(habitDateForm, recentRecordRange())
  setHabitDates()
}

function editHabit(habit = null) {
  editor.value = { habit }
}

function onHabitSaved(entry) {
  habits.value = habits.value.map(habit => habit.id === entry.id ? entry : habit)
  editor.value = null
}

async function recordCheckin(habit) {
  if (habit.is_archived || !habit.metrics || selected.value > today.value
    || selected.value < habit.record_date || changes.has(habit.id)) return
  changes.add(habit.id)
  habitError.value = ''
  try {
    await saveEntry({ kind: 'checkin', title: habit.title, parent_id: habit.id, record_date: selected.value })
  } catch (error) {
    habitError.value = error.message
  } finally {
    changes.delete(habit.id)
  }
}

async function archiveHabit(habit) {
  if (changes.has(habit.id)) return
  changes.add(habit.id)
  habitError.value = ''
  try {
    await setArchived(habit.id, !habit.is_archived)
  } catch (error) {
    habitError.value = error.message
  } finally {
    changes.delete(habit.id)
  }
}

function onHabitDeleted() {
  habits.value = habits.value.filter(habit => habit.id !== deleteTarget.value.id)
  deleteTarget.value = null
}

function updateClock() {
  if (document.hidden) return
  const now = new Date()
  const date = localDate(now)
  clock.value = shanghaiClock(now)
  if (date !== today.value) {
    const wasShowingToday = selected.value === today.value
    today.value = date
    if (wasShowingToday) chooseDate(date)
    else if (!archivedHabits.value) loadHabits()
  }
}

function tickClock() {
  if (document.hidden) return
  const previousDate = today.value
  const previousMinute = clock.value.slice(0, 5)
  updateClock()
  // Online polling covers window changes. Advance the local calendar once a minute in the offline build.
  if (demoMode && (previousDate !== today.value || previousMinute !== clock.value.slice(0, 5))
    && cells.value.some(cell => cell.date === today.value || cell.date === previousDate)) loadCalendar()
}

function refresh(event) {
  if (event?.type === 'visibilitychange' && document.hidden) return
  updateClock()
  const kind = event?.detail?.kind ?? event?.kind
  if (!archivedHabits.value && kind === 'task') {
    const day = firstOfMonth.value, request = ++taskRequest
    taskCalendarMarks(cells.value[0].date,cells.value.at(-1).date).then(marks => {
      if (request === taskRequest && day === firstOfMonth.value) taskCounts.value = marks
    }).catch(cause => { taskMoveError.value = cause.message })
  } else if (!archivedHabits.value) {
    loadCalendar()
    loadDay()
  }
  if (!kind || kind === 'habit' || kind === 'checkin') loadHabits()
}

watch(month, () => { if (!archivedHabits.value) loadCalendar() })
watch(selected, () => { dayLists.value = {}; if (!archivedHabits.value) loadDay() })
watch([selected, firstOfMonth, archivedHabits, habitDates], loadHabits)
onMounted(() => {
  refresh()
  unsubscribe = subscribeEntries(refresh)
  if (!archivedHabits.value) clockInterval = setInterval(tickClock, 1000)
})
onUnmounted(() => {
  unsubscribe?.()
  clearInterval(clockInterval)
})
</script>

<template>
  <div class="habits-page">
    <PageHeader class="habits-page-header" :eyebrow-icon="CalendarDays" eyebrow-text="习惯与日历"
      :title="archivedHabits ? '已归档习惯' : '岁月循记'"
      :subtitle="archivedHabits ? '归档会保留全部历史打卡，可随时恢复习惯。' : '查看每天的记录，积累想坚持的习惯。'">
      <template v-if="archivedHabits" #actions>
        <RouterLink class="btn btn-quiet back-to-habits" :to="{ name: 'habits' }">
          <ArrowLeft :size="16" aria-hidden="true" /> 返回岁月循记
        </RouterLink>
      </template>
    </PageHeader>

    <div class="habits-layout" :class="{ 'archive-layout': archivedHabits }">
      <section v-if="!archivedHabits" class="panel calendar-panel" aria-labelledby="calendar-title">
        <header class="card-heading">
          <div><h2 id="calendar-title">日历</h2><p class="muted">选择日期查看当日记录</p></div>
          <button class="btn btn-quiet" type="button" @click="goToday">回到今天</button>
        </header>
        <div class="month-navigation">
          <button class="icon-action" type="button" aria-label="上个月" @click="moveMonth(-1)"><ChevronLeft :size="19" /></button>
          <MonthJump :month="firstOfMonth" :today="today" @month="showMonth" @today="goToday" />
          <button class="icon-action" type="button" aria-label="下个月" @click="moveMonth(1)"><ChevronRight :size="19" /></button>
        </div>
        <p v-if="calendarError" class="status-error" role="alert">{{ calendarError }}</p>
        <p v-if="taskMoveError" class="status-error" role="alert">{{ taskMoveError }}</p>
        <div class="calendar-grid" aria-label="日历日期" :aria-busy="loadingCalendar">
          <span v-for="day in weekdays" :key="day" class="weekday muted">周{{ day }}</span>
          <button v-for="cell in cells" :key="cell.date" class="date-cell" type="button"
            :class="{ outside: cell.outside, selected: selected === cell.date, today: today === cell.date, 'task-drop': dragDate === cell.date }"
            :aria-pressed="selected === cell.date" :aria-current="today === cell.date ? 'date' : undefined"
            :data-task-date="cell.date" @dragover="taskDragOver($event, cell.date)" @dragleave="dragDate = null" @drop="dropTask($event, cell.date)"
            :aria-label="`${cell.date}，${cell.marks?.summary ?? '0 条记录'}${cell.tasks ? `，${cell.tasks.total} 项任务，${cell.tasks.pending} 项待办` : ''}`"
            @click="dateClick(cell.date)">
            <span>{{ cell.day }}</span>
            <span v-if="cell.tasks?.total" class="task-cell-progress" aria-hidden="true">
              <i class="task-legend-dot" :class="{ 'task-date-done': cell.tasks.done === cell.tasks.total, 'task-date-part': cell.tasks.done > 0 && cell.tasks.done < cell.tasks.total }"></i>
              {{ cell.tasks.total > 9 ? '9+' : (cell.tasks.done ?? 0) + '/' + cell.tasks.total }}
            </span>
            <small v-else-if="importantMarks.has(cell.date)" class="muted text-[.6rem]">重要日</small>
            <span v-if="cell.marks?.markers.length" class="calendar-date-markers" aria-hidden="true">
              <i v-for="marker in cell.marks.markers" :key="marker.kind" class="calendar-marker" :data-kind="marker.kind"></i>
            </span>
          </button>
        </div>
        <ul class="calendar-legend muted" aria-label="日历标记说明">
          <li><i class="task-legend-dot" aria-hidden="true"></i>任务待完成</li>
          <li><i class="task-legend-dot task-date-part" aria-hidden="true"></i>部分完成</li>
          <li><i class="task-legend-dot task-date-done" aria-hidden="true"></i>任务全部完成</li>
          <li v-for="marker in calendarLegend" :key="marker.kind">
            <i class="calendar-marker" :data-kind="marker.kind" aria-hidden="true"></i>{{ marker.label }}
          </li>
        </ul>

        <div class="day-detail">
          <header class="card-heading">
            <div>
              <h3>当日记录</h3>
              <p v-if="selected" class="muted">{{ dateTitle }} · 农历 {{ toLunar(selected)?.label }}</p>
              <p v-if="missedOnSelectedDay" class="calendar-missed">{{ missedOnSelectedDay }} 项习惯已过打卡时间</p>
            </div>
            <CalendarDays :size="17" class="muted" />
          </header>
          <p v-if="!selected" class="empty-state">请选择某一天</p>
          <template v-else>
          <CalendarDayTasks :date="selected" :today="today" />
          <LoadState v-if="dateError" state="error" :message="dateError" @retry="loadDay" />
          <LoadState v-else-if="loadingDay" state="loading" />
          <section v-for="group in dayGroups" :key="group.name" class="mt-3">
          <h4>{{ group.name }}</h4>
          <LoadState v-if="!recordsFor(group).length && !loadingDay" state="empty" />
          <PagedFeed v-else-if="recordsFor(group).length" tag="ul" row-tag="li" list-class="detail-list" :estimate="56"
            :first="recordsFor(group)" :total="dayLists[group.name]?.total ?? importantOnDay.length" :load-page="page => loadDayPage(group,page)">
            <template #default="{ row: entry }">
              <template v-if="entry.kind === 'checkin'">
                <span class="calendar-checkin-content">
                  <span>{{ recordLabel(entry) }}</span>
                  <small v-if="checkinLabel(entry)" class="muted">{{ checkinLabel(entry) }}</small>
                </span>
                <button class="btn btn-quiet calendar-checkin-delete" type="button"
                  :aria-label="`删除打卡 · ${entry.title}`" aria-haspopup="dialog"
                  @click="checkinToDelete = entry"><Trash2 :size="14" /> 删除打卡</button>
              </template>
              <template v-else>
                <span>{{ recordLabel(entry) }}</span>
                <small v-if="calendarEventLabels[entry.calendarKind]" class="muted">{{ calendarEventLabels[entry.calendarKind] }}</small>
              </template>
            </template>
          </PagedFeed>
          </section>
          </template>
        </div>
      </section>

      <div class="habit-sidebar">
        <section class="panel habit-panel" aria-labelledby="habit-title">
          <header class="card-heading">
            <div>
              <h2 id="habit-title">{{ archivedHabits ? '归档列表' : '习惯打卡' }}</h2>
              <p v-if="!archivedHabits" class="muted">{{ selected ? selected + ' · ' + (selected > today ? '未来日期' : '当天打卡') : '请在日历选择一天' }}</p>
            </div>
            <button v-if="!archivedHabits" class="btn btn-quiet" type="button" aria-haspopup="dialog" @click="editHabit()">
              <Plus :size="16" /> 新增习惯
            </button>
          </header>
          <LoadState v-if="habitError" state="error" :message="habitError" @retry="loadHabits" />
          <details class="list-date-filter">
            <summary>按习惯建立日期筛选</summary>
            <form class="edit-form" @submit.prevent="setHabitDates()">
              <DatePickerWithCalendar v-model="habitDateForm.dateFrom" label="开始日期" />
              <DatePickerWithCalendar v-model="habitDateForm.dateTo" label="结束日期" />
              <div class="list-filter-actions">
                <button class="btn btn-primary" type="submit">应用筛选</button>
                <button class="btn btn-quiet" type="button" @click="useRecentHabitDates">最近 30 天</button>
                <button class="btn btn-quiet" type="button" @click="clearHabitDates">全部日期</button>
              </div>
            </form>
          </details>
          <LoadState v-if="loadingHabits && !habits.length" state="loading" />
          <p v-else-if="!habits.length" class="empty-state">{{ habitDates ? '该日期范围内没有习惯。' : (archivedHabits ? '暂无归档习惯。' : '添加一个想养成的习惯，从今天开始。') }}</p>
          <PagedFeed v-else list-class="habit-list" :first="habits" :total="habitTotal" :load-page="loadHabitPage">
            <template #default="{ row: habit }">
            <HabitCard :habit="habit"
              :stats="habit.metrics" :selected="selected" :today="today" :clock="clock"
              :changing="changes.has(habit.id)" :loading="loadingHabits"
              @edit="editHabit" @archive="archiveHabit" @delete="deleteTarget = $event"
              @check="recordCheckin" @note="note = $event" />
            </template>
          </PagedFeed>
          <RouterLink v-if="!archivedHabits" class="btn btn-quiet archived-button" :to="{ name: 'habits-archived' }">
            <Archive :size="15" /> 查看已归档习惯
          </RouterLink>
        </section>

        <ImportantDaysPanel v-if="!archivedHabits" />
      </div>
    </div>
    <HabitEditor v-if="editor" :habit="editor.habit"
      @close="editor = null" @saved="onHabitSaved" />
    <HabitDeleteDialog v-if="deleteTarget" :habit="deleteTarget" @close="deleteTarget = null" @deleted="onHabitDeleted" />
    <CheckinDeleteDialog v-if="checkinToDelete" :entry="checkinToDelete" @close="checkinToDelete = null" @deleted="checkinToDelete = null" />
    <CheckinNoteDialog v-if="note" :entry="note" @close="note = null" @saved="note = null" />
  </div>
</template>

<style scoped>
.habits-page { display: grid; gap: 24px; }
.habits-page-header { margin: 0; }
.card-heading p { margin: 0; }
.habits-layout { display: grid; grid-template-columns: minmax(0, 1.58fr) minmax(0, 1fr); align-items: start; gap: 20px; }
.habits-layout.archive-layout { grid-template-columns: minmax(0, 760px); }
.habit-sidebar { display: grid; gap: 20px; min-width: 0; }
.archive-layout .habit-sidebar { grid-template-columns: 1fr; }
.calendar-panel, .habit-panel { padding: clamp(17px, 2.45vw, 28px); min-width: 0; }
.card-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.card-heading h2, .card-heading h3 { margin: 0 0 4px; font-size: 1.15rem; font-weight: 700; }
.card-heading h3 { font-size: 1rem; }
.card-heading p { font-size: .875rem; }
.card-heading .btn { flex-shrink: 0; white-space: nowrap; }
.month-navigation { display: flex; align-items: center; justify-content: center; gap: 14px; margin: 22px 0 10px; }
.month-navigation h3 { min-width: 110px; text-align: center; margin: 0; font-size: 1rem; font-weight: 700; }
.icon-action { width: 32px; height: 32px; display: grid; place-items: center; border: 0; border-radius: 7px; color: var(--muted); padding: 0; background: transparent; flex: 0 0 auto; cursor: pointer; }
.icon-action:hover { background: var(--accent-soft); color: var(--accent); }
.danger-action:hover { color: var(--danger); }
.calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); text-align: center; gap: 4px; }
.weekday { min-height: 28px; display: grid; place-items: center; font-size: .75rem; }
.date-cell { display: grid; place-content: center; min-height: clamp(36px, 5vw, 57px); min-width: 0; position: relative; padding: 1px 0 9px; background: var(--surface-alt); color: var(--text); border: 1px solid transparent; border-radius: 8px; font: inherit; font-size: .9rem; cursor: pointer; }
.date-cell.outside { background: transparent; color: var(--muted); opacity: .65; }
.date-cell.today { border: 1px solid var(--accent); color: var(--accent); }
.date-cell:hover { border-color: var(--accent); }
.date-cell.task-drop { outline: 2px solid var(--accent); outline-offset: -2px; }
.task-legend-dot { display:inline-block; flex:none; width:.42rem; height:.42rem; border:1px solid var(--accent); border-radius:50%; }
.task-date-done { background:var(--accent); }
.task-date-part { background:linear-gradient(90deg,var(--accent) 50%,transparent 50%); }
.task-cell-progress { display:flex; gap:.15rem; align-items:center; font-size:.6rem; line-height:1; color:var(--accent); }
.date-cell.selected { background: var(--accent-soft); color: var(--accent); font-weight: 700; border-color: var(--accent); opacity: 1; }
.calendar-date-markers { position: absolute; inset-inline: 0; bottom: 5px; display: flex; justify-content: center; align-items: center; gap: 2px; }
.calendar-marker { display: inline-block; flex: 0 0 auto; width: 6px; height: 6px; }
.calendar-date-markers .calendar-marker { width: 4px; height: 4px; }
.calendar-marker[data-kind="onTime"] { background: var(--accent); border-radius: 50%; }
.calendar-marker[data-kind="late"] { border: 1px solid var(--oat-ink); border-radius: 50%; }
.calendar-marker[data-kind="ordinary"] { background: var(--sage-ink); border-radius: 1px; }
.calendar-marker[data-kind="missed"] { background: var(--danger); rotate: 45deg; scale: .8; }
.calendar-marker[data-kind="other"] { height: 2px; background: var(--muted); border-radius: 2px; }
.calendar-date-markers .calendar-marker[data-kind="other"] { height: 2px; }
.calendar-legend { display: flex; flex-wrap: wrap; gap: 4px 11px; padding: 0; margin: 10px 0 0; list-style: none; font-size: .72rem; }
.calendar-legend li { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.day-detail { border-top: 1px solid var(--line); margin-top: 22px; padding-top: 18px; }
.day-detail .calendar-missed { color: var(--danger); }
:deep(.detail-list), :deep(.habit-list) { list-style: none; margin: 12px 0 0; padding: 0; }
:deep(.detail-list li) { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: .875rem; overflow-wrap: anywhere; }
.detail-list > li > small { flex: 0 0 auto; }
.calendar-checkin-content { display: grid; gap: 1px; flex: 1; min-width: 0; }
.calendar-checkin-delete { min-height: 44px; flex: 0 0 auto; padding: 6px 8px; font-size: .75rem; }
.calendar-checkin-delete:hover { color: var(--danger); }
.list-pagination { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 7px; margin-top: 12px; font-size: .8rem; }
.list-date-filter { margin-top: 12px; color: var(--muted); font-size: .8rem; }
.list-date-filter summary { cursor: pointer; }
.list-filter-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.edit-form { display: grid; gap: 12px; background: var(--surface-alt); padding: 14px; border-radius: 10px; margin-top: 15px; }
.edit-form label { display: grid; gap: 4px; font-size: .8rem; font-weight: 650; }
.edit-form .field { width: 100%; min-width: 0; font-weight: 400; }
.edit-form .btn { justify-self: start; }
.archived-button { margin-top: 8px; }
@media (max-width: 1030px) {
  .habits-layout { grid-template-columns: 1fr; }
  .habit-sidebar { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
}
@media (max-width: 720px) {
  .habit-sidebar { grid-template-columns: 1fr; }
}
@media (max-width: 430px) {
  .date-cell { border-radius: 6px; }
  .calendar-grid { gap: 3px; }
}
</style>
