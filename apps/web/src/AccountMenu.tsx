import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { useSession } from "./session.js";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

/**
 * HubSpot-style avatar dropdown - the account-level menu, distinct from the
 * AdminMenu gear (Settings/Billing). Only links to real Nova destinations;
 * HubSpot's marketing-only items (Academy, Checklists, Product Updates, ...)
 * have no equivalent here and are deliberately omitted rather than faked.
 */
export function AccountMenu() {
  const { me, logout } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const canManageTeam = me.capabilities.includes("manage_team");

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

  return (
    <div className="account-menu" ref={ref}>
      <button
        type="button"
        className="account-menu-trigger"
        aria-label="Account"
        aria-expanded={open}
        title={me.name}
        onClick={() => setOpen((o) => !o)}
      >
        {initials(me.name)}
      </button>
      {open && (
        <div className="account-menu-dropdown">
          <div className="account-menu-header">
            <div className="account-menu-avatar">{initials(me.name)}</div>
            <div>
              <div className="account-menu-name">{me.name}</div>
              <div className="account-menu-email">{me.email}</div>
            </div>
          </div>
          <NavLink to="/profile" className="hub-nav-dropdown-link" onClick={() => setOpen(false)}>
            Profile &amp; Preferences
          </NavLink>
          <div className="account-menu-divider" />
          <div className="account-menu-tenant">
            {me.tenantName}
            <span className="account-menu-tenant-id">ID {me.tenantId}</span>
          </div>
          {canManageTeam && (
            <NavLink
              to="/settings?tab=team&invite=1"
              className="hub-nav-dropdown-link"
              onClick={() => setOpen(false)}
            >
              Create a user
            </NavLink>
          )}
          <NavLink to="/billing" className="hub-nav-dropdown-link" onClick={() => setOpen(false)}>
            Account &amp; Billing
          </NavLink>
          <div className="account-menu-divider" />
          <button type="button" className="hub-nav-dropdown-link account-menu-signout" onClick={logout}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
