import { Global, Module } from '@nestjs/common';
import { SystemLogger } from './system-logger.js';
import { SystemLogsController } from './system-logs.controller.js';
import { SystemLogsPolicy } from './system-logs.policy.js';
import { SystemLogsService } from './system-logs.service.js';

/** System logs: the server's own log lines kept in a table (main.ts makes SystemLogger the app's logger). */
@Global()
@Module({
  controllers: [SystemLogsController],
  providers: [SystemLogger, SystemLogsService, SystemLogsPolicy],
  exports: [SystemLogger],
})
export class SystemLogsModule {}
