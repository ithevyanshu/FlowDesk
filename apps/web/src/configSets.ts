// Shared by the config set pages and the top bar.

export type SetState = 'in_progress' | 'complete' | 'ignore' | 'retrieved' | 'committed' | 'backed_out'
export const STATE_LABEL: Record<SetState, string> = {
  in_progress: 'In progress',
  complete: 'Complete',
  ignore: 'Ignore',
  retrieved: 'Retrieved, not committed',
  committed: 'Committed',
  backed_out: 'Backed out',
}

export interface SetSummary {
  id: string
  name: string
  description: string
  state: SetState
  isDefault: boolean
  sourceName: string | null
  signed: boolean
  createdBy: string | null
  updatedAt: string
  committedAt: string | null
  entries: number
}

/** Tells the top bar's "Config set" link to look again. */
export const currentChanged = () => window.dispatchEvent(new Event('config-set-changed'))
