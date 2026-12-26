import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type CSSProperties, useState } from 'react'

import { api, errorMessage } from '../../lib/api'
import { cls } from '../../lib/cls'
import { OTHER_LABEL } from '../../lib/colors'
import { formatRange, yearOf } from '../../lib/dates'
import { invalidatePlans } from '../../lib/queries'
import { useToast } from '../../lib/toast'
import type { CalEvent, Category } from '../../lib/types'
import { Icon } from '../Icon'

export interface RecentlyMoved {
  ids: Set<number>
  from: string
}

interface Props {
  events: CalEvent[]
  loading: boolean
  categories: Category[]
  recentlyMoved: RecentlyMoved | null
}

const when = (e: CalEvent) =>
  yearOf(e.start_date) === yearOf(e.end_date)
    ? `${formatRange(e.start_date, e.end_date)} ${yearOf(e.start_date)}`
    : formatRange(e.start_date, e.end_date)

export function RetagList({ events, loading, categories, recentlyMoved }: Props) {
  const qc = useQueryClient()
  const toast = useToast()
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)

  // Only count selections that are still in the queue (others may have been re-tagged elsewhere).
  const picked = events.filter((e) => selected.has(e.id)).map((e) => e.id)
  const allPicked = events.length > 0 && picked.length === events.length

  const retag = useMutation({
    mutationFn: ({ ids, category }: { ids: number[]; category: Category }) =>
      api.retag(ids, category.id),
    onSuccess: async (_res, { ids, category }) => {
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))))
      await invalidatePlans(qc)
      toast(
        ids.length === 1
          ? `Moved to ${category.name}`
          : `Moved ${ids.length} plans to ${category.name}`,
      )
    },
    onError: (err) => setError(errorMessage(err)),
  })

  function toggle(id: number) {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <section className="settings-card" id="retag" aria-labelledby="retag-title">
      <header className="settings-card__header">
        <h2 id="retag-title">
          Needs a category
          {events.length > 0 && <span className="count-pill">{events.length}</span>}
        </h2>
        <p className="muted">
          Plans in “{OTHER_LABEL}”. Tap a colour to file one, or tick a few and move them together.
        </p>
      </header>

      {loading ? null : events.length === 0 ? (
        <p className="retag-empty">
          <Icon name="check" size={18} /> Everything has a category.
        </p>
      ) : (
        <>
          <label className="check retag-all">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() => setSelected(allPicked ? new Set() : new Set(events.map((e) => e.id)))}
            />
            Select all
          </label>

          <ul className="retag-list">
            {events.map((e) => (
              <li
                key={e.id}
                className={cls(
                  'retag-row',
                  selected.has(e.id) && 'retag-row--selected',
                  recentlyMoved?.ids.has(e.id) && 'retag-row--recent',
                )}
              >
                <input
                  type="checkbox"
                  className="retag-row__check"
                  checked={selected.has(e.id)}
                  onChange={() => toggle(e.id)}
                  aria-label={`Select ${e.title}`}
                />
                <div className="retag-row__text">
                  <strong>{e.title}</strong>
                  <span className="muted">
                    {when(e)}
                    {recentlyMoved?.ids.has(e.id) && (
                      <span className="was-tag">was {recentlyMoved.from}</span>
                    )}
                  </span>
                </div>
                <div
                  className="retag-row__chips"
                  role="group"
                  aria-label={`Category for ${e.title}`}
                >
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="cat-option cat-option--sm"
                      style={{ '--c': c.color } as CSSProperties}
                      onClick={() => retag.mutate({ ids: [e.id], category: c })}
                      disabled={retag.isPending}
                    >
                      <span className="cat-option__dot" />
                      {c.name}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>

          {picked.length > 0 && (
            <div className="bulk-bar" role="region" aria-label="Move selected plans">
              <span className="bulk-bar__label">
                Move <strong>{picked.length}</strong> to
              </span>
              <div className="cat-picker">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="cat-option cat-option--sm"
                    style={{ '--c': c.color } as CSSProperties}
                    onClick={() => retag.mutate({ ids: picked, category: c })}
                    disabled={retag.isPending}
                  >
                    <span className="cat-option__dot" />
                    {c.name}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setSelected(new Set())}
              >
                Clear
              </button>
            </div>
          )}
        </>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
