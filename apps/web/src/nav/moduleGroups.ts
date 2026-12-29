import { useMemo } from 'react'
import { ExternalLink, Link2 } from 'lucide-react'
import { type User } from '../api'
import { useMenuSections } from './menuSections'
import { modulesFor, type Module } from './modules'

export type ModuleTopic = Module
export interface MenuGroup {
  /** One of the workspace's own sections can have the name of a built-in one, so its id tells them apart. */
  id: string
  name: string
  items: ModuleTopic[]
}

/** The Modules menu: FlowDesk's own sections, then the workspace's. */
export function useModuleGroups(user: User): MenuGroup[] {
  const custom = useMenuSections(user.id)
  return useMemo(() => {
    const builtIn = modulesFor(user)
    const icons = new Map(builtIn.flatMap((g) => g.items.map((m) => [m.path, m.icon] as const)))
    return [
      ...builtIn.map((g) => ({ ...g, id: g.name })),
      ...custom.map((s) => ({
        id: s.id,
        name: s.name,
        items: s.topics.map((t) => ({ path: t.address, label: t.label, icon: icons.get(t.address) ?? (t.address.startsWith('/') ? Link2 : ExternalLink) })),
      })),
    ]
  }, [user, custom])
}
