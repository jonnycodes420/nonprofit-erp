// client/src/components/Connections.jsx — INT-1.
//
// ONE SCREEN THAT ANSWERS "IS THE MONEY STILL ARRIVING?"
//
// An organisation takes money through four or five doors at once. Steward
// could already read most of them, and could say nothing at all about whether
// they were still working. What that cost was never an error message: it was a
// PayPal permission that lapsed in March and was noticed in July, with four
// months of gifts that never reached the file.
//
// Each card says the same four things, in the same order, whatever the
// provider: is it healthy, when did it last work, what came through it in
// thirty days, and does the money match. Every number opens.
//
// THE CARDS ARE SORTED BY WHAT IS WRONG. Broken, then quiet, then healthy,
// then the ones that are not connected at all — because the point of the
// screen is the two at the top, and a screen that leads with the healthy ones
// is a screen somebody scrolls past.
import { useState, useEffect, lazy, Suspense } from "react";
import { apiFetch } from "../api";
import { useLive } from "../lib/liveRead";
import { T, Card } from "./shared"; import { Figure } from "./Figure";
import { displayDate } from "../../../shared/displayDate.js";
import { errorMessage } from "../lib/domainError";
import { civilDayOf, daysAgo } from "../lib/orgToday"; import { agoWords } from "../lib/ago";
import { InboxConnectCard, useMailbox } from "./InboxConnect";
import QboSync from "./QboSync";
import XeroSync from "./XeroSync";
import { CreditCard, HandCoins, Smartphone, FileSpreadsheet, Mail, AtSign, Send, BookOpen, FileText, Store,
  KeyRound, Webhook, Zap } from "lucide-react";
import { PrivacyLine, usePrivacy } from "./PrivacyPanel";
import FundName from "./FundName";   // FLOWS-15 item 4: one name, one badge
import { FLOW_WORD, bucketOf, isBrass, FlowSentence, FileRow, UnavailableLine } from "./connections/flowParts";   // HONEST-1
import { bucketOf as wordBucket, BUCKETS, BUCKET_WORDS, ZAPIER, EXAMPLE_LABEL, demoConnectWords } from "../../../shared/connectionWords.js";   // HONEST-5: one bucket per card
import { WaitingPayments } from "./connections/WaitingPayments";   // FIX-113
import { RemovedGifts } from "./connections/RemovedGifts";   // FIX-93 item 4
import { useSquareFirst } from "./connections/SquareFirst";   // FIX-64 item 3
import { CardFacts, LastChecks, apiDoorBadge, mailboxShape, bccShape, keysShape, hooksShape, isZap } from "./connections/cardParts";   // CONNECT-5 item 6
import { SameGiftList } from "./settings/SourceFirstRead";
import { useStatementUpload, lastFileLine } from "./connections/statementUpload";   // POLISH-15 item 5

import { GivingNameBox, Letter } from "./connections/GivingNameBox"; import { retryImport } from "../lib/lazyRetry";   // FIX-111
const CustomSetup = lazy(() => retryImport(() => import("./connections/CustomSetup")));
const CustomCard = lazy(() => retryImport(() => import("./connections/CustomCard")));
const CustomStep = lazy(() => retryImport(() => import("./connections/CustomCard").then(m => ({ default: m.CustomStep }))));

const h = { fontSize: 11, fontWeight: 800, color: T.ink3 };
const btn = primary => ({ background: primary ? T.greenDk : T.white, border: primary ? "none" : "1px solid " + T.bg3,
  borderRadius: 9, padding: "7px 13px", fontSize: 12.5, fontWeight: 700, color: primary ? T.onFill : T.ink,
  cursor: "pointer", fontFamily: "inherit" });
const money = cents => {
  const n = Math.round(Number(cents) || 0) / 100;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
// Brass for what needs a look, ink for what is fine, quiet grey for what is
// not connected. Never red: nothing here is destructive, and red on a screen
// somebody opens every morning stops meaning anything by Thursday.
const DOT = { broken: T.brassText, quiet: T.brassText, healthy: T.greenText, not_connected: T.ink3 };
// HONEST-1: the detail's badge is the card's one flow, the same as the Settings card above it.
const FLOW_DOT = { working: T.greenText, waiting: T.ink, needs_you: T.brassText, not_connected: T.ink3, unavailable: T.ink3 };
// HONEST-4 item 2: a reason's link lands on the control that fixes it, once the panel has drawn.
const goTo = anchor => setTimeout(() => {
  const el = typeof document !== "undefined" ? document.getElementById(anchor) : null;
  if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); if (el.focus) el.focus(); }
}, 450);
// FIX-92: a charge that is no gift is answered on Finance, below its figures. It is scrolled to once the page above it has
// stopped growing (the same place twice running), and never after 10 seconds.
const openCharges = onNavigate => {
  if (!onNavigate) return;
  onNavigate("finance");
  let was = null, left = 40;
  const look = () => {
    const el = document.querySelector('[data-testid="fin-unrecorded"]'), at = el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
    if (el && at === was) return el.scrollIntoView({ block: "center" });
    was = at; if (--left > 0) setTimeout(look, 250);
  };
  setTimeout(look, 250);
};
const dotOf = c => c.flow ? FLOW_DOT[c.flow.state] : DOT[c.status];

// MONEY-5: a date reads "Dec 13, 2026" (shared/displayDate.js), never "2026-12-13".
const shortDate = v => (v ? displayDate(/T\d{2}:/.test(String(v)) ? civilDayOf(v) : String(v).slice(0, 10)) || String(v) : "never");   // HONEST-15 item 5: an instant's day is the org's

// ── INT-POS · THE ITEM MAPPING ─────────────────────────────────────────────
// A register cannot tell a donation from a drink, so the organisation does,
// once. Every item the till has actually sold, with what it is — and a count
// of the ones nobody has said anything about, because "twelve items nobody has
// classified" is the sentence that gets somebody to spend four minutes here
// and an empty list is the sentence that does not.
//
// The default is "everything else", which is the safety property: guessing
// wrong toward revenue costs a click, and guessing wrong toward a gift puts a
// lesson fee on somebody's lifetime giving and can reach a tax receipt.
function ItemMapping({ isReadOnly, isAdmin }) {
  const [d, setD] = useState(null);
  const [draft, setDraft] = useState({});
  const [msg, setMsg] = useState("");
  const [open, setOpen] = useState(false);
  const load = () => apiFetch("/pos/mapping").then(r => { setD(r); setDraft({}); }).catch(() => setD({ items: [] }));
  useEffect(() => { load(); }, []);
  if (!d) return null;
  if (!(d.items || []).length) return null;
  const set = (key, patch) => setDraft(x => ({ ...x, [key]: { ...(x[key] || {}), ...patch } }));
  // HONEST-3 item 3: an item nobody classified shows as "Not classified yet", never as the default
  // class it is counted under, so the review and the count above it name the same items.
  const valueOf = it => ({ ...it, ...(it.mapped ? {} : { class: "" }), ...(draft[it.itemKey] || {}) });
  const save = async () => {
    const items = Object.entries(draft).map(([k, v]) => {
      const it = d.items.find(i => i.itemKey === k) || {};
      return { itemName: it.itemName || k, class: v.class || it.class, eventId: v.eventId ?? it.eventId };
    });
    if (!items.length) return;
    try { const r = await apiFetch("/pos/mapping", { method: "PUT", body: JSON.stringify({ items }) });
      setMsg(r.sentence || "Saved."); load(); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  // FIX-9 Part A.1 — folded to one line until somebody opens it. The summary
  // still carries the number that matters, so folding hides no count.
  const mapped = d.items.filter(i => i.mapped).length;
  const unclassified = d.items.filter(i => !i.mapped).map(i => i.itemName);
  if (!open) return (
    <Card data-testid="pos-mapping" data-open="false" style={{ padding: "12px 16px" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 13.5, color: T.ink }}>What the register sells</strong>
        <span style={{ fontSize: 12.5, color: d.unmapped ? T.brassText : T.ink3 }}>
          {mapped} {mapped === 1 ? "item" : "items"} mapped
          {unclassified.length ? `, ${unclassified.length} not classified: ${unclassified.join(", ")}` : ""}.
        </span>
        <button style={{ ...btn(false), marginLeft: "auto" }} data-testid="pos-mapping-open"
          onClick={() => setOpen(true)}>Review</button>
      </div>
    </Card>);
  return (
    <Card data-testid="pos-mapping" data-open="true" style={{ padding: "14px 16px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <div style={h}>What the register sells</div>
        <button style={{ ...btn(false), marginLeft: "auto" }} onClick={() => setOpen(false)}>Close</button>
      </div>
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, margin: "6px 0 10px" }}>{d.definition}</div>
      {d.unmapped > 0 && (
        <div style={{ fontSize: 13, color: T.ink, marginBottom: 10 }}>
          {`${unclassified.length === 1 ? `${unclassified[0]} has` : `${unclassified.join(", ")} have`} not been classified. Until somebody says, ${unclassified.length === 1 ? "it is" : "they are"} counted as revenue and never as a gift.`}
        </div>)}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginBottom: 8 }}>{msg}</div>}
      {d.items.map(it => {
        const v = valueOf(it);
        return (
          <div key={it.itemKey} data-testid="pos-item-row" style={{ display: "flex", gap: 10, alignItems: "center",
            flexWrap: "wrap", padding: "7px 0", borderTop: "1px solid " + T.bg3, fontSize: 13 }}>
            <strong data-testid="pos-item-name" data-mapped={it.mapped ? "1" : "0"} style={{ minWidth: 150, color: it.mapped ? T.ink : T.brassText }}>{it.itemName}</strong>
            <span style={{ color: T.ink3, minWidth: 130 }}>{it.times} {it.times === 1 ? "sale" : "sales"} · {money(it.cents)}</span>
            <select disabled={isReadOnly || !isAdmin} value={v.class}
              onChange={e => e.target.value && set(it.itemKey, { class: e.target.value })}
              style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 8px", fontSize: 12.5 }}>
              {!v.class && <option value="">Not classified yet</option>}
              {Object.values(d.classes || {}).map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            {v.class === "event" && (
              <select disabled={isReadOnly || !isAdmin} value={v.eventId || ""}
                onChange={e => set(it.itemKey, { eventId: e.target.value || null })}
                style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 8px", fontSize: 12.5 }}>
                <option value="">Whichever event was on that day</option>
                {(d.events || []).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>)}
          </div>);
      })}
      {!isReadOnly && isAdmin && Object.keys(draft).length > 0 && (
        <button style={{ ...btn(true), marginTop: 10 }} data-testid="pos-mapping-save" onClick={save}>
          Save {Object.keys(draft).length} {Object.keys(draft).length === 1 ? "change" : "changes"}
        </button>)}
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 10 }}>
        {(d.classes || {}).donation?.definition}
      </div>
    </Card>
  );
}

