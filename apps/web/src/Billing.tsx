import { useEffect, useState } from "react";
import { api, type BillingStatusDto } from "./api.js";
import { useSession } from "./session.js";

/** Reads the one-shot "?billing=success|cancelled" query param Stripe
 * Checkout redirects back with, shows it once, then strips it - same
 * pattern as Calendar.tsx's useCalendarRedirectResult. */
function useBillingRedirectResult(): string | null {
  const [result] = useState(() => new URLSearchParams(window.location.search).get("billing"));
  useEffect(() => {
    if (result) {
      const url = new URL(window.location.href);
      url.searchParams.delete("billing");
      window.history.replaceState({}, "", url.toString());
    }
  }, [result]);
  return result;
}

export function Billing() {
  const { me } = useSession();
  const redirectResult = useBillingRedirectResult();
  const [status, setStatus] = useState<BillingStatusDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setStatus(await api.getBillingStatus());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing status");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  if (!me.capabilities.includes("manage_billing")) {
    return (
      <section>
        <h2>Billing</h2>
        <p>You don't have access to Billing.</p>
      </section>
    );
  }

  async function subscribe() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.createCheckoutSession();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start checkout");
      setBusy(false);
    }
  }

  async function manage() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.createPortalSession();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open billing portal");
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Billing</h2>
      {redirectResult === "success" && <p>Subscription started - thanks!</p>}
      {redirectResult === "cancelled" && <p>Checkout was cancelled.</p>}
      {error && <p className="error">{error}</p>}

      {(() => {
        const active = status && "priceId" in status ? status : null;
        return active ? (
          <>
            <p>
              Plan status: <strong>{active.status}</strong>
              {active.currentPeriodEnd && <> - renews {new Date(active.currentPeriodEnd).toLocaleDateString()}</>}
            </p>
            <button type="button" onClick={manage} disabled={busy}>
              {busy ? "Redirecting..." : "Manage billing"}
            </button>
          </>
        ) : (
          <>
            <p>No active subscription.</p>
            <button type="button" onClick={subscribe} disabled={busy}>
              {busy ? "Redirecting..." : "Subscribe"}
            </button>
          </>
        );
      })()}
    </section>
  );
}
