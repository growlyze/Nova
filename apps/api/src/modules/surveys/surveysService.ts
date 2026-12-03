import { prisma, withTenant, type TenantDb } from "@nova/db";
import { brand } from "@nova/config";
import { ValidationError } from "../records/recordsService.js";

/** Same convention as pagesService.ts's withPublicUrl - attaches the full
 * public URL so callers never have to reconstruct it themselves. */
async function withPublicUrl<T extends { id: string }>(db: TenantDb, tenantId: string, survey: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...survey, publicUrl: `${brand.url}/public/surveys/${tenant.slug}/${survey.id}` };
}

export type QuestionType = "text" | "rating" | "choice" | "nps";

export interface SurveyQuestion {
  id: string;
  text: string;
  type: QuestionType;
  choices?: string[];
}

function validateQuestions(questions: unknown): SurveyQuestion[] {
  if (!Array.isArray(questions)) throw new ValidationError("questions must be an array");
  for (const q of questions) {
    if (typeof q !== "object" || q === null || !("id" in q) || !("text" in q) || !("type" in q)) {
      throw new ValidationError("each question needs an id, text, and type");
    }
    const type = (q as { type: unknown }).type;
    if (type !== "text" && type !== "rating" && type !== "choice" && type !== "nps") {
      throw new ValidationError(`unknown question type "${String(type)}" - valid types: text, rating, choice, nps`);
    }
  }
  return questions as SurveyQuestion[];
}

export async function createSurvey(db: TenantDb, params: { tenantId: string; name: string }) {
  const survey = await db.survey.create({ data: { tenantId: params.tenantId, name: params.name, questions: [] } });
  return withPublicUrl(db, params.tenantId, survey);
}

export async function updateSurveyQuestions(db: TenantDb, params: { tenantId: string; surveyId: string; questions: unknown }) {
  const questions = validateQuestions(params.questions);
  await db.survey.findFirstOrThrow({ where: { id: params.surveyId, tenantId: params.tenantId } });
  const survey = await db.survey.update({ where: { id: params.surveyId }, data: { questions: questions as object } });
  return withPublicUrl(db, params.tenantId, survey);
}

export async function listSurveys(db: TenantDb, tenantId: string) {
  const surveys = await db.survey.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(surveys.map((s) => withPublicUrl(db, tenantId, s)));
}

export async function getSurvey(db: TenantDb, tenantId: string, surveyId: string) {
  const survey = await db.survey.findFirstOrThrow({ where: { id: surveyId, tenantId } });
  return withPublicUrl(db, tenantId, survey);
}

export async function deleteSurvey(db: TenantDb, tenantId: string, surveyId: string) {
  await db.survey.deleteMany({ where: { id: surveyId, tenantId } });
}

/** Same tenant-by-slug pattern as every other /public/ route - no session,
 * so a draft concept doesn't exist here the way it does for pages/KB
 * articles: a survey is shareable the moment it's created, since there's
 * no "unfinished state" to hide (empty questions just means nothing to
 * answer yet). */
export async function getPublicSurvey(tenantSlug: string, surveyId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;
  return withTenant(tenant.id, async (db) => {
    const survey = await db.survey.findFirst({ where: { id: surveyId, tenantId: tenant.id } });
    if (!survey) return null;
    return { survey, tenantId: tenant.id };
  });
}

export async function submitSurveyResponse(params: { tenantId: string; surveyId: string; answers: Record<string, string> }) {
  return withTenant(params.tenantId, (db) =>
    db.surveyResponse.create({
      data: { tenantId: params.tenantId, surveyId: params.surveyId, answers: params.answers },
    }),
  );
}

/**
 * Live-computed aggregation, same "never cached" philosophy as rollups/
 * reports elsewhere in this app - ratings averaged, choices counted per
 * option, text answers listed as-is (nothing to aggregate about free text).
 */
export async function getSurveyResults(db: TenantDb, tenantId: string, surveyId: string) {
  const survey = await db.survey.findFirstOrThrow({ where: { id: surveyId, tenantId } });
  const responses = await db.surveyResponse.findMany({ where: { tenantId, surveyId } });
  const questions = (survey.questions as unknown as SurveyQuestion[]) ?? [];

  const results = questions.map((q) => {
    const answers = responses.map((r) => (r.answers as Record<string, unknown>)[q.id]).filter((a) => a !== undefined && a !== "");

    if (q.type === "rating") {
      const numbers = answers.map(Number).filter((n) => Number.isFinite(n));
      const average = numbers.length > 0 ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null;
      // CSAT (added 2026-12-03, for the NPS/CSAT preset) - the standard
      // "percent satisfied" formula for a 1-5 satisfaction scale: answers
      // of 4 or 5 count as satisfied. This is plain arithmetic on top of
      // the SAME rating answers `average` already uses, not a separate
      // question type - any rating question can be read as a CSAT score,
      // not just ones created via the "New CSAT survey" quick-start.
      const csatScore =
        numbers.length > 0 ? Math.round((numbers.filter((n) => n >= 4).length / numbers.length) * 1000) / 10 : null;
      return { questionId: q.id, text: q.text, type: q.type, responseCount: answers.length, average, csatScore };
    }
    if (q.type === "nps") {
      // Standard NPS bucketing on a 0-10 scale: detractors 0-6, passives
      // 7-8, promoters 9-10. Score = (%promoters - %detractors), an
      // integer from -100 to 100 - deliberately NOT the same math as
      // `rating`'s plain average, which is why this is its own question
      // type rather than a relabeled 1-5 rating.
      const numbers = answers.map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 10);
      const promoters = numbers.filter((n) => n >= 9).length;
      const passives = numbers.filter((n) => n >= 7 && n <= 8).length;
      const detractors = numbers.filter((n) => n <= 6).length;
      const npsScore = numbers.length > 0 ? Math.round(((promoters - detractors) / numbers.length) * 100) : null;
      return { questionId: q.id, text: q.text, type: q.type, responseCount: answers.length, npsScore, promoters, passives, detractors };
    }
    if (q.type === "choice") {
      const counts = new Map<string, number>();
      for (const a of answers) counts.set(String(a), (counts.get(String(a)) ?? 0) + 1);
      return {
        questionId: q.id,
        text: q.text,
        type: q.type,
        responseCount: answers.length,
        breakdown: Array.from(counts.entries()).map(([value, count]) => ({ value, count })),
      };
    }
    return { questionId: q.id, text: q.text, type: q.type, responseCount: answers.length, textAnswers: answers.map(String) };
  });

  return { surveyId, totalResponses: responses.length, questions: results };
}
