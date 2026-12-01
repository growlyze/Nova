import { useState, type FormEvent } from "react";
import { api, setToken } from "./api.js";

export function AcceptInvite({ onAccepted }: { onAccepted: () => void }) {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("Passwords don't match");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.acceptInvite({ token, password });
      setToken(result.token);
      window.history.replaceState({}, "", "/");
      onAccepted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept invite");
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <div className="auth-screen">
        <p className="error">This invite link is missing its token.</p>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <h2>Set your password to join</h2>
      <form onSubmit={submit}>
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
        />
        <input
          type="password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          minLength={8}
        />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? "Saving..." : "Join"}
        </button>
      </form>
    </div>
  );
}
