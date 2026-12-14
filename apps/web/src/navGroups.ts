export interface NavItem {
  to: string;
  label: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const KNOWN_OBJECT_TYPES = new Set([
  "contact",
  "company",
  "deal",
  "ticket",
  "meeting",
  "campaign",
  "task",
  "product",
  "price_book",
  "price_book_entry",
  "currency",
  "goal",
  "quote",
  "quote_line_item",
  "canned_reply",
  "email_template",
  "marketing_event",
  "event_registration",
]);

// The AI assistant and Settings/Billing are deliberately NOT nav items here
// - the assistant is the always-visible floating widget (AssistantWidget.tsx)
// and Settings/Billing live in the persistent gear menu (AdminMenu.tsx), not
// buried as just another link in a long list.
//
// Grouping follows HubSpot's real hub split, not just "everything CRM-ish
// in one bucket" (the previous shape - see docs/CHANGELOG.md 2026-12-01):
// CRM holds only the core, shared records; Sales and Service each hold the
// tools specific to that hub (quotes/playbooks/calling/documents/videos/
// sequences are Sales Hub tools in real HubSpot, not generic CRM; feedback
// surveys and the knowledge base are Service Hub tools, not Marketing).
export const BASE_GROUPS: NavGroup[] = [
  {
    label: "CRM",
    items: [
      { to: "/my-tasks", label: "My tasks" },
      { to: "/objects/contact", label: "Contacts" },
      { to: "/objects/company", label: "Companies" },
      { to: "/deals", label: "Deals" },
      { to: "/objects/ticket", label: "Tickets" },
      { to: "/conversations", label: "Conversations" },
      { to: "/chatflows", label: "Chatflows" },
      { to: "/objects/meeting", label: "Meetings" },
      { to: "/objects/task", label: "Tasks" },
    ],
  },
  {
    label: "Marketing",
    items: [
      { to: "/objects/campaign", label: "Campaigns" },
      { to: "/marketing-events", label: "Marketing events" },
      { to: "/pages", label: "Pages" },
      { to: "/blog", label: "Blog" },
      { to: "/custom-tables", label: "Custom tables" },
      { to: "/ab-tests", label: "A/B tests" },
      { to: "/forms", label: "Forms" },
      { to: "/ctas", label: "Calls-to-action" },
      { to: "/email-blasts", label: "Email blasts" },
      { to: "/email-templates", label: "Email templates" },
      { to: "/social-posts", label: "Social posts" },
      { to: "/lists", label: "Lists" },
      { to: "/tracking", label: "Website tracking" },
    ],
  },
  {
    label: "Sales",
    items: [
      { to: "/objects/product", label: "Products" },
      { to: "/price-books", label: "Price books" },
      { to: "/currencies", label: "Currencies" },
      { to: "/target-accounts", label: "Target accounts" },
      { to: "/quotes", label: "Quotes" },
      { to: "/lead-scoring", label: "Lead scoring" },
      { to: "/playbooks", label: "Playbooks" },
      { to: "/calling", label: "Calling" },
      { to: "/power-dialer", label: "Power dialer" },
      { to: "/sales-documents", label: "Documents" },
      { to: "/videos", label: "Videos" },
      { to: "/automation/sequences", label: "Sequences" },
    ],
  },
  {
    label: "Service",
    items: [
      { to: "/knowledge-base", label: "Knowledge base" },
      { to: "/help-desk", label: "Help desk" },
      { to: "/sla-rules", label: "SLA automation" },
      { to: "/surveys", label: "Surveys" },
    ],
  },
  {
    label: "Automation",
    items: [{ to: "/automation/workflows", label: "Workflows" }],
  },
  {
    label: "Reporting",
    items: [
      { to: "/reports", label: "Reports" },
      { to: "/custom-reports", label: "Custom reports" },
      { to: "/dashboards", label: "Dashboards" },
      { to: "/goals", label: "Goals" },
    ],
  },
  {
    label: "Tools",
    items: [
      { to: "/calendar", label: "Calendar" },
      { to: "/booking-pages", label: "Booking pages" },
      { to: "/marketplace", label: "App marketplace" },
      { to: "/automation-platforms", label: "Zapier / Make / n8n" },
      { to: "/data-quality", label: "Data quality" },
    ],
  },
];
