import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'

import { api, errorMessage } from '../lib/api'
import { MONTH_COLORS } from '../lib/colors'
import { keys } from '../lib/queries'

export function Login() {
  const qc = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const login = useMutation({
    mutationFn: () => api.login(username, password),
    onSuccess: (user) => qc.setQueryData(keys.me, user),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (username && password) login.mutate()
  }

  return (
    <main className="login">
      <div className="login__card">
        <div className="login__months" aria-hidden="true">
          {MONTH_COLORS.map((c, i) => (
            <span key={i} style={{ background: c }} />
          ))}
        </div>
        <h1 className="login__title">Our year</h1>
        <p className="login__subtitle">Jack &amp; Liv’s planner</p>

        <form className="login__form" onSubmit={submit}>
          <label className="field">
            <span className="field__label">Name</span>
            <input
              className="input"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
              required
            />
          </label>
          <label className="field">
            <span className="field__label">Password</span>
            <input
              className="input"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {login.isError && (
            <p className="form-error" role="alert">
              {errorMessage(login.error)}
            </p>
          )}
          <button className="btn btn--primary btn--block" disabled={login.isPending}>
            {login.isPending ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  )
}