// ── INT-2 · THE BOOKKEEPER'S END ───────────────────────────────────────────
// The mapping, set once, and the month's agreement beside it. Nothing is sent
// until every fund, the fee and each bank account point somewhere: a fund with
// no account is a MISSING mapping and not a default, because a default here
// silently posts restricted money to the wrong place and nobody notices until
// an auditor does.
function Bookkeeping({ isReadOnly, isAdmin }) {
  const [loaded, setD] = useState(null);
  const [openId, setOpenId] = useState("");
  const [openMap, setOpenMap] = useState("");
  const [agree, setAgree] = useState(null);
  const [draft, setDraft] = useState(null);
  const [msg, setMsg] = useState("");
  const load = () => apiFetch("/bookkeeping").then(r => { setD(r); setDraft(null); }).catch(() => setD(null));
  useEffect(() => { load(); }, []);
  // PARITY-2 Part 5: where QuickBooks sync is on, QboSync's own panel (chosen
  // from the company's chart of accounts) is QuickBooks' mapping; this one
  // stays for any other vendor.
  // CONNECT-2: Xero has its own panel too (XeroSync), so it never appears here.
  const d = loaded
    ? { ...loaded, connections: (loaded.connections || []).filter(c => c.vendor !== "xero"
        && !(loaded.qboSyncEnabled && c.vendor === "quickbooks")) } : loaded;
  if (!d || !(d.connections || []).length) return null;
  // FIX-9 Part A.2 — ONE CARD PER ACCOUNTING CONNECTION. QuickBooks appeared
  // twice on this screen: once as this panel's own heading and again as a
  // connection card further down. The connection is the CARD; this is the
  // mapping that opens from it, so it is folded to a line and named for what
  // it is rather than for the vendor.
  const anyOpen = d.connections.some(c => openMap === c.id);
  if (!anyOpen) return (
    <Card data-testid="bookkeeping-mapping" data-open="false" style={{ padding: "12px 16px" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 13.5, color: T.ink }}>Where the money posts</strong>
        {d.connections.map(c => (
          <span key={c.id} style={{ fontSize: 12.5, color: c.ready ? T.ink3 : T.brassText }}>
            {c.vendorLabel}: {c.sends === false ? "sending is not available yet" : c.ready ? "every fund, the fee and each bank account are mapped" : "not sending yet"}.
          </span>))}
        <button style={{ ...btn(false), marginLeft: "auto" }} data-testid="bookkeeping-open"
          onClick={() => setOpenMap(d.connections[0].id)}>Review</button>
      </div>
    </Card>);
  const save = async c => {
    try {
      const r = await apiFetch(`/bookkeeping/${c.id}/mapping`, { method: "PUT",
        body: JSON.stringify({ mapping: draft?.mapping ?? c.mapping, donorNames: draft?.donorNames ?? c.donorNames }) });
      setMsg(r.sentence || "Saved."); load();
    } catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  const openAgreement = async c => {
    if (openId === c.id) { setOpenId(""); return; }
    setOpenId(c.id); setAgree(null);
    try { setAgree(await apiFetch(`/bookkeeping/${c.id}/agreement`)); }
    catch (e) { setAgree({ sentence: errorMessage(e, "That did not load.") }); }
  };
  return (
    <>
      {d.connections.filter(c => openMap === c.id).map(c => {
        const mapping = draft?.id === c.id ? draft.mapping : c.mapping;
        const donorNames = draft?.id === c.id ? draft.donorNames : c.donorNames;
        const setMap = patch => setDraft({ id: c.id, donorNames,
          mapping: { ...mapping, ...patch } });
        return (
          <Card key={c.id} data-testid="bookkeeping-card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
              <strong style={{ fontSize: 15, color: T.ink }}>{c.vendorLabel}</strong>
              <span style={{ fontSize: 11.5, fontWeight: 800, 
                color: c.ready ? T.greenText : T.brassText }}>{c.sends === false ? "Sending not available yet" : c.ready ? "Ready to send" : "Not sending yet"}</span>
              {c.sends !== false && <button style={{ ...btn(false), marginLeft: "auto" }} data-testid="bookkeeping-agreement"
                onClick={() => openAgreement(c)}>Do the two agree?</button>}
              <button style={{ ...btn(false), ...(c.sends === false ? { marginLeft: "auto" } : {}) }} onClick={() => setOpenMap("")}>Close</button>
            </div>
            <div data-testid="bookkeeping-sentence" style={{ fontSize: 13, color: T.ink, lineHeight: 1.55, marginTop: 6 }}>{c.sentence}</div>
            {c.sends !== false && <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>{d.definition}</div>}
            {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 8 }}>{msg}</div>}

            <div style={{ marginTop: 10 }}>
              <div style={h}>Each fund posts to</div>
              {(d.funds || []).map(f => (
                <div key={f.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
                  padding: "6px 0", borderTop: "1px solid " + T.bg3, fontSize: 13 }}>
                  <span style={{ minWidth: 160 }}><FundName fund={f} /></span>
                  <input disabled={isReadOnly || !isAdmin} placeholder="Income account"
                    value={(mapping.funds || {})[f.id] || ""}
                    onChange={e => setMap({ funds: { ...(mapping.funds || {}), [f.id]: e.target.value } })}
                    style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8,
                      padding: "5px 8px", fontSize: 12.5, width: 210 }} />
                  <input disabled={isReadOnly || !isAdmin} placeholder={c.secondAxisLabel || "Class"}
                    value={(mapping.classes || {})[f.id] || ""}
                    onChange={e => setMap({ classes: { ...(mapping.classes || {}), [f.id]: e.target.value } })}
                    style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8,
                      padding: "5px 8px", fontSize: 12.5, width: 160 }} />
                </div>))}
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
                padding: "6px 0", borderTop: "1px solid " + T.bg3, fontSize: 13 }}>
                <span style={{ minWidth: 160 }}>Processing fees</span>
                <input disabled={isReadOnly || !isAdmin} placeholder="Expense account"
                  value={mapping.feeAccountId || ""}
                  onChange={e => setMap({ feeAccountId: e.target.value })}
                  style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8,
                    padding: "5px 8px", fontSize: 12.5, width: 210 }} />
              </div>
              {(d.sources || []).map(src => (
                <div key={src} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
                  padding: "6px 0", borderTop: "1px solid " + T.bg3, fontSize: 13 }}>
                  {/* FIX-9 Part A.6 — the provider's LABEL, never its key. */}
                  <span style={{ minWidth: 160 }}>{(d.sourceLabels || {})[src] || src} settles to</span>
                  <input disabled={isReadOnly || !isAdmin} placeholder="Bank account"
                    value={(mapping.depositAccounts || {})[src] || ""}
                    onChange={e => setMap({ depositAccounts: { ...(mapping.depositAccounts || {}), [src]: e.target.value } })}
                    style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8,
                      padding: "5px 8px", fontSize: 12.5, width: 210 }} />
                </div>))}
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, color: T.ink,
                marginTop: 10, cursor: "pointer" }}>
                <input type="checkbox" disabled={isReadOnly || !isAdmin} checked={!!donorNames}
                  onChange={e => setDraft({ id: c.id, mapping, donorNames: e.target.checked })} style={{ marginTop: 2 }} />
                <span>
                  <strong>Put donor names on the accounting lines</strong>
                  <span style={{ display: "block", fontSize: 12, color: T.ink3, marginTop: 2 }}>{d.donorNamesDefault}</span>
                </span>
              </label>
              {!c.ready && c.sends !== false && <div style={{ fontSize: 12.5, color: T.brassText, marginTop: 8, lineHeight: 1.5 }}>{c.sentence}</div>}
              {!isReadOnly && isAdmin && draft?.id === c.id && (
                <button style={{ ...btn(true), marginTop: 10 }} data-testid="bookkeeping-save" onClick={() => save(c)}>Save the mapping</button>)}
            </div>

            {openId === c.id && (
              <div data-testid="bookkeeping-agreement-rows" style={{ marginTop: 12, background: T.bg2,
                border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px" }}>
                {!agree ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div> : <>
                  <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.55 }}>{agree.sentence}</div>
                  <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 6 }}>{agree.definition}</div>
                  {(agree.onlyInSteward || []).map(r => (
                    <div key={r.payoutId} style={{ fontSize: 12.5, color: T.brassText, padding: "3px 0" }}>
                      Steward sent {money(r.netCents)} for {r.payoutId} and it is not there.
                    </div>))}
                  {(agree.differing || []).map(r => (
                    <div key={r.payoutId} style={{ fontSize: 12.5, color: T.brassText, padding: "3px 0" }}>
                      {r.payoutId}: Steward {money(r.stewardCents)}, the books {money(r.vendorCents)}.
                    </div>))}
                  {(agree.held || []).map(r => (
                    <div key={r.payoutId} style={{ fontSize: 12.5, color: T.ink3, padding: "3px 0" }}>
                      {r.payoutId} is held ({r.status}) and has not been sent.
                    </div>))}
                </>}
              </div>)}
          </Card>);
      })}
    </>
  );
}

