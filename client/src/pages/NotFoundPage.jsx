// HONEST-5 item 6 · A REAL 404. The fleet: "unknown URLs redirect silently to home with no 404 page",
// to /dashboard signed in and to the home page signed out, so a mistyped link from an email looked
// like the page had moved. Now an unknown address says so, names the address, and offers one way home:
// Home when signed in, the home page when not. Four colours: ink on cream, the link in emerald.
import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";

import FleetReportPage from "./FleetReportPage";

// SHIP-2: /fleet/report, where the fleet posts a walk report, is drawn from here rather than from
// a route in main.jsx, and imported plainly so it adds no chunk of its own: every lazy chunk adds a
// line to main-*.js (held to 32 KB), and this page rides in the catch-all's chunk instead.
const ROUTED_HERE = { "/fleet/report": FleetReportPage };

const INK = "#0F1A12", CREAM = "#F0EDE6", WHITE = "#FFFFFF", EMERALD = "#0D5C3A";

export default function NotFoundPage({ signedIn = false }) {
  const { pathname } = useLocation();
  const Page = ROUTED_HERE[pathname.replace(/(.)\/+$/, "$1")];
  return Page ? <Page /> : <Unknown pathname={pathname} signedIn={signedIn} />;
}

function Unknown({ pathname, signedIn }) {
  useEffect(() => {
    const prev = document.title;
    document.title = "Page not found · Steward";
    const robots = document.createElement("meta");
    robots.name = "robots"; robots.content = "noindex";
    document.head.appendChild(robots);
    return () => { document.title = prev; robots.remove(); };
  }, []);
  return (
    <main data-testid="not-found" style={{ minHeight: "100vh", background: CREAM, color: INK, display: "flex", alignItems: "center",
      justifyContent: "center", padding: 24, boxSizing: "border-box", fontFamily: "var(--font-sans)" }}>
      <div style={{ background: WHITE, borderRadius: 18, padding: "36px 40px", maxWidth: 480, width: "100%", boxSizing: "border-box" }}>
        <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 10 }}>404</div>
        <h1 style={{ fontSize: 26, lineHeight: 1.25, margin: "0 0 10px", fontWeight: 700 }}>We couldn't find that page.</h1>
        <p style={{ fontSize: 15, fontWeight: 300, lineHeight: 1.6, margin: "0 0 22px" }}>
          Nothing lives at <code data-testid="not-found-path" style={{ overflowWrap: "anywhere" }}>{pathname}</code>. The link may be mistyped, or the page may have moved.
        </p>
        <Link data-testid="not-found-home" to={signedIn ? "/dashboard" : "/"}
          style={{ display: "inline-block", background: EMERALD, color: WHITE, borderRadius: 12, padding: "12px 22px", fontSize: 15, fontWeight: 700, textDecoration: "none" }}>
          {signedIn ? "Go to Home" : "Go to the home page"}</Link>
      </div>
    </main>);
}
