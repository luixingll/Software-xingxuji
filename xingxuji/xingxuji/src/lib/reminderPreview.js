import { dayPattern, normalizeReminderClock, reminderPlan, notifyAt, isReminderDue } from '../../supabase/functions/_shared/notify-rules.js'

const clock = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })

export function reminderPreview(day, value, prefs, now = Date.now()) {
  if (!dayPattern.test(day ?? '') || !Number.isFinite(notifyAt(day,'00:00')) || value && !normalizeReminderClock(value)) return ''
  const plan = reminderPlan(day,value,prefs)
  if (plan.at <= now) {
    return isReminderDue(plan,now)
      ? '本次已到提醒时间，保存后尽快安排。' : '本次提醒时段已过。'
  }
  return `预计 ${clock.format(plan.at)} 提醒。`
}
