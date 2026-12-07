import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { api } from '../lib/api'
import { keys } from '../lib/queries'
import type { User } from '../lib/types'
import { Icon } from './Icon'

export function UserMenu({ me, onOpenSettings }: { me: User; onOpenSettings?: () => void }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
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
    setOpen(false)
    try {
      await api.logout()
    } catch {
      // Even if the server is unreachable, forget the session locally.
    }
    // Flip to "signed out" first: the sign-in gate is watching the `me` query, so it must be
    // updated in place, not wiped. Then drop everything else that was cached for this user.
    qc.setQueryData(keys.me, null)
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] })
    window.history.replaceState(null, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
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
          {onOpenSettings && (
            <button
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={() => {
                setOpen(false)
                onOpenSettings()
              }}
            >
              <Icon name="settings" size={16} /> Settings
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            onClick={() => void signOut()}
          >
            <Icon name="log-out" size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}
