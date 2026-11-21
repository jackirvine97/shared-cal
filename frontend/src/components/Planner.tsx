import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import { formatDayMonthYear } from '../lib/dates'
import { isTyping, usePersistentState, useYearParam } from '../lib/hooks'
import { useCategories, useUsers, useYearEvents } from '../lib/queries'
import type { DateKey, Filters, User } from '../lib/types'
import { CategoryManager } from './CategoryManager'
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
  | { kind: 'categories' }

const DEFAULT_FILTERS: Filters = { hidden: [], person: 'all' }

export function Planner({ me, today }: { me: User; today: DateKey }) {
  const thisYear = Number(today.slice(0, 4))
  const [year, setYear] = useYearParam()
  const eventsQuery = useYearEvents(year)
  const { data: categories = [] } = useCategories()
  const { data: users = [] } = useUsers()
  const [filters, setFilters] = usePersistentState<Filters>('shared-cal:filters', DEFAULT_FILTERS)
  const [panel, setPanel] = useState<Panel>({ kind: 'none' })
  const [rangeAnchor, setRangeAnchor] = useState<DateKey | null>(null)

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
      const d = day ?? (year === thisYear ? today : `${year}-01-01`)
      setPanel({ kind: 'new', start: d, end: d })
    },
    [year, thisYear, today],
  )

  // Keyboard: ←/→ change year, N new plan, T back to this year, Esc leaves range mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRangeAnchor(null)
      if (panel.kind !== 'none' || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowLeft') setYear(year - 1)
      else if (e.key === 'ArrowRight') setYear(year + 1)
      else if (e.key === 't') setYear(thisYear)
      else if (e.key === 'n') {
        e.preventDefault()
        newOn()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel.kind, year, thisYear, setYear, newOn])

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
        onAdd={() => setPanel({ kind: 'new', start: panel.day, end: panel.day, fromDay: panel.day })}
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
  } else if (panel.kind === 'categories') {
    sheetLabel = 'Categories'
    sheetContent = <CategoryManager categories={categories} onClose={close} />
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
        onManageCategories={() => setPanel({ kind: 'categories' })}
        busy={eventsQuery.isFetching}
      />

      <main className="main">
        {eventsQuery.isError && (
          <div className="banner" role="alert">
            Couldn’t load the planner.
            <button type="button" className="btn btn--sm" onClick={() => void eventsQuery.refetch()}>
              Try again
            </button>
          </div>
        )}
        <YearGrid
          year={year}
          today={today}
          events={events}
          rangeAnchor={rangeAnchor}
          onOpenDay={openDay}
          onOpenEvent={openEvent}
          onSelectRange={selectRange}
          catById={catById}
          userById={userById}
        />
        <p className="hint hint--desktop">
          Tip: drag across days to plan a trip · <kbd>N</kbd> new · <kbd>←</kbd> <kbd>→</kbd> change
          year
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
