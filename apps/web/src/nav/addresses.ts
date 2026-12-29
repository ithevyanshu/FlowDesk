import { createContext, useCallback, useContext } from 'react'
import { useLocation } from 'react-router'

/** What's under the HR portal itself; everything else that was under /people is about employees. */
const HR_SECTIONS = new Set(['me', 'leave', 'attendance', 'payslips', 'reviews', 'openings', 'candidates', 'interviews', 'tasks', 'corrections', 'checklists', 'payroll', 'setup'])
/** The pages about customers and deals that the desk (/deals) and the CRM workspace (/crm/deals) both have. */
const SHARED = '(pipeline|deals|deal-stages|follow-ups|companies|contacts)(?=[/?#]|$)'
const DESK_PAGE = new RegExp(`^/${SHARED}`)
const CRM_PAGE = new RegExp(`^/crm/${SHARED}`)

/**
 * Where a page is now. HR's pages moved from /people to their portal (/hr/people); old addresses are
 * still in emails that were sent, bookmarks, favorites and menu topics. Someone without the desk has
 * the pages about customers in the CRM workspace only.
 */
export function currentAddress(address: string, desk = true) {
  const hr = address.match(/^\/people(?=[/?#]|$)(?:\/([^/?#]+))?/)
  if (hr) return `${hr[1] && HR_SECTIONS.has(hr[1]) ? '/hr' : '/hr/people'}${address.slice('/people'.length)}`
  return !desk && DESK_PAGE.test(address) ? `/crm${address}` : address
}

/** The desk's own page for one of the CRM workspace's, if it has it. */
export const deskAddress = (address: string) => (CRM_PAGE.test(address) ? address.slice('/crm'.length) : address)

/** Where the desk's menu, favorites and history lead: today's address, in the desk. */
export const menuAddress = (address: string) => deskAddress(currentAddress(address))

export type Portal = 'portal' | 'crm' | 'hr' | 'customer'
/** Which portal the page is open in; null at the service desk. The address alone can't say: /account pages open in all of them. */
export const PortalContext = createContext<Portal | null>(null)

const portalOf = (address: string) => (address.match(/^\/(portal|crm|hr|customer)(?=[/?#]|$)/)?.[1] ?? null) as Portal | null

const NEW_TAB = { target: '_blank', rel: 'noopener', title: 'Opens in a new tab' } as const
const SAME_TAB = {}
/** What a link needs to open a portal in a new tab. Links within a portal, and back to the desk, stay in theirs. */
export function useTab() {
  const at = useContext(PortalContext)
  return useCallback(
    (address: string): Partial<typeof NEW_TAB> => {
      const to = portalOf(address)
      return to && to !== at ? NEW_TAB : SAME_TAB
    },
    [at],
  )
}

/**
 * Keeps a link on the side it's on. Pages both have link to each other by their CRM address, which
 * stays as it is in the CRM workspace and becomes the desk's everywhere else.
 */
export function useHere() {
  const inCrm = /^\/crm(\/|$)/.test(useLocation().pathname)
  return useCallback((address: string) => (inCrm ? address : deskAddress(address)), [inCrm])
}
