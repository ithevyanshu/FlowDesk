import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../api'
import { AssetFields, readAssetForm } from '../AssetInputs'
import type { Asset } from '../assets'
import { useFields } from '../fields'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'

/** Adds an asset by hand; many at once come in through Import data. */
export default function NewAsset() {
  const navigate = useNavigate()
  const rules = useFields('assets', 'new')
  const { busy, error, run } = useRun(() => {}, 'Could not add the asset')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = readAssetForm(new FormData(event.currentTarget), rules.custom)
    void run(async () => navigate(`/assets/${(await api<Asset>('/assets', { body })).tag}`))
  }
  return (
    <section className="narrow">
      <RecordHeader back={{ to: '/assets', label: 'Assets' }} title="New asset" meta="To add many at once, import a file." />
      <form className="form" onSubmit={submit}>
        <AssetFields show={rules.show} required={rules.required} custom={rules.custom} />
        <Notice error={error} />
        <div className="actions">
          <Link className="button secondary" to="/assets">
            Cancel
          </Link>
          <button type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add asset'}
          </button>
        </div>
      </form>
    </section>
  )
}
