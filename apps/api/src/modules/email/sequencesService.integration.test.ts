import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { addSequenceStep, createSequence, enrollRecord, processAllDueEmailSequences, setSequenceActive } from "./sequencesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("email sequence retry/backoff", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("retries a failing step with exponential backoff, then gives up and completes", async () => {
    tenantId = await createTestTenant();

    const { recordId, sequenceId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      // Deliberately no "email" property - every send attempt fails the
      // same way sendEmail-unreachable-SMTP would, without needing SMTP.
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "No Email" },
        actorType: "USER",
        actorId: "test",
      });

      const sequence = await createSequence(db, { tenantId, name: "Retry test", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Hi", body: "Hello", delayHours: 0 });
      await setSequenceActive(db, { tenantId, sequenceId: sequence.id, isActive: true, actorType: "USER", actorId: "test" });
      await enrollRecord(db, { tenantId, sequenceId: sequence.id, recordId: record.id, actorType: "USER", actorId: "test" });

      return { recordId: record.id, sequenceId: sequence.id };
    });

    let now = new Date();

    // Attempts 1-3 should retry (retryCount 0->1->2->3), each pushing
    // nextSendAt further into the future rather than advancing the step.
    for (let attempt = 1; attempt <= 3; attempt++) {
      await processAllDueEmailSequences(now);
      await withTenant(tenantId, async (db) => {
        const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({
          where: { sequenceId_recordId: { sequenceId, recordId } },
        });
        expect(enrollment.status).toBe("ACTIVE");
        expect(enrollment.currentStepIndex).toBe(0);
        expect(enrollment.retryCount).toBe(attempt);
        expect(enrollment.nextSendAt.getTime()).toBeGreaterThan(now.getTime());
        now = new Date(enrollment.nextSendAt.getTime() + 1000);
      });
    }

    // 4th attempt exceeds MAX_RETRIES (3) - gives up and completes (only one
    // step in this sequence), resetting retryCount.
    await processAllDueEmailSequences(now);
    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({
        where: { sequenceId_recordId: { sequenceId, recordId } },
      });
      expect(enrollment.status).toBe("COMPLETED");
      expect(enrollment.retryCount).toBe(0);

      const failedAudit = await db.auditLog.findFirst({
        where: { tenantId, action: "sequence.step.permanently_failed", recordId },
      });
      expect(failedAudit).not.toBeNull();

      const retryAudits = await db.auditLog.findMany({
        where: { tenantId, action: "sequence.step.retry_scheduled", recordId },
      });
      expect(retryAudits.length).toBe(3);
    });
  });
});
