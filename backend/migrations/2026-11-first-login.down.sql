-- Rollback of 2026-11-first-login.sql (CC-018).
ALTER TABLE users DROP COLUMN IF EXISTS "firstLoginAt";
