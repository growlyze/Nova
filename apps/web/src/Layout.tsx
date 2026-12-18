import { Link, Outlet } from "react-router-dom";
import { useSession } from "./session.js";
import { SideNav } from "./SideNav.js";
import { AdminMenu } from "./AdminMenu.js";
import { AccountMenu } from "./AccountMenu.js";
import { NotificationBell } from "./NotificationBell.js";
import { IncomingCallBanner } from "./IncomingCallBanner.js";
import { GlobalSearch } from "./GlobalSearch.js";
import { AssistantWidget } from "./AssistantWidget.js";

export function Layout() {
  const { me } = useSession();
  // Any admin capability earns a spot in the gear menu - Settings/Billing
  // themselves still gate each individual action more finely.
  const canSeeAdmin = me.capabilities.length > 0;

  return (
    <div className="app-shell">
      <SideNav />
      <div className="app-main">
        <header className="app-header">
          <div className="app-header-top">
            <Link to="/" className="app-header-brand">
              {me.tenantName}
            </Link>
            <GlobalSearch />
            <div className="app-header-user">
              <NotificationBell />
              {canSeeAdmin && <AdminMenu />}
              <AccountMenu />
            </div>
          </div>
        </header>
        <main className="app-content">
          <Outlet />
        </main>
      </div>
      <AssistantWidget />
      <IncomingCallBanner />
    </div>
  );
}
