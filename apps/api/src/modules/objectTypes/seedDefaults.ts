import type { TenantDb } from "@nova/db";

interface ObjectTypeDef {
  name: string;
  label: string;
  pluralLabel: string;
  properties: Array<{
    name: string;
    label: string;
    fieldType: "TEXT" | "NUMBER" | "BOOLEAN" | "EMAIL" | "PHONE" | "DATE" | "DATETIME" | "URL" | "ENUM" | "USER";
    isUnique?: boolean;
    isRequired?: boolean;
    options?: { choices: string[] };
  }>;
}

/**
 * The built-in object types every tenant starts with. They are ordinary
 * ObjectTypeDefinition rows (isSystem: true only prevents deletion) - there
 * is no hardcoded "Contact" or "Meeting" table anywhere in the schema or
 * services. Meetings in particular need no bespoke infrastructure: they're
 * just records with start/end times, associated to attendees like any other
 * object. Syncing them to an external calendar (Google/Outlook) is a separate
 * mini-app - see docs/ROADMAP.md.
 */
export const OBJECT_TYPE_DEFS: ObjectTypeDef[] = [
  {
    name: "contact",
    label: "Contact",
    pluralLabel: "Contacts",
    properties: [
      { name: "first_name", label: "First name", fieldType: "TEXT" },
      { name: "last_name", label: "Last name", fieldType: "TEXT" },
      { name: "email", label: "Email", fieldType: "EMAIL", isUnique: true },
      { name: "phone", label: "Phone", fieldType: "PHONE" },
      // UTM/source attribution (added 2026-12-02) - set automatically by
      // trackingService.ts's identifyVisitor and leadFormsService.ts's
      // submitLeadForm, never user-entered directly (same "computed, not
      // user-edited" posture as Quote.total_amount). "original_" is set
      // once, the first time this contact is ever identified/created, and
      // never overwritten again; "latest_" updates on every later touch -
      // same first-touch/last-touch distinction most marketing attribution
      // tools draw. See docs/ARCHITECTURE.md -> "UTM/source attribution on
      // Contacts".
      { name: "original_utm_source", label: "Original source", fieldType: "TEXT" },
      { name: "latest_utm_source", label: "Latest source", fieldType: "TEXT" },
    ],
  },
  {
    name: "company",
    label: "Company",
    pluralLabel: "Companies",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      { name: "domain", label: "Domain", fieldType: "TEXT", isUnique: true },
      // Target Accounts / ABM (added 2026-12-04) - plain properties, no new
      // object type or schema needed. targetAccountsService.ts reads these
      // directly; toggled from TargetAccounts.tsx via the ordinary generic
      // PATCH /records/company/:id route, same as any other property. See
      // docs/ARCHITECTURE.md -> "Target accounts (ABM)".
      { name: "is_target_account", label: "Target account", fieldType: "BOOLEAN" },
      {
        name: "target_account_tier",
        label: "Target account tier",
        fieldType: "ENUM",
        options: { choices: ["Tier 1", "Tier 2", "Tier 3"] },
      },
    ],
  },
  {
    name: "deal",
    label: "Deal",
    pluralLabel: "Deals",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      { name: "amount", label: "Amount", fieldType: "NUMBER" },
      { name: "close_date", label: "Close date", fieldType: "DATE" },
    ],
  },
  {
    name: "meeting",
    label: "Meeting",
    pluralLabel: "Meetings",
    properties: [
      { name: "title", label: "Title", fieldType: "TEXT", isRequired: true },
      { name: "start_time", label: "Start time", fieldType: "DATETIME", isRequired: true },
      { name: "end_time", label: "End time", fieldType: "DATETIME" },
      { name: "location_url", label: "Location / link", fieldType: "URL" },
      // Stamped by bookSlot() in bookingPagesService.ts - which host (User
      // id) actually got this meeting and which BookingPage it came from,
      // so pickRotationHost can count each host's existing load.
      { name: "host_user_id", label: "Host user ID", fieldType: "TEXT" },
      { name: "booking_page_id", label: "Booking page ID", fieldType: "TEXT" },
    ],
  },
  {
    // A marketing object, same CRUD/association machinery as every other
    // object type - "members"/"influenced" associations to contacts/deals
    // need no new backend code, just a record you can associate with. See
    // docs/ARCHITECTURE.md -> "Object Workspace".
    name: "campaign",
    label: "Campaign",
    pluralLabel: "Campaigns",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["draft", "active", "completed"] },
      },
      { name: "start_date", label: "Start date", fieldType: "DATE" },
      { name: "budget", label: "Budget", fieldType: "NUMBER" },
    ],
  },
  {
    // The help desk agent workflow (added 2026-12-03) builds on this with
    // no new object-level infrastructure, same as meetings: a ticket
    // pipeline (New / Open / Waiting on customer / Closed) uses the exact
    // same Pipeline/PipelineStage machinery as a deal pipeline - see
    // helpDeskService.ts's ensureDefaultTicketPipeline. `status`/`owner_id`
    // have no stored default (no ENUM default concept in this model, see
    // the ObjectTypeDef interface above) - absent means "open"/unassigned
    // everywhere this is read. See docs/ARCHITECTURE.md -> "Help desk
    // agent workflow".
    name: "ticket",
    label: "Ticket",
    pluralLabel: "Tickets",
    properties: [
      { name: "subject", label: "Subject", fieldType: "TEXT", isRequired: true },
      { name: "description", label: "Description", fieldType: "TEXT" },
      {
        name: "priority",
        label: "Priority",
        fieldType: "ENUM",
        options: { choices: ["low", "medium", "high"] },
      },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["open", "pending", "closed"] },
      },
      { name: "owner_id", label: "Owner", fieldType: "TEXT" },
      { name: "pipeline_id", label: "Pipeline", fieldType: "TEXT" },
      { name: "stage_id", label: "Stage", fieldType: "TEXT" },
    ],
  },
  {
    // Also needed no new infrastructure: a task is a record with a due date
    // and a status, associated to whatever it's about (a contact, a deal...)
    // the same way every other object type associates. "Assigned to" is the
    // first USER-typed property in the app - see FieldType.USER in schema.prisma.
    name: "task",
    label: "Task",
    pluralLabel: "Tasks",
    properties: [
      { name: "subject", label: "Subject", fieldType: "TEXT", isRequired: true },
      {
        name: "task_type",
        label: "Type",
        fieldType: "ENUM",
        options: { choices: ["call", "email", "todo"] },
      },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["not_started", "in_progress", "completed"] },
      },
      {
        name: "priority",
        label: "Priority",
        fieldType: "ENUM",
        options: { choices: ["low", "medium", "high"] },
      },
      { name: "due_date", label: "Due date", fieldType: "DATE" },
      { name: "assigned_to_user_id", label: "Assigned to", fieldType: "USER" },
    ],
  },
  {
    // The product catalog Quotes/CPQ builds on - a Quote's line items
    // reference a product by name/price at add time (quotesService.ts),
    // same denormalize-at-write-time pattern as everything else that
    // snapshots a value rather than live-joining it.
    name: "product",
    label: "Product",
    pluralLabel: "Products",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      { name: "sku", label: "SKU", fieldType: "TEXT", isUnique: true },
      { name: "unit_price", label: "Unit price", fieldType: "NUMBER" },
      { name: "description", label: "Description", fieldType: "TEXT" },
    ],
  },
  {
    // A reusable, tenant-defined Pages theme beyond the fixed PageTheme enum
    // (DEFAULT/DARK/BOLD/MINIMAL) - see pagesService.ts's resolveThemeVars
    // and pageRenderer.ts's THEME_VARS. Stored as an ordinary record so a
    // tenant can make several and reuse them across pages, same as Product
    // above. Colors/font here are free TEXT at the storage layer, but the
    // rendering path (resolveThemeVars) re-validates every field against a
    // strict format before it ever reaches a public <style> block - this
    // object type itself is NOT the trust boundary, the render-time
    // validation is (a tenant could edit these fields directly via the
    // generic PATCH /records/page_theme/:id route, bypassing anything the
    // builder UI enforces).
    name: "page_theme",
    label: "Page theme",
    pluralLabel: "Page themes",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      { name: "bg_color", label: "Background color", fieldType: "TEXT" },
      { name: "fg_color", label: "Text color", fieldType: "TEXT" },
      { name: "accent_color", label: "Accent color", fieldType: "TEXT" },
      { name: "accent_fg_color", label: "Accent text color", fieldType: "TEXT" },
      { name: "font_family", label: "Font", fieldType: "TEXT" },
    ],
  },
  {
    // Quotes and quote_line_item together are the Quotes/CPQ feature - see
    // modules/quotes/quotesService.ts. total_amount is maintained by that
    // service (sum of its line items' line_total), not user-edited
    // directly - there's no "computed/read-only property" concept in the
    // generic model, so this is enforced at the service layer, same as
    // Conversation.lastMessageAt or SavedReport's live-computed result.
    name: "quote",
    label: "Quote",
    pluralLabel: "Quotes",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["draft", "sent", "accepted", "declined"] },
      },
      { name: "expiration_date", label: "Expiration date", fieldType: "DATE" },
      { name: "total_amount", label: "Total amount", fieldType: "NUMBER" },
      // E-signature capture (added 2026-12-02) - set only by the PUBLIC
      // accept flow (publicQuoteRoutes.ts -> quotesService.ts's
      // setQuoteStatus), never user-edited directly, same "service-owned,
      // not a free-form property" convention as total_amount above.
      { name: "signed_by_name", label: "Signed by", fieldType: "TEXT" },
      { name: "signed_at", label: "Signed at", fieldType: "DATETIME" },
      { name: "signature_image", label: "Signature image", fieldType: "TEXT" },
    ],
  },
  {
    // Deliberately its own object type, not a field on Quote - a quote
    // needs an ordered list of line items, and the generic model has no
    // concept of a list-valued property, only associations to other
    // records. Associated to its quote via label "line_item_of".
    name: "quote_line_item",
    label: "Quote line item",
    pluralLabel: "Quote line items",
    properties: [
      { name: "product_name", label: "Product", fieldType: "TEXT", isRequired: true },
      { name: "quantity", label: "Quantity", fieldType: "NUMBER", isRequired: true },
      { name: "unit_price", label: "Unit price", fieldType: "NUMBER", isRequired: true },
      { name: "line_total", label: "Line total", fieldType: "NUMBER" },
    ],
  },
  {
    // A ticket's reply thread (added 2026-12-01, for customer portal
    // write access) - its own object type rather than a field on Ticket,
    // same "a list needs an association, not a property" reasoning as
    // quote_line_item above. Associated to its ticket via label
    // "reply_to"; `author_type` distinguishes a customer's reply (from
    // the portal) from a staff reply (from the main app) when rendering
    // the thread on either side.
    name: "ticket_reply",
    label: "Ticket reply",
    pluralLabel: "Ticket replies",
    properties: [
      { name: "body", label: "Body", fieldType: "TEXT", isRequired: true },
      { name: "author_name", label: "Author name", fieldType: "TEXT" },
      {
        name: "author_type",
        label: "Author type",
        fieldType: "ENUM",
        options: { choices: ["customer", "staff"] },
      },
    ],
  },
  {
    // Reusable help desk reply snippets - managed entirely through the
    // generic /records/canned_reply CRUD, no dedicated routes. The reply
    // composer in HelpDesk.tsx loads these to prefill (not auto-send) the
    // textarea.
    name: "canned_reply",
    label: "Canned reply",
    pluralLabel: "Canned replies",
    properties: [
      { name: "title", label: "Title", fieldType: "TEXT", isRequired: true },
      { name: "body", label: "Body", fieldType: "TEXT", isRequired: true },
    ],
  },
];

export async function createObjectTypeFromDef(db: TenantDb, tenantId: string, def: ObjectTypeDef) {
  const objectType = await db.objectTypeDefinition.create({
    data: {
      tenantId,
      name: def.name,
      label: def.label,
      pluralLabel: def.pluralLabel,
      isSystem: true,
    },
  });

  for (const prop of def.properties) {
    await db.propertyDefinition.create({
      data: {
        tenantId,
        objectTypeId: objectType.id,
        name: prop.name,
        label: prop.label,
        fieldType: prop.fieldType,
        isUnique: prop.isUnique ?? false,
        isRequired: prop.isRequired ?? false,
        options: prop.options ?? undefined,
      },
    });
  }

  return objectType;
}

export async function seedDefaultObjectTypes(db: TenantDb, tenantId: string) {
  for (const def of OBJECT_TYPE_DEFS) {
    await createObjectTypeFromDef(db, tenantId, def);
  }
}
