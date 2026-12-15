import { useState, type FormEvent } from "react";
import { useSession } from "./session.js";
import { api } from "./api.js";

export function Profile() {
  const { me } = useSession();

  return (
    <div>
      <h2>Profile &amp; Preferences</h2>
      <ProfileSection />
      <EmailSignatureSection />
      <PasswordSection />
      <div className="settings-section">
        <h3>Account</h3>
        <p>
          Email: <code>{me.email}</code>
          <br />
          Role: <code>{me.role}</code>
          <br />
          Account: {me.tenantName}
        </p>
      </div>
    </div>
  );
}

function ProfileSection() {
  const { me, refresh } = useSession();
  const [name, setName] = useState(me.name);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.updateOwnProfile(name);
      await refresh();
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    }
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Your name</h3>
      </div>
      <form className="inline-form" onSubmit={save}>
        <input value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Save</button>
      </form>
      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Per-user email signature (added 2026-12-15, see docs/ARCHITECTURE.md ->
 * "Per-user email signature") - auto-appended to this rep's own 1:1 sales
 * emails (the one-off composer). Separate section/save from the name
 * field above so editing one never risks clobbering the other. */
function EmailSignatureSection() {
  const { me, refresh } = useSession();
  const [signature, setSignature] = useState(me.emailSignature ?? "");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.updateOwnProfile(me.name, signature || null);
      await refresh();
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    }
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Email signature</h3>
      </div>
      <p className="nova-hint">Added to the end of emails you send from a record's Email tab.</p>
      <form className="inline-form" onSubmit={save}>
        <textarea
          placeholder="e.g. Jane Doe&#10;Account Executive, Acme Inc."
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
          rows={4}
          style={{ flex: 1 }}
        />
        <button type="submit">Save</button>
      </form>
      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation don't match.");
      return;
    }
    try {
      await api.changeOwnPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password changed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change password");
    }
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Change password</h3>
      </div>
      <form className="inline-form" onSubmit={save}>
        <input
          type="password"
          placeholder="Current password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
        />
        <input
          type="password"
          placeholder="New password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          minLength={8}
        />
        <input
          type="password"
          placeholder="Confirm new password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          minLength={8}
        />
        <button type="submit">Change password</button>
      </form>
      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
