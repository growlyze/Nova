import ivm from "isolated-vm";

/**
 * Workflow "run_code" action's execution boundary (added 2026-12-01).
 * HubSpot's own custom-coded actions run in HubSpot's managed sandbox;
 * this app has no equivalent infrastructure, so this does NOT use
 * Node's `vm` module or `new Function()` - both run in the SAME V8
 * isolate as the host process and are well-documented NOT to be a
 * security boundary (trivial to escape to full `process`/`require`
 * access). `vm2` was considered and rejected - it was discontinued by
 * its own maintainers after repeated, fundamentally unfixable sandbox
 * escapes.
 *
 * This uses `isolated-vm` instead: a genuinely separate V8 isolate (its
 * own heap, its own microtask queue - the same primitive Cloudflare
 * Workers/Workers-style platforms build on), with:
 *  - a hard memory limit (the isolate is simply killed past it)
 *  - a hard wall-clock timeout well under Prisma's own ~5s transaction
 *    timeout (see docs/ARCHITECTURE.md -> "Workflow webhook actions" for
 *    the real bug this exact lesson came from)
 *  - ZERO injected capabilities beyond a read-only copy of the record's
 *    properties - no `require`, no `process`, no filesystem, and
 *    critically no network access of any kind (nothing is bound into the
 *    isolate that could make one) - this is a STRONGER boundary than
 *    HubSpot's own custom code (which does have network access), and
 *    means data exfiltration via this feature is not just rejected by
 *    policy but architecturally impossible, not just SSRF but any
 *    outbound call at all.
 *  - a fresh isolate created PER EXECUTION, never pooled/reused across
 *    tenants or runs - the small per-call overhead is the price of never
 *    having one tenant's execution able to observe anything left behind
 *    by another's.
 *
 * This is still real, genuinely untrusted code execution - not a toy
 * demo - but it is the legitimate, maintained approach the Node
 * ecosystem actually uses for this problem, not a naive shortcut.
 */

export class SandboxedCodeError extends Error {}

const MEMORY_LIMIT_MB = 32;
const MAX_RESULT_JSON_LENGTH = 10_000;

/**
 * Runs `code` with a read-only `properties` global, and returns the
 * script's final expression value as a flat {propertyName: value}
 * update, if the code returned one. `timeoutMs` is caller-supplied but
 * hard-capped here, independent of what a workflow action's own config
 * claims - never trust a stored config to self-limit something this
 * consequential.
 */
export async function runSandboxedCode(params: { code: string; properties: Record<string, unknown>; timeoutMs?: number }): Promise<Record<string, unknown>> {
  const timeoutMs = Math.min(Math.max(params.timeoutMs ?? 1000, 100), 2000);

  const isolate = new ivm.Isolate({ memoryLimit: MEMORY_LIMIT_MB });
  try {
    const context = await isolate.createContext();
    const jail = context.global;
    await jail.set("global", jail.derefInto());
    // A plain, read-only-in-spirit copy - the isolate has its own heap,
    // so mutating this inside the sandbox can never affect the real
    // record either way, but copying (not referencing) keeps that true
    // even if isolated-vm's reference semantics ever changed.
    await context.evalClosure(`global.properties = $0;`, [params.properties], { arguments: { copy: true } });

    let rawResult: unknown;
    try {
      const script = await isolate.compileScript(params.code);
      rawResult = await script.run(context, { timeout: timeoutMs, copy: true });
    } catch (err) {
      if (err instanceof Error && /script execution timed out/i.test(err.message)) {
        throw new SandboxedCodeError(`Code exceeded its ${timeoutMs}ms time limit`);
      }
      if (err instanceof RangeError || /memory limit/i.test(String(err))) {
        throw new SandboxedCodeError(`Code exceeded its ${MEMORY_LIMIT_MB}MB memory limit`);
      }
      throw new SandboxedCodeError(`Code threw an error: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (rawResult === undefined || rawResult === null) return {};
    if (typeof rawResult !== "object" || Array.isArray(rawResult)) {
      throw new SandboxedCodeError("Code must end with a plain object of {propertyName: value} to update, or nothing");
    }

    const json = JSON.stringify(rawResult);
    if (json.length > MAX_RESULT_JSON_LENGTH) {
      throw new SandboxedCodeError(`Result is too large (over ${MAX_RESULT_JSON_LENGTH} characters of JSON)`);
    }

    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rawResult as Record<string, unknown>)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (value !== null && typeof value === "object") {
        throw new SandboxedCodeError(`Result property "${key}" must be a primitive (string/number/boolean/null), not an object or array`);
      }
      result[key] = value;
    }
    return result;
  } finally {
    // Found live: a memory-limit violation makes isolated-vm auto-dispose
    // the isolate itself (the real, correctly-caught error above is
    // "Isolate was disposed during execution due to memory limit" - our
    // regex matches it fine). Calling dispose() again here then throws
    // "Isolate is already disposed", and since that happens in a
    // `finally`, it SILENTLY REPLACES whatever error was already
    // propagating - masking the specific, correct message behind a
    // useless one. Guard it so disposal can never override the real
    // outcome.
    if (!isolate.isDisposed) {
      try {
        isolate.dispose();
      } catch {
        // already disposed by isolated-vm itself - nothing to clean up
      }
    }
  }
}
