import { useEffect, useId, useState } from 'react'
import { api, type Group, type Page, type User } from './api'
import { ASSET_STATUS_LABEL, classFields, type Asset, type AssetBrief, type AssetClass } from './assets'
import { companyOf, CompanyPicker, companyText } from './CrmInputs'
import { CustomInputs } from './FieldInputs'
import { readCustom, type TableField } from './fields'

/** Picks an asset by tag or name: suggestions come as you type, and the value is its tag. */
export function AssetPicker({ label, name = 'asset', exclude }: { label: string; name?: string; exclude?: string }) {
  const list = useId()
  const [text, setText] = useState('')
  const [found, setFound] = useState<AssetBrief[]>([])
  useEffect(() => {
    const q = text.trim()
    if (!q) return
    let current = true
    const timer = setTimeout(() => {
      api<Page<AssetBrief>>(`/assets?pageSize=10&q=${encodeURIComponent(q)}`)
        .then((p) => current && setFound(p.items.filter((a) => a.tag !== exclude)))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [text, exclude])
  return (
    <label>
      {label}
      <input name={name} list={list} value={text} onChange={(e) => setText(e.target.value)} placeholder="Tag or name" autoComplete="off" autoFocus required maxLength={60} />
      <datalist id={list}>
        {found.map((a) => (
          <option key={a.id} value={a.tag}>
            {a.name}, {a.className.toLowerCase()}
          </option>
        ))}
      </datalist>
    </label>
  )
}

/** The tag typed or picked; a name that fits only one asset works too. */
export async function readAsset(form: FormData, name = 'asset') {
  const text = String(form.get(name) ?? '').trim()
  const { items } = await api<Page<AssetBrief>>(`/assets?pageSize=3&q=${encodeURIComponent(text)}`)
  const exact = items.find((a) => a.tag.toLowerCase() === text.toLowerCase())
  return exact?.tag ?? (items.length === 1 ? items[0].tag : text.replace(/[^A-Za-z0-9._-]/g, '-'))
}

/** Every field of an asset, with its class's own below the class. */
export function AssetFields({
  asset,
  show,
  required,
  custom,
  companies,
}: {
  asset?: Asset
  show: (key: string) => boolean
  required: (key: string) => boolean
  custom: TableField[]
  /** Whether to ask which company it's for: only people who may see companies say. */
  companies: boolean
}) {
  const [classes, setClasses] = useState<AssetClass[] | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [people, setPeople] = useState<(User & { active: boolean })[]>([])
  const [company, setCompany] = useState(asset?.company ? companyText(asset.company) : '')
  const [classId, setClassId] = useState(asset?.class.id ?? '')
  useEffect(() => {
    api<AssetClass[]>('/asset-classes').then(setClasses).catch(() => setClasses([]))
    api<Group[]>('/groups').then(setGroups).catch(() => {})
    api<(User & { active: boolean })[]>('/users')
      .then((u) => setPeople(u.filter((p) => p.active)))
      .catch(() => {})
  }, [])
  // The asset's own class and people stay choosable when they're no longer in use.
  const offered = classes?.filter((c) => c.active || c.id === asset?.class.id) ?? (asset ? [asset.class] : [])
  const chosen = offered.find((c) => c.id === classId)
  const owners = asset?.owner && !people.some((p) => p.id === asset.owner!.id) ? [asset.owner, ...people] : people
  const supporters = asset?.group && !groups.some((g) => g.id === asset.group!.id) ? [asset.group, ...groups] : groups
  const own = classFields(chosen?.fields ?? [])
  return (
    <>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={200} defaultValue={asset?.name} />
      </label>
      <label>
        Class
        <select name="classId" value={classId} onChange={(e) => setClassId(e.target.value)} required>
          <option value="">Choose a class</option>
          {offered.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <CustomInputs key={classId} prefix="class" fields={own} values={asset?.attributes} required={(k) => !!own.find((f) => f.key === k)?.mandatory} />
      <label>
        Asset tag
        <input name="tag" defaultValue={asset?.tag} maxLength={60} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" title="Letters, digits, dots, dashes and underscores" required={!!asset} placeholder={asset ? undefined : 'Leave empty for the next number'} />
      </label>
      <label>
        Status
        <select name="status" defaultValue={asset?.status ?? 'in_use'}>
          {Object.entries(ASSET_STATUS_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {show('serial') && (
        <label>
          Serial number
          <input name="serial" maxLength={200} defaultValue={asset?.serial} required={required('serial')} />
        </label>
      )}
      {show('owner') && (
        <label>
          Owner
          <select name="ownerId" key={`owner:${owners.length}`} defaultValue={asset?.owner?.id ?? ''} required={required('owner')}>
            <option value="">Nobody</option>
            {owners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </select>
        </label>
      )}
      {show('support_group') && (
        <label>
          Support group
          <select name="supportGroupId" key={`group:${supporters.length}`} defaultValue={asset?.group?.id ?? ''} required={required('support_group')}>
            <option value="">None</option>
            {supporters.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {show('location') && (
        <label>
          Location
          <input name="location" maxLength={200} defaultValue={asset?.location} required={required('location')} />
        </label>
      )}
      {show('description') && (
        <label>
          Description
          <textarea name="description" rows={3} maxLength={20000} defaultValue={asset?.description} required={required('description')} />
        </label>
      )}
      {companies && <CompanyPicker label="Company" name="company" value={company} onChange={setCompany} />}
      <CustomInputs fields={custom} values={asset?.custom} required={required} />
    </>
  )
}

/** What AssetFields hold, for a request body. */
export async function readAssetForm(form: FormData, custom: TableField[]) {
  const text = (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
  const idOrNone = (k: string) => (form.has(k) ? String(form.get(k)) || null : undefined)
  const attributes: Record<string, unknown> = {}
  for (const [k, v] of form) if (k.startsWith('class.')) attributes[k.slice(6)] = v === 'on' ? true : v
  return {
    name: text('name'),
    tag: text('tag') || undefined,
    classId: text('classId'),
    status: text('status'),
    serial: text('serial'),
    location: text('location'),
    description: text('description'),
    ownerId: idOrNone('ownerId'),
    supportGroupId: idOrNone('supportGroupId'),
    company: await companyOf(form, 'company'),
    attributes,
    custom: readCustom(form, custom),
  }
}
