import { useEffect, useState, type FormEvent } from "react";
import { api, setToken } from "./api.js";

const ERROR_MESSAGES: Record<string, string> = {
  google_auth_failed: "Something went wrong signing in with Google. Please try again.",
  no_account: "No Nova account uses this Google email yet - try \"Sign up with Google\" instead.",
};

/**
 * "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
 * "Sign in/up with Google") - where GET /auth/google/callback redirects
 * back to, reachable regardless of auth state (same as AcceptInvite.tsx's
 * own "/accept-invite" special-case in App.tsx). Three outcomes, read
 * straight off the query string:
 *   - ?token=...        an existing user - already a session, log straight in.
 *   - ?pendingToken=...  a brand-new Google identity with no Nova account
 *                        yet - show a lightweight "one more step" form for
 *                        the company name Google never provides.
 *   - ?error=...         something went wrong - show a message with a way back.
 */
export function GoogleAuthContinue({ onAuthed, onBack }: { onAuthed: () => void; onBack: () => void }) {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  const pendingToken = params.get("pendingToken");
  const prefilledName = params.get("name") ?? "";
  const prefilledEmail = params.get("email") ?? "";
  const errorCode = params.get("error");

  const [companyName, setCompanyName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    setToken(token);
    window.history.replaceState({}, "", "/");
    onAuthed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (token) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pendingToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.completeGoogleSignup({ pendingToken, companyName });
      setToken(result.token);
      window.history.replaceState({}, "", "/");
      onAuthed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to finish signing up");
    } finally {
      setBusy(false);
    }
  }

  if (pendingToken) {
    return (
      <div className="auth-screen">
        <h2>One more step</h2>
        <p className="nova-hint">
          Signing up as {prefilledName} ({prefilledEmail})
        </p>
        <form onSubmit={submit}>
          <label>
            Company name
            <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} required autoFocus />
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "Please wait..." : "Finish signing up"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <p className="error">{(errorCode && ERROR_MESSAGES[errorCode]) ?? "Something went wrong. Please try again."}</p>
      <button type="button" className="auth-back-link" onClick={onBack}>
        &larr; Back
      </button>
    </div>
  );
}
