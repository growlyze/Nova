import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, clearToken, type MeDto } from "./api.js";

interface SessionContextValue {
  me: MeDto;
  logout: () => void;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * The client never decodes the JWT - GET /auth/me is the one source of truth
 * for who's logged in. Renders nothing authenticated until that call
 * resolves, since the sidebar's role-gated items and the Object Workspace
 * both depend on it.
 */
export function SessionProvider({ children, onLoggedOut }: { children: ReactNode; onLoggedOut: () => void }) {
  const [me, setMe] = useState<MeDto | null>(null);
  const [failed, setFailed] = useState(false);

  async function refresh() {
    try {
      const result = await api.getMe();
      setMe(result);
    } catch {
      clearToken();
      setFailed(true);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (failed) onLoggedOut();
  }, [failed, onLoggedOut]);

  function logout() {
    clearToken();
    onLoggedOut();
  }

  if (!me) {
    return failed ? null : <p className="loading-screen">Loading...</p>;
  }

  return <SessionContext.Provider value={{ me, logout, refresh }}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within SessionProvider");
  return ctx;
}
