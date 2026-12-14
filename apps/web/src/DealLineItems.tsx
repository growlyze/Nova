import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto } from "./api.js";
import { formatMoney } from "./money.js";

/**
 * Line items directly on Deals (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Line items directly on Deals") - same
 * `quote_line_item` object type and add/remove flow as Quotes.tsx, pointed
 * at this deal instead of a quote. Mounted unconditionally on every
 * record's detail page, same self-hiding pattern as DealSplits.tsx, and
 * only renders for "deal". Adding/removing a line item here recalculates
 * the deal's own `amount` - see quotesService.ts's recalculateTotal.
 */
export function DealLineItems({ objectType, recordId, dealCurrency }: { objectType: string; recordId: string; dealCurrency: string | null }) {
  const isDeal = objectType === "deal";
  const [lineItems, setLineItems] = useState<CrmRecordDto[] | null>(null);
  const [products, setProducts] = useState<CrmRecordDto[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [discountType, setDiscountType] = useState<"percent" | "amount">("percent");
  const [discountValue, setDiscountValue] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!isDeal) return;
    try {
      setLineItems(await api.getDealLineItems(recordId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load line items");
    }
  }

  useEffect(() => {
    load();
    if (isDeal) api.listRecords("product").then(setProducts).catch(() => setProducts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDeal, recordId]);

  function pickProduct(productId: string) {
    setSelectedProductId(productId);
    const product = products.find((p) => p.id === productId);
    if (product) {
      setProductName(String(product.properties.name ?? product.primaryLabel ?? ""));
      setUnitPrice(Number(product.properties.unit_price ?? 0));
    }
  }

  async function addItem(e: FormEvent) {
    e.preventDefault();
    try {
      await api.addDealLineItem(recordId, {
        productName,
        quantity,
        unitPrice,
        productId: selectedProductId || undefined,
        discountType,
        discountValue: discountValue || undefined,
        taxRate: taxRate || undefined,
      });
      setSelectedProductId("");
      setProductName("");
      setQuantity(1);
      setUnitPrice(0);
      setDiscountValue(0);
      setTaxRate(0);
      setError(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add line item");
    }
  }

  async function removeItem(lineItemId: string) {
    try {
      await api.removeDealLineItem(recordId, lineItemId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove line item");
    }
  }

  if (!isDeal) return null;

  const total = (lineItems ?? []).reduce((sum, item) => sum + (Number(item.properties.line_total) || 0), 0);

  return (
    <div className="deal-line-items">
      <h3>Line items</h3>
      <p className="nova-hint">Adding or removing a line item here sets this deal's amount to the line items' total.</p>

      {error && <p className="error">{error}</p>}

      {lineItems === null ? (
        <p className="nova-hint">Loading...</p>
      ) : lineItems.length === 0 ? (
        <p className="nova-hint">No line items yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Qty</th>
              <th>Unit price</th>
              <th>Discount</th>
              <th>Tax</th>
              <th>Line total</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((item) => {
              const discountValueForItem = Number(item.properties.discount_value ?? 0);
              const discountTypeForItem = String(item.properties.discount_type ?? "");
              const taxRateForItem = Number(item.properties.tax_rate ?? 0);
              return (
                <tr key={item.id}>
                  <td>{String(item.properties.product_name ?? "")}</td>
                  <td>{String(item.properties.quantity ?? "")}</td>
                  <td>{formatMoney(Number(item.properties.unit_price ?? 0), dealCurrency)}</td>
                  <td>
                    {discountValueForItem > 0
                      ? discountTypeForItem === "amount"
                        ? formatMoney(discountValueForItem, dealCurrency)
                        : `${discountValueForItem}%`
                      : "-"}
                  </td>
                  <td>{taxRateForItem > 0 ? `${taxRateForItem}%` : "-"}</td>
                  <td>{formatMoney(Number(item.properties.line_total ?? 0), dealCurrency)}</td>
                  <td>
                    <button type="button" onClick={() => removeItem(item.id)}>
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
            <tr>
              <td colSpan={5}>
                <strong>Total</strong>
              </td>
              <td colSpan={2}>
                <strong>{formatMoney(total, dealCurrency)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      )}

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
        <input type="number" min={0.01} step="any" placeholder="Qty" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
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
        <button type="submit">Add line item</button>
      </form>
    </div>
  );
}
