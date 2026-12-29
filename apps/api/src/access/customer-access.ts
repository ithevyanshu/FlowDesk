import { applyDecorators, ForbiddenException, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { AccessTable, AclOperation } from '../database/schema.js';
import { isCustomer, type User } from '../users/user.js';

/**
 * What a customer can do: someone from outside, signed in to follow their tickets. It's fixed here,
 * and access rules never apply to them, so no rule an admin writes can open the desk to outsiders.
 * Of articles, catalog items, services and notices they get only those marked for customers, and of
 * tickets only those AccessService.ticketReadFilter lets through.
 */
export const CUSTOMER_CAN: Partial<Record<AccessTable, readonly AclOperation[]>> = {
  incidents: ['read', 'create', 'write'],
  requests: ['read', 'create', 'write'],
  catalog: ['read'],
  knowledge: ['read'],
  services: ['read'],
  status_notices: ['read'],
};

const OPEN_TO_CUSTOMERS = 'flowdesk:open-to-customers';

/**
 * Lets customers call this endpoint. Everything without it refuses them, new endpoints included.
 * Before adding it: what the handler returns must be made for outsiders, field by field.
 */
export const OpenToCustomers = () => applyDecorators(SetMetadata(OPEN_TO_CUSTOMERS, true));

/** Refuses customers wherever OpenToCustomers doesn't let them in. Runs after sign-in has set request.user. */
@Injectable()
export class CustomerGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    // Queue and other workers have nobody signed in.
    if (context.getType() !== 'http') return true;
    const user = context.switchToHttp().getRequest<{ user?: User }>().user;
    // Only on the method: marking a whole controller would open what's added to it later.
    if (!isCustomer(user) || Reflect.getMetadata(OPEN_TO_CUSTOMERS, context.getHandler())) return true;
    throw new ForbiddenException('This isn’t part of the customer portal');
  }
}
