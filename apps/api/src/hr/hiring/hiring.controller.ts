import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, StreamableFile, UploadedFile as Uploaded, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import { MAX_ATTACHMENT_SIZE } from '../../tickets/attachment-rules.js';
import type { User } from '../../users/user.js';
import type { UploadedFile } from '../documents/documents.service.js';
import { HrPolicy } from '../hr.policy.js';
import { idSchema } from '../hr.schemas.js';
import { answerOfferSchema, feedbackSchema, hireSchema, interviewSchema, noteSchema, offerSchema, openingSchema, stageSchema, updateCandidateSchema, updateOpeningSchema, type FeedbackDto, type HireDto, type InterviewDto, type OfferDto, type OpeningDto, type StageDto, type UpdateCandidateDto, type UpdateOpeningDto } from './hiring.schemas.js';
import { HiringService } from './hiring.service.js';

const id = { schema: idSchema };

/** Whose they may open is decided in the service: HR, the hiring manager, or an interviewer. */
@Controller('hr')
export class HiringController {
  constructor(private readonly hiring: HiringService) {}

  @Get('openings')
  @Can(HrPolicy, 'use')
  openings(@CurrentUser() user: User) {
    return this.hiring.openings(user);
  }

  @Post('openings')
  @Can(HrPolicy, 'manage')
  addOpening(@CurrentUser() user: User, @Body({ schema: openingSchema }) body: OpeningDto) {
    return this.hiring.addOpening(user, body);
  }

  @Get('openings/:id')
  @Can(HrPolicy, 'use')
  opening(@CurrentUser() user: User, @Param('id', id) opening: string) {
    return this.hiring.opening(user, opening);
  }

  @Patch('openings/:id')
  @Can(HrPolicy, 'manage')
  updateOpening(@CurrentUser() user: User, @Param('id', id) opening: string, @Body({ schema: updateOpeningSchema }) body: UpdateOpeningDto) {
    return this.hiring.updateOpening(user, opening, body);
  }

  /** The body is checked in the service, so someone without access hears that and nothing else. */
  @Post('openings/:id/candidates')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_SIZE, files: 1 } }))
  addCandidate(@CurrentUser() user: User, @Param('id', id) opening: string, @Body() body: unknown, @Uploaded() file: UploadedFile | undefined) {
    return this.hiring.addCandidate(user, opening, body, file);
  }

  @Get('candidates/:id')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  candidate(@CurrentUser() user: User, @Param('id', id) candidate: string) {
    return this.hiring.candidate(user, candidate);
  }

  @Patch('candidates/:id')
  @Can(HrPolicy, 'use')
  updateCandidate(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: updateCandidateSchema }) body: UpdateCandidateDto) {
    return this.hiring.updateCandidate(user, candidate, body);
  }

  @Delete('candidates/:id')
  @HttpCode(204)
  @Can(HrPolicy, 'manage')
  remove(@CurrentUser() user: User, @Param('id', id) candidate: string) {
    return this.hiring.remove(user, candidate);
  }

  @Get('candidates/:id/cv')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async cv(@CurrentUser() user: User, @Param('id', id) candidate: string) {
    const { bytes, fileName, mimeType } = await this.hiring.cv(user, candidate);
    return new StreamableFile(bytes, { type: mimeType, length: bytes.length, disposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` });
  }

  @Post('candidates/:id/stage')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  move(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: stageSchema }) body: StageDto) {
    return this.hiring.move(user, candidate, body);
  }

  @Post('candidates/:id/notes')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  addNote(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: noteSchema }) body: z.infer<typeof noteSchema>) {
    return this.hiring.addNote(user, candidate, body.text);
  }

  @Post('candidates/:id/interviews')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  plan(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: interviewSchema }) body: InterviewDto) {
    return this.hiring.plan(user, candidate, body);
  }

  @Put('candidates/:id/offer')
  @Can(HrPolicy, 'manage')
  offer(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: offerSchema }) body: OfferDto) {
    return this.hiring.offer(user, candidate, body);
  }

  @Post('candidates/:id/offer/answer')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  answerOffer(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: answerOfferSchema }) body: z.infer<typeof answerOfferSchema>) {
    return this.hiring.answerOffer(user, candidate, body.accepted);
  }

  @Post('candidates/:id/hire')
  @Can(HrPolicy, 'manage')
  hire(@CurrentUser() user: User, @Param('id', id) candidate: string, @Body({ schema: hireSchema }) body: HireDto) {
    return this.hiring.hire(user, candidate, body);
  }

  @Get('interviews/mine')
  @Can(HrPolicy, 'use')
  myInterviews(@CurrentUser() user: User) {
    return this.hiring.myInterviews(user);
  }

  @Post('interviews/:id/cancel')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  cancel(@CurrentUser() user: User, @Param('id', id) interview: string) {
    return this.hiring.cancel(user, interview);
  }

  @Post('interviews/:id/feedback')
  @Can(HrPolicy, 'use')
  feedback(@CurrentUser() user: User, @Param('id', id) interview: string, @Body({ schema: feedbackSchema }) body: FeedbackDto) {
    return this.hiring.feedback(user, interview, body);
  }
}
