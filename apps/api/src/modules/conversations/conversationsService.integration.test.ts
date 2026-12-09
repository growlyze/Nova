import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  addAgentMessage,
  ensureInboundEmailToken,
  findOrCreateConversation,
  receiveInboundEmail,
  resolveTenantByInboundEmailToken,
} from "./conversationsService.js";

// The email-channel tests below send through the real sendEmail() - mocked
// here so they don't depend on real SMTP, same pattern as
// engagementsService.integration.test.ts mocking calendarService.createEvent.
vi.mock("../email/emailSender.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../email/emailSender.js")>();
  return { ...actual, sendEmail: vi.fn() };
});

const { sendEmail } = await import("../email/emailSender.js");
const sendEmailMock = vi.mocked(sendEmail);

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("conversations - email channel", () => {
  let tenantId: string;

  afterEach(async () => {
    sendEmailMock.mockReset();
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("creates a new conversation on first inbound email, with its Message-ID stored", async () => {
    tenantId = await createTestTenant();
    const message = await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        fromName: "Jane Doe",
        subject: "Pricing question",
        text: "How much does the Pro plan cost?",
        messageId: "<inbound-1@example.com>",
      }),
    );

    expect(message.senderType).toBe("VISITOR");
    expect(message.messageId).toBe("<inbound-1@example.com>");

    const conversations = await withTenant(tenantId, (db) =>
      db.conversation.findMany({ where: { tenantId } }),
    );
    expect(conversations).toHaveLength(1);
    expect(conversations[0].channel).toBe("EMAIL");
    expect(conversations[0].subject).toBe("Pricing question");
    expect(conversations[0].visitorEmail).toBe("jane@example.com");
  });

  it("threads a second inbound email with a matching In-Reply-To into the same conversation", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        subject: "Pricing question",
        text: "How much does the Pro plan cost?",
        messageId: "<inbound-1@example.com>",
      }),
    );

    const reply = await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        subject: "Re: Pricing question",
        text: "Any update?",
        messageId: "<inbound-2@example.com>",
        inReplyTo: "<inbound-1@example.com>",
      }),
    );

    const conversations = await withTenant(tenantId, (db) => db.conversation.findMany({ where: { tenantId } }));
    expect(conversations).toHaveLength(1);
    expect(reply.conversationId).toBe(conversations[0].id);
  });

  it("falls back to matching sender + normalized subject when there's no In-Reply-To", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        subject: "Pricing question",
        text: "How much does the Pro plan cost?",
      }),
    );

    await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        subject: "RE: pricing question",
        text: "Following up",
      }),
    );

    const conversations = await withTenant(tenantId, (db) => db.conversation.findMany({ where: { tenantId } }));
    expect(conversations).toHaveLength(1);
  });

  it("an agent reply on an EMAIL conversation sends a real email and threads it (In-Reply-To the last inbound message)", async () => {
    tenantId = await createTestTenant();
    sendEmailMock.mockResolvedValue(undefined);

    const inbound = await withTenant(tenantId, (db) =>
      receiveInboundEmail(db, {
        tenantId,
        from: "jane@example.com",
        subject: "Pricing question",
        text: "How much does the Pro plan cost?",
        messageId: "<inbound-1@example.com>",
      }),
    );

    const agentMessage = await withTenant(tenantId, (db) =>
      addAgentMessage(db, { tenantId, conversationId: inbound.conversationId, senderId: "u1", body: "It's $49/seat." }),
    );

    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId,
        toAddress: "jane@example.com",
        subject: "Re: Pricing question",
        category: "transactional",
        inReplyTo: "<inbound-1@example.com>",
      }),
    );
    expect(agentMessage.senderType).toBe("AGENT");
    expect(agentMessage.messageId).toBeTruthy();
  });

  it("an agent reply on a CHAT_WIDGET conversation never calls sendEmail", async () => {
    tenantId = await createTestTenant();
    const conversation = await withTenant(tenantId, (db) =>
      findOrCreateConversation(db, { tenantId, visitorToken: "widget-token-1" }),
    );

    await withTenant(tenantId, (db) =>
      addAgentMessage(db, { tenantId, conversationId: conversation.id, senderId: "u1", body: "Hi, how can I help?" }),
    );

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("ensureInboundEmailToken is idempotent and resolves back to the same tenant", async () => {
    tenantId = await createTestTenant();
    const token1 = await ensureInboundEmailToken(tenantId);
    const token2 = await ensureInboundEmailToken(tenantId);
    expect(token1).toBe(token2);

    const resolved = await resolveTenantByInboundEmailToken(token1);
    expect(resolved?.id).toBe(tenantId);
  });
});
