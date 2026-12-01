#!/usr/bin/env bash
# Requirements work-item import: srs_imports, srs_import_keys and the
# team_settings."requirementsImport" switch (OFF).
#
#   ./2026-12-requirements-import-apply.sh --check   read-only: shows whether
#                                                    it is applied and the
#                                                    current counts. Changes
#                                                    nothing, takes no backup.
#   ./2026-12-requirements-import-apply.sh           backup, migrate, report
#
# Takes a fresh backup first (../db-backup.sh) and stops if it fails - this
# is the only backup, don't run db-backup.sh before it. Run it BEFORE the
# deploy (the live code does not use these tables). Safe to run again:
# skips the migration if srs_imports exists.
# Rollback: 2026-12-requirements-import.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

counts() {
  Q -At -c "select 'epics ' || (select count(*) from srs_epics) || ', stories ' || (select count(*) from srs_stories) || ', criteria ' || (select count(*) from srs_criteria)
    || ', client items ' || (select count(*) from srs_client_items) || ', story tickets ' || (select count(*) from srs_story_tickets) || ', tasks ' || (select count(*) from project_tasks)"
}

echo "=== Before"
counts
# Switch state (Requirements tree, which also gates the SRS editor).
Q -c "select \"tenantId\", \"requirementsTree\" from team_settings order by 1"
HAS=$(Q -At -c "select count(*) from information_schema.tables where table_name='srs_imports'")
if [ "${1:-}" = "--check" ]; then
  echo "=== Check only: import migration applied = $([ "$HAS" = "0" ] && echo no || echo yes). Nothing changed."
  exit 0
fi

if [ "$HAS" = "0" ]; then
  echo "=== Backup"
  ../db-backup.sh
  echo "=== Migration"
  Q -q -f migrations/2026-12-requirements-import.sql
else
  echo "=== Migration already applied - skipped"
fi

echo "=== Result"
Q -c "select table_name, count(*) as columns from information_schema.columns where table_name in ('srs_imports','srs_import_keys') group by 1 order by 1"
Q -c "select column_name, data_type, column_default from information_schema.columns where table_name='team_settings' and column_name='requirementsImport'"
Q -c "select \"tenantId\", \"requirementsImport\" from team_settings"
counts
echo "REQUIREMENTS IMPORT MIGRATION DONE (expect: srs_imports 12 columns, srs_import_keys 8 columns, requirementsImport boolean default false and false for every tenant, counts same as Before)"
