import type { CalEvent, DateKey } from './types'

/** Pixel sizes shared by the CSS and the lane maths. Keep in sync with the .day__num styles. */
export interface Geometry {
  dayNum: number
  lane: number
  bar: number
  maxLanes: number
}

export const YEAR_GEOMETRY: Geometry = { dayNum: 16, lane: 14, bar: 13, maxLanes: 4 }
export const MONTH_GEOMETRY: Geometry = { dayNum: 26, lane: 20, bar: 18, maxLanes: 12 }

export interface Segment {
  event: CalEvent
  startCol: number
  endCol: number
  lane: number
  /** The event started before this row's first visible day (so the left edge is flat). */
  continuesBefore: boolean
  continuesAfter: boolean
}

export interface WeekLayout {
  segments: Segment[]
  /** Per column, the events that didn't fit in the visible lanes (drawn as dots). */
  hiddenByCol: CalEvent[][]
}

/** How many bar lanes fit in a week row of the given height. */
export function lanesForHeight(rowHeight: number, g: Geometry = YEAR_GEOMETRY): number {
  return Math.max(1, Math.min(g.maxLanes, Math.floor((rowHeight - g.dayNum - 1) / g.lane)))
}

/**
 * Lay out events as horizontal bars across one week row.
 *
 * `days` has 7 entries; null cells (days outside the month) are never covered, so an event
 * crossing a month boundary is clipped and drawn again in the next month's block.
 * Lanes are assigned greedily: earliest-starting and longest events get the top lanes, which
 * keeps multi-day trips on a stable line as they run across several weeks.
 */
export function layoutWeek(
  days: (DateKey | null)[],
  events: CalEvent[],
  maxLanes: number,
): WeekLayout {
  const hiddenByCol: CalEvent[][] = Array.from({ length: 7 }, () => [])
  const cols = days.flatMap((d, i) => (d ? [i] : []))
  if (cols.length === 0) return { segments: [], hiddenByCol }

  const firstDay = days[cols[0]]!
  const lastDay = days[cols[cols.length - 1]]!

  const items: Omit<Segment, 'lane'>[] = []
  for (const event of events) {
    if (event.end_date < firstDay || event.start_date > lastDay) continue
    const covered = cols.filter((c) => days[c]! >= event.start_date && days[c]! <= event.end_date)
    if (covered.length === 0) continue
    const startCol = covered[0]
    const endCol = covered[covered.length - 1]
    items.push({
      event,
      startCol,
      endCol,
      continuesBefore: event.start_date < days[startCol]!,
      continuesAfter: event.end_date > days[endCol]!,
    })
  }

  items.sort(
    (a, b) =>
      a.startCol - b.startCol ||
      b.endCol - b.startCol - (a.endCol - a.startCol) ||
      a.event.start_date.localeCompare(b.event.start_date) ||
      a.event.id - b.event.id,
  )

  const laneEnds: number[] = []
  const segments: Segment[] = []
  for (const item of items) {
    let lane = laneEnds.findIndex((end) => end < item.startCol)
    if (lane === -1) lane = laneEnds.push(-1) - 1
    laneEnds[lane] = item.endCol
    if (lane < maxLanes) {
      segments.push({ ...item, lane })
    } else {
      for (let c = item.startCol; c <= item.endCol; c++) hiddenByCol[c].push(item.event)
    }
  }
  return { segments, hiddenByCol }
}

export function eventsOnDay(events: CalEvent[], day: DateKey): CalEvent[] {
  return events
    .filter((e) => e.start_date <= day && e.end_date >= day)
    .sort(
      (a, b) =>
        Number(a.start_date === a.end_date) - Number(b.start_date === b.end_date) ||
        (a.start_time ?? '').localeCompare(b.start_time ?? '') ||
        a.start_date.localeCompare(b.start_date) ||
        a.title.localeCompare(b.title),
    )
}
