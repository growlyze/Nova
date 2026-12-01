import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../test/testTenant.js";
import { appendMessage, clearHistory, loadRecentMessages } from "./conversationService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("assistant conversation memory", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("stores messages in order and replays them oldest-first", async () => {
    tenantId = await createTestTenant();
    const userId = "user-1";

    await withTenant(tenantId, async (db) => {
      await appendMessage(db, { tenantId, userId, role: "user", content: "create a contact" });
      await appendMessage(db, { tenantId, userId, role: "assistant", content: "done, created Jane Doe" });
      await appendMessage(db, { tenantId, userId, role: "user", content: "now email her" });

      const history = await loadRecentMessages(db, tenantId, userId);
      expect(history.map((m) => m.content)).toEqual([
        "create a contact",
        "done, created Jane Doe",
        "now email her",
      ]);
      expect(history[0].role).toBe("user");
      expect(history[1].role).toBe("assistant");
    });
  });

  it("keeps each user's history separate", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await appendMessage(db, { tenantId, userId: "user-a", role: "user", content: "from A" });
      await appendMessage(db, { tenantId, userId: "user-b", role: "user", content: "from B" });

      const historyA = await loadRecentMessages(db, tenantId, "user-a");
      expect(historyA.map((m) => m.content)).toEqual(["from A"]);
    });
  });

  it("clearHistory removes only that user's messages", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await appendMessage(db, { tenantId, userId: "user-a", role: "user", content: "from A" });
      await appendMessage(db, { tenantId, userId: "user-b", role: "user", content: "from B" });

      await clearHistory(db, tenantId, "user-a");

      expect(await loadRecentMessages(db, tenantId, "user-a")).toEqual([]);
      expect((await loadRecentMessages(db, tenantId, "user-b")).map((m) => m.content)).toEqual(["from B"]);
    });
  });
});
