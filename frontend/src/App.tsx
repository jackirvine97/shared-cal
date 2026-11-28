import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { Login } from './components/Login'
import { Planner } from './components/Planner'
import { SettingsPage } from './components/settings/SettingsPage'
import { ToastProvider } from './components/ToastProvider'
import { ApiError, errorMessage, isUnauthorized } from './lib/api'
import { todayKey } from './lib/dates'
import { keys, useEnv, useMe } from './lib/queries'
import { goBackOr, useRoute } from './lib/route'

// Any request that comes back 401 (e.g. the session expired) drops you back to the sign-in page.
const onError = (err: unknown) => {
  if (isUnauthorized(err)) queryClient.setQueryData(keys.me, null)
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
})

/** Today's date, refreshed when the tab comes back into view (e.g. the next morning). */
function useToday() {
  const [today, setToday] = useState(todayKey)
  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && setToday(todayKey())
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  return today
}

function Gate() {
  const me = useMe()
  const today = useToday()
  const { path, navigate } = useRoute()

  if (me.isPending) return <div className="splash" aria-busy="true" />
  if (me.isError) {
    return (
      <div className="splash">
        <p>{errorMessage(me.error)}</p>
        <button type="button" className="btn" onClick={() => void me.refetch()}>
          Try again
        </button>
      </div>
    )
  }
  if (me.data === null) return <Login />
  if (path.startsWith('/settings')) {
    return <SettingsPage me={me.data} onBack={() => goBackOr(navigate, '/')} />
  }
  return (
    <Planner
      me={me.data}
      today={today}
      onOpenSettings={() => navigate(`/settings${window.location.search}`)}
    />
  )
}

function EnvBanner() {
  const env = useEnv().data
  if (!env || env === 'prd') return null
  return (
    <div className="env-banner">
      <span>{env}</span>
    </div>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Gate />
      </ToastProvider>
      <EnvBanner />
    </QueryClientProvider>
  )
}
