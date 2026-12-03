import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { encryptSecret, decryptSecret } from "../../lib/crypto.js";
import { assertPublicHttpUrl, UnsafeUrlError } from "../../lib/urlSafety.js";
import { safeFetch } from "../../lib/safeFetch.js";

/**
 * Slack notifications (added 2026-12-03) - the one "Marketplace install"
 * that doesn't need a registered OAuth developer app: a tenant generates
 * an Incoming Webhook URL from Slack's own UI (Slack handles the
 * authorization on their side) and pastes it in here. That's why this is
 * a plain encrypted-URL-per-tenant model, not another OAuth connection
 * like Calendar/Ads/Social - see docs/ARCHITECTURE.md -> "Slack
 * notifications". One webhook per tenant, not per-user.
 */

export class SlackNotConnectedError extends Error {}
export class SlackRequestFailedError extends Error {}

/** A real SSRF guard (assertPublicHttpUrl, same one call_webhook/outgoing
 * webhooks use) plus a business-rule guard on top: this field is
 * presented to the user as "paste your Slack Incoming Webhook URL," not a
 * general-purpose callback, so anything that isn't actually a Slack
 * webhook URL is rejected with a clear, specific error rather than
 * silently accepted as "any public https URL". */
function assertSlackWebhookUrl(url: string): void {
  assertPublicHttpUrl(url);
  const hostname = new URL(url).hostname.toLowerCase();
  if (hostname !== "hooks.slack.com") {
    throw new UnsafeUrlError('That doesn\'t look like a Slack Incoming Webhook URL - it should start with "https://hooks.slack.com/services/".');
  }
}

export async function getSlackIntegrationStatus(db: TenantDb, tenantId: string): Promise<{ connected: boolean }> {
  const row = await db.slackIntegration.findUnique({ where: { tenantId } });
  return { connected: !!row };
}

export async function setSlackWebhookUrl(
  db: TenantDb,
  params: { tenantId: string; webhookUrl: string; actorId: string },
): Promise<{ connected: true }> {
  assertSlackWebhookUrl(params.webhookUrl);

  await db.slackIntegration.upsert({
    where: { tenantId: params.tenantId },
    create: { tenantId: params.tenantId, webhookUrlEnc: encryptSecret(params.webhookUrl) },
    update: { webhookUrlEnc: encryptSecret(params.webhookUrl) },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "slack_integration.connect",
  });

  return { connected: true };
}

export async function disconnectSlack(db: TenantDb, params: { tenantId: string; actorId: string }): Promise<{ ok: true }> {
  const existing = await db.slackIntegration.findUnique({ where: { tenantId: params.tenantId } });
  if (existing) {
    await db.slackIntegration.delete({ where: { tenantId: params.tenantId } });
    await recordAudit(db, {
      tenantId: params.tenantId,
      actorType: "USER",
      actorId: params.actorId,
      action: "slack_integration.disconnect",
    });
  }
  return { ok: true };
}

/** Internal use only (workflowEngine.ts's send_slack_message action and
 * sendSlackTestMessage below) - never return this from a route. */
export async function getDecryptedSlackWebhookUrl(db: TenantDb, tenantId: string): Promise<string | null> {
  const row = await db.slackIntegration.findUnique({ where: { tenantId } });
  if (!row) return null;
  return decryptSecret(row.webhookUrlEnc);
}

export async function sendSlackTestMessage(db: TenantDb, tenantId: string): Promise<void> {
  const url = await getDecryptedSlackWebhookUrl(db, tenantId);
  if (!url) {
    throw new SlackNotConnectedError("Slack is not connected for this tenant - connect it from the Marketplace first.");
  }

  const res = await safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "✅ Nova is connected to this Slack channel." }),
  });
  if (!res.ok) {
    throw new SlackRequestFailedError(`Slack rejected the test message (status ${res.status})`);
  }
}
