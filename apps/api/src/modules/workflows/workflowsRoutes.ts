import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  addWorkflowAction,
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  listWorkflows,
  removeWorkflowAction,
  renameWorkflow,
  reorderWorkflowActions,
  setWorkflowActive,
  setWorkflowGoal,
  setWorkflowReenrollment,
  updateWorkflowAction,
} from "./workflowsService.js";
import { getWorkflowRun, getWorkflowRunStats, listWorkflowRuns } from "./workflowRunsService.js";
import { FilterConfigSchema } from "../../lib/conditionMatching.js";

const TriggerEventEnum = z.enum([
  "record_created",
  "property_changed",
  "association_created",
  "list_membership_changed",
  "email_opened",
  "email_clicked",
  "call_logged",
  "sms_received",
  "date_reached",
]);

const CreateWorkflowBody = z.object({
  name: z.string().min(1),
  triggerObjectType: z.string().min(1),
  triggerEvent: TriggerEventEnum,
  triggerConfig: z.unknown().optional(),
});

const ScopeConfig = z.object({
  target: z.enum(["self", "associated"]),
  label: z.string().optional(),
});

const ConditionOperatorEnum = z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"]);
const ConditionSchema = z.object({
  property: z.string().min(1),
  operator: ConditionOperatorEnum,
  value: z.unknown().optional(),
});

const AddActionBody = z.object({
  actionType: z.enum([
    "update_property",
    "create_record",
    "create_association",
    "send_email",
    "call_webhook",
    "run_code",
    "send_slack_message",
    "send_sms",
    "delay",
    "branch",
    "enroll_in_sequence",
    "rotate_owner",
    "register_for_marketing_event",
  ]),
  config: z.unknown(),
  scopeConfig: ScopeConfig,
  condition: ConditionSchema.optional(),
  /** Multi-path branching (added 2026-12-10, see docs/ARCHITECTURE.md ->
   * "Workflow branching") - set only on an action that lives inside one arm
   * of an earlier "branch" action in this same workflow. */
  branchArmId: z.string().optional(),
});

export async function workflowsRoutes(app: FastifyInstance) {
  app.get("/workflows", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listWorkflows(db, session.tenantId));
  });

  app.post("/workflows", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateWorkflowBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createWorkflow(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.get("/workflows/:workflowId", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    return withTenant(session.tenantId, (db) => getWorkflow(db, session.tenantId, workflowId));
  });

  app.patch("/workflows/:workflowId", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      renameWorkflow(db, { tenantId: session.tenantId, workflowId, name, actorType: "USER", actorId: session.userId }),
    );
  });

  app.post("/workflows/:workflowId/actions", async (req, reply) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const body = AddActionBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addWorkflowAction(db, { tenantId: session.tenantId, workflowId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/workflows/:workflowId/actions/:actionId", async (req) => {
    const session = requireSession(req);
    const { workflowId, actionId } = req.params as { workflowId: string; actionId: string };
    const body = AddActionBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateWorkflowAction(db, { tenantId: session.tenantId, workflowId, actionId, ...body, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/workflows/:workflowId/actions/reorder", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { actionIds } = z.object({ actionIds: z.array(z.string()) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      reorderWorkflowActions(db, { tenantId: session.tenantId, workflowId, actionIds, actorType: "USER", actorId: session.userId }),
    );
  });

  app.get("/workflows/:workflowId/runs", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { limit, offset } = z
      .object({ limit: z.coerce.number().int().positive().optional(), offset: z.coerce.number().int().min(0).optional() })
      .parse(req.query);
    return withTenant(session.tenantId, (db) => listWorkflowRuns(db, { tenantId: session.tenantId, workflowId, limit, offset }));
  });

  app.get("/workflows/:workflowId/runs/:runId", async (req) => {
    const session = requireSession(req);
    const { workflowId, runId } = req.params as { workflowId: string; runId: string };
    return withTenant(session.tenantId, (db) => getWorkflowRun(db, { tenantId: session.tenantId, workflowId, runId }));
  });

  app.get("/workflows/:workflowId/stats", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    return withTenant(session.tenantId, (db) => getWorkflowRunStats(db, { tenantId: session.tenantId, workflowId }));
  });

  app.patch("/workflows/:workflowId/active", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setWorkflowActive(db, { tenantId: session.tenantId, workflowId, isActive, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/workflows/:workflowId/goal", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { goalCondition } = z.object({ goalCondition: FilterConfigSchema.nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setWorkflowGoal(db, { tenantId: session.tenantId, workflowId, goalCondition, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/workflows/:workflowId/reenrollment", async (req) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    const { allowReenrollment } = z.object({ allowReenrollment: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setWorkflowReenrollment(db, { tenantId: session.tenantId, workflowId, allowReenrollment, actorType: "USER", actorId: session.userId }),
    );
  });

  app.delete("/workflows/:workflowId/actions/:actionId", async (req, reply) => {
    const session = requireSession(req);
    const { workflowId, actionId } = req.params as { workflowId: string; actionId: string };
    await withTenant(session.tenantId, (db) =>
      removeWorkflowAction(db, { tenantId: session.tenantId, workflowId, actionId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.delete("/workflows/:workflowId", async (req, reply) => {
    const session = requireSession(req);
    const { workflowId } = req.params as { workflowId: string };
    await withTenant(session.tenantId, (db) =>
      deleteWorkflow(db, { tenantId: session.tenantId, workflowId, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(204).send();
  });
}
