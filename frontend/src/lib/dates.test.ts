import { describe, expect, it } from 'vitest'

import { addDays, addYears, diffDays, durationLabel, formatRange, monthWeeks } from './dates'

describe('monthWeeks', () => {
  it('builds a Monday-first 6×7 grid', () => {
    const weeks = monthWeeks(2027, 1) // February 2027 starts on a Monday
    expect(weeks).toHaveLength(6)
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    expect(weeks[0][0]).toBe('2027-02-01')
    expect(weeks[3][6]).toBe('2027-02-28')
    expect(weeks[4].every((d) => d === null)).toBe(true)
  })

  it('pads the start of the month', () => {
    const weeks = monthWeeks(2027, 0) // 1 Jan 2027 is a Friday
    expect(weeks[0].slice(0, 4)).toEqual([null, null, null, null])
    expect(weeks[0][4]).toBe('2027-01-01')
  })

  it('handles leap years', () => {
    expect(monthWeeks(2028, 1).flat().filter(Boolean)).toHaveLength(29)
  })
})

describe('date arithmetic', () => {
  it('crosses month, year and DST boundaries', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29') // UK clocks change 28 Mar 2027
    expect(diffDays('2027-03-27', '2027-03-29')).toBe(2)
  })
})

describe('formatRange', () => {
  it('reads naturally', () => {
    expect(formatRange('2027-03-14', '2027-03-14')).toBe('Sun 14 Mar')
    expect(formatRange('2027-03-14', '2027-03-18')).toBe('14–18 Mar')
    expect(formatRange('2027-02-28', '2027-03-03')).toBe('28 Feb – 3 Mar')
    expect(formatRange('2026-12-30', '2027-01-02')).toBe('30 Dec 2026 – 2 Jan 2027')
  })
})

describe('durationLabel', () => {
  it('uses days and weeks', () => {
    expect(durationLabel('2027-03-01', '2027-03-01')).toBe('1 day')
    expect(durationLabel('2027-03-01', '2027-03-05')).toBe('5 days')
    expect(durationLabel('2027-03-01', '2027-03-14')).toBe('2 weeks')
  })
})

describe('addYears', () => {
  it('keeps the day and month', () => {
    expect(addYears('2026-05-03', 4)).toBe('2030-05-03')
    expect(addYears('2030-05-03', -4)).toBe('2026-05-03')
  })

  it('moves 29 February to the 28th outside a leap year', () => {
    expect(addYears('2028-02-29', 1)).toBe('2029-02-28')
    expect(addYears('2028-02-29', 4)).toBe('2032-02-29')
  })
})
