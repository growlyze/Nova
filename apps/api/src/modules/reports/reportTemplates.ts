import type { ChartType, RollupAggregate } from "@prisma/client";

/**
 * Pre-built report/dashboard templates (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Pre-built report/dashboard templates") -
 * HubSpot's own reporting library lets you one-click add a known-good
 * report ("Deals by stage", "Tickets by status", ...) instead of always
 * configuring a custom report from a blank form. This is a fixed,
 * hand-picked list of CustomReport "recipes" (same shape
 * createCustomReport already accepts) referencing only properties every
 * tenant actually has by default (seedDefaults.ts) - no new rendering
 * path, no new report engine, just a one-click shortcut to
 * createCustomReport with a pre-filled config. Plain code constants, not
 * DB rows - a template is a fixed starting point, not something a tenant
 * customizes (same posture as pageGoals.ts's STARTER_BLOCKS_BY_GOAL).
 */
export interface ReportTemplate {
  key: string;
  label: string;
  description: string;
  objectTypeName: string;
  groupByProperty: string;
  aggregate: RollupAggregate;
  valueProperty?: string;
  chartType: ChartType;
}

export const REPORT_TEMPLATES: ReportTemplate[] = [
  {
    key: "contacts_by_lifecycle_stage",
    label: "Contacts by lifecycle stage",
    description: "How many contacts are at each stage of your funnel.",
    objectTypeName: "contact",
    groupByProperty: "lifecycle_stage",
    aggregate: "COUNT",
    chartType: "PIE",
  },
  {
    key: "contacts_by_lead_status",
    label: "Contacts by lead status",
    description: "Where your leads stand - new, open, connected, unqualified, and so on.",
    objectTypeName: "contact",
    groupByProperty: "lead_status",
    aggregate: "COUNT",
    chartType: "BAR",
  },
  {
    key: "companies_by_industry",
    label: "Companies by industry",
    description: "A breakdown of your companies by industry.",
    objectTypeName: "company",
    groupByProperty: "industry",
    aggregate: "COUNT",
    chartType: "BAR",
  },
  {
    key: "deals_by_priority",
    label: "Deals by priority",
    description: "Open deal volume by priority.",
    objectTypeName: "deal",
    groupByProperty: "priority",
    aggregate: "COUNT",
    chartType: "BAR",
  },
  {
    key: "deals_by_type",
    label: "Deals by type",
    description: "New business vs. existing business, by deal count.",
    objectTypeName: "deal",
    groupByProperty: "deal_type",
    aggregate: "COUNT",
    chartType: "PIE",
  },
  {
    key: "pipeline_value_by_deal_type",
    label: "Pipeline value by deal type",
    description: "Total deal amount, new business vs. existing business.",
    objectTypeName: "deal",
    groupByProperty: "deal_type",
    aggregate: "SUM",
    valueProperty: "amount",
    chartType: "BAR",
  },
  {
    key: "tickets_by_status",
    label: "Tickets by status",
    description: "How many open tickets are in each stage.",
    objectTypeName: "ticket",
    groupByProperty: "status",
    aggregate: "COUNT",
    chartType: "PIE",
  },
  {
    key: "tickets_by_priority",
    label: "Tickets by priority",
    description: "Ticket volume by priority, so you can spot a backlog of urgent ones.",
    objectTypeName: "ticket",
    groupByProperty: "priority",
    aggregate: "COUNT",
    chartType: "BAR",
  },
  {
    key: "tasks_by_status",
    label: "Tasks by status",
    description: "How much work is still not started vs. in progress vs. done.",
    objectTypeName: "task",
    groupByProperty: "status",
    aggregate: "COUNT",
    chartType: "BAR",
  },
];

export function getReportTemplate(key: string): ReportTemplate | undefined {
  return REPORT_TEMPLATES.find((t) => t.key === key);
}
