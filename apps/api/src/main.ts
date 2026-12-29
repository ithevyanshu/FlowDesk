import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument, trustedOrigins } from './app.module.js';
import { SystemLogger } from './system-logs/system-logger.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    // Held until SystemLogger is ready, so start-up problems are kept in system_logs too.
    bufferLogs: true,
  });
  app.useLogger(app.get(SystemLogger));
  app.setGlobalPrefix('api');
  // Express would stop at 100 kB, less than a big CSV file.
  app.useBodyParser('json', { limit: '1mb' });
  // Behind the pilot's nginx: take the browser's address from X-Forwarded-For (sign-in limits use it).
  if (process.env.TRUST_PROXY) app.getHttpAdapter().getInstance().set('trust proxy', Number(process.env.TRUST_PROXY));
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableCsrfProtection({ trustedOrigins: trustedOrigins() });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
