import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { resolveEmailSendLogTenant } from "./emailSender.js";
import { evaluateTriggersForRecord } from "../workflows/workflowEngine.js";

// A single transparent 1x1 GIF, reused for every open - this is the actual
// payload of the tracking pixel emailSender.ts embeds in every HTML email.
const TRANSPARENT_PIXEL = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7",
  "base64",
);

/**
 * Public, unauthenticated email engagement tracking - registered under
 * /public/, the prefix the auth hook deliberately skips (see
 * plugins/auth.ts). Not scoped under /public/tracking/ (publicTrackingRoutes.ts)
 * deliberately: these are plain `<img>`/`<a>` loads from an email client,
 * never a cross-origin fetch() call from a browser page, so none of that
 * module's wide-open CORS registration applies or is needed here.
 *
 * No tenant-slug in the URL like every other public* route - the
 * EmailSendLog row's own id is the only input. Its tenant is resolved via
 * emailSender.ts's resolveEmailSendLogTenant (a SECURITY DEFINER lookup,
 * same reasoning as an API token or incoming webhook token) and every
 * write goes through withTenant from there - NOT the plain, no-tenant-
 * context `prisma` client an earlier version of this file used directly,
 * which RLS silently reduced to a zero-row no-op on every single call (see
 * emailSender.ts's doc comment on resolveEmailSendLogTenant, and
 * docs/ARCHITECTURE.md -> "Email open/click tracking").
 */
export async function publicEmailTrackingRoutes(app: FastifyInstance) {
  app.get(
    "/public/email/open/:logId",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { logId } = req.params as { logId: string };
      const tenantId = await resolveEmailSendLogTenant(logId);
      if (tenantId) {
        // updateMany + openedAt: null guard, not update() - keeps this
        // "time of FIRST open" (see schema.prisma's EmailSendLog comment)
        // without a read-then-write race, and never throws if the row
        // somehow isn't there (an email client prefetching/caching the
        // pixel must never surface an error image). The "email_opened"
        // workflow trigger (added 2026-12-11) fires in that same
        // transaction, and only on this FIRST open - a prefetching email
        // client re-fetching the same pixel must not re-enroll a workflow
        // every time.
        await withTenant(tenantId, async (db) => {
          const updated = await db.emailSendLog.updateMany({ where: { id: logId, openedAt: null }, data: { openedAt: new Date() } });
          if (updated.count === 0) return;
          const log = await db.emailSendLog.findUnique({ where: { id: logId }, select: { recordId: true } });
          await evaluateTriggersForRecord(db, "email_opened", {
            tenantId,
            recordId: log?.recordId,
            actorType: "SYSTEM",
            actorId: "email-tracking",
          });
        }).catch((err) => app.log.error({ err }, "email open recording failed"));
      }

      reply.type("image/gif");
      reply.header("Cache-Control", "no-store");
      return TRANSPARENT_PIXEL;
    },
  );

  app.get(
    "/public/email/click/:logId",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { logId } = req.params as { logId: string };
      const { url } = req.query as { url?: string };

      // http(s)-only, same baseline every commercial ESP's click-tracking
      // redirect applies - this is a client-side redirect (not a
      // server-side fetch), so SSRF's private-IP concerns (lib/urlSafety.ts)
      // don't apply here; an unsafe *scheme* (javascript:, data:) is the
      // actual risk for a redirect endpoint like this one.
      let target: URL;
      try {
        target = new URL(url ?? "");
        if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error("bad scheme");
      } catch {
        return reply.code(400).send("Invalid redirect URL");
      }

      const tenantId = await resolveEmailSendLogTenant(logId);
      if (tenantId) {
        await withTenant(tenantId, (db) => db.emailSendLog.update({ where: { id: logId }, data: { clickCount: { increment: 1 } } })).catch(
          (err) => app.log.error({ err }, "email click recording failed"),
        );
        // Separate best-effort call for the "first click only" timestamp -
        // same updateMany-with-null-guard shape as the open handler above,
        // kept apart from the unconditional clickCount increment so one
        // update's failure doesn't lose the other. The "email_clicked"
        // workflow trigger fires only on this first click, same
        // once-per-email reasoning as "email_opened" above.
        await withTenant(tenantId, async (db) => {
          const updated = await db.emailSendLog.updateMany({ where: { id: logId, firstClickedAt: null }, data: { firstClickedAt: new Date() } });
          if (updated.count === 0) return;
          const log = await db.emailSendLog.findUnique({ where: { id: logId }, select: { recordId: true } });
          await evaluateTriggersForRecord(db, "email_clicked", {
            tenantId,
            recordId: log?.recordId,
            actorType: "SYSTEM",
            actorId: "email-tracking",
          });
        }).catch(() => {});
      }

      return reply.redirect(target.toString());
    },
  );
}
