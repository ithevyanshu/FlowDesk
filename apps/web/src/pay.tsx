// Pay: what its pages share.
const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
export const money = (n: number) => amount.format(n)

export interface PayLine {
  name: string
  amount: number
}
export interface Slip {
  id: string
  number: string
  name: string
  jobTitle: string
  department: string | null
  daysInMonth: number
  daysPaid: number
  unpaidLeave: number
  absent: number
  earnings: PayLine[]
  deductions: PayLine[]
  employer: PayLine[]
  gross: number
  net: number
  tax: number
  warnings: string[]
}
export interface Component {
  id: string
  name: string
  kind: 'earning' | 'deduction'
  prorated: boolean
  taxable: boolean
  countsForPf: boolean
  countsForEsi: boolean
  active: boolean
}
export interface Slab {
  from: number
  amount?: number
  percent?: number
  specialAmount?: number | null
}
export type RateKind = 'pf' | 'esi' | 'professional_tax' | 'income_tax'
export interface Rate {
  id: string
  kind: RateKind
  name: string
  startsOn: string
  addedByName: string
  data: { kind: RateKind; slabs?: Slab[] } & Record<string, unknown>
}
export const RATE_LABEL: Record<RateKind, string> = { pf: 'Provident fund', esi: 'ESI', professional_tax: 'Professional tax', income_tax: 'Income tax' }

export function Lines({ title, lines, total }: { title: string; lines: PayLine[]; total?: [string, number] }) {
  if (!lines.length) return null
  return (
    <table className="tickets people-table pay-lines">
      <thead>
        <tr>
          <th>{title}</th>
          <th className="qty">Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i}>
            <td>{l.name}</td>
            <td className="qty">{money(l.amount)}</td>
          </tr>
        ))}
      </tbody>
      {total && (
        <tfoot>
          <tr>
            <th scope="row">{total[0]}</th>
            <td className="qty">{money(total[1])}</td>
          </tr>
        </tfoot>
      )}
    </table>
  )
}
