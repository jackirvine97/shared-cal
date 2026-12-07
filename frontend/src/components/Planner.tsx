import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'

import { MONTH_COLORS } from '../lib/colors'
import { MONTHS, formatDayMonthYear, keyOf, monthOf } from '../lib/dates'
import { isTyping, usePersistentState, useYearParam } from '../lib/hooks'
import { useCategories, useUsers, useYearEvents } from '../lib/queries'
import type { DateKey, Filters, User } from '../lib/types'
import { DayPanel } from './DayPanel'
import { EventEditor } from './EventEditor'
import { Icon } from './Icon'
import { Sheet } from './Sheet'
import { TopBar } from './TopBar'
import { YearGrid } from './YearGrid'

type Panel =
  | { kind: 'none' }
  | { kind: 'day'; day: DateKey }
  | { kind: 'event'; id: number; fromDay?: DateKey }
  | { kind: 'new'; start: DateKey; end: DateKey; fromDay?: DateKey }

const DEFAULT_FILTERS: Filters = { hidden: [], person: 'all' }

export function Planner({
  me,
  today,
  onOpenSettings,
}: {
  me: User
  today: DateKey
  onOpenSettings: () => void
}) {
  const thisYear = Number(today.slice(0, 4))
  const [year, setYear] = useYearParam()
  const eventsQuery = useYearEvents(year)
  const { data: categories = [] } = useCategories()
  const { data: users = [] } = useUsers()
  const [filters, setFilters] = usePersistentState<Filters>('shared-cal:filters', DEFAULT_FILTERS)
  const [panel, setPanel] = useState<Panel>({ kind: 'none' })
  const [rangeAnchor, setRangeAnchor] = useState<DateKey | null>(null)
  const [month, setMonth] = useState<number | null>(null)

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users])

  const allEvents = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data])
  const events = useMemo(
    () =>
      allEvents.filter(
        (e) =>
          !filters.hidden.includes(e.category_id ?? 0) &&
          (filters.person === 'all' || e.person_id === null || e.person_id === filters.person),
      ),
    [allEvents, filters],
  )

  const close = useCallback(() => setPanel({ kind: 'none' }), [])
  const openDay = useCallback((day: DateKey) => setPanel({ kind: 'day', day }), [])
  const openEvent = useCallback((id: number) => setPanel({ kind: 'event', id }), [])
  const selectRange = useCallback((start: DateKey, end: DateKey) => {
    setRangeAnchor(null)
    setPanel({ kind: 'new', start, end })
  }, [])
  const newOn = useCallback(
    (day?: DateKey) => {
      const inView = year === thisYear && (month === null || month === monthOf(today))
      const d = day ?? (inView ? today : keyOf(year, month ?? 0, 1))
      setPanel({ kind: 'new', start: d, end: d })
    },
    [year, month, thisYear, today],
  )

  const openMonth = useCallback((m: number) => {
    setMonth(m)
    window.scrollTo(0, 0)
  }, [])
  const closeMonth = useCallback((m: number) => {
    setMonth(null)
    requestAnimationFrame(() =>
      document.getElementById(`month-${m + 1}`)?.scrollIntoView({ block: 'start' }),
    )
  }, [])
  const stepMonth = useCallback(
    (m: number, delta: number) => {
      const next = m + delta
      if (next < 0 || next > 11) setYear(year + Math.sign(delta))
      setMonth((next + 12) % 12)
    },
    [year, setYear],
  )

  // Keyboard: ←/→ year (or month), N new plan, T today, Esc leaves range mode, then the month.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (rangeAnchor) setRangeAnchor(null)
        else if (month !== null && panel.kind === 'none') closeMonth(month)
      }
      if (panel.kind !== 'none' || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowLeft') {
        if (month === null) setYear(year - 1)
        else stepMonth(month, -1)
      } else if (e.key === 'ArrowRight') {
        if (month === null) setYear(year + 1)
        else stepMonth(month, 1)
      } else if (e.key === 't') {
        setYear(thisYear)
        if (month !== null) setMonth(monthOf(today))
      } else if (e.key === 'n') {
        e.preventDefault()
        newOn()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel.kind, rangeAnchor, month, year, thisYear, today, setYear, newOn, closeMonth, stepMonth])

  const editing = panel.kind === 'event' ? allEvents.find((e) => e.id === panel.id) : undefined

  let sheetLabel = ''
  let sheetContent: ReactNode = null
  if (panel.kind === 'day') {
    sheetLabel = formatDayMonthYear(panel.day)
    sheetContent = (
      <DayPanel
        day={panel.day}
        events={events}
        catById={catById}
        userById={userById}
        onOpenEvent={(id) => setPanel({ kind: 'event', id, fromDay: panel.day })}
        onAdd={() =>
          setPanel({ kind: 'new', start: panel.day, end: panel.day, fromDay: panel.day })
        }
        onPlanRange={() => {
          setRangeAnchor(panel.day)
          close()
        }}
        onClose={close}
      />
    )
  } else if (panel.kind === 'event' && editing) {
    const back = panel.fromDay
    sheetLabel = editing.title
    sheetContent = (
      <EventEditor
        key={`edit-${editing.id}`}
        event={editing}
        categories={categories}
        users={users}
        userById={userById}
        onDone={back ? () => openDay(back) : close}
        onBack={back ? () => openDay(back) : undefined}
      />
    )
  } else if (panel.kind === 'new') {
    const back = panel.fromDay
    sheetLabel = 'New plan'
    sheetContent = (
      <EventEditor
        key={`new-${panel.start}-${panel.end}`}
        defaults={{ start: panel.start, end: panel.end }}
        categories={categories}
        users={users}
        userById={userById}
        onDone={close}
        onBack={back ? () => openDay(back) : undefined}
      />
    )
  }

  return (
    <div className="app">
      <TopBar
        year={year}
        thisYear={thisYear}
        onYear={setYear}
        me={me}
        users={users}
        categories={categories}
        filters={filters}
        onFilters={setFilters}
        onNew={() => newOn()}
        onOpenSettings={onOpenSettings}
        busy={eventsQuery.isFetching}
      />

      <main className="main">
        {eventsQuery.isError && (
          <div className="banner" role="alert">
            Couldn’t load the planner.
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void eventsQuery.refetch()}
            >
              Try again
            </button>
          </div>
        )}
        {month !== null && (
          <div className="month-nav" style={{ '--month': MONTH_COLORS[month] } as CSSProperties}>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => closeMonth(month)}
            >
              <Icon name="back" size={16} />
              {year}
            </button>
            <div className="month-nav__title">
              <button
                type="button"
                className="icon-btn"
                onClick={() => stepMonth(month, -1)}
                aria-label={`Go to ${MONTHS[(month + 11) % 12]}`}
              >
                <Icon name="chevron-left" />
              </button>
              <h2>
                {MONTHS[month]} {year}
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => stepMonth(month, 1)}
                aria-label={`Go to ${MONTHS[(month + 1) % 12]}`}
              >
                <Icon name="chevron-right" />
              </button>
            </div>
          </div>
        )}
        <YearGrid
          year={year}
          today={today}
          events={events}
          rangeAnchor={rangeAnchor}
          focusMonth={month}
          onOpenMonth={openMonth}
          onOpenDay={openDay}
          onOpenEvent={openEvent}
          onSelectRange={selectRange}
          catById={catById}
          userById={userById}
        />
        <p className="hint hint--desktop">
          Tip: drag across days to plan a trip · <kbd>N</kbd> new · <kbd>←</kbd> <kbd>→</kbd> change{' '}
          {month === null
            ? 'year · click a month’s name to open it'
            : 'month · Esc back to the year'}
        </p>
      </main>

      {rangeAnchor ? (
        <div className="range-banner" role="status">
          <span>
            From <strong>{formatDayMonthYear(rangeAnchor)}</strong> — now tap the last day
          </span>
          <button type="button" className="btn btn--sm" onClick={() => setRangeAnchor(null)}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="fab" onClick={() => newOn()} aria-label="New plan">
          <Icon name="plus" size={24} />
        </button>
      )}

      <Sheet open={sheetContent !== null} onClose={close} label={sheetLabel}>
        {sheetContent}
      </Sheet>
    </div>
  )
}
