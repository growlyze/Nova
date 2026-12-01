import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useObjectTypes } from "./objectTypesContext.js";
import { BASE_GROUPS, KNOWN_OBJECT_TYPES, type NavGroup } from "./navGroups.js";

/**
 * HubSpot-style top nav: one row of "hub" tabs, each opening a dropdown of
 * its links on click - not a single endless sidebar with every feature
 * permanently expanded at once. Only one dropdown open at a time; closes on
 * an outside click, Escape, or picking a link.
 */
export function HubNav() {
  const { objectTypes } = useObjectTypes();
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);

  const customTypes = objectTypes.filter((t) => !KNOWN_OBJECT_TYPES.has(t.name));
  const groups: NavGroup[] =
    customTypes.length > 0
      ? [...BASE_GROUPS, { label: "Custom objects", items: customTypes.map((t) => ({ to: `/objects/${t.name}`, label: t.pluralLabel })) }]
      : BASE_GROUPS;

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenGroup(null);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenGroup(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // A link click navigates (location changes) - close whichever dropdown
  // was open so it doesn't stay hanging over the new page.
  useEffect(() => {
    setOpenGroup(null);
  }, [location.pathname]);

  return (
    <nav className="hub-nav" ref={navRef}>
      {groups.map((group) => {
        const isActiveGroup = group.items.some((item) => location.pathname.startsWith(item.to));
        return (
          <div className="hub-nav-item" key={group.label}>
            <button
              type="button"
              className={isActiveGroup ? "hub-nav-tab active" : "hub-nav-tab"}
              aria-expanded={openGroup === group.label}
              onClick={() => setOpenGroup((g) => (g === group.label ? null : group.label))}
            >
              {group.label}
              <span className="hub-nav-caret">▾</span>
            </button>
            {openGroup === group.label && (
              <div className="hub-nav-dropdown">
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => (isActive ? "hub-nav-dropdown-link active" : "hub-nav-dropdown-link")}
                  >
                    {item.label}
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
