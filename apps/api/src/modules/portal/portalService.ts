import { prisma, withTenant, type TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { sendEmail } from "../email/emailSender.js";
import { createMagicLinkToken } from "../../lib/portalAuth.js";
import { brand } from "@nova/config";
import { createRecord } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { assignTicket, ensureDefaultTicketPipeline } from "../helpdesk/helpDeskService.js";

/** Thrown instead of returning null - mapped to a clean 404 by the route
 * layer, same "don't confirm existence to someone who shouldn't see it"
 * reasoning as RecordNotVisibleError elsewhere in this app. A contact
 * guessing another contact's ticket id learns nothing from the
 * response. */
export class PortalAuthorizationError extends Error {}

/** Same tenant-by-slug pattern as every other /public/ route. */
export async function resolvePortalTenant(tenantSlug: string) {
  return prisma.tenant.findUnique({ where: { slug: tenantSlug } });
}

async function findContactByEmail(db: TenantDb, tenantId: string, email: string) {
  const contactType = await getObjectTypeByName(db, tenantId, "contact");
  const existing = await db.propertyUniqueValue.findUnique({
    where: {
      objectTypeId_propertyName_valueHash: {
        objectTypeId: contactType.id,
        propertyName: "email",
        valueHash: hashPropertyValue(email),
      },
    },
  });
  if (!existing) return null;
  return db.crmRecord.findFirst({ where: { id: existing.recordId, tenantId, objectTypeId: contactType.id } });
}

/**
 * Deliberately does the same thing whether or not a contact with this
 * email exists - never reveals via timing or response shape whether an
 * address is a real customer, same anti-enumeration reasoning as a
 * password-reset flow. Silently no-ops (no email sent) if the contact
 * isn't found, rather than throwing.
 */
export async function requestMagicLink(tenantSlug: string, email: string): Promise<void> {
  const tenant = await resolvePortalTenant(tenantSlug);
  if (!tenant) return;

  await withTenant(tenant.id, async (db) => {
    const contact = await findContactByEmail(db, tenant.id, email);
    if (!contact) return;

    const token = createMagicLinkToken({ tenantId: tenant.id, contactId: contact.id });
    const verifyUrl = `${brand.url}/public/portal/${tenantSlug}/verify?token=${encodeURIComponent(token)}`;
    await sendEmail(db, {
      tenantId: tenant.id,
      toAddress: email,
      subject: "Your sign-in link",
      body: `Click to sign in to your account: ${verifyUrl}\n\nThis link expires in 15 minutes.`,
      category: "transactional",
    });
  });
}

/**
 * A contact's own tickets/quotes, found via Association rows the same way
 * any other association traversal in this app works - there is no
 * dedicated "portal visibility" concept, just "what's this contact
 * associated with" filtered to the object types the portal actually
 * shows.
 */
export async function getPortalHome(tenantId: string, contactId: string) {
  return withTenant(tenantId, async (db) => {
    const contact = await db.crmRecord.findFirstOrThrow({ where: { id: contactId, tenantId } });
    const [ticketType, quoteType] = await Promise.all([
      getObjectTypeByName(db, tenantId, "ticket"),
      getObjectTypeByName(db, tenantId, "quote"),
    ]);

    const associations = await db.association.findMany({
      where: { tenantId, OR: [{ fromRecordId: contactId }, { toRecordId: contactId }] },
      include: { fromRecord: true, toRecord: true },
    });

    const related = associations.map((a) => (a.fromRecordId === contactId ? a.toRecord : a.fromRecord));
    const tickets = related.filter((r) => r.objectTypeId === ticketType.id);
    const quotes = related.filter((r) => r.objectTypeId === quoteType.id);

    return { contact, tickets, quotes };
  });
}

/** Confirms `ticketId` both exists and is actually associated with
 * `contactId` (either direction - associations are undirected in
 * practice, same reasoning as getCampaignAttribution) before letting a
 * portal session touch it. Every portal write/read below a contact's
 * own ticket goes through this one check. */
async function requireOwnTicket(db: TenantDb, params: { tenantId: string; contactId: string; ticketId: string }) {
  const ticketType = await getObjectTypeByName(db, params.tenantId, "ticket");
  const ticket = await db.crmRecord.findFirst({
    where: { id: params.ticketId, tenantId: params.tenantId, objectTypeId: ticketType.id },
  });
  if (!ticket) throw new PortalAuthorizationError("Ticket not found");

  const linked = await db.association.findFirst({
    where: {
      tenantId: params.tenantId,
      OR: [
        { fromRecordId: params.contactId, toRecordId: params.ticketId },
        { fromRecordId: params.ticketId, toRecordId: params.contactId },
      ],
    },
  });
  if (!linked) throw new PortalAuthorizationError("Ticket not found");

  return ticket;
}

function contactDisplayName(contact: { properties: unknown }): string {
  const props = contact.properties as Record<string, unknown>;
  const name = [props.first_name, props.last_name].filter(Boolean).join(" ").trim();
  return name || (typeof props.email === "string" ? props.email : "Customer");
}

/** A customer filing their own ticket from the portal - writes through
 * the exact same createRecord()/createAssociation() every other path in
 * this app uses, just with a `portal:<contactId>` actorId instead of a
 * staff userId, same convention as the booking page's
 * `booking_page:<pageId>` actor. Associated under "requester" - tickets
 * have no fixed association-label convention elsewhere in this app
 * (getPortalHome already traverses every label), so this is just a
 * reasonable, descriptive one. */
export async function createPortalTicket(
  tenantId: string,
  contactId: string,
  params: { subject: string; description?: string },
) {
  return withTenant(tenantId, async (db) => {
    const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
    const actorId = `portal:${contactId}`;
    // Same default "Support" pipeline/queue a staff-created ticket lands in
    // (helpDeskService.ts) - a customer-filed ticket shouldn't skip the
    // queue just because it didn't come through the staff UI.
    const pipeline = await ensureDefaultTicketPipeline(db, tenantId);
    const firstStage = pipeline.stages[0];

    const ticket = await createRecord(db, {
      tenantId,
      objectTypeId: ticketType.id,
      properties: {
        subject: params.subject,
        description: params.description,
        pipeline_id: pipeline.id,
        ...(firstStage ? { stage_id: firstStage.id } : {}),
      },
      actorType: "SYSTEM",
      actorId,
    });

    await createAssociation(db, {
      tenantId,
      fromRecordId: contactId,
      toRecordId: ticket.id,
      fromObjectType: "contact",
      toObjectType: "ticket",
      label: "requester",
      actorType: "SYSTEM",
      actorId,
    });

    // Auto-assignment (helpDeskService.ts's assignTicket) applies the same
    // way to a customer-filed ticket as a staff-created one - leaves it
    // unassigned rather than throwing if no rule matches.
    return assignTicket(db, { tenantId, ticketId: ticket.id });
  });
}

/** A ticket's full reply thread, oldest first - same "fetch and sort in
 * application code" pattern as getSurveyResults/getCampaignAttribution,
 * fine at this scale. 404s (via PortalAuthorizationError) if the ticket
 * isn't this contact's. */
export async function getPortalTicketDetail(tenantId: string, contactId: string, ticketId: string) {
  return withTenant(tenantId, async (db) => {
    const ticket = await requireOwnTicket(db, { tenantId, contactId, ticketId });
    const replyType = await getObjectTypeByName(db, tenantId, "ticket_reply");

    const associations = await db.association.findMany({
      where: { tenantId, OR: [{ fromRecordId: ticketId }, { toRecordId: ticketId }] },
      include: { fromRecord: true, toRecord: true },
    });
    const replies = associations
      .map((a) => (a.fromRecordId === ticketId ? a.toRecord : a.fromRecord))
      .filter((r) => r.objectTypeId === replyType.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    return { ticket, replies };
  });
}

/** A customer replying to their own ticket - same authorization check,
 * same actorId convention, as createPortalTicket above. `author_type:
 * "customer"` is what lets either side of the thread (portal, main app)
 * tell who wrote which reply when rendering it. */
export async function createPortalTicketReply(tenantId: string, contactId: string, ticketId: string, body: string) {
  return withTenant(tenantId, async (db) => {
    await requireOwnTicket(db, { tenantId, contactId, ticketId });
    const contact = await db.crmRecord.findFirstOrThrow({ where: { id: contactId, tenantId } });
    const replyType = await getObjectTypeByName(db, tenantId, "ticket_reply");
    const actorId = `portal:${contactId}`;

    const reply = await createRecord(db, {
      tenantId,
      objectTypeId: replyType.id,
      properties: { body, author_name: contactDisplayName(contact), author_type: "customer" },
      actorType: "SYSTEM",
      actorId,
    });

    await createAssociation(db, {
      tenantId,
      fromRecordId: ticketId,
      toRecordId: reply.id,
      fromObjectType: "ticket",
      toObjectType: "ticket_reply",
      label: "reply_to",
      actorType: "SYSTEM",
      actorId,
    });

    return reply;
  });
}
