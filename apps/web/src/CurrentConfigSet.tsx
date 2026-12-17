import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { PackageCheck } from 'lucide-react'
import { api } from './api'

/**
 * Admins see which config set their setup changes are recorded in, so a change never lands in the
 * wrong set unnoticed. Hidden while it's the Default set.
 */
export function CurrentConfigSet() {
  const location = useLocation()
  const [set, setSet] = useState<{ id: string; name: string; isDefault: boolean } | null>(null)
  useEffect(() => {
    const load = () =>
      api<{ id: string; name: string; isDefault: boolean }>('/config-sets/current')
        .then(setSet)
        .catch(() => setSet(null))
    void load()
    window.addEventListener('config-set-changed', load)
    return () => window.removeEventListener('config-set-changed', load)
  }, [location.pathname])
  if (!set || set.isDefault) return null
  return (
    <Link to={`/config-sets/${set.id}`} className="current-config-set" title="Your setup changes are recorded in this config set">
      <PackageCheck size={16} strokeWidth={1.5} aria-hidden="true" />
      <span>Config set: {set.name}</span>
    </Link>
  )
}
