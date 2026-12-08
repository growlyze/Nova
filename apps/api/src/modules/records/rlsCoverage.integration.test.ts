import { describe, expect, it } from "vitest";
import { prisma } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";

const dbAvailable = await isDbAvailable();

/**
 * Every tenant-scoped table in schema.prisma must have a row in this list,
 * and packages/db/sql/enable-rls.sql must give it a FORCE ROW LEVEL SECURITY
 * policy - a table can exist with neither and nothing else will notice,
 * since Prisma's schema language can't express RLS and application code
 * never sees the difference until two tenants' data actually collides. This
 * exact gap happened once already: RollupDefinition, EmailSequence,
 * EmailSequenceStep, EmailSequenceEnrollment, and EmailSendLog were added to
 * the schema across two sessions without ever being added to
 * enable-rls.sql - see docs/CHANGELOG.md 2026-11-20. Update this list
 * whenever a new tenant-scoped model is added, in the same change that adds
 * it to enable-rls.sql.
 */
const EXPECTED_TENANT_SCOPED_TABLES = [
  "User",
  "ObjectTypeDefinition",
  "PropertyDefinition",
  "CrmRecord",
  "AssociationDefinition",
  "Association",
  "PropertyUniqueValue",
  "Pipeline",
  "PipelineStage",
  "WorkflowDefinition",
  "WorkflowAction",
  "AuditLog",
  "RollupDefinition",
  "EmailSequence",
  "EmailSequenceStep",
  "EmailSequenceEnrollment",
  "EmailSendLog",
  "AssistantMessage",
  "LandingPage",
  "CalendarConnection",
  "Subscription",
  "ApiToken",
  "WebhookSubscription",
  "WebhookDeliveryLog",
  "IncomingWebhookEndpoint",
  "PermissionSet",
  "Team",
  "TeamMembership",
  "List",
  "ListMembership",
  "SavedReport",
  "LeadForm",
  "BookingPage",
  "ObjectPermission",
  "Conversation",
  "ConversationMessage",
  "ScoringRule",
  "KnowledgeBaseArticle",
  "SlaRule",
  "TicketAssignmentRule",
  "Survey",
  "SurveyResponse",
  "EmailBlast",
  "PageView",
  "PageAbTest",
  "Dashboard",
  "Playbook",
  "BlogPost",
  "FieldPermission",
  "EmailSuppression",
  "CustomReport",
  "AdAccountConnection",
  "SocialAccountConnection",
  "SocialPost",
  "TwilioConnection",
  "CallActivity",
  "SmsMessage",
  "SmsOptOut",
  "SalesDocument",
  "DocumentView",
  "Video",
  "VideoView",
  "CustomTable",
  "CustomTableRow",
  "RecordSidebarPreference",
];

describe.skipIf(!dbAvailable)("row-level security coverage", () => {
  it("every tenant-scoped table has forced RLS and a tenant_isolation policy", async () => {
    const rows = await prisma.$queryRaw<
      { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relname = ANY(${EXPECTED_TENANT_SCOPED_TABLES})`;

    const byName = new Map(rows.map((r) => [r.relname, r]));
    const missing: string[] = [];
    const notForced: string[] = [];

    for (const table of EXPECTED_TENANT_SCOPED_TABLES) {
      const row = byName.get(table);
      if (!row) {
        missing.push(table);
        continue;
      }
      if (!row.relrowsecurity || !row.relforcerowsecurity) notForced.push(table);
    }

    expect(missing, "tables not found in the database at all").toEqual([]);
    expect(notForced, "tables missing ENABLE/FORCE ROW LEVEL SECURITY").toEqual([]);

    const policies = await prisma.$queryRaw<
      { tablename: string }[]
    >`SELECT tablename FROM pg_policies WHERE policyname = 'tenant_isolation' AND tablename = ANY(${EXPECTED_TENANT_SCOPED_TABLES})`;
    const withPolicy = new Set(policies.map((p) => p.tablename));
    const noPolicy = EXPECTED_TENANT_SCOPED_TABLES.filter((t) => !withPolicy.has(t));

    expect(noPolicy, "tables missing a tenant_isolation policy").toEqual([]);
  });
});
