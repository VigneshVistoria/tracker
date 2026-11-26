#!/usr/bin/env bash
# CC-009 Part B: metric pages (switch column + per-metric bands, seeded).
# Takes a fresh backup first (../db-backup.sh) and stops if it fails. Run it
# BEFORE the deploy - the new code reads the new column and table. Safe to
# run again: skips the migration if the table exists and only reports.
# Rollback: 2026-11-metric-pages.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

HAS=$(Q -At -c "select count(*) from information_schema.tables where table_schema='public' and table_name='performance_metric_bands'")
if [ "$HAS" = "0" ]; then
  echo "=== Backup"
  ../db-backup.sh
  echo "=== Migration"
  Q -q -f migrations/2026-11-metric-pages.sql
else
  echo "=== Already applied - report only"
fi

echo "=== Result"
Q -c "select \"tenantId\", \"metricPagesRoles\", \"percentBands\", \"breachBands\" from performance_tracking_settings"
Q -c "select \"tenantId\", metric, bands from performance_metric_bands order by 1, 2"
echo "METRIC PAGES MIGRATION DONE"
