import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { User } from '../users/user.js';
import { MenuPolicy } from './menu.policy.js';
import { menuOrderSchema, menuSectionSchema, updateMenuSectionSchema, type MenuSectionDto, type UpdateMenuSectionDto } from './menu.schemas.js';
import { MenuService } from './menu.service.js';

const idSchema = z.uuid();

/** The workspace's own sections in the modules menu. Each change answers with the whole list. */
@Controller('menu-sections')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  @Can.Anyone()
  mine(@CurrentUser() user: User) {
    return this.menu.mine(user);
  }

  @Get('all')
  @Can(MenuPolicy, 'manage')
  all() {
    return this.menu.list();
  }

  @Post()
  @Can(MenuPolicy, 'manage')
  create(@CurrentUser('id') actorId: string, @Body({ schema: menuSectionSchema }) body: MenuSectionDto) {
    return this.menu.create(actorId, body);
  }

  @Put('order')
  @Can(MenuPolicy, 'manage')
  reorder(@CurrentUser('id') actorId: string, @Body({ schema: menuOrderSchema }) body: z.infer<typeof menuOrderSchema>) {
    return this.menu.reorder(actorId, body.ids);
  }

  @Patch(':id')
  @Can(MenuPolicy, 'manage')
  update(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateMenuSectionSchema }) body: UpdateMenuSectionDto) {
    return this.menu.update(actorId, id, body);
  }

  @Delete(':id')
  @Can(MenuPolicy, 'manage')
  remove(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string) {
    return this.menu.remove(actorId, id);
  }
}