// ── INT-3 · SET ONCE ON THE CARD: WHICH LIST, AND WHO GOES TO IT ───────────
//
// NOTHING LEAVES STEWARD UNTIL THIS IS SAVED. The panel shows the preview
// first, and the preview is a count with its reasons, not a promise: "412
// people, 38 new to Mailchimp", and underneath, everybody held back and why.
// An organisation is entitled to know what it is about to put into somebody
// else's system before it happens, and what its bill is about to do.
function EmailToolMapping({ card, onSaved, onError }) {
  const provider = card.provider;
  const [audiences, setAudiences] = useState(null);
  // "Could not ask" and "there are none" are DIFFERENT, and the panel told a
  // customer her Mailchimp account held no audiences when the truth was that
  // Steward never managed to ask. Saying the first as the second sends somebody
  // into another company's settings to fix something that is not broken there.
  const [askFailed, setAskFailed] = useState("");
  const [groups, setGroups] = useState(card.groups || {});   // group id -> tag name, as saved
  // MAILCHIMP-1: adding people is its own yes, off until she turns it on.
  const [push, setPush] = useState(!!card.pushOn);
  const [audienceId, setAudienceId] = useState(card.audienceId || "");   // FIX-64 item 6: the list that is saved, never "Choose one" over it
  const [meta, setMeta] = useState(null);            // /email-marketing
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");

  useEffect(() => { apiFetch("/email-marketing").then(setMeta).catch(() => {}); }, []);
  useEffect(() => {
    apiFetch(`/email-marketing/${provider}/audiences`)
      .then(r => { setAudiences(r.audiences || []); setAskFailed(""); })
      .catch(e => {
        setAudiences([]);
        setAskFailed(e?.sentence || e?.body?.sentence || errorMessage(e, "Steward could not ask just now."));
      });
  }, [provider]);

  const chosen = Object.entries(groups).filter(([, t]) => String(t || "").trim());
  const canSave = !!audienceId && (!push || chosen.length > 0);
  const runPreview = () => {
    setBusy("preview");
    apiFetch(`/email-marketing/${provider}/preview`, { method: "POST", body: JSON.stringify({ groups }) })
      .then(r => { setPreview(r); setBusy(""); })
      .catch(e => { setBusy(""); onError(e?.sentence || e?.body?.sentence || errorMessage(e, "The preview did not run.")); });
  };
  const save = () => {
    setBusy("save");
    const a = (audiences || []).find(x => x.id === audienceId);
    apiFetch(`/email-marketing/${provider}/mapping`, { method: "POST",
      body: JSON.stringify({ audienceId, audienceName: a ? a.name : null, push, groups: push ? groups : {} }) })
      .then(r => { setBusy(""); onSaved(r.sentence); })
      .catch(e => { setBusy(""); onError(e?.sentence || e?.body?.sentence || errorMessage(e, "That did not save.")); });
  };

  const noun = card.audienceNoun || "audience";
  return (
    <div data-testid="email-mapping" style={{ marginTop: 12, padding: 14, background: T.bg2,
      border: "1px solid " + T.bg3, borderRadius: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>
        Choose the {noun} to read from
      </div>
      {audiences === null ? (
        <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>Asking {card.label}…</div>
      ) : askFailed ? (
        <div data-testid="email-ask-failed"
             style={{ fontSize: 12.5, color: T.brassText, marginTop: 6, lineHeight: 1.5 }}>
          {askFailed}
        </div>
      ) : !audiences.length ? (
        <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>
          {card.label} reports no {noun}s on this account yet. Make one there and come back.
        </div>
      ) : (
        <select data-testid="email-audience" value={audienceId} onChange={e => setAudienceId(e.target.value)}
          style={{ marginTop: 8, width: "100%", maxWidth: 380, padding: "8px 10px", fontFamily: "inherit",
                   fontSize: 13, border: "1px solid " + T.bg3, borderRadius: 8, background: T.white, color: T.ink }}>
          <option value="">Choose one</option>
          {card.audienceId && !audiences.some(a => a.id === card.audienceId) && <option value={card.audienceId}>{card.audienceName || card.audienceId} (not listed there now)</option>}
          {audiences.map(a => (
            <option key={a.id} value={a.id}>
              {a.name}{a.members === null || a.members === undefined ? "" : ` (${a.members.toLocaleString()} there now)`}
            </option>
          ))}
        </select>
      )}

      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 8 }}>
        Steward reads who opened, who clicked and who asked to stop, and puts it on the people already in Steward. Anybody else on the {noun} is left alone.
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14, fontSize: 13, color: T.ink, fontWeight: 700 }}>
        <input type="checkbox" data-testid="email-push" checked={push} onChange={e => setPush(e.target.checked)}
          style={{ marginTop: 3 }} />
        <span>Also add people from Steward to this {noun}
          <span style={{ display: "block", fontWeight: 400, fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>
            Off unless you turn it on. Sample and demo records, and addresses Steward knows are not real, are never added.
          </span>
        </span>
      </label>
      {push && <>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginTop: 14 }}>
        Which groups go, and the tag each one carries
      </div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>
        {meta?.fieldsSentence}
      </div>
      <div style={{ marginTop: 8 }}>
        {(meta?.groups || []).map(g => (
          <div key={g.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
                                   padding: "6px 0", borderTop: "1px solid " + T.bg3 }}>
            <label style={{ flex: "1 1 200px", minWidth: 0, fontSize: 12.5, color: T.ink }}>
              <input type="checkbox" data-testid="email-group" data-group={g.id}
                checked={!!groups[g.id]}
                onChange={e => setGroups(prev => {
                  const next = { ...prev };
                  if (e.target.checked) next[g.id] = g.name; else delete next[g.id];
                  return next;
                })}
                style={{ marginRight: 8 }} />
              {g.name}{g.kind === "dynamic" ? <span title="A group by rule: its people are worked out fresh each time" aria-label="Group by rule" style={{ marginLeft: 6, verticalAlign: "-2px" }}><Zap size={13} color={T.gold} aria-hidden="true" /></span> : null}
            </label>
            {!!groups[g.id] && (
              <input data-testid="email-tag" data-group={g.id} value={groups[g.id]}
                onChange={e => setGroups(prev => ({ ...prev, [g.id]: e.target.value }))}
                placeholder="Tag in the email tool"
                style={{ flex: "0 1 200px", padding: "6px 9px", fontFamily: "inherit", fontSize: 12.5,
                         border: "1px solid " + T.bg3, borderRadius: 7, background: T.white, color: T.ink }} />
            )}
          </div>
        ))}
      </div>

      </>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
        {push && <button data-testid="email-preview" disabled={!chosen.length || busy === "preview"}
          onClick={runPreview}
          style={{ background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8,
                   padding: "8px 14px", fontWeight: 600, fontSize: 12.5,
                   cursor: chosen.length ? "pointer" : "not-allowed", opacity: chosen.length ? 1 : 0.5 }}>
          {busy === "preview" ? "Counting…" : "Preview"}
        </button>}
        <button data-testid="email-save" disabled={!canSave || busy === "save"}
          onClick={save}
          style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8,
                   padding: "8px 14px", fontWeight: 700, fontSize: 12.5,
                   cursor: canSave ? "pointer" : "not-allowed",
                   opacity: canSave ? 1 : 0.5 }}>
          {busy === "save" ? "Saving…" : push ? "Save, read and add people" : "Save and read"}
        </button>
      </div>

      {push && preview && (
        <div data-testid="email-preview-result" style={{ marginTop: 12, paddingTop: 10,
             borderTop: "1px solid " + T.bg3 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{preview.sentence}</div>
          <div style={{ fontSize: 11.5, color: T.ink3, lineHeight: 1.5, marginTop: 3 }}>{preview.definition}</div>
          {preview.noAsk && (
            <div data-testid="email-preview-no-ask" style={{ marginTop: 8, borderLeft: "3px solid " + T.gold, paddingLeft: 10, fontSize: 12.5, color: T.ink, lineHeight: 1.6 }}>
              <strong><Figure variant="inline" kind="count" value={preview.noAsk.count} label="Marked do not ask for money" source={preview.noAsk.source} why={false} /> {preview.noAsk.says}</strong> {preview.noAsk.sentence}
            </div>
          )}
          {!!(preview.excluded || []).length && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: T.ink }}>
                Held back: {preview.excludedTotal}
              </div>
              {preview.excluded.map(e => (
                <div key={e.key} style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 3 }}>
                  <strong style={{ color: T.ink }}>{e.count} {e.label.toLowerCase()}.</strong> {e.sentence}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// FIX-13 Part 5 — ConnectionsView is now the DETAIL behind one card's Manage
// or Fix on the one Connections page (ConnectionsPage below): `onlyIds` picks
// the card, `bare` drops the page header, and `mappings` names which folded
// form ("books" or "pos") belongs under it. With no props it draws what it
// always drew.
export function ConnectionsView({ isReadOnly, isAdmin = true, onNavigate, onlyIds = null, bare = false, mappings = null, version = 0, onPart = null, onRead = null }) {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState("");
  const [openId, setOpenId] = useState("");
  const [rows, setRows] = useState(null);
  const [log, setLog] = useState(null);
  const [sales, setSales] = useState(null);
  const [busy, setBusy] = useState("");
  // FIX-10 D — which cards have had their "Why?" opened. The action leads; the
  // reason is one click away and never in front of it.
  const [whyOpen, setWhyOpen] = useState({});
  // INT-3 — which email card has its mapping panel open. Undefined falls back
  // to the card's own `needsMapping`, so a connection that has not chosen a
  // list yet opens showing the one thing it still needs.
  const [mapOpen, setMapOpen] = useState({});

  // FIX-72 item 4: one read, one moment. The card above this panel draws from the same answer (onRead), so a sync pressed
  // here moves both at once; the card used to keep the time from when the page opened.
  const load = () => apiFetch("/connections").then(r => { setD(r); if (onRead) onRead(r); })
    .catch(e => { setD({ cards: [] }); setMsg(errorMessage(e, "Connections did not load.")); });
  useEffect(() => { load(); }, [version]);   // SQUARE-1: what the tile above it changed, this reads too

  // INT-OAUTH — WHETHER A CONNECT BUTTON CAN ACTUALLY FINISH. The server says
  // which providers have app credentials on this deployment, in booleans and
  // variable NAMES; it never sends a secret or any part of one. A button that
  // cannot complete is disabled and says why, rather than opening a consent
  // screen that ends in the provider's own error page.
  const [oauth, setOauth] = useState(null);
  useEffect(() => { apiFetch("/oauth/status").then(r => setOauth(r.providers)).catch(() => setOauth({})); }, []);
  // null while the answer is still coming: the button stays live rather than
  // flickering disabled, and a click in that window is refused by the server
  // with the same sentence this would have shown.
  const oauthReady = c => (oauth && c.oauthProvider) ? !!oauth[c.oauthProvider]?.ready : null;

  // START. The browser leaves Steward here; it comes back to /oauth/:p/callback.
  const startConnect = async c => {
    setBusy("connect:" + c.id); setMsg("");
    try {
      const r = await apiFetch(`/oauth/${encodeURIComponent(c.oauthProvider)}/start`, { method: "POST" });
      window.location.href = r.url;
    } catch (e) {
      setBusy("");
      setMsg(e?.body?.sentence || errorMessage(e, "That connection could not be started."));
    }
  };
  const [askConnect, squareFirst] = useSquareFirst(startConnect, busy);

  // INT-3 — one sync, on demand. The same run the daily job does: opt-outs
  // come in first, then the campaigns, then the push.
  const syncEmail = async c => {
    setBusy("sync:" + c.id); setMsg("");
    try {
      const r = await apiFetch(`/email-marketing/${encodeURIComponent(c.provider)}/sync`, { method: "POST" });
      setMsg(r.sentence); load();
    } catch (e) {
      setMsg(e?.sentence || e?.body?.sentence || errorMessage(e, "That check did not finish.")); load();   // FIX-208: the card says it too
    } finally { setBusy(""); }
  };

  const openFigure = async c => {
    if (openId === c.id + ":gifts") { setOpenId(""); return; }
    setOpenId(c.id + ":gifts"); setRows(null); setLog(null); setSales(null);
    try { setRows(await apiFetch(`/connections/${encodeURIComponent(c.id)}/gifts`)); }
    catch (e) { setRows({ rows: [], definition: errorMessage(e, "Those rows did not load.") }); }
  };
  // FIX-9 Part A.5 — the sales behind a register's figure.
  const openSales = async c => {
    if (openId === c.id + ":sales") { setOpenId(""); return; }
    setOpenId(c.id + ":sales"); setRows(null); setLog(null); setSales(null);
    try { setSales(await apiFetch(`/connections/${encodeURIComponent(c.id)}/sales`)); }
    catch (e) { setSales({ rows: [], definition: errorMessage(e, "Those rows did not load.") }); }
  };
  const openLog = async c => {
    if (openId === c.id + ":log") { setOpenId(""); return; }
    setOpenId(c.id + ":log"); setRows(null); setLog(null); setSales(null);
    try { setLog(await apiFetch(`/connections/${encodeURIComponent(c.id)}/log`)); }
    catch (e) { setLog({ lines: [], definition: errorMessage(e, "The log did not load.") }); }
  };
  const check = async c => {
    setBusy(c.id); setMsg("");
    try {
      const r = await apiFetch(`/giving-sources/${encodeURIComponent(c.id)}/sync`, { method: "POST", body: "{}" });
      setMsg(r?.giftsCreated != null
        ? `Checked. ${r.giftsCreated} new ${r.giftsCreated === 1 ? "gift" : "gifts"}.${r.historyNote ? " " + r.historyNote : ""}`
        : "Checked.");
      await load();
    } catch (e) { setMsg(errorMessage(e, "That check did not go through.")); }
    setBusy("");
  };
  // HONEST-9 item 3: a "not checked since" tag carries its next step, the daily check itself, run now.
  const checkAll = async c => {
    setBusy(c.id); setMsg("");
    try { const r = await apiFetch("/connections/checks/run", { method: "POST", body: "{}" }); setMsg(r?.sentence || "Checked."); await load(); }
    catch (e) { setMsg(errorMessage(e, "That check did not go through.")); }
    setBusy("");
  };

  if (!d) return <div style={{ padding: 40, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;

  return (
    <div data-testid="connections-view" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {!bare && <div>
        <div style={h}>Connections</div>
        <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55, marginTop: 6, maxWidth: 720 }}>{d.definition}</div>
      </div>}
      {!bare && (d.flowSentence || d.attentionSentence) && (
        <Card data-testid="connections-attention" style={{ padding: "12px 16px", borderLeft: "3px solid " + T.gold600 }}>
          <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{d.flowSentence || d.attentionSentence}</div>
        </Card>)}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink }}>{msg}</div>}

      {/* FIX-9 Part A.1 — THE CARDS COME FIRST. The screen's job is "is the
          money still arriving", and it led with two long forms: the register's
          item mapping and the whole QuickBooks account mapping, so the first
          card was about sixty per cent down the page. The forms are below now,
          each folded to one line until somebody opens it. */}
      {(d.cards || []).filter(c => !onlyIds || onlyIds.includes(c.id)).map(c => (
        <Card key={c.id} data-testid="connection-card" data-status={c.status} data-flow={c.flow ? c.flow.state : undefined} style={{ padding: "14px 16px" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, background: dotOf(c) || T.greyFill, display: "inline-block" }} />
            <strong style={{ fontSize: 15, color: T.ink }}>{c.label}</strong>
            <span data-testid="connection-status" data-state={c.badge ? c.badge.state : undefined} style={{ fontSize: 11.5, fontWeight: 800,
              color: c.badge ? (c.badge.state === "attention" ? T.brassText : c.badge.state === "connected" ? T.greenText : T.ink3) : dotOf(c) || T.ink3 }}>
              {c.badge ? c.badge.words : c.flow ? c.flow.label : (d.statuses?.[c.status]?.label) || c.status}</span>
            {c.badge && c.badge.next && <span data-testid="connection-next" style={{ fontSize: 12.5, color: T.ink2 }}>{c.badge.next.sentence}{" "}
              {!isReadOnly && isAdmin ? <button type="button" data-testid="connection-check-run" disabled={busy === c.id} title={busy === c.id ? "Checking now." : "Run the connection check for your organization now."} onClick={() => checkAll(c)}
                style={{ background: "none", border: 0, padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontSize: 12.5, textDecoration: "underline" }}>{busy === c.id ? "Checking…" : c.badge.next.label}</button> : null}</span>}
            {!isReadOnly && isAdmin && c.connected && c.kind === "source" && (
              <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                <button style={btn(false)} data-testid="connection-log" onClick={() => openLog(c)}>History</button>
                {c.firstRead !== "waiting" && <button style={btn(false)} disabled={busy === c.id} data-testid="connection-check"
                  onClick={() => check(c)}>{busy === c.id ? "Checking…" : "Check now"}</button>}
              </span>)}
            {/* INT-1 — DOES THE MONEY MATCH. Stripe's payouts are already
                reconciled to the cent on Finance's Deposits and payouts
                (FIX-1 E); the card links there rather than drawing a second
                view of one computation. The other providers do not publish
                payout data Steward can read yet, and the card says so rather
                than showing an empty panel that implies it should. */}
            {c.connected && (c.kind === "own_stripe" || c.provider === "stripe") && (
              <button style={{ ...btn(false), marginLeft: "auto" }} data-testid="connection-reconcile"
                onClick={() => onNavigate && onNavigate("finance", "deposits")}>Does it match?</button>)}
            {/* FIX-9 Part A.4 — the verb the SERVER says this card can do. A
                file-mode provider has no API to connect to, and its own
                subtitle says so, so it offers "Import a file" and never
                "Connect". No card offers an action it cannot do. */}
            {/* INT-OAUTH — the button that really connects. A card naming an
                OAuth provider starts the handshake here; one that does not
                keeps the settings link it had; one whose provider has no
                credentials on this deployment is disabled and says why
                underneath, because a button that opens a page nobody can
                complete is worse than no button. */}
            {!c.connected && c.action && !(c.parts || []).length && !isReadOnly && isAdmin && !(c.oauthProvider && oauth?.[c.oauthProvider]?.held) && (
              c.oauthProvider ? (
                <button style={{ ...btn(oauthReady(c) !== false), marginLeft: "auto",
                                 opacity: oauthReady(c) === false ? 0.5 : 1,
                                 cursor: oauthReady(c) === false ? "not-allowed" : "pointer" }}
                  data-testid="connection-connect" data-action="oauth"
                  data-provider={c.oauthProvider} data-ready={String(oauthReady(c) !== false)}
                  disabled={oauthReady(c) === false || busy === "connect:" + c.id}
                  title={oauthReady(c) === false ? (oauth?.[c.oauthProvider]?.sentence || "") : ""}
                  onClick={() => askConnect(c)}>
                  {busy === "connect:" + c.id ? "Opening…" : c.actionLabel}
                </button>
              ) : (
                <button style={{ ...btn(true), marginLeft: "auto" }} data-testid="connection-connect"
                  data-action={c.action}
                  onClick={() => onNavigate && onNavigate("settings",
                    { section: c.action === "import" ? "imports" : "connections" })}>{c.actionLabel}</button>
              ))}
          </div>
          <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>{c.subtitle}</div>
          <div data-testid="connection-sentence" style={{ fontSize: 13, color: T.ink, lineHeight: 1.55, marginTop: 6 }}>{c.flow ? <FlowSentence flow={c.flow} onFix={a => (a === "fin-unrecorded" ? openCharges(onNavigate) : goTo(a))} /> : c.sentence}</div>

          {/* FIX-10 D — THE TWO THINGS INSIDE THE STRIPE CARD. Stripe used to
              be two cards, both labelled Stripe, both offering "Connect", and
              nothing on the screen said which one somebody wanted. One card,
              two plain labels, each with its own state and its own button. */}
          {(c.parts || []).length > 1 && (
            <div data-testid="connection-parts" style={{ marginTop: 10 }}>
              {c.parts.map(part => (
                <div key={part.key} data-testid="connection-part" data-part={part.key}
                  style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap",
                    padding: "8px 0", borderTop: "1px solid " + T.bg3 }}>
                  <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, marginTop: 5,
                    background: part.connected ? T.greenDk : T.greyFill, display: "inline-block", flexShrink: 0 }} />
                  <strong style={{ fontSize: 13, color: T.ink }}>{part.label}</strong>
                  <span style={{ fontSize: 12.5, color: T.ink3, flex: "1 1 220px", minWidth: 0, lineHeight: 1.5 }}>
                    {part.sentence}
                  </span>
                  {!part.connected && part.action && !isReadOnly && isAdmin && (
                    <button style={{ ...btn(false), marginLeft: "auto" }}
                      data-testid="connection-part-connect" data-part-action={part.key}
                      onClick={() => (onPart ? onPart(part.key) : onNavigate && onNavigate("settings", { section: "connections", focus: "stripe" }))}>
                      {part.actionLabel || "Connect"}
                    </button>)}
                </div>))}
            </div>)}
          {/* Why a Connect button is greyed out, in the server's own words,
              and what this connection will be allowed to see if it opens. */}
          {!c.connected && c.oauthProvider && oauthReady(c) === false && (
            <div data-testid="connection-not-ready"
                 style={{ fontSize: 12, color: T.brassText, lineHeight: 1.5, marginTop: 6 }}>
              {oauth[c.oauthProvider].sentence}
            </div>)}
          {!c.connected && c.oauthProvider && oauthReady(c) === true && oauth[c.oauthProvider].note && (
            <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 6 }}>
              {oauth[c.oauthProvider].note}
            </div>)}
          {/* PayPal has no consent screen to open yet, and the card says so
              instead of offering a button that goes nowhere. */}
          {/* FIX-10 D — PAYPAL LEADS WITH THE ACTION. The card used to open with
              somebody else's partner programme and put what she can do today in
              the middle of the same sentence. The partner-programme context is
              behind "Why?", and the deployment's own webhook state is not a
              sentence for a customer at all: it is in the console. */}
          {!c.connected && !c.oauthProvider && c.provider === "paypal" && oauth?.paypal?.sentence && (
            <div data-testid="connection-paypal-waiting"
                 style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, marginTop: 6 }}>
              {oauth.paypal.sentence}
              {oauth.paypal.why && <>
                {" "}
                <button data-testid="connection-paypal-why" aria-expanded={!!whyOpen[c.id]}
                  onClick={() => setWhyOpen(w => ({ ...w, [c.id]: !w[c.id] }))}
                  style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700,
                    textDecoration: "underline dotted", cursor: "pointer", fontFamily: "inherit", fontSize: 12.5 }}>
                  Why?
                </button>
                {whyOpen[c.id] && (
                  <div data-testid="connection-paypal-why-body"
                       style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 5 }}>
                    {oauth.paypal.why}
                  </div>)}
              </>}
            </div>)}
          {/* INT-3 — the one decision an email connection still needs, and the
              check that runs it. Opened by default when nothing is mapped,
              because an unmapped connection is doing nothing and the card
              should not make somebody hunt for the reason. */}
          {c.connected && c.kind === "email_marketing" && !isReadOnly && isAdmin && (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button data-testid="email-choose" style={btn(false)}
                  onClick={() => setMapOpen(m => ({ ...m, [c.id]: !(m[c.id] ?? c.needsMapping) }))}>
                  {c.mapped ? "Change settings" : `Choose the ${c.audienceNoun || "audience"}`}
                </button>
                {c.mapped && (
                  <button data-testid="email-sync" style={btn(false)} disabled={busy === "sync:" + c.id}
                    onClick={() => syncEmail(c)}>
                    {busy === "sync:" + c.id ? "Reading…" : "Read now"}
                  </button>)}
              </div>
              {(mapOpen[c.id] ?? c.needsMapping) && (
                <EmailToolMapping card={c}
                  onSaved={s => { setMsg(s); setMapOpen(m => ({ ...m, [c.id]: false })); load(); }}
                  onError={setMsg} />)}
            </div>)}
          {/* MAILCHIMP-1: A REFUSED ADDRESS IS A LINE ON A HEALTHY CARD. Each one
              opens to the person, the address and the tool's own reason. */}
          {c.kind === "email_marketing" && c.refusedSentence && (
            <div data-testid="email-refused" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, marginTop: 8 }}>
              {c.refusedSentence.replace(/\.$/, "")}
              {" · "}
              <button data-testid="email-refused-open" aria-expanded={openId === c.id + ":refused"}
                onClick={() => setOpenId(openId === c.id + ":refused" ? "" : c.id + ":refused")}
                style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700,
                  textDecoration: "underline dotted", cursor: "pointer", fontFamily: "inherit", fontSize: 12.5 }}>
                {openId === c.id + ":refused" ? "Hide them" : "See them"}
              </button>
              {openId === c.id + ":refused" && (
                <div data-testid="email-refused-rows" style={{ marginTop: 8, background: T.bg2, border: "1px solid " + T.bg3,
                  borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginBottom: 6 }}>
                    {c.label} would not take these addresses on the last read, so they were skipped and everything else carried on.
                    Fix the address on the person and the next read tries again.
                  </div>
                  {(c.refused || []).slice(0, 100).map(r => (
                    <div key={r.email + (r.donorId || "")} style={{ display: "flex", gap: 10, flexWrap: "wrap",
                      fontSize: 12.5, color: T.ink, padding: "4px 0", borderTop: "1px solid " + T.bg3 }}>
                      <span style={{ flex: "1 1 160px", minWidth: 0 }}>
                        {r.donorId && onNavigate
                          ? <button onClick={() => onNavigate("donors", { selectDonorId: r.donorId })}
                              style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700,
                                cursor: "pointer", fontFamily: "inherit", fontSize: 12.5 }}>{r.name || r.email}</button>
                          : (r.name || r.email)}
                      </span>
                      <span style={{ flex: "1 1 180px", minWidth: 0, color: T.ink3, overflowWrap: "anywhere" }}>{r.email}</span>
                      <span style={{ flex: "2 1 220px", minWidth: 0 }}>{r.reason}</span>
                    </div>))}
                </div>)}
            </div>)}
          {c.connected && c.kind === "source" && c.provider !== "stripe" && (
            <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>
              This provider does not publish its payouts to Steward, so the money in the bank cannot be matched to these
              gifts automatically. A statement import does it by hand.
            </div>)}

          {/* FIX-9 Parts A.3 and A.5 — THREE SHAPES, BECAUSE THERE ARE THREE
              KINDS OF CONNECTION. An accounting system has no gifts, and a
              register's money is mostly not gifts; both were drawing the
              money-in card, so QuickBooks read "0 gifts · never last gift"
              and Square read "nothing has come through" over eleven sales. */}
          <div style={{ display: "flex", gap: 22, flexWrap: "wrap", marginTop: 10 }}>
            {c.kind === "bookkeeping" && c.sends === false ? null
              : c.kind === "bookkeeping" ? <>
              <div>
                <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{c.deposits30 ?? 0}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{c.sentLabel || ((c.deposits30 ?? 0) === 1 ? "deposit sent" : "deposits sent")}</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{money(c.deposits30Cents)}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>sent this month</div>
              </div>
              {c.held30 > 0 && <div>
                <div style={{ fontSize: 18, fontWeight: 800, color: T.brassText, fontFamily: "var(--font-serif)" }}>{c.held30}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>held, not sent</div>
              </div>}
              <div>
                <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>{shortDate(c.lastSentAt)}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>last sent</div>
              </div>
            {/* INT-3 — A FOURTH SHAPE, BECAUSE AN EMAIL TOOL HAS NO MONEY.
                Drawing the money-in figures here would print "$0 · 0 gifts"
                under Mailchimp, which is not a quiet connection, it is a
                category error. What this card counts is people kept in step
                and when it last checked. */}
            </> : c.kind === "email_marketing" ? <>
              <div>
                <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>
                  {c.audienceName || (c.connected ? "None chosen yet" : "not connected")}
                </div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{c.pushOn ? `${c.audienceNoun || "audience"} kept in step` : `the ${c.audienceNoun || "audience"} Steward reads`}</div>
              </div>
              <div>
                <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>{shortDate(c.lastSyncedAt)}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>last read</div>
              </div>
              {c.lastSyncedAt && <div>
                <div data-testid="email-updated" style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>{(c.lastUpdatedCount ?? 0).toLocaleString()}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{c.lastUpdatedCount === 1 ? "record updated" : "records updated"} on that read</div>
              </div>}
              {c.connected && c.mapped && <div>
                <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>{c.pushOn ? "On" : "Off"}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>adding people from Steward</div>
              </div>}
            </> : c.kind === "pos" ? <>
              <div>
                <button data-testid="connection-sales-figure" onClick={() => openSales(c)}
                  disabled={!c.posFigureSource} title="The sales behind this figure"
                  style={{ background: "none", border: "none", padding: 0, cursor: c.posFigureSource ? "pointer" : "default",
                    fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)",
                    borderBottom: c.posFigureSource ? "1px dashed " + T.bg3 : "none" }}>
                  {money(c.takings30Cents || 0)}
                </button>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>taken in the last 30 days</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{c.sales30 || 0}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{(c.sales30 || 0) === 1 ? "sale" : "sales"}</div>
              </div>
              <div>
                <button data-testid="connection-gifts-figure" onClick={() => openFigure(c)}
                  disabled={!c.figureSource} title="The gifts behind this figure"
                  style={{ background: "none", border: "none", padding: 0, cursor: c.figureSource ? "pointer" : "default",
                    fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)",
                    borderBottom: c.figureSource ? "1px dashed " + T.bg3 : "none" }}>
                  {money(c.dollars30Cents)}
                </button>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>of it given</div>
              </div>
            </> : <>
              <div>
                <button data-testid="connection-gifts-figure" onClick={() => openFigure(c)}
                  disabled={!c.figureSource}
                  title="The gifts behind this figure"
                  style={{ background: "none", border: "none", padding: 0, cursor: c.figureSource ? "pointer" : "default",
                    fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)",
                    borderBottom: c.figureSource ? "1px dashed " + T.bg3 : "none" }}>
                  {money(c.dollars30Cents)}
                </button>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>in the last 30 days</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{c.gifts30}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{c.gifts30 === 1 ? "gift" : "gifts"}</div>
              </div>
              <div>
                {/* HONEST-3: the newest daily check, never a stamp no check made (the demo's seed wrote one). */}
                <div style={{ fontSize: 13.5, color: T.ink, marginTop: 4 }}>{shortDate((c.checks && c.checks[0] && c.checks[0].at) || (c.credentialHeld === false ? null : c.lastSyncedAt) || c.lastGiftDate)}</div>
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{c.checks && c.checks[0] ? (c.checks[0].ok ? "last check, passed" : "last check, needs attention") : c.lastSyncedAt && c.credentialHeld !== false ? "last successful check" : "last gift"}</div>
              </div>
            </>}
          </div>
          {c.heldSentence && <div style={{ fontSize: 12.5, color: T.brassText, marginTop: 6 }}>{c.heldSentence}</div>}
          {/* HONEST-4 item 1: the panel says the same proof as the card: the last real activity, and what moved. */}
          {c.proof && <div data-testid="connection-proof" data-example={c.proof.example ? "1" : "0"} style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.6, marginTop: 8 }}>
            {c.proof.lastWords} · {c.proof.moved30.words}{c.proof.moved30.why ? <span data-testid="proof-why"> · {c.proof.moved30.why}</span> : null}{c.proof.removedWords ? <RemovedGifts id={c.id} words={c.proof.removedWords} canRestore={isAdmin && !isReadOnly} onChanged={load} /> : null}</div>}
          {c.companyName && <div data-testid="connection-company" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.6, marginTop: 4 }}>Connected to {c.companyName}.</div>}
          <LastChecks card={c} />

          {openId === c.id + ":gifts" && (
            <div data-testid="connection-rows" style={{ marginTop: 12, background: T.bg2, border: "1px solid " + T.bg3,
              borderRadius: 10, padding: "10px 12px" }}>
              {!rows ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div> : <>
                <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginBottom: 8 }}>{rows.definition}</div>
                {(rows.rows || []).slice(0, 40).map(r => (
                  <div key={r.id} data-testid="connection-row" style={{ display: "flex", gap: 10, fontSize: 12.5, color: T.ink, padding: "3px 0", alignItems: "baseline" }}>
                    <span style={{ color: T.ink3, width: 96 }}>{shortDate(r.date)}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>{r.donorName}</span>
                    {/* MONEY-5 item 1: the charge this row was paid under, so a payout can be tied to it here */}
                    {r.stripePaymentId && <span data-testid="connection-row-payment" title="Stripe payment id"
                      style={{ color: T.ink3, fontSize: 11.5, fontFamily: "ui-monospace,Menlo,monospace", wordBreak: "break-all" }}>{r.stripePaymentId}</span>}
                    <span style={{ fontWeight: 700 }}>{money(r.amountCents)}</span>
                  </div>))}
                <div style={{ display: "flex", gap: 10, fontSize: 12.5, borderTop: "1px solid " + T.bg3,
                  marginTop: 6, paddingTop: 6, fontWeight: 800, color: T.ink }}>
                  <span style={{ flex: 1 }}>{rows.count} {rows.count === 1 ? "gift" : "gifts"}</span>
                  <span>{money(rows.totalCents)}</span>
                </div>
              </>}
            </div>)}

          {openId === c.id + ":sales" && (
            <div data-testid="connection-sales-rows" style={{ marginTop: 12, background: T.bg2, border: "1px solid " + T.bg3,
              borderRadius: 10, padding: "10px 12px" }}>
              {!sales ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div> : <>
                <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginBottom: 8 }}>{sales.definition}</div>
                {(sales.rows || []).slice(0, 40).map(r => (
                  <div key={r.id} style={{ display: "flex", gap: 10, fontSize: 12.5, color: T.ink, padding: "3px 0" }}>
                    <span style={{ color: T.ink3, width: 86 }}>{r.on}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>{r.who || "At the register"}</span>
                    {r.giftCents > 0 && <span style={{ color: T.greenText, fontWeight: 700 }}>{money(r.giftCents)} given</span>}
                    <span style={{ fontWeight: 700 }}>{money(r.totalCents)}</span>
                  </div>))}
                <div style={{ display: "flex", gap: 10, fontSize: 12.5, borderTop: "1px solid " + T.bg3,
                  marginTop: 6, paddingTop: 6, fontWeight: 800, color: T.ink }}>
                  <span style={{ flex: 1 }}>{sales.count} {sales.count === 1 ? "sale" : "sales"}</span>
                  {sales.giftCents > 0 && <span style={{ color: T.greenText }}>{money(sales.giftCents)} given</span>}
                  <span>{money(sales.totalCents)}</span>
                </div>
              </>}
            </div>)}

          {openId === c.id + ":log" && (
            <div data-testid="connection-log-rows" style={{ marginTop: 12, background: T.bg2, border: "1px solid " + T.bg3,
              borderRadius: 10, padding: "10px 12px" }}>
              {!log ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div> : <>
                <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginBottom: 8 }}>{log.definition}</div>
                {!(log.lines || []).length && <div style={{ fontSize: 12.5, color: T.ink3 }}>Steward has not checked this one yet.</div>}
                {(log.lines || []).map(l => (
                  <div key={l.id} style={{ fontSize: 12.5, color: l.ok ? T.ink : T.brassText, padding: "4px 0", lineHeight: 1.5 }}>
                    <span style={{ color: T.ink3, marginRight: 8 }}>{shortDate(l.at)}</span>{l.sentence}
                    {!!(l.skipped || []).length && (
                      <span style={{ color: T.ink3 }}> Skipped: {l.skipped.join(", ")}.</span>)}
                  </div>))}
              </>}
            </div>)}
        </Card>))}

      {/* The two mappings, below the cards, each a line until it is opened. */}
      {(!bare || mappings === "pos") && <ItemMapping isReadOnly={isReadOnly} isAdmin={isAdmin} />}
      {(!bare || mappings === "books") && <Bookkeeping isReadOnly={isReadOnly} isAdmin={isAdmin} />}
      {mappings === "books" && <QboSync connectionId={onlyIds && onlyIds[0]} isReadOnly={isReadOnly} isAdmin={isAdmin} />}
      {squareFirst}
    </div>
  );
}

