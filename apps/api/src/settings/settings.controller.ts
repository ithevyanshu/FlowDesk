import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { putSettingSchema, settingKeySchema, type PutSettingDto } from './settings.schemas.js';
import { SettingsService } from './settings.service.js';

/**
 * The signed-in user's own settings. There is no way to name another user, so each user sees only
 * theirs, and any signed-in user may use them (signed-out requests are refused before this).
 */
@Controller('me/settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @Can.Anyone()
  all(@CurrentUser('id') userId: string) {
    return this.settings.all(userId);
  }

  /** `{ value }`, with `null` when the setting has never been saved. */
  @Get(':key')
  @Can.Anyone()
  async get(@CurrentUser('id') userId: string, @Param('key', { schema: settingKeySchema }) key: string) {
    return { value: await this.settings.get(userId, key) };
  }

  @Put(':key')
  @Can.Anyone()
  @HttpCode(204)
  async put(@CurrentUser('id') userId: string, @Param('key', { schema: settingKeySchema }) key: string, @Body({ schema: putSettingSchema }) body: PutSettingDto) {
    await this.settings.put(userId, key, body.value);
  }

  @Delete(':key')
  @Can.Anyone()
  @HttpCode(204)
  async remove(@CurrentUser('id') userId: string, @Param('key', { schema: settingKeySchema }) key: string) {
    await this.settings.remove(userId, key);
  }
}
