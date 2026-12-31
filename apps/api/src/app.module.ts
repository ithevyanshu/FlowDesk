import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { BullModule } from '@nestjs/bullmq';
import { DrizzleModule, getDrizzleToken } from '@nestjs/drizzle';
import { MailModule } from '@nestjs/mail';
import { createObserveModule } from '@nestjs/observe';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { fromDrizzle, PostgresOutboxStore } from '@nestjs/outbox/postgres';
import { StorageModule } from '@nestjs/storage';
import { AccessModule } from './access/access.module.js';
import { ListsModule } from './lists/lists.module.js';
import { MenuModule } from './menu/menu.module.js';
import { NotificationRulesModule } from './notification-rules/notification-rules.module.js';
import { FieldsModule } from './fields/fields.module.js';
import { SubtasksModule } from './subtasks/subtasks.module.js';
import { AssetsModule } from './assets/assets.module.js';
import { HrModule } from './hr/hr.module.js';
import { CrmModule } from './crm/crm.module.js';
import { ChangesModule } from './changes/changes.module.js';
import { ProblemsModule } from './problems/problems.module.js';
import { ConfigRecorderModule } from './config-sets/recorder.module.js';
import { ConfigSetsModule } from './config-sets/config-sets.module.js';
import { ConnectionsModule } from './connections/connections.module.js';
import { CloneModule } from './cloning/clone.module.js';
import { SystemLogsModule } from './system-logs/system-logs.module.js';
import { DataTransferModule } from './data-transfer/data-transfer.module.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { AppController } from './app.controller.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { RateLimitsModule } from './rate-limits/rate-limits.module.js';
import { TopicsModule } from './topics/topics.module.js';
import { PASSWORD_LINK_TTL } from './auth/password-links.js';
import { twoStepKey } from './auth/two-step.js';
import { appUrl } from './notifications/layout.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import type { Db } from './database/db.js';
import * as schema from './database/schema.js';
import { InboundMailModule } from './inbound-mail/inbound-mail.module.js';
import { KbModule } from './kb/kb.module.js';
import { SearchModule } from './search/search.module.js';
import { AgentSessionsModule } from './agent-sessions/agent-sessions.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { mailOptions } from './notifications/mail.config.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { queueOptions } from './queue.config.js';
import { createStorageOptions } from './storage/storage.config.js';
import { RoutingModule } from './routing/routing.module.js';
import { OrganisationsModule } from './organisations/organisations.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { TenantMiddleware } from './tenancy/tenant.middleware.js';
import { StatusModule } from './status/status.module.js';
import { TimeModule } from './time/time.module.js';
import { TicketsModule } from './tickets/tickets.module.js';
import { UsersModule } from './users/users.module.js';
import { BillingModule } from './billing/billing.module.js';
import { SavedReportsModule } from './saved-reports/saved-reports.module.js';
import { RestRequestsModule } from './rest-requests/rest-requests.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

export const trustedOrigins = () => (process.env.WEB_ORIGIN ? [process.env.WEB_ORIGIN] : []);

@Module({
  imports: [
    // Sends no telemetry until OBSERVE_APP_KEY is set (`npx @nestjs/observe link`).
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    DrizzleModule.forRootAsync({
      useFactory: () => ({ drizzle, connection: process.env.DATABASE_URL!, schema }),
    }),
    // Authentication must come before authorization: its guard sets request.user.
    AuthenticationModule.forRootAsync({
      useFactory: () => ({
        ...((key) => key && { mfa: { encryption: { keys: [key] }, issuer: 'FlowDesk' } })(twoStepKey()),
        passwordReset: { url: `${appUrl()}/reset-password`, ttl: PASSWORD_LINK_TTL },
      session: {
        absoluteTtl: '14d',
        idleTtl: '1d',
        trustedOrigins: trustedOrigins(),
        // Browsers keep a Secure cookie only over HTTPS (or on localhost). COOKIE_SECURE=false
        // is for a plain-HTTP pilot on the office network; see docs/pilot.md.
        cookie: { secure: process.env.COOKIE_SECURE !== 'false' },
      },
      }),
    }),
    // Right after authentication, so its guard sees who is signed in.
    RateLimitsModule,
    AuthorizationModule.forRoot(),
    StorageModule.forRootAsync({ useFactory: createStorageOptions }),
    BullModule.forRootAsync({ useFactory: queueOptions }),
    // Runs at startup: a bad MAIL_TRANSPORT or a missing SMTP_URL stops the app there.
    MailModule.forRootAsync({ useFactory: () => mailOptions() }),
    OutboxModule.forRootAsync({
      useFactory: () => ({
        // OUTBOX_RELAY=off: this process records notifications and leaves handing them on to others.
        relay: { enabled: process.env.OUTBOX_RELAY !== 'off' },
        // Redis down for a while delays emails rather than losing them.
        retry: { attempts: 20, backoff: { delay: '1s', maxDelay: '5m' } },
      }),
    }),
    NotificationsModule,
    AccessModule,
    FieldsModule,
    ListsModule,
    MenuModule,
    NotificationRulesModule,
    WebhooksModule,
    RestRequestsModule,
    SavedReportsModule,
    BillingModule,
    UsersModule,
    SettingsModule,
    OrganisationsModule,
    AuthModule,
    CatalogModule,
    RoutingModule,
    TicketsModule,
    SubtasksModule,
    ProblemsModule,
    ChangesModule,
    AssetsModule,
    CrmModule,
    HrModule,
    TimeModule,
    StatusModule,
    InboundMailModule,
    DataTransferModule,
    ConfigRecorderModule,
    ConfigSetsModule,
    CloneModule,
    ConnectionsModule,
    SystemLogsModule,
    KbModule,
    SearchModule,
    AgentSessionsModule,
    ReportsModule,
    AssistantModule,
    TopicsModule,
  ],
  controllers: [AppController],
  providers: [
    {
      // Outbox messages in our database, in a schema of their own (nest_outbox), committed with each change.
      provide: PostgresOutboxStore,
      inject: [getDrizzleToken(), OutboxStorage],
      useFactory: (db: Db, outboxStorage: OutboxStorage) => new PostgresOutboxStore({ executor: fromDrizzle(db) }, outboxStorage),
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes('*');
  }
}
