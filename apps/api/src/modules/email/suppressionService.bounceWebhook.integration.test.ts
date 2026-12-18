import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  ensureEmailBounceWebhookToken,
  isSuppressed,
  listSuppressions,
  receiveEmailBounceEvent,
  resolveTenantByEmailBounceWebhookToken,
  suppressEmail,
} from "./suppressionService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("bounce/complaint suppression webhook (added 2026-12-18)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "ensureEmailBounceWebhookToken is idempotent and resolves back to the same tenant",
    async () => {
      tenantId = await createTestTenant();

      const first = await ensureEmailBounceWebhookToken(tenantId);
      const second = await ensureEmailBounceWebhookToken(tenantId);
      expect(second).toBe(first);

      const resolved = await resolveTenantByEmailBounceWebhookToken(first);
      expect(resolved?.id).toBe(tenantId);
    },
    20000,
  );

  it("resolveTenantByEmailBounceWebhookToken returns null for an unknown token", async () => {
    tenantId = await createTestTenant();
    expect(await resolveTenantByEmailBounceWebhookToken("not-a-real-token")).toBeNull();
  });

  it(
    "receiveEmailBounceEvent suppresses the address with a reason matching the event type",
    async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        await receiveEmailBounceEvent(db, { tenantId, email: "bounced@example.com", event: "bounce" });
        await receiveEmailBounceEvent(db, { tenantId, email: "complained@example.com", event: "complaint" });

        expect(await isSuppressed(db, tenantId, "bounced@example.com")).toBe(true);
        expect(await isSuppressed(db, tenantId, "complained@example.com")).toBe(true);

        const suppressions = await listSuppressions(db, tenantId);
        expect(suppressions.find((s) => s.email === "bounced@example.com")?.reason).toBe("bounced");
        expect(suppressions.find((s) => s.email === "complained@example.com")?.reason).toBe("complained");
      });
    },
    20000,
  );

  it(
    "suppressEmail returns the upserted row so a manual-add route can return it directly",
    async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const created = await suppressEmail(db, { tenantId, email: "manual@example.com", reason: "bounced" });
        expect(created.email).toBe("manual@example.com");
        expect(created.reason).toBe("bounced");
        expect(created.id).toBeTruthy();
      });
    },
    20000,
  );
});
