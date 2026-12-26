import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type CSSProperties, type FormEvent, useState } from 'react'

import { api, errorMessage } from '../../lib/api'
import { cls } from '../../lib/cls'
import { NO_CATEGORY_COLOR, OTHER_LABEL, PALETTE } from '../../lib/colors'
import { invalidatePlans, keys } from '../../lib/queries'
import type { Category, CategoryDeleted } from '../../lib/types'
import { Icon } from '../Icon'
import { ColorPicker } from './ColorPicker'

const plans = (n: number) => `${n} plan${n === 1 ? '' : 's'}`

interface Props {
  categories: Category[]
  otherCount: number
  onDeleted: (category: Category, result: CategoryDeleted) => void
}

export function CategorySettings({ categories, otherCount, onDeleted }: Props) {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const reorder = useMutation({
    mutationFn: (ids: number[]) => api.reorderCategories(ids),
    // Move it on screen straight away; the server's answer replaces this.
    onMutate: (ids) => {
      const byId = new Map(categories.map((c) => [c.id, c]))
      qc.setQueryData(
        keys.categories,
        ids.map((id) => byId.get(id)!),
      )
    },
    onSuccess: (fresh) => qc.setQueryData(keys.categories, fresh),
    onError: (err) => {
      setError(errorMessage(err))
      void qc.invalidateQueries({ queryKey: keys.categories })
    },
  })

  function move(index: number, delta: -1 | 1) {
    const ids = categories.map((c) => c.id)
    ;[ids[index], ids[index + delta]] = [ids[index + delta], ids[index]]
    reorder.mutate(ids)
  }

  return (
    <section className="settings-card" aria-labelledby="categories-title">
      <header className="settings-card__header">
        <h2 id="categories-title">Categories</h2>
        <p className="muted">
          The colours on your planner. This order is the order of the filter chips.
        </p>
      </header>

      <ul className="cat-list">
        {categories.map((c, i) => (
          <CategoryRow
            key={c.id}
            category={c}
            others={categories.filter((o) => o.id !== c.id)}
            isFirst={i === 0}
            isLast={i === categories.length - 1}
            onMove={(delta) => move(i, delta)}
            onDeleted={onDeleted}
            onError={setError}
          />
        ))}
        <li className="cat-row cat-row--fixed">
          <div className="cat-row__main">
            <span className="cat-row__swatch" style={{ background: NO_CATEGORY_COLOR }} />
            <span className="cat-row__name">{OTHER_LABEL}</span>
            <span className="cat-row__count">{otherCount ? plans(otherCount) : 'Empty'}</span>
            <span className="cat-row__note">Built in — anything without a category</span>
          </div>
        </li>
      </ul>

      <NewCategory categories={categories} onError={setError} />

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

interface RowProps {
  category: Category
  others: Category[]
  isFirst: boolean
  isLast: boolean
  onMove: (delta: -1 | 1) => void
  onDeleted: Props['onDeleted']
  onError: (message: string) => void
}

function CategoryRow({ category, others, isFirst, isLast, onMove, onDeleted, onError }: RowProps) {
  const qc = useQueryClient()
  const [name, setName] = useState(category.name)
  const [picking, setPicking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [moveTo, setMoveTo] = useState<number | null>(null)
  const count = category.event_count

  const update = useMutation({
    mutationFn: (patch: { name?: string; color?: string }) =>
      api.updateCategory(category.id, patch),
    onSuccess: () => invalidatePlans(qc),
    onError: (err) => {
      setName(category.name)
      onError(errorMessage(err))
    },
  })

  const remove = useMutation({
    mutationFn: () => api.deleteCategory(category.id, count ? moveTo : null),
    onSuccess: async (result) => {
      await invalidatePlans(qc)
      onDeleted(category, result)
    },
    onError: (err) => onError(errorMessage(err)),
  })

  function saveName() {
    const trimmed = name.trim()
    if (!trimmed) setName(category.name)
    else if (trimmed !== category.name) update.mutate({ name: trimmed })
  }

  const target = moveTo === null ? null : others.find((o) => o.id === moveTo)

  return (
    <li className={cls('cat-row', confirming && 'cat-row--confirming')}>
      <div className="cat-row__main">
        <button
          type="button"
          className="cat-row__swatch"
          style={{ background: category.color }}
          onClick={() => setPicking((p) => !p)}
          aria-label={`Change colour of ${category.name}`}
          aria-expanded={picking}
        />
        <input
          className="input input--quiet cat-row__input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setName(category.name)
              e.currentTarget.blur()
            }
          }}
          aria-label="Category name"
          maxLength={50}
        />
        <span className="cat-row__count">{count ? plans(count) : 'Unused'}</span>
        <div className="cat-row__tools">
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={() => onMove(-1)}
            disabled={isFirst}
            aria-label={`Move ${category.name} up`}
          >
            <Icon name="chevron-up" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={() => onMove(1)}
            disabled={isLast}
            aria-label={`Move ${category.name} down`}
          >
            <Icon name="chevron-down" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm icon-btn--danger"
            onClick={() => setConfirming(true)}
            aria-label={`Delete ${category.name}`}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>

      {picking && (
        <ColorPicker
          value={category.color}
          onPick={(color) => {
            update.mutate({ color })
            setPicking(false)
          }}
        />
      )}

      {confirming && (
        <div className="cat-delete" role="alertdialog" aria-label={`Delete ${category.name}`}>
          {count > 0 ? (
            <>
              <p className="cat-delete__warn">
                <Icon name="alert" size={16} />
                <span>
                  <strong>{plans(count)}</strong> {count === 1 ? 'uses' : 'use'}{' '}
                  <strong>{category.name}</strong>. Where should {count === 1 ? 'it' : 'they'} go?
                </span>
              </p>
              <div className="cat-picker">
                {[{ id: null, name: OTHER_LABEL, color: NO_CATEGORY_COLOR }, ...others].map((o) => (
                  <button
                    key={o.id ?? 'other'}
                    type="button"
                    className={cls(
                      'cat-option cat-option--sm',
                      moveTo === o.id && 'cat-option--on',
                    )}
                    style={{ '--c': o.color } as CSSProperties}
                    aria-pressed={moveTo === o.id}
                    onClick={() => setMoveTo(o.id)}
                  >
                    <span className="cat-option__dot" />
                    {o.name}
                  </button>
                ))}
              </div>
              <p className="hint">
                {target
                  ? `They’ll become ${target.name}.`
                  : `They’ll turn grey as “${OTHER_LABEL}” — you can re-tag them below.`}
              </p>
            </>
          ) : (
            <p className="cat-delete__warn">
              Nothing uses <strong>{category.name}</strong>, so it’s safe to delete.
            </p>
          )}
          <div className="cat-delete__actions">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setConfirming(false)
                setMoveTo(null)
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--sm btn--danger-on"
              onClick={() => remove.mutate()}
              disabled={remove.isPending}
            >
              {remove.isPending
                ? 'Deleting…'
                : count
                  ? `Delete & move ${plans(count)}`
                  : `Delete ${category.name}`}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function NewCategory({
  categories,
  onError,
}: {
  categories: Category[]
  onError: (message: string) => void
}) {
  const qc = useQueryClient()
  const used = new Set(categories.map((c) => c.color))
  const [name, setName] = useState('')
  const [color, setColor] = useState(PALETTE.find((c) => !used.has(c)) ?? PALETTE[0])

  const create = useMutation({
    mutationFn: () => api.createCategory({ name: name.trim(), color }),
    onSuccess: async () => {
      setName('')
      await qc.invalidateQueries({ queryKey: keys.categories })
      const nowUsed = new Set([...used, color])
      setColor(PALETTE.find((c) => !nowUsed.has(c)) ?? PALETTE[0])
    },
    onError: (err) => onError(errorMessage(err)),
  })

  function add(e: FormEvent) {
    e.preventDefault()
    if (name.trim()) create.mutate()
  }

  return (
    <form className="cat-new" onSubmit={add}>
      <span className="field__label">Add a category</span>
      <div className="cat-row__main">
        <span className="cat-row__swatch" style={{ background: color }} />
        <input
          className="input"
          placeholder="e.g. Gigs, Football, Garden"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={50}
        />
        <button className="btn btn--primary btn--sm" disabled={!name.trim() || create.isPending}>
          Add
        </button>
      </div>
      <ColorPicker value={color} onPick={setColor} />
    </form>
  )
}
