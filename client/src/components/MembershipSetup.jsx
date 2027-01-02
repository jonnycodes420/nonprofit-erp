// client/src/components/MembershipSetup.jsx · MEMBERS-3 items 5 and 6.
// FROM "MEMBERSHIPS ON" TO "LIVE ON YOUR WEBSITE", EVERY STEP WITH ITS OWN CONTROL.
//
// One card, two doors: the Members screen (Fundraising → Memberships) and Settings → Giving Pages.
// It reads GET /memberships/embed (what is for sale, whether Stripe can take a payment, the page's
// address, built on the server with publicAppUrl()) and
// GET /org/menu (whether Memberships is on the sidebar). Each step that is not done shows the one
// control that does it; nothing here says "done" about a thing that isn't (HONEST-11's rule).
// The page itself comes first (FIX-68): its picture, its state, Edit page, View as a donor. The steps go under it.
//
// When Join can't work yet, the card says why in ONE sentence and names the step, the same
// reason the public page gives a supporter in its own words (server/memberships/embed.js joinState).
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { errorMessage } from "../lib/domainError";
import { orgNavLayout, setNavVisible, flattenNav } from "../lib/navGroups";
import WebsiteBox from "./publicPages/WebsiteBox";
import { useChanged } from "../lib/changes";
import PageCard from "./publicPages/PageCard";
import { usePageCards } from "./publicPages/PagePicture";
import { countLabel } from "../../../shared/countWords.js";

const box = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "20px 24px" };
const linkBtn = { background: "transparent", border: "none", color: T.greenText, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0, fontFamily: "inherit" };
const quiet = { background: T.white, border: "1.5px solid " + T.bg3, borderRadius: 10, padding: "7px 12px", color: T.ink, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const MEMBERS_HREF = "/app/fundraising?fr=members";

function Step({ done, label, children, testid }) {
  return (
    <li data-testid={testid} data-done={done ? "1" : "0"} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "6px 0", flexWrap: "wrap" }}>
      <span aria-hidden="true" style={{ width: 18, color: done ? T.greenText : T.ink3, fontWeight: 800 }}>{done ? "✓" : "○"}</span>
      <span style={{ fontSize: 13.5, color: T.ink, fontWeight: done ? 500 : 700, minWidth: 210 }}>{label}</span>
      {children}
    </li>
  );
}

