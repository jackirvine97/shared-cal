import { type CSSProperties, type FormEvent, type KeyboardEvent, useState } from 'react'

import { errorMessage } from '../lib/api'
import { cls } from '../lib/cls'
import { NO_CATEGORY_COLOR, OTHER_LABEL } from '../lib/colors'
import { addDays, addYears, diffDays, durationLabel, formatTime } from '../lib/dates'
import { readStored, writeStored } from '../lib/hooks'
import { useEventMutations } from '../lib/queries'
import { useToast } from '../lib/toast'
import type { CalEvent, Category, DateKey, EventInput, User } from '../lib/types'
import { Icon } from './Icon'

const LAST_CATEGORY_KEY = 'shared-cal:last-category'

/** Saving a later year's copy of a yearly plan changes the plan itself, which starts years earlier. */
function patchFor(event: CalEvent, body: EventInput): Partial<EventInput> {
  const years = event.year_offset
  if (!years) return body
  const { start_date, end_date, ...rest } = body
  if (start_date === event.start_date && end_date === event.end_date) return rest
  return { ...rest, start_date: addYears(start_date, -years), end_date: addYears(end_date, -years) }
}

interface Props {
  /** Present when editing; absent when creating. */
  event?: CalEvent
  defaults?: { start: DateKey; end: DateKey }
  categories: Category[]
  users: User[]
  userById: Map<number, User>
  onDone: () => void
  onBack?: () => void
}

