import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import { INLINE_MIME_TYPES } from '../client-portal/attachment-types';
import { RequirementsService } from './requirements.service';
import { RequirementsEditService } from './requirements-edit.service';
import { RequirementsClientService, SIGNED_DOC_MAX_BYTES, UploadedSrsFile } from './requirements-client.service';
import { RequirementsTicketsService } from './requirements-tickets.service';
import { RequirementsEditorService } from './requirements-editor.service';
import { RequirementsImportService, UploadedImportFile } from './requirements-import.service';
import { RequirementsStoryViewService } from './requirements-story-view.service';
import { IMPORT_MAX_BYTES } from './srs-import';
import {
  ApproveAtRiskDto,
  ClientSignOffDto,
  ImportWorkItemsDto,
  SaveStoryViewSettingsDto,
  CloseClientItemDto,
  CreateBlockDto,
  CreateClientItemDto,
  CreateCommentDto,
  CreateCriterionDto,
  CreateSectionDto,
  CreateEpicDto,
  CreateStoryDto,
  LinkTicketDto,
  MapTicketsDto,
  MapTicketsQueryDto,
  MoveBlockDto,
  MoveTicketDto,
  ReorderCriteriaDto,
  ResolveCommentDto,
  SaveCriterionResultDto,
  SaveOutlineDto,
  SaveRequirementsSettingsDto,
  UnlockSrsDto,
  UpdateClientItemDto,
  UpdateCriterionDto,
  UpdateEpicDto,
  UpdateRequirementDto,
  UpdateSectionDto,
  UpdateStoryDto,
  UpdateTextBlockDto,
} from './dto/requirements.dto';

// The signed client document: one file, read in memory, size-capped while
// reading; type checked by content in the service.
const SIGNED_DOC_INTERCEPTOR = FileInterceptor('file', { limits: { fileSize: SIGNED_DOC_MAX_BYTES, files: 1, fields: 5 } });
// The work-item import workbook (.xlsx), read in memory.
const IMPORT_INTERCEPTOR = FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES, files: 1, fields: 6 } });

// Requirements traceability - see ./requirements.ts. Roles and project
// scoping are checked in the services; with the switch OFF everything but
// /me and /settings is 404.
@Controller('requirements')
@UseGuards(JwtAuthGuard)
export class RequirementsController {
  constructor(
    private requirements: RequirementsService,
    private edit: RequirementsEditService,
    private client: RequirementsClientService,
    private tickets: RequirementsTicketsService,
    private editor: RequirementsEditorService,
    private importer: RequirementsImportService,
    private storyView: RequirementsStoryViewService,
    private usersService: UsersService,
  ) {}

  private async me(req: any) {
    return (await this.usersService.findByIdAndTenant(req.user.sub, req.user.tenantId))!;
  }

  @Get('me')
  async forMe(@Req() req: any) {
    return this.requirements.forMe(await this.me(req), req.user.tenantId);
  }

  // ---- [CC-022] story view (read-only; developers: stories of their own tasks) ----

  @Get('story-view/me')
  async storyViewMe(@Req() req: any) {
    return this.storyView.me(await this.me(req), req.user.tenantId);
  }

  @Get('story-view/mine')
  async storyViewMine(@Req() req: any) {
    return this.storyView.mine(await this.me(req), req.user.tenantId);
  }

  @Get('story-view/stories/:id')
  async storyViewStory(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.storyView.story(id, await this.me(req), req.user.tenantId);
  }

  @Get('story-view/tasks/:taskId')
  async storyViewTask(@Param('taskId', ParseIntPipe) taskId: number, @Req() req: any) {
    return this.storyView.forTask(taskId, await this.me(req), req.user.tenantId);
  }

  @Get('story-view/settings')
  async storyViewSettings(@Req() req: any) {
    return this.storyView.settings(await this.me(req), req.user.tenantId);
  }

  @Put('story-view/settings')
  async saveStoryViewSettings(@Body() dto: SaveStoryViewSettingsDto, @Req() req: any) {
    return this.storyView.saveSettings(dto.projectIds, await this.me(req), req.user.tenantId);
  }

  // ---- work-item import from Excel (Program Manager only) ----

  @Get('import/options')
  async importOptions(@Req() req: any) {
    return this.importer.options(await this.me(req), req.user.tenantId);
  }

  // Dry run: nothing is saved.
  @Post('import/preview')
  @UseInterceptors(IMPORT_INTERCEPTOR)
  async importPreview(@Body() dto: ImportWorkItemsDto, @UploadedFile() file: UploadedImportFile | undefined, @Req() req: any) {
    return this.importer.preview(dto, file, await this.me(req), req.user.tenantId);
  }

