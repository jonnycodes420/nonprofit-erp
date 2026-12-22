// client/src/components/MembershipSetup.jsx · MEMBERS-3 items 5 and 6.
// FROM "MEMBERSHIPS ON" TO "LIVE ON YOUR WEBSITE", EVERY STEP WITH ITS OWN CONTROL.
//
// One card, two doors: the Members screen (Fundraising → Memberships) and Settings → Giving Pages.
// It reads GET /memberships/embed (what is for sale, whether Stripe can take a payment, the page's
// address and the one line for the org's site, built on the server with publicAppUrl()) and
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
import { QrCodeBlock } from "./ShareBlocks";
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
  const [preview, setPreview] = useState(0);   // 0 off, else the width drawn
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
        <div style={{ fontSize: 14, fontWeight: 800, color: T.ink, marginBottom: 4 }}>Put it on your website</div>
        <p style={{ margin: "0 0 8px", fontSize: 12.5, color: T.ink3, lineHeight: 1.6, maxWidth: 620 }}>{e.lineSentence}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "stretch", flexWrap: "wrap" }}>
          <code data-testid="membership-embed-line" style={{ flex: "1 1 360px", minWidth: 0, background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10,
            padding: "10px 12px", fontSize: 12, color: T.ink, wordBreak: "break-all", lineHeight: 1.5 }}>{e.line}</code>
          <button type="button" style={quiet} data-testid="membership-embed-copy" onClick={() => copy(e.line, "The line is copied. Paste it into your website where the levels should appear.")}>Copy the line</button>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
          <span style={{ fontSize: 12.5, color: T.ink3 }}>Preview:</span>
          {[[390, "Phone"], [1040, "Desktop"]].map(([w, label]) => (
            <button key={w} type="button" style={{ ...quiet, background: preview === w ? T.bg : T.white }} aria-pressed={preview === w}
              data-testid={`membership-embed-preview-${w}`} onClick={() => setPreview(preview === w ? 0 : w)}>{label}</button>))}
        </div>
        {preview > 0 && (
          <div style={{ marginTop: 10, background: T.bg, borderRadius: 12, padding: 12, overflowX: "auto" }}>
            <iframe title="Your membership levels, as your website will show them" data-testid="membership-embed-frame" src={e.embedUrl}
              sandbox="allow-scripts allow-same-origin allow-forms" style={{ width: preview, maxWidth: "100%", height: 640, border: 0, display: "block", margin: "0 auto", background: "transparent" }} />
          </div>)}
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 6 }}>A QR code for flyers and the front desk, to the same page:</div>
          <QrCodeBlock url={e.pageUrl} filenameBase="membership" />
        </div>
      </div>
      {msg && <div role="status" data-testid="membership-setup-msg" style={{ fontSize: 12.5, color: T.ink, marginTop: 10 }}>{msg}</div>}
    </section>
  );
}
