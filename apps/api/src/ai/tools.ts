import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { withTenant } from "@nova/db";
import type { SessionClaims } from "../lib/auth.js";
import { resolveRecordViewer } from "../lib/recordViewer.js";
import { assertFieldsEditable, assertObjectAction, getViewFieldRules, redactProperties } from "../lib/roles.js";
import { createObjectType, getObjectTypeByName, listObjectTypes } from "../modules/objectTypes/objectTypesService.js";
import { createProperty, enablePropertyUniqueness } from "../modules/properties/propertiesService.js";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from "../modules/records/recordsService.js";
import { createAssociation } from "../modules/associations/associationsService.js";
import { addWorkflowAction, createWorkflow, listWorkflows, setWorkflowActive } from "../modules/workflows/workflowsService.js";
import { createPipeline, addStage, getForecastReport, getPipelineReport, listPipelines, moveRecordToStage } from "../modules/pipelines/pipelinesService.js";
import { createRollupDefinition } from "../modules/rollups/rollupsService.js";
import { sendEmail } from "../modules/email/emailSender.js";
import { addSequenceStep, createSequence, enrollRecord, listSequences, setSequenceActive } from "../modules/email/sequencesService.js";
import { getOverview, getPropertyBreakdown } from "../modules/reports/reportsService.js";
import { createPage, getPage, getPageAnalytics, listPages, setPageStatus, updatePageBlocks, updatePageMeta, updatePageTheme } from "../modules/pages/pagesService.js";
import { createAbTest, getAbTestResults, listAbTests } from "../modules/pages/abTestsService.js";
import { createLeadForm, listLeadForms } from "../modules/forms/leadFormsService.js";
import { findPotentialDuplicates, mergeRecords } from "../modules/records/dedupService.js";
import { checkAvailability, createEvent, listUpcomingEvents } from "../modules/calendar/calendarService.js";
import { createBookingPage, listBookingPages } from "../modules/meetings/bookingPagesService.js";
import { addAgentMessage, listConversations, listMessages } from "../modules/conversations/conversationsService.js";
import { addLineItem, getQuoteWithLineItems, removeLineItem } from "../modules/quotes/quotesService.js";
import { createScoringRule, getLeadScores } from "../modules/scoring/scoringService.js";
import { createArticle, listArticles, setArticleStatus, updateArticle } from "../modules/knowledgeBase/knowledgeBaseService.js";
import { createSlaRule, listSlaRules } from "../modules/sla/slaService.js";
import { createSurvey, getSurveyResults, listSurveys, updateSurveyQuestions } from "../modules/surveys/surveysService.js";
import { createEmailBlast, listEmailBlasts, sendEmailBlast } from "../modules/emailBlasts/emailBlastsService.js";
import { addToStaticList, createList, getListRecords, listLists, removeFromStaticList } from "../modules/lists/listsService.js";
import { getCampaignAttribution } from "../modules/reports/reportsService.js";
import { createSavedReport, getSavedReportResult, listSavedReports } from "../modules/reports/savedReportsService.js";
import { createDashboard, getDashboardResult, listDashboards, setDashboardTiles } from "../modules/dashboards/dashboardsService.js";
import { createPlaybook, listPlaybooks } from "../modules/playbooks/playbooksService.js";
import { createBlogPost, setBlogPostStatus, updateBlogPostBlocks } from "../modules/blog/blogService.js";
import { createSocialPost, listSocialPosts, scheduleSocialPost } from "../modules/social/socialPostsService.js";
import { listCallActivities, placeCall } from "../modules/calling/callingService.js";
import { createSalesDocument, getSalesDocumentAnalytics, listSalesDocuments } from "../modules/salesDocuments/salesDocumentsService.js";
import { createVideo, getVideoAnalytics, listVideos } from "../modules/videos/videosService.js";
import { createCustomReport, getCustomReportResult, listCustomReports } from "../modules/reports/customReportsService.js";
import { getMultiTouchAttribution } from "../modules/reports/reportsService.js";

const FieldTypeEnum = z.enum([
  "TEXT",
  "NUMBER",
  "BOOLEAN",
  "DATE",
  "DATETIME",
  "ENUM",
  "EMAIL",
  "PHONE",
  "URL",
]);

/** Runs a service call and turns a thrown domain error into a tool result
 * the model can read and react to, instead of crashing the agent loop. */
