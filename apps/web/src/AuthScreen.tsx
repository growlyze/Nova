import { useState } from "react";
import { api, setToken } from "./api.js";

export function AuthScreen({
  onAuthed,
  initialMode,
  onBack,
}: {
  onAuthed: () => void;
  initialMode?: "login" | "signup";
  onBack?: () => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">(initialMode ?? "signup");
  const [companyName, setCompanyName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result =
        mode === "signup"
          ? await api.signup({ companyName, name, email, password })
          : await api.login({ email, password });
      setToken(result.token);
      onAuthed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      {onBack && (
        <button type="button" className="auth-back-link" onClick={onBack}>
          &larr; Back
        </button>
      )}
      <h1>Nova</h1>
      <div className="tabs">
        <button className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>
          Sign up free
        </button>
        <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>
          Log in
        </button>
      </div>
      <a className="google-auth-button" href={api.googleAuthStartUrl(mode)}>
        {mode === "signup" ? "Sign up with Google" : "Sign in with Google"}
      </a>
      <div className="auth-divider">or</div>
      <form onSubmit={submit}>
        {mode === "signup" && (
          <>
            <label>
              Company name
              <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} required />
            </label>
            <label>
              Your name
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
          </>
        )}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? "Please wait..." : mode === "signup" ? "Sign up free" : "Log in"}
        </button>
      </form>
    </div>
  );
}
