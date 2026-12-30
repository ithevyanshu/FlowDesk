// Notification rules: who hears when a record starts to meet some conditions (apps/api/src/notification-rules).
import type { Role, User } from './api'
import { assetFilterFields } from './assets'
import { changeFilterFields } from './changes'
import type { FilterField } from './conditions'
import { companyFilterFields, contactFilterFields } from './crm'
import { dealFilterFields } from './deals'
import type { Tables } from './fields'
import { subtaskFilterFields, ticketFilterFields } from './filterFields'
import { problemFilterFields } from './problems'

export type RuleTable = 'incidents' | 'requests' | 'subtasks' | 'problems' | 'changes' | 'assets' | 'companies' | 'contacts' | 'deals'
export const RULE_TABLE_LABEL: Record<RuleTable, string> = {
  incidents: 'Incidents',
  requests: 'Service requests',
  subtasks: 'Subtasks',
  problems: 'Problems',
  changes: 'Changes',
  assets: 'Assets',
  companies: 'Companies',
  contacts: 'Contacts',
  deals: 'Deals',
}

export interface RuleInput {
  name: string
  table: RuleTable
  /** An encoded query, as lists use. */
  conditions: string
  recipients: { people: string[]; userIds: string[]; groupIds: string[]; roles: Role[] }
  subject: string
  message: string
  byEmail: boolean
  inApp: boolean
  repeatHours: number | null
  tellExisting: boolean
  active: boolean
}
export interface Rule extends RuleInput {
  id: string
  startedAt: string | null
  lastSentAt: string | null
  lastError: string | null
  updatedAt: string
}
export interface RuleDetail extends Rule {
  users: { id: string; name: string; email: string; active: boolean }[]
  groups: { id: string; name: string }[]
  sent: { id: string; title: string; to: string; byEmail: boolean; inApp: boolean; createdAt: string }[]
}
export interface RuleOptions {
  tables: { key: RuleTable; people: { key: string; label: string }[]; words: string[] }[]
  roles: Role[]
}

/** The fields a rule's conditions can use: the ones its list filters on. */
export function ruleFields(me: User, table: RuleTable, tables: Tables): FilterField[] {
  const info = tables[table]
  switch (table) {
    case 'incidents':
      return ticketFilterFields(me, 'incident', info)
    case 'requests':
      return ticketFilterFields(me, 'service_request', info)
    case 'subtasks':
      return subtaskFilterFields(info)
    case 'problems':
      return problemFilterFields(info)
    case 'changes':
      return changeFilterFields(info)
    case 'assets':
      return assetFilterFields(me, info)
    case 'companies':
      return companyFilterFields(info)
    case 'contacts':
      return contactFilterFields(info)
    case 'deals':
      return dealFilterFields(info)
  }
}
