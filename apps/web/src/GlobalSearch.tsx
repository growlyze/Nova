import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "./api.js";

interface SearchGroup {
  objectType: string;
  objectLabel: string;
  records: { id: string; label: string }[];
}

/**
 * Header global search (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Global search") - HubSpot-style top-nav search across every core object
 * type at once, grouped by type. Same open/close interaction (outside
 * click, Escape) as NotificationBell/AccountMenu, debounced the same
 * 300ms RecordSidebar.tsx's association picker already uses for its own
 * type-ahead.
 */
export function GlobalSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setGroups([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timeout = setTimeout(() => {
      api
        .globalSearch(trimmed)
        .then((result) => setGroups(result))
        .catch(() => setGroups([]))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(timeout);
  }, [query]);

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

  function goTo(objectType: string, id: string) {
    setOpen(false);
    setQuery("");
    navigate(`/objects/${objectType}/${id}`);
  }

  const trimmed = query.trim();
  const showDropdown = open && trimmed.length >= 2;

  return (
    <div className="global-search" ref={ref}>
      <input
        type="search"
        placeholder="Search contacts, companies, deals..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        className="global-search-input"
      />
      {showDropdown && (
        <div className="global-search-dropdown">
          {loading ? (
            <p className="nova-hint">Searching...</p>
          ) : groups.length === 0 ? (
            <p className="empty-state">No matches for "{trimmed}".</p>
          ) : (
            groups.map((group) => (
              <div key={group.objectType} className="global-search-group">
                <div className="global-search-group-label">{group.objectLabel}</div>
                <ul className="global-search-list">
                  {group.records.map((record) => (
                    <li key={record.id}>
                      <button type="button" className="global-search-item" onClick={() => goTo(group.objectType, record.id)}>
                        {record.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
