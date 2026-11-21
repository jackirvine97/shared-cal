import type { Attachment, CalEvent, Category, CategoryDeleted, EventInput, User } from './types'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const isUnauthorized = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 401

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof TypeError) return "Can't reach the server — check your connection"
  return 'Something went wrong'
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')

  const res = await fetch(`/api${path}`, { ...init, headers, credentials: 'same-origin' })
  if (!res.ok) {
    let message = res.statusText || `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') message = body.detail
      else if (Array.isArray(body.detail))
        message = body.detail.map((d: { msg: string }) => d.msg).join(', ')
    } catch {
      // not JSON; keep the status text
    }
    throw new ApiError(res.status, message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})

export const api = {
  me: () => request<User>('/auth/me'),
  login: (username: string, password: string) =>
    request<User>('/auth/login', json('POST', { username, password })),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),

  users: () => request<User[]>('/users'),
  updateUser: (id: number, body: Partial<Pick<User, 'display_name' | 'color'>>) =>
    request<User>(`/users/${id}`, json('PATCH', body)),

  categories: () => request<Category[]>('/categories'),
  createCategory: (body: { name: string; color: string }) =>
    request<Category>('/categories', json('POST', body)),
  updateCategory: (id: number, body: Partial<Pick<Category, 'name' | 'color'>>) =>
    request<Category>(`/categories/${id}`, json('PATCH', body)),
  reorderCategories: (ids: number[]) =>
    request<Category[]>('/categories/order', json('PUT', { ids })),
  /** Plans using it move to `moveTo`, or to Other when moveTo is null. */
  deleteCategory: (id: number, moveTo: number | null) =>
    request<CategoryDeleted>(`/categories/${id}${moveTo === null ? '' : `?move_to=${moveTo}`}`, {
      method: 'DELETE',
    }),

  events: (start: string, end: string) =>
    request<CalEvent[]>(`/events?start=${start}&end=${end}`),
  createEvent: (body: EventInput) => request<CalEvent>('/events', json('POST', body)),
  updateEvent: (id: number, body: Partial<EventInput>) =>
    request<CalEvent>(`/events/${id}`, json('PATCH', body)),
  deleteEvent: (id: number) => request<void>(`/events/${id}`, { method: 'DELETE' }),
  uncategorised: () => request<CalEvent[]>('/events/uncategorised'),
  retag: (eventIds: number[], categoryId: number | null) =>
    request<{ updated: number }>(
      '/events/retag',
      json('POST', { event_ids: eventIds, category_id: categoryId }),
    ),

  uploadAttachment: (eventId: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<Attachment>(`/events/${eventId}/attachments`, { method: 'POST', body: form })
  },
  deleteAttachment: (id: number) => request<void>(`/attachments/${id}`, { method: 'DELETE' }),
  attachmentUrl: (id: number) => `/api/attachments/${id}`,
}
