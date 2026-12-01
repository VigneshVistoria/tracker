#!/usr/bin/env bash
# One-off (2026-10-16, requested by the user): delete project #1 "Property
# Tax" - an early test project with nothing attached. Takes a backup first,
# re-checks it is still empty, then deletes in one transaction (its
# user_projects rows go with it via ON DELETE CASCADE). Undo = restore the
# backup this prints.
set -euo pipefail
cd /home/ec2-user/tracker
./db-backup.sh
cd backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

echo "=== Pre-check: project 1 is 'Property Tax' and still empty"
NAME=$(Q -At -c "select name from projects where id = 1")
[ "$NAME" = "Property Tax" ] || { echo "ABORT: project 1 is '$NAME'"; exit 1; }
LINKED=0
for t in $(Q -At -c "select table_name from information_schema.columns where table_schema='public' and column_name='projectId'"); do
  n=$(Q -At -c "select count(*) from \"$t\" where \"projectId\" = 1")
  [ "$n" = "0" ] || { echo "  $t: $n rows"; LINKED=1; }
done
for t in $(Q -At -c "select table_name from information_schema.columns where table_schema='public' and column_name='projectName'"); do
  n=$(Q -At -c "select count(*) from \"$t\" where \"projectName\" = 'Property Tax'")
  [ "$n" = "0" ] || { echo "  $t: $n rows (by name)"; LINKED=1; }
done
[ "$LINKED" = "0" ] || { echo "ABORT: something is linked to Property Tax"; exit 1; }

echo "=== Delete"
Q -c "BEGIN; DELETE FROM projects WHERE id = 1 AND name = 'Property Tax'; COMMIT;"

echo "=== Result"
Q -c "select id, name from projects order by id"
Q -At -c "select 'user_projects left for project 1: ' || count(*) from user_projects where \"projectsId\" = 1"
echo "PROPERTY TAX PROJECT DELETED"
