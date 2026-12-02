-- Narrow, deliberate, auditable exceptions to "every tenant-scoped table has
-- RLS" (see enable-rls.sql and docs/ARCHITECTURE.md -> "Security model"):
-- resolving a bearer credential (an API token, or an incoming webhook's URL
-- token) to its tenant is a chicken-and-egg problem under RLS - you can't
-- set app.tenant_id before you know which tenant the credential belongs to,
-- and you can't look up the row to find out without app.tenant_id already
-- being set.
--
-- A SECURITY DEFINER function is the standard Postgres answer: it executes
-- with its OWNER's privileges (here, the superuser role that runs this
-- script, same as every other one-time setup script), not the caller's - so
-- it can bypass RLS internally, while the restricted nova_app role can only
-- ever call it with an exact high-entropy value it already possesses (there
-- is no enumeration path), never read these tables directly. SET
-- search_path pins against search-path-based privilege escalation, the
-- standard hardening for SECURITY DEFINER functions.
--
-- Must run AFTER create-app-role.sql (the GRANTs below need nova_app to
-- already exist) - see docs/DEPLOY.md.

CREATE OR REPLACE FUNCTION lookup_api_token(p_token_hash text)
RETURNS TABLE(id text, tenant_id text, scopes text[], revoked_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, "tenantId", scopes, "revokedAt" FROM "ApiToken" WHERE "tokenHash" = p_token_hash;
$$;

GRANT EXECUTE ON FUNCTION lookup_api_token(text) TO nova_app;

CREATE OR REPLACE FUNCTION lookup_incoming_webhook(p_token text)
RETURNS TABLE(id text, tenant_id text, object_type_id text, is_active boolean)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, "tenantId", "objectTypeId", "isActive" FROM "IncomingWebhookEndpoint" WHERE "token" = p_token;
$$;

GRANT EXECUTE ON FUNCTION lookup_incoming_webhook(text) TO nova_app;

-- Added 2026-12-02, same chicken-and-egg reasoning as the two functions
-- above: the email open/click tracking routes (publicEmailTrackingRoutes.ts)
-- only ever have an EmailSendLog id in the URL, not a tenant slug - there is
-- no tenant context to set before this lookup, same as an API token or an
-- incoming webhook token. (Found live-testing: an earlier version of those
-- routes queried EmailSendLog through the plain, no-tenant-context `prisma`
-- client directly - RLS silently matched zero rows for every open/click,
-- so the pixel/redirect both still "worked" from the sender's perspective
-- while the actual openedAt/firstClickedAt/clickCount updates were quietly
-- no-ops the entire time. See docs/ARCHITECTURE.md -> "Email open/click
-- tracking".)
CREATE OR REPLACE FUNCTION lookup_email_send_log(p_log_id text)
RETURNS TABLE(id text, tenant_id text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, "tenantId" FROM "EmailSendLog" WHERE id = p_log_id;
$$;

GRANT EXECUTE ON FUNCTION lookup_email_send_log(text) TO nova_app;
