import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { addSequenceStep, createSequence, enrollRecord, processAllDueEmailSequences, setSequenceActive } from "./sequencesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("email sequences: TASK steps", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("creates a real task record, associated back to the enrolled record, and advances immediately when pauseUntilDone is false", async () => {
    tenantId = await createTestTenant();

    const { recordId, sequenceId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "test",
      });
      const sequence = await createSequence(db, { tenantId, name: "Task test", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "TASK", taskType: "call", taskSubject: "Call {{first_name}}" });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Hi", body: "Hello" });
      await setSequenceActive(db, { tenantId, sequenceId: sequence.id, isActive: true, actorType: "USER", actorId: "test" });
      await enrollRecord(db, { tenantId, sequenceId: sequence.id, recordId: record.id, actorType: "USER", actorId: "test" });
      return { recordId: record.id, sequenceId: sequence.id };
    });

    await processAllDueEmailSequences(new Date());

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { sequenceId_recordId: { sequenceId, recordId } } });
      // Advanced straight past the TASK step to the EMAIL step - no pause requested.
      expect(enrollment.status).toBe("ACTIVE");
      expect(enrollment.currentStepIndex).toBe(1);
      expect(enrollment.pendingTaskRecordId).toBeNull();

      const taskType = await getObjectTypeByName(db, tenantId, "task");
      const tasks = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: taskType.id } });
      expect(tasks).toHaveLength(1);
      expect((tasks[0].properties as Record<string, unknown>).subject).toBe("Call Jane");
      expect((tasks[0].properties as Record<string, unknown>).task_type).toBe("call");
      expect((tasks[0].properties as Record<string, unknown>).status).toBe("not_started");

      const association = await db.association.findFirst({ where: { tenantId, fromRecordId: recordId, toRecordId: tasks[0].id, label: "Task" } });
      expect(association).not.toBeNull();
    });
  });

  it("pauses the enrollment on a pauseUntilDone TASK step, and resumes only once the task is marked completed", async () => {
    tenantId = await createTestTenant();

    const { recordId, sequenceId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "test",
      });
      const sequence = await createSequence(db, { tenantId, name: "Pause test", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, {
        tenantId,
        sequenceId: sequence.id,
        stepType: "TASK",
        taskType: "todo",
        taskSubject: "Review {{first_name}}'s account",
        pauseUntilDone: true,
      });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Hi", body: "Hello" });
      await setSequenceActive(db, { tenantId, sequenceId: sequence.id, isActive: true, actorType: "USER", actorId: "test" });
      await enrollRecord(db, { tenantId, sequenceId: sequence.id, recordId: record.id, actorType: "USER", actorId: "test" });
      return { recordId: record.id, sequenceId: sequence.id };
    });

    await processAllDueEmailSequences(new Date());

    const taskId = await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { sequenceId_recordId: { sequenceId, recordId } } });
      expect(enrollment.status).toBe("PAUSED");
      expect(enrollment.currentStepIndex).toBe(0); // never advanced past the TASK step
      expect(enrollment.pendingTaskRecordId).not.toBeNull();
      return enrollment.pendingTaskRecordId as string;
    });

    // A second processor tick while the task is still open must NOT resume it.
    await processAllDueEmailSequences(new Date());
    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { sequenceId_recordId: { sequenceId, recordId } } });
      expect(enrollment.status).toBe("PAUSED");
    });

    // Mark the task completed (as if a rep did it from the UI), then the next tick resumes.
    await withTenant(tenantId, (db) =>
      db.crmRecord.update({ where: { id: taskId }, data: { properties: { subject: "x", status: "completed" } } }),
    );
    await processAllDueEmailSequences(new Date());

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { sequenceId_recordId: { sequenceId, recordId } } });
      expect(enrollment.status).toBe("ACTIVE");
      expect(enrollment.currentStepIndex).toBe(1);
      expect(enrollment.pendingTaskRecordId).toBeNull();
    });
  }, 15000);
});
