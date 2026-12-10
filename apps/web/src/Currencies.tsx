import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto } from "./api.js";

export function Currencies() {
  const [currencies, setCurrencies] = useState<CrmRecordDto[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [rateToBase, setRateToBase] = useState(1);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setCurrencies(await api.listRecords("currency"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load currencies");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createRecord("currency", {
        code: code.toUpperCase(),
        name,
        rate_to_base: rateToBase,
        is_base: currencies.length === 0,
      });
      setCode("");
      setName("");
      setRateToBase(1);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create currency");
    }
  }

  async function makeBase(currencyId: string) {
    try {
      await api.setBaseCurrency(currencyId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set base currency");
    }
  }

  async function remove(currencyId: string) {
    try {
      await api.deleteRecord("currency", currencyId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete currency");
    }
  }

  return (
    <section>
      <h2>Currencies</h2>
      <p>
        Deals and quotes can be priced in any currency below. Every total that sums across multiple deals (pipeline, home
        dashboard, forecasting, attribution) converts to the base currency using the rate here first - rates are entered by
        you, not fetched live, so keep them current.
      </p>

      <h3>New currency</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Code (e.g. EUR)" value={code} onChange={(e) => setCode(e.target.value)} style={{ width: "5rem" }} required />
        <input placeholder="Name (e.g. Euro)" value={name} onChange={(e) => setName(e.target.value)} />
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Rate to base"
          value={rateToBase}
          onChange={(e) => setRateToBase(Number(e.target.value))}
        />
        <button type="submit">Create currency</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your currencies</h3>
      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Rate to base</th>
            <th>Base</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {currencies.map((c) => (
            <tr key={c.id}>
              <td>{String(c.properties.code ?? "")}</td>
              <td>{String(c.properties.name ?? "")}</td>
              <td>{String(c.properties.rate_to_base ?? "")}</td>
              <td>{c.properties.is_base ? "Base" : ""}</td>
              <td>
                {!c.properties.is_base && (
                  <button type="button" onClick={() => makeBase(c.id)}>
                    Set as base
                  </button>
                )}
                <button type="button" onClick={() => remove(c.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {currencies.length === 0 && (
            <tr>
              <td colSpan={5}>
                No currencies yet - every deal/quote amount is treated as one implicit currency until you add one.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
