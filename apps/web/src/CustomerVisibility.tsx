import type { Visibility } from './api'
import { useBrand } from './brand'

/** "Customers can see this too", in the form of something they might see. Only where there are customers: with the CRM on. */
export function CustomersToo({ value, hint }: { value?: Visibility; hint: string }) {
  const { org } = useBrand()
  if (!org?.crmEnabled) return null
  return (
    <label className="check">
      <input type="checkbox" name="customersToo" defaultChecked={value === 'customers'} />
      <span>
        Customers can see it too
        <span className="hint"> {hint}</span>
      </span>
    </label>
  )
}

/** What it holds, for a request body. Left out when it wasn't shown, so the setting stays as it is. */
export const readVisibility = (form: HTMLFormElement): { visibility?: Visibility } => {
  const box = form.elements.namedItem('customersToo')
  return box instanceof HTMLInputElement ? { visibility: box.checked ? 'customers' : 'internal' } : {}
}

export function CustomersTag({ value }: { value?: Visibility }) {
  return value === 'customers' ? <span className="customers-tag">Customers too</span> : null
}
