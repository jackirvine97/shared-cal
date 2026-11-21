import { describe, expect, it } from 'vitest'

import { MONTH_COLORS, readableText } from './colors'

/** Index pairs of months that touch (side by side or one above the other) in a grid layout. */
function neighbours(columns: number): [number, number][] {
  const pairs: [number, number][] = []
  for (let i = 0; i < 12; i++) {
    if ((i % columns) + 1 < columns && i + 1 < 12) pairs.push([i, i + 1])
    if (i + columns < 12) pairs.push([i, i + columns])
  }
  return pairs
}

describe('MONTH_COLORS', () => {
  it('gives every month its own colour', () => {
    expect(new Set(MONTH_COLORS.map((c) => c.toLowerCase())).size).toBe(12)
  })

  it.each([4, 3, 2, 1])('never puts the same colour side by side in a %i-column layout', (cols) => {
    for (const [a, b] of neighbours(cols)) {
      expect(MONTH_COLORS[a].toLowerCase(), `months ${a + 1} and ${b + 1}`).not.toBe(
        MONTH_COLORS[b].toLowerCase(),
      )
    }
  })

  it('keeps month names readable in dark text', () => {
    for (const c of MONTH_COLORS) expect(readableText(c)).toBe('#24211b')
  })
})
