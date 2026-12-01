#!/usr/bin/env bash
# [CC-023] dev_next_step switch: team_settings."devNextStepProjectIds",
# then ON for the LMS project (by name, must match exactly one project).
#
#   ./2026-12-dev-next-step-apply.sh --check   read-only, changes nothing
#   ./2026-12-dev-next-step-apply.sh           backup, migrate, LMS on, report
#
# Takes a fresh backup first (../db-backup.sh) and stops if it fails - this
# is the only backup. Safe to run again (skips the column if it exists; LMS
# is added only once). Rollback: 2026-12-dev-next-step.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

echo "=== Before"
Q -c "select id, name from projects where name = 'LMS'"
HAS=$(Q -At -c "select count(*) from information_schema.columns where table_name='team_settings' and column_name='devNextStepProjectIds'")
N=$(Q -At -c "select count(*) from projects where name = 'LMS'")
if [ "$N" != "1" ]; then echo "STOP: expected exactly 1 project named LMS, found $N"; exit 1; fi
if [ "${1:-}" = "--check" ]; then
  echo "=== Check only: column exists = $([ "$HAS" = "0" ] && echo no || echo yes). Nothing changed."
  exit 0
fi

echo "=== Backup"
../db-backup.sh
if [ "$HAS" = "0" ]; then
  echo "=== Migration"
  Q -q -f migrations/2026-12-dev-next-step.sql
else
  echo "=== Column already there - migration skipped"
fi
echo "=== LMS on"
Q -c "update team_settings set \"devNextStepProjectIds\" = \"devNextStepProjectIds\" || to_jsonb((select id from projects where name = 'LMS'))
       where not (\"devNextStepProjectIds\" @> to_jsonb((select id from projects where name = 'LMS')))"
echo "=== Result"
Q -c "select \"tenantId\", \"requirementsTree\", \"devNextStepProjectIds\" from team_settings order by 1"
echo "DEV NEXT STEP MIGRATION DONE (expect: devNextStepProjectIds = [<LMS id>] for tenant 1)"