export function EventEditor({
  event,
  defaults,
  categories,
  users,
  userById,
  onDone,
  onBack,
}: Props) {
  const isNew = !event
  const toast = useToast()
  const { create, update, remove } = useEventMutations()

  const [title, setTitle] = useState(event?.title ?? '')
  const [start, setStart] = useState<DateKey>(event?.start_date ?? defaults!.start)
  const [end, setEnd] = useState<DateKey>(event?.end_date ?? defaults!.end)
  const [hasTimes, setHasTimes] = useState(Boolean(event?.start_time))
  const [startTime, setStartTime] = useState(formatTime(event?.start_time ?? null) || '09:00')
  const [endTime, setEndTime] = useState(formatTime(event?.end_time ?? null) || '10:00')
  const [categoryId, setCategoryId] = useState<number | null>(() => {
    if (event) return event.category_id
    const last = readStored<number | null>(LAST_CATEGORY_KEY, null)
    return categories.some((c) => c.id === last) ? last : (categories[0]?.id ?? null)
  })
  const [personId, setPersonId] = useState<number | null>(event?.person_id ?? null)
  const [repeats, setRepeats] = useState(event?.repeats_yearly ?? false)
  const [notes, setNotes] = useState(event?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [saving, setSaving] = useState(false)

  // Moving the start date keeps the length of the plan, so a week away stays a week away.
  function changeStart(value: string) {
    if (!value) return
    const length = Math.max(0, diffDays(start, end))
    setStart(value)
    setEnd(addDays(value, length))
  }

  function changeEnd(value: string) {
    if (!value) return
    setEnd(value < start ? start : value)
  }

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Give it a name')
      return
    }
    const body: EventInput = {
      title: trimmed,
      notes: notes.trim() || null,
      start_date: start,
      end_date: end,
      start_time: hasTimes ? startTime || null : null,
      end_time: hasTimes ? endTime || null : null,
      category_id: categoryId,
      person_id: personId,
      repeats_yearly: repeats,
    }
    setSaving(true)
    setError(null)
    try {
      if (isNew) {
        const created = await create.mutateAsync(body)
        writeStored(LAST_CATEGORY_KEY, categoryId)
        toast(`Added “${created.title}”`)
      } else {
        await update.mutateAsync({ id: event.id, patch: patchFor(event, body) })
        toast('Saved')
      }
      onDone()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  async function destroy() {
    if (!event) return
    if (!confirmingDelete) {
      setConfirmingDelete(true)
      setTimeout(() => setConfirmingDelete(false), 4000)
      return
    }
    try {
      await remove.mutateAsync(event.id)
      toast(`Deleted “${event.title}”`)
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
  }

  const creator = event?.created_by_id ? userById.get(event.created_by_id) : undefined
  const editor = event?.updated_by_id ? userById.get(event.updated_by_id) : undefined

  return (
    <form className="editor" onSubmit={save} onKeyDown={onKeyDown}>
      <header className="sheet__header">
        {onBack && (
          <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
            <Icon name="back" />
          </button>
        )}
        <input
          className="editor__title"
          placeholder={isNew ? 'What’s the plan?' : 'Title'}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Title"
          maxLength={200}
          data-autofocus={isNew || undefined}
          enterKeyHint="done"
        />
        <button type="button" className="icon-btn" onClick={onDone} aria-label="Close">
          <Icon name="x" />
        </button>
      </header>

      <fieldset className="field">
        <legend className="field__label">Colour</legend>
        <div className="cat-picker">
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className={cls('cat-option', categoryId === c.id && 'cat-option--on')}
              style={{ '--c': c.color } as CSSProperties}
              aria-pressed={categoryId === c.id}
              onClick={() => setCategoryId(c.id)}
            >
              <span className="cat-option__dot" />
              {c.name}
            </button>
          ))}
          <button
            type="button"
            className={cls('cat-option', categoryId === null && 'cat-option--on')}
            style={{ '--c': NO_CATEGORY_COLOR } as CSSProperties}
            aria-pressed={categoryId === null}
            onClick={() => setCategoryId(null)}
          >
            <span className="cat-option__dot" />
            {OTHER_LABEL}
          </button>
        </div>
      </fieldset>

      <div className="field">
        <div className="field__label-row">
          <span className="field__label">When</span>
          <span className="hint">{durationLabel(start, end)}</span>
        </div>
        <div className="date-row">
          <label className="date-input">
            <span>From</span>
            <input
              className="input"
              type="date"
              value={start}
              onChange={(e) => changeStart(e.target.value)}
              required
            />
          </label>
          <label className="date-input">
            <span>To</span>
            <input
              className="input"
              type="date"
              value={end}
              min={start}
              onChange={(e) => changeEnd(e.target.value)}
              required
            />
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={hasTimes}
            onChange={(e) => setHasTimes(e.target.checked)}
          />
          Set a time
        </label>
        {hasTimes && (
          <div className="date-row">
            <label className="date-input">
              <span>Starts</span>
              <input
                className="input"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </label>
            <label className="date-input">
              <span>Ends</span>
              <input
                className="input"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </label>
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={repeats} onChange={(e) => setRepeats(e.target.checked)} />
          Repeats every year
        </label>
      </div>

      <fieldset className="field">
        <legend className="field__label">Who’s it for</legend>
        <div className="segmented" role="radiogroup">
          {[
            { id: null, name: 'Both of us' },
            ...users.map((u) => ({ id: u.id, name: u.display_name })),
          ].map((opt) => (
            <button
              key={opt.id ?? 'both'}
              type="button"
              role="radio"
              aria-checked={personId === opt.id}
              className={cls('segmented__opt', personId === opt.id && 'segmented__opt--on')}
              onClick={() => setPersonId(opt.id)}
            >
              {opt.name}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="field">
        <span className="field__label">Notes</span>
        <textarea
          className="input textarea"
          rows={4}
          placeholder="Details, links, booking refs…"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>

      {event && (
        <p className="editor__meta">
          Added by {creator?.display_name ?? 'someone'}
          {editor && editor.id !== creator?.id ? ` · last edited by ${editor.display_name}` : ''}
        </p>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <footer className="editor__footer">
        {!isNew && (
          <button
            type="button"
            className={cls('btn btn--ghost btn--danger', confirmingDelete && 'btn--danger-on')}
            onClick={() => void destroy()}
          >
            <Icon name="trash" size={16} />
            {confirmingDelete
              ? `Tap again to delete${event?.repeats_yearly ? ' every year' : ''}`
              : 'Delete'}
          </button>
        )}
        <span className="spacer" />
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? 'Saving…' : isNew ? 'Add to planner' : 'Save'}
        </button>
      </footer>
    </form>
  )
}