  // All or nothing, in one transaction.
  @Post('import')
  @UseInterceptors(IMPORT_INTERCEPTOR)
  async importRun(@Body() dto: ImportWorkItemsDto, @UploadedFile() file: UploadedImportFile | undefined, @Req() req: any) {
    return this.importer.run(dto, file, await this.me(req), req.user.tenantId);
  }

  @Get('settings')
  async settings(@Req() req: any) {
    return this.requirements.settings(await this.me(req), req.user.tenantId);
  }

  @Put('settings')
  async saveSettings(@Body() dto: SaveRequirementsSettingsDto, @Req() req: any) {
    return this.requirements.saveSettings(dto, await this.me(req), req.user.tenantId);
  }

  @Get('srs')
  async list(@Req() req: any) {
    return this.requirements.list(await this.me(req), req.user.tenantId);
  }

  @Get('srs/:id/tree')
  async tree(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.requirements.tree(id, await this.me(req), req.user.tenantId);
  }

  @Put('criteria/:id/result')
  async saveResult(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveCriterionResultDto, @Req() req: any) {
    return this.requirements.saveResult(id, dto, await this.me(req), req.user.tenantId);
  }

  // ---- Stage 2: requirements, epics, stories, criteria ----

  @Get('srs/:id/requirements')
  async requirementsList(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.requirementsList(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/epics')
  async createEpic(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateEpicDto, @Req() req: any) {
    return this.edit.createEpic(id, dto, await this.me(req), req.user.tenantId);
  }

  @Patch('epics/:id')
  async updateEpic(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateEpicDto, @Req() req: any) {
    return this.edit.updateEpic(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('epics/:id')
  async deleteEpic(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.deleteEpic(id, await this.me(req), req.user.tenantId);
  }

  @Post('epics/:id/stories')
  async createStory(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateStoryDto, @Req() req: any) {
    return this.edit.createStory(id, dto, await this.me(req), req.user.tenantId);
  }

  @Get('stories/:id')
  async storyPage(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.storyPage(id, await this.me(req), req.user.tenantId);
  }

  @Patch('stories/:id')
  async updateStory(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateStoryDto, @Req() req: any) {
    return this.edit.updateStory(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('stories/:id')
  async deleteStory(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.deleteStory(id, await this.me(req), req.user.tenantId);
  }

  @Post('stories/:id/approve')
  async approve(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.approve(id, await this.me(req), req.user.tenantId);
  }

  @Post('stories/:id/approve-at-risk')
  async approveAtRisk(@Param('id', ParseIntPipe) id: number, @Body() dto: ApproveAtRiskDto, @Req() req: any) {
    return this.edit.approveAtRisk(id, dto, await this.me(req), req.user.tenantId);
  }

  @Post('stories/:id/criteria')
  async createCriterion(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateCriterionDto, @Req() req: any) {
    return this.edit.createCriterion(id, dto, await this.me(req), req.user.tenantId);
  }

  @Put('stories/:id/criteria/order')
  async reorderCriteria(@Param('id', ParseIntPipe) id: number, @Body() dto: ReorderCriteriaDto, @Req() req: any) {
    return this.edit.reorderCriteria(id, dto, await this.me(req), req.user.tenantId);
  }

  @Patch('criteria/:id')
  async updateCriterion(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCriterionDto, @Req() req: any) {
    return this.edit.updateCriterion(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('criteria/:id')
  async deleteCriterion(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.edit.deleteCriterion(id, await this.me(req), req.user.tenantId);
  }

  // ---- Stage 2: client sign-off + client items ----

  @Post('srs/:id/client-sign-off')
  @UseInterceptors(SIGNED_DOC_INTERCEPTOR)
  async clientSignOff(@Param('id', ParseIntPipe) id: number, @Body() dto: ClientSignOffDto, @UploadedFile() file: UploadedSrsFile | undefined, @Req() req: any) {
    return this.client.recordClientSignOff(id, dto, file, await this.me(req), req.user.tenantId);
  }

  // Images inline, everything else downloads; nosniff and a sandbox CSP so
  // a file can never run anything (same headers as other attachments).
  @Get('srs/:id/client-sign-off/file')
  async clientSignOffFile(@Param('id', ParseIntPipe) id: number, @Req() req: any, @Res() res: Response) {
    const file = await this.client.clientSignOffFile(id, await this.me(req), req.user.tenantId);
    const disposition = INLINE_MIME_TYPES.includes(file.mimeType) ? 'inline' : 'attachment';
    const asciiName = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.data.length),
      'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    res.send(file.data);
  }

  @Get('srs/:id/client-items')
  async listClientItems(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.client.listClientItems(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/client-items')
  async createClientItem(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateClientItemDto, @Req() req: any) {
    return this.client.createClientItem(id, dto, await this.me(req), req.user.tenantId);
  }

  @Patch('client-items/:id')
  async updateClientItem(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateClientItemDto, @Req() req: any) {
    return this.client.updateClientItem(id, dto, await this.me(req), req.user.tenantId);
  }

  @Post('client-items/:id/close')
  async closeClientItem(@Param('id', ParseIntPipe) id: number, @Body() dto: CloseClientItemDto, @Req() req: any) {
    return this.client.closeClientItem(id, dto, await this.me(req), req.user.tenantId);
  }

  // ---- Stage 2: tickets ----

  @Get('stories/:id/ticket-lookup')
  async lookup(@Param('id', ParseIntPipe) id: number, @Query('trk') trk: string, @Req() req: any) {
    return this.tickets.lookup(id, trk, await this.me(req), req.user.tenantId);
  }

  @Post('stories/:id/tickets')
  async link(@Param('id', ParseIntPipe) id: number, @Body() dto: LinkTicketDto, @Req() req: any) {
    return this.tickets.link(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('story-tickets/:id')
  async unlink(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.tickets.unlink(id, await this.me(req), req.user.tenantId);
  }

  @Post('story-tickets/:id/move')
  async move(@Param('id', ParseIntPipe) id: number, @Body() dto: MoveTicketDto, @Req() req: any) {
    return this.tickets.move(id, dto, await this.me(req), req.user.tenantId);
  }

  @Get('srs/:id/map/tickets')
  async mapTickets(@Param('id', ParseIntPipe) id: number, @Query() query: MapTicketsQueryDto, @Req() req: any) {
    return this.tickets.mapTickets(id, query, await this.me(req), req.user.tenantId);
  }

  @Get('srs/:id/map/suggestions')
  async suggestions(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.tickets.suggestions(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/map')
  async map(@Param('id', ParseIntPipe) id: number, @Body() dto: MapTicketsDto, @Req() req: any) {
    return this.tickets.map(id, dto, await this.me(req), req.user.tenantId);
  }

  // ---- Stage 3: SRS editor ----

  @Get('srs/:id/editor')
  async editorPage(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.editor(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/sections')
  async createSection(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateSectionDto, @Req() req: any) {
    return this.editor.createSection(id, dto, await this.me(req), req.user.tenantId);
  }

  @Put('srs/:id/outline')
  async saveOutline(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveOutlineDto, @Req() req: any) {
    return this.editor.saveOutline(id, dto, await this.me(req), req.user.tenantId);
  }

  @Patch('sections/:id')
  async updateSection(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSectionDto, @Req() req: any) {
    return this.editor.updateSection(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('sections/:id')
  async deleteSection(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.deleteSection(id, await this.me(req), req.user.tenantId);
  }

  @Post('sections/:id/blocks')
  async createBlock(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateBlockDto, @Req() req: any) {
    return this.editor.createBlock(id, dto, await this.me(req), req.user.tenantId);
  }

  @Patch('blocks/:id')
  async updateTextBlock(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTextBlockDto, @Req() req: any) {
    return this.editor.updateTextBlock(id, dto, await this.me(req), req.user.tenantId);
  }

  @Post('blocks/:id/move')
  async moveBlock(@Param('id', ParseIntPipe) id: number, @Body() dto: MoveBlockDto, @Req() req: any) {
    return this.editor.moveBlock(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('blocks/:id')
  async deleteBlock(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.deleteBlock(id, await this.me(req), req.user.tenantId);
  }

  @Patch('srs-requirements/:id')
  async updateRequirement(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRequirementDto, @Req() req: any) {
    return this.editor.updateRequirement(id, dto, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/comments')
  async createComment(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateCommentDto, @Req() req: any) {
    return this.editor.createComment(id, dto, await this.me(req), req.user.tenantId);
  }

  @Put('comments/:id/resolved')
  async resolveComment(@Param('id', ParseIntPipe) id: number, @Body() dto: ResolveCommentDto, @Req() req: any) {
    return this.editor.resolveComment(id, dto, await this.me(req), req.user.tenantId);
  }

  @Delete('comments/:id')
  async deleteComment(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.deleteComment(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/submit')
  async submit(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.submitForReview(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/sign-off')
  async signOff(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.editor.signOff(id, await this.me(req), req.user.tenantId);
  }

  @Post('srs/:id/unlock')
  async unlock(@Param('id', ParseIntPipe) id: number, @Body() dto: UnlockSrsDto, @Req() req: any) {
    return this.editor.unlock(id, dto, await this.me(req), req.user.tenantId);
  }

  @Get('srs/:id/history')
  async history(@Param('id', ParseIntPipe) id: number, @Query('type') type: string | undefined, @Query('entityId') entityId: string | undefined, @Req() req: any) {
    const n = entityId !== undefined && /^\d{1,9}$/.test(entityId) ? Number(entityId) : undefined;
    return this.editor.historyList(id, await this.me(req), req.user.tenantId, type || undefined, n);
  }
}
