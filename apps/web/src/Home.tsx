import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type HomeSummaryDto } from "./api.js";
import { useSession } from "./session.js";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function formatCurrency(amount: number): string {
  return amount.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const STAT_CARDS: { key: "contact" | "company" | "deal" | "ticket"; label: string; to: string; icon: string }[] = [
  { key: "contact", label: "Contacts", to: "/objects/contact", icon: "\u{1F464}" },
  { key: "company", label: "Companies", to: "/objects/company", icon: "\u{1F3E2}" },
  { key: "deal", label: "Deals", to: "/deals", icon: "\u{1F4B0}" },
  { key: "ticket", label: "Tickets", to: "/objects/ticket", icon: "\u{1F3AB}" },
];

const QUICK_LINKS: { label: string; to: string }[] = [
  { label: "New contact", to: "/objects/contact" },
  { label: "New deal", to: "/deals" },
  { label: "Website tracking", to: "/tracking" },
  { label: "Reports", to: "/reports" },
];

/**
 * The app's actual landing page (added 2026-12-02 - previously the index
 * route just redirected straight to the Contacts list, App.tsx). The
 * single biggest first-impression gap in a look-and-feel pass: a CRM that
 * opens cold on a raw record table, with zero account overview, doesn't
 * read as a finished product even when every individual feature works.
 * Deliberately bounded scope - see homeService.ts's doc comment for what
 * this intentionally does NOT attempt yet (tasks due today, open-vs-closed
 * pipeline filtering) and why.
 */
export function Home() {
  const { me } = useSession();
  const [summary, setSummary] = useState<HomeSummaryDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getHomeSummary()
      .then(setSummary)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }, []);

  return (
    <section className="home-page">
      <div className="home-greeting">
        <h2>
          {greeting()}, {me.name.split(" ")[0]}
        </h2>
        <p className="nova-hint">
          {new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
        </p>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="home-stat-grid">
        {STAT_CARDS.map((card) => (
          <Link to={card.to} key={card.key} className="home-stat-card">
            <span className="home-stat-icon" aria-hidden="true">
              {card.icon}
            </span>
            <span className="home-stat-value">{summary ? (summary.counts[card.key] ?? 0) : "–"}</span>
            <span className="home-stat-label">{card.label}</span>
          </Link>
        ))}
        <div className="home-stat-card home-stat-card-value">
          <span className="home-stat-icon" aria-hidden="true">
            {"\u{1F4C8}"}
          </span>
          <span className="home-stat-value">{summary ? formatCurrency(summary.openDealValue) : "–"}</span>
          <span className="home-stat-label">Total deal value</span>
        </div>
      </div>

      <div className="home-columns">
        <div className="object-type-card home-activity">
          <strong>Recent activity</strong>
          {summary && summary.recentActivity.length === 0 && (
            <p className="nova-hint">Nothing yet - activity across your account will show up here.</p>
          )}
          {summary && summary.recentActivity.length > 0 && (
            <ul className="home-activity-list">
              {summary.recentActivity.map((a) => (
                <li key={a.id}>
                  <span className="home-activity-summary">
                    <strong>{a.actorName}</strong> {a.action.replace(/[._]/g, " ")}
                  </span>
                  <span className="home-activity-time">{timeAgo(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="object-type-card home-quick-links">
          <strong>Quick links</strong>
          <ul>
            {QUICK_LINKS.map((l) => (
              <li key={l.to}>
                <Link to={l.to}>{l.label}</Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
