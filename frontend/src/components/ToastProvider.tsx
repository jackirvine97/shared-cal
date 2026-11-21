import { type ReactNode, useCallback, useState } from 'react'

import { type ShowToast, type ToastAction, ToastContext } from '../lib/toast'

interface Toast {
  id: number
  message: string
  action?: ToastAction
}

let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const show = useCallback<ShowToast>(
    (message, action) => {
      const id = nextId++
      setToasts((t) => [...t.slice(-2), { id, message, action }])
      // Toasts with a button stay long enough to actually press it.
      setTimeout(() => dismiss(id), action ? 8000 : 2800)
    },
    [dismiss],
  )

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="toast__action"
                onClick={() => {
                  dismiss(t.id)
                  t.action!.onClick()
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
