import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TeamSettings } from '../team-settings/team-settings.entity';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { GuardsModule } from '../common/guards.module';
import { PerformanceMetricsModule } from '../performance-metrics/performance-metrics.module';
import { DevNextStepService } from './dev-next-step.service';
import { DevNextStepController } from './dev-next-step.controller';

// [CC-023] "Your next step" on the task page - see ./dev-next-step.ts.
@Module({
  imports: [TypeOrmModule.forFeature([TeamSettings]), UsersModule, AuditModule, GuardsModule, PerformanceMetricsModule],
  controllers: [DevNextStepController],
  providers: [DevNextStepService],
})
export class DevNextStepModule {}
