import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from 'react'

import { type Geometry, lanesForHeight } from './layout'

/** useState that remembers its value in localStorage (best effort: private mode etc. just forget). */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // storage unavailable; nothing to do
    }
  }, [key, value])
  return [value, setValue] as const
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore
  }
}

/** The planner year, mirrored into ?year= so refreshes and shared links keep it. */
export function useYearParam(): [number, (year: number) => void] {
  const [year, setYearState] = useState(() => {
    const fromUrl = Number(new URLSearchParams(window.location.search).get('year'))
    return fromUrl >= 1970 && fromUrl <= 2200 ? fromUrl : new Date().getFullYear()
  })
  const setYear = useCallback((next: number) => {
    setYearState(next)
    const url = new URL(window.location.href)
    if (next === new Date().getFullYear()) url.searchParams.delete('year')
    else url.searchParams.set('year', String(next))
    window.history.replaceState(null, '', url)
  }, [])
  return [year, setYear]
}

/** How many event lanes fit in the grid's week rows; re-measured whenever the layout resizes. */
export function useLaneCount(
  gridRef: RefObject<HTMLElement | null>,
  geometry: Geometry,
  remeasureOn: unknown,
): number {
  const [lanes, setLanes] = useState(2)
  useLayoutEffect(() => {
    const row = gridRef.current?.querySelector<HTMLElement>('.week')
    if (!row) return
    const observer = new ResizeObserver(([entry]) => {
      setLanes(lanesForHeight(entry.contentRect.height, geometry))
    })
    observer.observe(row)
    return () => observer.disconnect()
  }, [gridRef, geometry, remeasureOn])
  return lanes
}

/** True when the user is typing somewhere, so single-key shortcuts should stand down. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}
