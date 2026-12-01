-- Run once against the database, after the first `prisma migrate dev` and
-- after enable-rls.sql. Creates the role the running API actually connects
-- as for all normal traffic.
--
-- Why this exists: Postgres superusers (and any role with BYPASSRLS) ignore
-- row-level security entirely, even on a table with FORCE ROW LEVEL SECURITY
-- set - that override is unconditional and cannot be fixed with more policies.
-- The role created by the official Postgres/pgvector Docker image via
-- POSTGRES_USER (here, "nova") is a superuser, so every query made as that
-- role has always silently bypassed RLS regardless of enable-rls.sql. That
-- role must stay reserved for migrations (DDL) only. The running API, the
-- email-sequence background processor, and the test suite must all connect
-- as the restricted role below instead - see APP_DATABASE_URL in .env and
-- packages/db/src/client.ts.
--
-- Usage: psql "$DATABASE_URL" -f packages/db/sql/create-app-role.sql
-- (run as the superuser/owner connection, i.e. $DATABASE_URL, not
-- $APP_DATABASE_URL - this role can't grant itself privileges)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_app') THEN
    CREATE ROLE nova_app LOGIN PASSWORD 'nova_app_dev_only_change_me' NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT CONNECT ON DATABASE nova TO nova_app;
GRANT USAGE ON SCHEMA public TO nova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nova_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nova_app;

-- Covers tables added by future migrations without re-running this script,
-- as long as they're created by the same owner role that ran the migration.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nova_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nova_app;
