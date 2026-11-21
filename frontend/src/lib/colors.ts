/** Header pill colour for each month, January first. */
export const MONTH_COLORS = [
  '#bcc57e',
  '#a9b6ec',
  '#f29b8f',
  '#8fcd9e',
  '#eda7cf',
  '#f5b46f',
  '#ef938b',
  '#c4c983',
  '#a5b3ea',
  '#e9a5cc',
  '#f4ab6d',
  '#88c79c',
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

export const NO_CATEGORY_COLOR = '#d9d3c7'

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
