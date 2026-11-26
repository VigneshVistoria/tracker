import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

// CC-016 (26-11-2026): QA quick Pass / Fail (switch qa_auto_verdict).
export const QA_QUICK_FAIL_REASON_MIN = 10;

export class QaQuickVerdictDto {
  @IsIn(['pass', 'fail'], { message: 'verdict must be pass or fail.' })
  verdict: 'pass' | 'fail';

  // Fail: what is wrong (at least QA_QUICK_FAIL_REASON_MIN characters).
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  // Fail on a tracked project: the Test failed reason (same list as Reject).
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reason?: string;
}