async function safely<T>(fn: () => Promise<T>): Promise<string> {
  try {
    return JSON.stringify(await fn());
  } catch (err) {
    return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Every tool here is a thin wrapper around the exact same service functions
 * the REST routes call - the AI assistant has no separate, looser write path.
 * Every write it makes lands in AuditLog with actorType "AI" (see
 * docs/ARCHITECTURE.md -> "The AI assistant calls the same internal API").
 */
export function buildAssistantTools(session: SessionClaims, actorId: string) {
  const actorType = "AI" as const;

  return [
    betaZodTool({
      name: "list_object_types",
      description:
        "List every object type (built-in and custom) this tenant has, including their property definitions. Call this before creating or updating records so you know what properties exist.",
      inputSchema: z.object({}),
      run: async () =>
        safely(() => withTenant(session.tenantId, (db) => listObjectTypes(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_object_type",
      description: "Create a new custom object type (e.g. 'project', 'ticket').",
      inputSchema: z.object({
        name: z.string().regex(/^[a-z][a-z0-9_]*$/).describe("machine name, lowercase snake_case"),
        label: z.string(),
        pluralLabel: z.string(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createObjectType(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "create_property",
      description:
        "Create a new custom property on an object type. Set isUnique only if the user explicitly wants uniqueness enforced.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        name: z.string().regex(/^[a-z][a-z0-9_]*$/).describe("machine name, lowercase snake_case"),
        label: z.string(),
        fieldType: FieldTypeEnum,
        isUnique: z.boolean().optional(),
        isRequired: z.boolean().optional(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const objectType = await getObjectTypeByName(db, session.tenantId, input.objectTypeName);
            return createProperty(db, { tenantId: session.tenantId, objectTypeId: objectType.id, ...input });
          }),
        ),
    }),

    betaZodTool({
      name: "enable_property_unique",
      description:
        "Retrofit a uniqueness constraint onto an EXISTING property. Fails with a list of conflicting values if duplicates already exist - report those to the user instead of retrying blindly.",
      inputSchema: z.object({ objectTypeName: z.string(), propertyName: z.string() }),
      run: async (input) =>
        safely(async () => {
          await withTenant(session.tenantId, async (db) => {
            const objectType = await getObjectTypeByName(db, session.tenantId, input.objectTypeName);
            await enablePropertyUniqueness(db, session.tenantId, objectType.id, input.propertyName);
          });
          return { ok: true };
        }),
    }),

    betaZodTool({
      name: "create_record",
      description:
        "Create a record of a given object type (e.g. a contact, company, deal, or custom object). `properties` keys must match existing property machine names - call list_object_types first if unsure.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        properties: z.record(z.string(), z.unknown()),
        primaryLabel: z.string().optional(),
        visibleTeamId: z.string().uuid().optional().describe("restrict visibility to one team - omit to leave visible to everyone"),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const objectType = await getObjectTypeByName(db, session.tenantId, input.objectTypeName);
            await assertObjectAction(db, { tenantId: session.tenantId, userId: session.userId, role: session.role, objectTypeId: objectType.id, action: "create" });
            await assertFieldsEditable(db, { userId: session.userId, role: session.role, objectTypeId: objectType.id, properties: input.properties });
            return createRecord(db, {
              tenantId: session.tenantId,
              objectTypeId: objectType.id,
              properties: input.properties,
              primaryLabel: input.primaryLabel,
              visibleTeamId: input.visibleTeamId,
              actorType,
              actorId,
            });
          }),
        ),
    }),

    betaZodTool({
      name: "list_records",
      description:
        "List records of a given object type, most recently created first. Use this to answer questions about existing data (e.g. 'show me all contacts', 'what deals do we have') instead of guessing - never claim a record's current values from memory of an earlier turn without checking.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        take: z.number().int().min(1).max(100).optional().describe("defaults to 50"),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const [objectType, viewer] = await Promise.all([
              getObjectTypeByName(db, session.tenantId, input.objectTypeName),
              resolveRecordViewer(db, session),
            ]);
            await assertObjectAction(db, { tenantId: session.tenantId, userId: session.userId, role: session.role, objectTypeId: objectType.id, action: "view" });
            const records = await listRecords(db, { tenantId: session.tenantId, objectTypeId: objectType.id, viewer, take: input.take });
            const rules = await getViewFieldRules(db, { userId: session.userId, role: session.role, objectTypeId: objectType.id, isTokenSession: false });
            if (!rules) return records;
            return records.map((r) => ({ ...r, properties: redactProperties(r.properties as Record<string, unknown>, rules) }));
          }),
        ),
    }),

    betaZodTool({
      name: "get_record",
      description: "Look up a single record's current properties by its id.",
      inputSchema: z.object({ recordId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            const record = await getRecord(db, session.tenantId, input.recordId, viewer);
            await assertObjectAction(db, { tenantId: session.tenantId, userId: session.userId, role: session.role, objectTypeId: record.objectTypeId, action: "view" });
            const rules = await getViewFieldRules(db, { userId: session.userId, role: session.role, objectTypeId: record.objectTypeId, isTokenSession: false });
            if (!rules) return record;
            return { ...record, properties: redactProperties(record.properties as Record<string, unknown>, rules) };
          }),
        ),
    }),

    betaZodTool({
      name: "update_record",
      description: "Update one or more properties on an existing record by id.",
      inputSchema: z.object({
        recordId: z.string().uuid(),
        properties: z.record(z.string(), z.unknown()),
        visibleTeamId: z
          .string()
          .uuid()
          .nullable()
          .optional()
          .describe("restrict visibility to one team, or null to clear an existing restriction - omit to leave unchanged"),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const existing = await db.crmRecord.findFirstOrThrow({ where: { id: input.recordId, tenantId: session.tenantId } });
            await assertObjectAction(db, {
              tenantId: session.tenantId,
              userId: session.userId,
              role: session.role,
              objectTypeId: existing.objectTypeId,
              action: "edit",
              record: { properties: existing.properties as Record<string, unknown>, visibleTeamId: existing.visibleTeamId },
            });
            await assertFieldsEditable(db, {
              userId: session.userId,
              role: session.role,
              objectTypeId: existing.objectTypeId,
              properties: input.properties,
            });
            return updateRecord(db, {
              tenantId: session.tenantId,
              recordId: input.recordId,
              properties: input.properties,
              visibleTeamId: input.visibleTeamId,
              actorType,
              actorId,
            });
          }),
        ),
    }),

    betaZodTool({
      name: "delete_record",
      description:
        "Permanently delete a record by id - irreversible, cascades its associations away. Confirm with the user which exact record before calling this; never delete based on an ambiguous match.",
      inputSchema: z.object({ recordId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const existing = await db.crmRecord.findFirstOrThrow({ where: { id: input.recordId, tenantId: session.tenantId } });
            const viewer = await resolveRecordViewer(db, session);
            await getRecord(db, session.tenantId, input.recordId, viewer); // visibility-gated
            await assertObjectAction(db, {
              tenantId: session.tenantId,
              userId: session.userId,
              role: session.role,
              objectTypeId: existing.objectTypeId,
              action: "delete",
              record: { properties: existing.properties as Record<string, unknown>, visibleTeamId: existing.visibleTeamId },
            });
            await deleteRecord(db, { tenantId: session.tenantId, recordId: input.recordId, actorType, actorId });
            return { deleted: true };
          }),
        ),
    }),

    betaZodTool({
      name: "create_association",
      description:
        "Associate two records under an explicit label (e.g. 'primary_contact'). Always pass the label the user means - never assume 'link everything'.",
      inputSchema: z.object({
        fromRecordId: z.string().uuid(),
        toRecordId: z.string().uuid(),
        fromObjectType: z.string(),
        toObjectType: z.string(),
        label: z.string(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            createAssociation(db, { tenantId: session.tenantId, ...input, actorType, actorId }),
          ),
        ),
    }),

    betaZodTool({
      name: "create_workflow",
      description:
        "Create a workflow automation, inactive by default. Add at least one action with add_workflow_action, then activate it with activate_workflow once you've confirmed the scope with the user.",
      inputSchema: z.object({
        name: z.string(),
        triggerObjectType: z.string().describe("object type machine name this workflow listens on"),
        triggerEvent: z.enum(["record_created", "property_changed", "association_created"]),
        triggerConfig: z
          .object({ propertyName: z.string().optional(), toValue: z.unknown().optional() })
          .optional()
          .describe("for property_changed: which property, and optionally the exact value it must change to"),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createWorkflow(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "add_workflow_action",
      description:
        "Add an action to a workflow. scopeConfig.target MUST be 'self' (acts on the record that fired the trigger) or 'associated' with an explicit label naming which associated record(s) to act on - never a blanket 'all associated records'. Six action types execute: update_property ({propertyName, value}), create_record ({objectTypeName, properties} - scopeConfig 'associated' also links the new record back under that label), create_association ({toRecordId, toObjectType, label} - fixed target, scope picks the source side), send_email ({subject, body} - supports {{property}} templating, requires the target record to have an 'email' property, requires SMTP to be configured), call_webhook ({url, extraPayload?} - POSTs {objectType, recordId, properties, ...extraPayload} as JSON to a tenant-chosen URL; internal/private/cloud-metadata URLs are rejected), run_code ({code, timeoutMs?} - runs JS in a locked-down sandbox (isolated-vm: no network, no filesystem, no require/process access, hard memory+time limits) with a `properties` global holding the record's current properties; the code's final expression, if a plain object, is applied as property updates - e.g. `({ full_name: properties.first_name + ' ' + properties.last_name })`). Optional 'condition' (if/then gate): the action is skipped (not an error) when the triggering record's CURRENT properties don't match {property, operator, value?} - operators: equals/not_equals/contains/is_empty/is_not_empty/greater_than/less_than. Omit it to run unconditionally.",
      inputSchema: z.object({
        workflowId: z.string().uuid(),
        actionType: z.enum(["update_property", "create_record", "create_association", "send_email", "call_webhook", "run_code"]),
        config: z.record(z.string(), z.unknown()),
        scopeConfig: z.object({ target: z.enum(["self", "associated"]), label: z.string().optional() }),
        condition: z
          .object({
            property: z.string(),
            operator: z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"]),
            value: z.unknown().optional(),
          })
          .optional(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => addWorkflowAction(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "activate_workflow",
      description: "Activate or deactivate a workflow. Confirm the trigger and scope with the user before activating.",
      inputSchema: z.object({ workflowId: z.string().uuid(), isActive: z.boolean() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => setWorkflowActive(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "list_workflows",
      description: "List every workflow and its actions for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listWorkflows(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_pipeline",
      description: "Create a pipeline for an object type (usually 'deal'). Add stages afterward with add_pipeline_stage.",
      inputSchema: z.object({ objectTypeName: z.string(), name: z.string(), isDefault: z.boolean().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createPipeline(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "add_pipeline_stage",
      description: "Add a stage to a pipeline, in order.",
      inputSchema: z.object({
        pipelineId: z.string().uuid(),
        name: z.string(),
        order: z.number().int().min(0),
        probability: z.number().min(0).max(1).optional(),
        isClosedWon: z.boolean().optional(),
        isClosedLost: z.boolean().optional(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => addStage(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "list_pipelines",
      description: "List pipelines and their stages, optionally filtered by object type.",
      inputSchema: z.object({ objectTypeName: z.string().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => listPipelines(db, session.tenantId, input.objectTypeName))),
    }),

    betaZodTool({
      name: "get_pipeline_report",
      description:
        "Live report on a pipeline: per-stage record count, summed value of a numeric property (defaults to 'amount'), and that sum weighted by each stage's probability - use this to answer questions like 'what's my pipeline worth' or 'how many deals are in each stage'.",
      inputSchema: z.object({ pipelineId: z.string().uuid(), valueProperty: z.string().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getPipelineReport(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "get_forecast_report",
      description:
        "Deal forecast for a pipeline: projected revenue by month of close_date, weighted by stage probability (closed-won counts at full value, closed-lost is excluded). Use this for 'what's our forecast for next quarter' type questions.",
      inputSchema: z.object({ pipelineId: z.string().uuid(), valueProperty: z.string().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getForecastReport(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "move_record_to_stage",
      description: "Move a record (e.g. a deal) to a different pipeline stage.",
      inputSchema: z.object({ objectTypeName: z.string(), recordId: z.string().uuid(), stageId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => moveRecordToStage(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "create_rollup",
      description:
        "Create a live-computed rollup property on an object type, aggregating associated records (e.g. 'count of open deals' on a company). COUNT needs no sourcePropertyName; SUM/AVG/MIN/MAX require one.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        name: z.string().regex(/^[a-z][a-z0-9_]*$/),
        label: z.string(),
        associationLabel: z.string(),
        targetObjectType: z.string(),
        aggregate: z.enum(["COUNT", "SUM", "AVG", "MIN", "MAX"]),
        sourcePropertyName: z.string().optional(),
        filterPropertyName: z.string().optional(),
        filterValue: z.unknown().optional(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const objectType = await getObjectTypeByName(db, session.tenantId, input.objectTypeName);
            return createRollupDefinition(db, { tenantId: session.tenantId, objectTypeId: objectType.id, ...input });
          }),
        ),
    }),

    betaZodTool({
      name: "send_email",
      description:
        "Send a single email immediately, outside of any sequence. Requires SMTP to be configured - if it returns an error about email not being configured, tell the user it needs SMTP_HOST/SMTP_USER/SMTP_PASS/SMTP_FROM set.",
      inputSchema: z.object({ toAddress: z.string().email(), subject: z.string(), body: z.string() }),
      run: async (input) =>
        safely(async () => {
          await withTenant(session.tenantId, (db) => sendEmail(db, { tenantId: session.tenantId, ...input }));
          return { ok: true };
        }),
    }),

    betaZodTool({
      name: "create_sequence",
      description: "Create an email sequence for an object type (e.g. 'contact'), inactive by default. Add steps with add_sequence_step, then activate_sequence.",
      inputSchema: z.object({ name: z.string(), objectType: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createSequence(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "add_sequence_step",
      description:
        'Add a step (one email) to a sequence, appended in order. subject/body support {{property_name}} placeholders filled from the enrolled record\'s properties (e.g. "Hi {{first_name}}"). delayHours is hours after the previous step (or enrollment) before this one sends.',
      inputSchema: z.object({ sequenceId: z.string().uuid(), subject: z.string(), body: z.string(), delayHours: z.number().int().min(0).optional() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) => addSequenceStep(db, { tenantId: session.tenantId, stepType: "EMAIL", ...input })),
        ),
    }),

    betaZodTool({
      name: "activate_sequence",
      description: "Activate or deactivate a sequence. Records can only be enrolled while active.",
      inputSchema: z.object({ sequenceId: z.string().uuid(), isActive: z.boolean() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => setSequenceActive(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "enroll_record_in_sequence",
      description: "Enroll a record (e.g. a contact) into an active sequence. The record must have an \"email\" property.",
      inputSchema: z.object({ sequenceId: z.string().uuid(), recordId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => enrollRecord(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "list_sequences",
      description: "List every email sequence and its steps for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listSequences(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_report_overview",
      description:
        "Reporting dashboard: record count for every object type, plus how many were created in the last 7 and 30 days. Use this to answer 'how much data do we have' / 'what's growing'.",
      inputSchema: z.object({}),
      run: async () =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getOverview(db, session.tenantId, viewer);
          }),
        ),
    }),

    betaZodTool({
      name: "get_property_breakdown",
      description:
        "Count records of one object type grouped by the value of one property (e.g. deals by stage, tickets by priority, contacts by any custom property). Use this for 'how many X by Y' questions.",
      inputSchema: z.object({ objectTypeName: z.string(), propertyName: z.string() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getPropertyBreakdown(db, { tenantId: session.tenantId, ...input, viewer });
          }),
        ),
    }),

    betaZodTool({
      name: "list_saved_reports",
      description: "List every saved (named, reusable) report for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listSavedReports(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_saved_report",
      description:
        "Save a named property-breakdown report (object type + property) so it can be revisited later instead of re-asking for the same breakdown each time.",
      inputSchema: z.object({ name: z.string(), objectTypeName: z.string(), propertyName: z.string() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            createSavedReport(db, { tenantId: session.tenantId, createdBy: actorId, ...input }),
          ),
        ),
    }),

    betaZodTool({
      name: "get_saved_report_result",
      description: "Get the current (live-computed) breakdown result for a saved report by its id.",
      inputSchema: z.object({ reportId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getSavedReportResult(db, session.tenantId, input.reportId, viewer);
          }),
        ),
    }),

    betaZodTool({
      name: "create_page",
      description:
        "Create a new marketing/landing page, starting empty (no blocks) and in DRAFT status. slug becomes the public URL path and must be unique per tenant. Add content with update_page_blocks, then publish with set_page_status.",
      inputSchema: z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
        title: z.string(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createPage(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "update_page_blocks",
      description:
        "Replace a page's entire content with this ordered list of blocks. Block types: heading ({text, level?: 1-4}), paragraph ({text}), image ({url, alt?}), button ({text, href}), divider ({}). This replaces ALL existing blocks - include every block you want kept, not just new ones.",
      inputSchema: z.object({
        pageId: z.string().uuid(),
        blocks: z.array(
          z.union([
            z.object({ type: z.literal("heading"), text: z.string(), level: z.number().int().min(1).max(4).optional() }),
            z.object({ type: z.literal("paragraph"), text: z.string() }),
            z.object({ type: z.literal("image"), url: z.string(), alt: z.string().optional() }),
            z.object({ type: z.literal("button"), text: z.string(), href: z.string() }),
            z.object({ type: z.literal("divider") }),
          ]),
        ),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => updatePageBlocks(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "set_page_status",
      description:
        "Publish (DRAFT -> PUBLISHED, goes live at the public URL) or unpublish (PUBLISHED -> DRAFT, takes it down) a page.",
      inputSchema: z.object({ pageId: z.string().uuid(), status: z.enum(["DRAFT", "PUBLISHED"]) }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => setPageStatus(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "get_page_analytics",
      description: "Live-computed views/conversions for a published page, plus a day-by-day breakdown for the last 30 days.",
      inputSchema: z.object({ pageId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getPageAnalytics(db, session.tenantId, input.pageId))),
    }),

    betaZodTool({
      name: "update_page_meta",
      description: "Set a page's SEO meta description (<meta name=\"description\">). Pass null to clear it.",
      inputSchema: z.object({ pageId: z.string().uuid(), metaDescription: z.string().nullable() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => updatePageMeta(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "update_page_theme",
      description: "Set a page's visual theme (CSS preset): DEFAULT, DARK, BOLD, or MINIMAL.",
      inputSchema: z.object({ pageId: z.string().uuid(), theme: z.enum(["DEFAULT", "DARK", "BOLD", "MINIMAL"]) }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => updatePageTheme(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "create_ab_test",
      description:
        "Split traffic between two existing page variants at a shared public URL, with an automatically appended call-to-action button whose clicks are logged as conversions for whichever variant was shown. Create both page variants with create_page/update_page_blocks first.",
      inputSchema: z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
        name: z.string(),
        variantAPageId: z.string().uuid(),
        variantBPageId: z.string().uuid(),
        trafficSplitPercentA: z.number().int().min(0).max(100).optional(),
        ctaText: z.string(),
        ctaUrl: z.string().url(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createAbTest(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "list_ab_tests",
      description: "List every A/B test for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listAbTests(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_ab_test_results",
      description: "Live-computed views/conversions/conversion rate per variant for an A/B test.",
      inputSchema: z.object({ testId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getAbTestResults(db, session.tenantId, input.testId))),
    }),

    betaZodTool({
      name: "find_duplicate_records",
      description:
        "Find potential duplicate records of one object type by grouping on one property's (trimmed, case-insensitive) value - e.g. contacts with the same email, companies with the same name. Only returns groups with 2+ records.",
      inputSchema: z.object({ objectTypeName: z.string(), propertyName: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => findPotentialDuplicates(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "merge_records",
      description:
        "Merge duplicateRecordId into primaryRecordId (same object type) and delete the duplicate. Fills gaps only - a property value the duplicate has that the primary is missing gets copied over, the primary's existing values are kept. Associations are re-pointed to the primary, not lost. Irreversible - confirm with the user which record is the one to keep before calling this.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        primaryRecordId: z.string().uuid(),
        duplicateRecordId: z.string().uuid(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) => mergeRecords(db, { tenantId: session.tenantId, ...input, actorType, actorId })),
        ),
    }),

    betaZodTool({
      name: "list_lead_forms",
      description: "List every embeddable lead-capture form for this tenant, each with its public embed URL.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listLeadForms(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_lead_form",
      description:
        "Create an embeddable lead-capture form for one object type (usually contact). fieldNames must be existing property names on that object type. Returns the form; a human still needs its embed URL from GET /lead-forms (this tool doesn't resolve the tenant's public slug).",
      inputSchema: z.object({
        name: z.string(),
        objectTypeName: z.string(),
        fieldNames: z.array(z.string()).min(1),
        successMessage: z.string().optional(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            createLeadForm(db, { tenantId: session.tenantId, createdBy: actorId, ...input }),
          ),
        ),
    }),

    betaZodTool({
      name: "list_pages",
      description: "List every marketing/landing page for this tenant, with status and slug.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listPages(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_page",
      description: "Get one page's full current content (blocks) by id.",
      inputSchema: z.object({ pageId: z.string().uuid() }),
      run: async (input) => safely(() => withTenant(session.tenantId, (db) => getPage(db, session.tenantId, input.pageId))),
    }),

    betaZodTool({
      name: "check_calendar_availability",
      description:
        "Check the logged-in user's own Google Calendar for busy times in a window. Always call this before create_calendar_event when scheduling something, so you don't propose a time that conflicts. If the error says the calendar isn't connected, tell the user to connect it from the Calendar section of the app.",
      inputSchema: z.object({
        startISO: z.string().datetime().describe("ISO 8601 datetime, e.g. 2026-12-01T15:00:00Z"),
        endISO: z.string().datetime(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            checkAvailability(db, { tenantId: session.tenantId, userId: session.userId, ...input }),
          ),
        ),
    }),

    betaZodTool({
      name: "list_upcoming_calendar_events",
      description: "List the logged-in user's upcoming Google Calendar events for the next two weeks.",
      inputSchema: z.object({}),
      run: async () =>
        safely(() => withTenant(session.tenantId, (db) => listUpcomingEvents(db, { tenantId: session.tenantId, userId: session.userId }))),
    }),

    betaZodTool({
      name: "create_calendar_event",
      description:
        "Create a real event on the logged-in user's Google Calendar, optionally inviting attendees by email (they'll get a real Google Calendar invite). Check availability first for the proposed time and confirm the time with the user before calling this - it's a real, immediately-visible calendar event, not a draft.",
      inputSchema: z.object({
        summary: z.string().describe("event title"),
        description: z.string().optional(),
        startISO: z.string().datetime(),
        endISO: z.string().datetime(),
        attendeeEmails: z.array(z.string().email()).optional(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            createEvent(db, { tenantId: session.tenantId, userId: session.userId, ...input, actorType, actorId }),
          ),
        ),
    }),

    betaZodTool({
      name: "list_booking_pages",
      description: "List every public meeting-booking page for this tenant, each with its public booking URL.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listBookingPages(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_booking_page",
      description:
        "Create a public meeting-booking page checking the logged-in user's own connected Google Calendar for availability. A human still needs its booking URL from GET /booking-pages (this tool doesn't resolve the tenant's public slug).",
      inputSchema: z.object({ name: z.string(), durationMinutes: z.number().int().min(5).max(480).optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createBookingPage(db, { tenantId: session.tenantId, userId: session.userId, ...input }))),
    }),

    betaZodTool({
      name: "list_conversations",
      description: "List every live-chat conversation for this tenant, most recently active first, each with its last message.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listConversations(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_conversation_messages",
      description: "Get the full message thread for one conversation by id.",
      inputSchema: z.object({ conversationId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => listMessages(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "reply_to_conversation",
      description: "Send a reply as yourself into a live-chat conversation. Confirm the reply text with the user before sending - this is a real message the visitor sees immediately.",
      inputSchema: z.object({ conversationId: z.string().uuid(), body: z.string() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            addAgentMessage(db, { tenantId: session.tenantId, senderId: session.userId, ...input }),
          ),
        ),
    }),

    betaZodTool({
      name: "get_quote",
      description: "Get a quote's properties (status, total, expiration) and its line items.",
      inputSchema: z.object({ quoteId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getQuoteWithLineItems(db, session.tenantId, input.quoteId))),
    }),

    betaZodTool({
      name: "add_quote_line_item",
      description: "Add a line item to a quote - updates the quote's total_amount automatically.",
      inputSchema: z.object({
        quoteId: z.string().uuid(),
        productName: z.string(),
        quantity: z.number().positive(),
        unitPrice: z.number().nonnegative(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => addLineItem(db, { tenantId: session.tenantId, actorId, ...input }))),
    }),

    betaZodTool({
      name: "remove_quote_line_item",
      description: "Remove a line item from a quote - updates the quote's total_amount automatically. Irreversible.",
      inputSchema: z.object({ quoteId: z.string().uuid(), lineItemId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => removeLineItem(db, { tenantId: session.tenantId, actorId, ...input }))),
    }),

    betaZodTool({
      name: "create_scoring_rule",
      description:
        'Create a lead-scoring rule for an object type: when a property matches this condition, add (or subtract, with a negative number) points. Score is live-computed, never stored - use get_lead_scores to see current scores.',
      inputSchema: z.object({
        objectTypeName: z.string(),
        propertyName: z.string(),
        operator: z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"]),
        value: z.string().optional(),
        points: z.number().int(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createScoringRule(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "get_lead_scores",
      description: "Live-computed lead scores for every record of an object type, highest first - 'who are our hottest leads' type questions.",
      inputSchema: z.object({ objectTypeName: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getLeadScores(db, session.tenantId, input.objectTypeName))),
    }),

    betaZodTool({
      name: "create_kb_article",
      description:
        "Create a knowledge base / help center article, starting as DRAFT (invisible to the public help center until published with set_kb_article_status). slug becomes the public URL path and must be unique per tenant.",
      inputSchema: z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
        title: z.string(),
        body: z.string().optional(),
      }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) => createArticle(db, { tenantId: session.tenantId, body: "", ...input, actorType, actorId })),
        ),
    }),

    betaZodTool({
      name: "update_kb_article",
      description: "Update a knowledge base article's title and/or body.",
      inputSchema: z.object({ articleId: z.string().uuid(), title: z.string().optional(), body: z.string().optional() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) => updateArticle(db, { tenantId: session.tenantId, ...input, actorType, actorId })),
        ),
    }),

    betaZodTool({
      name: "set_kb_article_status",
      description: "Publish (DRAFT -> PUBLISHED, goes live in the public help center) or unpublish a knowledge base article.",
      inputSchema: z.object({ articleId: z.string().uuid(), status: z.enum(["DRAFT", "PUBLISHED"]) }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) => setArticleStatus(db, { tenantId: session.tenantId, ...input, actorType, actorId })),
        ),
    }),

    betaZodTool({
      name: "list_kb_articles",
      description: "List every knowledge base article (draft and published) for this tenant, each with its public URL.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listArticles(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_sla_rule",
      description:
        "Create an SLA rule for an object type: if a record still matches a condition (e.g. status equals open) after thresholdHours since it was created, set actionProperty to actionValue (e.g. priority -> escalated). Checked by a background poller every 5 minutes, not instantly - this is time-based, unlike workflow triggers which are event-based.",
      inputSchema: z.object({
        objectTypeName: z.string(),
        name: z.string(),
        conditionProperty: z.string(),
        conditionOperator: z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"]),
        conditionValue: z.string().optional(),
        thresholdHours: z.number().positive(),
        actionProperty: z.string(),
        actionValue: z.string(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createSlaRule(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "list_sla_rules",
      description: "List every SLA rule for an object type.",
      inputSchema: z.object({ objectTypeName: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => listSlaRules(db, session.tenantId, input.objectTypeName))),
    }),

    betaZodTool({
      name: "create_survey",
      description: "Create a new, empty survey - add questions with set_survey_questions next.",
      inputSchema: z.object({ name: z.string() }),
      run: async (input) => safely(() => withTenant(session.tenantId, (db) => createSurvey(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "set_survey_questions",
      description:
        'Replace a survey\'s entire question list (send every question you want kept, same shape as update_page_blocks). Each question: {id, text, type: "text"|"rating"|"choice", choices?: string[] (choice type only)}.',
      inputSchema: z.object({
        surveyId: z.string().uuid(),
        questions: z.array(
          z.object({
            id: z.string(),
            text: z.string(),
            type: z.enum(["text", "rating", "choice"]),
            choices: z.array(z.string()).optional(),
          }),
        ),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => updateSurveyQuestions(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "list_surveys",
      description: "List every survey for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listSurveys(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_survey_results",
      description:
        "Live-computed survey results: average for rating questions, counts per option for choice questions, raw answers for text questions.",
      inputSchema: z.object({ surveyId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getSurveyResults(db, session.tenantId, input.surveyId)))
    }),

    betaZodTool({
      name: "create_email_blast",
      description:
        "Create a one-time bulk marketing email (a 'blast') to every member of a List, as a draft - review before calling send_email_blast. Subject/body support {{property_name}} placeholders filled per-recipient, same as email sequences.",
      inputSchema: z.object({ listId: z.string().uuid(), name: z.string(), subject: z.string(), body: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createEmailBlast(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "send_email_blast",
      description:
        "Send a draft email blast to every current member of its List, right now - a real, immediately-sent email to every recipient, not reversible. Confirm the recipient list and content with the user before calling this. A blast can only be sent once.",
      inputSchema: z.object({ blastId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => sendEmailBlast(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "list_email_blasts",
      description: "List every email blast for this tenant (draft and sent), with recipient counts for sent ones.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listEmailBlasts(db, session.tenantId))),
    }),

    betaZodTool({
      name: "create_list",
      description:
        'Create a segmentation list for an object type. STATIC lists start empty - add records with add_to_list. DYNAMIC lists need filterConfig: {match: "all"|"any", conditions: [{property, operator, value?}]} (operators: equals, not_equals, contains, is_empty, is_not_empty, greater_than, less_than) - membership is computed live, never needs re-adding.',
      inputSchema: z.object({
        objectTypeName: z.string(),
        name: z.string(),
        type: z.enum(["STATIC", "DYNAMIC"]),
        filterConfig: z
          .object({
            match: z.enum(["all", "any"]),
            conditions: z.array(
              z.object({
                property: z.string(),
                operator: z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"]),
                value: z.unknown().optional(),
              }),
            ),
          })
          .optional(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createList(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_lists",
      description: "List every segmentation list for this tenant, with their type and object type.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listLists(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_list_records",
      description: "Get every record currently in a list (computed live for DYNAMIC lists, stored membership for STATIC).",
      inputSchema: z.object({ listId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getListRecords(db, { tenantId: session.tenantId, ...input, viewer });
          }),
        ),
    }),

    betaZodTool({
      name: "add_to_list",
      description: "Add a record to a STATIC list. Fails with a clear error on a DYNAMIC list - its membership comes from filterConfig, not manual additions.",
      inputSchema: z.object({ listId: z.string().uuid(), recordId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => addToStaticList(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "remove_from_list",
      description: "Remove a record from a STATIC list.",
      inputSchema: z.object({ listId: z.string().uuid(), recordId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => removeFromStaticList(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "get_campaign_attribution",
      description:
        "For every campaign, show which deals are associated with it (grouped by the association label actually in use, e.g. 'influenced') and their total value. Use for 'which campaigns are driving revenue' questions.",
      inputSchema: z.object({}),
      run: async () =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getCampaignAttribution(db, session.tenantId, viewer);
          }),
        ),
    }),

    betaZodTool({
      name: "create_dashboard",
      description: "Create a new, empty dashboard. Pin reports (saved or custom) to it with set_dashboard_tiles.",
      inputSchema: z.object({ name: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createDashboard(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_dashboards",
      description: "List every dashboard for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listDashboards(db, session.tenantId))),
    }),

    betaZodTool({
      name: "set_dashboard_tiles",
      description: "Replace a dashboard's entire pinned tile list (by {type: 'saved'|'custom', id}, in order). Send every tile you want kept, not just new ones.",
      inputSchema: z.object({
        dashboardId: z.string().uuid(),
        tiles: z.array(z.object({ type: z.enum(["saved", "custom"]), id: z.string().uuid() })),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => setDashboardTiles(db, { tenantId: session.tenantId, ...input }))),
    }),

    betaZodTool({
      name: "create_custom_report",
      description:
        "Create a flexible report: group one object type's records by a property's value and aggregate another property (COUNT/SUM/AVG/MIN/MAX), rendered as a chart (BAR/LINE/PIE/NUMBER). More flexible than create_saved_report, which only counts. valueProperty is required unless aggregate is COUNT. Optional cross-object join: set joinObjectTypeName + joinAssociationLabel to group by a property on the ASSOCIATED record instead (e.g. deals grouped by the associated company's industry) - aggregate/valueProperty still read from the base object type either way.",
      inputSchema: z.object({
        name: z.string(),
        objectTypeName: z.string(),
        groupByProperty: z.string(),
        aggregate: z.enum(["COUNT", "SUM", "AVG", "MIN", "MAX"]),
        valueProperty: z.string().optional(),
        chartType: z.enum(["BAR", "LINE", "PIE", "NUMBER"]),
        joinObjectTypeName: z.string().optional(),
        joinAssociationLabel: z.string().optional(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createCustomReport(db, { tenantId: session.tenantId, ...input, createdBy: actorId }))),
    }),

    betaZodTool({
      name: "list_custom_reports",
      description: "List every custom report for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listCustomReports(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_custom_report_result",
      description: "Get a custom report's current (live-computed) grouped/aggregated result.",
      inputSchema: z.object({ reportId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getCustomReportResult(db, { tenantId: session.tenantId, ...input, viewer });
          }),
        ),
    }),

    betaZodTool({
      name: "get_multi_touch_attribution",
      description:
        "For every campaign, show attributed deal revenue under a given attribution model: first_touch (100% to the earliest-associated campaign), last_touch (100% to the latest), or linear (split evenly across every campaign associated with the deal). Use for 'which campaigns actually drove revenue' questions that need more nuance than get_campaign_attribution's raw association counts.",
      inputSchema: z.object({ model: z.enum(["first_touch", "last_touch", "linear"]) }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getMultiTouchAttribution(db, { tenantId: session.tenantId, viewer, ...input });
          }),
        ),
    }),

    betaZodTool({
      name: "get_dashboard_result",
      description: "Get a dashboard's current (live-computed) tiles - each pinned report's breakdown, recomputed fresh.",
      inputSchema: z.object({ dashboardId: z.string().uuid() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, async (db) => {
            const viewer = await resolveRecordViewer(db, session);
            return getDashboardResult(db, { tenantId: session.tenantId, ...input, viewer });
          }),
        ),
    }),

    betaZodTool({
      name: "create_playbook",
      description: "Create a sales/service playbook - a script or call guide reps reference, optionally scoped to one object type (e.g. 'deal').",
      inputSchema: z.object({ title: z.string(), objectTypeName: z.string().optional(), body: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createPlaybook(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_playbooks",
      description: "List playbooks for this tenant, optionally filtered to one object type.",
      inputSchema: z.object({ objectTypeName: z.string().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => listPlaybooks(db, session.tenantId, input.objectTypeName))),
    }),

    betaZodTool({
      name: "create_blog_post",
      description: "Create a new blog post, starting empty (no blocks) and in DRAFT status. slug becomes the public URL path. Add content with update_blog_post_blocks, then publish with set_blog_post_status.",
      inputSchema: z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
        title: z.string(),
        authorName: z.string().optional(),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createBlogPost(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "update_blog_post_blocks",
      description: "Replace a blog post's entire content with this ordered list of blocks - same block types as update_page_blocks (heading/paragraph/image/button/divider). Replaces ALL existing blocks.",
      inputSchema: z.object({
        postId: z.string().uuid(),
        blocks: z.array(z.record(z.string(), z.unknown())),
      }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => updateBlogPostBlocks(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "set_blog_post_status",
      description: "Publish or unpublish a blog post.",
      inputSchema: z.object({ postId: z.string().uuid(), status: z.enum(["DRAFT", "PUBLISHED"]) }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => setBlogPostStatus(db, { tenantId: session.tenantId, ...input, actorType, actorId }))),
    }),

    betaZodTool({
      name: "create_social_post",
      description:
        "Draft a social media post for a given platform (FACEBOOK/LINKEDIN/TWITTER). Starts as DRAFT - schedule it with schedule_social_post. Note: actual publishing requires a connected account (Settings > Marketplace) and may not be available yet for every platform.",
      inputSchema: z.object({ platform: z.enum(["FACEBOOK", "LINKEDIN", "TWITTER"]), content: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createSocialPost(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "schedule_social_post",
      description: "Schedule a draft social post to publish at a given time.",
      inputSchema: z.object({ postId: z.string().uuid(), scheduledAt: z.string().datetime() }),
      run: async (input) =>
        safely(() =>
          withTenant(session.tenantId, (db) =>
            scheduleSocialPost(db, { tenantId: session.tenantId, postId: input.postId, scheduledAt: new Date(input.scheduledAt) }),
          ),
        ),
    }),

    betaZodTool({
      name: "list_social_posts",
      description: "List social posts for this tenant.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listSocialPosts(db, session.tenantId))),
    }),

    betaZodTool({
      name: "place_call",
      description:
        "Place an outbound call via the tenant's connected Twilio account, optionally linked to a CRM record. Requires Twilio to be connected first (Settings) - fails with a clear error otherwise.",
      inputSchema: z.object({ toNumber: z.string(), recordId: z.string().uuid().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => placeCall(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_call_activities",
      description: "List call activity log entries, optionally filtered to one record.",
      inputSchema: z.object({ recordId: z.string().uuid().optional() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => listCallActivities(db, session.tenantId, input.recordId))),
    }),

    betaZodTool({
      name: "create_sales_document",
      description:
        "Share a sales document (deck/PDF/doc hosted elsewhere, e.g. Google Drive) via a trackable Nova link that logs every view. Pass the file's existing public URL - this doesn't host files itself.",
      inputSchema: z.object({ title: z.string(), fileUrl: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createSalesDocument(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_sales_documents",
      description: "List shared sales documents for this tenant, with their trackable public URLs.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listSalesDocuments(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_sales_document_analytics",
      description: "Get a sales document's view count and view log (who viewed it, when - as far as a referrer header tells us).",
      inputSchema: z.object({ documentId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getSalesDocumentAnalytics(db, session.tenantId, input.documentId))),
    }),

    betaZodTool({
      name: "create_video",
      description:
        "Add a video (hosted elsewhere - YouTube/Vimeo/Wistia embed URL, or a direct .mp4 link) with a trackable Nova view page. This doesn't host or transcode video itself.",
      inputSchema: z.object({ title: z.string(), description: z.string().optional(), embedUrl: z.string() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => createVideo(db, { tenantId: session.tenantId, ...input, actorId }))),
    }),

    betaZodTool({
      name: "list_videos",
      description: "List videos for this tenant, with their trackable public URLs.",
      inputSchema: z.object({}),
      run: async () => safely(() => withTenant(session.tenantId, (db) => listVideos(db, session.tenantId))),
    }),

    betaZodTool({
      name: "get_video_analytics",
      description: "Get a video's view count and view log.",
      inputSchema: z.object({ videoId: z.string().uuid() }),
      run: async (input) =>
        safely(() => withTenant(session.tenantId, (db) => getVideoAnalytics(db, session.tenantId, input.videoId))),
    }),
  ];
}
