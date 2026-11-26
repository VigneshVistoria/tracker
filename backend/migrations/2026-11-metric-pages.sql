-- CC-009 Part B (26-11-2026): metric pages.
-- 1. Switch "metric_pages": performance_tracking_settings."metricPagesRoles"
--    (roles that may open the pages; [] = OFF). Set to Programme Manager
--    only for tenants that have a settings row (the user's instruction:
--    ON for PM only so they can check).
-- 2. performance_metric_bands: per-metric score bands 0-5, seeded from the
--    shared lists so that no score changes.
BEGIN;

ALTER TABLE performance_tracking_settings ADD COLUMN "metricPagesRoles" jsonb NOT NULL DEFAULT '[]';
UPDATE performance_tracking_settings SET "metricPagesRoles" = '["program_manager"]';

CREATE TABLE performance_metric_bands (
  "tenantId" integer NOT NULL,
  metric varchar(4) NOT NULL,
  bands jsonb NOT NULL,
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  "updatedByUserId" integer NULL,
  PRIMARY KEY ("tenantId", metric),
  CONSTRAINT performance_metric_bands_five CHECK (jsonb_typeof(bands) = 'array' AND jsonb_array_length(bands) = 5)
);

-- Seed: every tenant, every banded metric, from its shared lists (or the
-- defaults 95/85/70/50 and 0/1/2/3). Q3 (lower is better) was scored on
-- 100 minus the value, so its thresholds are 100 minus the percent bands.
INSERT INTO performance_metric_bands ("tenantId", metric, bands)
SELECT t.id, m.metric,
       CASE
         WHEN m.kind = 'pct_up' THEN jsonb_build_array(p->0, p->1, p->2, p->3, NULL)
         WHEN m.kind = 'pct_down' THEN jsonb_build_array(100 - (p->>0)::numeric, 100 - (p->>1)::numeric, 100 - (p->>2)::numeric, 100 - (p->>3)::numeric, NULL)
         ELSE jsonb_build_array(b->0, b->1, b->2, b->3, NULL)
       END
  FROM tenants t
  LEFT JOIN performance_tracking_settings s ON s."tenantId" = t.id
  CROSS JOIN LATERAL (SELECT COALESCE(s."percentBands", '[95, 85, 70, 50]'::jsonb) AS p, COALESCE(s."breachBands", '[0, 1, 2, 3]'::jsonb) AS b) x
  CROSS JOIN (VALUES
    ('D1', 'pct_up'), ('D2', 'pct_up'), ('D3', 'pct_up'), ('D4', 'count'),
    ('Q1', 'pct_up'), ('Q2', 'pct_up'), ('Q3', 'pct_down'), ('Q4', 'count'),
    ('P1', 'pct_up'), ('P2', 'pct_up'), ('P3', 'pct_up'), ('P4', 'count'),
    ('C1', 'pct_up'), ('C2', 'count'), ('C3', 'pct_up'), ('C4', 'pct_up'), ('C5', 'pct_up'), ('C6', 'pct_up'),
    ('O1', 'count'), ('O2', 'count'), ('O3', 'count'), ('O4', 'count'),
    ('L3', 'count'), ('L4', 'pct_up')
  ) AS m(metric, kind);

COMMIT;
