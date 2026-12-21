// publicPages/PageCard.jsx · FIX-68 item 6. THE PAGE ITSELF, AT THE TOP OF EVERY CARD THAT NAMES IT.
//
// Memberships, Giving pages & forms, Tickets & sponsors, Volunteers and Events each talk
// about a page the public sees. Each shows it here first: its picture in its look, its
// state and why, Edit page (the one editor Public pages opens) and View as a donor (what a
// donor gets today: the live page, or the "Not open yet" page). Whatever else the card has
// (a setup checklist, figures, sharing) goes under it as `children`.
//
// card: { title, status, statusWords, why, picture, edit, view } from GET /public-pages/cards.
// A page that isn't made yet has no `edit`; `make` is what makes it, through POST /giving-pages.
import { useState } from "react";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { PagePicture } from "./PagePicture";
import OpenThumb from "./OpenThumb";
import { inPageEditor, signedInAdmin } from "../../lib/pageEditor";

const primary = { background: T.greenDk, border: "1px solid " + T.greenDk, borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 700, color: T.white, cursor: "pointer", minHeight: 38, boxSizing: "border-box", fontFamily: "inherit", textDecoration: "none", display: "inline-flex", alignItems: "center" };
const quiet = { ...primary, background: T.white, border: "1px solid " + T.bg3, color: T.ink };

export function PageState({ card }) {
  const live = card.status === "live";
  return (
    <span data-testid="page-card-state" data-status={card.status} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: live ? T.greenDk : T.gold700 }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, background: live ? T.greenDk : T.gold }} />{card.statusWords}
    </span>
  );
}

export default function PageCard({ card, brand, isReadOnly = false, back = null, onEdit = null, make = null, editLabel = "Edit page", noView = null, children = null, testid = "page-card-top", compact = false, heading = null }) {
  const isAdmin = signedInAdmin();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!card) return null;
  const href = card.edit ? card.edit + (back ? (card.edit.includes("?") ? "&" : "?") + "back=" + encodeURIComponent(back) : "") : null;
  const start = async () => {
    setBusy(true); setErr("");
    try { const row = await make(); if (row && row.id) window.location.href = `/portal-editor?page=${encodeURIComponent(row.id)}${back ? "&back=" + encodeURIComponent(back) : ""}`; }
    catch (e) { setErr(errorMessage(e, "The page could not be opened. Try again in a moment.")); setBusy(false); }
  };
  // DONOR-4 item 4: the picture opens the page in its editor, as Edit page does.
  const mayEdit = !isReadOnly && (isAdmin || !(href ? inPageEditor(href) : !onEdit && make));
  const openIt = !mayEdit ? null : onEdit ? onEdit : href ? () => { window.location.href = href; } : make ? () => { if (!busy) start(); } : null;
  return (
    <div data-testid={testid} data-page-id={card.id} style={{ minWidth: 0 }}>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: compact ? "1 1 100%" : "0 1 240px", minWidth: "min(100%, 200px)" }}>
          <OpenThumb onOpen={openIt}><PagePicture picture={card.picture} brand={brand} ratio={compact ? "16 / 9" : "4 / 3"} label={`${card.title}, as donors see it`} /></OpenThumb>
        </div>
        <div style={{ flex: "1 1 210px", minWidth: 0, display: "grid", gap: 8, alignContent: "start" }}>
          {heading || <div style={{ fontFamily: "'DM Serif Display',serif", fontSize: 18, color: T.ink, lineHeight: 1.25, overflowWrap: "anywhere" }}>{card.title}</div>}
          {card.statusWords && <PageState card={card} />}
          {card.why && <div data-testid="page-card-why" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>{card.why}</div>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
            {isReadOnly ? null : !isAdmin && (href ? inPageEditor(href) : !onEdit && make) ? <span style={{ fontSize: 12.5, color: T.ink3, alignSelf: "center" }}>An admin edits this page</span> : onEdit ? <button type="button" data-testid="page-card-edit" style={primary} onClick={onEdit}>{editLabel}</button>
              : href ? <a href={href} data-testid="page-card-edit" style={primary}>{editLabel}</a>
              : make ? <button type="button" data-testid="page-card-edit" style={primary} disabled={busy} title={busy ? "Opening the editor" : undefined} onClick={start}>{busy ? "Opening…" : editLabel}</button> : null}
            {card.view ? <a href={card.view} target="_blank" rel="noopener noreferrer" data-testid="page-card-view" style={quiet}>View as a donor</a>
              : noView ? <span style={{ fontSize: 12.5, color: T.ink3, alignSelf: "center" }}>{noView}</span> : null}
          </div>
          {err && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div>}
        </div>
      </div>
      {children}
    </div>
  );
}
