-- Rollback of 2026-11-metric-pages.sql.
BEGIN;
DROP TABLE IF EXISTS performance_metric_bands;
ALTER TABLE performance_tracking_settings DROP COLUMN IF EXISTS "metricPagesRoles";
COMMIT;
