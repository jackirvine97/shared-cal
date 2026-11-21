import { useCallback, useEffect, useState } from 'react'

/**
 * Two pages don't justify a router library: the path lives in history, and navigate() pushes.
 * CloudFront (and Vite in dev) serve index.html for any path, so /settings can be bookmarked.
 */
export function useRoute() {
  const [path, setPath] = useState(window.location.pathname)

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((to: string) => {
    const url = new URL(to, window.location.href)
    window.history.pushState({ from: window.location.pathname }, '', url)
    setPath(url.pathname)
    if (!url.hash) window.scrollTo(0, 0)
  }, [])

  return { path, navigate }
}

/** Go back if we came from inside the app (keeps ?year=), else go to the planner. */
export function goBackOr(navigate: (to: string) => void, fallback: string) {
  if ((window.history.state as { from?: string } | null)?.from !== undefined) window.history.back()
  else navigate(fallback)
}
