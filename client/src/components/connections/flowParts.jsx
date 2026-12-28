// HONEST-1 · what a connection's one status (`flow`, server/connections/status.js) looks like on a
// screen. The Settings badge and line, the summary over the page, Home's lines and Finance's
// QuickBooks line all draw from here, so the words cannot drift apart. Nothing here decides a state.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { T } from "../shared";
import { Figure } from "../Figure";
import { errorMessage } from "../../lib/domainError";
import { STATE_WORDS as SW } from "../../../../shared/connectionCard.js";

// The badge word for a card. `flow` cards (every API connection) use the flow's own label; the
// page's other cards (inbox, BCC, keys) keep their words.
// CONNECT-5: the words are the one card shape's (shared/connectionCard.js).
export const FLOW_WORD = { working: SW.moving.label, waiting: SW.set_up.label, needs_you: SW.stopped.label,
  not_connected: SW.not_set_up.label, unavailable: "Not available yet", example: "Example data",   // HONEST-2, HONEST-4: a made-up connection
  connected: SW.moving.label, attention: SW.stopped.label, ready: "Ready" };
// The summary line's three buckets.
export const bucketOf = s => s === "needs_you" || s === "attention" ? "needs_you"
  : s === "waiting" ? "waiting" : s === "working" || s === "connected" || s === "ready" ? "working" : "off";
export const isBrass = s => bucketOf(s) === "needs_you";

// One flow sentence, with its figure opening the rows when it carries one (QuickBooks' waiting gifts).
// HONEST-4 item 2: a flow with `fixes` (QuickBooks) says its headline, then each reason as a link to the
// control that fixes it. `onFix(anchor)` opens it; without one (a line elsewhere) the reasons are words.
export function FlowSentence({ flow, style, onFix = null }) {
  if (!flow) return null;
  const text = flow.fixes && flow.fixes.length && flow.head ? flow.head : flow.sentence;
  const fixes = flow.fixes && flow.fixes.length && flow.head ? flow.fixes : [];
  const tail = fixes.map(x => <span key={x.anchor + x.words}>{" "}{onFix
    ? <button type="button" data-testid="flow-fix" data-anchor={x.anchor} onClick={() => onFix(x.anchor)}
      style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", fontWeight: 700, textAlign: "left",
        textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" }}>{x.words}</button>
    : x.words}</span>);
  // FIX-113: the payments that wait, said last, open their rows.
  if (flow.waits && onFix && text.endsWith(flow.waits)) return <span style={style}>{text.slice(0, -flow.waits.length)}<button type="button" data-testid="flow-waits" className="figure-inline"
    onClick={() => onFix("waiting-payments")} style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer" }}>{flow.waits}</button>{tail}</span>;
  // FIX-151: "2 gifts ($30.00) waiting. 14 older gifts haven't been sent.": the server sends the headline in parts, and a
  // part with a figure is the number that opens its own rows. Nothing here reads a number back off the words.
  if (flow.parts) return <span style={style}>{flow.parts.map((p, i) => p.figure && p.figure.source
    ? <Figure key={i} variant="inline" kind={p.figure.kind} value={p.figure.value} figureKey={p.figure.kind === "money" ? "connection-waiting" : "connection-unsent"}
      unit={p.figure.unit} label={p.figure.label} source={p.figure.source} definition={p.figure.definition} />
    : <span key={i}>{p.text}</span>)}{fixes.length ? tail : flow.sentence.slice(flow.head.length)}</span>;
  return <span style={style}>{text}{tail}</span>;
}

// "Bring in a file": a tool with no account to connect. One row, one Upload button (ONBOARD-5's words).
export function FileRow({ card, onUpload, canPress }) {
  return (
    <div data-testid="file-row" data-key={card.key} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap",
      background: T.white, border: "1px solid " + T.hair, borderRadius: 12, padding: "12px 16px", minWidth: 0 }}>
      <div style={{ flex: "1 1 200px", minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{card.name}</div>
        <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>{card.line}</div>
        {/* POLISH-15 item 5: a file row's own fact (Statement imports: its last file) under what it is */}
        {card.reason && <div data-testid="file-row-last" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5 }}>{card.reason}</div>}
      </div>
      {canPress && <button type="button" data-testid="file-upload" onClick={onUpload}
        style={{ background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 9, padding: "7px 14px",
          fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
        aria-busy={card.button && card.button.label === "Opening…" ? "true" : undefined}>{(card.button && card.button.label === "Opening…") ? "Opening…" : "Upload"}</button>}
    </div>);
}

