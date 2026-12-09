import { Link, Outlet } from "react-router-dom";
import { useSession } from "./session.js";
import { HubNav } from "./HubNav.js";
import { AdminMenu } from "./AdminMenu.js";
import { AccountMenu } from "./AccountMenu.js";
import { AssistantWidget } from "./AssistantWidget.js";

export function Layout() {
  const { me } = useSession();
  // Any admin capability earns a spot in the gear menu - Settings/Billing
  // themselves still gate each individual action more finely.
  const canSeeAdmin = me.capabilities.length > 0;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-top">
          <Link to="/" className="app-header-brand">
            {me.tenantName}
          </Link>
          <div className="app-header-user">
            {canSeeAdmin && <AdminMenu />}
            <AccountMenu />
          </div>
        </div>
        <HubNav />
      </header>
      <main className="app-content">
        <Outlet />
      </main>
      <AssistantWidget />
    </div>
  );
}
