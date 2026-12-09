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

/**
 * Settings -> Connected apps (added 2026-12-04) - the consolidated
 * "what's connected right now, across every category" view HubSpot keeps
 * separate from its public App Marketplace. Marketplace.tsx stays the
 * discovery/connect surface; this page is where you come back to see and
 * manage everything already connected in one place, without re-browsing
 * the whole marketplace grid. Every row here calls the exact same
 * disconnect function the matching Marketplace card would, so state stays
 * consistent whichever page you use - see docs/ARCHITECTURE.md ->
 * "Connected apps (Settings) vs Marketplace".
 */

type RowStatus = "connected" | "not_connected" | "loading" | "error";

function StatusPill({ status }: { status: RowStatus }) {
  if (status === "loading") return <span className="nova-hint">Loading...</span>;
  if (status === "error") return <span className="status-pill status-pill-2">Error</span>;
  return <span className={`status-pill status-pill-${status === "connected" ? 1 : 3}`}>{status === "connected" ? "Connected" : "Not connected"}</span>;
}

function AppRow({
  name,
  category,
  status,
  detail,
  onDisconnect,
  busy,
}: {
  name: string;
  category: string;
  status: RowStatus;
  detail?: string;
  onDisconnect?: () => void;
  busy?: boolean;
}) {
  return (
    <tr>
      <td>{name}</td>
      <td>{category}</td>
      <td>
        <StatusPill status={status} />
        {detail && <span className="nova-hint"> {detail}</span>}
      </td>
      <td className="settings-table-actions">
        {status === "connected" && onDisconnect && (
          <button type="button" className="btn-danger-link" onClick={onDisconnect} disabled={busy}>
            Disconnect
          </button>
        )}
        {status === "not_connected" && (
          <Link to="/marketplace" className="link-button">
            Connect
          </Link>
        )}
      </td>
    </tr>
  );
}

function useCalendarRow() {
  const [status, setStatus] = useState<CalendarStatusDto | null>(null);
  const [rowStatus, setRowStatus] = useState<RowStatus>("loading");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const s = await api.getCalendarStatus();
      setStatus(s);
      setRowStatus(s.connected ? "connected" : "not_connected");
    } catch {
      setRowStatus("error");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectCalendar();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return {
    row: (
      <AppRow
        key="google-calendar"
        name="Google Calendar"
        category="Calendar & scheduling"
        status={rowStatus}
        detail={status?.connected ? `as ${status.googleEmail}` : undefined}
        onDisconnect={disconnect}
        busy={busy}
      />
    ),
  };
}

function useQuickBooksRow() {
  const [status, setStatus] = useState<QuickBooksStatusDto | null>(null);
  const [rowStatus, setRowStatus] = useState<RowStatus>("loading");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const s = await api.getQuickBooksStatus();
      setStatus(s);
      setRowStatus(s.connected ? "connected" : "not_connected");
    } catch {
      setRowStatus("error");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectQuickBooks();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return {
    row: (
      <AppRow
        key="quickbooks"
        name="QuickBooks"
        category="Accounting"
        status={rowStatus}
        detail={status?.connected && status.realmId ? `company ${status.realmId}` : undefined}
        onDisconnect={disconnect}
        busy={busy}
      />
    ),
  };
}

function useSlackRow() {
  const [rowStatus, setRowStatus] = useState<RowStatus>("loading");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const s = await api.getSlackStatus();
      setRowStatus(s.connected ? "connected" : "not_connected");
    } catch {
      setRowStatus("error");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectSlack();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return {
    row: <AppRow key="slack" name="Slack" category="Communication" status={rowStatus} onDisconnect={disconnect} busy={busy} />,
  };
}

const AD_PLATFORMS: { platform: AdPlatform; name: string }[] = [
  { platform: "GOOGLE_ADS", name: "Google Ads" },
  { platform: "FACEBOOK_ADS", name: "Facebook Ads" },
  { platform: "LINKEDIN_ADS", name: "LinkedIn Ads" },
  { platform: "TIKTOK_ADS", name: "TikTok Ads" },
];

function useAdRows() {
  const [connections, setConnections] = useState<AdConnectionDto[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyPlatform, setBusyPlatform] = useState<AdPlatform | null>(null);

  async function refresh() {
    try {
      setConnections(await api.listAdConnections());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function disconnect(platform: AdPlatform) {
    setBusyPlatform(platform);
    try {
      await api.disconnectAdAccount(platform);
      await refresh();
    } finally {
      setBusyPlatform(null);
    }
  }

  const rows = AD_PLATFORMS.map((p) => {
    const status: RowStatus = loadFailed ? "error" : connections === null ? "loading" : connections.some((c) => c.platform === p.platform) ? "connected" : "not_connected";
    return (
      <AppRow
        key={p.platform}
        name={p.name}
        category="Advertising"
        status={status}
        onDisconnect={() => disconnect(p.platform)}
        busy={busyPlatform === p.platform}
      />
    );
  });

  return { rows };
}

const SOCIAL_PLATFORMS: { platform: SocialPlatform; name: string }[] = [
  { platform: "FACEBOOK", name: "Facebook Pages" },
  { platform: "LINKEDIN", name: "LinkedIn" },
  { platform: "TWITTER", name: "X (Twitter)" },
];

function useSocialRows() {
  const [connections, setConnections] = useState<SocialConnectionDto[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyPlatform, setBusyPlatform] = useState<SocialPlatform | null>(null);

  async function refresh() {
    try {
      setConnections(await api.listSocialConnections());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function disconnect(platform: SocialPlatform) {
    setBusyPlatform(platform);
    try {
      await api.disconnectSocialAccount(platform);
      await refresh();
    } finally {
      setBusyPlatform(null);
    }
  }

  const rows = SOCIAL_PLATFORMS.map((p) => {
    const status: RowStatus = loadFailed ? "error" : connections === null ? "loading" : connections.some((c) => c.platform === p.platform) ? "connected" : "not_connected";
    return (
      <AppRow
        key={p.platform}
        name={p.name}
        category="Social media"
        status={status}
        onDisconnect={() => disconnect(p.platform)}
        busy={busyPlatform === p.platform}
      />
    );
  });

  return { rows };
}

export function ConnectedApps() {
  const { row: calendarRow } = useCalendarRow();
  const { row: quickBooksRow } = useQuickBooksRow();
  const { row: slackRow } = useSlackRow();
  const { rows: adRows } = useAdRows();
  const { rows: socialRows } = useSocialRows();

  return (
    <div className="settings-section">
      <h3>Connected apps</h3>
      <p className="nova-hint">Everything connected across Nova in one place. To connect something new, visit the <Link to="/marketplace">Marketplace</Link>.</p>
      <table>
        <thead>
          <tr>
            <th>App</th>
            <th>Category</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {calendarRow}
          {adRows}
          {socialRows}
          {slackRow}
          {quickBooksRow}
        </tbody>
      </table>
    </div>
  );
}
