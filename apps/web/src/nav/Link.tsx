import { Link as RouterLink, type LinkProps } from 'react-router'
import { useHere, useTab } from './addresses'

/** A link that stays in the desk or in the CRM workspace, whichever the page is open in, and opens another portal in a new tab. */
export function Link({ to, ...rest }: LinkProps) {
  const here = useHere()
  const tab = useTab()
  if (typeof to !== 'string') return <RouterLink to={to} {...rest} />
  const address = here(to)
  return <RouterLink to={address} {...tab(address)} {...rest} />
}
