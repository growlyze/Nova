import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  addChatflowNode,
  addChatflowOption,
  createChatflow,
  deleteChatflowNode,
  deleteChatflowOption,
  getChatflow,
  listChatflows,
  renameChatflow,
  setChatflowActive,
  setStartNode,
  updateChatflowNode,
  updateChatflowOption,
} from "./chatflowsService.js";

const CreateBody = z.object({ name: z.string().min(1) });
const RenameBody = z.object({ name: z.string().min(1) });
const ActiveBody = z.object({ isActive: z.boolean() });
const StartNodeBody = z.object({ nodeId: z.string().uuid() });
const NodeBody = z.object({ body: z.string().min(1) });
const OptionBody = z.object({ label: z.string().min(1), order: z.number().int().optional(), nextNodeId: z.string().uuid().nullable().optional() });
const OptionUpdateBody = z.object({ label: z.string().min(1).optional(), nextNodeId: z.string().uuid().nullable().optional() });

/**
 * Admin-side builder routes for chatflows - the rule-based, if/then
 * branching bot for the public chat widget (see chatflowsService.ts/
 * conversationsService.ts for the visitor-facing engine). A flat
 * list-of-nodes-with-options editing surface, same structural shape as
 * Sequences' step list, not a free node-graph canvas - see
 * docs/ARCHITECTURE.md -> "Chatflows".
 */
export async function chatflowsRoutes(app: FastifyInstance) {
  app.get("/chatflows", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listChatflows(db, session.tenantId));
  });

  app.get("/chatflows/:id", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getChatflow(db, session.tenantId, id));
  });

  app.post("/chatflows", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createChatflow(db, { tenantId: session.tenantId, name: body.name }));
    return reply.code(201).send(created);
  });

  app.patch("/chatflows/:id", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = RenameBody.parse(req.body);
    return withTenant(session.tenantId, (db) => renameChatflow(db, { tenantId: session.tenantId, chatflowId: id, name: body.name }));
  });

  app.patch("/chatflows/:id/active", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = ActiveBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setChatflowActive(db, { tenantId: session.tenantId, chatflowId: id, isActive: body.isActive }),
    );
  });

  app.patch("/chatflows/:id/start-node", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = StartNodeBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setStartNode(db, { tenantId: session.tenantId, chatflowId: id, nodeId: body.nodeId }),
    );
  });

  app.post("/chatflows/:id/nodes", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = NodeBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addChatflowNode(db, { tenantId: session.tenantId, chatflowId: id, body: body.body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/chatflows/nodes/:nodeId", async (req) => {
    const session = requireSession(req);
    const { nodeId } = req.params as { nodeId: string };
    const body = NodeBody.parse(req.body);
    return withTenant(session.tenantId, (db) => updateChatflowNode(db, { tenantId: session.tenantId, nodeId, body: body.body }));
  });

  app.delete("/chatflows/nodes/:nodeId", async (req, reply) => {
    const session = requireSession(req);
    const { nodeId } = req.params as { nodeId: string };
    await withTenant(session.tenantId, (db) => deleteChatflowNode(db, { tenantId: session.tenantId, nodeId }));
    return reply.code(204).send();
  });

  app.post("/chatflows/nodes/:nodeId/options", async (req, reply) => {
    const session = requireSession(req);
    const { nodeId } = req.params as { nodeId: string };
    const body = OptionBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addChatflowOption(db, { tenantId: session.tenantId, nodeId, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/chatflows/options/:optionId", async (req) => {
    const session = requireSession(req);
    const { optionId } = req.params as { optionId: string };
    const body = OptionUpdateBody.parse(req.body);
    return withTenant(session.tenantId, (db) => updateChatflowOption(db, { tenantId: session.tenantId, optionId, ...body }));
  });

  app.delete("/chatflows/options/:optionId", async (req, reply) => {
    const session = requireSession(req);
    const { optionId } = req.params as { optionId: string };
    await withTenant(session.tenantId, (db) => deleteChatflowOption(db, { tenantId: session.tenantId, optionId }));
    return reply.code(204).send();
  });
}
