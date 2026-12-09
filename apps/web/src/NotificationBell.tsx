import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type NotificationDto } from "./api.js";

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

/**
 * Notification center (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Notification center") - HubSpot-style header bell. Same open/close
 * interaction (outside click, Escape) as AccountMenu/AdminMenu, and the
 * same poll-not-push mechanism as Conversations.tsx's own 5s refresh - no
 * websocket/SSE layer exists in this app (see docs/ROADMAP.md), so the
 * unread badge polls `/notifications/unread-count` rather than pushing.
 * Polls regardless of which page is open (lives in Layout.tsx's header),
 * so the badge stays current app-wide, not just while this exact page is
 * mounted.
 */
export function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  async function refreshCount() {
    try {
      const { count } = await api.getUnreadNotificationCount();
      setUnreadCount(count);
    } catch {
      // transient - next poll will retry
    }
  }

  useEffect(() => {
    refreshCount();
    const interval = setInterval(refreshCount, 20_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !loaded) {
      try {
        setNotifications(await api.listNotifications({ limit: 25 }));
        setLoaded(true);
      } catch {
        setNotifications([]);
      }
    }
    if (next) refreshCount(); // catch anything that arrived since the last poll
  }

  async function openNotification(n: NotificationDto) {
    setOpen(false);
    if (!n.read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      api.markNotificationRead(n.id).catch(() => {});
    }
    if (n.linkUrl) navigate(n.linkUrl);
  }

  async function markAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);
    await api.markAllNotificationsRead().catch(() => {});
  }

  return (
    <div className="notification-bell" ref={ref}>
      <button
        type="button"
        className="notification-bell-trigger"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={toggle}
      >
        <span aria-hidden="true">&#128276;</span>
        {unreadCount > 0 && <span className="notification-bell-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {open && (
        <div className="notification-bell-dropdown">
          <div className="notification-bell-header">
            <strong>Notifications</strong>
            {unreadCount > 0 && (
              <button type="button" className="link-button" onClick={markAllRead}>
                Mark all as read
              </button>
            )}
          </div>
          {!loaded ? (
            <p className="nova-hint">Loading...</p>
          ) : notifications.length === 0 ? (
            <p className="empty-state">No notifications yet.</p>
          ) : (
            <ul className="notification-bell-list">
              {notifications.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={`notification-bell-item${n.read ? "" : " notification-bell-item-unread"}`}
                    onClick={() => openNotification(n)}
                  >
                    <span>{n.message}</span>
                    <span className="nova-hint">{timeAgo(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
