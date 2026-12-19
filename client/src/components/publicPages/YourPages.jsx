// publicPages/YourPages.jsx · DONOR-1 item 1. EVERY PAGE THE ORG RUNS, BY KIND.
//
// Tabs Giving · Membership · Volunteers · Events · Peer to peer, each with its
// count. Each tab opens with its decision (WHY-1): a name, the reason and the
// step, as GET /public-pages states it. Each row: the thumbnail, the name,
// Live or Draft, its one figure (a <Figure> that opens its rows), Edit ·
// Preview · Copy link, and "Thank-you email: on/off", which opens THAT email in
// Communications. Thank-you emails are not a tab: they live in Communications.
import { useState } from "react";
import { T } from "../shared";
import { Figure } from "../Figure";
import { editPageHref } from "../../lib/appUrls";
import { card, linkBtn, quietBtn, post, said, Segments } from "./ppParts";
import { PagePicture } from "./PagePicture";
import { askEventPage } from "../../lib/openEventPage";

const KINDS = [
  { key: "giving", label: "Giving" },
  { key: "membership", label: "Membership" },
  { key: "volunteers", label: "Volunteers" },
  { key: "events", label: "Events" },
  { key: "p2p", label: "Peer to peer" },
];

// FIX-68: the editor's Back with no `back` went Home; it comes back to this screen.
const withBack = href => (/^\/portal-editor\?/.test(href) && !/[?&]back=/.test(href) ? editPageHref(href.split("?")[1]) : href);
// Where a stated `open` goes: an app tab with its options, or a path. An
// /app/<tab>?… path opens in the app without a reload.
export function openTarget(o, onNavigate) {
  if (!o) return;
  if (typeof o === "string") {
    const m = o.match(/^\/app\/([a-z]+)(?:\?(.*))?$/);
    if (m && m[1] === "events" && m[2]) { const qs = new URLSearchParams(m[2]), id = qs.get("event"); if (id && qs.get("edit") === "page") askEventPage(id); onNavigate("events", id ? { eventId: id } : {}); return; }
    if (m && !m[2]) { onNavigate(m[1], {}); return; }
    window.location.href = withBack(o); return;
  }
  if (o.href) { window.location.href = withBack(o.href); return; }
  if (o.tab) onNavigate(o.tab, o.opts || {});
}

function ThankYouLink({ ty, isReadOnly, onNavigate }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!ty) return null;
  const back = "/app/publicpages";
  const open = async () => {
    if (ty.templateId) { onNavigate("communications", { subtab: "templates", templateId: ty.templateId, back }); return; }
    // Off: the starter opens in Communications, where saving it makes it the org's.
    setBusy(true); setErr("");
    try {
      const r = await post("/email-templates", { starterKey: ty.starterKey });
      const id = (r && r.template && r.template.id) || (r && r.id);
      onNavigate("communications", { subtab: "templates", templateId: id, back });
    } catch (e) { setErr(said(e, "The email could not be opened.")); }
    setBusy(false);
  };
  return (
    <span style={{ fontSize: 12.5, color: T.ink3 }} data-thank-you={ty.on ? "on" : "off"}>
      <button type="button" style={{ ...linkBtn, fontSize: 12.5, color: T.ink, opacity: busy ? 0.6 : 1 }} disabled={busy || (!ty.templateId && (isReadOnly || !ty.starterKey))} title={busy ? "Opening" : !ty.templateId && isReadOnly ? "Your role can read emails but not make one" : !ty.templateId && !ty.starterKey ? "No thank-you email to open for this page" : undefined} onClick={open}>
        {ty.on ? "Thank-you email: on" : "Thank-you email: off"}
      </button>
      {err && <span role="alert" style={{ marginLeft: 8, color: T.ink }}>{err}</span>}
    </span>
  );
}

function CopyLink({ link }) {
  const [done, setDone] = useState(false);
  if (!link) return <span style={{ fontSize: 13, color: T.ink3 }}>No link until it is live</span>;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setDone(true); setTimeout(() => setDone(false), 1800); }
    catch { window.prompt("Copy this link", link); }
  };
  return <button type="button" style={linkBtn} onClick={copy}>{done ? "Copied" : "Copy link"}</button>;
}

