import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { UsersService } from '../../users/users.service';
import { ArrayMaxSize, IsArray, IsIn } from 'class-validator';
import { UserRole } from '../../users/user.entity';
import { SCORE_PREVIEW_ROLE_CHOICES, ScorecardService } from './scorecard.service';
import { WeeklyFiguresService } from './weekly-figures.service';
import { CreateScoreOverrideDto, RemoveScoreOverrideDto } from '../dto/scorecard.dto';

export class ScorePreviewSwitchDto {
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(SCORE_PREVIEW_ROLE_CHOICES, { each: true })
  roles: UserRole[];
}

const dateOf = (date: string | undefined) => {
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('date must be YYYY-MM-DD.');
  return date;
};
const projectIdOf = (id: string | undefined) => {
  if (id === undefined || id === '') return undefined;
  if (!/^\d+$/.test(id)) throw new BadRequestException('projectId must be a number.');
  return Number(id);
};

// Performance Tracking B3 - the scorecard. Who sees what is decided in
// ScorecardService (PM/Executive/Admin everyone; developer, designer and
// DevOps only their own; nobody else), never by the screen alone.
@Controller('performance-tracking/scorecard')
@UseGuards(JwtAuthGuard)
export class ScorecardController {
  constructor(
    private scorecard: ScorecardService,
    private usersService: UsersService,
    private weeklyFigures: WeeklyFiguresService,
  ) {}

  private async me(req: any) {
    const user = await this.usersService.findById(req.user.sub);
    if (!user || user.tenantId !== req.user.tenantId) throw new BadRequestException('Unknown user.');
    return user;
  }

  // Whether to show the developer's top-bar link (any project tracked).
  @Get('visible')
  async visible(@Req() req: any) {
    await this.me(req);
    return { visible: await this.scorecard.anyTracking(req.user.tenantId) };
  }

  // CC-012: ?preview=1 = "Preview scores" during the Baseline (switch
  // score_preview, PM/Admin; nothing saved; audited).
  @Get()
  async list(@Query('date') date: string | undefined, @Query('preview') preview: string | undefined, @Req() req: any) {
    return this.scorecard.list(await this.me(req), dateOf(date), preview === '1' || preview === 'true');
  }

  @Get('preview-switch')
  async getPreviewSwitch(@Req() req: any) {
    return this.scorecard.getPreviewSwitch(await this.me(req));
  }

  @Patch('preview-switch')
  async savePreviewSwitch(@Body() dto: ScorePreviewSwitchDto, @Req() req: any) {
    return this.scorecard.savePreviewSwitch(await this.me(req), dto.roles);
  }

  // PM and Admin only; audited.
  @Get('export')
  async export(@Query('date') date: string | undefined, @Req() req: any, @Res() res: Response) {
    const { buffer, filename } = await this.scorecard.exportExcel(await this.me(req), dateOf(date));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  }

  // Weekly figures (2026-11-24): Programme Manager and (2026-11-30) Executive
  // ONLY (403 for everyone else, Admin included), own tracked projects only, every view audited.
  @Get('weekly')
  async weekly(@Query('week') week: string | undefined, @Query('projectId') projectId: string | undefined, @Req() req: any) {
    return this.weeklyFigures.table(await this.me(req), dateOf(week), projectIdOf(projectId));
  }

  @Get('weekly/people/:userId')
  async weeklyPerson(@Param('userId', ParseIntPipe) userId: number, @Query('week') week: string | undefined, @Query('projectId') projectId: string | undefined, @Req() req: any) {
    return this.weeklyFigures.person(await this.me(req), userId, dateOf(week), projectIdOf(projectId));
  }

  @Get('weekly/export')
  async weeklyExport(@Query('week') week: string | undefined, @Query('projectId') projectId: string | undefined, @Req() req: any, @Res() res: Response) {
    const { buffer, filename } = await this.weeklyFigures.exportExcel(await this.me(req), dateOf(week), projectIdOf(projectId));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  }

  @Get('people/:userId')
  async person(@Param('userId', ParseIntPipe) userId: number, @Query('date') date: string | undefined, @Query('preview') preview: string | undefined, @Req() req: any) {
    return this.scorecard.person(await this.me(req), userId, dateOf(date), preview === '1' || preview === 'true');
  }

  @Post('overrides')
  async setOverride(@Body() dto: CreateScoreOverrideDto, @Req() req: any) {
    return this.scorecard.setOverride(await this.me(req), dto);
  }

  @Patch('overrides/:id/remove')
  async removeOverride(@Param('id', ParseIntPipe) id: number, @Body() dto: RemoveScoreOverrideDto, @Req() req: any) {
    return this.scorecard.removeOverride(await this.me(req), id, dto);
  }
}
