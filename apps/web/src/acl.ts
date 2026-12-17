import type { AclRule, AclRuleList } from './api'

/** The field a rule narrows, by its label. */
export const fieldLabel = (list: AclRuleList | null, rule: Pick<AclRule, 'table' | 'field'>) =>
  rule.field ? (list?.fields[rule.table]?.find((f) => f.field === rule.field)?.label ?? rule.field) : null