// ═══ FIX-13 Part 5 — ONE CONNECTIONS PAGE ═══════════════════════════════════
//
// Settings had an Integrations tab ("set this up") and a Connections tab ("is
// it still working") covering the same ground, and things were scattered
// between them: INT-BUILD-1 found the inbox card halfway down Integrations,
// below Payments, the QR code and the embed form. This is the one page now.
//
// One summary line, then six sections in a fixed order, and every connection
// is the SAME card: icon, name, one line on what it does, a status, and one
// button. The status is one of three: Connected (with when it last synced),
// Not connected, or Needs attention in brass with the reason. The button is
// Connect, Manage or Fix, and only Connect on a card that is not connected is
// emerald. Manage and Fix open the card's detail in place, which is the
// INT-1 card it always was (figures, the sync log, Check now, the mappings).
//
// This changes the SCREEN only. Every button calls the handshake, route or
// panel it called before; nothing here connects anything a new way.
// HONEST-1: file-only tools (no account to connect) sit under "Bring in a file", in ONBOARD-5's words.
const SECTIONS = [
  { id: "giving", title: "Giving", line: "Where gifts come in." },
  { id: "files", title: "Bring in a file", line: "These tools have no account Steward can connect to. Upload a statement each month and we match it to donors." },
  { id: "inbox", title: "Email and calendar", line: "Conversations and meetings with people on file, logged for you." },
  { id: "marketing", title: "Email marketing", line: "Your newsletter list, kept in step with Steward." },
  { id: "books", title: "Books", line: "What your bookkeeper and accounting system receive." },
  { id: "pos", title: "Point of sale", line: "Registers at the shop, the café or the event." },
  { id: "api", title: "Build your own", line: "Keys, webhooks and Zapier, for tools Steward does not connect to itself." },
];
// The order inside Giving: the processors people know, then the files.
const GIVING_ORDER = ["stripe", "paypal", "givebutter", "donorbox", "zeffy", "cashapp", "venmo", "statements"];
const CONN_ICON = {
  stripe: CreditCard, paypal: HandCoins, givebutter: HandCoins, donorbox: HandCoins, zeffy: HandCoins,
  cashapp: Smartphone, venmo: Smartphone, statements: FileSpreadsheet, inbox: Mail, bcc: AtSign,
  email_marketing: Send, bookkeeping: BookOpen, bookkeeperFile: FileText, pos: Store,
  apiKeys: KeyRound, webhooks: Webhook, zapier: Zap,
};
const STATUS_WORD = FLOW_WORD;   // HONEST-1: one set of words, flowParts.jsx
const sinceWord = ts => {
  if (!ts) return "";
  const t = new Date(ts);
  if (isNaN(t)) return "";
  const days = daysAgo(ts);   // HONEST-15 item 5: the org's calendar days
  if (days < 30) return `synced ${agoWords(days)}`;
  return "synced " + t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
// HONEST-1: a connection's state is its `flow`, computed once on the server (server/connections/status.js).
// HONEST-4 item 3: an example (the demo's rows, sample rows) is never counted as a connection.
const statusOf = c => c.badge && c.badge.state === "example" ? "example" : c.flow ? c.flow.state : c.status === "broken" || c.status === "quiet" ? "needs_you"
  : c.connected ? "working" : "not_connected";
const sectionOf = c => c.kind === "email_marketing" ? "marketing" : c.kind === "bookkeeping" ? "books"
  : c.kind === "pos" ? "pos" : "giving";

const PAGE_CSS = `.conn-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.conn-grid > .conn-detail{grid-column:1 / -1}
@media (max-width:760px){.conn-grid{grid-template-columns:minmax(0,1fr)}}`;

function ConnCard({ card, open, inside = null, onButton, isAdmin, isReadOnly, onChanged, onNavigate }) {
  const Icon = CONN_ICON[card.icon] || FileText;
  // HONEST-3 item 1: the badge is the server's one badge (server/connections/checks.js badgeOf) when the
  // card carries one: Connected only with a sign-in held, connecting on and a passing check today.
  const badge = card.badge || null;
  const att = badge ? badge.state === "attention" : isBrass(card.status);
  const bucket = badge ? (badge.state === "connected" ? "working" : badge.state === "attention" ? "needs_you" : "off") : bucketOf(card.status);
  const isConnect = card.button && card.button.kind === "connect" && card.status === "not_connected";
  const canPress = card.button && !(card.button.adminOnly && !isAdmin) && !(card.button.writes && isReadOnly);
  return (
    <div id={"conn-" + card.key} data-testid="conn-card" data-key={card.key} data-status={card.status}
      style={{ background: T.white, border: "1px solid " + (open ? T.ink3 : T.hair), borderRadius: 12,
        padding: "16px 18px", display: "flex", gap: 14, alignItems: "flex-start", minWidth: 0, scrollMarginTop: 80, gridColumn: inside ? "1 / -1" : undefined }}>
      {card.custom ? <Letter name={card.name} /> : <span aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 10, background: T.bg, color: T.ink,
        display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Icon size={19} strokeWidth={1.75} />
      </span>}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap" }}>
          <div style={{ minWidth: 0, flex: "1 1 160px" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{card.name}</div>
            <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 2 }}>{card.line}</div>
          </div>
          {card.button && canPress && (
            <button type="button" data-testid="conn-button" data-kind={card.button.kind}
              aria-expanded={card.button.opens ? !!open : undefined}
              disabled={!!card.button.disabled} title={card.button.title || undefined}
              onClick={onButton}
              style={{ background: isConnect ? T.greenDk : T.white, color: isConnect ? T.onFill : T.ink,
                border: "1px solid " + (isConnect ? T.greenLine : T.ink), borderRadius: 9, padding: "8px 15px",
                minHeight: 36, fontSize: 13, fontWeight: 700, cursor: card.button.disabled ? "not-allowed" : "pointer",
                opacity: card.button.disabled ? 0.5 : 1, fontFamily: "inherit", whiteSpace: "nowrap", flexShrink: 0 }}>
              {card.button.label}
            </button>)}
        </div>
        <div data-testid="conn-status" style={{ display: "flex", gap: 7, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, flexShrink: 0, boxSizing: "border-box",
            // HONEST-4 item 1: the dot is the action colour only when the status function says Connected.
            background: att ? T.brassDeep : badge && badge.state === "connected" ? T.greenDk : bucket === "working" && !badge ? T.inkFill : "transparent",
            border: bucket === "waiting" ? "1.5px solid " + T.ink : card.status === "not_connected" || card.status === "example" ? "1.5px solid " + T.ink3 : "none" }} />
          <span data-testid="conn-badge" data-state={badge ? badge.state : card.status} title={badge ? badge.definition : undefined}
            style={{ fontSize: 12, fontWeight: 700, color: att ? T.brassText : card.status === "not_connected" ? T.ink3 : T.ink }}>
            {badge ? badge.label : STATUS_WORD[card.status]}</span>
          {badge && badge.reason && !(card.custom && card.custom.paused) && <span data-testid="conn-badge-reason" style={{ fontSize: 12, color: att ? T.brassText : T.ink3 }}>· {badge.reason}</span>}
          {card.shape && card.shape.last && <span data-testid="conn-last" style={{ fontSize: 12, color: T.ink3 }}>· {card.shape.last.words}</span>}
        </div>
        {card.flow && card.status !== "not_connected"
          ? <div data-testid="conn-reason" style={{ fontSize: 12.5, color: att ? T.brassText : T.ink, lineHeight: 1.5, marginTop: 4 }}><FlowSentence flow={card.flow} onFix={onButton ? anchor => { if (anchor === "fin-unrecorded") return openCharges(onNavigate); if (!open) onButton(); goTo(anchor); } : null} /></div>
          : card.reason && <div data-testid="conn-reason" style={{ fontSize: 12.5, color: att ? T.brassText : T.ink3, lineHeight: 1.5, marginTop: 4 }}>{card.reason}</div>}
        {card.proof && !(card.custom && open) && <div data-testid="conn-proof" data-example={card.proof.example ? "1" : "0"} style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>
          {card.proof.lastWords} · {card.proof.moved30.words}{card.proof.moved30.why ? <span data-testid="proof-why"> · {card.proof.moved30.why}</span> : null}{card.proof.removedWords ? <RemovedGifts id={card.id} words={card.proof.removedWords} canRestore={isAdmin && !isReadOnly} onChanged={onChanged} /> : null}</div>}
        {card.companyName && <div data-testid="connection-company" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.6, marginTop: 4 }}>Connected to {card.companyName}.</div>}
        {!(card.custom && open) && <CardFacts shape={card.custom && card.shape ? { ...card.shape, step: null } : card.shape} canPress={!isReadOnly && (isAdmin || card.own)} onAnswer={open ? undefined : onButton} onChanged={onChanged} />}
        {card.note}
        {inside}
      </div>
    </div>
  );
}

