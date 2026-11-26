import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional } from 'class-validator';
import { PILOT_USERS_MAX } from '../my-work-screen';

export class SaveMyWorkScreenDto {
  @IsBoolean()
  enabled: boolean;

  @IsArray()
  @ArrayMaxSize(PILOT_USERS_MAX)
  @IsInt({ each: true })
  pilotUserIds: number[];

  // "mywork_work_status" switch. Left out = unchanged.
  @IsOptional()
  @IsBoolean()
  workStatus?: boolean;
}
