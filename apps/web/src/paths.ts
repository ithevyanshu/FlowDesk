import { useLocation } from 'react-router'

/**
 * Where links go from a page that both shells show (help articles, the new-ticket forms,
 * approvals): inside the portal they stay in the portal, so people without desk access
 * never land on a desk route.
 */
export function usePaths() {
  const portal = useLocation().pathname.startsWith('/portal')
  return {
    portal,
    home: portal ? '/portal' : '/',
    kb: portal ? '/portal/kb' : '/kb',
    article: (slug: string) => (portal ? `/portal/kb/${slug}` : `/kb/${slug}`),
    ticket: (number: string) => (portal ? `/portal/tickets/${number}` : `/tickets/${number}`),
    status: portal ? '/portal/status' : '/status',
    myTickets: portal ? '/portal/tickets' : '/tickets?requester=me',
    report: portal ? '/portal/report' : '/incidents/new',
    request: portal ? '/portal/request' : '/requests/new',
  }
}
