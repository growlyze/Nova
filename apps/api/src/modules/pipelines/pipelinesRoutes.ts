import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  addStage,
  createPipeline,
  getForecastByCategoryReport,
  getForecastByOwnerReport,
  getForecastReconciliationReport,
  getForecastReport,
  getMrrByMonthReport,
  getPipelineReport,
  listPipelines,
  moveRecordToStage,
  updateStageIsCreateStage,
  updateStageRequiredProperties,
} from "./pipelinesService.js";

const CreatePipelineBody = z.object({
  objectTypeName: z.string().min(1),
  name: z.string().min(1),
  isDefault: z.boolean().optional(),
});

const AddStageBody = z.object({
  name: z.string().min(1),
  order: z.number().int().min(0),
  probability: z.number().min(0).max(1).optional(),
  isClosedWon: z.boolean().optional(),
  isClosedLost: z.boolean().optional(),
  requiredProperties: z.array(z.string().min(1)).optional(),
  isCreateStage: z.boolean().optional(),
});

const MoveToStageBody = z.object({
  stageId: z.string().uuid(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export async function pipelinesRoutes(app: FastifyInstance) {
  app.get("/pipelines", async (req) => {
    const session = requireSession(req);
    const { objectType } = req.query as { objectType?: string };
    return withTenant(session.tenantId, (db) => listPipelines(db, session.tenantId, objectType));
  });

  app.post("/pipelines", async (req, reply) => {
    const session = requireSession(req);
    const body = CreatePipelineBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createPipeline(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.post("/pipelines/:pipelineId/stages", async (req, reply) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const body = AddStageBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addStage(db, { tenantId: session.tenantId, pipelineId, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.get("/pipelines/:pipelineId/report", async (req) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const { valueProperty } = req.query as { valueProperty?: string };
    return withTenant(session.tenantId, (db) =>
      getPipelineReport(db, { tenantId: session.tenantId, pipelineId, valueProperty }),
    );
  });

  app.get("/pipelines/:pipelineId/forecast", async (req) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const { valueProperty, dateProperty } = req.query as { valueProperty?: string; dateProperty?: string };
    return withTenant(session.tenantId, (db) =>
      getForecastReport(db, { tenantId: session.tenantId, pipelineId, valueProperty, dateProperty }),
    );
  });

  app.get("/pipelines/:pipelineId/forecast-by-category", async (req) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const { valueProperty } = req.query as { valueProperty?: string };
    return withTenant(session.tenantId, (db) =>
      getForecastByCategoryReport(db, { tenantId: session.tenantId, pipelineId, valueProperty }),
    );
  });

  app.get("/pipelines/:pipelineId/forecast-reconciliation", async (req) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const { valueProperty } = req.query as { valueProperty?: string };
    return withTenant(session.tenantId, (db) =>
      getForecastReconciliationReport(db, { tenantId: session.tenantId, pipelineId, valueProperty }),
    );
  });

  app.get("/pipelines/:pipelineId/forecast-by-owner", async (req, reply) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    const { teamId, valueProperty } = req.query as { teamId?: string; valueProperty?: string };
    if (!teamId) return reply.code(400).send({ error: "teamId query parameter is required" });
    return withTenant(session.tenantId, (db) =>
      getForecastByOwnerReport(db, { tenantId: session.tenantId, pipelineId, teamId, valueProperty }),
    );
  });

  app.get("/pipelines/:pipelineId/mrr-by-month", async (req) => {
    const session = requireSession(req);
    const { pipelineId } = req.params as { pipelineId: string };
    return withTenant(session.tenantId, (db) => getMrrByMonthReport(db, { tenantId: session.tenantId, pipelineId }));
  });

  app.patch("/records/:objectTypeName/:id/stage", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const { stageId, properties } = MoveToStageBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      moveRecordToStage(db, {
        tenantId: session.tenantId,
        objectTypeName,
        recordId: id,
        stageId,
        properties,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });

  // Required properties / stage-gating (added 2026-12-14) - the only
  // mutable field on a stage today, same scope reasoning as
  // updateStageRequiredProperties's own doc comment.
  app.patch("/pipeline-stages/:stageId/required-properties", async (req) => {
    const session = requireSession(req);
    const { stageId } = req.params as { stageId: string };
    const { requiredProperties } = z.object({ requiredProperties: z.array(z.string().min(1)).nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) => updateStageRequiredProperties(db, { tenantId: session.tenantId, stageId, requiredProperties }));
  });

  // Stage-entry restriction (added 2026-12-15) - see
  // pipelinesService.ts's assertStageAllowsCreate doc comment.
  app.patch("/pipeline-stages/:stageId/is-create-stage", async (req) => {
    const session = requireSession(req);
    const { stageId } = req.params as { stageId: string };
    const { isCreateStage } = z.object({ isCreateStage: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) => updateStageIsCreateStage(db, { tenantId: session.tenantId, stageId, isCreateStage }));
  });
}
