import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  InvalidSequenceStepError,
  addSequenceStep,
  createSequence,
  enrollRecord,
  processAllDueEmailSequences,
  removeSequenceStep,
  setSequenceActive,
  setSequenceStepBranch,
} from "./sequencesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("conditional open-based branching", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function setUpSequence() {
    tenantId = await createTestTenant();
    return withTenant(tenantId, async (db) => {
      const sequence = await createSequence(db, { tenantId, name: "Branch test", objectType: "contact", actorType: "USER", actorId: "test" });
      const step0 = await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "First", body: "Hi", delayHours: 0 });
      const step1 = await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Follow-up A", body: "Still there?", delayHours: 0 });
      const step2 = await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Follow-up B", body: "Last try", delayHours: 0 });
      return { sequenceId: sequence.id, step0, step1, step2 };
    });
  }

  it("sets a branch config on an EMAIL step pointing to a later step", async () => {
    const { sequenceId, step0, step2 } = await setUpSequence();
    const updated = await withTenant(tenantId, (db) =>
      setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: { branchAfterHours: 24, branchIfNotOpenedStepId: step2.id } }),
    );
    expect(updated.branchAfterHours).toBe(24);
    expect(updated.branchIfNotOpenedStepId).toBe(step2.id);
  });

  it("clears a branch when passed null", async () => {
    const { sequenceId, step0, step2 } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: { branchAfterHours: 24, branchIfNotOpenedStepId: step2.id } }),
    );
    const cleared = await withTenant(tenantId, (db) => setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: null }));
    expect(cleared.branchAfterHours).toBeNull();
    expect(cleared.branchIfNotOpenedStepId).toBeNull();
  });

  it("rejects a branch target that is not a later step in the sequence", async () => {
    const { sequenceId, step0, step1 } = await setUpSequence();
    await expect(
      withTenant(tenantId, (db) =>
        setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step1.id, branch: { branchAfterHours: 24, branchIfNotOpenedStepId: step0.id } }),
      ),
    ).rejects.toThrow(InvalidSequenceStepError);
  });

  it("rejects branching on a TASK step", async () => {
    const { sequenceId, step2 } = await setUpSequence();
    const taskStep = await withTenant(tenantId, (db) =>
      addSequenceStep(db, { tenantId, sequenceId, stepType: "TASK", taskType: "call", taskSubject: "Call them", delayHours: 0 }),
    );
    await expect(
      withTenant(tenantId, (db) =>
        setSequenceStepBranch(db, { tenantId, sequenceId, stepId: taskStep.id, branch: { branchAfterHours: 24, branchIfNotOpenedStepId: step2.id } }),
      ),
    ).rejects.toThrow(InvalidSequenceStepError);
  });

  it("clears a dangling branch reference when its target step is removed", async () => {
    const { sequenceId, step0, step2 } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: { branchAfterHours: 24, branchIfNotOpenedStepId: step2.id } }),
    );
    await withTenant(tenantId, (db) => removeSequenceStep(db, { tenantId, sequenceId, stepId: step2.id, actorType: "USER", actorId: "test" }));

    const refreshed = await withTenant(tenantId, (db) => db.emailSequenceStep.findUniqueOrThrow({ where: { id: step0.id } }));
    expect(refreshed.branchAfterHours).toBeNull();
    expect(refreshed.branchIfNotOpenedStepId).toBeNull();
  });

  it("jumps straight to the branch target when the checked step wasn't opened in time", async () => {
    const { sequenceId, step0, step1, step2 } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: { branchAfterHours: 1, branchIfNotOpenedStepId: step2.id } }),
    );

    const { recordId, enrollmentId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "branch@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      await setSequenceActive(db, { tenantId, sequenceId, isActive: true, actorType: "USER", actorId: "test" });
      const enrollment = await enrollRecord(db, { tenantId, sequenceId, recordId: record.id, actorType: "USER", actorId: "test" });
      // Simulate "step0 was just sent and we're awaiting its branch check" -
      // sendEmail itself needs real SMTP, which this test environment
      // doesn't have, so the send-and-await-check transition is set up
      // directly instead of driving it through an actual send.
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "branch@example.com", subject: "First", status: "sent", sequenceId, sequenceStepId: step0.id, recordId: record.id, openedAt: null },
      });
      await db.emailSequenceEnrollment.update({
        where: { id: enrollment.id },
        data: { currentStepIndex: 0, pendingBranchCheckStepId: step0.id, nextSendAt: new Date(Date.now() - 1000) },
      });
      return { recordId: record.id, enrollmentId: enrollment.id };
    });

    await processAllDueEmailSequences(new Date());

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
      expect(enrollment.pendingBranchCheckStepId).toBeNull();
      expect(enrollment.currentStepIndex).toBe(2); // step2, not step1 - the branch target
      expect(enrollment.status).toBe("ACTIVE");

      const branchAudit = await db.auditLog.findFirst({ where: { tenantId, action: "sequence.step.branch_taken", recordId } });
      expect(branchAudit).not.toBeNull();
      expect((branchAudit?.after as Record<string, unknown>)?.toStepId).toBe(step2.id);
    });
  });

  it("continues to the normal next step when the checked step WAS opened in time", async () => {
    const { sequenceId, step0, step1, step2 } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepBranch(db, { tenantId, sequenceId, stepId: step0.id, branch: { branchAfterHours: 1, branchIfNotOpenedStepId: step2.id } }),
    );

    const enrollmentId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "opened@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      await setSequenceActive(db, { tenantId, sequenceId, isActive: true, actorType: "USER", actorId: "test" });
      const enrollment = await enrollRecord(db, { tenantId, sequenceId, recordId: record.id, actorType: "USER", actorId: "test" });
      await db.emailSendLog.create({
        data: {
          tenantId,
          toAddress: "opened@example.com",
          subject: "First",
          status: "sent",
          sequenceId,
          sequenceStepId: step0.id,
          recordId: record.id,
          openedAt: new Date(),
        },
      });
      await db.emailSequenceEnrollment.update({
        where: { id: enrollment.id },
        data: { currentStepIndex: 0, pendingBranchCheckStepId: step0.id, nextSendAt: new Date(Date.now() - 1000) },
      });
      return enrollment.id;
    });

    await processAllDueEmailSequences(new Date());

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
      expect(enrollment.pendingBranchCheckStepId).toBeNull();
      expect(enrollment.currentStepIndex).toBe(1); // step1 - the normal next step, not the branch target
    });
    void step1;
    void step2;
  });

  it("falls back to a graceful finish if the checked step itself no longer exists", async () => {
    const { sequenceId, step0 } = await setUpSequence();

    const enrollmentId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "stale@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      await setSequenceActive(db, { tenantId, sequenceId, isActive: true, actorType: "USER", actorId: "test" });
      const enrollment = await enrollRecord(db, { tenantId, sequenceId, recordId: record.id, actorType: "USER", actorId: "test" });
      await db.emailSequenceEnrollment.update({
        where: { id: enrollment.id },
        data: { currentStepIndex: 0, pendingBranchCheckStepId: step0.id, nextSendAt: new Date(Date.now() - 1000) },
      });
      // Bypass removeSequenceStep's own cleanup, to simulate a corrupted/
      // stale pendingBranchCheckStepId referencing a step that's just gone.
      await db.emailSequenceStep.delete({ where: { id: step0.id } });
      return enrollment.id;
    });

    await expect(processAllDueEmailSequences(new Date())).resolves.not.toThrow();

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
      expect(enrollment.pendingBranchCheckStepId).toBeNull();
      expect(enrollment.status).toBe("COMPLETED");
    });
  });
});
