import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createSurvey, getSurveyResults, submitSurveyResponse, updateSurveyQuestions } from "./surveysService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("surveys - NPS/CSAT preset", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("computes the NPS score from a known mix of promoters/passives/detractors", async () => {
    tenantId = await createTestTenant();

    const survey = await withTenant(tenantId, (db) =>
      createSurvey(db, { tenantId, name: "NPS test" }),
    );
    const questionId = "q1";
    await withTenant(tenantId, (db) =>
      updateSurveyQuestions(db, {
        tenantId,
        surveyId: survey.id,
        questions: [{ id: questionId, text: "How likely are you to recommend us?", type: "nps" }],
      }),
    );

    // 2 promoters (9,10), 1 passive (7), 1 detractor (3) -> score =
    // ((2 - 1) / 4) * 100 = 25
    for (const value of [9, 10, 7, 3]) {
      await submitSurveyResponse({ tenantId, surveyId: survey.id, answers: { [questionId]: String(value) } });
    }

    const results = await withTenant(tenantId, (db) => getSurveyResults(db, tenantId, survey.id));
    const q = results.questions[0];
    expect(q.type).toBe("nps");
    expect(q.promoters).toBe(2);
    expect(q.passives).toBe(1);
    expect(q.detractors).toBe(1);
    expect(q.npsScore).toBe(25);
  });

  it("returns a null NPS score with zero responses, not a crash", async () => {
    tenantId = await createTestTenant();

    const survey = await withTenant(tenantId, (db) => createSurvey(db, { tenantId, name: "Empty NPS" }));
    await withTenant(tenantId, (db) =>
      updateSurveyQuestions(db, {
        tenantId,
        surveyId: survey.id,
        questions: [{ id: "q1", text: "Recommend us?", type: "nps" }],
      }),
    );

    const results = await withTenant(tenantId, (db) => getSurveyResults(db, tenantId, survey.id));
    expect(results.questions[0].npsScore).toBeNull();
  });

  it("computes the CSAT score from a known mix of 1-5 ratings", async () => {
    tenantId = await createTestTenant();

    const survey = await withTenant(tenantId, (db) => createSurvey(db, { tenantId, name: "CSAT test" }));
    const questionId = "q1";
    await withTenant(tenantId, (db) =>
      updateSurveyQuestions(db, {
        tenantId,
        surveyId: survey.id,
        questions: [{ id: questionId, text: "How satisfied are you?", type: "rating" }],
      }),
    );

    // 3 satisfied (4,4,5), 2 not (2,3) -> csatScore = 3/5 * 100 = 60
    for (const value of [4, 4, 5, 2, 3]) {
      await submitSurveyResponse({ tenantId, surveyId: survey.id, answers: { [questionId]: String(value) } });
    }

    const results = await withTenant(tenantId, (db) => getSurveyResults(db, tenantId, survey.id));
    const q = results.questions[0];
    expect(q.type).toBe("rating");
    expect(q.csatScore).toBe(60);
    expect(q.average).toBeCloseTo(3.6, 5);
  });
});
