import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TIME_ZONE } from '../crm/days.js';
import { withOrg } from '../tenancy/tenant.js';
import { HrMailSource, type HrMailContent } from '../notifications/hr.mail.js';
import type { HrEvent } from '../notifications/notification-events.js';
import { leaveActions } from './leave/leave-links.js';
import { AttendanceService } from './attendance/attendance.service.js';
import { LeaveService } from './leave/leave.service.js';
import { DocumentsService } from './documents/documents.service.js';
import { monthText } from './pay/pay-inputs.service.js';
import { PayrollService } from './pay/payroll.service.js';
import { ReviewsService } from './reviews/reviews.service.js';
import { HiringService } from './hiring/hiring.service.js';
import { ChecklistsService } from './people-moves/checklists.service.js';

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayText = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
const TIME = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TIME_ZONE });
const timeText = (at: Date) => TIME.format(at);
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
    private readonly checklists: ChecklistsService,
    private readonly documents: DocumentsService,
    private readonly attendance: AttendanceService,
    private readonly payroll: PayrollService,
    private readonly reviews: ReviewsService,
    private readonly hiring: HiringService,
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
        path: '/hr/leave',
        button: 'Open my leave',
      };
    },
    checklist_started: async (event) => {
      const list = await this.checklists.forMail('list', event.hrId);
      if (!list) return null;
      const what = list.kind === 'joining' ? 'first day' : 'last working day';
      return { subject: `Things to do: ${list.name}’s ${what}`, lines: [`${list.name}’s ${what} is ${dayText(list.day)}. Some of what has to happen is yours to do.`], path: '/hr/tasks', button: 'See my tasks' };
    },
    task_due: async (event) => {
      const task = await this.checklists.forMail('task', event.hrId);
      return task ? { subject: `To do: ${task.title}`, lines: [`“${task.title}”, for ${task.name}, was due by ${dayText(task.dueOn)}.`], path: '/hr/tasks', button: 'See my tasks' } : null;
    },
    document_expiring: async (event) => {
      const document = await this.documents.forMail(event.hrId);
      return document?.expiresOn ? { subject: `A document of ${document.name} runs out on ${dayText(document.expiresOn)}`, lines: [`One of the documents on ${document.name}’s record runs out on ${dayText(document.expiresOn)}. Ask for a new one, and change the date or add the new file.`], path: `/hr/people/${document.number}`, button: 'Open their record' } : null;
    },
    review_opened: async (event) => {
      const r = await this.reviews.forMail(event.hrId);
      return r && !r.closedAt && !r.selfDoneAt ? { subject: `Your review: ${r.cycle}`, lines: [`It’s time to write your part of ${r.cycle}. Finish it by ${dayText(r.selfDue)}.`], path: `/hr/reviews/${event.hrId}`, button: 'Write my part' } : null;
    },
    review_self_due: async (event) => {
      const r = await this.reviews.forMail(event.hrId);
      return r && !r.closedAt && !r.selfDoneAt && !r.managerDoneAt ? { subject: `Your part of ${r.cycle} is due`, lines: [`Your part of ${r.cycle} was due by ${dayText(r.selfDue)}, and isn’t finished.`], path: `/hr/reviews/${event.hrId}`, button: 'Write my part' } : null;
    },
    review_to_write: async (event) => {
      const r = await this.reviews.forMail(event.hrId);
      return r && !r.closedAt && !r.managerDoneAt ? { subject: `${r.name} finished their part of ${r.cycle}`, lines: [`${r.name} finished their part of ${r.cycle}. Yours is due by ${dayText(r.managerDue)}.`], path: `/hr/reviews/${event.hrId}`, button: 'Read it and write mine' } : null;
    },
    review_manager_due: async (event) => {
      const r = await this.reviews.forMail(event.hrId);
      return r && !r.closedAt && !r.managerDoneAt ? { subject: `The review of ${r.name} is due`, lines: [`Your part of ${r.cycle} for ${r.name} was due by ${dayText(r.managerDue)}, and isn’t finished.`], path: `/hr/reviews/${event.hrId}`, button: 'Write my part' } : null;
    },
    review_ready: async (event) => {
      const r = await this.reviews.forMail(event.hrId);
      return r?.managerDoneAt ? { subject: `Your review is ready: ${r.cycle}`, lines: [`Your review for ${r.cycle} is ready to read.`], path: `/hr/reviews/${event.hrId}`, button: 'Read my review' } : null;
    },
    candidate_added: async (event) => {
      const c = await this.hiring.candidateForMail(event.hrId);
      return c ? { subject: `A candidate for ${c.opening}: ${c.name}`, lines: [`${c.name} was added as a candidate for ${c.opening}, which you’re hiring for.`], path: `/hr/candidates/${event.hrId}`, button: 'Open their application' } : null;
    },
    interview_planned: async (event) => {
      const i = await this.hiring.interviewForMail(event.hrId);
      return i && !i.cancelledAt ? { subject: `Interview: ${i.name}, ${timeText(i.startsAt)}`, lines: [`You’re interviewing ${i.name} for ${i.opening} on ${timeText(i.startsAt)}, for ${i.minutes} minutes.`, ...(i.place ? [`Where: ${i.place}`] : []), 'Their CV is in FlowDesk, and so is the place to say what you thought.'], path: `/hr/candidates/${i.candidateId}`, button: 'Open their CV' } : null;
    },
    interview_cancelled: async (event) => {
      const i = await this.hiring.interviewForMail(event.hrId);
      return i?.cancelledAt ? { subject: `Cancelled: interview with ${i.name}, ${timeText(i.startsAt)}`, lines: [`The interview with ${i.name} on ${timeText(i.startsAt)} is cancelled.`], path: '/hr/interviews', button: 'See my interviews' } : null;
    },
    feedback_due: async (event) => {
      const i = await this.hiring.interviewForMail(event.hrId);
      return i && !i.cancelledAt ? { subject: `What did you think of ${i.name}?`, lines: [`You interviewed ${i.name} for ${i.opening} on ${timeText(i.startsAt)}. Say what you thought, so they get an answer soon.`], path: `/hr/candidates/${i.candidateId}`, button: 'Say what I thought' } : null;
    },
    pay_ready: async (event) => {
      const month = await this.payroll.slipMonth(event.hrId);
      return month ? { subject: `Your payslip for ${monthText(month)}`, lines: [`Your payslip for ${monthText(month)} is ready.`], path: '/hr/payslips', button: 'Open my payslips' } : null;
    },
    payslip_ready: async (event) => {
      const document = await this.documents.forMail(event.hrId);
      return document?.period ? { subject: `Your payslip for ${monthText(document.period)}`, lines: [`Your payslip for ${monthText(document.period)} is on your record.`], path: `/hr/people/${document.number}`, button: 'Open my record' } : null;
    },
    attendance_asked: async (event) => {
      const c = await this.attendance.byId(event.hrId);
      return c?.state === 'pending' ? { subject: `${c.employee.name} asks to correct ${dayText(c.day)}`, lines: [`${c.employee.name} says their attendance on ${dayText(c.day)} isn’t right.`], path: '/hr/attendance/team', button: 'See what they ask' } : null;
    },
    attendance_decided: async (event) => {
      const c = await this.attendance.byId(event.hrId);
      return c && c.state !== 'pending' ? { subject: `Your correction for ${dayText(c.day)} is ${c.state}`, lines: [`Your attendance on ${dayText(c.day)} ${c.state === 'approved' ? 'was corrected' : 'stays as it was'}.`], path: '/hr/attendance', button: 'Open my attendance' } : null;
    },
  };

  private async toDecide(event: HrEvent, recipient: { id: string }, what: string): Promise<HrMailContent | null> {
    const r = await this.leave.byId(event.hrId);
    if (!r || r.state !== 'pending') return null;
    return {
      subject: `${r.employee.name} ${what} (${r.number})`,
      lines: [`${r.employee.name} ${what}: ${spanText(r)}.`],
      actions: leaveActions(r.id, recipient.id),
      path: '/hr/leave/team',
      button: 'See it with the team’s calendar',
    };
  }
}
