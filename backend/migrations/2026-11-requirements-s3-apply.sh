#!/usr/bin/env bash
# Requirements traceability Stage 3: srs_sections, srs_blocks, srs_comments,
# srs_edit_history (append-only), requirement/document columns, then the
# Lien SRS's 6 sections and 40 requirement blocks.
#
#   ./2026-11-requirements-s3-apply.sh --check   read-only: shows the SRS,
#                                                requirement counts per
#                                                prefix and whether Stage 3
#                                                is applied. Changes nothing,
#                                                takes no backup.
#   ./2026-11-requirements-s3-apply.sh           backup, migrate, seed, report
#
# Takes a fresh backup first (../db-backup.sh) and stops if it fails - this
# is the only backup, don't run db-backup.sh before it. Run it BEFORE the
# Stage 3 deploy (the live Stage 2 code does not use these tables). Safe to
# run again: skips the migration if srs_sections exists and the seed if the
# SRS already has sections.
# Rollback: 2026-11-requirements-s3.down.sql.
set -euo pipefail
cd /home/ec2-user/tracker/backend
set -a; . ./.env; set +a
export PGPASSWORD="$DB_PASSWORD" PGSSLMODE=require
Q() { psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USERNAME" -d "$DB_NAME" -v ON_ERROR_STOP=1 "$@"; }

echo "=== Before"
Q -c "select d.id, d.name, d.version, d.status, d.\"signedOffByUserId\", p.name as project from srs_documents d join projects p on p.id = d.\"projectId\" where d.\"projectId\" = 6"
Q -c "select r.prefix, count(*) filter (where r.\"deletedAt\" is null) as live, count(*) filter (where r.\"sectionId\" is not null) as with_section
  from srs_requirements r join srs_documents d on d.id = r.\"srsId\" where d.\"projectId\" = 6 group by 1 order by 1"
Q -At -c "select 'stories ' || count(*) || ', story-requirement links ' || (select count(*) from srs_story_requirements) || ', results ' || (select count(*) from srs_criterion_results) from srs_stories"

HAS=$(Q -At -c "select count(*) from information_schema.tables where table_name='srs_sections'")
if [ "${1:-}" = "--check" ]; then
  echo "=== Check only: Stage 3 migration applied = $([ "$HAS" = "0" ] && echo no || echo yes). Nothing changed."
  exit 0
fi

if [ "$HAS" = "0" ]; then
  echo "=== Backup"
  ../db-backup.sh
  echo "=== Migration"
  Q -q -f migrations/2026-11-requirements-s3.sql
else
  echo "=== Migration already applied - skipped"
fi

echo "=== Seed"
Q -q -f migrations/2026-11-requirements-s3-seed.sql

echo "=== Result"
Q -c "select s.\"sortOrder\", s.number, s.title, s.prefix, count(b.id) as blocks, string_agg(r.code, ' ' order by b.\"sortOrder\") as ids
  from srs_sections s join srs_documents d on d.id = s.\"srsId\" left join srs_blocks b on b.\"sectionId\" = s.id and b.\"deletedAt\" is null
  left join srs_requirements r on r.id = b.\"requirementId\" where d.\"projectId\" = 6 group by s.id order by s.\"sortOrder\""
Q -c "select count(*) filter (where r.\"sectionId\" is null and r.\"deletedAt\" is null) as reqs_without_section, count(*) as reqs
  from srs_requirements r join srs_documents d on d.id = r.\"srsId\" where d.\"projectId\" = 6"
Q -At -c "select 'stories ' || count(*) || ', story-requirement links ' || (select count(*) from srs_story_requirements) || ', results ' || (select count(*) from srs_criterion_results) from srs_stories"
Q -c "select \"entityType\", action, after from srs_edit_history order by id"
Q -c "select status from srs_documents where \"projectId\" = 6"
echo "REQUIREMENTS S3 MIGRATION DONE (expect: 6 sections 4.1/4.2/5.1/5.2/6/'3, 9' with 12/5/5/6/8/4 blocks, 0 reqs without section, 40 reqs, stories/links/results same as Before, 1 seeded row, status in_review)"
