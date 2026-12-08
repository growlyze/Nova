import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createList } from "../lists/listsService.js";
import { createEmailBlast, sendEmailBlast } from "./emailBlastsService.js";
import { processAllDueEmailBlastTests } from "./emailBlastTestProcessor.js";

const dbAvailable = await isDbAvailable();

async function createListOfContacts(db: TenantDb, tenantId: string, count: number) {
  const contactType = await getObjectTypeByName(db, tenantId, "contact");
  for (let i = 1; i <= count; i++) {
    await createRecord(db, {
      tenantId,
      objectTypeId: contactType.id,
      properties: { email: `contact${i}@test.com`, first_name: `Contact ${i}` },
      actorType: "USER",
      actorId: "test",
    });
  }
  const list = await createList(db, {
    tenantId,
    objectTypeName: "contact",
    name: "All contacts",
    type: "DYNAMIC",
    filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
    actorId: "test",
  });
  return list.id;
}

async function createTestingBlast(db: TenantDb, tenantId: string) {
  const listId = await createListOfContacts(db, tenantId, 10);
  const blast = await createEmailBlast(db, {
    tenantId,
    listId,
    name: "A/B test",
    subject: "Subject A",
    body: "Body",
    subjectB: "Subject B",
    testPercent: 50,
    winnerMetric: "open_rate",
    testDurationHours: 4,
  });
  await sendEmailBlast(db, { tenantId, blastId: blast.id });
  return blast.id;
}

describe.skipIf(!dbAvailable)("email blast A/B test finalization poller", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("does not finalize a test blast before its finalizeAt has passed", async () => {
    tenantId = await createTestTenant();
    const blastId = await withTenant(tenantId, (db) => createTestingBlast(db, tenantId));

    // finalizeAt was just set ~4 hours in the future by sendEmailBlast -
    // the poller's due-check must be a no-op.
    await processAllDueEmailBlastTests();

    const blast = await withTenant(tenantId, (db) => db.emailBlast.findUniqueOrThrow({ where: { id: blastId } }));
    expect(blast.status).toBe("testing");
    expect(blast.winningVariant).toBeNull();
  }, 20000);

  it("finalizes a test blast once finalizeAt has passed, picking the winner and sending the remainder", async () => {
    tenantId = await createTestTenant();
    const blastId = await withTenant(tenantId, (db) => createTestingBlast(db, tenantId));

    // Backdate finalizeAt into the past, as if the test duration had
    // already elapsed, then run the poller exactly as
    // apps/api/src/index.ts's interval does - same backdating pattern as
    // workflowDelayProcessor.integration.test.ts's resumeAt test.
    await withTenant(tenantId, (db) =>
      db.emailBlast.update({ where: { id: blastId }, data: { finalizeAt: new Date(Date.now() - 1000) } }),
    );
    await processAllDueEmailBlastTests();

    const blast = await withTenant(tenantId, (db) => db.emailBlast.findUniqueOrThrow({ where: { id: blastId } }));
    expect(blast.status).toBe("sent");
    expect(["A", "B"]).toContain(blast.winningVariant);
    // recipientCount counts only successful sends - SMTP isn't configured
    // in this test environment, so every attempt fails and this is
    // legitimately 0 here (see emailBlastsService.integration.test.ts's
    // matching comment). The EmailSendLog row count below (5 sample + 5
    // remainder, attempted regardless of success) is what verifies
    // finalization actually reached everyone.
    expect(blast.recipientCount).toBe(0);

    await withTenant(tenantId, async (db) => {
      const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
      expect(logs.length).toBe(10);
    });
  }, 20000);
});
