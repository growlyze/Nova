import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type ConversationDto, type ConversationMessageDto, type UserDto } from "./api.js";
import { useSession } from "./session.js";

function ThreadView({ conversation, onChanged }: { conversation: ConversationDto; onChanged: () => void }) {
  const [messages, setMessages] = useState<ConversationMessageDto[]>([]);
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const lastMessageAtRef = useRef<string | undefined>(undefined);

  async function loadAll() {
    try {
      const all = await api.listConversationMessages(conversation.id);
      setMessages(all);
      lastMessageAtRef.current = all[all.length - 1]?.createdAt;
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load messages");
    }
  }

  useEffect(() => {
    setMessages([]);
    loadAll();
    api.listUsers().then(setUsers).catch(() => setUsers([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id]);

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const newer = await api.listConversationMessages(conversation.id, lastMessageAtRef.current);
        if (newer.length > 0) {
          setMessages((prev) => [...prev, ...newer]);
          lastMessageAtRef.current = newer[newer.length - 1].createdAt;
        }
      } catch {
        // transient - next poll will retry
      }
    }, 3000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    try {
      const sent = await api.sendConversationMessage(conversation.id, reply);
      setMessages((prev) => [...prev, sent]);
      lastMessageAtRef.current = sent.createdAt;
      setReply("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reply");
    }
  }

  async function setStatus(status: "OPEN" | "CLOSED") {
    await api.updateConversation(conversation.id, { status });
    onChanged();
  }

  async function assign(userId: string) {
    await api.updateConversation(conversation.id, { assignedToUserId: userId || null });
    onChanged();
  }

  return (
    <div className="conversation-thread">
      <div className="conversation-thread-header">
        <strong>
          {conversation.channel === "EMAIL"
            ? (conversation.subject ?? "(no subject)")
            : (conversation.visitorName ?? conversation.visitorEmail ?? "Visitor")}
        </strong>
        {conversation.channel === "EMAIL" && conversation.visitorEmail && (
          <span className="nova-hint">{conversation.visitorEmail}</span>
        )}
        <select value={conversation.status} onChange={(e) => setStatus(e.target.value as "OPEN" | "CLOSED")}>
          <option value="OPEN">Open</option>
          <option value="CLOSED">Closed</option>
        </select>
        <select value={conversation.assignedToUserId ?? ""} onChange={(e) => assign(e.target.value)}>
          <option value="">Unassigned</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="conversation-messages">
        {messages.map((m) => (
          <div key={m.id} className={m.senderType === "VISITOR" ? "conversation-msg visitor" : "conversation-msg agent"}>
            {m.senderType === "BOT" && <span className="nova-hint">Bot: </span>}
            {m.body}
          </div>
        ))}
        {messages.length === 0 && <p>No messages yet.</p>}
      </div>
      <form className="inline-form" onSubmit={send}>
        <input placeholder="Reply..." value={reply} onChange={(e) => setReply(e.target.value)} />
        <button type="submit" disabled={!reply.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

export function Conversations() {
  const { me } = useSession();
  const [conversations, setConversations] = useState<ConversationDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailAddress, setEmailAddress] = useState<string | null>(null);
  const [emailPanelOpen, setEmailPanelOpen] = useState(false);

  function toggleEmailPanel() {
    setEmailPanelOpen((open) => !open);
    if (!emailAddress) {
      api.getInboundEmailAddress().then((r) => setEmailAddress(r.url)).catch(() => {});
    }
  }

  async function refresh() {
    try {
      const result = await api.listConversations();
      setConversations(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations");
    }
  }

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const widgetUrl = `${window.location.origin}/public/chat/${me.tenantSlug}/widget`;

  return (
    <section>
      <h2>Conversations</h2>
      <p>
        Embed the chat widget on your site with an <code>&lt;iframe&gt;</code> - visitors chat without creating an
        account, and new conversations show up here.
      </p>
      <label>
        Embed snippet
        <textarea
          readOnly
          rows={2}
          className="embed-snippet"
          value={`<iframe src="${widgetUrl}" width="360" height="520" frameborder="0"></iframe>`}
          onClick={(e) => (e.target as HTMLTextAreaElement).select()}
        />
      </label>

      <button type="button" className="link-button" onClick={toggleEmailPanel}>
        {emailPanelOpen ? "Hide" : "Connect an inbox"} to bring email replies in here too
      </button>
      {emailPanelOpen && (
        <div className="settings-section">
          <h3>Inbound email address</h3>
          <p className="nova-hint">
            Point an inbound-email provider (e.g. SendGrid's Inbound Parse, Postmark's inbound webhook, Mailgun
            Routes) at this URL, configured to POST each received email as JSON ({"{"}from, subject, text{"}"}). A
            reply you send from a thread here goes out as a real email, and the recipient's reply comes back into
            the same thread.
          </p>
          {emailAddress ? (
            <textarea
              readOnly
              rows={2}
              className="embed-snippet"
              value={emailAddress}
              onClick={(e) => (e.target as HTMLTextAreaElement).select()}
            />
          ) : (
            <p>Loading...</p>
          )}
        </div>
      )}

      {error && <p className="error">{error}</p>}
      <div className="conversations-layout">
        <ul className="conversation-list">
          {conversations.map((c) => (
            <li
              key={c.id}
              className={c.id === selectedId ? "conversation-list-item active" : "conversation-list-item"}
              onClick={() => setSelectedId(c.id)}
            >
              <strong>{c.channel === "EMAIL" ? (c.subject ?? "(no subject)") : (c.visitorName ?? c.visitorEmail ?? "Visitor")}</strong>
              <span className="role-badge">{c.channel === "EMAIL" ? "Email" : "Chat"}</span>
              <span className="role-badge">{c.status}</span>
              <p>{c.lastMessage?.body ?? "(no messages yet)"}</p>
            </li>
          ))}
          {conversations.length === 0 && <li>No conversations yet.</li>}
        </ul>
        {selected && <ThreadView key={selected.id} conversation={selected} onChanged={refresh} />}
      </div>
    </section>
  );
}
