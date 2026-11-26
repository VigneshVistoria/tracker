#!/usr/bin/env bash
# CC-018: users."firstLoginAt" (backfilled from sessions + audit log),
# no metric record changed. Takes a fresh backup first (../db-backup.sh) and stops if it
# fails. Run it BEFORE the deploy - the new code reads the new column. Safe
# to run again: skips the migration if the column exists and only reports.
# Rollback: 2026-11-first-login.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

HAS=$(Q -At -c "select count(*) from information_schema.columns where table_schema='public' and table_name='users' and column_name='firstLoginAt'")
if [ "$HAS" = "0" ]; then
  echo "=== Backup"
  ../db-backup.sh
  echo "=== Migration"
  Q -q -f migrations/2026-11-first-login.sql
else
  echo "=== Already applied - report only"
fi

echo "=== Result"
Q -c "select id, \"fullName\", role, \"firstLoginAt\" from users order by \"firstLoginAt\" nulls first, id"
echo "FIRST LOGIN MIGRATION DONE"
