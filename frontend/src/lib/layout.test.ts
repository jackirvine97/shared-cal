import { describe, expect, it } from 'vitest'

import { MONTH_GEOMETRY, eventsOnDay, lanesForHeight, layoutWeek } from './layout'
import type { CalEvent } from './types'

let nextId = 1
function ev(start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent {
  return {
    id: nextId++,
    title: `${start}→${end}`,
    notes: null,
    start_date: start,
    end_date: end,
    start_time: null,
    end_time: null,
    category_id: null,
    person_id: null,
    repeats_yearly: false,
    year_offset: 0,
    created_by_id: null,
    updated_by_id: null,
    created_at: '',
    updated_at: '',
    ...extra,
  }
}

// March 2027 starts on a Monday: first week is 1–7.
const week = [
  '2027-03-01',
  '2027-03-02',
  '2027-03-03',
  '2027-03-04',
  '2027-03-05',
  '2027-03-06',
  '2027-03-07',
]

describe('layoutWeek', () => {
  it('places a multi-day event across the right columns', () => {
    const { segments } = layoutWeek(week, [ev('2027-03-03', '2027-03-05')], 3)
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({ startCol: 2, endCol: 4, lane: 0 })
    expect(segments[0].continuesBefore).toBe(false)
    expect(segments[0].continuesAfter).toBe(false)
  })

  it('clips events that run past the row and flags the continuation', () => {
    const { segments } = layoutWeek(week, [ev('2027-02-25', '2027-03-09')], 3)
    expect(segments[0]).toMatchObject({
      startCol: 0,
      endCol: 6,
      continuesBefore: true,
      continuesAfter: true,
    })
  })

  it('never draws on days outside the month', () => {
    // The week of 1 April 2027 as seen from the April block: the March days are blanked.
    const straddle = [null, null, null, '2027-04-01', '2027-04-02', '2027-04-03', '2027-04-04']
    const { segments } = layoutWeek(straddle, [ev('2027-03-29', '2027-04-02')], 3)
    expect(segments[0]).toMatchObject({ startCol: 3, endCol: 4, continuesBefore: true })
  })

  it('stacks overlapping events into lanes and reuses free lanes', () => {
    const a = ev('2027-03-01', '2027-03-03')
    const b = ev('2027-03-02', '2027-03-02')
    const c = ev('2027-03-05', '2027-03-06')
    const { segments } = layoutWeek(week, [b, c, a], 3)
    const lane = (e: CalEvent) => segments.find((s) => s.event.id === e.id)!.lane
    expect(lane(a)).toBe(0)
    expect(lane(b)).toBe(1)
    expect(lane(c)).toBe(0)
  })

  it('counts events that overflow the available lanes per day', () => {
    const events = [
      ev('2027-03-02', '2027-03-02'),
      ev('2027-03-02', '2027-03-03'),
      ev('2027-03-02', '2027-03-02'),
    ]
    const { segments, hiddenByCol } = layoutWeek(week, events, 2)
    expect(segments).toHaveLength(2)
    expect(hiddenByCol[1].map((e) => e.id)).toEqual([events[2].id])
    expect(hiddenByCol.flat()).toHaveLength(1)
  })

  it('ignores rows with no days', () => {
    const empty = Array(7).fill(null)
    expect(layoutWeek(empty, [ev('2027-03-01', '2027-03-31')], 3).segments).toEqual([])
  })
})

describe('lanesForHeight', () => {
  it('fits at least one and at most four lanes', () => {
    expect(lanesForHeight(10)).toBe(1)
    expect(lanesForHeight(46)).toBe(2)
    expect(lanesForHeight(60)).toBe(3)
    expect(lanesForHeight(400)).toBe(4)
    expect(lanesForHeight(120, MONTH_GEOMETRY)).toBe(4)
  })
})

describe('eventsOnDay', () => {
  it('lists multi-day plans first, then all-day, then by start time', () => {
    const trip = ev('2027-03-01', '2027-03-05', { title: 'Trip' })
    const lunch = ev('2027-03-03', '2027-03-03', { title: 'Lunch', start_time: '12:30:00' })
    const allDay = ev('2027-03-03', '2027-03-03', { title: 'Bins' })
    const other = ev('2027-03-04', '2027-03-04')
    expect(eventsOnDay([allDay, lunch, other, trip], '2027-03-03').map((e) => e.title)).toEqual([
      'Trip',
      'Bins',
      'Lunch',
    ])
  })
})
