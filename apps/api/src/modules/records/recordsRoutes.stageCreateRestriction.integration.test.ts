import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { hashPassword, signSession } from "../../lib/auth.js";
import { addStage, createPipeline } from "../pipelines/pipelinesService.js";
import { buildServer } from "../../server.js";

const dbAvailable = await isDbAvailable();

/** Same "sign a session directly, skip the HTTP login round-trip" shortcut
 * as recordsBulkAction.integration.test.ts. */
async function signOwnerToken(tenantId: string) {
  const passwordHash = await hashPassword("irrelevant-for-this-test");
  const user = await withTenant(tenantId, (db) =>
    db.user.create({ data: { tenantId, email: `owner-${Date.now()}@example.com`, name: "Owner", role: "owner", passwordHash } }),
  );
  return signSession({ userId: user.id, tenantId, role: "owner" });
}

describe.skipIf(!dbAvailable)("POST /records/:objectTypeName stage-entry restriction (added 2026-12-15)", () => {
  let tenantId: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function setup() {
    tenantId = await createTestTenant();
    const token = await signOwnerToken(tenantId);
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const openStage = await withTenant(tenantId, (db) => addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.2 }));
    const closedWonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed Won", order: 1, probability: 1, isClosedWon: true, isCreateStage: false }),
    );
    return { token, openStage, closedWonStage };
  }

  // Bumped timeout, same precedent as other DB-heavy integration tests
  // (e.g. recordsService.integration.test.ts) - this local dev DB has a
  // known pile of orphaned test tenants from earlier flaky-Docker retries
  // in this session that occasionally slow down createTestTenant/queries;
  // CI's fresh Postgres isn't affected.
  it("rejects creating a deal directly into a create-restricted stage", async () => {
    const { token, closedWonStage } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/records/deal",
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { name: "Sneaky deal", stage_id: closedWonStage.id } },
    });
    expect(res.statusCode).toBe(400);
  }, 20000);

  it("allows creating a deal directly into an unrestricted stage", async () => {
    const { token, openStage } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/records/deal",
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { name: "Normal deal", stage_id: openStage.id } },
    });
    expect(res.statusCode).toBe(201);
  });

  it("allows creating a deal with no stage_id at all (most creates don't set one)", async () => {
    const { token } = await setup();
    const res = await app.inject({
      method: "POST",
      url: "/records/deal",
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { name: "Unstaged deal" } },
    });
    expect(res.statusCode).toBe(201);
  });
});
