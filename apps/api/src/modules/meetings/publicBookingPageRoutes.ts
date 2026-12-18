import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { CalendarNotConnectedError } from "../calendar/calendarService.js";
import { ValidationError } from "../records/recordsService.js";
import { getAvailableSlots, getPublicBookingPage, bookSlot, SlotUnavailableError } from "./bookingPagesService.js";
import { renderBookingPageHtml, renderBookingResultHtml } from "./bookingPageRenderer.js";
import { isValidTimeZone } from "../../lib/timezoneMath.js";

/**
 * Public, unauthenticated booking page - same /public/ prefix, tenant-by-
 * slug pattern, and no-JS plain <form method="POST"> (so it works as a bare
 * <iframe> embed) as publicLeadFormRoutes.ts. Registers its own
 * urlencoded-body parser scoped to this file for the same reason.
 */
export async function publicBookingPageRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/book/:tenantSlug/:pageId", async (req, reply) => {
    const { tenantSlug, pageId } = req.params as { tenantSlug: string; pageId: string };
    const { tz } = req.query as { tz?: string };
    const tzParamPresent = typeof tz === "string" && tz.length > 0;
    const timeZone = tzParamPresent && isValidTimeZone(tz!) ? tz! : "UTC";
    const result = await getPublicBookingPage(tenantSlug, pageId);
    if (!result) return reply.code(404).send("Not found");

    reply.type("text/html");
    try {
      const rotationUserIds = Array.isArray(result.page.rotationUserIds) ? (result.page.rotationUserIds as string[]) : [];
      const slots = await withTenant(result.tenantId, (db) =>
        getAvailableSlots(db, {
          tenantId: result.tenantId,
          hostUserIds: rotationUserIds.length > 0 ? rotationUserIds : [result.page.userId],
          durationMinutes: result.page.durationMinutes,
          hostTimezone: result.page.hostTimezone,
          bufferBeforeMinutes: result.page.bufferBeforeMinutes,
          bufferAfterMinutes: result.page.bufferAfterMinutes,
          minimumNoticeHours: result.page.minimumNoticeHours,
          requireAllHostsFree: result.page.isGroupMeeting,
        }),
      );
      return renderBookingPageHtml({
        pageName: result.page.name,
        actionUrl: `/public/book/${tenantSlug}/${pageId}/submit`,
        slots,
        timeZone,
        tzParamPresent,
      });
    } catch (err) {
      if (err instanceof CalendarNotConnectedError) {
        return reply.code(503).send(renderBookingResultHtml({ pageName: result.page.name, message: err.message, isError: true }));
      }
      throw err;
    }
  });

  app.post(
    "/public/book/:tenantSlug/:pageId/submit",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, pageId } = req.params as { tenantSlug: string; pageId: string };
      const result = await getPublicBookingPage(tenantSlug, pageId);
      if (!result) return reply.code(404).send("Not found");

      const body = (req.body ?? {}) as { startISO?: string; name?: string; email?: string };
      reply.type("text/html");

      if (!body.startISO || !body.name || !body.email) {
        return reply
          .code(400)
          .send(renderBookingResultHtml({ pageName: result.page.name, message: "All fields are required.", isError: true }));
      }

      try {
        const { event } = await bookSlot({
          tenantId: result.tenantId,
          pageId,
          startISO: body.startISO,
          visitorName: body.name,
          visitorEmail: body.email,
        });
        return renderBookingResultHtml({
          pageName: result.page.name,
          message: "Booked! A calendar invite has been sent to your email.",
          isError: false,
          eventUrl: event.htmlLink,
        });
      } catch (err) {
        const message =
          err instanceof SlotUnavailableError || err instanceof ValidationError
            ? err.message
            : "Something went wrong booking this meeting. Please try again.";
        return reply.code(400).send(renderBookingResultHtml({ pageName: result.page.name, message, isError: true }));
      }
    },
  );
}
