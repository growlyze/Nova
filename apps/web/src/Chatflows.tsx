import { Fragment, useEffect, useState, type FormEvent } from "react";
import { api, type ChatflowDto, type ChatflowNodeDto } from "./api.js";

/**
 * Chatflows (added 2026-12-11) - a rule-based, if/then branching bot for
 * the public chat widget. Deliberately distinct from the AI assistant
 * (session-gated, LLM-driven, apps/api/src/ai/) and from a human agent
 * reply in Conversations.tsx: a chatflow is a fixed decision tree a
 * tenant authors ahead of time, with no model call involved. Same
 * flat list-of-steps editing shape as Sequences.tsx, not a free
 * node-graph canvas - see docs/ARCHITECTURE.md -> "Chatflows".
 */
export function Chatflows() {
  const [chatflows, setChatflows] = useState<ChatflowDto[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setChatflows(await api.listChatflows());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load chatflows");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createChatflow(name);
      setName("");
      await refresh();
      setExpandedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create chatflow");
    }
  }

  async function toggleActive(flow: ChatflowDto) {
    setError(null);
    try {
      await api.setChatflowActive(flow.id, !flow.isActive);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update chatflow");
    }
  }

  return (
    <section>
      <h2>Chatflows</h2>
      <p className="nova-hint">
        A rule-based, if/then branching bot for the public chat widget - fixed buttons leading to fixed messages, no AI
        involved. Only one chatflow can be active at a time; a visitor typing free text instead of clicking a button
        always hands the conversation off to a human.
      </p>

      <h3>New chatflow</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Create</button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Nodes</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {chatflows.map((f) => (
            <Fragment key={f.id}>
              <tr className="clickable-row" onClick={() => setExpandedId(expandedId === f.id ? null : f.id)}>
                <td>{f.name}</td>
                <td>{f.nodes.length}</td>
                <td>{f.isActive ? "Active" : "Inactive"}</td>
                <td>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleActive(f);
                    }}
                  >
                    {f.isActive ? "Deactivate" : "Activate"}
                  </button>
                </td>
              </tr>
              {expandedId === f.id && (
                <tr>
                  <td colSpan={4}>
                    <ChatflowDetail chatflow={f} onChanged={refresh} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {chatflows.length === 0 && (
            <tr>
              <td colSpan={4}>No chatflows yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function ChatflowDetail({ chatflow, onChanged }: { chatflow: ChatflowDto; onChanged: () => void }) {
  const [name, setName] = useState(chatflow.name);
  const [newNodeBody, setNewNodeBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function saveName() {
    if (!name.trim() || name === chatflow.name) return;
    await api.renameChatflow(chatflow.id, name);
    onChanged();
  }

  async function addNode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addChatflowNode(chatflow.id, newNodeBody);
      setNewNodeBody("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add node");
    }
  }

  return (
    <div className="chatflow-detail">
      <div className="inline-form">
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} />
      </div>
      {error && <p className="error">{error}</p>}

      <h4>Nodes (what the bot says, and the buttons under it)</h4>
      {chatflow.nodes.length === 0 && (
        <p className="nova-hint">No nodes yet - add one below. The first node you add becomes the start.</p>
      )}
      {chatflow.nodes.map((node) => (
        <ChatflowNodeEditor key={node.id} chatflow={chatflow} node={node} isStart={chatflow.startNodeId === node.id} onChanged={onChanged} />
      ))}

      <h4>Add node</h4>
      <form className="inline-form" onSubmit={addNode}>
        <input placeholder="What the bot says..." value={newNodeBody} onChange={(e) => setNewNodeBody(e.target.value)} required />
        <button type="submit">Add node</button>
      </form>
    </div>
  );
}

function ChatflowNodeEditor({
  chatflow,
  node,
  isStart,
  onChanged,
}: {
  chatflow: ChatflowDto;
  node: ChatflowNodeDto;
  isStart: boolean;
  onChanged: () => void;
}) {
  const [body, setBody] = useState(node.body);
  const [newOptionLabel, setNewOptionLabel] = useState("");
  const [newOptionNext, setNewOptionNext] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function saveBody() {
    if (!body.trim() || body === node.body) return;
    await api.updateChatflowNode(node.id, body);
    onChanged();
  }

  async function remove() {
    await api.deleteChatflowNode(node.id);
    onChanged();
  }

  async function makeStart() {
    await api.setChatflowStartNode(chatflow.id, node.id);
    onChanged();
  }

  async function addOption(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addChatflowOption(node.id, { label: newOptionLabel, nextNodeId: newOptionNext || null });
      setNewOptionLabel("");
      setNewOptionNext("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add button");
    }
  }

  async function updateOptionNext(optionId: string, nextNodeId: string) {
    await api.updateChatflowOption(optionId, { nextNodeId: nextNodeId || null });
    onChanged();
  }

  async function removeOption(optionId: string) {
    await api.deleteChatflowOption(optionId);
    onChanged();
  }

  return (
    <div className="chatflow-node">
      <div className="inline-form">
        <textarea value={body} onChange={(e) => setBody(e.target.value)} onBlur={saveBody} rows={2} />
        {isStart ? (
          <span className="nova-hint">Start node</span>
        ) : (
          <button type="button" onClick={makeStart}>
            Set as start
          </button>
        )}
        <button type="button" onClick={remove}>
          Delete node
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <ul>
        {node.options.map((o) => (
          <li key={o.id}>
            <strong>{o.label}</strong> {"→"}{" "}
            <select value={o.nextNodeId ?? ""} onChange={(e) => updateOptionNext(o.id, e.target.value)}>
              <option value="">End flow (hand off)</option>
              {chatflow.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.body.length > 40 ? `${n.body.slice(0, 40)}...` : n.body}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => removeOption(o.id)}>
              Remove
            </button>
          </li>
        ))}
        {node.options.length === 0 && (
          <li className="nova-hint">No buttons - this node ends the flow (hands off to a human/free text).</li>
        )}
      </ul>
      <form className="inline-form" onSubmit={addOption}>
        <input placeholder="Button label" value={newOptionLabel} onChange={(e) => setNewOptionLabel(e.target.value)} required />
        <select value={newOptionNext} onChange={(e) => setNewOptionNext(e.target.value)}>
          <option value="">End flow (hand off)</option>
          {chatflow.nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.body.length > 40 ? `${n.body.slice(0, 40)}...` : n.body}
            </option>
          ))}
        </select>
        <button type="submit">Add button</button>
      </form>
    </div>
  );
}
