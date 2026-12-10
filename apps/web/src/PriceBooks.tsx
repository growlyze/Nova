import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto } from "./api.js";

function PriceBookDetail({ priceBookId, onChanged }: { priceBookId: string; onChanged: () => void }) {
  const [entries, setEntries] = useState<(CrmRecordDto & { productName: string })[]>([]);
  const [products, setProducts] = useState<CrmRecordDto[]>([]);
  const [productId, setProductId] = useState("");
  const [unitPrice, setUnitPrice] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setEntries(await api.listPriceBookEntries(priceBookId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load price book entries");
    }
  }

  useEffect(() => {
    load();
    api.listRecords("product").then(setProducts).catch(() => setProducts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceBookId]);

  function pickProduct(id: string) {
    setProductId(id);
    const product = products.find((p) => p.id === id);
    if (product) setUnitPrice(Number(product.properties.unit_price ?? 0));
  }

  async function addEntry(e: FormEvent) {
    e.preventDefault();
    if (!productId) return;
    try {
      await api.upsertPriceBookEntry(priceBookId, { productId, unitPrice });
      setProductId("");
      setUnitPrice(0);
      setError(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save entry");
    }
  }

  async function removeEntry(entryId: string) {
    try {
      await api.removePriceBookEntry(priceBookId, entryId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove entry");
    }
  }

  async function makeDefault() {
    try {
      await api.setDefaultPriceBook(priceBookId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set default");
    }
  }

  return (
    <div className="object-type-card">
      <div className="inline-form">
        <strong>Prices in this book</strong>
        <button type="button" onClick={makeDefault}>
          Set as default book
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Override price</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td>{entry.productName}</td>
              <td>{String(entry.properties.unit_price ?? "")}</td>
              <td>
                <button type="button" onClick={() => removeEntry(entry.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {entries.length === 0 && (
            <tr>
              <td colSpan={3}>No product overrides yet - every product uses its base price under this book.</td>
            </tr>
          )}
        </tbody>
      </table>
      <form className="inline-form" onSubmit={addEntry}>
        <select value={productId} onChange={(e) => pickProduct(e.target.value)} required>
          <option value="">Pick a product...</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.primaryLabel ?? String(p.properties.name ?? "")}
            </option>
          ))}
        </select>
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Override price"
          value={unitPrice}
          onChange={(e) => setUnitPrice(Number(e.target.value))}
        />
        <button type="submit">Save price</button>
      </form>
    </div>
  );
}

export function PriceBooks() {
  const [books, setBooks] = useState<CrmRecordDto[]>([]);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setBooks(await api.listRecords("price_book"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load price books");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createRecord("price_book", { name, currency, is_default: books.length === 0 });
      setName("");
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create price book");
    }
  }

  async function remove(bookId: string) {
    try {
      await api.deleteRecord("price_book", bookId);
      if (selectedId === bookId) setSelectedId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete price book");
    }
  }

  return (
    <section>
      <h2>Price books</h2>
      <p>
        Give different customer segments or channels different prices for the same product catalog. A quote without one
        explicitly chosen uses the default book below; a product with no override in a book just uses its own base price.
      </p>

      <h3>New price book</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} style={{ width: "5rem" }} />
        <button type="submit">Create price book</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your price books</h3>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Currency</th>
            <th>Default</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {books.map((b) => (
            <tr key={b.id}>
              <td>{b.primaryLabel ?? String(b.properties.name ?? "")}</td>
              <td>{String(b.properties.currency ?? "")}</td>
              <td>{b.properties.is_default ? "Default" : ""}</td>
              <td>
                <button type="button" onClick={() => setSelectedId(selectedId === b.id ? null : b.id)}>
                  {selectedId === b.id ? "Hide" : "Manage"}
                </button>
                <button type="button" onClick={() => remove(b.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {books.length === 0 && (
            <tr>
              <td colSpan={4}>No price books yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {selectedId && <PriceBookDetail priceBookId={selectedId} onChanged={refresh} />}
    </section>
  );
}
