import { cls } from '../lib/cls'
import { NO_CATEGORY_COLOR, OTHER_LABEL } from '../lib/colors'
import type { Category, Filters, User } from '../lib/types'
import { Icon } from './Icon'
import { UserMenu } from './UserMenu'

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
  onOpenSettings: () => void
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
  onOpenSettings,
  busy,
}: Props) {
  const toggleCategory = (id: number) =>
    onFilters({
      ...filters,
      hidden: filters.hidden.includes(id)
        ? filters.hidden.filter((h) => h !== id)
        : [...filters.hidden, id],
    })

  const chips = [
    ...categories.map((c) => ({ id: c.id, name: c.name, color: c.color })),
    { id: 0, name: OTHER_LABEL, color: NO_CATEGORY_COLOR },
  ]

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
        {chips.map((c) => {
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
          className="chip chip--edit"
          onClick={onOpenSettings}
          title="Edit categories and colours"
        >
          <Icon name="pencil" size={13} />
          Edit
        </button>
      </div>

      <div className="topbar__actions">
        <div className="segmented segmented--sm" role="radiogroup" aria-label="Whose plans">
          {[
            { id: 'all' as const, name: 'All' },
            ...users.map((u) => ({ id: u.id, name: u.display_name })),
          ].map((opt) => (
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
          ))}
        </div>
        <button
          type="button"
          className="btn btn--primary topbar__new"
          onClick={onNew}
          title="New plan (N)"
        >
          <Icon name="plus" /> New
        </button>
        <UserMenu me={me} onOpenSettings={onOpenSettings} />
      </div>
    </header>
  )
}
