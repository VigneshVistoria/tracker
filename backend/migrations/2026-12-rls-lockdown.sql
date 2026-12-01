-- [CC-025] Lock the public schema away from the Supabase Data API.
--
-- Supabase advisor "rls_disabled_in_public": 105 of 114 public tables had
-- RLS off, and anon/authenticated held ALL privileges (incl. TRUNCATE) on
-- every table, sequence and function, so anyone with the project's anon
-- key could read/edit/delete Tracker data over the REST API.
--
-- Tracker never uses the Data API: the backend connects directly as
-- `postgres` (table owner + BYPASSRLS), and Storage uses the service-role
-- key (BYPASSRLS). So the fix is deny-all for anon/authenticated:
--   1. RLS on for every public table, no policies.
--   2. Revoke every anon/authenticated privilege in public (+ PUBLIC
--      schema usage / function execute).
--   3. Future objects: default privileges for `postgres` no longer grant
--      anon/authenticated anything, and an event trigger enables RLS on
--      any new public table automatically.
--
-- Idempotent; safe to re-run.

BEGIN;

-- 1. RLS on every table in public (no policies = no rows for non-bypass roles).
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;

-- 2. Revoke Data API roles' access to existing objects.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SCHEMA public FROM anon, authenticated;
REVOKE USAGE ON SCHEMA public FROM PUBLIC;

-- 3a. Future objects created by postgres (all Tracker migrations).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- 3b. Auto-enable RLS on new public tables.
CREATE OR REPLACE FUNCTION public.tracker_auto_enable_rls()
RETURNS event_trigger LANGUAGE plpgsql AS $$
DECLARE obj record;
BEGIN
  FOR obj IN SELECT * FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type = 'table' AND schema_name = 'public'
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', obj.object_identity);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.tracker_auto_enable_rls() FROM anon, authenticated, PUBLIC;

DROP EVENT TRIGGER IF EXISTS tracker_auto_enable_rls;
CREATE EVENT TRIGGER tracker_auto_enable_rls ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  EXECUTE FUNCTION public.tracker_auto_enable_rls();

COMMIT;
