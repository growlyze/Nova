import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  LIST_OPERATORS,
  type CrmRecordDto,
  type ListOperator,
  type PipelineDto,
  type TicketAssignmentRuleDto,
  type TicketDetailDto,
  type UserDto,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

type HelpDeskTab = "my-tickets" | "queues" | "canned-replies" | "assignment-rules";

function ticketProps(ticket: CrmRecordDto): Record<string, unknown> {
  return ticket.properties;
}

function ticketStatus(ticket: CrmRecordDto): string {
  const status = ticketProps(ticket).status;
  return typeof status === "string" && status ? status : "open";
}

export function HelpDesk() {
  const [tab, setTab] = useState<HelpDeskTab>("my-tickets");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);

  return (
    <section>
      <h2>Help desk</h2>
      <p>
        Queues reuse the same Pipeline/stage system as deals - a ticket's "stage" is where it sits in the Support
        pipeline below. Assignment is least-loaded, not strict round-robin: within a matching rule's pool, the
        agent with the fewest open tickets gets the next one.
      </p>

      {selectedTicketId ? (
        <TicketDetail ticketId={selectedTicketId} onClose={() => setSelectedTicketId(null)} />
      ) : (
        <>
          <div className="tabs">
            <button type="button" className={tab === "my-tickets" ? "active" : ""} onClick={() => setTab("my-tickets")}>
              My open tickets
            </button>
            <button type="button" className={tab === "queues" ? "active" : ""} onClick={() => setTab("queues")}>
              Queues
            </button>
            <button
              type="button"
              className={tab === "canned-replies" ? "active" : ""}
              onClick={() => setTab("canned-replies")}
            >
              Canned replies
            </button>
            <button
              type="button"
              className={tab === "assignment-rules" ? "active" : ""}
              onClick={() => setTab("assignment-rules")}
            >
              Assignment rules
            </button>
          </div>

          {tab === "my-tickets" && <MyOpenTickets onSelect={setSelectedTicketId} />}
          {tab === "queues" && <Queues onSelect={setSelectedTicketId} />}
          {tab === "canned-replies" && <CannedReplies />}
          {tab === "assignment-rules" && <AssignmentRules />}
        </>
      )}
    </section>
  );
}

