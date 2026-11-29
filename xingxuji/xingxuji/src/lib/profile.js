import { localDate, parseDate } from './dates.js'
import { matchesDateBirthday } from '../utils/chinadate.js'

export const profileLimits = Object.freeze({ nickname: 20, bio: 200, motto: 40, location: 120 })
export const charCount = value => Array.from(value ?? '').length

export function profileFields(row = {}, fallbackName = '') {
  return { nickname: row.nickname ?? fallbackName, bio: row.bio ?? '', motto: row.motto ?? '',
    birthday: row.birthday ?? '', location: row.location ?? '', theme: row.theme ?? 'light',
    duration_mode: row.duration_mode ?? 'smart', birthday_calendar: row.birthday_calendar ?? null }
}

export function validateProfile(draft, today = localDate()) {
  const issues = {}
  const count = charCount(draft.nickname.trim())
  if (count < 2 || count > profileLimits.nickname) issues.nickname = '昵称须为 2–20 字，首尾空格不计入。'
  for (const [field, label] of [['bio','简介'], ['motto','签名'], ['location','所在地']]) {
    if (charCount(draft[field]) > profileLimits[field]) issues[field] = `${label}最多 ${profileLimits[field]} 字。`
  }
  if (draft.birthday) {
    const date = parseDate(draft.birthday)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.birthday) || !Number.isFinite(date.getTime())
      || localDate(date) !== draft.birthday || draft.birthday > today && !draft.birthday_calendar?.month_day_only) issues.birthday = '请选择有效的出生日期。'
  }
  if (!draft.birthday && draft.birthday_calendar) issues.birthday = '请选择有效的出生日期。'
  return issues
}

export const matchesBirthday = matchesDateBirthday

export function registrationDays(createdAt, today = localDate()) {
  const created = new Date(createdAt)
  if (!createdAt || !Number.isFinite(created.getTime())) return null
  return Math.max(1, (parseDate(today) - parseDate(localDate(created))) / 86_400_000 + 1)
}

export function avatarHue(id) {
  let hash = 0
  for (const character of id) hash = (Math.imul(31, hash) + character.codePointAt(0)) | 0
  return (hash >>> 0) % 360
}

export function birthdayDismissalKey(id) {
  return `xingxuji:birthday-dismissed:${id}`
}
