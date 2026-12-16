import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { addSequenceStep, createSequence, enrollRecord, getSequenceAnalytics, setSequenceActive } from "./sequencesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("sequence performance dashboard (getSequenceAnalytics)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("rolls up enrollment counts by status and open/click rates per EMAIL step, excluding TASK steps", async () => {
    tenantId = await createTestTenant();

    const { sequenceId, step1Id, step2Id } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const sequence = await createSequence(db, { tenantId, name: "Perf test", objectType: "contact", actorType: "USER", actorId: "test" });
      const step1 = await addSequenceStep(db, {
        tenantId,
        sequenceId: sequence.id,
        stepType: "EMAIL",
        subject: "Step 1",
        body: "Hi",
        delayHours: 0,
      });
      const step2 = await addSequenceStep(db, {
        tenantId,
        sequenceId: sequence.id,
        stepType: "EMAIL",
        subject: "Step 2",
        body: "Follow up",
        delayHours: 24,
      });
      // A TASK step never calls sendEmail, so it should be excluded from
      // `steps` outright (not just show up with zero rows like step1/step2
      // would before any EmailSendLog existed).
      await addSequenceStep(db, {
        tenantId,
        sequenceId: sequence.id,
        stepType: "TASK",
        taskType: "call",
        taskSubject: "Call them",
        delayHours: 0,
      });

      await setSequenceActive(db, { tenantId, sequenceId: sequence.id, isActive: true, actorType: "USER", actorId: "test" });

      // Three enrollments, deliberately left in three different statuses.
      const recordIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { email: `contact${i}@test.com` },
          actorType: "USER",
          actorId: "test",
        });
        recordIds.push(record.id);
        await enrollRecord(db, { tenantId, sequenceId: sequence.id, recordId: record.id, actorType: "USER", actorId: "test" });
      }
      await db.emailSequenceEnrollment.update({
        where: { sequenceId_recordId: { sequenceId: sequence.id, recordId: recordIds[1] } },
        data: { status: "PAUSED" },
      });
      await db.emailSequenceEnrollment.update({
        where: { sequenceId_recordId: { sequenceId: sequence.id, recordId: recordIds[2] } },
        data: { status: "COMPLETED" },
      });

      // Step 1: 4 "sent" (2 opened, 1 of those also clicked) + 1 "failed"
      // (failed sends are never counted in rate denominators).
      await db.emailSendLog.create({
        data: {
          tenantId,
          toAddress: "a@test.com",
          subject: "Step 1",
          status: "sent",
          sequenceId: sequence.id,
          sequenceStepId: step1.id,
          openedAt: new Date(),
          clickCount: 1,
        },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "b@test.com", subject: "Step 1", status: "sent", sequenceId: sequence.id, sequenceStepId: step1.id, openedAt: new Date() },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "c@test.com", subject: "Step 1", status: "sent", sequenceId: sequence.id, sequenceStepId: step1.id },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "d@test.com", subject: "Step 1", status: "sent", sequenceId: sequence.id, sequenceStepId: step1.id },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "e@test.com", subject: "Step 1", status: "failed", sequenceId: sequence.id, sequenceStepId: step1.id },
      });

      // Step 2: 2 "sent" (1 opened and clicked twice).
      await db.emailSendLog.create({
        data: {
          tenantId,
          toAddress: "a@test.com",
          subject: "Step 2",
          status: "sent",
          sequenceId: sequence.id,
          sequenceStepId: step2.id,
          openedAt: new Date(),
          clickCount: 2,
        },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "b@test.com", subject: "Step 2", status: "sent", sequenceId: sequence.id, sequenceStepId: step2.id },
      });

      return { sequenceId: sequence.id, step1Id: step1.id, step2Id: step2.id };
    });

    const analytics = await withTenant(tenantId, (db) => getSequenceAnalytics(db, { tenantId, sequenceId }));

    expect(analytics.enrollments).toEqual({ active: 1, paused: 1, completed: 1, replied: 0, total: 3 });
    expect(analytics.steps).toHaveLength(2); // the TASK step is excluded

    const step1Stats = analytics.steps.find((s) => s.stepId === step1Id);
    expect(step1Stats).toMatchObject({ sent: 4, opened: 2, openRatePct: 50, clicked: 1, clickRatePct: 25 });

    const step2Stats = analytics.steps.find((s) => s.stepId === step2Id);
    expect(step2Stats).toMatchObject({ sent: 2, opened: 1, openRatePct: 50, clicked: 1, clickRatePct: 50 });

    // Overall = both EMAIL steps combined: 6 sent, 3 opened, 2 clicked.
    expect(analytics.overall).toEqual({ sent: 6, opened: 3, openRatePct: 50, clicked: 2, clickRatePct: 33.3 });
  });

  it("returns zeroed-out stats for a brand-new sequence with no enrollments or sends", async () => {
    tenantId = await createTestTenant();

    const sequenceId = await withTenant(tenantId, async (db) => {
      const sequence = await createSequence(db, { tenantId, name: "Empty", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Hi", body: "Hi", delayHours: 0 });
      return sequence.id;
    });

    const analytics = await withTenant(tenantId, (db) => getSequenceAnalytics(db, { tenantId, sequenceId }));

    expect(analytics.enrollments).toEqual({ active: 0, paused: 0, completed: 0, replied: 0, total: 0 });
    expect(analytics.steps).toHaveLength(1);
    expect(analytics.steps[0]).toMatchObject({ sent: 0, opened: 0, openRatePct: 0, clicked: 0, clickRatePct: 0 });
    expect(analytics.overall).toEqual({ sent: 0, opened: 0, openRatePct: 0, clicked: 0, clickRatePct: 0 });
  });
});
