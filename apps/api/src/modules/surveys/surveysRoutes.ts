import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createSurvey, deleteSurvey, getSurvey, getSurveyResults, listSurveys, updateSurveyQuestions } from "./surveysService.js";

const QuestionSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  type: z.enum(["text", "rating", "choice"]),
  choices: z.array(z.string()).optional(),
});

export async function surveysRoutes(app: FastifyInstance) {
  app.get("/surveys", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSurveys(db, session.tenantId));
  });

  app.post("/surveys", async (req, reply) => {
    const session = requireSession(req);
    const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createSurvey(db, { tenantId: session.tenantId, name }));
    return reply.code(201).send(created);
  });

  app.patch("/surveys/:surveyId/questions", async (req) => {
    const session = requireSession(req);
    const { surveyId } = req.params as { surveyId: string };
    const { questions } = z.object({ questions: z.array(QuestionSchema) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateSurveyQuestions(db, { tenantId: session.tenantId, surveyId, questions }),
    );
  });

  app.get("/surveys/:surveyId", async (req) => {
    const session = requireSession(req);
    const { surveyId } = req.params as { surveyId: string };
    return withTenant(session.tenantId, (db) => getSurvey(db, session.tenantId, surveyId));
  });

  app.delete("/surveys/:surveyId", async (req, reply) => {
    const session = requireSession(req);
    const { surveyId } = req.params as { surveyId: string };
    await withTenant(session.tenantId, (db) => deleteSurvey(db, session.tenantId, surveyId));
    return reply.code(204).send();
  });

  app.get("/surveys/:surveyId/results", async (req) => {
    const session = requireSession(req);
    const { surveyId } = req.params as { surveyId: string };
    return withTenant(session.tenantId, (db) => getSurveyResults(db, session.tenantId, surveyId));
  });
}
