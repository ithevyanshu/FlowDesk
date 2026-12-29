import { Module } from '@nestjs/common';
import { MenuController } from './menu.controller.js';
import { MenuPolicy } from './menu.policy.js';
import { MenuService } from './menu.service.js';

@Module({ controllers: [MenuController], providers: [MenuService, MenuPolicy] })
export class MenuModule {}
