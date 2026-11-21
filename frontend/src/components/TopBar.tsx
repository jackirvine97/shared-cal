import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { api } from '../lib/api'
import { cls } from '../lib/cls'
import { NO_CATEGORY_COLOR } from '../lib/colors'
import { keys } from '../lib/queries'
import type { Category, Filters, User } from '../lib/types'
import { Icon } from './Icon'

interface Props {
  year: number
  thisYear: number
  onYear: (year: number) => void
  me: User
  users: User[]
  categories: Category[]
  filters: Filters
  onFilters: (f: Filters) => void
  onNew: () => void
  onManageCategories: () => void
  busy: boolean
}

export function TopBar({
  year,
  thisYear,
  onYear,
  me,
  users,
  categories,
  filters,
  onFilters,
  onNew,
  onManageCategories,
  busy,
}: Props) {
  const toggleCategory = (id: number) =>
    onFilters({
      ...filters,
      hidden: filters.hidden.includes(id)
        ? filters.hidden.filter((h) => h !== id)
        : [...filters.hidden, id],
    })

  return (
    <header className="topbar">
      <div className="topbar__year">
        <button
          type="button"
          className="icon-btn"
          onClick={() => onYear(year - 1)}
          aria-label={`Go to ${year - 1}`}
          title="Previous year (←)"
        >
          <Icon name="chevron-left" />
        </button>
        <h1 className={cls('year-title', busy && 'year-title--busy')}>{year}</h1>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onYear(year + 1)}
          aria-label={`Go to ${year + 1}`}
          title="Next year (→)"
        >
          <Icon name="chevron-right" />
        </button>
        {year !== thisYear && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onYear(thisYear)}>
            Back to {thisYear}
          </button>
        )}
      </div>

      <div className="topbar__filters" role="group" aria-label="Show categories">
        {categories.map((c) => {
          const on = !filters.hidden.includes(c.id)
          return (
            <button
              key={c.id}
              type="button"
              className={cls('chip', !on && 'chip--off')}
              aria-pressed={on}
              onClick={() => toggleCategory(c.id)}
            >
              <span className="chip__dot" style={{ background: c.color }} />
              {c.name}
            </button>
          )
        })}
        <button
          type="button"
          className={cls('chip', filters.hidden.includes(0) && 'chip--off')}
          aria-pressed={!filters.hidden.includes(0)}
          onClick={() => toggleCategory(0)}
        >
          <span className="chip__dot" style={{ background: NO_CATEGORY_COLOR }} />
          Other
        </button>
        <button type="button" className="chip chip--edit" onClick={onManageCategories}>
          <Icon name="pencil" size={13} />
          Edit
        </button>
      </div>

      <div className="topbar__actions">
        <div className="segmented segmented--sm" role="radiogroup" aria-label="Whose plans">
          {[{ id: 'all' as const, name: 'All' }, ...users.map((u) => ({ id: u.id, name: u.display_name }))].map(
            (opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={filters.person === opt.id}
                className={cls('segmented__opt', filters.person === opt.id && 'segmented__opt--on')}
                onClick={() => onFilters({ ...filters, person: opt.id })}
              >
                {opt.name}
              </button>
            ),
          )}
        </div>
        <button
          type="button"
          className="btn btn--primary topbar__new"
          onClick={onNew}
          title="New plan (N)"
        >
          <Icon name="plus" /> New
        </button>
        <UserMenu me={me} onManageCategories={onManageCategories} />
      </div>
    </header>
  )
}

function UserMenu({ me, onManageCategories }: { me: User; onManageCategories: () => void }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node))
        setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  async function signOut() {
    try {
      await api.logout()
    } finally {
      qc.clear()
      qc.setQueryData(keys.me, null)
    }
  }

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="avatar"
        style={{ background: me.color }}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Signed in as ${me.display_name}`}
      >
        {me.display_name[0]}
      </button>
      {open && (
        <div className="menu__pop" role="menu">
          <p className="menu__who">
            Signed in as <strong>{me.display_name}</strong>
          </p>
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            onClick={() => {
              setOpen(false)
              onManageCategories()
            }}
          >
            <Icon name="palette" size={16} /> Categories &amp; colours
          </button>
          <button type="button" role="menuitem" className="menu__item" onClick={() => void signOut()}>
            <Icon name="log-out" size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}
