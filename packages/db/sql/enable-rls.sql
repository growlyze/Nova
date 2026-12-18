-- Run once against the database after the first `prisma migrate dev`.
-- Enforces tenant isolation at the database layer: every tenant-scoped table
-- can only be read/written when app.tenant_id (set per-request, see
-- packages/db/src/client.ts) matches the row's tenantId.
--
-- Usage: psql "$DATABASE_URL" -f packages/db/sql/enable-rls.sql

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT unnest(ARRAY[
      'User', 'ObjectTypeDefinition', 'PropertyDefinition', 'CrmRecord',
      'AssociationDefinition', 'Association', 'PropertyUniqueValue',
      'Pipeline', 'WorkflowDefinition', 'WorkflowRun', 'AuditLog', 'RollupDefinition',
      'EmailSequence', 'EmailSequenceEnrollment', 'EmailSendLog',
      'AssistantMessage', 'LandingPage', 'CalendarConnection', 'Subscription',
      'ApiToken', 'WebhookSubscription', 'WebhookDeliveryLog', 'IncomingWebhookEndpoint',
      'PermissionSet', 'Team', 'TeamMembership', 'List', 'ListMembership',
      'SavedReport', 'LeadForm', 'BookingPage', 'ObjectPermission',
      'Conversation', 'ConversationMessage', 'ScoringRule',
      'KnowledgeBaseArticle', 'SlaRule', 'TicketAssignmentRule', 'Survey', 'SurveyResponse',
      'EmailBlast', 'PageView', 'PageAbTest',
      'Dashboard', 'Playbook', 'BlogPost',
      'FieldPermission', 'EmailSuppression', 'CustomReport',
      'AdAccountConnection', 'SocialAccountConnection', 'SocialPost',
      'TwilioConnection', 'CallActivity', 'Note', 'SmsMessage', 'SmsOptOut',
      'SalesDocument', 'DocumentView', 'Video', 'VideoView',
      'CustomTable', 'CustomTableRow',
      'TrackingVisitor', 'TrackingEvent', 'LeadFormView',
      'DocumentShare', 'VideoShare', 'SlackIntegration', 'ObjectListPreference',
      'QuickBooksConnection', 'RecordSidebarPreference', 'Notification',
      'ConversationRoutingRule', 'SubscriptionType', 'SubscriptionTypeOptOut',
      'CallToAction', 'CtaEvent', 'EmailBlastQueuedSend'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'DROP POLICY IF EXISTS tenant_isolation ON %I', t
    );
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenantId" = current_setting(''app.tenant_id'', true))',
      t
    );
  END LOOP;
END $$;

-- PipelineStage, WorkflowAction, and EmailSequenceStep have no tenantId
-- column directly (each belongs to a parent row that is itself
-- tenant-scoped); isolate them via a join-based policy instead.
--
-- NOTE: RollupDefinition, EmailSequence, EmailSequenceStep,
-- EmailSequenceEnrollment, and EmailSendLog were added to schema.prisma in
-- later sessions but never added here until 2026-11-20 - until this file was
-- re-run, those five tables had RLS disabled entirely (not even the
-- superuser-bypass issue from docs/ARCHITECTURE.md - just no policy at all).
-- If this script's table lists ever look out of sync with schema.prisma
-- again, that's a real gap, not a stylistic one - check it against the
-- schema, not just against what this file looked like before.
ALTER TABLE "PipelineStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PipelineStage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PipelineStage";
CREATE POLICY tenant_isolation ON "PipelineStage" USING (
  EXISTS (
    SELECT 1 FROM "Pipeline" p
    WHERE p.id = "PipelineStage"."pipelineId"
      AND p."tenantId" = current_setting('app.tenant_id', true)
  )
);

ALTER TABLE "WorkflowAction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkflowAction" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "WorkflowAction";
CREATE POLICY tenant_isolation ON "WorkflowAction" USING (
  EXISTS (
    SELECT 1 FROM "WorkflowDefinition" w
    WHERE w.id = "WorkflowAction"."workflowId"
      AND w."tenantId" = current_setting('app.tenant_id', true)
  )
);

ALTER TABLE "EmailSequenceStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EmailSequenceStep" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EmailSequenceStep";
CREATE POLICY tenant_isolation ON "EmailSequenceStep" USING (
  EXISTS (
    SELECT 1 FROM "EmailSequence" s
    WHERE s.id = "EmailSequenceStep"."sequenceId"
      AND s."tenantId" = current_setting('app.tenant_id', true)
  )
);

ALTER TABLE "WorkflowRunStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkflowRunStep" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "WorkflowRunStep";
CREATE POLICY tenant_isolation ON "WorkflowRunStep" USING (
  EXISTS (
    SELECT 1 FROM "WorkflowRun" r
    WHERE r.id = "WorkflowRunStep"."runId"
      AND r."tenantId" = current_setting('app.tenant_id', true)
  )
);
