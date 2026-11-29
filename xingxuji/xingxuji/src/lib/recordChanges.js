import { invalidatePages } from './pageCache.js'
import { invalidateReviews } from './reviewCache.js'

export const recordChangeEvent = 'xingxuji:entries'

const calendarKinds = new Set(['habit','checkin','task','countdown'])
const recordKinds = new Set(['book','exercise','movie','trip','essay'])

export function notifyChanged(kind) {
  if (kind !== 'profiles') invalidateReviews()
  if (kind === 'focus') invalidatePages('stats','study','calendar','home')
  else if (calendarKinds.has(kind) || recordKinds.has(kind)) invalidatePages('stats','calendar','records','home')
  else if (kind === 'social' || kind === 'contact') invalidatePages('stats','records','calendar','social','home')
  else if (kind === 'diary_entry') invalidatePages('stats','diary','home')
  else if (kind === 'wishlist' || kind === 'wishlist_logs') invalidatePages('stats','wishlist','home')
  else if (kind !== 'profiles') invalidatePages()
  window.dispatchEvent(new CustomEvent(recordChangeEvent, { detail: { kind } }))
}
