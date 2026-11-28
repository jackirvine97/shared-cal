import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, isUnauthorized } from './api'
import type { EventInput, User } from './types'

export const keys = {
  env: ['env'] as const,
  me: ['me'] as const,
  users: ['users'] as const,
  categories: ['categories'] as const,
  events: ['events'] as const,
  year: (year: number) => ['events', year] as const,
  // Under the 'events' prefix so every event change refreshes the re-tag queue too.
  uncategorised: ['events', 'uncategorised'] as const,
}

/** Event changes also change category usage counts, so refresh both. */
export function invalidatePlans(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: keys.events }),
    qc.invalidateQueries({ queryKey: keys.categories }),
  ])
}

export const useEnv = () =>
  useQuery({
    queryKey: keys.env,
    queryFn: async () => (await api.health()).env,
    staleTime: Infinity,
  })

export const useUncategorised = () =>
  useQuery({ queryKey: keys.uncategorised, queryFn: api.uncategorised })

/** The signed-in user, or null when signed out. */
export function useMe() {
  return useQuery<User | null>({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api.me()
      } catch (err) {
        if (isUnauthorized(err)) return null
        throw err
      }
    },
    retry: false,
    staleTime: Infinity,
  })
}

export const useUsers = () =>
  useQuery({ queryKey: keys.users, queryFn: api.users, staleTime: 5 * 60_000 })

export const useCategories = () =>
  useQuery({ queryKey: keys.categories, queryFn: api.categories, staleTime: 60_000 })

export const useYearEvents = (year: number) =>
  useQuery({
    queryKey: keys.year(year),
    queryFn: () => api.events(`${year}-01-01`, `${year}-12-31`),
    placeholderData: keepPreviousData,
  })

export function useEventMutations() {
  const qc = useQueryClient()
  const onSuccess = () => invalidatePlans(qc)
  return {
    create: useMutation({ mutationFn: (body: EventInput) => api.createEvent(body), onSuccess }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: number; patch: Partial<EventInput> }) =>
        api.updateEvent(id, patch),
      onSuccess,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.deleteEvent(id), onSuccess }),
  }
}
