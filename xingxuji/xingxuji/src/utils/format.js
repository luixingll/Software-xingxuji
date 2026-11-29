export function formatDuration(sec = 0, mode = 'smart') {
  const seconds = Number(sec)
  const totalMinutes = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds / 60)) : 0
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  if (mode === 'report') return { text: `${hours} 小时 ${minutes} 分` }
  if (mode === 'hm') return { text: `${hours}时${minutes}分` }
  if (!hours) return { text: `${minutes}分` }
  return { text: minutes ? `${hours}时${minutes}分` : `${hours}时` }
}

export function formatDurationTick(minutes) {
  return minutes >= 60 ? `${Number((minutes / 60).toFixed(1))}h` : `${minutes}m`
}
