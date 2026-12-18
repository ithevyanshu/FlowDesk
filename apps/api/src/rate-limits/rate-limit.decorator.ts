import { SetMetadata } from '@nestjs/common';

/**
 * Limits on top of the per-person request limit that every signed-in call counts against:
 * - signin: guesses at a password (sign-in, sign-up, changing your password); not plan-based.
 * - ai: a message to an AI agent, per person and for the workspace.
 * - topics: a topic step.
 * - links: opening and using the links in emails that need no sign-in; per address, not plan-based.
 * - records: a new ticket, comment, subtask or article.
 */
export type LimitGroup = 'signin' | 'ai' | 'topics' | 'links' | 'records';

export const RATE_LIMIT_GROUPS = 'flowdesk:rate-limit-groups';

export const RateLimit = (...groups: LimitGroup[]) => SetMetadata(RATE_LIMIT_GROUPS, groups);
