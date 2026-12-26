import { useEffect, useState } from 'react'

import { OTHER_LABEL } from '../../lib/colors'
import { useCategories, useUncategorised, useUsers } from '../../lib/queries'
import { useToast } from '../../lib/toast'
import type { User } from '../../lib/types'
import { Icon } from '../Icon'
import { UserMenu } from '../UserMenu'
import { CategorySettings } from './CategorySettings'
import { PeopleSettings } from './PeopleSettings'
import { type RecentlyMoved, RetagList } from './RetagList'

const scrollToRetag = () =>
  document.getElementById('retag')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

export function SettingsPage({ me, onBack }: { me: User; onBack: () => void }) {
  const toast = useToast()
  const { data: categories = [] } = useCategories()
  const { data: users = [] } = useUsers()
  const uncategorised = useUncategorised()
  const [recentlyMoved, setRecentlyMoved] = useState<RecentlyMoved | null>(null)
  const otherEvents = uncategorised.data ?? []

  // /settings#retag deep-links straight to the re-tag queue.
  useEffect(() => {
    if (window.location.hash === '#retag' && !uncategorised.isPending) scrollToRetag()
  }, [uncategorised.isPending])

  return (
    <div className="settings">
      <header className="settings__bar">
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          <Icon name="back" size={18} /> Planner
        </button>
        <h1 className="settings__title">Settings</h1>
        <UserMenu me={me} />
      </header>

      <main className="settings__main">
        <CategorySettings
          categories={categories}
          otherCount={otherEvents.length}
          onDeleted={(category, result) => {
            const n = result.moved_event_ids.length
            if (n === 0) {
              toast(`Deleted “${category.name}”`)
              return
            }
            if (result.moved_to !== null) {
              const target = categories.find((c) => c.id === result.moved_to)
              toast(
                `Deleted “${category.name}” · ${n} moved to ${target?.name ?? 'another category'}`,
              )
              return
            }
            setRecentlyMoved({ ids: new Set(result.moved_event_ids), from: category.name })
            toast(`Deleted “${category.name}” · ${n} moved to ${OTHER_LABEL}`, {
              label: 'Re-tag them',
              onClick: scrollToRetag,
            })
          }}
        />
        <RetagList
          events={otherEvents}
          loading={uncategorised.isPending}
          categories={categories}
          recentlyMoved={recentlyMoved}
        />
        <PeopleSettings users={users} me={me} />
      </main>
    </div>
  )
}