export function ConnectionsPage({ isReadOnly, isAdmin = true, onNavigate, focus = null,
  stripe = null, stripeLoading = false, stripeSaid = "", onConnectStripe, paymentsPanel = null,
  renderGivingSources, bccPanel = null, apiKeysPanel = null, onHeading = () => {} }) {
  const [setup, setSetup] = useState(null);   // FIX-111: { id, name }, the company being set up in place of the cards
  const [d, setD] = useState(null);
  const [mail, reloadMail] = useMailbox();
  const [privacy] = usePrivacy();
  const [inbound, setInbound] = useState(null);
  const [keys, setKeys] = useState(null);
  const [hooks, setHooks] = useState(null);
  const [oauth, setOauth] = useState(null);
  const [open, setOpen] = useState(focus === "inbox" ? "inbox" : "");
  const [filter, setFilter] = useState("");
  const [msg, setMsg] = useState("");
  const [demoSaid, setDemoSaid] = useState({});   // FIX-254: { card key: what a demo says in place of connecting }
  const [busy, setBusy] = useState("");
  const [nonce, setNonce] = useState(0);
  const [rev, setRev] = useState(0);
  const [historyForm, setHistoryForm] = useState(0);
  // POLISH-15 item 5: Statement imports' Upload opens the file import itself, and the card reads again after.
  const stmt = useStatementUpload(() => apiFetch("/connections").then(setD).catch(() => {}));
  useLive("connections.cards", ["gift", "fund", "person"], () => apiFetch("/connections").then(r => { setD(r); setRev(n => n + 1); }).catch(() => {}));   // FIX-89 item 2

  // FIX-74 item 5: a tool connected with no screen open (Zapier, through an API key) gets its moment the next time
  // somebody opens Connections. The server hands each moment out once (connection_firsts.shown_at).
  useEffect(() => {
    if (isReadOnly) return;
    apiFetch("/connections/moments/claim", { method: "POST", body: "{}" })
      .then(r => (r && r.moments && r.moments.length ? import("../lib/firstMoment").then(m => m.showMoments(r.moments)) : null)).catch(() => {});
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const loadInbound = () => apiFetch("/settings/inbound-email").then(setInbound).catch(() => setInbound({ enabled: false }));
  const loadKeys = () => apiFetch("/api-keys").then(r => setKeys(r.keys || [])).catch(() => setKeys(null));
  const loadHooks = () => apiFetch("/webhooks").then(setHooks).catch(() => setHooks(null));
  useLive("connections.tools", ["org"], () => { if (isAdmin) { loadKeys(); loadHooks(); } });   // FIX-109: a key revoked in the panel takes its webhook addresses along
  useEffect(() => {
    apiFetch("/connections").then(setD).catch(e => { setD({ cards: [] }); setMsg(errorMessage(e, "Connections did not load.")); });
    loadInbound();
    apiFetch("/oauth/status").then(r => setOauth(r.providers || {})).catch(() => setOauth({}));
    if (isAdmin) {
      loadKeys();
      loadHooks();
    }
  }, [isAdmin]); // eslint-disable-line

  // A deep link's anchor (#api, #inbox, #stripe, a provider key, a section)
  // lands on its card or section once the cards are drawn.
  useEffect(() => {
    if (!focus || !d) return;
    const el = document.getElementById("conn-" + focus) || document.getElementById("connections-" + focus);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focus, !!d]); // eslint-disable-line

  const startOauth = async (c) => {
    setBusy("connect:" + c.id); setMsg("");
    try {
      const r = await apiFetch(`/oauth/${encodeURIComponent(c.oauthProvider)}/start`, { method: "POST" });
      window.location.href = r.url;
    } catch (e) { setBusy(""); setMsg(e?.body?.sentence || errorMessage(e, "That connection could not be started.")); }
  };
  const [askOauth, squareFirst] = useSquareFirst(startOauth, busy);
  const toggle = (key, auto = null) => {
    setNonce(n => n + 1);
    setOpen(o => (o === key && !auto ? "" : key));
  };
  const resume = async id => {
    setBusy("hook:" + id); setMsg("");
    try { const r = await apiFetch(`/webhooks/${encodeURIComponent(id)}/resume`, { method: "POST" }); setMsg(r.sentence || "Back on."); loadHooks(); }
    catch (e) { setMsg(errorMessage(e, "That did not change.")); }
    setBusy("");
  };

  if (!d) return <div style={{ padding: 40, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;

  if (setup) return <Suspense fallback={<div style={{ padding: 40, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>}>
    <CustomSetup id={setup.id} name={setup.name} onHeading={onHeading} onClose={said => { setOpen(o => (said ? setup.key : o)); setSetup(null); setMsg(said); apiFetch("/connections").then(r => { setD(r); setRev(n => n + 1); }).catch(() => {}); }} />
  </Suspense>;

  // ── The cards, one model for every kind ────────────────────────────────
  const cards = [];
  const oauthNotReady = c => c.oauthProvider && oauth && oauth[c.oauthProvider] && oauth[c.oauthProvider].ready === false;
  // FIX-34 Y: the panel tells this page when a source changed, and the cards
  // are read again, so the card and the tile below it say the same thing.
  const reloadCards = () => apiFetch("/connections").then(r => { setD(r); setRev(n => n + 1); }).catch(() => {});   // SQUARE-1: the panel below reads again too
  const reloadAll = () => { reloadCards(); loadInbound(); reloadMail && reloadMail(); if (isAdmin) { loadKeys(); loadHooks(); } };   // CONNECT-5: after a Disconnect
  const giving = (k, only) => renderGivingSources ? renderGivingSources(k, nonce, reloadCards, only) : null;
  for (const c of d.cards || []) {
    let status = statusOf(c);
    let reason = "";
    const key = c.kind === "own_stripe" ? "stripe" : c.kind === "statements" ? "statements" : c.provider;
    const isFile = c.action === "import";
    const isSource = c.kind === "source" || c.kind === "statements";
    // Stripe set up but not finished is a thing to fix, in Settings' own words.
    if (c.kind === "own_stripe" && stripe && stripe.onboardingStarted && !stripe.turnedOff && !stripe.connected && status !== "working") {
      status = "attention";
      // SAFE-3 item 1: Stripe's own reason, kept on the org when Stripe refused or said it can't charge, wins.
      reason = c.stripeRefusal || (stripe.checked ? "Stripe setup isn't finished. Stripe cannot take gifts on it until it is." : "Steward could not check with Stripe just now.");
    }
    let button;
    const sayDemo = () => setDemoSaid(s => ({ ...s, [key]: demoConnectWords(c.label) }));   // FIX-254: before a key is asked for
    // HONEST-4 item 6 (F20): a connected row opens its own panel, its proof and checks first, and
    // the giving-pages setup after; it never opens on Connect.
    // FIX-64 item 4: Xero has one card. Its accounts, its queue and its checks open inside it, with no second Xero under it.
    const waits = c.connected && ["source", "pos", "own_stripe"].includes(c.kind) && !c.example;
    const detail = () => c.provider === "xero" ? <XeroSync card={c} isReadOnly={isReadOnly} isAdmin={isAdmin} onChanged={reloadCards} /> : <>
      {/* FIX-113: "See the payments" opens on them. */}
      {waits && <WaitingPayments id={c.id} version={JSON.stringify(c.waiting || null) + rev} />}
      {/* CONNECT-4: a connected register (Square) is a giving source too; its own tile (locations,
          Gifts go to, Check now) comes first, then the item mapping and the figures. */}
      {c.kind === "pos" && c.connected && c.mode !== "file" && giving(null, c.provider)}
      {/* SQUARE-1: Stripe's history waits for Import and asks "Same gift?" like any source, on its own tile. */}
      {c.kind === "own_stripe" && (c.readsHistory || c.firstRead) && giving(null, "stripe")}
      {/* CONNECT-5: the history half's own Connect. It used to go to the page it was already on. */}
      {c.kind === "own_stripe" && !c.readsHistory && historyForm > 0 && <div key={"history" + historyForm} data-testid="stripe-history-form">{giving("stripe", "stripe")}</div>}
      {c.kind === "own_stripe" && !c.connected && paymentsPanel}
      {/* CONNECT-5: a donation through the pages that looks like a gift already here is answered on this card. */}
      {c.kind === "own_stripe" && <SameGiftList door="stripe" disabled={isReadOnly || !isAdmin} version={rev} onAnswered={reloadCards} />}
      <ConnectionsView key={"view" + nonce} version={rev} onRead={setD} onPart={part => (part === "history" ? (d.demo ? sayDemo() : setHistoryForm(n => n + 1)) : onConnectStripe && onConnectStripe())} isReadOnly={isReadOnly} isAdmin={isAdmin} onNavigate={onNavigate} onlyIds={[c.id]} bare
        mappings={c.kind === "bookkeeping" ? "books" : c.kind === "pos" ? "pos" : null} />
      {c.kind === "own_stripe" && c.connected && paymentsPanel}
      {c.kind === "source" && giving(null)}
    </>;
    if (status === "not_connected") {
      if (c.kind === "own_stripe") button = { kind: "connect", label: stripeLoading ? "Opening…" : "Connect", adminOnly: true, writes: true, onClick: () => onConnectStripe && onConnectStripe() };
      else if (c.oauthProvider) button = { kind: "connect", label: busy === "connect:" + c.id ? "Opening…" : "Connect", adminOnly: true, writes: true,
        disabled: oauthNotReady(c), title: oauthNotReady(c) ? oauth[c.oauthProvider].sentence : "", onClick: () => askOauth(c) };
      else if (c.kind === "statements") button = { kind: "import", label: stmt.opening ? "Opening…" : "Upload", adminOnly: true, onClick: stmt.open };   // POLISH-15 item 5
      else if (isFile) button = { kind: "import", label: "Import a file", opens: true, adminOnly: true, onClick: () => toggle(key), detail: () => giving(null) };
      else if (isSource) button = { kind: "connect", label: "Connect", opens: true, adminOnly: true, writes: true, onClick: () => toggle(key, c.provider), detail: () => giving(c.provider) };
      if (d.demo && button && button.kind === "connect") button = { ...button, opens: false, detail: null, onClick: sayDemo };
    } else if (status !== "unavailable") {
      // HONEST-1: the button is the flow's one step when it names one ("Turn on giving pages", "Map them").
      const fix = status === "attention" || status === "needs_you";
      const stepLabel = c.flow && c.flow.step && c.flow.step.to ? c.flow.step.label : null;
      button = { kind: fix ? "fix" : "manage", label: stepLabel && status !== "working" ? stepLabel : fix ? "Fix" : "Manage", opens: true,
        onClick: () => (status === "attention" && c.kind === "own_stripe" && !c.connected && stripe && stripe.checked && onConnectStripe) ? onConnectStripe() : (toggle(key), c.flow && c.flow.unreadable && open !== key && goTo("waiting-payments")),   // FIX-113
        detail: c.kind === "statements" ? () => giving(null) : detail };
      if (c.kind === "statements") button = { ...button, label: stmt.opening ? "Opening…" : "Upload", opens: false, onClick: stmt.open, detail: null };   // POLISH-15 item 5
    }
    // FIX-93 item 6: signing in again is the step itself, so the button starts it; the panel stays one press away.
    let note = null;
    if (c.flow && c.flow.step && c.flow.step.reconnect && c.oauthProvider) {
      note = <button type="button" data-testid="conn-open-panel" onClick={() => toggle(key)} style={{ background: "none", border: "none", padding: 0, marginTop: 6, font: "inherit", fontSize: 12.5, fontWeight: 700, color: T.ink, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" }}>{open === key ? "Close" : "Open"} its settings and checks</button>;
      button = { ...button, label: busy === "connect:" + c.id ? "Opening…" : "Reconnect", opens: false, adminOnly: true, writes: true, disabled: oauthNotReady(c), title: oauthNotReady(c) ? oauth[c.oauthProvider].sentence : "", onClick: () => askOauth(c) };
    }
    if (status === "not_connected" && oauthNotReady(c)) reason = oauth[c.oauthProvider].sentence;
    // FIX-22: a provider Steward is holding back (Xero) has no Connect at all.
    if (status === "not_connected" && oauthNotReady(c) && oauth[c.oauthProvider].held) button = null;
    // Square is listed only where it is live: an unconnected Square card on a
    // deployment with no Square app is a button that cannot finish.
    if (c.provider === "square" && (status === "not_connected" || status === "unavailable") && oauthNotReady(c)) continue;
    if (c.custom) {   // FIX-111: a company people connected. Its fields, its answers and its steps are its own (connections/CustomCard.jsx)
      const toSetup = () => { setMsg(""); setSetup({ id: c.id, key, name: c.label }); }, mine = { id: c.id, name: c.label, custom: c.custom, gifts30: c.gifts30, cents30: c.dollars30Cents, figureSource: c.figureSource };
      if (open !== key && isAdmin && !isReadOnly) note = <Suspense fallback={null}><CustomStep card={mine} onChanged={reloadCards} onNew={toSetup} /></Suspense>;
      button = !c.custom.onAt && open !== key ? { kind: "fix", label: "Finish setting it up", adminOnly: true, writes: true, onClick: toSetup } : { kind: "manage", label: open === key ? "Close" : "Manage", opens: true, onClick: () => toggle(key) };
      button.detail = () => <Suspense fallback={null}><CustomCard card={mine} isAdmin={isAdmin} isReadOnly={isReadOnly} version={rev} onChanged={reloadCards} onFields={toSetup} /></Suspense>;
    }
    const answer = demoSaid[key] || (c.kind === "own_stripe" ? stripeSaid : "");
    if (answer) note = <>{note}<div role="status" data-testid="conn-answer" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, marginTop: 6 }}>{answer}</div></>;
    const section = isFile || c.kind === "statements" ? "files" : sectionOf(c);
    cards.push({ id: c.id, key, section, provider: c.provider, flow: status === "attention" ? null : c.flow,
      icon: c.kind === "own_stripe" ? "stripe" : c.kind === "source" || c.kind === "statements" ? key : c.kind,
      name: c.label, custom: c.custom || null, line: c.subtitle, status, badge: status === "attention" ? { state: "attention", label: FLOW_WORD.attention, reason: "setup isn't finished" } : c.badge, shape: c.example ? null : c.shape,
      reason: reason || (c.kind === "statements" ? lastFileLine(c) : "") || (isFile && c.flow && c.connected ? c.flow.sentence : ""),
      synced: sinceWord(c.lastSyncedAt || c.lastSentAt || c.lastGiftDate), button, note, proof: c.proof || null, companyName: c.companyName || null,
      // HONEST-5 item 3: the server's one word for the card decides its bucket in the header.
      // HONEST-6 item 4 (fleet: "Connections header '3 file tools' vs 5 file tool cards listed"): a card drawn as a
      // file row is counted as a file tool, whatever its sign-in word says (an unconnected one said "not connected").
      bucket: status === "attention" ? "needs_you" : c.word && c.word.bucket === "example" ? "example" : section === "files" && status !== "unavailable" ? "file" : c.word ? c.word.bucket : null });
  }
  // DONORBOX HAS NO ADAPTER (LANDING-3). It is listed because people ask for
  // it, and it says what is true: its export comes in as a statement.
  if (!cards.some(c => c.key === "donorbox")) cards.push({ key: "donorbox", section: "files", icon: "donorbox", name: "Donorbox",
    line: "Steward has no direct Donorbox connection yet. Its gift export comes in as a statement file.",
    status: "not_connected", button: { kind: "import", label: "Import a file", opens: true, adminOnly: true, onClick: () => toggle("donorbox"), detail: () => giving(null) } });

  // Email and calendar: the one inbox card, and the BCC address.
  if (mail) {
    const ps = (mail.providers || []);
    const broken = ps.find(p => p.connected && p.lastError);
    const conn = ps.filter(p => p.connected);
    const last = conn.map(p => p.lastSyncedAt).filter(Boolean).sort().pop();
    const st = broken ? "attention" : mail.connected ? "connected" : "not_connected";
    // HONEST-3 item 1: the server's one badge (checks.js mailboxBadge); the worst of the connected ones.
    const badges = conn.map(p => p.badge).filter(Boolean);
    const mailBadge = badges.find(b => b.state === "attention") || badges[0] || null;
    const { shape: inboxShape, badge: inboxBadge } = mailboxShape(mail, mailBadge);   // CONNECT-5 item 6
    cards.push({ key: "inbox", section: "inbox", icon: "inbox", name: "Gmail and Outlook",
      line: "Emails and meetings with people on file land on their timeline. Each person connects their own.",
      badge: inboxBadge, shape: inboxBadge.state === "example" ? null : inboxShape, own: true, status: inboxBadge && inboxBadge.state === "example" ? "example" : inboxBadge && inboxBadge.state === "attention" ? "attention" : st, reason: broken ? broken.lastError : inboxBadge && inboxBadge.state === "example" ? `${EXAMPLE_LABEL}: a made-up inbox (${conn.map(p => p.address).filter(Boolean).join(", ")}).`   // HONEST-5 item 1
        : st === "connected" ? `Signed in as ${conn.map(p => p.address).filter(Boolean).join(", ")}.` : "",
      synced: sinceWord(last), note: privacy && privacy.on ? <PrivacyLine data={privacy} /> : null,
      button: { kind: st === "attention" ? "fix" : st === "connected" ? "manage" : "connect", label: st === "attention" ? "Fix" : st === "connected" ? "Manage" : "Connect",
        opens: true, onClick: () => toggle("inbox"),
        detail: () => <InboxConnectCard isReadOnly={isReadOnly} onNavigate={onNavigate} /> } });
  }
  if (inbound) {
    const on = !!(inbound.enabled && inbound.address);
    cards.push({ key: "bcc", section: "inbox", icon: "bcc", name: "BCC address",
      line: on ? `BCC ${inbound.address} on an email and it is logged to the person it names.` : "One address for the organization: BCC it on an email and it is logged to the person it names.", ...bccShape(inbound),
      status: on ? "connected" : "not_connected",
      button: inbound.deploymentEnabled && inbound.orgEnabled === false
        ? { kind: "connect", label: "Turn on", adminOnly: true, writes: true, onClick: () => apiFetch("/settings/inbound-email/switch", { method: "POST", body: JSON.stringify({ on: true }) }).then(r => { setMsg(r.sentence); loadInbound(); }).catch(e => setMsg(errorMessage(e, "That did not change."))) }
        : { kind: on ? "manage" : "connect", label: on ? "Manage" : "Connect", opens: true, onClick: () => toggle("bcc"), detail: () => bccPanel } });
  }
  // Books: the bookkeeper file needs nothing connected; it is always ready.
  cards.push({ key: "bookkeeper-file", section: "books", icon: "bookkeeperFile", name: "Bookkeeper file",
    line: "A monthly file of every gift, by fund and payout, that adds up to the cent. Nothing to connect.",
    status: "ready", button: { kind: "manage", label: "Manage", onClick: () => onNavigate && onNavigate("finance", "close") } });
  // Build your own.
  if (isAdmin) {
    const live = (keys || []).filter(k => !k.revokedAt);
    // FIX-110: a gift Zapier or an API key sent that looks like one already here is answered on the card it came by, and
    // on that one only (server/connections/apiSameGift.js says which).
    const waits = key => d.apiDoor && d.apiDoor.card === key && d.apiDoor.questions > 0 ? {
      status: "attention", badge: apiDoorBadge(d.apiDoor.questions), bucket: "needs_you", reason: "",
      note: <SameGiftList door="api" onCard disabled={isReadOnly || !isAdmin} version={rev} onAnswered={reloadCards} /> } : null;
    const used = live.map(k => k.lastUsedAt).filter(Boolean).sort().pop();
    cards.push({ key: "api", section: "api", icon: "apiKeys", name: "API keys",
      line: "For Zapier or your own tools. A key reads your people and gifts and is shown once.", ...keysShape(live),
      status: live.length ? "connected" : "not_connected",
      reason: live.length ? `${live.length} ${live.length === 1 ? "key" : "keys"} in use.` : "",
      synced: used ? sinceWord(used).replace(/^synced/, "last used") : "",
      button: { kind: live.length ? "manage" : "connect", label: live.length ? "Manage" : "Connect", opens: true, onClick: () => toggle("api"), detail: () => apiKeysPanel }, ...waits("api") });
    const eps = (hooks && hooks.endpoints) || [];
    const paused = eps.find(e => e.paused);
    const lastHook = eps.map(e => e.lastDeliveredAt).filter(Boolean).sort().pop();
    const hookDetail = () => (
      <div data-testid="webhooks-detail" style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 12, padding: "16px 18px" }}>
        <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.55, marginBottom: 10 }}>{hooks?.definition}</div>
        {!eps.length && <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.55 }}>Nothing is set up yet. An endpoint is added through the Steward API with an API key, or by Zapier when a Zap starts. <a href="/developers" style={{ color: T.ink, fontWeight: 700 }}>How the API works</a></div>}
        {eps.map(e => (
          <div key={e.id} data-testid="webhook-row" style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid " + T.hair }}>
            <code style={{ fontSize: 12.5, color: T.ink, overflowWrap: "anywhere", flex: "1 1 240px", minWidth: 0 }}>{e.url}</code>
            <span style={{ fontSize: 12.5, color: e.paused ? T.brassText : T.ink3, flex: "1 1 200px", minWidth: 0 }}>{e.sentence}</span>
            {e.paused && !isReadOnly && <button type="button" onClick={() => resume(e.id)} disabled={busy === "hook:" + e.id}
              style={{ background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 9, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
              {busy === "hook:" + e.id ? "Turning on…" : "Turn back on"}</button>}
          </div>))}
      </div>);
    const hst = paused ? "attention" : eps.length ? "connected" : "not_connected";
    cards.push({ key: "webhooks", section: "api", icon: "webhooks", name: "Webhooks",
      line: "Steward posts to an address you choose when something happens here, signed and retried for a day.", ...hooksShape(eps),
      status: hst, reason: paused ? paused.sentence : "", synced: lastHook ? sinceWord(lastHook).replace(/^synced/, "last delivered") : "",
      button: { kind: hst === "attention" ? "fix" : hst === "connected" ? "manage" : "connect", label: hst === "attention" ? "Fix" : hst === "connected" ? "Manage" : "Connect",
        opens: true, onClick: () => toggle("webhooks"), detail: hookDetail } });
    const zap = eps.filter(isZap);
    cards.push({ key: "zapier", section: "api", icon: "zapier", name: "Zapier",
      // HONEST-5 item 4: Zapier's one true line (shared/connectionWords.js), the help article's and the public page's.
      line: ZAPIER.line, ...hooksShape(zap, { zap: true }),
      status: zap.length ? "connected" : "not_connected",
      reason: zap.length ? `${zap.length} ${zap.length === 1 ? "Zap is" : "Zaps are"} listening.` : "",
      button: { kind: zap.length ? "manage" : "connect", label: zap.length ? "Manage" : "Connect", opens: true, onClick: () => toggle("zapier"),
        detail: () => (
          <div data-testid="zapier-detail" style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 12, padding: "16px 18px", fontSize: 13, color: T.ink, lineHeight: 1.6 }}>
            <p style={{ margin: "0 0 8px" }}>{ZAPIER.sentence}</p>
            <ol style={{ margin: 0, paddingLeft: 20 }}>
              {ZAPIER.steps.map(x => <li key={x}>{x}</li>)}
            </ol>
            <div style={{ marginTop: 8 }}><a href="/developers" style={{ color: T.ink, fontWeight: 700 }}>About API keys and webhooks</a></div>
          </div>) }, ...waits("zapier") });
  }

  // ── The summary line ───────────────────────────────────────────────────
  // HONEST-5 item 3: every card in exactly one bucket, from its one status (shared/connectionWords.js):
  // working, needs you (stopped, silent or waiting), examples, file tools, not connected. Each number
  // filters to its own cards, and the line under it says what each word means.
  const bucketOfCard = c => c.bucket || wordBucket({ badgeState: c.badge ? c.badge.state : null, status: c.status,
    file: (c.section === "files" && c.status !== "unavailable") || c.key === "bookkeeper-file" });   // HONEST-6: drawn as a file row
  const counts = Object.fromEntries(BUCKETS.map(b => [b, cards.filter(c => bucketOfCard(c) === b).length]));
  const shown = filter ? cards.filter(c => bucketOfCard(c) === filter) : cards;
  const order = c => { const i = GIVING_ORDER.indexOf(c.key); return c.custom ? -1 : i < 0 ? 99 : i; };   // FIX-111: one people connected comes before the ones nobody has
  // FIX-111: the answers of "Where else do your gifts come in?"
  const showCard = k => setTimeout(() => { const el = document.getElementById("conn-" + k); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 150);
  const connectByName = k => { const c = cards.find(x => x.key === k); if (c && c.button) { c.button.onClick(); if (c.button.opens || d.demo) showCard(k); } };
  const openByName = k => { if (open !== k) toggle(k); showCard(k); };
  const setUpByName = async name => {
    let id = "";
    try { const r = await apiFetch("/giving-sources/custom", { method: "POST", body: JSON.stringify({ name }) }); id = r.id; (await import("./connections/customParts")).rememberAddress(r.id, r.address); }
    catch (e) { if (!(e.body && e.body.error === "already_there")) throw e; id = e.body.id; }
    const now = await apiFetch("/connections"), c = (now.cards || []).find(x => x.id === id); setD(now);
    return { id, key: c ? c.provider : "", name: c ? c.label : name };
  };
  const sumBtn = (on) => ({ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 700, cursor: "pointer",
    textDecoration: "underline", textUnderlineOffset: 3, color: on ? T.brassText : T.ink });

  return (
    <div data-testid="connections-page" style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      <style>{PAGE_CSS}</style>
      {stmt.node}
      <div data-testid="connections-summary" style={{ fontSize: 15, color: T.ink, lineHeight: 1.6 }}>
        {BUCKETS.filter(b => b === "working" || b === "needs_you" || counts[b]).map((b, i, all) => (
          <span key={b}>
            <button type="button" data-testid={"summary-" + b} data-count={counts[b]} aria-pressed={filter === b} title={BUCKET_WORDS[b].definition}
              style={sumBtn(b === "needs_you" && counts[b] > 0)} onClick={() => setFilter(f => f === b ? "" : b)}>
              {counts[b]} {counts[b] === 1 ? BUCKET_WORDS[b].one : BUCKET_WORDS[b].many}</button>{i < all.length - 1 ? ", " : "."}
          </span>))}
        {filter && <button type="button" onClick={() => setFilter("")} style={{ ...sumBtn(false), fontWeight: 600, color: T.ink3, marginLeft: 12 }}>Show every connection</button>}
        <div data-testid="connections-summary-defs" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.55, marginTop: 4, maxWidth: 760 }}>
          {BUCKETS.filter(b => b === "working" || b === "needs_you" || counts[b])
            .map(b => `${BUCKET_WORDS[b].many[0].toUpperCase() + BUCKET_WORDS[b].many.slice(1)}: ${BUCKET_WORDS[b].definition}`).join(" ")}
        </div>
      </div>
      {msg && <div role="status" style={{ fontSize: 13, color: T.ink }}>{msg}</div>}
      {squareFirst}
      {isAdmin && !isReadOnly && !filter && <GivingNameBox onUpload={stmt.open} onOpen={openByName} onConnect={connectByName}
        connected={k => { const c = cards.find(x => x.key === k); return !c || !c.button || c.button.disabled ? null : c.button.kind === "connect" ? "off" : "on"; }}
        onSetUp={async name => { const r = await setUpByName(name); setMsg(""); setSetup(r); }} />}

      {SECTIONS.map(sec => {
        const all = shown.filter(c => c.section === sec.id).sort((a, b) => sec.id === "giving" || sec.id === "files" ? order(a) - order(b) : 0);
        const list = all.filter(c => c.status !== "unavailable");
        const later = all.filter(c => c.status === "unavailable");
        if (!all.length) return null;
        return (
          <section key={sec.id} id={"connections-" + sec.id} data-testid="connections-section" data-section={sec.id} style={{ scrollMarginTop: 80 }}>
            <h3 style={{ margin: "0 0 2px", fontSize: 17, fontWeight: 700, color: T.ink }}>{sec.title}</h3>
            <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 12 }}>{sec.line}</div>
            <div className="conn-grid">
              {sec.id === "files" ? list.flatMap(c => {
                const isOpen = open === c.key && c.button && c.button.detail;
                const out = [<FileRow key={c.key} card={c} canPress={isAdmin} onUpload={c.button ? c.button.onClick : () => toggle(c.key)} />];
                if (c.key === "statements" && c.shape && c.shape.questions > 0) out.push(<div key="statements:same" id="conn-file-questions" style={{ scrollMarginTop: 170 }} className="conn-detail" data-testid="statements-same-gift"><SameGiftList door="file" disabled={isReadOnly || !isAdmin} version={rev} onAnswered={reloadCards} /></div>);
                if (isOpen) out.push(<div key={c.key + ":detail"} className="conn-detail" data-testid="conn-detail" data-key={c.key}
                  style={{ minWidth: 0 }}>{c.button.detail()}</div>);
                return out;
              }) : list.flatMap(c => {
                const isOpen = open === c.key && c.button && c.button.detail, inside = isOpen && (c.key === "xero" || c.custom);
                const out = [<ConnCard key={c.key} onNavigate={onNavigate} card={c} open={isOpen} inside={inside ? c.button.detail() : null} isAdmin={isAdmin} isReadOnly={isReadOnly}
                  onButton={c.button ? c.button.onClick : undefined} onChanged={reloadAll} />];
                if (isOpen && !inside) out.push(<div key={c.key + ":detail"} className="conn-detail" data-testid="conn-detail" data-key={c.key}
                  style={{ minWidth: 0 }}>{c.button.detail()}</div>);
                return out;
              })}
            </div>
            {later.length > 0 && <div style={{ marginTop: 10 }}>{later.map(c => <UnavailableLine key={c.key} card={c} canPress={!isReadOnly} />)}</div>}
          </section>);
      })}

      {/* Other: what is not a connection. The donation form embed and the QR
          code moved to Fundraising; this pointer stays for one release. */}
      {!filter && (
        <section id="connections-other" data-testid="connections-section" data-section="other">
          <h3 style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 700, color: T.ink }}>Other</h3>
          <div data-testid="connections-moved-pointer" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55 }}>
            Your donation form embed code and QR code have moved to{" "}
            <button type="button" onClick={() => onNavigate && onNavigate("fundraising", { frSection: "pages" })}
              style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>
              Fundraising, Giving pages and forms</button>.
          </div>
        </section>)}
    </div>
  );
}

export default ConnectionsView;
