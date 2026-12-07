import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import bankHolidays from 'virtual:bank-holidays'

import { cls } from '../lib/cls'
import { MONTH_COLORS, NO_CATEGORY_COLOR, readableText } from '../lib/colors'
import {
  MONTHS,
  WEEKDAYS,
  dayOf,
  daysInMonth,
  formatLong,
  formatRange,
  formatTime,
  keyOf,
  monthWeeks,
  ordered,
} from '../lib/dates'
import { useLaneCount } from '../lib/hooks'
import {
  type Geometry,
  MONTH_GEOMETRY,
  type Segment,
  YEAR_GEOMETRY,
  layoutWeek,
} from '../lib/layout'
import type { CalEvent, Category, DateKey, User } from '../lib/types'

interface Lookups {
  catById: Map<number, Category>
  userById: Map<number, User>
}

interface DayHandlers {
  pointerDown: (key: DateKey, e: ReactPointerEvent) => void
  pointerEnter: (key: DateKey) => void
  click: (key: DateKey) => void
}

interface Props extends Lookups {
  year: number
  today: DateKey
  events: CalEvent[]
  /** First day picked in tap-to-select range mode (phones), if active. */
  rangeAnchor: DateKey | null
  /** Show just this month (0-based), full size. */
  focusMonth: number | null
  onOpenMonth: (month: number) => void
  onOpenDay: (day: DateKey) => void
  onOpenEvent: (id: number) => void
  onSelectRange: (start: DateKey, end: DateKey) => void
}

export function YearGrid({
  year,
  today,
  events,
  rangeAnchor,
  focusMonth,
  onOpenMonth,
  onOpenDay,
  onOpenEvent,
  onSelectRange,
  catById,
  userById,
}: Props) {
  const gridRef = useRef<HTMLDivElement>(null)
  const geometry = focusMonth === null ? YEAR_GEOMETRY : MONTH_GEOMETRY
  const lanes = useLaneCount(gridRef, geometry, focusMonth)
  const [drag, setDrag] = useState<{ anchor: DateKey; current: DateKey } | null>(null)

  // Mouse drag across days → new multi-day event. Released anywhere on the page.
  useEffect(() => {
    if (!drag) return
    const finish = () => {
      setDrag(null)
      if (drag.anchor !== drag.current) onSelectRange(...ordered(drag.anchor, drag.current))
    }
    const cancel = () => setDrag(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancel()
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', onKey)
    }
  }, [drag, onSelectRange])

  const handlers = useMemo<DayHandlers>(
    () => ({
      pointerDown: (key, e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0 || rangeAnchor) return
        e.preventDefault() // no text selection while dragging
        setDrag({ anchor: key, current: key })
      },
      pointerEnter: (key) => setDrag((d) => (d && d.current !== key ? { ...d, current: key } : d)),
      click: (key) => {
        if (rangeAnchor) onSelectRange(...ordered(rangeAnchor, key))
        else onOpenDay(key)
      },
    }),
    [rangeAnchor, onOpenDay, onSelectRange],
  )

  const selection: [DateKey, DateKey] | null = drag
    ? ordered(drag.anchor, drag.current)
    : rangeAnchor
      ? [rangeAnchor, rangeAnchor]
      : null

  const eventsByMonth = useMemo(
    () =>
      MONTHS.map((_, m) => {
        const first = keyOf(year, m, 1)
        const last = keyOf(year, m, daysInMonth(year, m))
        return events.filter((e) => e.start_date <= last && e.end_date >= first)
      }),
    [events, year],
  )

  // On phones, open on the current month rather than January.
  const showingYear = focusMonth === null
  useEffect(() => {
    if (!showingYear || Number(today.slice(0, 4)) !== year) return
    if (!window.matchMedia('(max-width: 899px)').matches) return
    document
      .getElementById(`month-${Number(today.slice(5, 7))}`)
      ?.scrollIntoView({ block: 'start' })
  }, [year, today, showingYear])

  const months = focusMonth === null ? MONTHS.map((_, m) => m) : [focusMonth]

  return (
    <div
      className={cls('year', !showingYear && 'year--month', drag && 'year--dragging')}
      ref={gridRef}
    >
      {months.map((m) => {
        const first = keyOf(year, m, 1)
        const last = keyOf(year, m, daysInMonth(year, m))
        const sel = selection && selection[0] <= last && selection[1] >= first ? selection : null
        return (
          <MonthBlock
            key={m}
            year={year}
            month={m}
            today={today}
            events={eventsByMonth[m]}
            lanes={lanes}
            geometry={geometry}
            selection={sel}
            handlers={handlers}
            onOpenMonth={showingYear ? onOpenMonth : undefined}
            onOpenEvent={onOpenEvent}
            catById={catById}
            userById={userById}
          />
        )
      })}
    </div>
  )
}

interface MonthProps extends Lookups {
  year: number
  month: number
  today: DateKey
  events: CalEvent[]
  lanes: number
  geometry: Geometry
  selection: [DateKey, DateKey] | null
  handlers: DayHandlers
  onOpenMonth?: (month: number) => void
  onOpenEvent: (id: number) => void
}

