import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { AccessPolicy } from './access.policy.js';
import { aclRuleSchema, ruleIdSchema, updateAclRuleSchema, type AclRuleDto, type UpdateAclRuleDto } from './access.schemas.js';
import { AccessService } from './access.service.js';

/** Access control rules. Only admins see or change them: the rules can't widen their own reach. */
@Controller('acl-rules')
export class AccessController {
  constructor(private readonly accessService: AccessService) {}

  @Get()
  @Can(AccessPolicy, 'manage')
  list() {
    return this.accessService.list();
  }

  @Post('reset')
  @HttpCode(200)
  @Can(AccessPolicy, 'manage')
  reset(@CurrentUser('id') actorId: string) {
    return this.accessService.reset(actorId);
  }

  @Get(':id')
  @Can(AccessPolicy, 'manage')
  get(@Param('id', { schema: ruleIdSchema }) id: string) {
    return this.accessService.get(id);
  }

  @Post()
  @Can(AccessPolicy, 'manage')
  create(@CurrentUser('id') actorId: string, @Body({ schema: aclRuleSchema }) body: AclRuleDto) {
    return this.accessService.create(actorId, body);
  }

  @Patch(':id')
  @Can(AccessPolicy, 'manage')
  update(@CurrentUser('id') actorId: string, @Param('id', { schema: ruleIdSchema }) id: string, @Body({ schema: updateAclRuleSchema }) body: UpdateAclRuleDto) {
    return this.accessService.update(actorId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @Can(AccessPolicy, 'manage')
  async remove(@CurrentUser('id') actorId: string, @Param('id', { schema: ruleIdSchema }) id: string) {
    await this.accessService.remove(actorId, id);
  }
}
