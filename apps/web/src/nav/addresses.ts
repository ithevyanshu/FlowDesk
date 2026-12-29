/** What's under the HR portal itself; everything else that was under /people is about employees. */
const HR_SECTIONS = new Set(['me', 'leave', 'attendance', 'payslips', 'reviews', 'openings', 'candidates', 'interviews', 'tasks', 'corrections', 'checklists', 'payroll', 'setup'])

/**
 * Where a page is now. The HR and CRM pages used to share the desk's addresses (/people, /deals) and
 * are now under their portal's (/hr/people, /crm/deals). Old ones are still in emails that were sent,
 * bookmarks, favorites and menu topics.
 */
export function currentAddress(address: string) {
  const hr = address.match(/^\/people(?=[/?#]|$)(?:\/([^/?#]+))?/)
  if (hr) return `${hr[1] && HR_SECTIONS.has(hr[1]) ? '/hr' : '/hr/people'}${address.slice('/people'.length)}`
  return /^\/(pipeline|deals|deal-stages|follow-ups|companies|contacts)(?=[/?#]|$)/.test(address) ? `/crm${address}` : address
}
