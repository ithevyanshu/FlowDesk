// Shared by the pages that pull from another FlowDesk.

export type PullKind = 'config_sets' | 'test' | 'move'
export const KIND_LABEL: Record<PullKind, string> = {
  config_sets: 'Config sets',
  test: 'Copy to test with',
  move: 'Move to another server',
}

export interface PullKey {
  id: string
  name: string
  kind: PullKind
  maskText: boolean
  createdBy: string
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
}

export interface Connection {
  id: string
  name: string
  url: string
  kind: PullKind
  maskText: boolean
  /** The workspace the key was made in. */
  workspace: string
  expiresAt: string
  createdBy: string | null
  createdAt: string
  lastPulledAt: string | null
}

export const isOver = (expiresAt: string) => new Date(expiresAt) <= new Date()
