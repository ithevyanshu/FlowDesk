import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'
import { currentAddress } from './addresses'

export interface MenuTopic {
  label: string
  /** A FlowDesk page (/kb) or a website. */
  address: string
}
export interface MenuSection {
  id: string
  name: string
  topics: MenuTopic[]
}

const none: MenuSection[] = []
let loadedFor = ''
let sections = none
const listeners = new Set<() => void>()
const set = (next: MenuSection[]) => {
  sections = next
  listeners.forEach((l) => l())
}

function load(userId: string) {
  loadedFor = userId
  api<MenuSection[]>('/menu-sections')
    .then((next) => loadedFor === userId && set(next.map((s) => ({ ...s, topics: s.topics.map((t) => ({ ...t, address: currentAddress(t.address) })) }))))
    // The built-in menu works without them; the next menu opened tries again.
    .catch(() => loadedFor === userId && (loadedFor = ''))
}

/** The workspace's own sections in someone's menu. Loaded once for each person, not each time a menu opens. */
export function useMenuSections(userId: string) {
  useEffect(() => {
    if (loadedFor === userId) return
    set(none)
    load(userId)
  }, [userId])
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => sections,
  )
}

/** After an admin changed them. */
export const reloadMenuSections = () => load(loadedFor)
