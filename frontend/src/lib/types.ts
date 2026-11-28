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
  repeats_yearly: boolean
  /** How many years after its first year this copy of a yearly plan falls. */
  year_offset: number
  created_by_id: number | null
  updated_by_id: number | null
  created_at: string
  updated_at: string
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
  | 'repeats_yearly'
>

export interface Filters {
  /** Category ids that are switched off (0 = uncategorised). */
  hidden: number[]
  /** 'all', or a user id: show that person's events plus shared ones. */
  person: 'all' | number
}
