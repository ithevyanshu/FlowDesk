import { Link as RouterLink, type LinkProps } from 'react-router'
import { useHere } from './addresses'

/** A link that stays in the desk or in the CRM workspace, whichever the page is open in. */
export function Link({ to, ...rest }: LinkProps) {
  const here = useHere()
  return <RouterLink to={typeof to === 'string' ? here(to) : to} {...rest} />
}
