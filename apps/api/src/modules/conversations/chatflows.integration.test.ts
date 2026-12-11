import { afterEach, describe, expect, it } from "vitest";
import type { TenantDb } from "@nova/db";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  addChatflowNode,
  addChatflowOption,
  createChatflow,
  deleteChatflowNode,
  setChatflowActive,
} from "./chatflowsService.js";
import { addVisitorMessage, ChatflowStateError, findOrCreateConversation, selectChatflowOption } from "./conversationsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("chatflows", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  /** Builds a 2-node flow: "Sales or Support?" -> Sales ends the flow
   * (hand off), Support leads to a terminal "we'll be right with you"
   * node (zero options - also a flow-ender, the other way one happens). */
  async function buildActiveFlow(db: TenantDb) {
    const flow = await createChatflow(db, { tenantId, name: "Greeting" });
    const greeting = await addChatflowNode(db, { tenantId, chatflowId: flow.id, body: "Hi! Sales or Support?" });
    const supportNode = await addChatflowNode(db, { tenantId, chatflowId: flow.id, body: "A specialist will be right with you." });
    await addChatflowOption(db, { tenantId, nodeId: greeting.id, label: "Sales", nextNodeId: null });
    await addChatflowOption(db, { tenantId, nodeId: greeting.id, label: "Support", nextNodeId: supportNode.id });
    await setChatflowActive(db, { tenantId, chatflowId: flow.id, isActive: true });
    return { flow, greeting, supportNode };
  }

  it("starts a brand-new conversation on the tenant's active chatflow, inserting the start node as a BOT message", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const { greeting } = await buildActiveFlow(db);

      const conversation = await findOrCreateConversation(db, { tenantId, visitorToken: "visitor-1" });
      expect(conversation.botActive).toBe(true);
      expect(conversation.currentChatflowNodeId).toBe(greeting.id);

      const messages = await db.conversationMessage.findMany({ where: { tenantId, conversationId: conversation.id } });
      expect(messages).toHaveLength(1);
      expect(messages[0].senderType).toBe("BOT");
      expect(messages[0].body).toBe("Hi! Sales or Support?");
    });
  });

  it("clicking an option with no nextNodeId records it as a VISITOR message and hands off (botActive: false)", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const { greeting } = await buildActiveFlow(db);
      const conversation = await findOrCreateConversation(db, { tenantId, visitorToken: "visitor-2" });
      const salesOption = (await db.chatflowOption.findFirstOrThrow({ where: { nodeId: greeting.id, label: "Sales" } }));

      const result = await selectChatflowOption(db, {
        tenantId,
        conversationId: conversation.id,
        visitorToken: "visitor-2",
        optionId: salesOption.id,
      });
      expect(result.visitorMessage.body).toBe("Sales");
      expect(result.botMessage).toBeNull();

      const after = await db.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
      expect(after.botActive).toBe(false);
      expect(after.currentChatflowNodeId).toBeNull();
    });
  });

  it("clicking an option that leads to a zero-option node inserts its BOT message and also hands off", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const { greeting, supportNode } = await buildActiveFlow(db);
      const conversation = await findOrCreateConversation(db, { tenantId, visitorToken: "visitor-3" });
      const supportOption = await db.chatflowOption.findFirstOrThrow({ where: { nodeId: greeting.id, label: "Support" } });

      const result = await selectChatflowOption(db, {
        tenantId,
        conversationId: conversation.id,
        visitorToken: "visitor-3",
        optionId: supportOption.id,
      });
      expect(result.botMessage?.body).toBe("A specialist will be right with you.");
      expect(result.options).toEqual([]);

      const after = await db.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
      expect(after.botActive).toBe(false);
      void supportNode;
    });
  });

  it("typing free text while the bot is active stops the flow instead of advancing it", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await buildActiveFlow(db);
      const conversation = await findOrCreateConversation(db, { tenantId, visitorToken: "visitor-4" });
      expect(conversation.botActive).toBe(true);

      await addVisitorMessage(db, { tenantId, conversationId: conversation.id, visitorToken: "visitor-4", body: "I'd rather just type" });

      const after = await db.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
      expect(after.botActive).toBe(false);
      expect(after.currentChatflowNodeId).toBeNull();
    });
  });

  it("rejects an option that doesn't belong to the conversation's current node", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const { supportNode } = await buildActiveFlow(db);
      const conversation = await findOrCreateConversation(db, { tenantId, visitorToken: "visitor-5" });
      // An option that exists on a DIFFERENT node than the one the
      // conversation is currently waiting on.
      const foreignOption = await addChatflowOption(db, { tenantId, nodeId: supportNode.id, label: "Dead end", nextNodeId: null });

      await expect(
        selectChatflowOption(db, { tenantId, conversationId: conversation.id, visitorToken: "visitor-5", optionId: foreignOption.id }),
      ).rejects.toThrow(ChatflowStateError);
    });
  });

  it("deleting a node clears nextNodeId on any option that pointed at it, rather than leaving a dangling id", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const flow = await createChatflow(db, { tenantId, name: "Flow" });
      const first = await addChatflowNode(db, { tenantId, chatflowId: flow.id, body: "First" });
      const second = await addChatflowNode(db, { tenantId, chatflowId: flow.id, body: "Second" });
      const option = await addChatflowOption(db, { tenantId, nodeId: first.id, label: "Go", nextNodeId: second.id });

      await deleteChatflowNode(db, { tenantId, nodeId: second.id });

      const reloaded = await db.chatflowOption.findUniqueOrThrow({ where: { id: option.id } });
      expect(reloaded.nextNodeId).toBeNull();
    });
  });

  it("only one chatflow can be active per tenant - activating a second deactivates the first", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const a = await createChatflow(db, { tenantId, name: "A" });
      await addChatflowNode(db, { tenantId, chatflowId: a.id, body: "A says hi" });
      const b = await createChatflow(db, { tenantId, name: "B" });
      await addChatflowNode(db, { tenantId, chatflowId: b.id, body: "B says hi" });

      await setChatflowActive(db, { tenantId, chatflowId: a.id, isActive: true });
      await setChatflowActive(db, { tenantId, chatflowId: b.id, isActive: true });

      const reloadedA = await db.chatflow.findUniqueOrThrow({ where: { id: a.id } });
      const reloadedB = await db.chatflow.findUniqueOrThrow({ where: { id: b.id } });
      expect(reloadedA.isActive).toBe(false);
      expect(reloadedB.isActive).toBe(true);
    });
  });
});
