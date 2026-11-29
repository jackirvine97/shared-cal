import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'

import { Icon } from './Icon'

interface Props {
  open: boolean
  onClose: () => void
  label: string
  children: ReactNode
}

/**
 * Side drawer on wide screens, bottom sheet on phones. Built on <dialog> so focus trapping,
 * Escape-to-close and the backdrop come from the browser.
 */
export function Sheet({ open, onClose, label, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    const view = window.visualViewport
    if (!open || !dialog || !view) return
    const fit = () => {
      dialog.style.setProperty('--view-top', `${view.offsetTop}px`)
      dialog.style.setProperty('--view-height', `${view.height}px`)
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
    }
  }, [open])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  // The browser focuses the first button (usually ✕) on open, which looks odd. Focus the field
  // marked data-autofocus instead, else the panel itself. Re-runs when the panel's content changes.
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const target =
      dialog.querySelector<HTMLElement>('[data-autofocus]') ??
      dialog.querySelector<HTMLElement>('.sheet__body')
    target?.focus({ preventScroll: true })
  }, [open, label])

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="sheet__grip" aria-hidden="true" />
      <div className="sheet__body" tabIndex={-1}>
        {open && children}
      </div>
    </dialog>
  )
}

export function SheetHeader({
  eyebrow,
  title,
  onClose,
  onBack,
}: {
  eyebrow?: string
  title: ReactNode
  onClose: () => void
  onBack?: () => void
}) {
  return (
    <header className="sheet__header">
      {onBack && (
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
          <Icon name="back" />
        </button>
      )}
      <div className="sheet__titles">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 className="sheet__title">{title}</h2>
      </div>
      <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
        <Icon name="x" />
      </button>
    </header>
  )
}
