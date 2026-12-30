import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, type Page } from '../api'
import type { AssetListItem } from '../assets'
import { QrCode } from '../QrCode'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'

/** Millimetres. Sheets are A4; a printer of single labels gets a page for each. */
interface Paper {
  label: string
  width: number
  height: number
  across: number
  down: number
  /** Around the sheet, and between its columns. */
  top: number
  left: number
  gap: number
}
const PAPERS: Record<string, Paper> = {
  a24: { label: 'A4 sheet, 24 labels (70 × 37 mm)', width: 70, height: 37, across: 3, down: 8, top: 0.5, left: 0, gap: 0 },
  a21: { label: 'A4 sheet, 21 labels (63.5 × 38.1 mm)', width: 63.5, height: 38.1, across: 3, down: 7, top: 15.15, left: 7.25, gap: 2.5 },
  a65: { label: 'A4 sheet, 65 labels (38.1 × 21.2 mm)', width: 38.1, height: 21.2, across: 5, down: 13, top: 10.7, left: 4.75, gap: 2.5 },
  roll: { label: 'Label printer (62 × 29 mm)', width: 62, height: 29, across: 1, down: 1, top: 0, left: 0, gap: 0 },
}
const MOST = 500
const KEY = 'flowdesk:label-paper'
const LOCAL = /^(localhost|127\.|\[::1\])/

/** Labels for the assets a list showed. A phone's camera opens the asset from one. */
export default function AssetLabels() {
  const [params] = useSearchParams()
  const [assets, setAssets] = useState<AssetListItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [left, setLeft] = useState<Set<string>>(new Set())
  const [paper, setPaper] = useState(() => (localStorage.getItem(KEY) ?? '') in PAPERS ? localStorage.getItem(KEY)! : 'a24')
  const [skip, setSkip] = useState(0)
  const one = params.get('one')
  const query = new URLSearchParams(params)
  for (const key of ['page', 'pageSize', 'one']) query.delete(key)
  const search = query.toString()

  useEffect(() => {
    let current = true
    async function load() {
      const all: AssetListItem[] = []
      let found = 0
      for (let page = 1; all.length < MOST; page++) {
        const next = await api<Page<AssetListItem>>(`/assets?${search}&pageSize=100&page=${page}`)
        all.push(...next.items)
        found = next.total
        if (!next.items.length || all.length >= found) break
      }
      if (!current) return
      const wanted = one ? all.filter((a) => a.id === one) : all
      setAssets(wanted)
      setTotal(one ? wanted.length : found)
    }
    load().catch(() => current && setError('Could not load the assets. Reload the page to try again.'))
    return () => {
      current = false
    }
  }, [search, one])

  const p = PAPERS[paper]
  const each = p.across * p.down
  const chosen = (assets ?? []).filter((a) => !left.has(a.id))
  // Labels already used at the top of a sheet stay empty.
  const cells: (AssetListItem | null)[] = [...Array.from({ length: each > 1 ? Math.min(skip, each - 1) : 0 }, () => null), ...chosen]
  const sheets = Array.from({ length: Math.ceil(cells.length / each) }, (_, i) => cells.slice(i * each, (i + 1) * each))
  const sheet = each > 1 ? { width: 210, height: 297 } : { width: p.width, height: p.height }
  const size = Math.min(p.height - 6, 30)
  const toggle = (id: string) =>
    setLeft((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return (
    <section className="labels-page">
      <RecordHeader
        back={{ to: '/assets', label: 'Assets' }}
        title={one ? 'Print a label' : 'Print labels'}
        meta="Scan one with a phone’s camera to open the asset. People sign in first, and see only what they may."
        actions={
          <button type="button" disabled={!chosen.length} onClick={() => window.print()}>
            Print {chosen.length === 1 ? '1 label' : `${chosen.length} labels`}
          </button>
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {LOCAL.test(window.location.host) && (
        <p className="notice">
          These labels would lead to {window.location.origin}, which only this computer can open. Open FlowDesk at the address everyone uses, then print.
        </p>
      )}
      {!assets && !error && <Loading />}
      {assets && (
        <>
          <div className="form labels-options">
            <label>
              Labels
              <select
                value={paper}
                onChange={(e) => {
                  setPaper(e.target.value)
                  localStorage.setItem(KEY, e.target.value)
                }}
              >
                {Object.entries(PAPERS).map(([key, x]) => (
                  <option key={key} value={key}>
                    {x.label}
                  </option>
                ))}
              </select>
              <span className="hint">In the print window, choose 100% size and no margins.</span>
            </label>
            {each > 1 && (
              <label>
                Labels already used on the first sheet
                <input type="number" min={0} max={each - 1} value={skip} onChange={(e) => setSkip(Math.max(0, Math.min(each - 1, Math.trunc(Number(e.target.value)) || 0)))} />
              </label>
            )}
            {!one && assets.length > 0 && (
              <details>
                <summary>
                  {chosen.length} of {assets.length} chosen
                </summary>
                <div className="check-grid">
                  {assets.map((a) => (
                    <label key={a.id} className="check">
                      <input type="checkbox" checked={!left.has(a.id)} onChange={() => toggle(a.id)} />
                      {a.tag} {a.name}
                    </label>
                  ))}
                </div>
              </details>
            )}
            {total > assets.length && <p className="muted small">The first {MOST} of {total} assets. Filter the list to print the others.</p>}
          </div>
          {!assets.length && <p className="muted">No assets here to print labels for.</p>}
          {/* The paper's own size, so what's printed lines up with the labels on it. */}
          <style>{`@page { size: ${sheet.width}mm ${sheet.height}mm; margin: 0 }`}</style>
          <div className="label-sheets">
            {sheets.map((cellsHere, i) => (
              <div
                key={i}
                className="label-sheet"
                style={{ width: `${sheet.width}mm`, height: `${sheet.height}mm`, padding: `${p.top}mm 0 0 ${p.left}mm`, gridTemplateColumns: `repeat(${p.across}, ${p.width}mm)`, gridAutoRows: `${p.height}mm`, columnGap: `${p.gap}mm` }}
              >
                {cellsHere.map((a, n) =>
                  a ? (
                    <div key={a.id} className={p.height < 25 ? 'asset-label tiny' : 'asset-label'} style={{ gridTemplateColumns: `${size}mm minmax(0, 1fr)` }}>
                      {/* Its id, which stays when the tag is changed. */}
                      <QrCode text={`${window.location.origin}/assets/${a.id}`} label={`Code for ${a.tag}`} />
                      <div>
                        <strong>{a.tag}</strong>
                        <span>{a.name}</span>
                        {a.serial && p.height >= 25 && <span>Serial {a.serial}</span>}
                      </div>
                    </div>
                  ) : (
                    <div key={`used-${n}`} className="label-used" />
                  ),
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
