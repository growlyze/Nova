import type { FastifyInstance } from "fastify";
import { getPublicSurvey, submitSurveyResponse, type SurveyQuestion } from "./surveysService.js";
import { renderSurveyFormHtml, renderSurveyResultHtml } from "./surveyRenderer.js";

/**
 * Public, unauthenticated survey - same /public/ prefix and no-JS plain
 * <form> pattern as lead forms/booking pages/quotes.
 */
export async function publicSurveyRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/surveys/:tenantSlug/:surveyId", async (req, reply) => {
    const { tenantSlug, surveyId } = req.params as { tenantSlug: string; surveyId: string };
    const result = await getPublicSurvey(tenantSlug, surveyId);
    if (!result) return reply.code(404).send("Not found");

    reply.type("text/html");
    return renderSurveyFormHtml({
      surveyName: result.survey.name,
      actionUrl: `/public/surveys/${tenantSlug}/${surveyId}/submit`,
      questions: (result.survey.questions as unknown as SurveyQuestion[]) ?? [],
    });
  });

  app.post(
    "/public/surveys/:tenantSlug/:surveyId/submit",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, surveyId } = req.params as { tenantSlug: string; surveyId: string };
      const result = await getPublicSurvey(tenantSlug, surveyId);
      if (!result) return reply.code(404).send("Not found");

      const body = (req.body ?? {}) as Record<string, string>;
      const questions = (result.survey.questions as unknown as SurveyQuestion[]) ?? [];
      const answers: Record<string, string> = {};
      for (const q of questions) {
        const raw = body[`q_${q.id}`];
        if (raw !== undefined && raw !== "") answers[q.id] = raw;
      }

      await submitSurveyResponse({ tenantId: result.tenantId, surveyId, answers });
      reply.type("text/html");
      return renderSurveyResultHtml({ surveyName: result.survey.name, message: "Thanks for your feedback!" });
    },
  );
}
