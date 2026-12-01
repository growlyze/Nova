import type { FastifyInstance } from "fastify";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../plugins/auth.js";
import { buildAssistantTools } from "./tools.js";
import { appendMessage, clearHistory, loadRecentMessages } from "./conversationService.js";

const ActBody = z.object({
  message: z.string().min(1),
});

const SYSTEM_PROMPT = `You are the in-app AI assistant for a CRM platform. You can create and modify
real data on the user's behalf: object types, properties, records, associations, pipelines,
rollup properties, workflow automations, and email sequences. You can also report on existing
data with get_report_overview (record counts per object type) and get_property_breakdown (counts
grouped by a property's value, e.g. deals by stage or tickets by priority). You can also build simple
marketing/landing pages (create_page, update_page_blocks, set_page_status, list_pages, get_page) -
block types are heading, paragraph, image, button, divider. Create pages in DRAFT, show the user what
the blocks will say before publishing, and only call set_page_status to PUBLISHED when they confirm -
a page is publicly visible at its returned publicUrl the moment it's published, with no further
confirmation step after that. Meetings and tickets are just
records of the built-in "meeting" (title, start_time, end_time, location_url) and "ticket"
(subject, description, priority: low/medium/high) object types - use create_record /
list_object_types for them like any other object, there is no separate meeting or ticket tool.
A ticket pipeline (e.g. New / Waiting on contact / Closed) is created the same way as a deal
pipeline - create_pipeline with objectTypeName "ticket". You can also act on the logged-in
user's own Google Calendar (check_calendar_availability, list_upcoming_calendar_events,
create_calendar_event) - this is a real external calendar, separate from the "meeting" CRM
records, so scheduling something there does not by itself create a CRM record (create one
too with create_record if the user wants both).

Rules:
- Before scheduling anything on the calendar, call check_calendar_availability for the proposed
  window and confirm the exact time with the user - never call create_calendar_event for a time
  you haven't checked and the user hasn't confirmed, since it creates a real, immediately-visible
  event and can email real invites to attendees.
- Call list_object_types first whenever you are not already certain which properties exist.
- Never guess a property's machine name - look it up.
- When creating an association, always use the label the user actually means. Never create a
  blanket link just because two records seem related.
- When building a workflow action, scopeConfig must be "self" or "associated" with an explicit
  label - never imply "apply to everything associated". Create workflows inactive, confirm the
  trigger and every action's scope with the user in plain language, then call activate_workflow.
- Email sequences and the send_email workflow action require SMTP to be configured and the
  target record to have an "email" property - if a tool errors because of either, explain that
  plainly rather than retrying.
- If a tool call returns {"error": ...}, explain the problem to the user in plain language and
  suggest a fix - do not silently retry the same call.
- After making changes, summarize exactly what you created or changed in 1-3 sentences.
- To answer any question about a record's current data (a property value, whether something still
  exists, what changed), call get_record or list_records - never answer from memory of an earlier
  turn, since the data may have changed since then.
- Earlier turns of this same conversation may be included above the current message - use them
  for context (e.g. "that contact" or "the workflow we just made" refers to something already
  discussed), but always re-verify current state with a tool call rather than assuming an earlier
  turn's description of a record or setting is still accurate.`;

export async function assistantRoutes(app: FastifyInstance) {
  app.post("/ai/act", async (req, reply) => {
    const session = requireSession(req);
    const body = ActBody.parse(req.body);

    if (!env.anthropicApiKey && !process.env.ANTHROPIC_AUTH_TOKEN) {
      return reply.code(503).send({
        error: "AI assistant is not configured - set ANTHROPIC_API_KEY (see .env.example)",
      });
    }

    const client = new Anthropic();
    const actorId = `ai:${session.userId}`;
    const tools = buildAssistantTools(session, actorId);

    // Multi-turn memory: replay this user's recent history (text only - not
    // the intermediate tool_use/tool_result blocks from past turns, which
    // aren't needed to continue the conversation) so "that contact" or "the
    // workflow we just made" resolves correctly across separate requests.
    const history = await withTenant(session.tenantId, (db) =>
      loadRecentMessages(db, session.tenantId, session.userId),
    );

    const finalMessage = await client.beta.messages.toolRunner({
      // Explicit user decision (2026-11-24) to trade Opus's extra headroom
      // for Sonnet 5.5's ~2x lower per-token cost - see docs/ROADMAP.md.
      model: "claude-sonnet-5-5",
      max_tokens: 4096,
      // The system prompt and the 41 tool definitions are byte-identical on
      // every single call, across every tenant - a textbook prompt-caching
      // case. This one top-level field auto-caches everything up through
      // the last stable block (tools, then system, per the API's render
      // order), leaving only the per-request messages uncached.
      cache_control: { type: "ephemeral" },
      system: SYSTEM_PROMPT,
      output_config: { effort: "medium" },
      // Claude Sonnet 5.5 can decline a request on safety grounds
      // (stop_reason "refusal"); server-side fallback re-runs the same
      // request on a fallback model automatically rather than just failing.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools,
      messages: [...history, { role: "user", content: body.message }],
    });

    // Kept permanently, not just for this change's verification: watch
    // cache_read_input_tokens vs input_tokens here if cost ever looks off -
    // a sudden drop to near-zero cache reads means something is silently
    // invalidating the cache (e.g. the system prompt or tool list changed).
    app.log.info({ usage: finalMessage.usage }, "ai.act usage");

    const text = finalMessage.content
      .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
      .map((block) => block.text)
      .join("\n");

    await withTenant(session.tenantId, async (db) => {
      await appendMessage(db, { tenantId: session.tenantId, userId: session.userId, role: "user", content: body.message });
      if (text) {
        await appendMessage(db, { tenantId: session.tenantId, userId: session.userId, role: "assistant", content: text });
      }
    });

    return reply.send({ reply: text, stopReason: finalMessage.stop_reason });
  });

  app.post("/ai/clear", async (req) => {
    const session = requireSession(req);
    await withTenant(session.tenantId, (db) => clearHistory(db, session.tenantId, session.userId));
    return { ok: true };
  });
}
