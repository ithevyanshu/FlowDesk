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
/** Someone's own pages: in the employee portal only, for people in HR too. */
const OWN_PAGE = /^\/hr\/((me|interviews)(?=[/?#]|$)|(leave|attendance|payslips|reviews)(?=[?#]|$))/
/** What only HR works with: in the HR portal only. */
const HR_ONLY = /^\/hr\/(people\/(new|from-accounts|import)|corrections|checklists|setup|payroll|(leave|attendance)\/setup|leave\/report|reviews\/rounds)(?=[/?#]|$)/
const IN_HR = /^\/hr(?=[/?#]|$)/
const IN_EMPLOYEE = /^\/employee(?=[/?#]|$)/
/** The pages both have, such as the directory, are the same address in each: /hr/people and /employee/people. */
const asHr = (address: string) => address.replace(IN_EMPLOYEE, '/hr')
const asEmployee = (address: string) => address.replace(IN_HR, '/employee')

/**
 * Where a page is for this person. Someone without the desk has the pages about customers in the CRM
 * workspace only, and HR's in the employee portal, or in the HR portal if they work in HR.
 */
export function currentAddress(address: string, desk: boolean, inHr: boolean): string {
  // The HR portal was everyone's once, so emails and bookmarks lead there for pages that are in the employee portal now.
  if (IN_HR.test(address)) return inHr && !OWN_PAGE.test(address) ? address : asEmployee(address)
  if (IN_EMPLOYEE.test(address)) return inHr && HR_ONLY.test(asHr(address)) ? asHr(address) : address
  if (desk) return address
  if (address === HR_HOME) return inHr ? '/hr' : '/employee'
  const hr = address.match(/^\/people(?=[/?#]|$)(?:\/([^/?#]+))?/)
  if (hr) return currentAddress(`${hr[1] && HR_SECTIONS.has(hr[1]) ? '/hr' : '/hr/people'}${address.slice('/people'.length)}`, desk, inHr)
  return DESK_PAGE.test(address) ? `/crm${address}` : address
}

/** The desk's own page for one of the CRM workspace's, the HR portal's or the employee portal's, if it has it. The portals' homes stay theirs. */
export function deskAddress(address: string) {
  if (CRM_PAGE.test(address)) return address.slice('/crm'.length)
  const hr = asHr(address)
  if (/^\/hr\/people(?=[/?#]|$)/.test(hr)) return hr.slice('/hr'.length)
  return HR_PAGE.test(hr) ? `/people${hr.slice('/hr'.length)}` : address
}

/** Where the desk's menu, favorites and history lead: today's address, in the desk. */
export const menuAddress = deskAddress

export type Portal = 'portal' | 'crm' | 'hr' | 'employee' | 'customer'
/** Which portal the page is open in; null at the service desk. The address alone can't say: /account pages open in all of them. */
export const PortalContext = createContext<Portal | null>(null)

const portalOf = (address: string) => (address.match(/^\/(portal|crm|hr|employee|customer)(?=[/?#]|$)/)?.[1] ?? null) as Portal | null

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
 * which stays as it is in that portal and becomes the desk's at the desk. HR's pages do so by their
 * HR address; in the employee portal it becomes that portal's, unless only HR has the page.
 */
export function useHere() {
  const at = useContext(PortalContext)
  const inCrm = /^\/crm(\/|$)/.test(useLocation().pathname)
  return useCallback(
    (address: string) => {
      if (IN_HR.test(address)) {
        if (!at) return address === '/hr' ? HR_HOME : deskAddress(address)
        return OWN_PAGE.test(address) || (at === 'employee' && !HR_ONLY.test(address)) ? asEmployee(address) : address
      }
      if (at && IN_EMPLOYEE.test(address)) return address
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
