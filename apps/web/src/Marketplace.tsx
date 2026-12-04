import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  api,
  type AdConnectionDto,
  type AdPlatform,
  type CalendarStatusDto,
  type QuickBooksStatusDto,
  type SocialConnectionDto,
  type SocialPlatform,
} from "./api.js";

interface AppCardProps {
  name: string;
  description: string;
  children: React.ReactNode;
}

function AppCard({ name, description, children }: AppCardProps) {
  return (
    <div className="marketplace-card">
      <div className="marketplace-card-body">
        <strong>{name}</strong>
        <p>{description}</p>
      </div>
      <div className="marketplace-card-action">{children}</div>
    </div>
  );
}

/** Reads the same one-shot "?calendar=..." redirect param Calendar.tsx reads,
 * so connecting from this page and landing back here still shows a result
 * instead of a silent no-op. */
function useCalendarRedirectResult(): string | null {
  const [result] = useState(() => new URLSearchParams(window.location.search).get("calendar"));
  useEffect(() => {
    if (result) {
      const url = new URL(window.location.href);
      url.searchParams.delete("calendar");
      window.history.replaceState({}, "", url.toString());
    }
  }, [result]);
  return result;
}

function GoogleCalendarCard() {
  const redirectResult = useCalendarRedirectResult();
  const [status, setStatus] = useState<CalendarStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setStatus(await api.getCalendarStatus());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load status");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function connect() {
    const { url } = await api.getCalendarAuthUrl();
    window.location.href = url;
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectCalendar();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppCard name="Google Calendar" description="Two-way sync: see your Google Calendar inside Nova and create events that show up there.">
      {redirectResult === "connected" && <p className="marketplace-note">Connected.</p>}
      {redirectResult === "denied" && <p className="error">Connection cancelled.</p>}
      {redirectResult === "error" && <p className="error">Something went wrong connecting.</p>}
      {error && <p className="error">{error}</p>}
      {!status ? null : !status.connected ? (
        <button type="button" onClick={connect}>
          Connect
        </button>
      ) : (
        <>
          <span className="marketplace-status">Connected as {status.googleEmail}</span>
          <button type="button" onClick={disconnect} disabled={busy}>
            Disconnect
          </button>
        </>
      )}
    </AppCard>
  );
}

/** Reads the ?ads=... / ?social=... one-shot redirect result, same
 * pattern as useCalendarRedirectResult. */
function useRedirectResult(paramName: string): string | null {
  const [result] = useState(() => new URLSearchParams(window.location.search).get(paramName));
  useEffect(() => {
    if (result) {
      const url = new URL(window.location.href);
      url.searchParams.delete(paramName);
      window.history.replaceState({}, "", url.toString());
    }
  }, [result]);
  return result;
}

/** Same credential-boundary posture as GoogleCalendarCard above (real OAuth
 * flow, but this app's own QuickBooks developer app isn't registered by
 * default - see docs/ARCHITECTURE.md -> "QuickBooks accounting connector
 * (scaffolded)"). Reuses useRedirectResult("quickbooks") above instead of
 * its own copy, unlike GoogleCalendarCard which predates that helper. */
function QuickBooksCard() {
  const redirectResult = useRedirectResult("quickbooks");
  const [status, setStatus] = useState<QuickBooksStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setStatus(await api.getQuickBooksStatus());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load status");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function connect() {
    setError(null);
    try {
      const { url } = await api.getQuickBooksAuthUrl();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not configured yet - this app's QuickBooks developer credentials aren't set up.");
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectQuickBooks();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppCard name="QuickBooks" description="Sync accepted quotes to QuickBooks as invoices.">
      {redirectResult === "connected" && <p className="marketplace-note">Connected.</p>}
      {redirectResult === "denied" && <p className="error">Connection cancelled.</p>}
      {redirectResult === "error" && <p className="error">Something went wrong connecting.</p>}
      {error && <p className="error">{error}</p>}
      {!status ? null : !status.connected ? (
        <button type="button" onClick={connect}>
          Connect
        </button>
      ) : (
        <>
          <span className="marketplace-status">Connected</span>
          <button type="button" onClick={disconnect} disabled={busy}>
            Disconnect
          </button>
        </>
      )}
    </AppCard>
  );
}

