import { BadRequestException, Body, Controller, Get, Param, Patch, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn } from 'class-validator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { UsersService } from '../../users/users.service';
import { UserRole } from '../../users/user.entity';
import { MetricPagesService } from './metric-pages.service';
import { METRIC_PAGES_ROLE_CHOICES } from './metric-catalog';

export class MetricPagesSwitchDto {
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(METRIC_PAGES_ROLE_CHOICES, { each: true })
  roles: UserRole[];
}

export class MetricBandsDto {
  // 5 thresholds (scores 5, 4, 3, 2, 1); the last may be null. Checked in
  // the service (bandsProblem).
  @IsArray()
  @ArrayMinSize(5)
  @ArrayMaxSize(5)
  bands: Array<number | null>;
}

const weekOf = (w: string | undefined) => {
  if (w !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(w)) throw new BadRequestException('week must be YYYY-MM-DD.');
  return w;
};
const projectIdOf = (id: string | undefined) => {
  if (id === undefined || id === '') return undefined;
  if (!/^\d+$/.test(id)) throw new BadRequestException('projectId must be a number.');
  return Number(id);
};

// CC-009 Part B (26-11-2026): metric pages, behind switch "metric_pages".
@Controller('performance-tracking/metric-pages')
@UseGuards(JwtAuthGuard)
export class MetricPagesController {
  constructor(
    private pages: MetricPagesService,
    private usersService: UsersService,
  ) {}

  private async me(req: any) {
    const user = await this.usersService.findById(req.user.sub);
    if (!user || user.tenantId !== req.user.tenantId) throw new BadRequestException('Unknown user.');
    return user;
  }

  @Get('me')
  async mine(@Req() req: any) {
    return this.pages.me(await this.me(req));
  }

  @Get('switch')
  async getSwitch(@Req() req: any) {
    return this.pages.getSwitch(await this.me(req));
  }

  @Patch('switch')
  async saveSwitch(@Body() dto: MetricPagesSwitchDto, @Req() req: any) {
    return this.pages.saveSwitch(await this.me(req), dto.roles);
  }

  @Get(':code')
  async page(@Param('code') code: string, @Query('week') week: string | undefined, @Query('projectId') projectId: string | undefined, @Req() req: any) {
    return this.pages.page(await this.me(req), code, weekOf(week), projectIdOf(projectId));
  }

  @Get(':code/export')
  async export(@Param('code') code: string, @Query('week') week: string | undefined, @Query('projectId') projectId: string | undefined, @Req() req: any, @Res() res: Response) {
    const { buffer, filename } = await this.pages.exportExcel(await this.me(req), code, weekOf(week), projectIdOf(projectId));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  }

  @Patch(':code/bands')
  async saveBands(@Param('code') code: string, @Body() dto: MetricBandsDto, @Req() req: any) {
    return this.pages.saveBands(await this.me(req), code, dto.bands);
  }
}
