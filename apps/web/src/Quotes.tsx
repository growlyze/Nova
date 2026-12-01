import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type QuoteWithLineItemsDto } from "./api.js";
import { useSession } from "./session.js";

const STATUSES = ["draft", "sent", "accepted", "declined"];

function QuoteDetail({ quoteId, onChanged }: { quoteId: string; onChanged: () => void }) {
  const { me } = useSession();
  const [data, setData] = useState<QuoteWithLineItemsDto | null>(null);
  const [productName, setProductName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setData(await api.getQuote(quoteId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quote");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteId]);

  async function addItem(e: FormEvent) {
    e.preventDefault();
    try {
      await api.addQuoteLineItem(quoteId, { productName, quantity, unitPrice });
      setProductName("");
      setQuantity(1);
      setUnitPrice(0);
      setError(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add line item");
    }
  }

  async function removeItem(lineItemId: string) {
    try {
      await api.removeQuoteLineItem(quoteId, lineItemId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove line item");
    }
  }

  async function setStatus(status: string) {
    try {
      await api.updateRecord("quote", quoteId, { status });
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update status");
    }
  }

  if (!data) return <p>Loading...</p>;

  const shareUrl = `${window.location.origin}/public/quotes/${me.tenantSlug}/${quoteId}`;

  return (
    <div className="object-type-card">
      <strong>{data.quote.primaryLabel ?? "Quote"}</strong>
      <div className="inline-form">
        <select value={String(data.quote.properties.status ?? "draft")} onChange={(e) => setStatus(e.target.value)}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <a href={shareUrl} target="_blank" rel="noreferrer">
          Open shareable quote link
        </a>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Qty</th>
            <th>Unit price</th>
            <th>Line total</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data.lineItems.map((item) => (
            <tr key={item.id}>
              <td>{String(item.properties.product_name ?? "")}</td>
              <td>{String(item.properties.quantity ?? "")}</td>
              <td>{String(item.properties.unit_price ?? "")}</td>
              <td>{String(item.properties.line_total ?? "")}</td>
              <td>
                <button type="button" onClick={() => removeItem(item.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={3}>
              <strong>Total</strong>
            </td>
            <td colSpan={2}>
              <strong>{String(data.quote.properties.total_amount ?? 0)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      <form className="inline-form" onSubmit={addItem}>
        <input placeholder="Product name" value={productName} onChange={(e) => setProductName(e.target.value)} required />
        <input
          type="number"
          min={0.01}
          step="any"
          placeholder="Qty"
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value))}
        />
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Unit price"
          value={unitPrice}
          onChange={(e) => setUnitPrice(Number(e.target.value))}
        />
        <button type="submit">Add line item</button>
      </form>
    </div>
  );
}

export function Quotes() {
  const [quotes, setQuotes] = useState<CrmRecordDto[]>([]);
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setQuotes(await api.listRecords("quote"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quotes");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createRecord("quote", { name, status: "draft" });
      setName("");
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create quote");
    }
  }

  return (
    <section>
      <h2>Quotes</h2>
      <p>Build a quote from products and line items, then share a read-only link your customer can accept or decline.</p>

      <h3>New quote</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Quote name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Create quote</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your quotes</h3>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Status</th>
            <th>Total</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {quotes.map((q) => (
            <tr key={q.id}>
              <td>{q.primaryLabel ?? String(q.properties.name ?? "")}</td>
              <td>{String(q.properties.status ?? "")}</td>
              <td>{String(q.properties.total_amount ?? 0)}</td>
              <td>
                <button type="button" onClick={() => setSelectedId(selectedId === q.id ? null : q.id)}>
                  {selectedId === q.id ? "Hide" : "Manage"}
                </button>
              </td>
            </tr>
          ))}
          {quotes.length === 0 && (
            <tr>
              <td colSpan={4}>No quotes yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {selectedId && <QuoteDetail quoteId={selectedId} onChanged={refresh} />}
    </section>
  );
}
