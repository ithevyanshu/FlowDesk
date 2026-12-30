import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { deals } from '../database/schema.js';
import { hasRole, isCustomer, type User } from '../users/user.js';

/** Companies follow the access control rules for their table; with the CRM off those let nobody in. */
@Policy()
export class CompanyPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'companies', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'companies', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'companies', 'write');
  }
}

@Policy()
export class ContactPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'contacts', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'contacts', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'contacts', 'write');
  }

  /** It can't be undone, so it takes an admin whatever the rules say. */
  erase(user: User | null) {
    return hasRole(user, 'admin') && this.update(user);
  }
}

/** Activities have no rules of their own: each follows the company, contact or deal it's on (ActivitiesService). */
@Policy()
export class ActivityPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return (['companies', 'contacts', 'deals'] as const).some((table) => this.access.can(user, table, 'read'));
  }
}

/** The CRM portal is for customers alone: the workspace has the records themselves. */
@Policy()
export class CrmPortalPolicy {
  use(user: User | null) {
    return !!user && isCustomer(user);
  }
}

/** What a deal's rules look at. */
type DealFacts = Pick<typeof deals.$inferSelect, 'ownerId'>;

/** Deals follow the rules for their table too, which may let someone in to the ones they own only. */
@Policy()
export class DealPolicy {
  constructor(private readonly access: AccessService) {}

  /** Any deal at all: whether there's a list to show. */
  read(user: User | null) {
    return this.access.can(user, 'deals', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'deals', 'create');
  }

  view(user: User | null, deal: DealFacts) {
    return this.access.canDeal(user, 'read', deal);
  }

  update(user: User | null, deal: DealFacts) {
    return this.access.canDeal(user, 'write', deal);
  }

  /** Give deals to other people: only for those who may change every deal, or someone's would slip out of their own sight. */
  assign(user: User | null) {
    return this.access.dealScope(user, 'write') === 'all';
  }

  /** The stages every deal goes through. */
  setUp(user: User | null) {
    return hasRole(user, 'admin', 'sales_manager') && this.access.inUse('deals', user!.orgId);
  }
}
