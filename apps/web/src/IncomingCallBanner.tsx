import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type NotificationDto } from "./api.js";

const POLL_MS = 5_000;
// A toast only "pops" for a notification created in roughly the last ring
// window - without this, logging in later would surface an hour-old
// inbound call as if it just happened.
const POP_WINDOW_MS = 25_000;

/**
 * Inbound call record-pop (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Inbound call record-pop notification") - a real, open request on
 * HubSpot's own Ideas Forum: surface the matched contact the moment an
 * inbound call comes in, app-wide, not just on the Calling page. Mounted
 * once in Layout.tsx (same as NotificationBell) so it keeps working no
 * matter what page the rep is looking at.
 *
 * Reuses the existing Notification center rather than a parallel
 * mechanism - this is just a second, faster-polling reader of the same
 * `GET /notifications` the bell already uses, filtered to this
 * notification's own `type` and a short recency window. No websocket/SSE
 * layer exists in this app (see docs/ARCHITECTURE.md -> "Notification
 * center"), so 5s is the fastest existing poll precedent
 * (Conversations.tsx's own message poll) - fast enough to catch a call
 * while it's still ringing, without inventing a new cadence.
 */
export function IncomingCallBanner() {
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<NotificationDto[]>([]);
  const dismissedIds = useRef(new Set<string>());

  useEffect(() => {
    async function poll() {
      try {
        const recent = await api.listNotifications({ unreadOnly: true, limit: 10 });
        const cutoff = Date.now() - POP_WINDOW_MS;
        const fresh = recent.filter(
          (n) => n.type === "inbound_call" && !dismissedIds.current.has(n.id) && new Date(n.createdAt).getTime() >= cutoff,
        );
        if (fresh.length > 0) setToasts((prev) => [...prev, ...fresh.filter((n) => !prev.some((p) => p.id === n.id))]);
      } catch {
        // transient - next poll will retry
      }
    }
    poll();
    const interval = setInterval(poll, POLL_MS);
    return () => clearInterval(interval);
  }, []);

  function dismiss(id: string) {
    dismissedIds.current.add(id);
    setToasts((prev) => prev.filter((n) => n.id !== id));
    api.markNotificationRead(id).catch(() => {});
  }

  function viewContact(n: NotificationDto) {
    dismiss(n.id);
    if (n.linkUrl) navigate(n.linkUrl);
  }

  if (toasts.length === 0) return null;

  return (
    <div className="incoming-call-banner-stack">
      {toasts.map((n) => (
        <div key={n.id} className="incoming-call-banner">
          <span aria-hidden="true">&#128222;</span>
          <span className="incoming-call-banner-message">{n.message}</span>
          <div className="incoming-call-banner-actions">
            {n.linkUrl && (
              <button type="button" onClick={() => viewContact(n)}>
                View contact
              </button>
            )}
            <button type="button" className="link-button" onClick={() => dismiss(n.id)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