/** Generic OAuth connect card shared by the ad-platform and social-
 * scheduling integrations (both scaffolded to the credential boundary -
 * see docs/ARCHITECTURE.md). Structurally identical to GoogleCalendarCard
 * above, parameterized across six platforms instead of one. */
function ExternalConnectCard<P extends string>({
  name,
  description,
  platform,
  connection,
  redirectResult,
  getAuthUrl,
  disconnect,
  onChanged,
}: {
  name: string;
  description: string;
  platform: P;
  connection: { platform: P; externalAccountId: string } | undefined;
  redirectResult: string | null;
  getAuthUrl: (platform: P) => Promise<{ url: string }>;
  disconnect: (platform: P) => Promise<void>;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function connect() {
    setError(null);
    try {
      const { url } = await getAuthUrl(platform);
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not configured yet - this app's developer credentials for this platform aren't set up.");
    }
  }

  async function doDisconnect() {
    setBusy(true);
    try {
      await disconnect(platform);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppCard name={name} description={description}>
      {redirectResult === "connected" && <p className="marketplace-note">Connected.</p>}
      {redirectResult === "denied" && <p className="error">Connection cancelled.</p>}
      {redirectResult === "error" && <p className="error">Something went wrong connecting.</p>}
      {error && <p className="error">{error}</p>}
      {!connection ? (
        <button type="button" onClick={connect}>
          Connect
        </button>
      ) : (
        <>
          <span className="marketplace-status">Connected</span>
          <button type="button" onClick={doDisconnect} disabled={busy}>
            Disconnect
          </button>
        </>
      )}
    </AppCard>
  );
}

function AdPlatformCards() {
  const [connections, setConnections] = useState<AdConnectionDto[]>([]);
  const redirectResult = useRedirectResult("ads");

  function refresh() {
    api.listAdConnections().then(setConnections).catch(() => setConnections([]));
  }
  useEffect(refresh, []);

  const PLATFORMS: { platform: AdPlatform; name: string; description: string }[] = [
    { platform: "GOOGLE_ADS", name: "Google Ads", description: "Pull campaign spend, clicks, and conversions into Nova's campaign records." },
    { platform: "FACEBOOK_ADS", name: "Facebook Ads", description: "Same campaign attribution data, from your Meta ad account." },
    { platform: "LINKEDIN_ADS", name: "LinkedIn Ads", description: "Same, for B2B campaigns running on LinkedIn." },
    { platform: "TIKTOK_ADS", name: "TikTok Ads", description: "Pull campaign spend, clicks, and conversions into Nova's campaign records, from your TikTok ad account." },
  ];

  return (
    <>
      {PLATFORMS.map((p) => (
        <ExternalConnectCard
          key={p.platform}
          name={p.name}
          description={p.description}
          platform={p.platform}
          connection={connections.find((c) => c.platform === p.platform)}
          redirectResult={redirectResult}
          getAuthUrl={api.getAdAuthUrl}
          disconnect={api.disconnectAdAccount}
          onChanged={refresh}
        />
      ))}
    </>
  );
}

function SocialPlatformCards() {
  const [connections, setConnections] = useState<SocialConnectionDto[]>([]);
  const redirectResult = useRedirectResult("social");

  function refresh() {
    api.listSocialConnections().then(setConnections).catch(() => setConnections([]));
  }
  useEffect(refresh, []);

  const PLATFORMS: { platform: SocialPlatform; name: string; description: string }[] = [
    { platform: "FACEBOOK", name: "Facebook Pages", description: "Schedule and publish posts to a connected Facebook Page." },
    { platform: "LINKEDIN", name: "LinkedIn", description: "Schedule and publish posts to your LinkedIn company page." },
    { platform: "TWITTER", name: "X (Twitter)", description: "Schedule and publish posts to a connected X account." },
  ];

  return (
    <>
      {PLATFORMS.map((p) => (
        <ExternalConnectCard
          key={p.platform}
          name={p.name}
          description={p.description}
          platform={p.platform}
          connection={connections.find((c) => c.platform === p.platform)}
          redirectResult={redirectResult}
          getAuthUrl={api.getSocialAuthUrl}
          disconnect={api.disconnectSocialAccount}
          onChanged={refresh}
        />
      ))}
    </>
  );
}

/**
 * The one real, non-blocked "install" in this marketplace: Slack Incoming
 * Webhooks need no registered developer app (unlike Calendar/Ads/Social's
 * OAuth scaffolds) - a tenant generates the URL from Slack's own UI and
 * pastes it here. See docs/ARCHITECTURE.md -> "Slack notifications".
 */
function SlackCard() {
  const [status, setStatus] = useState<{ connected: boolean } | null>(null);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function refresh() {
    try {
      setStatus(await api.getSlackStatus());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load status");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      await api.setSlackWebhookUrl(webhookUrl);
      setWebhookUrl("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect Slack");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectSlack();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      await api.sendSlackTestMessage();
      setNote("Test message sent - check your Slack channel.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send test message");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppCard
      name="Slack"
      description="Post a message to Slack from any workflow - e.g. when a deal moves stage or a form is submitted."
    >
      {error && <p className="error">{error}</p>}
      {note && <p className="marketplace-note">{note}</p>}
      {!status ? null : !status.connected ? (
        <>
          <input
            placeholder="https://hooks.slack.com/services/..."
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
          />
          <button type="button" onClick={connect} disabled={busy || !webhookUrl.trim()}>
            Connect
          </button>
        </>
      ) : (
        <>
          <span className="marketplace-status">Connected</span>
          <button type="button" onClick={sendTest} disabled={busy}>
            Send test message
          </button>
          <button type="button" onClick={disconnect} disabled={busy}>
            Disconnect
          </button>
        </>
      )}
    </AppCard>
  );
}

function ComingSoonCard({ name, description }: { name: string; description: string }) {
  return (
    <AppCard name={name} description={description}>
      <span className="marketplace-status">Coming soon</span>
    </AppCard>
  );
}

function BuildYourOwnCard({ name, description }: { name: string; description: string }) {
  return (
    <AppCard name={name} description={description}>
      <Link to="/settings?tab=integrations">Connect via API</Link>
    </AppCard>
  );
}

export function Marketplace() {
  return (
    <section>
      <h2>App marketplace</h2>
      <p>Connect the tools your team already uses. Anything not listed here can usually still be connected with a private app token or webhook.</p>
      <p className="marketplace-note">
        Already connected something? Manage all your connections in one place in{" "}
        <Link to="/settings?tab=connectedApps">Settings &rarr; Connected apps</Link>.
      </p>

      <h3>Featured</h3>
      <div className="marketplace-grid">
        <GoogleCalendarCard />
        <SlackCard />
        <QuickBooksCard />
      </div>

      <h3>Ad platforms</h3>
      <p className="nova-hint">
        Built and ready to connect - but this app's own developer credentials for these platforms aren't registered yet, so
        "Connect" will show a clear error until that's set up.
      </p>
      <div className="marketplace-grid">
        <AdPlatformCards />
      </div>

      <h3>Social media scheduling</h3>
      <p className="nova-hint">Same credential-boundary note as the ad platforms above.</p>
      <div className="marketplace-grid">
        <SocialPlatformCards />
      </div>

      <h3>Calling</h3>
      <p className="nova-hint">
        Twilio uses an account ID + auth token (not OAuth) - connect it directly from{" "}
        <Link to="/settings?tab=account">Settings &rarr; Account</Link>.
      </p>

      <h3>Connect without code</h3>
      <div className="marketplace-grid">
        <AppCard
          name="Zapier, Make.com & n8n"
          description="Connect Nova to thousands of other apps using Zapier, Make.com, or n8n's own generic webhook/HTTP tools - no waiting on a marketplace listing."
        >
          <Link to="/automation-platforms">View setup guide</Link>
        </AppCard>
        <BuildYourOwnCard
          name="Typeform / any form tool"
          description="Create an incoming webhook endpoint for the object type you want (e.g. Contacts) and point the form's webhook at it - no auth header needed."
        />
      </div>

      <h3>Coming soon</h3>
      <div className="marketplace-grid">
        <ComingSoonCard name="Gmail" description="Log and send email from inside a contact record." />
        <ComingSoonCard name="Microsoft 365 / Outlook Calendar" description="Same two-way sync as Google Calendar, for Microsoft accounts." />
      </div>

      <h3>Build your own</h3>
      <p>
        Every integration above that isn't a one-click connect is built on the same platform you can use directly: private app
        tokens, outgoing webhooks, and incoming webhook URLs. Manage all of it in{" "}
        <Link to="/settings?tab=integrations">Settings &rarr; API &amp; Webhooks</Link>.
      </p>
    </section>
  );
}
