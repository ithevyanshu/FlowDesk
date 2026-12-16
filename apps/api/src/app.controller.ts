import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { Db } from './database/db.js';

@Controller()
export class AppController {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  @Public()
  @Get('health')
  async health() {
    await this.db.execute(sql`select 1`);
    return { status: 'ok' };
  }
}
