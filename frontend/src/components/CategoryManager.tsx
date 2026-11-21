import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'

import { api, errorMessage } from '../lib/api'
import { cls } from '../lib/cls'
import { PALETTE } from '../lib/colors'
import { keys } from '../lib/queries'
import type { Category } from '../lib/types'
import { Icon } from './Icon'
import { SheetHeader } from './Sheet'

function ColorPicker({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return (
    <div className="palette">
      {PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          className={cls('palette__swatch', c === value.toLowerCase() && 'palette__swatch--on')}
          style={{ background: c }}
          onClick={() => onPick(c)}
          aria-label={`Use ${c}`}
        />
      ))}
      <label className="palette__custom" title="Pick any colour">
        <input type="color" value={value} onChange={(e) => onPick(e.target.value)} />
        <Icon name="palette" size={16} />
      </label>
    </div>
  )
}

function CategoryRow({ category, onError }: { category: Category; onError: (m: string) => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(category.name)
  const [picking, setPicking] = useState(false)
  const invalidate = () => qc.invalidateQueries({ queryKey: keys.categories })

  const update = useMutation({
    mutationFn: (patch: Partial<Category>) => api.updateCategory(category.id, patch),
    onSuccess: invalidate,
    onError: (err) => {
      setName(category.name)
      onError(errorMessage(err))
    },
  })
  const remove = useMutation({
    mutationFn: () => api.deleteCategory(category.id),
    onSuccess: () => {
      void invalidate()
      void qc.invalidateQueries({ queryKey: keys.events })
    },
    onError: (err) => onError(errorMessage(err)),
  })

  function saveName() {
    const trimmed = name.trim()
    if (!trimmed) setName(category.name)
    else if (trimmed !== category.name) update.mutate({ name: trimmed })
  }

  return (
    <li className="cat-row">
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
          className="input input--quiet"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Category name"
          maxLength={50}
        />
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          aria-label={`Delete ${category.name}`}
          onClick={() => {
            if (
              window.confirm(
                `Delete “${category.name}”? Anything using it keeps its details but turns grey.`,
              )
            )
              remove.mutate()
          }}
        >
          <Icon name="trash" size={16} />
        </button>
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
    </li>
  )
}

export function CategoryManager({
  categories,
  onClose,
}: {
  categories: Category[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const usedColors = new Set(categories.map((c) => c.color))
  const [color, setColor] = useState(PALETTE.find((c) => !usedColors.has(c)) ?? PALETTE[0])

  const create = useMutation({
    mutationFn: () => api.createCategory({ name: name.trim(), color }),
    onSuccess: () => {
      setName('')
      void qc.invalidateQueries({ queryKey: keys.categories })
    },
    onError: (err) => setError(errorMessage(err)),
  })

  function add(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (name.trim()) create.mutate()
  }

  return (
    <>
      <SheetHeader eyebrow="Colour coding" title="Categories" onClose={onClose} />
      <p className="muted sheet__intro">
        Each category gets a colour on the planner. Tap a swatch to change it.
      </p>
      <ul className="cat-list">
        {categories.map((c) => (
          <CategoryRow key={c.id} category={c} onError={setError} />
        ))}
      </ul>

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
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
