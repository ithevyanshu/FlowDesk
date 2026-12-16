import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { BullModule } from '@nestjs/bullmq';
import { DrizzleModule } from '@nestjs/drizzle';
import { createObserveModule } from '@nestjs/observe';
import { StorageModule } from '@nestjs/storage';
import { drizzle } from 'drizzle-orm/node-postgres';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import * as schema from './database/schema.js';
import { queueOptions } from './queue.config.js';
import { createStorageOptions } from './storage/storage.config.js';
import { RoutingModule } from './routing/routing.module.js';
import { TicketsModule } from './tickets/tickets.module.js';
import { UsersModule } from './users/users.module.js';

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
    AuthenticationModule.forRoot({
      session: {
        absoluteTtl: '14d',
        idleTtl: '1d',
        trustedOrigins: trustedOrigins(),
      },
    }),
    AuthorizationModule.forRoot(),
    StorageModule.forRootAsync({ useFactory: createStorageOptions }),
    BullModule.forRootAsync({ useFactory: queueOptions }),
    UsersModule,
    AuthModule,
    CatalogModule,
    RoutingModule,
    TicketsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
