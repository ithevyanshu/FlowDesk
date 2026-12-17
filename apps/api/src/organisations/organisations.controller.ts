import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, PasswordHasher, Public, SignInService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ThrottlerGuard } from '@nestjs/throttler';
import { eq } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { auditLog, organisations } from '../database/schema.js';
import { provisionOrganisation } from '../tenancy/provision.js';
import { orgId, setOrg } from '../tenancy/tenant.js';
import { hasRole, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { signUpSchema, updateOrganisationSchema, type SignUpDto, type UpdateOrganisationDto } from './organisations.schemas.js';

/** Sign-up is open unless the operator closes it: SIGNUP=closed. */
export const signUpOpen = () => process.env.SIGNUP !== 'closed';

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
  ) {}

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
  @UseGuards(ThrottlerGuard)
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

  @Get('organisation')
  @Can.Anyone()
  async get() {
    const org = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()) });
    if (!org) throw new NotFoundException();
    return { id: org.id, name: org.name, kind: org.kind, createdAt: org.createdAt };
  }

  /** Admins rename the workspace or change what kind it is. */
  @Patch('organisation')
  @Can.Anyone()
  async update(@CurrentUser() user: User, @Body({ schema: updateOrganisationSchema }) body: UpdateOrganisationDto) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins change the workspace');
    const before = await this.get();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of ['name', 'kind'] as const) {
      if (body[key] !== undefined && body[key] !== before[key]) changes[key] = { from: before[key], to: body[key] };
    }
    if (!Object.keys(changes).length) return before;
    await this.db.transaction(async (tx) => {
      await tx
        .update(organisations)
        .set({ ...body, updatedAt: new Date() })
        .where(eq(organisations.id, orgId()));
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId: user.id, action: 'updated', changes });
    });
    return this.get();
  }
}
