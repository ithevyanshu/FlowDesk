import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogPolicy } from './catalog.policy.js';
import { CatalogService } from './catalog.service.js';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, CatalogPolicy],
  exports: [CatalogService],
})
export class CatalogModule {}
