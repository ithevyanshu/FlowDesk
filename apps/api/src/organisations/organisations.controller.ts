import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { serveFile, StorageDisk, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import type { Request, Response } from 'express';
import { CurrentUser, PasswordHasher, Public, SignInService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { OpenToCustomers } from '../access/customer-access.js';
import type { Db } from '../database/db.js';
import { auditLog, organisations } from '../database/schema.js';
import { provisionOrganisation } from '../tenancy/provision.js';
import { orgId, setOrg } from '../tenancy/tenant.js';
import { hasRole, isCustomer, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { signUpSchema, updateOrganisationSchema, type SignUpDto, type UpdateOrganisationDto } from './organisations.schemas.js';
import { PlanLimitsService } from '../rate-limits/plan-limits.service.js';
import { LIMIT_KEYS, LIMIT_LABELS, PLAN_LIMITS } from '../rate-limits/plans.js';
import { HrPeopleService } from '../hr/hr-people.service.js';
import { backupKey } from '../cloning/clone-file.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

/** Sign-up is open unless the operator closes it: SIGNUP=closed. */
export const signUpOpen = () => process.env.SIGNUP !== 'closed';

/** A workspace logo: a picture, checked from its bytes, small enough for a header. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_LOGO_SIZE = 512 * 1024;

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

/**
 * Workspaces: an organisation (a company, or one person running their own desk) signs up and
 * gets its own, with the defaults to start from. Nothing in one workspace is visible in another.
 */
@Controller()
export class OrganisationsController {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly signInService: SignInService,
    private readonly access: AccessService,
    private readonly disk: StorageDisk,
    private readonly plans: PlanLimitsService,
    private readonly hrPeople: HrPeopleService,
  ) {}

  private readonly logger = new Logger(OrganisationsController.name);

  /** Whether this install takes new workspaces, for the sign-up page. */
  @Public()
  @Get('signup')
  status() {
    return { open: signUpOpen() };
  }

  /** Makes a workspace and its first admin, and signs them in. Limited like sign-in. */
  @Public()
  @Post('signup')
  @HttpCode(201)
  @RateLimit('signin')
  async signUp(@Body({ schema: signUpSchema }) body: SignUpDto) {
    if (!signUpOpen()) throw new ForbiddenException('This server doesn’t take new workspaces. Ask whoever runs it for an account.');
    // One account per email, in every workspace: signing in finds the workspace by it.
    if (await this.users.findByEmail(body.admin.email)) {
      throw new ConflictException('That email already has an account. Sign in instead, or use another email.');
    }
    let created: { orgId: string; adminId: string };
    try {
      created = await provisionOrganisation(this.db, {
        name: body.organisation.name,
        kind: body.organisation.kind,
        timeZone: body.timeZone,
        admin: {
          email: body.admin.email,
          name: body.admin.name,
          passwordHash: await this.passwordHasher.hash(body.admin.password),
          passwordChangeRequired: false,
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('That email already has an account. Sign in instead, or use another email.');
      throw e;
    }
    // The new workspace's access rules, in memory with everyone else's.
    await this.access.reload();
    setOrg(created.orgId);
    const user = (await this.users.findById(created.adminId))!;
    await this.signInService.signIn(user.id, { method: 'password' });
    return { ...user, access: this.access.summaryFor(user) };
  }

  /** Customers get its name and brand, not how it's set up. */
  @Get('organisation')
  @OpenToCustomers()
  @Can.Anyone()
  async forUser(@CurrentUser() user: User) {
    const org = await this.get();
    if (!isCustomer(user)) return org;
    const { id, name, brandName, showFlowdesk, logoUrl } = org;
    return { id, name, brandName, showFlowdesk, logoUrl };
  }

  private async get() {
    const org = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()) });
    if (!org) throw new NotFoundException();
    return {
      id: org.id,
      name: org.name,
      kind: org.kind,
      createdAt: org.createdAt,
      brandName: org.brandName,
      showFlowdesk: org.showFlowdesk,
      requireTime: org.requireTime,
      crmEnabled: org.crmEnabled,
      hrEnabled: org.hrEnabled,
      currency: org.currency,
      /** Changes whenever the logo does, so browsers never show an old one. */
      logoUrl: org.logoKey ? `/api/organisation/logo?v=${org.updatedAt.getTime()}` : null,
    };
  }

  /** Who has the HR role, for the switch: with nobody, an admin names the first. */
  @Get('organisation/hr-people')
  @Can.Anyone()
  async hrPeopleHere(@CurrentUser() user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins change the workspace');
    return this.hrPeople.holders();
  }

  /** The workspace's logo, for everyone in it. */
  @Get('organisation/logo')
  @OpenToCustomers()
  @Can.Anyone()
  async logo(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const org = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()), columns: { logoKey: true } });
    if (!org?.logoKey) throw new NotFoundException('No logo');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return serveFile(this.disk, org.logoKey, { req, res, filename: 'logo', disposition: 'inline' });
  }

  /** Admins upload the workspace's logo (multipart field `logo`): PNG, JPEG or WebP, up to 512 KB. */
  @Put('organisation/logo')
  @Can.Anyone()
  @UseInterceptors(
    FileInterceptor('logo', {
      storage: uploadToDisk({ contentTypes: LOGO_TYPES }),
      limits: { fileSize: MAX_LOGO_SIZE, files: 1 },
    }),
  )
  async uploadLogo(@CurrentUser() user: User, @UploadedFile() file: StoredUpload | undefined) {
    if (!hasRole(user, 'admin')) {
      if (file) await this.discard(file.key);
      throw new ForbiddenException('Only admins change the workspace');
    }
    if (!file) throw new BadRequestException('Choose a PNG, JPEG or WebP picture');
    const before = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()), columns: { logoKey: true } });
    await this.db.transaction(async (tx) => {
      await tx.update(organisations).set({ logoKey: file.key, updatedAt: new Date() }).where(eq(organisations.id, orgId()));
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'organisation',
        entityId: orgId(),
        actorId: user.id,
        action: 'updated',
        changes: { logo: { from: before?.logoKey ? 'set' : null, to: 'set' } },
      });
    });
    if (before?.logoKey) await this.discard(before.logoKey);
    return this.get();
  }

  @Delete('organisation/logo')
  @Can.Anyone()
  async removeLogo(@CurrentUser() user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins change the workspace');
    const before = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()), columns: { logoKey: true } });
    if (!before?.logoKey) return this.get();
    await this.db.transaction(async (tx) => {
      await tx.update(organisations).set({ logoKey: null, updatedAt: new Date() }).where(eq(organisations.id, orgId()));
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'organisation',
        entityId: orgId(),
        actorId: user.id,
        action: 'updated',
        changes: { logo: { from: 'set', to: null } },
      });
    });
    await this.discard(before.logoKey);
    return this.get();
  }

  private async discard(key: string) {
    try {
      await this.disk.delete([key]);
    } catch (error) {
      this.logger.warn(`Could not delete an old logo: ${String(error)}`);
    }
  }

  /**
   * The workspace's plan and the limits in force, for admins. Plans and overrides are set by
   * whoever runs FlowDesk (a subscription, later), never through this API.
   */
  @Get('organisation/limits')
  @Can.Anyone()
  async limits(@CurrentUser() user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins see the workspace’s plan');
    const { plan, limits } = await this.plans.forOrg(orgId());
    return {
      plan,
      limits: LIMIT_KEYS.map((key) => ({ key, label: LIMIT_LABELS[key], value: limits[key], planValue: PLAN_LIMITS[plan][key] })),
    };
  }

  /** Admins rename the workspace or change what kind it is. */
  @Patch('organisation')
  @Can.Anyone()
  async update(@CurrentUser() user: User, @Body({ schema: updateOrganisationSchema }) { firstHrUserId, ...body }: UpdateOrganisationDto) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins change the workspace');
    const before = await this.get();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of ['name', 'kind', 'brandName', 'showFlowdesk', 'requireTime', 'crmEnabled', 'hrEnabled', 'currency'] as const) {
      if (body[key] !== undefined && body[key] !== before[key]) changes[key] = { from: before[key], to: body[key] };
    }
    if (changes.hrEnabled?.to) {
      if (!backupKey()) throw new BadRequestException('Set SECRETS_KEY on this server first: employees’ private details are stored encrypted with it');
      if (!firstHrUserId && !(await this.hrPeople.holders()).some((p) => p.active)) throw new BadRequestException('Choose who works in HR. They open the records and give others the HR role; admins can’t.');
    }
    if (!Object.keys(changes).length && !firstHrUserId) return before;
    await this.db.transaction(async (tx) => {
      if (firstHrUserId) await this.hrPeople.nameFirst(tx, user, firstHrUserId);
      if (!Object.keys(changes).length) return;
      await tx
        .update(organisations)
        .set({ ...body, updatedAt: new Date() })
        .where(eq(organisations.id, orgId()));
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId: user.id, action: 'updated', changes });
    });
    // Who has access to companies, contacts, deals and employee records turns on these.
    if (changes.crmEnabled || changes.hrEnabled) await this.access.reload();
    return this.get();
  }
}