const MonthBlock = memo(function MonthBlock({
  year,
  month,
  today,
  events,
  lanes,
  geometry,
  selection,
  handlers,
  onOpenMonth,
  onOpenEvent,
  catById,
  userById,
}: MonthProps) {
  const weeks = useMemo(() => monthWeeks(year, month), [year, month])
  const layouts = useMemo(
    () => weeks.map((days) => layoutWeek(days, events, lanes)),
    [weeks, events, lanes],
  )
  const titleId = `month-${month + 1}-title`

  return (
    <section
      className="month"
      id={`month-${month + 1}`}
      aria-labelledby={titleId}
      style={{ '--month': MONTH_COLORS[month] } as CSSProperties}
    >
      <h2 className="month__name" id={titleId}>
        {onOpenMonth ? (
          <button type="button" title={`Open ${MONTHS[month]}`} onClick={() => onOpenMonth(month)}>
            {MONTHS[month]}
          </button>
        ) : (
          <span>{MONTHS[month]}</span>
        )}
      </h2>
      <div className="month__weekdays" aria-hidden="true">
        {WEEKDAYS.map((d) => (
          <span key={d}>
            <span className="wd-long">{d}</span>
            <span className="wd-short">{d[0]}</span>
          </span>
        ))}
      </div>
      <div className="month__weeks">
        {weeks.map((days, w) => (
          <div key={w} className={cls('week', days.every((d) => d === null) && 'week--empty')}>
            {days.map((key, col) => {
              const weekend = col >= 5
              if (key === null) {
                return (
                  <div key={col} className={cls('day day--blank', weekend && 'day--weekend')} />
                )
              }
              const count = events.filter((e) => e.start_date <= key && e.end_date >= key).length
              const hidden = layouts[w].hiddenByCol[col]
              const holiday = bankHolidays[key]
              return (
                <button
                  key={key}
                  type="button"
                  className={cls(
                    'day',
                    weekend && 'day--weekend',
                    holiday && 'day--holiday',
                    key === today && 'day--today',
                    key < today && 'day--past',
                    selection && key >= selection[0] && key <= selection[1] && 'day--selected',
                  )}
                  title={holiday}
                  aria-label={[formatLong(key), holiday, count && `${count} planned`]
                    .filter(Boolean)
                    .join(', ')}
                  onPointerDown={(e) => handlers.pointerDown(key, e)}
                  onPointerEnter={() => handlers.pointerEnter(key)}
                  onClick={() => handlers.click(key)}
                >
                  <span className="day__num">{dayOf(key)}</span>
                  {holiday && hidden.length === 0 && (
                    <span className="day__holiday" aria-hidden="true">
                      {holiday}
                    </span>
                  )}
                  {hidden.length > 0 && (
                    <span className="day__more" aria-hidden="true">
                      {hidden.slice(0, 3).map((e) => (
                        <i
                          key={`${e.id}-${e.start_date}`}
                          style={{
                            background:
                              (e.category_id && catById.get(e.category_id)?.color) ||
                              NO_CATEGORY_COLOR,
                          }}
                        />
                      ))}
                      {hidden.length > 3 && `+${hidden.length - 3}`}
                    </span>
                  )}
                </button>
              )
            })}
            {layouts[w].segments.map((seg) => (
              <Bar
                key={`${seg.event.id}-${seg.event.start_date}`}
                seg={seg}
                geometry={geometry}
                category={seg.event.category_id ? catById.get(seg.event.category_id) : undefined}
                person={seg.event.person_id ? userById.get(seg.event.person_id) : undefined}
                onOpen={onOpenEvent}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  )
})

function Bar({
  seg,
  geometry,
  category,
  person,
  onOpen,
}: {
  seg: Segment
  geometry: Geometry
  category?: Category
  person?: User
  onOpen: (id: number) => void
}) {
  const { event, startCol, endCol, lane, continuesBefore, continuesAfter } = seg
  const color = category?.color ?? NO_CATEGORY_COLOR
  const insetL = continuesBefore ? 0 : 2
  const insetR = continuesAfter ? 0 : 2
  const showTime = geometry === MONTH_GEOMETRY && event.start_time && !continuesBefore
  const style: CSSProperties = {
    left: `calc(${startCol} * 100% / 7 + ${insetL}px)`,
    width: `calc(${endCol - startCol + 1} * 100% / 7 - ${insetL + insetR}px)`,
    top: geometry.dayNum + lane * geometry.lane,
    height: geometry.bar,
    background: color,
    color: readableText(color),
  }
  const who = person ? ` · ${person.display_name}` : ''
  return (
    <button
      type="button"
      className={cls('bar', continuesBefore && 'bar--before', continuesAfter && 'bar--after')}
      style={style}
      tabIndex={-1}
      aria-hidden="true"
      title={`${event.title} · ${formatRange(event.start_date, event.end_date)}${who}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onOpen(event.id)
      }}
    >
      {person && (
        <span className="bar__who" style={{ background: person.color }}>
          {person.display_name[0]}
        </span>
      )}
      {showTime && <span className="bar__time">{formatTime(event.start_time)}</span>}
      <span className="bar__title">{event.title}</span>
    </button>
  )
}
