import { describe, expect, it } from 'vitest'

import { parseHolidays } from './bank-holidays.ts'

describe('parseHolidays', () => {
  it('names each England and Wales date, marking substitute days', () => {
    const feed = {
      'england-and-wales': {
        events: [
          { date: '2026-12-25', title: 'Christmas Day', notes: '' },
          { date: '2026-12-28', title: 'Boxing Day', notes: 'Substitute day' },
        ],
      },
    }
    expect(parseHolidays(feed)).toEqual({
      '2026-12-25': 'Christmas Day',
      '2026-12-28': 'Boxing Day (Substitute day)',
    })
  })

  it('refuses a feed with no England and Wales list', () => {
    expect(() => parseHolidays(null)).toThrow()
    expect(() => parseHolidays({})).toThrow()
    expect(() => parseHolidays({ 'england-and-wales': { events: [] } })).toThrow()
  })

  it('refuses entries it does not recognise', () => {
    const feed = {
      'england-and-wales': { events: [{ date: '25/12/2026', title: 'Christmas Day' }] },
    }
    expect(() => parseHolidays(feed)).toThrow()
  })
})
