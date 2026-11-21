/**
 * Header pill colour for each month, January first. Twelve distinct colours, ordered so months
 * that sit next to each other (in the 4-, 3-, 2- and 1-column layouts) always contrast clearly.
 * colors.test.ts enforces this.
 */
export const MONTH_COLORS = [
  '#a9b6ec', // Jan  periwinkle
  '#eda7cf', // Feb  pink
  '#7fc8c0', // Mar  teal
  '#c3c97c', // Apr  olive
  '#f5b46f', // May  apricot
  '#f29b8f', // Jun  coral
  '#c3aae8', // Jul  lavender
  '#9fcbe8', // Aug  sky
  '#8fcd9e', // Sep  green
  '#ecd36f', // Oct  butter
  '#dcc29b', // Nov  sand
  '#dca3dd', // Dec  orchid
]

/** Swatches offered when choosing a category colour. */
export const PALETTE = [
  '#8fa8e8',
  '#7cc4b0',
  '#eba1c8',
  '#f4ae6f',
  '#9cc58b',
  '#b6a6db',
  '#e6cc6e',
  '#ef8f86',
  '#9fcbe8',
  '#d9b48a',
  '#c3c995',
  '#c9c1b5',
]

/** Plans without a category show in grey as "Other". It's built in and can't be deleted. */
export const NO_CATEGORY_COLOR = '#d9d3c7'
export const OTHER_LABEL = 'Other'

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Dark or white text, whichever reads better on the given background. */
export function readableText(hex: string): string {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#24211b' : '#ffffff'
}
