import { useEffect, useState } from "react";
import { api, type CrmRecordDto } from "./api.js";

interface ShareDto {
  id: string;
  recordId: string;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
  shareUrl: string;
}

/**
 * Per-recipient trackable share links, shared between SalesDocuments.tsx
 * and Videos.tsx - the two features are structurally identical
 * (salesDocumentsService.ts's createDocumentShare / videosService.ts's
 * createVideoShare), so this one component covers both via the
 * list/create functions passed in. See docs/ARCHITECTURE.md ->
 * "Per-recipient document/video tracking" for why this exists: the
 * original single shareable link every document/video already has is
 * anonymous by construction - this is the only way a view ends up on a
 * specific Contact's activity timeline.
 */
export function ShareWithContact({
  itemId,
  listShares,
  createShare,
}: {
  itemId: string;
  listShares: (itemId: string) => Promise<ShareDto[]>;
  createShare: (itemId: string, recordId: string) => Promise<ShareDto>;
}) {
  const [shares, setShares] = useState<ShareDto[]>([]);
  const [contacts, setContacts] = useState<CrmRecordDto[]>([]);
  const [recordId, setRecordId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function refresh() {
    listShares(itemId).then(setShares).catch(() => setShares([]));
  }

  useEffect(() => {
    refresh();
    api.listRecords("contact").then(setContacts).catch(() => setContacts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  async function share() {
    if (!recordId) return;
    setError(null);
    try {
      await createShare(itemId, recordId);
      setRecordId("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create share link");
    }
  }

  async function copy(shareUrl: string, shareId: string) {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(shareId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard can be blocked - the URL is still visible/selectable below.
    }
  }

  return (
    <div className="object-type-card">
      <strong>Share with a contact</strong>
      <p className="nova-hint">Each contact gets their own link - every view through it shows up on that contact's activity timeline.</p>
      {error && <p className="error">{error}</p>}

      <div className="inline-form">
        <select value={recordId} onChange={(e) => setRecordId(e.target.value)}>
          <option value="">Select a contact...</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.primaryLabel ?? c.id}
            </option>
          ))}
        </select>
        <button type="button" onClick={share} disabled={!recordId}>
          Create share link
        </button>
      </div>

      {shares.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Contact</th>
              <th>Views</th>
              <th>Last viewed</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shares.map((s) => {
              const contact = contacts.find((c) => c.id === s.recordId);
              return (
                <tr key={s.id}>
                  <td>{contact?.primaryLabel ?? s.recordId}</td>
                  <td>{s.viewCount}</td>
                  <td>{s.lastViewedAt ? new Date(s.lastViewedAt).toLocaleString() : "Never"}</td>
                  <td>
                    <button type="button" onClick={() => copy(s.shareUrl, s.id)}>
                      {copiedId === s.id ? "Copied!" : "Copy link"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