function MyOpenTickets({ onSelect }: { onSelect: (id: string) => void }) {
  const [tickets, setTickets] = useState<CrmRecordDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("medium");

  async function refresh() {
    try {
      setTickets(await api.listMyOpenTickets());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tickets");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function createTicket(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createStaffTicket({ subject, description: description || undefined, priority });
      setSubject("");
      setDescription("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create ticket");
    }
  }

  return (
    <div>
      <h3>New ticket</h3>
      <form className="inline-form" onSubmit={createTicket}>
        <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required />
        <input placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
        <button type="submit">Create ticket</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Assigned to me, still open</h3>
      <table>
        <thead>
          <tr>
            <th>Subject</th>
            <th>Priority</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => (
            <tr key={t.id}>
              <td>{String(ticketProps(t).subject ?? "")}</td>
              <td>{String(ticketProps(t).priority ?? "")}</td>
              <td>{ticketStatus(t)}</td>
              <td>
                <button type="button" onClick={() => onSelect(t.id)}>
                  Open
                </button>
              </td>
            </tr>
          ))}
          {tickets.length === 0 && (
            <tr>
              <td colSpan={4}>No open tickets assigned to you.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Queues({ onSelect }: { onSelect: (id: string) => void }) {
  const [pipeline, setPipeline] = useState<PipelineDto | null>(null);
  const [tickets, setTickets] = useState<CrmRecordDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const pipelines = await api.listPipelines("ticket");
      setPipeline(pipelines[0] ?? null);
      setTickets(await api.listRecords("ticket", { take: 200 }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load queues");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function move(ticketId: string, stageId: string) {
    await api.moveRecordToStage("ticket", ticketId, stageId);
    refresh();
  }

  if (error) return <p className="error">{error}</p>;
  if (!pipeline) return <p>Loading queues...</p>;

  return (
    <div className="pipeline-board">
      {pipeline.stages.map((stage) => {
        const stageTickets = tickets.filter((t) => ticketProps(t).stage_id === stage.id);
        return (
          <div key={stage.id} className="pipeline-column">
            <h3>
              {stage.name}
              <span className="pipeline-column-count"> ({stageTickets.length})</span>
            </h3>
            {stageTickets.map((t) => (
              <div key={t.id} className="pipeline-card">
                <div onClick={() => onSelect(t.id)} style={{ cursor: "pointer" }}>
                  <strong>{String(ticketProps(t).subject ?? "")}</strong>
                  <div>{String(ticketProps(t).priority ?? "")}</div>
                </div>
                <select value={stage.id} onChange={(e) => move(t.id, e.target.value)}>
                  {pipeline.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function CannedReplies() {
  const [replies, setReplies] = useState<CrmRecordDto[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setReplies(await api.listRecords("canned_reply"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load canned replies");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createRecord("canned_reply", { title, body });
      setTitle("");
      setBody("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create canned reply");
    }
  }

  async function remove(id: string) {
    await api.deleteRecord("canned_reply", id);
    refresh();
  }

  return (
    <div>
      <h3>New canned reply</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <input placeholder="Body" value={body} onChange={(e) => setBody(e.target.value)} required />
        <button type="submit">Create</button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Body</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {replies.map((r) => (
            <tr key={r.id}>
              <td>{String(r.properties.title ?? "")}</td>
              <td>{String(r.properties.body ?? "")}</td>
              <td>
                <button type="button" onClick={() => remove(r.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {replies.length === 0 && (
            <tr>
              <td colSpan={3}>No canned replies yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function AssignmentRules() {
  const { objectTypes } = useObjectTypes();
  const ticketProperties = objectTypes.find((t) => t.name === "ticket")?.properties ?? [];
  const [rules, setRules] = useState<TicketAssignmentRuleDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [name, setName] = useState("");
  const [order, setOrder] = useState(0);
  const [conditionProperty, setConditionProperty] = useState("");
  const [conditionOperator, setConditionOperator] = useState<ListOperator>("equals");
  const [conditionValue, setConditionValue] = useState("");
  const [assigneeUserIds, setAssigneeUserIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [ruleList, userList] = await Promise.all([api.listTicketAssignmentRules(), api.listUsers()]);
      setRules(ruleList);
      setUsers(userList);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load assignment rules");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createTicketAssignmentRule({
        name,
        order,
        conditionProperty,
        conditionOperator,
        conditionValue: conditionValue || undefined,
        assigneeUserIds,
      });
      setName("");
      setConditionValue("");
      setAssigneeUserIds([]);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create rule");
    }
  }

  async function toggleActive(rule: TicketAssignmentRuleDto) {
    await api.setTicketAssignmentRuleActive(rule.id, !rule.isActive);
    refresh();
  }

  async function remove(ruleId: string) {
    await api.deleteTicketAssignmentRule(ruleId);
    refresh();
  }

  function toggleAssignee(userId: string) {
    setAssigneeUserIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  }

  function userName(userId: string): string {
    return users.find((u) => u.id === userId)?.name ?? userId;
  }

  return (
    <div>
      <h3>New rule</h3>
      <p>Evaluated in order (lowest first) - the first active rule whose condition matches wins.</p>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Rule name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input
          type="number"
          min={0}
          title="Evaluation order"
          value={order}
          onChange={(e) => setOrder(Number(e.target.value))}
        />
        <select value={conditionProperty} onChange={(e) => setConditionProperty(e.target.value)} required>
          <option value="">If property...</option>
          {ticketProperties.map((p) => (
            <option key={p.id} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <select value={conditionOperator} onChange={(e) => setConditionOperator(e.target.value as ListOperator)}>
          {LIST_OPERATORS.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
        {conditionOperator !== "is_empty" && conditionOperator !== "is_not_empty" && (
          <input placeholder="Value" value={conditionValue} onChange={(e) => setConditionValue(e.target.value)} />
        )}
        <button type="submit" disabled={!conditionProperty || assigneeUserIds.length === 0}>
          Create rule
        </button>
      </form>

      <div>
        <strong>Assign to:</strong>
        {users.map((u) => (
          <label key={u.id} style={{ marginLeft: 8 }}>
            <input
              type="checkbox"
              checked={assigneeUserIds.includes(u.id)}
              onChange={() => toggleAssignee(u.id)}
            />
            {u.name}
          </label>
        ))}
      </div>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Name</th>
            <th>Condition</th>
            <th>Pool</th>
            <th>Active</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td>{r.order}</td>
              <td>{r.name}</td>
              <td>
                {r.conditionProperty} {r.conditionOperator} {r.conditionValue ?? ""}
              </td>
              <td>{r.assigneeUserIds.map(userName).join(", ")}</td>
              <td>
                <input type="checkbox" checked={r.isActive} onChange={() => toggleActive(r)} />
              </td>
              <td>
                <button type="button" onClick={() => remove(r.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {rules.length === 0 && (
            <tr>
              <td colSpan={6}>No assignment rules yet - new tickets stay unassigned.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TicketDetail({ ticketId, onClose }: { ticketId: string; onClose: () => void }) {
  const [detail, setDetail] = useState<TicketDetailDto | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [cannedReplies, setCannedReplies] = useState<CrmRecordDto[]>([]);
  const [replyBody, setReplyBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [ticketDetail, userList, replies] = await Promise.all([
        api.getStaffTicketDetail(ticketId),
        api.listUsers(),
        api.listRecords("canned_reply"),
      ]);
      setDetail(ticketDetail);
      setUsers(userList);
      setCannedReplies(replies);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load ticket");
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!replyBody.trim()) return;
    try {
      await api.addStaffTicketReply(ticketId, replyBody);
      setReplyBody("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reply");
    }
  }

  async function changeStatus(status: string) {
    await api.setTicketStatus(ticketId, status as "open" | "pending" | "closed");
    refresh();
  }

  async function changeOwner(ownerId: string) {
    if (!ownerId) return;
    await api.setTicketOwner(ticketId, ownerId);
    refresh();
  }

  function insertCannedReply(cannedReplyId: string) {
    const reply = cannedReplies.find((r) => r.id === cannedReplyId);
    if (reply) setReplyBody(String(reply.properties.body ?? ""));
  }

  if (error) return <p className="error">{error}</p>;
  if (!detail) return <p>Loading ticket...</p>;

  const { ticket, replies } = detail;
  const props = ticketProps(ticket);

  return (
    <div>
      <button type="button" onClick={onClose}>
        &larr; Back
      </button>
      <h3>{String(props.subject ?? "")}</h3>
      <p>{String(props.description ?? "")}</p>

      <div className="inline-form">
        <label>
          Status
          <select value={ticketStatus(ticket)} onChange={(e) => changeStatus(e.target.value)}>
            <option value="open">Open</option>
            <option value="pending">Pending</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <label>
          Owner
          <select value={String(props.owner_id ?? "")} onChange={(e) => changeOwner(e.target.value)}>
            <option value="">Unassigned</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <h4>Conversation</h4>
      <ul>
        {replies.map((r) => (
          <li key={r.id}>
            <strong>{String(r.properties.author_name ?? "")}</strong> ({String(r.properties.author_type ?? "")}):{" "}
            {String(r.properties.body ?? "")}
          </li>
        ))}
        {replies.length === 0 && <li>No replies yet.</li>}
      </ul>

      <form className="inline-form" onSubmit={sendReply}>
        <select onChange={(e) => insertCannedReply(e.target.value)} defaultValue="">
          <option value="">Insert canned reply...</option>
          {cannedReplies.map((r) => (
            <option key={r.id} value={r.id}>
              {String(r.properties.title ?? "")}
            </option>
          ))}
        </select>
        <textarea value={replyBody} onChange={(e) => setReplyBody(e.target.value)} placeholder="Write a reply..." required />
        <button type="submit">Send reply</button>
      </form>
    </div>
  );
}
