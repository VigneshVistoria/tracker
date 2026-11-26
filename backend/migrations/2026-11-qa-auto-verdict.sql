-- CC-016 (26-11-2026): switch qa_auto_verdict per project - QA quick
-- Pass / Fail on tasks waiting in QA, plus a reminder after 2 working days.
-- NULL = OFF; a timestamp = ON since then (nothing before it is touched:
-- reminders only for rounds submitted from then on). ON for LMS.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS "qaAutoVerdictSince" timestamptz NULL;
UPDATE projects SET "qaAutoVerdictSince" = now() WHERE name = 'LMS' AND "qaAutoVerdictSince" IS NULL;
