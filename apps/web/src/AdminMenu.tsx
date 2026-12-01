import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";

/**
 * The gear-icon Settings menu - always visible in the header's top row, not
 * buried at the bottom of a long nav list. This is the single biggest fix
 * for "where is the settings page" - it's now in the exact spot every
 * HubSpot-pattern app puts it.
 */
export function AdminMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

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
    <div className="admin-menu" ref={ref}>
      <button
        type="button"
        className="admin-menu-trigger"
        aria-label="Settings"
        aria-expanded={open}
        title="Settings"
        onClick={() => setOpen((o) => !o)}
      >
        ⚙
      </button>
      {open && (
        <div className="admin-menu-dropdown">
          <NavLink
            to="/settings"
            className={({ isActive }) => (isActive ? "hub-nav-dropdown-link active" : "hub-nav-dropdown-link")}
            onClick={() => setOpen(false)}
          >
            Settings
          </NavLink>
          <NavLink
            to="/billing"
            className={({ isActive }) => (isActive ? "hub-nav-dropdown-link active" : "hub-nav-dropdown-link")}
            onClick={() => setOpen(false)}
          >
            Billing
          </NavLink>
        </div>
      )}
    </div>
  );
}
