import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import type { User } from '../../users/user.js';
import { HrPolicy } from '../hr.policy.js';
import { employeeRefSchema, idSchema } from '../hr.schemas.js';
import { cycleSchema, goalSchema, managerReviewSchema, readReviewSchema, selfReviewSchema, updateGoalSchema, type CycleDto, type GoalDto, type ManagerReviewDto, type SelfReviewDto, type UpdateGoalDto } from './reviews.schemas.js';
import { ReviewsService } from './reviews.service.js';

@Controller('hr')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('employees/:ref/goals')
  @Can(HrPolicy, 'use')
  goals(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.reviews.goals(user, ref);
  }

  @Post('employees/:ref/goals')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  addGoal(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Body({ schema: goalSchema }) body: GoalDto) {
    return this.reviews.addGoal(user, ref, body);
  }

  @Patch('goals/:id')
  @Can(HrPolicy, 'use')
  updateGoal(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateGoalSchema }) body: UpdateGoalDto) {
    return this.reviews.updateGoal(user, id, body);
  }

  @Delete('goals/:id')
  @Can(HrPolicy, 'use')
  removeGoal(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.reviews.removeGoal(user, id);
  }

  @Get('reviews/cycles')
  @Can(HrPolicy, 'manage')
  cycles() {
    return this.reviews.cycles();
  }

  @Post('reviews/cycles')
  @Can(HrPolicy, 'manage')
  open(@CurrentUser() user: User, @Body({ schema: cycleSchema }) body: CycleDto) {
    return this.reviews.open(user, body);
  }

  @Get('reviews/cycles/:id')
  @Can(HrPolicy, 'manage')
  progress(@Param('id', { schema: idSchema }) id: string) {
    return this.reviews.progress(id);
  }

  @Post('reviews/cycles/:id/close')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  close(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.reviews.close(user, id);
  }

  @Get('reviews/mine')
  @Can(HrPolicy, 'use')
  mine(@CurrentUser() user: User) {
    return this.reviews.mine(user);
  }

  @Get('employees/:ref/reviews')
  @Can(HrPolicy, 'use')
  ofEmployee(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.reviews.ofEmployee(user, ref);
  }

  @Get('reviews/:id')
  @Can(HrPolicy, 'use')
  findOne(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.reviews.findOne(user, id);
  }

  @Put('reviews/:id/self')
  @Can(HrPolicy, 'use')
  writeSelf(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: selfReviewSchema }) body: SelfReviewDto) {
    return this.reviews.writeSelf(user, id, body);
  }

  @Put('reviews/:id/manager')
  @Can(HrPolicy, 'use')
  writeManager(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: managerReviewSchema }) body: ManagerReviewDto) {
    return this.reviews.writeManager(user, id, body);
  }

  @Post('reviews/:id/read')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  read(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: readReviewSchema }) body: z.infer<typeof readReviewSchema>) {
    return this.reviews.read(user, id, body.reply);
  }
}
