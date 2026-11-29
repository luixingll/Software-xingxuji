<script setup>
import { ref } from 'vue'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Ellipsis, Pencil, Trash2 } from 'lucide-vue-next'
import { importantDayTypeLabel } from '../../lib/importantDays.js'

const props = defineProps({ item: { type: Object, required: true }, busy: Boolean })
const emit = defineEmits(['edit', 'archive', 'remove'])
const menu = ref(null)

function operate(action) {
  if (menu.value) menu.value.open = false
  emit(action, props.item.entry)
}
</script>

<template>
  <li class="day-card" :class="{ 'day-today': !item.countup && item.days === 0 }">
    <header class="day-heading">
      <div class="day-name">
        <strong>{{ item.entry.title }}</strong>
        <span class="day-type" :class="`type-${item.entry.type ?? 'other'}`">{{ importantDayTypeLabel(item.entry) }}</span>
      </div>
      <div class="day-direction" :aria-label="item.countup ? '正计时' : '倒计时'">
        <span v-if="item.milestones.length" class="day-milestone">{{ item.milestones.join(' · ') }}</span>
        <ArrowUp v-if="item.countup" :size="15" aria-hidden="true" />
        <ArrowDown v-else :size="15" aria-hidden="true" />
      </div>
    </header>
    <p class="day-date muted">{{ item.calendarLabel }} · {{ item.countup ? '起算' : item.group === 'past' ? '日期' : '下次' }}
      <time :datetime="item.date">{{ item.date }}</time></p>
    <p v-if="item.entry.notes" class="day-notes muted">{{ item.entry.notes }}</p>
    <footer class="day-footer">
      <span class="day-value" :class="{ muted: item.group === 'past' }">{{ item.label }}</span>
      <div class="day-desktop-actions">
        <button class="btn btn-quiet day-touch" type="button" aria-label="编辑重要日" title="编辑重要日" :disabled="busy" @click="operate('edit')"><Pencil :size="16" /></button>
        <button class="btn btn-quiet day-touch" type="button" :aria-label="item.entry.is_archived ? '恢复重要日' : '归档重要日'"
          :title="item.entry.is_archived ? '恢复重要日' : '归档重要日'" :disabled="busy" @click="operate('archive')">
          <ArchiveRestore v-if="item.entry.is_archived" :size="16" /><Archive v-else :size="16" />
        </button>
        <button class="btn btn-quiet day-touch" type="button" aria-label="删除重要日" title="删除重要日" :disabled="busy" @click="operate('remove')"><Trash2 :size="16" /></button>
      </div>
      <details ref="menu" class="day-mobile-actions" data-back-menu @keydown.esc.stop="menu.open = false">
        <summary class="btn btn-quiet day-touch" :aria-label="`更多操作 · ${item.entry.title}`"><Ellipsis :size="20" aria-hidden="true" /></summary>
        <div class="panel day-menu">
          <button class="btn btn-quiet day-touch" type="button" :disabled="busy" @click="operate('edit')">编辑</button>
          <button class="btn btn-quiet day-touch" type="button" :disabled="busy" @click="operate('archive')">{{ item.entry.is_archived ? '恢复' : '归档' }}</button>
          <button class="btn btn-quiet day-touch" type="button" :disabled="busy" @click="operate('remove')">删除</button>
        </div>
      </details>
    </footer>
  </li>
</template>

<style scoped>
.day-card { padding: .7rem .75rem .4rem; min-width: 0; border: 1px solid var(--line); border-radius: .7rem; }
.day-today { background: var(--accent-soft); border-color: var(--accent); }
.day-heading, .day-footer, .day-name, .day-direction, .day-desktop-actions { display: flex; align-items: center; gap: .35rem; }
.day-heading, .day-footer { justify-content: space-between; }
.day-name { flex-wrap: wrap; min-width: 0; overflow-wrap: anywhere; font-size: .9rem; }
.day-direction { color: var(--muted); flex-shrink: 0; }
.day-milestone, .day-type { white-space: nowrap; border-radius: .35rem; padding: .16rem .38rem; font-size: .7rem; }
.day-type { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.day-milestone { color: var(--accent); background: var(--accent-soft); }
.day-type.type-exam { color: #464e76; background: #e5e9f3; }
.day-type.type-anniversary { color: #675073; background: #eee5f2; }
.day-type.type-birthday, .day-type.type-friend_birthday { color: #795465; background: #f3e3e9; }
.day-type.type-festival { color: #496b59; background: #e5efe8; }
.day-type.type-other { color: #776044; background: #f2ebdb; }
.day-date, .day-notes { margin: .3rem 0 0; font-size: .75rem; overflow-wrap: anywhere; white-space: pre-wrap; }
.day-value { color: var(--accent); font-size: .9rem; font-weight: 650; }
.day-value.muted { color: var(--muted); }
.day-touch { min-width: 44px; min-height: 44px; padding: .35rem; }
.day-mobile-actions { display: none; position: relative; }
.day-mobile-actions summary { list-style: none; }
.day-mobile-actions summary::-webkit-details-marker { display: none; }
.day-menu { position: absolute; z-index: 4; inset: 100% 0 auto auto; display: grid; min-width: 5rem; padding: .25rem; box-shadow: 0 .4rem 1rem rgb(32 26 41 / 14%); }
@media (max-width: 767px) {
  .day-mobile-actions { display: block; }
  .day-desktop-actions { display: none; }
}
</style>
