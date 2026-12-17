/**
 * Usage plans and their limits. A workspace's plan sets its limits, and per-workspace overrides
 * adjust single values (a bigger AI allowance, say). A subscription only has to set
 * `organisations.plan` (and, for custom deals, `organisations.rate_limits`); nothing else reads plans.
 */
export const PLANS = ['free', 'standard', 'business', 'enterprise'] as const;
export type Plan = (typeof PLANS)[number];

export interface PlanLimits {
  /** Requests to the API, per person, per minute. */
  apiPerMinute: number;
  /** Messages to AI agents (AgentDesk and the Agent Panel), per person, per hour. */
  aiMessagesPerHour: number;
  /** Messages to AI agents across the whole workspace, per day: caps spend on its provider keys. */
  aiMessagesPerDay: number;
  /** Topic turns, per person, per minute. */
  topicRunsPerMinute: number;
  /** New tickets, comments, subtasks and articles, per person, per hour. */
  recordsPerHour: number;
}

export const LIMIT_KEYS = ['apiPerMinute', 'aiMessagesPerHour', 'aiMessagesPerDay', 'topicRunsPerMinute', 'recordsPerHour'] as const satisfies readonly (keyof PlanLimits)[];

export const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  apiPerMinute: 'Requests per person, per minute',
  aiMessagesPerHour: 'AI messages per person, per hour',
  aiMessagesPerDay: 'AI messages for the workspace, per day',
  topicRunsPerMinute: 'Topic steps per person, per minute',
  recordsPerHour: 'New tickets, comments and articles per person, per hour',
};

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { apiPerMinute: 120, aiMessagesPerHour: 20, aiMessagesPerDay: 100, topicRunsPerMinute: 20, recordsPerHour: 60 },
  standard: { apiPerMinute: 300, aiMessagesPerHour: 60, aiMessagesPerDay: 1_000, topicRunsPerMinute: 60, recordsPerHour: 300 },
  business: { apiPerMinute: 600, aiMessagesPerHour: 200, aiMessagesPerDay: 5_000, topicRunsPerMinute: 120, recordsPerHour: 1_000 },
  enterprise: { apiPerMinute: 1_200, aiMessagesPerHour: 500, aiMessagesPerDay: 20_000, topicRunsPerMinute: 300, recordsPerHour: 3_000 },
};

/** Single limits set for one workspace, over its plan's. */
export type LimitOverrides = Partial<PlanLimits>;

/** The limits in force: the plan's, with the workspace's overrides on top. Unknown plans count as free. */
export function limitsFor(plan: string, overrides: LimitOverrides | null | undefined): PlanLimits {
  const base = PLAN_LIMITS[(PLANS as readonly string[]).includes(plan) ? (plan as Plan) : 'free'];
  const out = { ...base };
  for (const key of LIMIT_KEYS) {
    const v = overrides?.[key];
    if (typeof v === 'number' && Number.isInteger(v) && v > 0) out[key] = v;
  }
  return out;
}
