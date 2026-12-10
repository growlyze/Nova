import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { convertToBase, listCurrencies, resolveBaseCurrencyCode, setBaseCurrency } from "./currenciesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("currencies", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeCurrency(code: string, rateToBase: number, isBase: boolean) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "currency");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { code, name: code, rate_to_base: rateToBase, is_base: isBase },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("treats an amount as already-base when no currencies are configured at all", async () => {
    tenantId = await createTestTenant();
    const result = convertToBase([], 100, "EUR");
    expect(result).toBe(100);
  });

  it("treats a record with no currency set as already-base, even with currencies configured", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, true);
    await makeCurrency("EUR", 1.08, false);

    await withTenant(tenantId, async (db) => {
      const currencies = await listCurrencies(db, tenantId);
      expect(convertToBase(currencies, 100, undefined)).toBe(100);
      expect(convertToBase(currencies, 100, null)).toBe(100);
    });
  });

  it("converts a non-base currency amount using its rate_to_base", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, true);
    await makeCurrency("EUR", 1.08, false);

    await withTenant(tenantId, async (db) => {
      const currencies = await listCurrencies(db, tenantId);
      expect(convertToBase(currencies, 100, "EUR")).toBeCloseTo(108, 5);
      expect(convertToBase(currencies, 100, "USD")).toBe(100);
    });
  });

  it("falls back to the raw amount for an unknown currency code", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, true);

    await withTenant(tenantId, async (db) => {
      const currencies = await listCurrencies(db, tenantId);
      expect(convertToBase(currencies, 100, "ZZZ")).toBe(100);
    });
  });

  it("resolveBaseCurrencyCode falls back to USD when no currency is configured", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      expect(await resolveBaseCurrencyCode(db, tenantId)).toBe("USD");
    });
  });

  it("resolveBaseCurrencyCode returns the one marked is_base", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, false);
    await makeCurrency("EUR", 1.08, true);

    await withTenant(tenantId, async (db) => {
      expect(await resolveBaseCurrencyCode(db, tenantId)).toBe("EUR");
    });
  });

  it("setBaseCurrency unsets every other currency's base flag", async () => {
    tenantId = await createTestTenant();
    const usd = await makeCurrency("USD", 1, true);
    const eur = await makeCurrency("EUR", 1.08, false);

    await withTenant(tenantId, async (db) => {
      await setBaseCurrency(db, tenantId, { currencyId: eur.id, actorId: "test" });
      const currencies = await listCurrencies(db, tenantId);
      const usdAfter = currencies.find((c) => c.id === usd.id)!;
      const eurAfter = currencies.find((c) => c.id === eur.id)!;
      expect(usdAfter.isBase).toBe(false);
      expect(eurAfter.isBase).toBe(true);
    });
  });
});