export default function MembershipSetup({ where = "members", isAdmin = false, isReadOnly = false, onAddLevel = null, refreshKey = 0 }) {
  const [e, setE] = useState(null);
  const [menu, setMenu] = useState(null);
  const [msg, setMsg] = useState("");
  const [site, setSite] = useState(false);   // FIX-322: the one "Put this page on your website" box
  const load = () => {
    apiFetch("/memberships/embed").then(setE).catch(err => setMsg(errorMessage(err, "The membership setup did not load.")));
    apiFetch("/org/menu").then(setMenu).catch(() => setMenu(null));
  };
  const pages = usePageCards("membership", ["org", "totals"], refreshKey);   // FIX-68: the page itself comes first
  useEffect(load, [refreshKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // A level added, hidden or highlighted, or Stripe connected, in this tab or another, re-reads the steps.
  useChanged(["org", "totals"], () => load());
  if (!e) return msg ? <div style={{ ...box, fontSize: 13, color: T.ink3 }}>{msg}</div> : null;

  const groups = menu ? orgNavLayout(menu.layout) : null;
  const onRail = !!(groups && groups.some(g => g.items.some(i => i.id === "memberships" && i.visible)));
  const putOnRail = async () => {
    setMsg("");
    try {
      const next = await apiFetch("/org/menu", { method: "PUT", body: JSON.stringify({ layout: flattenNav(setNavVisible(groups, "memberships", true)) }) });
      setMenu(next);
      window.dispatchEvent(new CustomEvent("steward:org-menu", { detail: next }));   // the sidebar follows at once (App.jsx)
      setMsg("Memberships is on everyone's sidebar, under Raise.");
    } catch (err) { setMsg(errorMessage(err, "The sidebar did not save.")); }
  };
  const copy = async (text, said) => {
    try { await navigator.clipboard.writeText(text); setMsg(said); } catch { setMsg(text); }
  };
  const live = e.join.open;
  const canEdit = isAdmin && !isReadOnly;

  return (
    <section data-testid="membership-setup" style={box}>
      <h3 style={{ margin: "0 0 4px", fontSize: 16, color: T.ink }}>{where === "settings" ? "Memberships" : "Your membership page"}</h3>
      <p style={{ margin: "0 0 10px", fontSize: 12.5, color: T.ink3, lineHeight: 1.6, maxWidth: 620 }}>
        Sell membership levels on a page of your own and on your website. A membership payment is a gift, and its receipt states the deductible part.
      </p>
      {pages.cards[0] && <div style={{ margin: "14px 0 16px", paddingBottom: 16, borderBottom: "1px solid " + T.bg3 }}>
        <PageCard card={pages.cards[0]} brand={pages.brand} isReadOnly={isReadOnly} back={where === "settings" ? "/app/settings?section=giving" : MEMBERS_HREF}
          make={() => apiFetch("/giving-pages", { method: "POST", body: JSON.stringify({ title: "Become a member", page_kind: "membership" }) })} />
      </div>}
      {!live && (
        <div role="status" data-testid="membership-blocker" style={{ fontSize: 13.5, color: T.ink, background: T.bg, borderLeft: "3px solid " + T.gold500, padding: "8px 12px", borderRadius: 8, marginBottom: 8 }}>
          {e.join.staffSentence}
        </div>)}
      <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
        <Step testid="setup-rail" done={onRail} label={onRail ? "On your sidebar" : "Not on your sidebar yet"}>
          {!onRail && canEdit && groups && <button type="button" style={linkBtn} data-testid="setup-rail-add" onClick={putOnRail}>Put Memberships on the sidebar</button>}
          {!onRail && !canEdit && <span style={{ fontSize: 12.5, color: T.ink3 }}>An admin adds it in Settings → Menu.</span>}
          {where === "settings" && <a href={MEMBERS_HREF} style={{ ...linkBtn, textDecoration: "none" }} data-testid="setup-open-members">Open Memberships</a>}
        </Step>
        <Step testid="setup-levels" done={e.levelsForSale > 0}
          label={e.levelsForSale > 0 ? `${countLabel(e.levelsForSale, "level")} for sale` : "No level for sale yet"}>
          {e.levelsForSale === 0 && (onAddLevel && canEdit
            ? <button type="button" style={linkBtn} data-testid="setup-add-level" onClick={onAddLevel}>Add a level</button>
            : <a href={MEMBERS_HREF} style={{ ...linkBtn, textDecoration: "none" }} data-testid="setup-add-level">{canEdit ? "Add a level" : "Open Memberships"}</a>)}
        </Step>
        <Step testid="setup-stripe" done={e.stripeReady} label={e.stripeReady ? "Stripe takes the payments" : "Stripe not connected"}>
          {!e.stripeReady && <a href="/app/settings?section=connections" style={{ ...linkBtn, textDecoration: "none" }} data-testid="setup-connect-stripe">Connect Stripe</a>}
        </Step>
        <Step testid="setup-page" done={live} label={live ? "Your page is live" : "Your page shows no Join button yet"}>
          <a href={e.pageUrl} target="_blank" rel="noopener noreferrer" style={{ ...linkBtn, textDecoration: "none" }} data-testid="setup-open-page">Open page</a>
          <button type="button" style={linkBtn} data-testid="membership-page-copy" onClick={() => copy(e.pageUrl, `Link copied: ${e.pageUrl}`)}>Copy page link</button>
        </Step>
      </ol>

      <div data-testid="membership-embed" style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid " + T.bg3 }}>
        <button type="button" style={quiet} data-testid="membership-website" data-viewer-ok onClick={() => setSite(true)}>Add to your website</button>
        <p style={{ margin: "8px 0 0", fontSize: 12.5, color: T.ink3, lineHeight: 1.6, maxWidth: 620 }}>One line shows every level that is for sale, in your order and your colors. The QR code for flyers and the front desk is there too.</p>
        {site && <WebsiteBox id="membership-levels" qrUrl={e.pageUrl} filenameBase="membership" onClose={() => setSite(false)} />}
      </div>
      {msg && <div role="status" data-testid="membership-setup-msg" style={{ fontSize: 12.5, color: T.ink, marginTop: 10 }}>{msg}</div>}
    </section>
  );
}
