import { NO_CATEGORY_COLOR, OTHER_LABEL } from '../lib/colors'
import { formatDayMonthYear, formatRange, formatTime, formatWeekday } from '../lib/dates'
import { eventsOnDay } from '../lib/layout'
import type { CalEvent, Category, DateKey, User } from '../lib/types'
import { Icon } from './Icon'
import { SheetHeader } from './Sheet'

interface Props {
  day: DateKey
  events: CalEvent[]
  catById: Map<number, Category>
  userById: Map<number, User>
  onOpenEvent: (id: number) => void
  onAdd: () => void
  onPlanRange: () => void
  onClose: () => void
}

export function DayPanel({
  day,
  events,
  catById,
  userById,
  onOpenEvent,
  onAdd,
  onPlanRange,
  onClose,
}: Props) {
  const items = eventsOnDay(events, day)

  return (
    <>
      <SheetHeader eyebrow={formatWeekday(day)} title={formatDayMonthYear(day)} onClose={onClose} />

      {items.length === 0 ? (
        <p className="empty">Nothing planned yet.</p>
      ) : (
        <ul className="day-list">
          {items.map((e) => {
            const cat = e.category_id ? catById.get(e.category_id) : undefined
            const person = e.person_id ? userById.get(e.person_id) : undefined
            const when =
              e.start_date === e.end_date
                ? e.start_time
                  ? `${formatTime(e.start_time)}${e.end_time ? `–${formatTime(e.end_time)}` : ''}`
                  : 'All day'
                : formatRange(e.start_date, e.end_date)
            return (
              <li key={e.id}>
                <button type="button" className="day-item" onClick={() => onOpenEvent(e.id)}>
                  <span
                    className="day-item__swatch"
                    style={{ background: cat?.color ?? NO_CATEGORY_COLOR }}
                  />
                  <span className="day-item__text">
                    <strong>{e.title}</strong>
                    <span className="muted">
                      {[when, cat?.name ?? OTHER_LABEL, person ? person.display_name : 'Both of us']
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  {e.attachments.length > 0 && (
                    <span className="day-item__files" title={`${e.attachments.length} files`}>
                      <Icon name="paperclip" size={14} />
                      {e.attachments.length}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="sheet__actions">
        <button type="button" className="btn btn--primary" onClick={onAdd}>
          <Icon name="plus" /> Add to this day
        </button>
        <button type="button" className="btn" onClick={onPlanRange}>
          <Icon name="arrow" /> Plan several days
        </button>
      </div>
    </>
  )
}
