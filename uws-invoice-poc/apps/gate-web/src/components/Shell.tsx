import { useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { Icon } from "./Icon";

/** Add a screen: one line here, one route in App.tsx. */
const NAV = [
  { to: "/", label: "Scan", icon: "scan", also: "/review" },
  { to: "/bills", label: "Saved bills", icon: "bills", also: "" },
] as const;

export function Shell() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <header className="rail">
        <NavLink to="/" className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 28h12M9 28V12" /><path className="arm" d="M9 14 30 5" /></svg>
          UWS Gate
        </NavLink>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === "/"} className={({ isActive }) => isActive || pathname === n.also ? "active" : ""}>
              <Icon name={n.icon} />{n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main id="main" tabIndex={-1}><Outlet /></main>
    </div>
  );
}
