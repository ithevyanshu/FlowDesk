import { Module } from '@nestjs/common';
import { CustomersModule } from '../crm/customers.module.js';
import { ChangesModule } from '../changes/changes.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { AssetPolicy } from './asset.policy.js';
import { AssetClassesController, AssetsController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';

@Module({
  imports: [ChangesModule, CustomersModule, RoutingModule],
  controllers: [AssetClassesController, AssetsController],
  providers: [AssetsService, AssetPolicy],
  exports: [AssetsService],
})
export class AssetsModule {}
