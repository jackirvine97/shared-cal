/** Join truthy class names. */
export const cls = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(' ')
