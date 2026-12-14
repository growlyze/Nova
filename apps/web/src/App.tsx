import { useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { getToken } from "./api.js";
import { AuthScreen } from "./AuthScreen.js";
import { LandingPage } from "./LandingPage.js";
import { AcceptInvite } from "./AcceptInvite.js";
import { GoogleAuthContinue } from "./GoogleAuthContinue.js";
import { SessionProvider } from "./session.js";
import { ObjectTypesProvider } from "./objectTypesContext.js";
import { Layout } from "./Layout.js";
import { ObjectWorkspace } from "./ObjectWorkspace.js";
import { Home } from "./Home.js";
import { PipelineBoard } from "./PipelineBoard.js";
import { Reports } from "./Reports.js";
import { Pages } from "./Pages.js";
import { Lists } from "./Lists.js";
import { Marketplace } from "./Marketplace.js";
import { Forms } from "./Forms.js";
import { CallsToAction } from "./CallsToAction.js";
import { BookingPages } from "./BookingPages.js";
import { DataQuality } from "./DataQuality.js";
import { MyTasks } from "./MyTasks.js";
import { Conversations } from "./Conversations.js";
import { Quotes } from "./Quotes.js";
import { MarketingEvents } from "./MarketingEvents.js";
import { PriceBooks } from "./PriceBooks.js";
import { Currencies } from "./Currencies.js";
import { Goals } from "./Goals.js";
import { LeadScoring } from "./LeadScoring.js";
import { KnowledgeBase } from "./KnowledgeBase.js";
import { SlaRules } from "./SlaRules.js";
import { HelpDesk } from "./HelpDesk.js";
import { Surveys } from "./Surveys.js";
import { EmailBlasts } from "./EmailBlasts.js";
import { EmailTemplates } from "./EmailTemplates.js";
import { Chatflows } from "./Chatflows.js";
import { AbTests } from "./AbTests.js";
import { Calendar } from "./Calendar.js";
import { Assistant } from "./Assistant.js";
import { Workflows } from "./Workflows.js";
import { NewWorkflow } from "./NewWorkflow.js";
import { WorkflowBuilder } from "./WorkflowBuilder.js";
import { Sequences } from "./Sequences.js";
import { Settings } from "./Settings.js";
import { Billing } from "./Billing.js";
import { Profile } from "./Profile.js";
import { Dashboards } from "./Dashboards.js";
import { CustomReports } from "./CustomReports.js";
import { SocialPosts } from "./SocialPosts.js";
import { Calling } from "./Calling.js";
import { PowerDialer } from "./PowerDialer.js";
import { SalesDocuments } from "./SalesDocuments.js";
import { Videos } from "./Videos.js";
import { Playbooks } from "./Playbooks.js";
import { Blog } from "./Blog.js";
import { CustomTables } from "./CustomTables.js";
import { TrackingSettings } from "./TrackingSettings.js";
import { TargetAccounts } from "./TargetAccounts.js";
import { AutomationPlatforms } from "./AutomationPlatforms.js";

export default function App() {
  const [authed, setAuthed] = useState<boolean>(!!getToken());
  // A brand-new visitor sees the marketing LandingPage first, not the bare
  // signup form - this flips to a mode once they click a CTA on it (or
  // "Log in"). See docs/ARCHITECTURE.md -> "Marketing landing page".
  const [showAuth, setShowAuth] = useState<{ mode: "login" | "signup" } | null>(null);

  // Reachable regardless of auth state - an invited person clicking the
  // email link has no token yet (and shouldn't be forced through signup).
  if (window.location.pathname === "/accept-invite") {
    return <AcceptInvite onAccepted={() => setAuthed(true)} />;
  }

  // "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
  // "Sign in/up with Google") - where GET /auth/google/callback redirects
  // back to, same "reachable regardless of auth state" treatment as
  // /accept-invite above.
  if (window.location.pathname === "/auth/google/continue") {
    return (
      <GoogleAuthContinue
        onAuthed={() => setAuthed(true)}
        onBack={() => {
          window.history.replaceState({}, "", "/");
          setShowAuth({ mode: "login" });
        }}
      />
    );
  }

  if (!authed) {
    if (!showAuth) {
      return (
        <LandingPage
          onGetStarted={() => setShowAuth({ mode: "signup" })}
          onLogin={() => setShowAuth({ mode: "login" })}
        />
      );
    }
    return (
      <AuthScreen
        initialMode={showAuth.mode}
        onAuthed={() => setAuthed(true)}
        onBack={() => setShowAuth(null)}
      />
    );
  }

  return (
    <SessionProvider onLoggedOut={() => setAuthed(false)}>
      <ObjectTypesProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="objects/:objectTypeName" element={<ObjectWorkspace />} />
              <Route path="objects/:objectTypeName/:id" element={<ObjectWorkspace />} />
              <Route path="deals" element={<PipelineBoard />} />
              <Route path="reports" element={<Reports />} />
              <Route path="dashboards" element={<Dashboards />} />
              <Route path="custom-reports" element={<CustomReports />} />
              <Route path="social-posts" element={<SocialPosts />} />
              <Route path="calling" element={<Calling />} />
              <Route path="power-dialer" element={<PowerDialer />} />
              <Route path="sales-documents" element={<SalesDocuments />} />
              <Route path="videos" element={<Videos />} />
              <Route path="pages" element={<Pages />} />
              <Route path="blog" element={<Blog />} />
              <Route path="custom-tables" element={<CustomTables />} />
              <Route path="tracking" element={<TrackingSettings />} />
              <Route path="playbooks" element={<Playbooks />} />
              <Route path="lists" element={<Lists />} />
              <Route path="marketplace" element={<Marketplace />} />
              <Route path="automation-platforms" element={<AutomationPlatforms />} />
              <Route path="forms" element={<Forms />} />
              <Route path="ctas" element={<CallsToAction />} />
              <Route path="booking-pages" element={<BookingPages />} />
              <Route path="data-quality" element={<DataQuality />} />
              <Route path="my-tasks" element={<MyTasks />} />
              <Route path="conversations" element={<Conversations />} />
              <Route path="chatflows" element={<Chatflows />} />
              <Route path="quotes" element={<Quotes />} />
              <Route path="marketing-events" element={<MarketingEvents />} />
              <Route path="price-books" element={<PriceBooks />} />
              <Route path="currencies" element={<Currencies />} />
              <Route path="goals" element={<Goals />} />
              <Route path="target-accounts" element={<TargetAccounts />} />
              <Route path="target-accounts/:companyId" element={<TargetAccounts />} />
              <Route path="lead-scoring" element={<LeadScoring />} />
              <Route path="knowledge-base" element={<KnowledgeBase />} />
              <Route path="sla-rules" element={<SlaRules />} />
              <Route path="help-desk" element={<HelpDesk />} />
              <Route path="surveys" element={<Surveys />} />
              <Route path="email-blasts" element={<EmailBlasts />} />
              <Route path="email-templates" element={<EmailTemplates />} />
              <Route path="ab-tests" element={<AbTests />} />
              <Route path="calendar" element={<Calendar />} />
              <Route path="assistant" element={<Assistant />} />
              <Route path="automation/workflows" element={<Workflows />} />
              <Route path="automation/workflows/new" element={<NewWorkflow />} />
              <Route path="automation/workflows/:workflowId" element={<WorkflowBuilder />} />
              <Route path="automation/sequences" element={<Sequences />} />
              <Route path="settings" element={<Settings />} />
              <Route path="billing" element={<Billing />} />
              <Route path="profile" element={<Profile />} />
              <Route path="*" element={<Navigate to="/objects/contact" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ObjectTypesProvider>
    </SessionProvider>
  );
}
