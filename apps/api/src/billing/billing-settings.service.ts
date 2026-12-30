import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { auditLog, organisations, type BillingSettings, type SellerDetails } from '../database/schema.js';
import { orgId } from '../tenancy/tenant.js';
import { hasRole, type User } from '../users/user.js';
import type { BillingSettingsDto } from './billing.schemas.js';
import { GST_STATES } from './gst.js';

const DEFAULTS: Omit<BillingSettings, 'name'> = { address: '', gstin: '', email: '', phone: '', bank: '', quoteTerms: '', invoiceTerms: '', validDays: 30, dueDays: 30, prefix: 'INV' };

/** Who the workspace's quotes and invoices are from, for admins to set. */
@Injectable()
export class BillingSettingsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  async current(): Promise<BillingSettings & { currency: string }> {
    const [org] = await this.db.select({ name: organisations.name, billing: organisations.billing, currency: organisations.currency }).from(organisations).where(eq(organisations.id, orgId()));
    return { ...DEFAULTS, ...org.billing, name: org.billing.name || org.name, currency: org.currency };
  }

  async show(user: User) {
    if (!this.access.can(user, 'quotes', 'read') && !this.access.can(user, 'invoices', 'read')) throw new ForbiddenException('You can’t see quotes or invoices');
    return { ...(await this.current()), states: GST_STATES, canEdit: hasRole(user, 'admin') };
  }

  async update(user: User, input: BillingSettingsDto) {
    if (!hasRole(user, 'admin') || !this.access.inUse('invoices')) throw new ForbiddenException('Only admins change who invoices are from');
    const { currency: _c, ...before } = await this.current();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(input) as (keyof BillingSettingsDto)[]) if (input[key] !== before[key]) changes[key] = { from: before[key], to: input[key] };
    if (Object.keys(changes).length)
      await this.db.transaction(async (tx) => {
        await tx.update(organisations).set({ billing: { ...before, ...input }, updatedAt: new Date() }).where(eq(organisations.id, orgId()));
        await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId: user.id, action: 'billing_updated', changes });
      });
    return this.show(user);
  }
}

export const sellerOf = ({ name, address, gstin, email, phone, bank }: BillingSettings): SellerDetails => ({ name, address, gstin, email, phone, bank });
