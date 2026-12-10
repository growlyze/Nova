import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { updateRecord } from "../records/recordsService.js";

/**
 * Multi-currency (see seedDefaults.ts's `currency` object type for the
 * data shape). Deliberately opt-in and backward-compatible: every function
 * here treats "no currencies configured for this tenant" and "no currency
 * set on this particular record" identically - already in the (implicit,
 * single) base currency, a no-op - so a tenant that never touches this
 * feature sees byte-identical numbers to before it existed.
 */

export interface CurrencyInfo {
  id: string;
  code: string;
  rateToBase: number;
  isBase: boolean;
}

export async function listCurrencies(db: TenantDb, tenantId: string): Promise<CurrencyInfo[]> {
  const type = await getObjectTypeByName(db, tenantId, "currency");
  const rows = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: type.id } });
  return rows.map((row) => {
    const props = row.properties as Record<string, unknown>;
    return {
      id: row.id,
      code: String(props.code ?? ""),
      rateToBase: Number(props.rate_to_base ?? 1),
      isBase: props.is_base === true,
    };
  });
}

export async function resolveBaseCurrencyCode(db: TenantDb, tenantId: string): Promise<string> {
  const currencies = await listCurrencies(db, tenantId);
  return currencies.find((c) => c.isBase)?.code ?? "USD";
}

/** Converts `amount` (denominated in `currencyCode`) to the tenant's base
 * currency. Pass a `currencies` list already fetched via listCurrencies so
 * a report converting many records fetches it once, not once per record. */
export function convertToBase(currencies: CurrencyInfo[], amount: number, currencyCode: string | null | undefined): number {
  if (!currencyCode || currencies.length === 0) return amount;
  const match = currencies.find((c) => c.code === currencyCode);
  return match ? amount * match.rateToBase : amount;
}

/** Exactly one `currency` can have is_base true at a time - enforced here,
 * same invariant and same reasoning as priceBooksService.ts's
 * setDefaultPriceBook (not left to the client to toggle two records in
 * two separate requests). Changing the base does NOT recompute any other
 * currency's rate_to_base - same manual-rate-management expectation as
 * everything else about exchange rates in this feature. */
export async function setBaseCurrency(db: TenantDb, tenantId: string, params: { currencyId: string; actorId: string }) {
  const currencyType = await getObjectTypeByName(db, tenantId, "currency");
  const currencies = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: currencyType.id } });
  await db.crmRecord.findFirstOrThrow({ where: { id: params.currencyId, tenantId, objectTypeId: currencyType.id } });

  for (const currency of currencies) {
    const isTarget = currency.id === params.currencyId;
    const currentlyBase = (currency.properties as Record<string, unknown>).is_base === true;
    if (isTarget === currentlyBase) continue;
    await updateRecord(db, {
      tenantId,
      recordId: currency.id,
      properties: { is_base: isTarget },
      actorType: "USER",
      actorId: params.actorId,
    });
  }
}