function PageRow({ row, brand, orgName, isReadOnly, onNavigate }) {
  const live = row.status === "live";
  const f = row.figure;
  return (
    <div data-public-page={row.id} data-kind={row.kind}
      style={{ display: "grid", gridTemplateColumns: "148px minmax(0, 1fr)", gap: 14, padding: "14px 0", borderTop: "1px solid " + T.bg2, alignItems: "center" }}>
      <PagePicture picture={row.picture} brand={{ ...brand, name: orgName }} label={`${row.title}, as donors see it`}/>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{row.title}</span>
          <span data-status={row.status} style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase",
            color: live ? T.greenDk : T.ink3, border: "1px solid " + (live ? T.greenDk : T.bg3), borderRadius: 99, padding: "1px 8px" }}>{row.statusWords}</span>
          {row.lookLabel && row.kind !== "events" && <span style={{ fontSize: 12, color: T.ink3 }}>{row.lookLabel} look</span>}
        </div>
        {f && <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>
          <Figure variant="inline" kind={f.measure === "money" ? "money" : "count"} whole value={f.value} label={f.label} definition={f.sentence || undefined}
            source={f.source} figureKey={`publicpages.${row.kind}`}/>
          <span style={{ color: T.ink3 }}> {f.label}</span>
        </div>}
        {row.note && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2 }}>{row.note}</div>}
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
          {row.edit && !isReadOnly && <button type="button" style={linkBtn} onClick={() => openTarget(row.edit, onNavigate)}>Edit</button>}
          {row.preview && <a href={row.preview} target="_blank" rel="noreferrer" style={linkBtn}>Preview</a>}
          <CopyLink link={live ? row.link : null}/>
          <ThankYouLink ty={row.thankYou} isReadOnly={isReadOnly} onNavigate={onNavigate}/>
        </div>
      </div>
    </div>
  );
}

// The tab's decision (WHY-1): the server's sentence, its figure drawn as a
// <Figure> so the reason opens its rows.
function Decision({ s }) {
  if (!s || !s.text) return null;
  return (
    <div data-testid="pp-decision" style={{ ...card, background: T.gold50, borderColor: T.gold300, marginBottom: 14, fontSize: 14.5, color: T.ink, lineHeight: 1.55 }}>
      {(s.parts || [{ text: s.text }]).map((p, i) => p.figure
        ? <Figure key={i} variant="inline" kind={p.figure.measure === "money" ? "money" : "count"} whole value={p.figure.value} label={p.figure.label}
            definition={p.figure.sentence || undefined} source={p.figure.source} why={false}/>
        : <span key={i}>{p.text}</span>)}
    </div>
  );
}

export default function YourPages({ data, brand, orgName, isReadOnly, onNavigate, onStartNew }) {
  const tabs = (data && data.tabs) || [];
  const byKey = Object.fromEntries(tabs.map(t => [t.key, t]));
  const first = (KINDS.find(k => (byKey[k.key] && byKey[k.key].count) > 0) || KINDS[0]).key;
  const [kind, setKind] = useState(first);
  const tab = byKey[kind] || { rows: [], count: 0 };
  return (
    <div data-testid="pp-your-pages">
      <Segments label="Kinds of page" testid="pp-kinds" value={kind} onChange={setKind}
        items={KINDS.map(k => ({ ...k, count: byKey[k.key] ? byKey[k.key].count : 0 }))}/>
      <Decision s={tab.sentence}/>
      <div style={card}>
        {(tab.rows || []).length === 0
          ? <div style={{ fontSize: 14, color: T.ink3, padding: "6px 0" }}>No pages of this kind yet.</div>
          : tab.rows.map(r => <PageRow key={r.id} row={r} brand={brand || {}} orgName={orgName} isReadOnly={isReadOnly} onNavigate={onNavigate}/>)}
        {kind === "giving" && !isReadOnly && (
          <div style={{ borderTop: "1px solid " + T.bg2, paddingTop: 14, marginTop: 4, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" style={quietBtn} onClick={onStartNew} data-testid="pp-start-new">Start a new giving page</button>
            <span style={{ fontSize: 13, color: T.ink3 }}>Pick one of the four looks, in your own words and photos.</span>
          </div>
        )}
      </div>
    </div>
  );
}
