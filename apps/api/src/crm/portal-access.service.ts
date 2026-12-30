import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SignInService } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { CredentialsService } from '../auth/credentials.service.js';
import type { Db } from '../database/db.js';
import { auditLog, contacts, serviceSubscriptions, users } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { isCustomer, type User } from '../users/user.js';
import { UserPolicy } from '../users/user.policy.js';
import { temporaryPassword } from '../users/user-import.js';
import { ContactsService } from './contacts.service.js';
import { ContactPolicy } from './crm.policies.js';
import type { PortalAccessDto } from './crm.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Account = typeof users.$inferSelect;

/** Letting a contact sign in to the customer portal, and stopping them. */
@Injectable()
export class PortalAccessService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly contactsService: ContactsService,
    private readonly credentials: CredentialsService,
    private readonly sessions: SignInService,
  ) {}

  /**
   * Gives a contact an account that opens the customer portal and nothing else, or changes what it
   * shows. A new account's temporary password is returned once, to hand over.
   */
  async give(user: User, id: string, { companyTickets }: PortalAccessDto) {
    const contact = await this.contact(user, id);
    if (companyTickets && !contact.companyId) throw new BadRequestException('Put them at a company first, to show them its tickets');
    const current = await this.linked(contact.userId);
    if (current && isCustomer(current) && current.active && current.passwordHash) {
      if (companyTickets !== contact.seesCompanyTickets)
        await this.db.transaction(async (tx) => {
          await tx.update(contacts).set({ seesCompanyTickets: companyTickets }).where(eq(contacts.id, id));
          await this.audit(tx, id, user.id, 'updated', { seesCompanyTickets: { from: contact.seesCompanyTickets, to: companyTickets } });
        });
      return { contact: await this.contactsService.findOne(user, id), temporaryPassword: null };
    }

    if (!contact.active) throw new BadRequestException('This contact has left. Make them active first');
    if (!contact.email) throw new BadRequestException('Add their email address first: it’s what they sign in with');
    const existing = current ?? (await this.byEmail(contact.email));
    this.checkUsable(existing, contact.email);
    const password = temporaryPassword();
    const account = existing ?? (await this.credentials.register({ email: contact.email, name: contact.name, password, roles: ['customer'], temporary: true }));
    try {
      await this.db.transaction(async (tx) => {
        if (existing) await tx.update(users).set({ roles: ['customer'], active: true }).where(eq(users.id, existing.id));
        const saved = await tx
          .update(contacts)
          .set({ userId: account.id, seesCompanyTickets: companyTickets })
          .where(and(eq(contacts.id, id), inOrg(contacts.orgId), eq(contacts.active, true)))
          .returning({ id: contacts.id });
        if (!saved.length) throw new ConflictException('This contact changed meanwhile. Reload and try again');
        await this.audit(tx, id, user.id, 'portal_given', { seesCompanyTickets: { from: null, to: companyTickets } });
      });
    } catch (e) {
      if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === '23505') throw new ConflictException('Another contact is linked to that account');
      throw e;
    }
    // Last, so that whatever failed above leaves an account nobody can sign in to as this person.
    if (existing) {
      await this.credentials.setPassword(user.id, existing.id, password, { temporary: true });
      await this.sessions.signOutEverywhere(existing.id);
    }
    return { contact: await this.contactsService.findOne(user, id), temporaryPassword: password };
  }

  /** A new temporary password, returned once. The old one and every session stop working. */
  async resetPassword(user: User, id: string) {
    const contact = await this.contact(user, id);
    const account = await this.linked(contact.userId);
    if (!account || !isCustomer(account) || !account.passwordHash) throw new BadRequestException('This contact can’t sign in');
    const password = temporaryPassword();
    await this.credentials.setPassword(user.id, account.id, password, { temporary: true });
    await this.sessions.signOutEverywhere(account.id);
    await this.audit(this.db, id, user.id, 'portal_password_reset', {});
    return { temporaryPassword: password };
  }

  /** Ends their sign-in at once. The account stays, with no way in, as whoever raised their tickets. */
  async remove(user: User, id: string) {
    const contact = await this.contact(user, id);
    const account = await this.linked(contact.userId);
    if (!account || !isCustomer(account) || !account.passwordHash) throw new BadRequestException('This contact can’t sign in');
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: null }).where(eq(users.id, account.id));
      await tx.update(contacts).set({ seesCompanyTickets: false }).where(eq(contacts.id, id));
      await tx.delete(serviceSubscriptions).where(eq(serviceSubscriptions.userId, account.id));
      await this.audit(tx, id, user.id, 'portal_removed', {});
    });
    await this.sessions.signOutEverywhere(account.id);
    return this.contactsService.findOne(user, id);
  }

  /** Erases a contact, and with them the account that was only there for the portal. */
  async erase(user: User, id: string) {
    const accountId = await this.contactsService.erase(user, id);
    if (accountId) await this.sessions.signOutEverywhere(accountId);
    return this.contactsService.findOne(user, id);
  }

  /** Only an account that is a customer's already, or one an email made that nobody ever signed in to. */
  private checkUsable(account: Account | undefined, email: string) {
    if (!account) return;
    if (account.orgId !== orgId()) throw new ConflictException(`${email} can’t be used: it already has an account`);
    if (isCustomer(account)) return;
    if (account.passwordHash || account.roles.some((r) => r !== 'requester'))
      throw new ConflictException(`${email} belongs to someone who works here. A customer’s account can’t be the same one`);
  }

  private async linked(userId: string | null) {
    if (!userId) return undefined;
    return this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
  }

  /** In any workspace: an email address is one account. */
  private byEmail(email: string) {
    return this.db.query.users.findFirst({ where: eq(users.email, email) });
  }

  /** It makes an account, so it takes the right to manage people as well as contacts. */
  private async contact(user: User, id: string) {
    await this.authorizationService.authorize(ContactPolicy, 'update', user);
    if (!(await this.authorizationService.can(UserPolicy, 'manage', user))) throw new ForbiddenException('Only someone who manages people here can let a customer sign in');
    const contact = await this.db.query.contacts.findFirst({ where: and(eq(contacts.id, id), inOrg(contacts.orgId)) });
    if (!contact) throw new NotFoundException('No such contact');
    if (contact.erasedAt) throw new ConflictException('This contact was erased. Add them again as a new contact.');
    return contact;
  }

  private audit(tx: Pick<Tx, 'insert'>, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'contact', entityId, actorId, action, changes });
  }
}
