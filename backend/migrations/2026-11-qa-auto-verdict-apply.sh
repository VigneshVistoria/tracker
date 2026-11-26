#!/usr/bin/env bash
# CC-016: qa_auto_verdict switch column (projects."qaAutoVerdictSince"), ON
# for LMS. Takes a fresh backup first (../db-backup.sh) and stops if it
# fails. Run it BEFORE the deploy - the new code reads the new column. Safe
# to run again: skips the migration if the column exists and only reports.
# Rollback: 2026-11-qa-auto-verdict.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

HAS=$(Q -At -c "select count(*) from information_schema.columns where table_schema='public' and table_name='projects' and column_name='qaAutoVerdictSince'")
if [ "$HAS" = "0" ]; then
  echo "=== Backup"
  ../db-backup.sh
  echo "=== Migration"
  Q -q -f migrations/2026-11-qa-auto-verdict.sql
else
  echo "=== Already applied - report only"
fi

echo "=== Result"
Q -c "select id, name, \"qaAutoVerdictSince\" from projects order by id"
echo "QA AUTO VERDICT MIGRATION DONE"
