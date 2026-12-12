import type { TenantDb } from "@nova/db";
import type { RecordViewer } from "../records/recordsService.js";

/**
 * Global header search (HubSpot's top-nav search) - a fresh, cross-object-
 * type fan-out, not built on recordsService.ts's listRecords `search` param:
 * that one matches CrmRecord.primaryLabel, which the UI never actually sets
 * (every create form omits it - see ObjectWorkspace.tsx/Quotes.tsx/etc.),
 * so in practice it matches almost nothing. This searches each type's own
 * real display property/properties inside `properties` instead.
 *
 * Deliberately excludes "child"/join object types a user wouldn't search
 * for directly by name (quote_line_item, price_book_entry, ticket_reply,
 * canned_reply, page_theme) - same object types HubSpot's own global search
 * omits (line items aren't independently searchable there either).
 *
 * Bounded, not exhaustive: each type's candidate pool is its most recent
 * SEARCH_CANDIDATE_LIMIT records, filtered in application code (properties
 * is a JSON blob - same "fetch and filter" convention recordsService.ts's
 * listRecords ad hoc filter path already uses, see its comment there). A
 * match outside that recency window won't surface - an accepted, documented
 * tradeoff over either an unbounded full-table fetch per keystroke or a
 * separate DB-level JSON-path query per (type, property) combination. See
 * docs/ARCHITECTURE.md -> "Global search".
 */

const SEARCHABLE_OBJECT_TYPES = [
  "contact",
  "company",
  "deal",
  "ticket",
  "meeting",
  "campaign",
  "task",
  "product",
  "price_book",
  "quote",
];

/** Which properties to search (all of them) and prefer for display (first
 * non-empty wins), per object type. `contact` is handled specially in
 * labelFor below (first + last name joined) rather than listed here. */
const DISPLAY_PROPERTIES: Record<string, string[]> = {
  contact: ["first_name", "last_name", "email"],
  company: ["name", "domain"],
  deal: ["name"],
  ticket: ["subject"],
  meeting: ["title"],
  campaign: ["name"],
  task: ["subject"],
  product: ["name", "sku"],
  price_book: ["name"],
  quote: ["name"],
};

const SEARCH_CANDIDATE_LIMIT = 200;
const MAX_RESULTS_PER_TYPE = 5;

export interface GlobalSearchGroup {
  objectType: string;
  objectLabel: string;
  records: { id: string; label: string }[];
}

function labelFor(objectType: string, properties: Record<string, unknown>, primaryLabel: string | null): string {
  if (objectType === "contact") {
    const name = [properties.first_name, properties.last_name].filter(Boolean).join(" ").trim();
    if (name) return name;
    if (properties.email) return String(properties.email);
    return primaryLabel ?? "Unnamed contact";
  }
  for (const key of DISPLAY_PROPERTIES[objectType] ?? []) {
    const value = properties[key];
    if (value !== undefined && value !== null && value !== "") return String(value);
  }
  return primaryLabel ?? "Untitled";
}

export async function globalSearch(
  db: TenantDb,
  tenantId: string,
  query: string,
  viewer: RecordViewer,
): Promise<GlobalSearchGroup[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const objectTypes = await db.objectTypeDefinition.findMany({
    where: { tenantId, name: { in: SEARCHABLE_OBJECT_TYPES } },
  });

  const results: GlobalSearchGroup[] = [];
  for (const type of objectTypes) {
    const candidates = await db.crmRecord.findMany({
      where: {
        tenantId,
        objectTypeId: type.id,
        deletedAt: null,
        ...(viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: viewer.teamIds } }] }),
      },
      orderBy: { createdAt: "desc" },
      take: SEARCH_CANDIDATE_LIMIT,
    });

    const searchProps = type.name === "contact" ? ["first_name", "last_name", "email"] : DISPLAY_PROPERTIES[type.name] ?? [];
    const matches = candidates.filter((record) => {
      const props = record.properties as Record<string, unknown>;
      return searchProps.some((key) => String(props[key] ?? "").toLowerCase().includes(q));
    });

    if (matches.length === 0) continue;
    results.push({
      objectType: type.name,
      objectLabel: type.label,
      records: matches
        .slice(0, MAX_RESULTS_PER_TYPE)
        .map((record) => ({ id: record.id, label: labelFor(type.name, record.properties as Record<string, unknown>, record.primaryLabel) })),
    });
  }

  return results;
}
