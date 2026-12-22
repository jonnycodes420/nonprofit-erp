// client/src/pages/OrgBrandHeader.jsx · FLOWS-13 item 2 (W-1114-Atlas-15). WHOSE PAGE THIS IS.
//
// "test-photo.jpg saved with "Logo saved." … the "What a visitor sees" form
// preview showed no logo or org header, and the public giving page showed
// "Not open yet" with no logo or header." The volunteer page drew the logo;
// the embedded form and the not-open giving page drew nothing. Both draw this
// now: the saved logo (the giving page's own, else Settings, Organization) and
// the organization's name. With no logo, the name alone.
import { FontSheet } from "../lib/publicFonts";   // FIX-74 item 4
import { lazy, Suspense } from "react";
import { T } from "./publicTheme";
import Picture from "../components/Picture";   // FIX-82 item 1

const NotOpenLook = lazy(() => import("./looks/NotOpenLook"));   // DONOR-4 item 6: loaded only for a page not open yet

export default function OrgBrandHeader({ logo, name, compact = false, font }) {
  if (!logo && !name) return null;
  return (
    <div data-testid="org-brand-header" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10,
      padding: compact ? "10px 14px" : "0 0 20px", fontFamily: font || "inherit",
      // On the org's own site the form sits on any colour, so its header carries its own white card.
      ...(compact ? { background: T.white, borderRadius: 12, width: "100%", maxWidth: 480, boxSizing: "border-box", marginBottom: 10 } : {}) }}>
      {logo && <img data-testid="org-brand-logo" src={logo} alt={name || ""} onError={e => { e.target.style.display = "none"; }}
        style={{ height: compact ? 32 : 48, maxWidth: compact ? 140 : 200, objectFit: "contain" }} />}
      {name && <span style={{ fontSize: compact ? 15 : 18, fontWeight: 700, color: T.ink }}>{name}</span>}
    </div>
  );
}

// The giving page's answer when it is not open (or not found): the header, then the sentence.
export function PageNotOpen({ base, notOpen, brand, sentence }) {
  // DONOR-4 item 6: a page not open yet says so politely in the org's own look.
  if (notOpen && brand && brand.look && brand.look.tokens) return <Suspense fallback={null}><NotOpenLook look={brand.look} heading={notOpen === "paused" ? "Not live yet" : brand.heading || brand.opensSoon || "Not open yet"} sentence={sentence} /></Suspense>;
  return (
    <div style={{ ...base, justifyContent: "center", textAlign: "center" }}>
      <FontSheet href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap" />
      {notOpen && brand && <OrgBrandHeader logo={brand.logo} name={brand.name} />}
      {/* FIX-82 item 1: a page a donor sees always carries a real photo: the org's header image, else Steward's own. */}
      {notOpen && brand && brand.photo && <div style={{ width: "100%", maxWidth: 560, margin: "0 auto 18px" }}><Picture value={brand.photo} alt="" ratio="16 / 8" radius={16} width={1280} testid="give-not-open-photo" eager /></div>}
      {/* HONEST-2 item 2: whose page it is, what they do, and that it opens soon (never a bare notice). */}
      {notOpen && brand && brand.mission && <div data-testid="give-not-open-mission" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, maxWidth: 520, margin: "0 auto 14px" }}>{brand.mission}</div>}
      <div data-testid="give-not-open" style={{ fontSize: 16, fontWeight: 700, color: notOpen ? T.ink : T.terra700, marginBottom: 8 }}>{notOpen === "paused" ? "Not live yet" /* SAFE-2 item 1: a Draft */ : notOpen ? (brand && (brand.heading || brand.opensSoon)) || "This page isn't published yet" : "Page not found"}</div>
      <div style={{ fontSize: 13, color: T.ink3 }}>{sentence}</div>
    </div>
  );
}
