import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { UnsafeUrlError } from "../../lib/urlSafety.js";
import {
  disconnectSlack,
  getDecryptedSlackWebhookUrl,
  getSlackIntegrationStatus,
  sendSlackTestMessage,
  SlackNotConnectedError,
  SlackRequestFailedError,
  setSlackWebhookUrl,
} from "./slackIntegrationService.js";

vi.mock("../../lib/safeFetch.js", () => ({ safeFetch: vi.fn() }));
const { safeFetch } = await import("../../lib/safeFetch.js");
const mockedSafeFetch = vi.mocked(safeFetch);

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("slackIntegrationService", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
    mockedSafeFetch.mockReset();
  });

  it("rejects a URL that isn't hooks.slack.com", async () => {
    tenantId = await createTestTenant();
    await expect(
      withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: "https://example.com/not-slack", actorId: "u1" })),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("rejects a private/internal URL even with the right hostname spoofed in the path", async () => {
    tenantId = await createTestTenant();
    await expect(
      withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: "http://127.0.0.1/services/hooks.slack.com", actorId: "u1" })),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("accepts and encrypts a real hooks.slack.com URL", async () => {
    tenantId = await createTestTenant();
    const url = "https://hooks.slack.com/services/T000/B000/abcdef123456";
    await withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: url, actorId: "u1" }));

    const status = await withTenant(tenantId, (db) => getSlackIntegrationStatus(db, tenantId));
    expect(status.connected).toBe(true);
    expect(JSON.stringify(status)).not.toContain("hooks.slack.com");

    const decrypted = await withTenant(tenantId, (db) => getDecryptedSlackWebhookUrl(db, tenantId));
    expect(decrypted).toBe(url);
  });

  it("disconnectSlack clears the stored webhook", async () => {
    tenantId = await createTestTenant();
    const url = "https://hooks.slack.com/services/T000/B000/abcdef123456";
    await withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: url, actorId: "u1" }));
    await withTenant(tenantId, (db) => disconnectSlack(db, { tenantId, actorId: "u1" }));

    const status = await withTenant(tenantId, (db) => getSlackIntegrationStatus(db, tenantId));
    expect(status.connected).toBe(false);
    const decrypted = await withTenant(tenantId, (db) => getDecryptedSlackWebhookUrl(db, tenantId));
    expect(decrypted).toBeNull();
  });

  it("sendSlackTestMessage throws a clear error when not connected", async () => {
    tenantId = await createTestTenant();
    await expect(withTenant(tenantId, (db) => sendSlackTestMessage(db, tenantId))).rejects.toThrow(SlackNotConnectedError);
  });

  it("sendSlackTestMessage posts to the stored webhook when connected", async () => {
    tenantId = await createTestTenant();
    const url = "https://hooks.slack.com/services/T000/B000/abcdef123456";
    await withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: url, actorId: "u1" }));

    mockedSafeFetch.mockResolvedValueOnce({ ok: true } as Response);
    await withTenant(tenantId, (db) => sendSlackTestMessage(db, tenantId));

    expect(mockedSafeFetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "POST", body: expect.stringContaining("Nova is connected") }),
    );
  });

  it("sendSlackTestMessage throws a clear error when Slack rejects the request", async () => {
    tenantId = await createTestTenant();
    const url = "https://hooks.slack.com/services/T000/B000/abcdef123456";
    await withTenant(tenantId, (db) => setSlackWebhookUrl(db, { tenantId, webhookUrl: url, actorId: "u1" }));

    mockedSafeFetch.mockResolvedValueOnce({ ok: false, status: 404 } as Response);
    await expect(withTenant(tenantId, (db) => sendSlackTestMessage(db, tenantId))).rejects.toThrow(SlackRequestFailedError);
  });
});
