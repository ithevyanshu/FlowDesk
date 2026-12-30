import { createContext, useCallback, useContext } from 'react'
import { useLocation, useNavigate } from 'react-router'

/** What's under the HR portal itself; everything else that was under /people is about employees. */
const HR_SECTIONS = new Set(['me', 'leave', 'attendance', 'payslips', 'reviews', 'openings', 'candidates', 'interviews', 'tasks', 'corrections', 'checklists', 'payroll', 'setup'])
/** The pages about customers and deals that the desk (/deals) and the CRM workspace (/crm/deals) both have. */
const SHARED = '(pipeline|deals|deal-stages|quotes|invoices|billing-settings|follow-ups|companies|contacts)(?=[/?#]|$)'
const DESK_PAGE = new RegExp(`^/${SHARED}`)
const CRM_PAGE = new RegExp(`^/crm/${SHARED}`)
/** HR's pages are at /people in the desk: /people/EMP0001001 and /people/leave are /hr/people/EMP0001001 and /hr/leave in the HR portal. */
const HR_HOME = '/people/home'
const HR_PAGE = new RegExp(`^/hr/(${[...HR_SECTIONS].join('|')})(?=[/?#]|$)`)

/**
 * Where a page is for this person. Someone without the desk has the pages about customers in the CRM
 * workspace only, and HR's in the HR portal.
 */
export function currentAddress(address: string, desk = true) {
  if (desk) return address
  if (address === HR_HOME) return '/hr'
  const hr = address.match(/^\/people(?=[/?#]|$)(?:\/([^/?#]+))?/)
  if (hr) return `${hr[1] && HR_SECTIONS.has(hr[1]) ? '/hr' : '/hr/people'}${address.slice('/people'.length)}`
  return DESK_PAGE.test(address) ? `/crm${address}` : address
}

/** The desk's own page for one of the CRM workspace's or the HR portal's, if it has it. The HR portal's home stays the portal's. */
export function deskAddress(address: string) {
  if (CRM_PAGE.test(address)) return address.slice('/crm'.length)
  if (/^\/hr\/people(?=[/?#]|$)/.test(address)) return address.slice('/hr'.length)
  return HR_PAGE.test(address) ? `/people${address.slice('/hr'.length)}` : address
}

/** Where the desk's menu, favorites and history lead: today's address, in the desk. */
export const menuAddress = deskAddress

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
 * Keeps a link on the side it's on. Pages both have link to each other by their CRM or HR address,
 * which stays as it is in that portal and becomes the desk's at the desk.
 */
export function useHere() {
  const at = useContext(PortalContext)
  const inCrm = /^\/crm(\/|$)/.test(useLocation().pathname)
  return useCallback(
    (address: string) => {
      if (/^\/hr(?=[/?#]|$)/.test(address)) return at ? address : address === '/hr' ? HR_HOME : deskAddress(address)
      return inCrm ? address : deskAddress(address)
    },
    [at, inCrm],
  )
}

/** Goes to a page, on the side the person is on. */
export function useGo() {
  const navigate = useNavigate()
  const here = useHere()
  return useCallback((address: string) => navigate(here(address)), [navigate, here])
}
