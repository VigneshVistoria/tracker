import { Body, Controller, Get, Param, ParseIntPipe, Put, Req, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsInt, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import { DevNextStepService } from './dev-next-step.service';

export class SaveDevNextStepSettingsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  projectIds: number[];
}

// [CC-023] "Your next step" (read-only) + its switch.
@Controller('dev-next-step')
@UseGuards(JwtAuthGuard)
export class DevNextStepController {
  constructor(private service: DevNextStepService, private usersService: UsersService) {}

  private async me(req: any) {
    return (await this.usersService.findByIdAndTenant(req.user.sub, req.user.tenantId))!;
  }

  @Get('tasks/:taskId')
  async forTask(@Param('taskId', ParseIntPipe) taskId: number, @Req() req: any) {
    return this.service.forTask(taskId, await this.me(req), req.user.tenantId);
  }

  @Get('settings')
  async settings(@Req() req: any) {
    return this.service.settings(await this.me(req), req.user.tenantId);
  }

  @Put('settings')
  async save(@Body() dto: SaveDevNextStepSettingsDto, @Req() req: any) {
    return this.service.saveSettings(dto.projectIds, await this.me(req), req.user.tenantId);
  }
}
