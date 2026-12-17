import { Module } from '@nestjs/common';
import { ListsController } from './lists.controller.js';
import { ListsPolicy } from './lists.policy.js';

@Module({ controllers: [ListsController], providers: [ListsPolicy] })
export class ListsModule {}
