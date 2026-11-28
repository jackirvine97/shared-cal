import type { DateKey } from './types'

const DAY_MS = 86_400_000

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** month is 0-based, like Date. */
export function keyOf(year: number, month: number, day: number): DateKey {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// All arithmetic happens in UTC so daylight-saving changes never skip or repeat a day.
function toUTC(key: DateKey): number {
  const [y, m, d] = key.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function fromUTC(ms: number): DateKey {
  const dt = new Date(ms)
  return keyOf(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())
}

export const addDays = (key: DateKey, n: number): DateKey => fromUTC(toUTC(key) + n * DAY_MS)

/** 29 February becomes the 28th outside a leap year. */
export function addYears(key: DateKey, n: number): DateKey {
  const year = yearOf(key) + n
  return keyOf(year, monthOf(key), Math.min(dayOf(key), daysInMonth(year, monthOf(key))))
}

/** Whole days from a to b (positive when b is later). */
export const diffDays = (a: DateKey, b: DateKey): number =>
  Math.round((toUTC(b) - toUTC(a)) / DAY_MS)

export const yearOf = (key: DateKey): number => Number(key.slice(0, 4))
export const monthOf = (key: DateKey): number => Number(key.slice(5, 7)) - 1
export const dayOf = (key: DateKey): number => Number(key.slice(8, 10))

export function todayKey(): DateKey {
  const now = new Date()
  return keyOf(now.getFullYear(), now.getMonth(), now.getDate())
}

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

export const ordered = (a: DateKey, b: DateKey): [DateKey, DateKey] => (a <= b ? [a, b] : [b, a])

/** Monday-first grid for a month: always 6 weeks × 7 days, null outside the month. */
export function monthWeeks(year: number, month: number): (DateKey | null)[][] {
  const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7
  const total = daysInMonth(year, month)
  return Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, c) => {
      const day = w * 7 + c - offset + 1
      return day >= 1 && day <= total ? keyOf(year, month, day) : null
    }),
  )
}

const fmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts })

const longFmt = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const weekdayFmt = fmt({ weekday: 'long' })
const dayMonthLongFmt = fmt({ day: 'numeric', month: 'long', year: 'numeric' })
const dayMonthFmt = fmt({ day: 'numeric', month: 'short' })
const dayMonthYearFmt = fmt({ day: 'numeric', month: 'short', year: 'numeric' })
const shortDayFmt = fmt({ weekday: 'short', day: 'numeric', month: 'short' })

/** "Saturday 14 March 2027" */
export const formatLong = (key: DateKey): string => longFmt.format(toUTC(key))
/** "Saturday" */
export const formatWeekday = (key: DateKey): string => weekdayFmt.format(toUTC(key))
/** "14 March 2027" */
export const formatDayMonthYear = (key: DateKey): string => dayMonthLongFmt.format(toUTC(key))

/** Compact range label: "Sat 14 Mar", "14–18 Mar", "28 Feb – 3 Mar", "30 Dec 2026 – 2 Jan 2027". */
export function formatRange(start: DateKey, end: DateKey): string {
  if (start === end) return shortDayFmt.format(toUTC(start))
  if (yearOf(start) !== yearOf(end)) {
    return `${dayMonthYearFmt.format(toUTC(start))} – ${dayMonthYearFmt.format(toUTC(end))}`
  }
  if (monthOf(start) === monthOf(end)) return `${dayOf(start)}–${dayMonthFmt.format(toUTC(end))}`
  return `${dayMonthFmt.format(toUTC(start))} – ${dayMonthFmt.format(toUTC(end))}`
}

/** "09:30:00" -> "09:30" */
export const formatTime = (t: string | null): string => (t ? t.slice(0, 5) : '')

export function durationLabel(start: DateKey, end: DateKey): string {
  const n = diffDays(start, end) + 1
  if (n === 1) return '1 day'
  if (n % 7 === 0) return n === 7 ? '1 week' : `${n / 7} weeks`
  return `${n} days`
}
