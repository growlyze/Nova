import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type QuoteWithLineItemsDto, type UserDto } from "./api.js";
import { useSession } from "./session.js";
import { formatMoney } from "./money.js";

const STATUSES = ["draft", "pending_approval", "approved", "rejected", "sent", "accepted", "declined", "expired"];

/**
 * Quote/CPQ approval process (added 2026-12-14, see docs/ARCHITECTURE.md ->
 * "Quote/CPQ approval process") - "Request approval" picks an approver and
 * moves the quote to pending_approval; only that approver (or an
 * owner/admin, enforced server-side in quotesService.ts) sees the
 * Approve/Reject buttons. A rejected quote shows its note and can be
 * resubmitted from scratch.
 */
function QuoteApproval({
  quote,
  users,
  myUserId,
  myRole,
  onChanged,
}: {
  quote: CrmRecordDto;
  users: UserDto[];
  myUserId: string;
  myRole: string;
  onChanged: () => void;
}) {
  const [approverId, setApproverId] = useState("");
  const [rejectNote, setRejectNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const status = String(quote.properties.status ?? "draft");
  const currentApproverId = String(quote.properties.approver_id ?? "");
  const canActOnApproval = myRole === "owner" || myRole === "admin" || currentApproverId === myUserId;

  async function requestApproval(e: FormEvent) {
    e.preventDefault();
    try {
      await api.requestQuoteApproval(quote.id, approverId);
      setApproverId("");
      setError(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to request approval");
    }
  }

  async function approve() {
    try {
      await api.approveQuote(quote.id);
      setError(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to approve quote");
    }
  }

  async function reject() {
    try {
      await api.rejectQuote(quote.id, rejectNote || undefined);
      setRejectNote("");
      setError(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reject quote");
    }
  }

  return (
    <div className="nova-hint">
      {error && <p className="error">{error}</p>}
      {(status === "draft" || status === "rejected") && (
        <form className="inline-form" onSubmit={requestApproval}>
          <select value={approverId} onChange={(e) => setApproverId(e.target.value)} required>
            <option value="">Request approval from...</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <button type="submit">Request approval</button>
        </form>
      )}
      {status === "pending_approval" && (
        <p>
          Pending approval from {users.find((u) => u.id === currentApproverId)?.name ?? "someone"}.
          {canActOnApproval && (
            <>
              {" "}
              <button type="button" onClick={approve}>
                Approve
              </button>{" "}
              <input placeholder="Rejection note (optional)" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />{" "}
              <button type="button" onClick={reject}>
                Reject
              </button>
            </>
          )}
        </p>
      )}
      {status === "approved" && <p>Approved - ready to send.</p>}
      {status === "rejected" && (
        <p>
          Rejected{quote.properties.approval_note ? `: ${String(quote.properties.approval_note)}` : "."} Request approval again above
          once it's fixed.
        </p>
      )}
    </div>
  );
}

function QuoteDetail({ quoteId, onChanged }: { quoteId: string; onChanged: () => void }) {
  const { me } = useSession();
  const [data, setData] = useState<QuoteWithLineItemsDto | null>(null);
  const [products, setProducts] = useState<CrmRecordDto[]>([]);
  const [priceBooks, setPriceBooks] = useState<CrmRecordDto[]>([]);
  const [bookPrices, setBookPrices] = useState<Record<string, number>>({});
  const [currencies, setCurrencies] = useState<CrmRecordDto[]>([]);
  const [baseCurrency, setBaseCurrency] = useState("USD");
  const [users, setUsers] = useState<UserDto[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [discountType, setDiscountType] = useState<"percent" | "amount">("percent");
  const [discountValue, setDiscountValue] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [isOptional, setIsOptional] = useState(false);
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
    api.listRecords("product").then(setProducts).catch(() => setProducts([]));
    api.listRecords("price_book").then(setPriceBooks).catch(() => setPriceBooks([]));
    api.listRecords("currency").then(setCurrencies).catch(() => setCurrencies([]));
    api.listUsers().then(setUsers).catch(() => setUsers([]));
    api
      .getBaseCurrency()
      .then((r) => setBaseCurrency(r.code))
      .catch(() => setBaseCurrency("USD"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteId]);

  // The book a line item actually prices against: the quote's own choice,
  // else the tenant's one default book - same fallback priceBooksService.ts
  // applies server-side for the price the server actually charges. This is
  // only a client-side preview; the add-line-item request re-resolves it
  // for real, so a stale/missing preview here is never a pricing bug.
  const effectivePriceBookId =
    String(data?.quote.properties.price_book_id ?? "") || priceBooks.find((b) => b.properties.is_default)?.id || "";

  useEffect(() => {
    if (!effectivePriceBookId) {
      setBookPrices({});
      return;
    }
    api
      .listPriceBookEntries(effectivePriceBookId)
      .then((entries) => {
        const map: Record<string, number> = {};
        for (const entry of entries) {
          const productId = String(entry.properties.product_id ?? "");
          if (productId) map[productId] = Number(entry.properties.unit_price ?? 0);
        }
        setBookPrices(map);
      })
      .catch(() => setBookPrices({}));
  }, [effectivePriceBookId]);

  async function setPriceBook(priceBookId: string) {
    try {
      await api.updateRecord("quote", quoteId, { price_book_id: priceBookId || null });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set price book");
    }
  }

  async function setCurrency(currencyCode: string) {
    try {
      await api.updateRecord("quote", quoteId, { currency: currencyCode || null });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set currency");
    }
  }

  // Picking a catalog product pre-fills the free-text name/price inputs
  // below rather than replacing them - a line item is still just
  // name+qty+price at add time (addLineItem denormalizes/snapshots it,
  // same as every other "copy the value in, don't live-join" pattern in
  // this app), so an ad hoc one-off item with no catalog entry keeps
  // working exactly as before. The price shown here prefers this quote's
  // effective price book's override, falling back to the product's base
  // price - purely a preview, the server resolves the real charged price.
  function pickProduct(productId: string) {
    setSelectedProductId(productId);
    const product = products.find((p) => p.id === productId);
    if (product) {
      setProductName(String(product.properties.name ?? product.primaryLabel ?? ""));
      setUnitPrice(bookPrices[productId] ?? Number(product.properties.unit_price ?? 0));
    }
  }

  async function addItem(e: FormEvent) {
    e.preventDefault();
    try {
      await api.addQuoteLineItem(quoteId, {
        productName,
        quantity,
        unitPrice,
        productId: selectedProductId || undefined,
        discountType,
        discountValue: discountValue || undefined,
        taxRate: taxRate || undefined,
        isOptional: isOptional || undefined,
      });
      setSelectedProductId("");
      setProductName("");
      setQuantity(1);
      setUnitPrice(0);
      setDiscountValue(0);
      setTaxRate(0);
      setIsOptional(false);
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

  /**
   * Quote PDF export (added 2026-12-17, see docs/ARCHITECTURE.md -> "Quote
   * PDF export") - same client-side blob-to-download-link trick
   * ObjectWorkspace.tsx's CSV export already uses, just with a Blob
   * straight from the server instead of a client-built string.
   */
  async function downloadPdf() {
    try {
      const blob = await api.downloadQuotePdf(quoteId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data?.quote.primaryLabel ?? "quote"}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download PDF");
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
        <select value={String(data.quote.properties.price_book_id ?? "")} onChange={(e) => setPriceBook(e.target.value)}>
          <option value="">Price book: default</option>
          {priceBooks.map((b) => (
            <option key={b.id} value={b.id}>
              Price book: {b.primaryLabel ?? String(b.properties.name ?? "")}
            </option>
          ))}
        </select>
        {currencies.length > 0 && (
          <select value={String(data.quote.properties.currency ?? "")} onChange={(e) => setCurrency(e.target.value)}>
            <option value="">Currency: {baseCurrency} (default)</option>
            {currencies.map((c) => (
              <option key={c.id} value={String(c.properties.code ?? "")}>
                Currency: {String(c.properties.code ?? "")}
              </option>
            ))}
          </select>
        )}
        <a href={shareUrl} target="_blank" rel="noreferrer">
          Open shareable quote link
        </a>
        <button type="button" onClick={downloadPdf}>
          Download PDF
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <QuoteApproval quote={data.quote} users={users} myUserId={me.userId} myRole={me.role} onChanged={load} />
      {String(data.quote.properties.status ?? "") === "accepted" && !!data.quote.properties.signed_by_name && (
        <div className="nova-hint">
          Signed by {String(data.quote.properties.signed_by_name)}
          {data.quote.properties.signed_at ? ` on ${new Date(String(data.quote.properties.signed_at)).toLocaleString()}` : ""}
          {!!data.quote.properties.signature_image && (
            <img
              src={String(data.quote.properties.signature_image)}
              alt="Signature"
              style={{ display: "block", maxWidth: 220, marginTop: "0.4rem", border: "1px solid var(--color-border)", borderRadius: 4 }}
            />
          )}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Qty</th>
            <th>Unit price</th>
            <th>Discount</th>
            <th>Tax</th>
            <th>Line total</th>
            <th>Optional</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data.lineItems.map((item) => {
            const quoteCurrency = String(data.quote.properties.currency ?? "") || baseCurrency;
            const discountValueForItem = Number(item.properties.discount_value ?? 0);
            const discountTypeForItem = String(item.properties.discount_type ?? "");
            const taxRateForItem = Number(item.properties.tax_rate ?? 0);
            return (
              <tr key={item.id}>
                <td>{String(item.properties.product_name ?? "")}</td>
                <td>{String(item.properties.quantity ?? "")}</td>
                <td>{formatMoney(Number(item.properties.unit_price ?? 0), quoteCurrency)}</td>
                <td>
                  {discountValueForItem > 0
                    ? discountTypeForItem === "amount"
                      ? formatMoney(discountValueForItem, quoteCurrency)
                      : `${discountValueForItem}%`
                    : "-"}
                </td>
                <td>{taxRateForItem > 0 ? `${taxRateForItem}%` : "-"}</td>
                <td>{formatMoney(Number(item.properties.line_total ?? 0), quoteCurrency)}</td>
                <td>{item.properties.is_optional === true ? "Yes - customer can remove" : "-"}</td>
                <td>
                  <button type="button" onClick={() => removeItem(item.id)}>
                    Remove
                  </button>
                </td>
              </tr>
            );
          })}
          <tr>
            <td colSpan={6}>
              <strong>Total</strong>
            </td>
            <td colSpan={2}>
              <strong>
                {formatMoney(Number(data.quote.properties.total_amount ?? 0), String(data.quote.properties.currency ?? "") || baseCurrency)}
              </strong>
            </td>
          </tr>
        </tbody>
      </table>
      <form className="inline-form" onSubmit={addItem}>
        <select value={selectedProductId} onChange={(e) => pickProduct(e.target.value)}>
          <option value="">Pick from catalog...</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.primaryLabel ?? String(p.properties.name ?? "")}
            </option>
          ))}
        </select>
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
        <select value={discountType} onChange={(e) => setDiscountType(e.target.value as "percent" | "amount")}>
          <option value="percent">Discount %</option>
          <option value="amount">Discount $</option>
        </select>
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Discount"
          value={discountValue}
          onChange={(e) => setDiscountValue(Number(e.target.value))}
        />
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Tax rate %"
          value={taxRate}
          onChange={(e) => setTaxRate(Number(e.target.value))}
        />
        <label>
          <input type="checkbox" checked={isOptional} onChange={(e) => setIsOptional(e.target.checked)} /> Optional (customer can remove)
        </label>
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

  /**
   * Clone a quote (added 2026-12-17, see docs/ARCHITECTURE.md -> "Clone a
   * quote") - a long-running HubSpot community ideas request. Jumps
   * straight into the clone (draft status, same line items) so the user
   * can start editing it right away.
   */
  async function clone(quoteId: string) {
    try {
      const cloned = await api.cloneQuote(quoteId);
      await refresh();
      setSelectedId(cloned.quote.id);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clone quote");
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
              <td>{formatMoney(Number(q.properties.total_amount ?? 0), String(q.properties.currency ?? ""))}</td>
              <td>
                <button type="button" onClick={() => setSelectedId(selectedId === q.id ? null : q.id)}>
                  {selectedId === q.id ? "Hide" : "Manage"}
                </button>{" "}
                <button type="button" onClick={() => clone(q.id)}>
                  Clone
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
