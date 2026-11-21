/** 'YYYY-MM-DD' — calendar days are plain strings so timezones never shift them. */
export type DateKey = string

export interface User {
  id: number
  username: string
  display_name: string
  color: string
}

export interface Category {
  id: number
  name: string
  color: string
  sort_order: number
  /** How many plans use it. */
  event_count: number
}

export interface CategoryDeleted {
  /** null means the plans went to Other. */
  moved_to: number | null
  moved_event_ids: number[]
}

export interface Attachment {
  id: number
  event_id: number
  filename: string
  content_type: string
  size_bytes: number
  uploaded_by_id: number | null
  created_at: string
}

export interface CalEvent {
  id: number
  title: string
  notes: string | null
  start_date: DateKey
  end_date: DateKey
  start_time: string | null
  end_time: string | null
  category_id: number | null
  /** Who it's for; null means both of us. */
  person_id: number | null
  created_by_id: number | null
  updated_by_id: number | null
  created_at: string
  updated_at: string
  attachments: Attachment[]
}

export type EventInput = Pick<
  CalEvent,
  | 'title'
  | 'notes'
  | 'start_date'
  | 'end_date'
  | 'start_time'
  | 'end_time'
  | 'category_id'
  | 'person_id'
>

export interface Filters {
  /** Category ids that are switched off (0 = uncategorised). */
  hidden: number[]
  /** 'all', or a user id: show that person's events plus shared ones. */
  person: 'all' | number
}
