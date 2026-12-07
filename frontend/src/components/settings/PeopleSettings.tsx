import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, errorMessage } from '../../lib/api'
import { keys } from '../../lib/queries'
import type { User } from '../../lib/types'
import { ColorPicker } from './ColorPicker'

export function PeopleSettings({ users, me }: { users: User[]; me: User }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="settings-card" aria-labelledby="people-title">
      <header className="settings-card__header">
        <h2 id="people-title">People</h2>
        <p className="muted">Names and colours used for “who’s it for” badges.</p>
      </header>
      <ul className="cat-list">
        {users.map((u) => (
          <PersonRow key={u.id} user={u} isMe={u.id === me.id} onError={setError} />
        ))}
      </ul>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

function PersonRow({
  user,
  isMe,
  onError,
}: {
  user: User
  isMe: boolean
  onError: (m: string) => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState(user.display_name)
  const [picking, setPicking] = useState(false)

  const update = useMutation({
    mutationFn: (patch: { display_name?: string; color?: string }) =>
      api.updateUser(user.id, patch),
    onSuccess: (fresh) => {
      if (isMe) qc.setQueryData(keys.me, fresh)
      void qc.invalidateQueries({ queryKey: keys.users })
    },
    onError: (err) => {
      setName(user.display_name)
      onError(errorMessage(err))
    },
  })

  function saveName() {
    const trimmed = name.trim()
    if (!trimmed) setName(user.display_name)
    else if (trimmed !== user.display_name) update.mutate({ display_name: trimmed })
  }

  return (
    <li className="cat-row">
      <div className="cat-row__main">
        <button
          type="button"
          className="avatar avatar--sm"
          style={{ background: user.color }}
          onClick={() => setPicking((p) => !p)}
          aria-label={`Change colour for ${user.display_name}`}
          aria-expanded={picking}
        >
          {user.display_name[0]}
        </button>
        <input
          className="input input--quiet cat-row__input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="Display name"
          maxLength={100}
        />
        <span className="cat-row__count">
          @{user.username}
          {isMe && ' · you'}
        </span>
      </div>
      {picking && (
        <ColorPicker
          value={user.color}
          onPick={(color) => {
            update.mutate({ color })
            setPicking(false)
          }}
        />
      )}
    </li>
  )
}
