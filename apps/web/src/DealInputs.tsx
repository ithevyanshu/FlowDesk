import { useEffect, useState } from 'react'
import { api, type User } from './api'
import { CustomerFields, readCustomer } from './CustomerInputs'
import type { DealRecord, DealStageList } from './deals'
import { CustomInputs } from './FieldInputs'
import { readCustom, type TableField } from './fields'

interface Person {
  id: string
  name: string
  email: string
}

/** Every field of a deal but its stage, which the record's own buttons and the pipeline move. A new deal also says where it starts. */
export function DealFields({
  me,
  deal,
  company,
  setup,
  show,
  required,
  custom,
}: {
  me: User
  deal?: DealRecord
  /** The company a new deal is added from. */
  company?: { id: string; name: string; number: string }
  /** The stages a new deal can start in. */
  setup?: DealStageList
  show: (key: string) => boolean
  required: (key: string) => boolean
  custom: TableField[]
}) {
  const [people, setPeople] = useState<Person[]>([])
  useEffect(() => {
    api<Person[]>('/deals/owners').then(setPeople).catch(() => {})
  }, [])
  const currency = deal?.currency ?? setup?.currency
  // Those who may only work their own deals get just themselves: then there's nothing to choose.
  const choosing = deal ? deal.canAssign : people.some((p) => p.id !== me.id)
  const owners = deal?.owner && !people.some((p) => p.id === deal.owner!.id) ? [deal.owner, ...people] : people
  return (
    <>
      <label>
        Title
        <input name="title" required minLength={2} maxLength={200} defaultValue={deal?.title} placeholder="Laptops for the new office" />
      </label>
      <CustomerFields me={me} company={deal ? deal.company : company} contact={deal?.contact} required contactOff={!show('contact')} />
      {setup && (
        <label>
          Stage
          <select name="stageId">
            {setup.stages
              .filter((s) => s.kind === 'open')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {show('value') && (
        <label>
          Value{currency && ` (${currency})`}
          <input name="value" inputMode="decimal" pattern="\s*\d{1,12}(\.\d{1,2})?\s*" title="An amount without commas, such as 250000 or 1499.50" maxLength={20} defaultValue={deal?.value?.replace(/\.00$/, '')} required={required('value')} placeholder="250000" />
        </label>
      )}
      {show('close') && (
        <label>
          Expected close
          <input name="expectedClose" type="date" defaultValue={deal?.expectedClose ?? ''} required={required('close')} />
        </label>
      )}
      {choosing && (
        <label>
          Owner
          <select name="ownerId" key={`owner:${owners.length}`} defaultValue={deal ? (deal.owner?.id ?? '') : owners.some((p) => p.id === me.id) ? me.id : ''}>
            <option value="">Nobody</option>
            {owners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </select>
        </label>
      )}
      {deal?.stage.kind === 'lost' && (
        <label>
          Lost because
          <textarea name="lostReason" rows={2} required maxLength={2000} defaultValue={deal.lostReason} />
        </label>
      )}
      {show('description') && (
        <label>
          Description
          <textarea name="description" rows={3} maxLength={20000} defaultValue={deal?.description} required={required('description')} />
        </label>
      )}
      <CustomInputs fields={custom} values={deal?.custom} required={required} />
    </>
  )
}

/** What DealFields hold, for a request body. */
export async function readDealForm(form: FormData, custom: TableField[]) {
  const text = (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
  const orNone = (k: string) => (form.has(k) ? text(k) || null : undefined)
  const { company } = await readCustomer(form)
  return {
    title: text('title'),
    company: company ?? undefined,
    // A contact field that's switched off isn't in the form: whoever is there stays.
    contactId: orNone('contactId'),
    stageId: text('stageId'),
    value: orNone('value'),
    expectedClose: orNone('expectedClose'),
    ownerId: orNone('ownerId'),
    lostReason: text('lostReason'),
    description: text('description'),
    custom: readCustom(form, custom),
  }
}
