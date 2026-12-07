import type { Plugin } from 'vite'

const FEED = 'https://www.gov.uk/bank-holidays.json'
const ID = 'virtual:bank-holidays'
const RESOLVED_ID = `\0${ID}`

interface Feed {
  'england-and-wales'?: { events?: { date?: unknown; title?: unknown; notes?: unknown }[] }
}

export function parseHolidays(feed: Feed | null): Record<string, string> {
  const events = feed?.['england-and-wales']?.events
  if (!Array.isArray(events) || events.length === 0) {
    throw new Error('No England and Wales bank holidays in the GOV.UK feed')
  }
  const holidays: Record<string, string> = {}
  for (const { date, title, notes } of events) {
    const validDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    if (!validDate || typeof title !== 'string' || !title) {
      throw new Error(
        `Unexpected bank holiday in the GOV.UK feed: ${JSON.stringify({ date, title })}`,
      )
    }
    holidays[date] = typeof notes === 'string' && notes ? `${title} (${notes})` : title
  }
  return holidays
}

export function bankHolidays(): Plugin {
  let building = false
  return {
    name: 'bank-holidays',
    configResolved(config) {
      building = config.command === 'build'
    },
    resolveId(id) {
      return id === ID ? RESOLVED_ID : undefined
    },
    async load(id) {
      if (id !== RESOLVED_ID) return
      try {
        const res = await fetch(FEED, { signal: AbortSignal.timeout(15_000) })
        if (!res.ok) throw new Error(`GOV.UK bank holidays feed returned ${res.status}`)
        return `export default ${JSON.stringify(parseHolidays((await res.json()) as Feed))}`
      } catch (err) {
        if (building) throw err
        this.warn(`Running without bank holidays: ${err}`)
        return 'export default {}'
      }
    },
  }
}
