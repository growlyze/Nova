import { useEffect, useState } from "react";
import { api, type SlaStatusDto } from "./api.js";

const STATUS_LABEL: Record<SlaStatusDto["status"], string> = {
  on_track: "On track",
  at_risk: "At risk",
  overdue: "Overdue",
};

function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const hours = Math.floor(abs / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * HubSpot-style SLA countdown pills on a record's detail view (added
 * 2026-12-07) - one pill per currently-matching active SlaRule on this
 * object type, fed by slaService.ts's getSlaStatusForRecord. Renders
 * nothing for any record whose object type has no active SLA rules (the
 * overwhelming majority), so this is safe to mount unconditionally on
 * every object type with no per-object-type branching here either.
 */
export function SlaCountdown({ objectType, recordId }: { objectType: string; recordId: string }) {
  const [entries, setEntries] = useState<SlaStatusDto[] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    api
      .getSlaStatus(objectType, recordId)
      .then((result) => {
        if (!cancelled) setEntries(result);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [objectType, recordId]);

  // Recomputes the displayed remaining/overdue time every 30s from the
  // already-fetched dueAt - no re-fetch needed, the server-side matching
  // result doesn't change between polls as often as the display should.
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  if (!entries || entries.length === 0) return null;

  return (
    <div className="sla-countdown-row">
      {entries.map((entry) => {
        const diffMs = new Date(entry.dueAt).getTime() - now;
        const timeLabel = diffMs >= 0 ? `Due in ${formatDuration(diffMs)}` : `Overdue by ${formatDuration(diffMs)}`;
        return (
          <span key={entry.ruleId} className={`sla-pill sla-pill-${entry.status}`} title={`${entry.name} - ${STATUS_LABEL[entry.status]}`}>
            {entry.name}: {timeLabel}
          </span>
        );
      })}
    </div>
  );
}
