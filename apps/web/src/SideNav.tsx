import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useObjectTypes } from "./objectTypesContext.js";
import { BASE_GROUPS, KNOWN_OBJECT_TYPES, type NavGroup } from "./navGroups.js";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const ICONS: Record<string, ReactNode> = {
  CRM: (
    <Icon>
      <circle cx="12" cy="8" r="3.2" />
      <path d="M5 20c0-3.5 3.1-6.2 7-6.2s7 2.7 7 6.2" />
    </Icon>
  ),
  Marketing: (
    <Icon>
      <path d="M3 9.5v5h2.5L14 20V4L5.5 9.5H3z" />
      <path d="M14.5 10a3 3 0 010 4.5" />
    </Icon>
  ),
  Sales: (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <text x="12" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor" stroke="none">
        $
      </text>
    </Icon>
  ),
  Service: (
    <Icon>
      <path d="M4.5 14v-1.5a7.5 7.5 0 0115 0V14" />
      <rect x="3" y="14" width="4" height="6" rx="1.5" />
      <rect x="17" y="14" width="4" height="6" rx="1.5" />
    </Icon>
  ),
  Automation: (
    <Icon>
      <path d="M13 3 4 14h6l-1 7 9-11h-6l1-7z" fill="currentColor" stroke="none" />
    </Icon>
  ),
  Reporting: (
    <Icon>
      <line x1="4" y1="20" x2="20" y2="20" />
      <rect x="6" y="12" width="3" height="7" fill="currentColor" stroke="none" />
      <rect x="12" y="8" width="3" height="11" fill="currentColor" stroke="none" />
      <rect x="18" y="14" width="3" height="5" fill="currentColor" stroke="none" />
    </Icon>
  ),
  Tools: (
    <Icon>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </Icon>
  ),
  "Custom objects": (
    <Icon>
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </Icon>
  ),
};

const HOME_ICON = (
  <Icon>
    <path d="M4 11.5 12 4l8 7.5" />
    <path d="M6 10v9h5v-5h2v5h5v-9" />
  </Icon>
);

/**
 * HubSpot-style left icon rail, replacing the old top hub-tab row
 * (HubNav.tsx) - a narrow column of hub icons, each opening a flyout panel
 * of its links to the right on click, instead of a horizontal tab strip.
 * Same open/close interaction model as the old HubNav (single open panel,
 * outside-click/Escape/navigation close it).
 */
export function SideNav() {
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

  useEffect(() => {
    setOpenGroup(null);
  }, [location.pathname]);

  return (
    <nav className="side-nav" ref={navRef}>
      <NavLink to="/" end className={({ isActive }) => (isActive ? "side-nav-icon-link active" : "side-nav-icon-link")} title="Home">
        {HOME_ICON}
      </NavLink>
      {groups.map((group) => {
        const isActiveGroup = group.items.some((item) => location.pathname.startsWith(item.to));
        return (
          <div className="side-nav-item" key={group.label}>
            <button
              type="button"
              className={isActiveGroup ? "side-nav-icon-button active" : "side-nav-icon-button"}
              aria-expanded={openGroup === group.label}
              title={group.label}
              onClick={() => setOpenGroup((g) => (g === group.label ? null : group.label))}
            >
              {ICONS[group.label] ?? ICONS["Custom objects"]}
            </button>
            {openGroup === group.label && (
              <div className="side-nav-flyout">
                <div className="side-nav-flyout-title">{group.label}</div>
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
