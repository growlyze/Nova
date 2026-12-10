/**
 * Shared currency formatter (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Multi-currency") - generalizes what used to be separate, USD-hardcoded
 * `formatCurrency` copies in Home.tsx and TargetAccounts.tsx. Falls back to
 * "USD" when no currency code is known (an unset deal/quote currency, or a
 * tenant that hasn't configured multi-currency at all) - the same currency
 * those copies were already hardcoded to, so this is a no-op for every
 * tenant not using the feature.
 */
export function formatMoney(amount: number, currencyCode?: string | null): string {
  try {
    return amount.toLocaleString(undefined, { style: "currency", currency: currencyCode || "USD", maximumFractionDigits: 0 });
  } catch {
    // currency is a free-text property (no ISO-4217 validation anywhere in
    // this app) - a typo'd/invalid code must never crash a page that's
    // just trying to render a number.
    return `${amount.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currencyCode ?? ""}`.trim();
  }
}