// "Not available yet. Tell us you need it": one line, a POST that records the ask for /ops.
export function UnavailableLine({ card, canPress }) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    try { const r = await apiFetch("/connections/ask", { method: "POST", body: JSON.stringify({ provider: card.provider }) }); setSaid(r.sentence); }
    catch (e) { setSaid(errorMessage(e, "That did not go through. Try again in a minute.")); }
    setBusy(false);
  };
  return (
    <div data-testid="conn-unavailable" data-key={card.key} style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6 }}>
      <strong style={{ color: T.ink }}>{card.name}</strong>: not available yet.{" "}
      {said ? <span role="status" style={{ color: T.ink }}>{said}</span>
        : canPress && <button type="button" data-testid="conn-ask" disabled={busy} onClick={ask}
          style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700,
            textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" }}>Tell us you need it</button>}
    </div>);
}

// HONEST-2 item 1: a surface outside Connections that names a connection's state (Finance's Money in,
// the Stripe payments panel) shows the card's own flow word, never a "Connected" of its own.
export function FlowWord({ kind = null, provider = null, fallback = "", style, testid = "flow-word", version = 0 }) {
  const [card, setCard] = useState(undefined);
  const rev = useLiveRev("connections.word", ["gift", "fund", "person"]);   // FIX-151
  useEffect(() => { apiFetch("/connections").then(r => setCard((r.cards || []).find(c => (kind ? c.kind === kind : c.provider === provider)) || null)).catch(() => setCard(null)); }, [kind, provider, version, rev]);   // CONNECT-5: `version` moves when what is around it was read again
  // HONEST-3 item 1: the card's one badge (server/connections/checks.js), the same words as Settings.
  const word = card && card.badge ? card.badge.words : card && card.flow ? card.flow.label : fallback;
  if (!word) return null;
  return <span data-testid={testid} data-state={card && card.badge ? card.badge.state : card && card.flow ? card.flow.state : ""} title={card && card.flow ? card.flow.sentence : undefined} style={style}>{word}</span>;
}

// Home and Finance: the connections a person has to act on, from the same GET /connections the
// Settings page reads. `providers` limits it (Finance shows QuickBooks only); `states` says which.
export function ConnectionLines({ onNavigate, providers = null, states = ["needs_you"], testid = "home-connection-line" }) {
  const [cards, setCards] = useState(null);
  const [reach, setReach] = useState(null);   // HONEST-3 item 2: "Steward isn't emailing anyone about this …"
  // FIX-151: read once when the page opened, an open Finance kept the old count beside Connections' new one. A read that fails
  // after the first keeps what is on screen.
  const rev = useLiveRev("connections.lines", ["gift", "fund", "person"]);
  useEffect(() => { apiFetch("/connections").then(r => { setCards(r.cards || []); setReach(r.alertReach || null); }).catch(() => setCards(c => c || [])); }, [rev]);
  if (!cards) return null;
  const list = cards.filter(c => c.flow && states.includes(c.flow.state) && (!providers || providers.includes(c.provider)));
  if (!list.length) return null;
  return list.map(c => {
    const brass = c.flow.state === "needs_you";
    const step = c.flow.step && c.flow.step.to;
    return (
      <div key={c.id} data-testid={testid} data-provider={c.provider} data-state={c.flow.state}
        style={{ display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap", padding: "10px 14px", borderRadius: 10,
          background: T.white, border: "1px solid " + (brass ? T.gold600 : T.hair), margin: "8px 0" }}>
        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, background: brass ? T.brassDeep : T.inkFill, flexShrink: 0 }} />
        <span style={{ flex: "1 1 260px", minWidth: 0 }}>
          <FlowSentence flow={c.flow} style={{ fontSize: 13.5, color: brass ? T.brassText : T.ink, lineHeight: 1.5 }}
            onFix={onNavigate && step ? () => onNavigate("settings", { section: step.section, focus: step.focus }) : null} />
          {brass && reach && <span data-testid={testid + "-reach"} style={{ display: "block", fontSize: 12.5, color: T.ink, lineHeight: 1.5, marginTop: 2 }}>{reach}</span>}
        </span>
        {step && onNavigate && <button type="button" data-testid={testid + "-step"}
          onClick={() => onNavigate("settings", { section: step.section, focus: step.focus })}
          style={{ background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 9, padding: "6px 12px",
            fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>{c.flow.step.label}</button>}
      </div>);
  });
}
