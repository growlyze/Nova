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
    /// Record-detail layout (see PropertyDefinition.group/isPinned in
    /// schema.prisma) - group buckets it under a heading in "All
    /// properties", isPinned promotes it into "Key properties" up top.
    group?: string;
    isPinned?: boolean;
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
      { name: "first_name", label: "First name", fieldType: "TEXT", group: "Contact information" },
      { name: "last_name", label: "Last name", fieldType: "TEXT", group: "Contact information" },
      { name: "email", label: "Email", fieldType: "EMAIL", isUnique: true, group: "Contact information", isPinned: true },
      { name: "phone", label: "Phone", fieldType: "PHONE", group: "Contact information", isPinned: true },
      { name: "job_title", label: "Job title", fieldType: "TEXT", group: "Contact information" },
      // Contact owner (added 2026-12-11, see "Rotate record to owner"
      // workflow action in docs/ARCHITECTURE.md) - HubSpot-parity standard
      // "Contact owner" property, a USER-typed field (propertyFields.tsx
      // already renders a user-picker for any "USER" property) rather than
      // a bespoke ownership concept.
      { name: "owner_id", label: "Contact owner", fieldType: "USER", group: "Contact information", isPinned: true },
      // Lifecycle stage / lead status (added 2026-12-07) - HubSpot-parity
      // default properties (`lifecyclestage`/`hs_lead_status`), seeded as
      // ordinary ENUM PropertyDefinition rows like any other picklist here -
      // no special "lifecycle" concept anywhere in application code, so a
      // tenant is free to edit/remove the options later via the generic
      // property-editing UI.
      {
        name: "lifecycle_stage",
        label: "Lifecycle stage",
        fieldType: "ENUM",
        options: {
          choices: [
            "subscriber",
            "lead",
            "marketing_qualified_lead",
            "sales_qualified_lead",
            "opportunity",
            "customer",
            "evangelist",
            "other",
          ],
        },
        group: "Contact information",
        isPinned: true,
      },
      {
        name: "lead_status",
        label: "Lead status",
        fieldType: "ENUM",
        options: {
          choices: ["new", "open", "in_progress", "open_deal", "unqualified", "attempted_to_contact", "connected", "bad_timing"],
        },
        group: "Contact information",
      },
      // UTM/source attribution (added 2026-12-02) - set automatically by
      // trackingService.ts's identifyVisitor and leadFormsService.ts's
      // submitLeadForm, never user-entered directly (same "computed, not
      // user-edited" posture as Quote.total_amount). "original_" is set
      // once, the first time this contact is ever identified/created, and
      // never overwritten again; "latest_" updates on every later touch -
      // same first-touch/last-touch distinction most marketing attribution
      // tools draw. See docs/ARCHITECTURE.md -> "UTM/source attribution on
      // Contacts".
      { name: "original_utm_source", label: "Original source", fieldType: "TEXT", group: "Attribution" },
      { name: "latest_utm_source", label: "Latest source", fieldType: "TEXT", group: "Attribution" },
    ],
  },
  {
    name: "company",
    label: "Company",
    pluralLabel: "Companies",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Company information", isPinned: true },
      { name: "domain", label: "Domain", fieldType: "TEXT", isUnique: true, group: "Company information" },
      // Company owner (added 2026-12-11) - same HubSpot-parity "owner"
      // property as Contact.owner_id above.
      { name: "owner_id", label: "Company owner", fieldType: "USER", group: "Company information", isPinned: true },
      // HubSpot-parity default Company properties (added 2026-12-07) - plain
      // TEXT/NUMBER/URL properties, no new fieldType or per-object-type
      // branching. `annual_revenue` is NUMBER rather than a dedicated
      // currency type since there is no FieldType.CURRENCY in this model
      // (see FieldType in schema.prisma) - same NUMBER type Deal.amount uses.
      { name: "industry", label: "Industry", fieldType: "TEXT", group: "Company information" },
      { name: "number_of_employees", label: "Number of employees", fieldType: "NUMBER", group: "Company information" },
      { name: "annual_revenue", label: "Annual revenue", fieldType: "NUMBER", group: "Company information" },
      { name: "city", label: "City", fieldType: "TEXT", group: "Company information" },
      { name: "country", label: "Country", fieldType: "TEXT", group: "Company information" },
      { name: "website", label: "Website", fieldType: "URL", group: "Company information" },
      // Target Accounts / ABM (added 2026-12-04) - plain properties, no new
      // object type or schema needed. targetAccountsService.ts reads these
      // directly; toggled from TargetAccounts.tsx via the ordinary generic
      // PATCH /records/company/:id route, same as any other property. See
      // docs/ARCHITECTURE.md -> "Target accounts (ABM)".
      { name: "is_target_account", label: "Target account", fieldType: "BOOLEAN", group: "Target accounts", isPinned: true },
      {
        name: "target_account_tier",
        label: "Target account tier",
        fieldType: "ENUM",
        options: { choices: ["Tier 1", "Tier 2", "Tier 3"] },
        group: "Target accounts",
      },
    ],
  },
  {
    name: "deal",
    label: "Deal",
    pluralLabel: "Deals",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Deal information", isPinned: true },
      { name: "amount", label: "Amount", fieldType: "NUMBER", group: "Deal information", isPinned: true },
      { name: "close_date", label: "Close date", fieldType: "DATE", group: "Deal information", isPinned: true },
      // Deal owner (added 2026-12-11) - same HubSpot-parity "owner"
      // property as Contact.owner_id above.
      { name: "owner_id", label: "Deal owner", fieldType: "USER", group: "Deal information", isPinned: true },
      // HubSpot-parity default Deal properties (added 2026-12-07).
      // `forecast_amount` is the same NUMBER type as `amount` (no
      // FieldType.CURRENCY exists here - see note on Company.annual_revenue
      // above).
      {
        name: "deal_type",
        label: "Deal type",
        fieldType: "ENUM",
        options: { choices: ["new_business", "existing_business"] },
        group: "Deal information",
      },
      {
        name: "priority",
        label: "Priority",
        fieldType: "ENUM",
        options: { choices: ["low", "medium", "high"] },
        group: "Deal information",
      },
      { name: "forecast_amount", label: "Forecast amount", fieldType: "NUMBER", group: "Deal information" },
      // Forecast category (added 2026-12-11) - HubSpot-parity rep-set
      // picklist distinct from stage `probability`: a rep can mark a deal
      // "Commit" even if its stage's weighted probability is lower, to flag
      // deals they're personally confident will close. Manual-only for this
      // first pass (no auto-set-on-stage-change hook - see
      // pipelinesService.ts's getForecastByCategoryReport doc comment).
      // Unset deals are their own "Not set" bucket in that report rather
      // than being guessed into one of the four - same "skip, don't guess"
      // posture as the rest of this codebase.
      {
        name: "forecast_category",
        label: "Forecast category",
        fieldType: "ENUM",
        options: { choices: ["pipeline", "best_case", "most_likely", "commit"] },
        group: "Deal information",
      },
      // Multi-currency (added 2026-12-10) - which currency `amount`/
      // `forecast_amount` are actually in. A plain TEXT currency code
      // (e.g. "EUR"), not a new FieldType - same convention price_book's
      // own `currency` property already uses. Unset means "the tenant's
      // implicit single currency" (currenciesService.ts's convertToBase
      // treats that as already-base, a no-op) - every deal created before
      // this feature, or by a tenant that never configures currencies at
      // all, keeps behaving exactly as before.
      { name: "currency", label: "Currency", fieldType: "TEXT", group: "Deal information", isPinned: true },
      // Recurring revenue / MRR tracking (added 2026-12-11, HubSpot Sales
      // Hub Enterprise parity) - distinct from one-off `amount`: a deal
      // selling a subscription sets `recurring_revenue_amount` to its
      // per-month value, which pipelinesService.ts's getMrrByMonthReport
      // treats as active (counted toward MRR) every month from this
      // deal's `close_date` onward, until `recurring_revenue_inactive_date`
      // if the subscription is later cancelled/downgraded to zero - same
      // "skip, don't guess" posture as forecast_category above: only
      // closed-won deals with an amount actually set count toward any
      // month.
      { name: "recurring_revenue_amount", label: "Recurring revenue amount", fieldType: "NUMBER", group: "Deal information" },
      {
        name: "recurring_revenue_type",
        label: "Recurring revenue type",
        fieldType: "ENUM",
        options: { choices: ["new_business", "expansion", "renewal"] },
        group: "Deal information",
      },
      {
        name: "recurring_revenue_inactive_date",
        label: "Recurring revenue inactive date",
        fieldType: "DATE",
        group: "Deal information",
      },
    ],
  },
  {
    // Deal splits (added 2026-12-10, see modules/deals/dealSplitsService.ts)
    // - its own object type rather than a list-valued field on Deal, same
    // "a list needs an association, not a property" reasoning as
    // quote_line_item above. Associated to its deal via label "split_of".
    // `percent` is what a rep actually sets; `amount` is a server-computed
    // snapshot (percent/100 * deal.amount) kept in sync by dealSplitsService
    // whenever a split is added/edited/removed, or on demand via its
    // "Recalculate" action - there's no live/calculated-property concept
    // that can reach across records (CALCULATION properties only read their
    // own record, see calculatedProperties.ts), so `amount` can go stale if
    // a deal's own `amount` is later edited directly without that action.
    name: "deal_split",
    label: "Deal split",
    pluralLabel: "Deal splits",
    properties: [
      { name: "rep_user_id", label: "Rep", fieldType: "USER", isRequired: true, group: "Split", isPinned: true },
      { name: "percent", label: "Percent", fieldType: "NUMBER", isRequired: true, group: "Split", isPinned: true },
      { name: "amount", label: "Amount", fieldType: "NUMBER", group: "Split", isPinned: true },
    ],
  },
  {
    name: "meeting",
    label: "Meeting",
    pluralLabel: "Meetings",
    properties: [
      { name: "title", label: "Title", fieldType: "TEXT", isRequired: true, group: "Meeting details", isPinned: true },
      { name: "start_time", label: "Start time", fieldType: "DATETIME", isRequired: true, group: "Meeting details", isPinned: true },
      { name: "end_time", label: "End time", fieldType: "DATETIME", group: "Meeting details", isPinned: true },
      { name: "location_url", label: "Location / link", fieldType: "URL", group: "Meeting details" },
      // Stamped by bookSlot() in bookingPagesService.ts - which host (User
      // id) actually got this meeting and which BookingPage it came from,
      // so pickRotationHost can count each host's existing load.
      { name: "host_user_id", label: "Host user ID", fieldType: "TEXT", group: "Booking" },
      { name: "booking_page_id", label: "Booking page ID", fieldType: "TEXT", group: "Booking" },
      // Group meeting links (added 2026-12-18, see docs/ARCHITECTURE.md ->
      // "Group meeting links") - a JSON-stringified array of every host
      // User id on a group-meeting booking, set only when the booking page
      // is a group link (bookSlot() in bookingPagesService.ts); absent for
      // an ordinary single-host/rotation meeting. Same internal-bookkeeping
      // convention as host_user_id/booking_page_id above - plain TEXT, not
      // meant to be hand-edited through the generic record UI.
      { name: "attendee_user_ids", label: "Attendee user IDs (JSON)", fieldType: "TEXT", group: "Booking" },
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
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Campaign information", isPinned: true },
      {
        // Matches HubSpot's own Campaigns tool lifecycle values (added
        // 2026-12-07, see docs/ARCHITECTURE.md -> "Campaign lifecycle +
        // unified assets view") - was previously just draft/active/
        // completed, a coarser 3-state shape with no "scheduled but not
        // started yet" or "temporarily on hold" states.
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["planned", "in_progress", "active", "paused", "completed"] },
        group: "Campaign information",
        isPinned: true,
      },
      { name: "start_date", label: "Start date", fieldType: "DATE", group: "Campaign information" },
      { name: "end_date", label: "End date", fieldType: "DATE", group: "Campaign information" },
      { name: "budget", label: "Budget", fieldType: "NUMBER", group: "Campaign information", isPinned: true },
      { name: "goal", label: "Goal", fieldType: "TEXT", group: "Campaign information" },
      { name: "audience", label: "Audience", fieldType: "TEXT", group: "Campaign information" },
    ],
  },
  {
    // Marketing Events (added 2026-12-12) - HubSpot's CRM object for
    // webinars/in-person events: create an event, register contacts
    // (manually or via the "Register for marketing event" workflow
    // action, workflowEngine.ts), track per-registrant status, report
    // attendance. Same generic object-type machinery as campaign above -
    // no new infrastructure.
    name: "marketing_event",
    label: "Marketing event",
    pluralLabel: "Marketing events",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Event information", isPinned: true },
      {
        name: "event_type",
        label: "Event type",
        fieldType: "ENUM",
        options: { choices: ["webinar", "in_person", "other"] },
        group: "Event information",
        isPinned: true,
      },
      { name: "start_time", label: "Start time", fieldType: "DATETIME", group: "Event information", isPinned: true },
      { name: "end_time", label: "End time", fieldType: "DATETIME", group: "Event information" },
      { name: "url", label: "URL", fieldType: "URL", group: "Event information" },
    ],
  },
  {
    // A marketing_event's registrant list - its own object type rather
    // than a list-valued field on marketing_event, same "a list needs an
    // association, not a property" reasoning as quote_line_item/
    // deal_split above. Associated to its event via label
    // "registration_of" (marketingEventsService.ts); which CONTACT
    // registered is a plain id property, same "a single other record
    // reference" pattern as meeting.host_user_id, not a second
    // association - there's only ever one registrant per registration
    // row, so a full Association round-trip buys nothing here.
    name: "event_registration",
    label: "Event registration",
    pluralLabel: "Event registrations",
    properties: [
      { name: "contact_id", label: "Contact", fieldType: "TEXT", isRequired: true, group: "Registration", isPinned: true },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["registered", "attended", "no_show", "cancelled"] },
        isRequired: true,
        group: "Registration",
        isPinned: true,
      },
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
      { name: "subject", label: "Subject", fieldType: "TEXT", isRequired: true, group: "Ticket information", isPinned: true },
      { name: "description", label: "Description", fieldType: "TEXT", group: "Ticket information" },
      {
        name: "priority",
        label: "Priority",
        fieldType: "ENUM",
        options: { choices: ["low", "medium", "high"] },
        group: "Pipeline",
        isPinned: true,
      },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["open", "pending", "closed"] },
        group: "Pipeline",
        isPinned: true,
      },
      { name: "owner_id", label: "Owner", fieldType: "TEXT", group: "Pipeline" },
      { name: "pipeline_id", label: "Pipeline", fieldType: "TEXT", group: "Pipeline" },
      { name: "stage_id", label: "Stage", fieldType: "TEXT", group: "Pipeline" },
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
      { name: "subject", label: "Subject", fieldType: "TEXT", isRequired: true, group: "Task information", isPinned: true },
      {
        name: "task_type",
        label: "Type",
        fieldType: "ENUM",
        options: { choices: ["call", "email", "todo"] },
        group: "Task information",
      },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        options: { choices: ["not_started", "in_progress", "completed"] },
        group: "Assignment",
        isPinned: true,
      },
      {
        name: "priority",
        label: "Priority",
        fieldType: "ENUM",
        options: { choices: ["low", "medium", "high"] },
        group: "Assignment",
      },
      { name: "due_date", label: "Due date", fieldType: "DATE", group: "Task information", isPinned: true },
      { name: "assigned_to_user_id", label: "Assigned to", fieldType: "USER", group: "Assignment" },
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
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Product information", isPinned: true },
      { name: "sku", label: "SKU", fieldType: "TEXT", isUnique: true, group: "Product information", isPinned: true },
      { name: "unit_price", label: "Unit price", fieldType: "NUMBER", group: "Product information", isPinned: true },
      { name: "description", label: "Description", fieldType: "TEXT", group: "Product information" },
    ],
  },
  {
    // Reusable price lists over the product catalog above (HubSpot's
    // "price books") - different customer segments/channels/currencies can
    // see a different price for the same product without duplicating the
    // catalog itself. A quote picks one via its own price_book_id property
    // (see "quote" below); is_default marks the book priceBooksService.ts's
    // resolveEffectivePriceBookId falls back to when a quote has none
    // explicitly chosen.
    name: "price_book",
    label: "Price book",
    pluralLabel: "Price books",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Price book", isPinned: true },
      { name: "currency", label: "Currency", fieldType: "TEXT", group: "Price book", isPinned: true },
      { name: "is_default", label: "Default book", fieldType: "BOOLEAN", group: "Price book", isPinned: true },
      { name: "description", label: "Description", fieldType: "TEXT", group: "Price book" },
    ],
  },
  {
    // One row per (price_book, product) price override. price_book_id and
    // product_id are plain TEXT properties holding another record's id -
    // same "store a related record's id as a string property" pattern
    // FieldType.USER already uses for User.id - not an Association, since
    // there's no list-valued relationship here to justify one (see
    // docs/ARCHITECTURE.md -> "Core data model"). Looked up by
    // priceBooksService.ts's resolveEffectiveUnitPrice, which fetches and
    // filters in application code (properties is a JSON blob - see
    // recordsService.ts's listRecords for why that's this codebase's
    // standing convention rather than a JSON-path DB query).
    name: "price_book_entry",
    label: "Price book entry",
    pluralLabel: "Price book entries",
    properties: [
      { name: "price_book_id", label: "Price book", fieldType: "TEXT", isRequired: true, group: "Price book entry", isPinned: true },
      { name: "product_id", label: "Product", fieldType: "TEXT", isRequired: true, group: "Price book entry", isPinned: true },
      { name: "unit_price", label: "Unit price", fieldType: "NUMBER", isRequired: true, group: "Price book entry", isPinned: true },
    ],
  },
  {
    // Multi-currency (added 2026-12-10, see docs/ARCHITECTURE.md -> "Multi-
    // currency") - a tenant-defined list of currencies and their exchange
    // rate to whichever one is marked `is_base`. `rate_to_base` means
    // "multiply an amount in this currency by this to get it in the base
    // currency" (the base currency's own row has rate_to_base: 1).
    // currenciesService.ts enforces exactly one `is_base` row the same way
    // priceBooksService.ts's setDefaultPriceBook enforces exactly one
    // default price book. Starts empty for every tenant - multi-currency
    // is purely opt-in; until a tenant adds a row here, every deal/quote
    // amount is treated as implicitly one single (unspecified) currency,
    // identical to this app's behavior before this feature existed. Rates
    // are manually entered, not fetched from a live FX API - same
    // no-external-credentials constraint as Stripe/Twilio elsewhere in
    // this app; a tenant is expected to update them themselves.
    name: "currency",
    label: "Currency",
    pluralLabel: "Currencies",
    properties: [
      { name: "code", label: "Code", fieldType: "TEXT", isRequired: true, isUnique: true, group: "Currency", isPinned: true },
      { name: "name", label: "Name", fieldType: "TEXT", group: "Currency" },
      { name: "rate_to_base", label: "Rate to base", fieldType: "NUMBER", isRequired: true, group: "Currency", isPinned: true },
      { name: "is_base", label: "Base currency", fieldType: "BOOLEAN", group: "Currency", isPinned: true },
    ],
  },
  {
    // Goals / quota tracking (added 2026-12-10, see docs/ARCHITECTURE.md ->
    // "Goals") - HubSpot's per-rep target tracking (deals closed, revenue,
    // new contacts, calls logged, tasks completed) over a date range, with
    // live-computed progress (goalsService.ts), same "never a stale cached
    // counter" philosophy as rollups/forecast/lead scoring elsewhere in this
    // app. `assigned_user_id` left blank means a company-wide goal (summed
    // across every user in the tenant) rather than requiring a separate
    // Team-scoped goal type.
    name: "goal",
    label: "Goal",
    pluralLabel: "Goals",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Goal information", isPinned: true },
      {
        name: "metric",
        label: "Metric",
        fieldType: "ENUM",
        options: { choices: ["deals_closed_count", "deals_closed_revenue", "new_contacts_count", "calls_logged_count", "tasks_completed_count"] },
        isRequired: true,
        group: "Goal information",
        isPinned: true,
      },
      { name: "target_value", label: "Target", fieldType: "NUMBER", isRequired: true, group: "Goal information", isPinned: true },
      { name: "period_start", label: "Period start", fieldType: "DATE", isRequired: true, group: "Goal information", isPinned: true },
      { name: "period_end", label: "Period end", fieldType: "DATE", isRequired: true, group: "Goal information", isPinned: true },
      { name: "assigned_user_id", label: "Assigned to", fieldType: "USER", group: "Goal information", isPinned: true },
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
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Theme", isPinned: true },
      { name: "bg_color", label: "Background color", fieldType: "TEXT", group: "Theme" },
      { name: "fg_color", label: "Text color", fieldType: "TEXT", group: "Theme" },
      { name: "accent_color", label: "Accent color", fieldType: "TEXT", group: "Theme" },
      { name: "accent_fg_color", label: "Accent text color", fieldType: "TEXT", group: "Theme" },
      { name: "font_family", label: "Font", fieldType: "TEXT", group: "Theme" },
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
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Quote information", isPinned: true },
      {
        name: "status",
        label: "Status",
        fieldType: "ENUM",
        // pending_approval/approved/rejected added 2026-12-14 (see
        // docs/ARCHITECTURE.md -> "Quote/CPQ approval process") - a quote
        // only ever enters these three via requestQuoteApproval/
        // approveQuote/rejectQuote (quotesService.ts), never free-form.
        // expired added 2026-12-17 (see docs/ARCHITECTURE.md -> "Auto-
        // expiring quotes") - only ever set by processAllDueQuoteExpirations,
        // never free-form.
        options: { choices: ["draft", "pending_approval", "approved", "rejected", "sent", "accepted", "declined", "expired"] },
        group: "Quote information",
        isPinned: true,
      },
      { name: "expiration_date", label: "Expiration date", fieldType: "DATE", group: "Quote information" },
      { name: "total_amount", label: "Total amount", fieldType: "NUMBER", group: "Quote information", isPinned: true },
      // Quote approval process (added 2026-12-14) - set only by
      // requestQuoteApproval (quotesService.ts), same "USER fieldType
      // reused everywhere there's an assignee" convention as owner_id
      // above. Reusing the USER fieldType also means setting it fires the
      // existing generic notifyUserPropertyAssignments hook for free - the
      // approver gets notified with no new notification plumbing.
      { name: "approver_id", label: "Approver", fieldType: "USER", group: "Quote information" },
      // Set only by rejectQuote - the reason shown to the rep so they know
      // what to fix before resubmitting.
      { name: "approval_note", label: "Approval note", fieldType: "TEXT", group: "Quote information" },
      // Which price_book this quote's catalog line items price against -
      // same "another record's id as a plain string property" pattern as
      // price_book_entry's own price_book_id/product_id above. Left unset,
      // priceBooksService.ts falls back to the tenant's default price book
      // (if any), then to each product's own base unit_price.
      { name: "price_book_id", label: "Price book", fieldType: "TEXT", group: "Quote information" },
      // Multi-currency (added 2026-12-10) - same plain TEXT currency-code
      // property as deal.currency above. A quote's own total_amount only
      // ever sums its own line items (always one currency already), so
      // this is purely a display/picker concern here, not a conversion
      // one - unlike deal.amount, nothing ever sums total_amount across
      // multiple quotes.
      { name: "currency", label: "Currency", fieldType: "TEXT", group: "Quote information" },
      // E-signature capture (added 2026-12-02) - set only by the PUBLIC
      // accept flow (publicQuoteRoutes.ts -> quotesService.ts's
      // setQuoteStatus), never user-edited directly, same "service-owned,
      // not a free-form property" convention as total_amount above.
      { name: "signed_by_name", label: "Signed by", fieldType: "TEXT", group: "Signature" },
      { name: "signed_at", label: "Signed at", fieldType: "DATETIME", group: "Signature" },
      { name: "signature_image", label: "Signature image", fieldType: "TEXT", group: "Signature" },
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
      { name: "product_name", label: "Product", fieldType: "TEXT", isRequired: true, group: "Line item", isPinned: true },
      { name: "quantity", label: "Quantity", fieldType: "NUMBER", isRequired: true, group: "Line item" },
      { name: "unit_price", label: "Unit price", fieldType: "NUMBER", isRequired: true, group: "Line item" },
      // Discount & tax (added 2026-12-12, see docs/ARCHITECTURE.md ->
      // "Quote line-item discounts & tax") - discount_type picks how
      // discount_value is interpreted (a % of the subtotal, or a flat
      // amount); tax_rate is a percent applied AFTER the discount, same
      // order real CPQ tools use. Both optional - an unset discount_value/
      // tax_rate behaves exactly as before (quantity * unit_price).
      { name: "discount_type", label: "Discount type", fieldType: "ENUM", options: { choices: ["percent", "amount"] }, group: "Line item" },
      { name: "discount_value", label: "Discount value", fieldType: "NUMBER", group: "Line item" },
      { name: "tax_rate", label: "Tax rate (%)", fieldType: "NUMBER", group: "Line item" },
      { name: "line_total", label: "Line total", fieldType: "NUMBER", group: "Line item", isPinned: true },
      // Customer-selectable optional line items (added 2026-12-17, see
      // docs/ARCHITECTURE.md -> "Customer-selectable optional line
      // items") - a real, still-open HubSpot community ideas request
      // ("Quote options for customers to select and agree to"). false
      // (the default) is unchanged behavior - a required item the
      // customer can't remove, same as every line item before this
      // feature existed.
      { name: "is_optional", label: "Optional (customer can remove)", fieldType: "BOOLEAN", group: "Line item" },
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
      { name: "body", label: "Body", fieldType: "TEXT", isRequired: true, group: "Reply", isPinned: true },
      { name: "author_name", label: "Author name", fieldType: "TEXT", group: "Reply" },
      {
        name: "author_type",
        label: "Author type",
        fieldType: "ENUM",
        options: { choices: ["customer", "staff"] },
        group: "Reply",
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
      { name: "title", label: "Title", fieldType: "TEXT", isRequired: true, group: "Reply", isPinned: true },
      { name: "body", label: "Body", fieldType: "TEXT", isRequired: true, group: "Reply" },
    ],
  },
  {
    // Reusable email templates (added 2026-12-11) - distinct from
    // canned_reply above: a template carries its own `subject` and is
    // meant to be reused across one-off emails, blasts, and sequence
    // steps, not just pasted into a reply body. Same generic-object-type
    // trick as canned_reply (no dedicated routes, no new Prisma model) -
    // managed through /records/email_template CRUD, and its subject/body
    // run through the exact same renderTemplate() merge-field engine
    // (emailSender.ts) that sequence steps already use, with zero new
    // code there.
    name: "email_template",
    label: "Email template",
    pluralLabel: "Email templates",
    properties: [
      { name: "name", label: "Name", fieldType: "TEXT", isRequired: true, group: "Template", isPinned: true },
      { name: "subject", label: "Subject", fieldType: "TEXT", group: "Template" },
      { name: "body", label: "Body", fieldType: "TEXT", isRequired: true, group: "Template" },
      { name: "category", label: "Category", fieldType: "TEXT", group: "Template" },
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
        group: prop.group ?? null,
        isPinned: prop.isPinned ?? false,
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
