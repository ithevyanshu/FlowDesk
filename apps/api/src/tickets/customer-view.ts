import { ForbiddenException } from '@nestjs/common';
import type { CreateTicketDto, ListTicketsQuery } from './tickets.schemas.js';

/** What a ticket's page gets, of which a customer sees part. */
interface TicketView {
  id: string;
  number: string;
  type: unknown;
  status: unknown;
  title: string;
  description: string;
  formData: unknown;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  closedAt: Date | null;
  resolutionNote: string | null;
  requester: { id: string; name: string; email: string };
  catalogItem: unknown;
  allowedTransitions: unknown;
  canCancel: boolean;
  canComment: boolean;
  affectsMe: boolean;
  mergedInto: unknown;
  merged: unknown;
}

/**
 * A ticket as a customer sees it. Named field by field, so one added to tickets later stays inside
 * until someone puts it here: who works on it, its queue, priority, SLA, subtasks, history and the
 * columns admins added are the desk's own.
 */
export function ticketForCustomer<T extends TicketView>(t: T): T {
  const shown = {
    id: t.id,
    number: t.number,
    type: t.type,
    status: t.status,
    title: t.title,
    description: t.description,
    formData: t.formData,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    resolvedAt: t.resolvedAt,
    closedAt: t.closedAt,
    resolutionNote: t.resolutionNote,
    requester: { id: t.requester.id, name: t.requester.name },
    catalogItem: t.catalogItem,
    allowedTransitions: t.allowedTransitions,
    canCancel: t.canCancel,
    canComment: t.canComment,
    affectsMe: t.affectsMe,
    mergedInto: t.mergedInto,
    merged: t.merged,
    // Nothing to see, in the shape the page expects.
    assignee: null,
    group: null,
    category: null,
    company: null,
    contact: null,
    problem: null,
    parent: null,
    children: [],
    openChildren: [],
    openSubtasks: [],
    affected: [],
    slas: [],
    custom: {},
    editable: {},
    canEdit: false,
    canMerge: false,
    canLink: false,
    canAddSubtask: false,
    canAddWorkNote: false,
    needsTime: false,
  };
  return shown as unknown as T;
}

/** A ticket in a list, for a customer. */
export const rowForCustomer = (t: { id: string; number: string; type: unknown; status: unknown; title: string; requesterName: string; createdAt: Date; updatedAt: Date }) => ({
  id: t.id,
  number: t.number,
  type: t.type,
  status: t.status,
  title: t.title,
  requesterName: t.requesterName,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const LIST = ['page', 'pageSize', 'status', 'type', 'q', 'requester'];
/** Filtering or sorting by a field they can't see would let customers work out what's in it. */
export function checkCustomerQuery(query: ListTicketsQuery) {
  const other = Object.entries(query).filter(([key, value]) => value !== undefined && !LIST.includes(key));
  if (other.length || (query.requester && query.requester !== 'me' && query.requester !== 'involved')) throw new ForbiddenException('You can’t filter by that');
}

const RAISE = ['type', 'title', 'description', 'catalogItemId', 'formData'];
/** Priority, category, custom columns and the like are for the desk to set. */
export function checkCustomerTicket(input: CreateTicketDto) {
  const other = Object.entries(input).filter(([key, value]) => value !== undefined && !RAISE.includes(key));
  if (other.length) throw new ForbiddenException(`You can’t set ${other.map(([key]) => key).join(', ')}`);
}
