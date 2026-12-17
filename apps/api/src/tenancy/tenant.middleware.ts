import { Injectable, type NestMiddleware } from '@nestjs/common';
import { runTenant } from './tenant.js';

/** Gives each request an empty workspace context; signing in or the session fills it in. */
@Injectable()
export class TenantMiddleware implements NestMiddleware {
  use(_req: unknown, _res: unknown, next: () => void) {
    runTenant(next);
  }
}
