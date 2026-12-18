import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { ticketRefSchema } from '../tickets/tickets.schemas.js';
import type { User } from '../users/user.js';
import {
  createProblemSchema,
  linkIncidentSchema,
  listProblemsSchema,
  problemRefSchema,
  problemTransitionSchema,
  setProblemSchema,
  updateProblemSchema,
  type CreateProblemDto,
  type ListProblemsQuery,
  type ProblemTransitionDto,
  type UpdateProblemDto,
} from './problems.schemas.js';
import { ProblemsService } from './problems.service.js';

/** ProblemsService checks ProblemPolicy, and each incident's own access. */
@Controller()
@Can.Anyone()
export class ProblemsController {
  constructor(private readonly problems: ProblemsService) {}

  @Post('problems')
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createProblemSchema }) body: CreateProblemDto) {
    return this.problems.create(user, body);
  }

  @Get('problems')
  findAll(@CurrentUser() user: User, @Query({ schema: listProblemsSchema }) query: ListProblemsQuery) {
    return this.problems.findAll(user, query);
  }

  @Get('problems/:ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string) {
    return this.problems.findOne(user, ref);
  }

  @Patch('problems/:ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string, @Body({ schema: updateProblemSchema }) body: UpdateProblemDto) {
    return this.problems.update(user, ref, body);
  }

  @Post('problems/:ref/transitions')
  @HttpCode(200)
  transition(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string, @Body({ schema: problemTransitionSchema }) body: ProblemTransitionDto) {
    return this.problems.transition(user, ref, body);
  }

  @Get('problems/:ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string) {
    return this.problems.activity(user, ref);
  }

  @Post('problems/:ref/incidents')
  @HttpCode(200)
  async link(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string, @Body({ schema: linkIncidentSchema }) body: { incident: string }) {
    await this.problems.setProblem(user, body.incident, ref);
    return this.problems.findOne(user, ref);
  }

  @Delete('problems/:ref/incidents/:incident')
  async unlink(@CurrentUser() user: User, @Param('ref', { schema: problemRefSchema }) ref: string, @Param('incident', { schema: ticketRefSchema }) incident: string) {
    await this.problems.unlink(user, ref, incident);
    return this.problems.findOne(user, ref);
  }

  /** The incident's side of the same link: sets, changes or clears its problem. */
  @Put('tickets/:ref/problem')
  setProblem(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: setProblemSchema }) body: { problem: string | null }) {
    return this.problems.setProblem(user, ref, body.problem);
  }
}
