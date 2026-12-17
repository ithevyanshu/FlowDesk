import {
  BookOpen,
  CircleStop,
  FilePlus2,
  GitBranch,
  MessageCircleQuestion,
  MessageSquareText,
  PenLine,
  Play,
  ShoppingBag,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { PRIORITY_LABEL, STATUS_LABEL, type Priority, type TicketStatus } from '../api'

export type BlockType =
  | 'start'
  | 'message'
  | 'ask'
  | 'condition'
  | 'search_articles'
  | 'create_incident'
  | 'create_request'
  | 'update_ticket'
  | 'create_article'
  | 'end'

export type Audience = 'portal' | 'desk' | 'both'
export const AUDIENCE_LABEL: Record<Audience, string> = { portal: 'Portal (AgentDesk)', desk: 'Desk (Agent Panel)', both: 'Portal and desk' }

export interface FlowNode {
  id: string
  type: BlockType
  position: { x: number; y: number }
  data: Record<string, unknown>
}
export interface FlowEdge {
  id: string
  source: string
  sourceHandle?: string | null
  target: string
}

export interface Topic {
  id: string
  name: string
  description: string
  keywords: string[]
  audience: Audience
  enabled: boolean
  flow: { nodes: FlowNode[]; edges: FlowEdge[] }
  createdAt: string
  updatedAt: string
}

/** What the chat knows about a topic it can start. */
export interface TopicSummary {
  id: string
  name: string
  description: string
  keywords: string[]
}

/** Blocks as the palette and canvas show them; `group` orders the palette. */
export const BLOCKS: Record<BlockType, { label: string; icon: LucideIcon; group: 'talk' | 'logic' | 'records'; help: string; data: () => Record<string, unknown> }> = {
  start: { label: 'Start', icon: Play, group: 'talk', help: 'Where every run begins.', data: () => ({}) },
  message: { label: 'Message', icon: MessageSquareText, group: 'talk', help: 'Says something.', data: () => ({ text: '' }) },
  ask: { label: 'Ask a question', icon: MessageCircleQuestion, group: 'talk', help: 'Waits for a typed answer, or a pick from buttons.', data: () => ({ question: '', variable: 'answer', choices: [] }) },
  end: { label: 'End', icon: CircleStop, group: 'talk', help: 'Says goodbye and finishes.', data: () => ({ text: '' }) },
  condition: { label: 'If', icon: GitBranch, group: 'logic', help: 'Goes one of two ways by an answer.', data: () => ({ variable: 'answer', operator: 'equals', value: '' }) },
  search_articles: { label: 'Search articles', icon: BookOpen, group: 'records', help: 'Shows up to three help articles.', data: () => ({ query: '{answer}' }) },
  create_incident: { label: 'Create incident', icon: TriangleAlert, group: 'records', help: 'Raises an incident for the person chatting.', data: () => ({ title: '', description: '', priority: null, variable: 'ticket' }) },
  create_request: { label: 'Create request', icon: ShoppingBag, group: 'records', help: 'Requests a catalog item for them.', data: () => ({ catalogItemId: '', title: '', description: '', variable: 'ticket' }) },
  update_ticket: { label: 'Update ticket', icon: PenLine, group: 'records', help: 'Replies on, moves or re-prioritises a ticket.', data: () => ({ ref: '{ticket}', action: 'comment', value: '', note: '' }) },
  create_article: { label: 'Create article', icon: FilePlus2, group: 'records', help: 'Saves a draft help article (writers only).', data: () => ({ title: '', body: '', variable: 'article' }) },
}

export const PALETTE: { title: string; types: BlockType[] }[] = [
  { title: 'Conversation', types: ['message', 'ask', 'end'] },
  { title: 'Logic', types: ['condition'] },
  { title: 'Records', types: ['search_articles', 'create_incident', 'create_request', 'update_ticket', 'create_article'] },
]

export const OPERATOR_LABEL = { equals: 'is', contains: 'contains', is_empty: 'is empty', not_empty: 'is not empty' } as const

/** The ways out of a block, matching the server's check: one per choice, yes/no, or next. */
export function handlesOf(type: BlockType, data: Record<string, unknown>): { id: string; label?: string }[] {
  if (type === 'end') return []
  if (type === 'condition') return [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]
  if (type === 'ask') {
    const choices = (data.choices as string[] | undefined) ?? []
    if (choices.length) return choices.map((c, i) => ({ id: `choice-${i}`, label: c || `Choice ${i + 1}` }))
  }
  return [{ id: 'next' }]
}

const clip = (s: unknown, n = 60) => {
  const t = String(s ?? '').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** One line under a block's title on the canvas, so the flow reads without opening every block. */
export function summaryOf(type: BlockType, d: Record<string, unknown>, catalogName?: (id: string) => string | undefined): string {
  switch (type) {
    case 'start':
      return 'When the topic starts'
    case 'message':
    case 'end':
      return clip(d.text) || (type === 'end' ? 'Finishes quietly' : 'No text yet')
    case 'ask':
      return d.question ? `${clip(d.question, 48)} → {${String(d.variable)}}` : 'No question yet'
    case 'condition':
      return `{${String(d.variable)}} ${OPERATOR_LABEL[d.operator as keyof typeof OPERATOR_LABEL] ?? ''}${['equals', 'contains'].includes(String(d.operator)) ? ` “${clip(d.value, 20)}”` : ''}`
    case 'search_articles':
      return `For “${clip(d.query, 40)}”`
    case 'create_incident':
      return d.title ? `“${clip(d.title, 40)}”${d.priority ? `, ${String(d.priority)}` : ''}` : 'No title yet'
    case 'create_request':
      return catalogName?.(String(d.catalogItemId)) ?? 'Pick a catalog item'
    case 'update_ticket':
      return d.action === 'comment'
        ? `Reply on ${String(d.ref)}`
        : d.action === 'status'
          ? `${String(d.ref)} to ${STATUS_LABEL[d.value as TicketStatus] ?? '…'}`
          : `${String(d.ref)} to ${String(d.value || '…')}`
    case 'create_article':
      return d.title ? `Draft “${clip(d.title, 40)}”` : 'No title yet'
  }
}

export const PRIORITY_OPTIONS = Object.keys(PRIORITY_LABEL) as Priority[]
export const STATUS_OPTIONS = Object.keys(STATUS_LABEL) as TicketStatus[]

/** A new topic: Start, a greeting, and an End, already joined up. */
export function starterFlow(): Topic['flow'] {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: {} },
      { id: 'hello', type: 'message', position: { x: 0, y: 140 }, data: { text: 'Hi {user_first_name}, let’s sort this out.' } },
      { id: 'end', type: 'end', position: { x: 0, y: 300 }, data: { text: '' } },
    ],
    edges: [
      { id: 'e-start', source: 'start', sourceHandle: 'next', target: 'hello' },
      { id: 'e-hello', source: 'hello', sourceHandle: 'next', target: 'end' },
    ],
  }
}

export const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`
