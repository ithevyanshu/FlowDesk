import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { Logo, LogoMark } from './Logo'

/** The workspace's own brand, from GET /api/organisation. */
export interface Organisation {
  id: string
  name: string
  /** Customers are told only its name and brand. */
  kind?: 'company' | 'individual'
  createdAt?: string
  crmEnabled?: boolean
  brandName: string | null
  showFlowdesk: boolean
  logoUrl: string | null
}

const BrandContext = createContext<{ org: Organisation | null; reload: () => void; set: (org: Organisation) => void }>({
  org: null,
  reload: () => {},
  set: () => {},
})

export function BrandProvider({ children }: { children: ReactNode }) {
  const [org, set] = useState<Organisation | null>(null)
  const reload = useCallback(() => {
    api<Organisation>('/organisation')
      .then(set)
      .catch(() => {})
  }, [])
  useEffect(reload, [reload])
  return <BrandContext.Provider value={{ org, reload, set }}>{children}</BrandContext.Provider>
}

export const useBrand = () => useContext(BrandContext)

/** Whether the workspace shows a brand of its own. */
export const hasOwnBrand = (org: Organisation | null) => !!org && (!!org.logoUrl || !!org.brandName || !org.showFlowdesk)

/** What the header reads, for its home link's label. */
export const brandLabel = (org: Organisation | null) => (hasOwnBrand(org) ? (org!.brandName ?? org!.name) : 'FlowDesk')

/**
 * The header's brand: FlowDesk alone, "FlowDesk × Acme" with the workspace's logo, or the
 * workspace's brand alone when an admin hides FlowDesk (Administration, Branding).
 */
export function BrandMark({ org, size = 28 }: { org: Organisation | null; size?: number }) {
  if (!hasOwnBrand(org)) return <Logo size={size} />
  const name = org!.brandName ?? org!.name
  const own = (
    <span className="own-brand">
      {org!.logoUrl ? (
        <img className="own-logo" src={org!.logoUrl} alt="" height={size} />
      ) : (
        <span className="own-initial" style={{ width: size, height: size }} aria-hidden="true">
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <span className="wordmark">{name}</span>
    </span>
  )
  if (!org!.showFlowdesk) return <span className="logo">{own}</span>
  return (
    <span className="logo cobrand">
      <LogoMark size={size} />
      <span className="wordmark">FlowDesk</span>
      <span className="cobrand-x" aria-hidden="true">
        ×
      </span>
      {own}
    </span>
  )
}

/** The header brand from context. */
export function HeaderBrand({ size }: { size?: number }) {
  const { org } = useBrand()
  return <BrandMark org={org} size={size} />
}
