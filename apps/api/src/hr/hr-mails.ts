import { Injectable, type OnModuleInit } from '@nestjs/common';
import { withOrg } from '../tenancy/tenant.js';
import { HrMailSource, type HrMailContent } from '../notifications/hr.mail.js';
import type { HrEvent } from '../notifications/notification-events.js';
import { leaveActions } from './leave/leave-links.js';
import { LeaveService } from './leave/leave.service.js';

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayText = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
const spanText = (r: { fromDay: string; toDay: string; days: number }) => `${r.fromDay === r.toDay ? dayText(r.fromDay) : `${dayText(r.fromDay)} to ${dayText(r.toDay)}`} (${r.days} ${r.days === 1 ? 'day' : 'days'})`;

type Make = (event: HrEvent, recipient: { id: string }) => Promise<HrMailContent | null>;

/**
 * What HR's emails say. Email is less private than FlowDesk, so they carry names and dates and never
 * a leave type, a reason or an amount: those are behind the button.
 */
@Injectable()
export class HrMails implements OnModuleInit {
  constructor(
    private readonly source: HrMailSource,
    private readonly leave: LeaveService,
  ) {}

  onModuleInit() {
    this.source.compose = (event, recipient) => withOrg(recipient.orgId, async () => this.kinds[event.kind]?.(event, recipient) ?? null);
  }

  private readonly kinds: Record<string, Make> = {
    leave_requested: (event, recipient) => this.toDecide(event, recipient, 'has asked for leave'),
    leave_reminder: (event, recipient) => this.toDecide(event, recipient, 'is still waiting for an answer about leave'),
    leave_decided: async (event) => {
      const r = await this.leave.byId(event.hrId);
      if (!r || r.state === 'pending') return null;
      return {
        subject: `Your leave ${r.number} is ${r.state}`,
        lines: [`Your leave ${spanText(r)} is ${r.state}${r.decidedBy ? `, by ${r.decidedBy}` : ''}.`, ...(r.state === 'declined' ? ['They said why: open it to see.'] : [])],
        path: '/people/leave',
        button: 'Open my leave',
      };
    },
  };

  private async toDecide(event: HrEvent, recipient: { id: string }, what: string): Promise<HrMailContent | null> {
    const r = await this.leave.byId(event.hrId);
    if (!r || r.state !== 'pending') return null;
    return {
      subject: `${r.employee.name} ${what} (${r.number})`,
      lines: [`${r.employee.name} ${what}: ${spanText(r)}.`],
      actions: leaveActions(r.id, recipient.id),
      path: '/people/leave/team',
      button: 'See it with the team’s calendar',
    };
  }
}
