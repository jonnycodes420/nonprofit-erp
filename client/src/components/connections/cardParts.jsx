// connections/cardParts.jsx · CONNECT-5 item 6. THE LAST THREE THINGS EVERY CONNECTION CARD SAYS.
//
// The card's state and its step come from its `shape` (shared/connectionCard.js): the server puts one on each of its
// cards (server/connections/cardFacts.js), and shapeFor below builds the same one for the cards this page draws itself
// (the mailbox, the BCC address, API keys, webhooks, Zapier). Here are the last count and day, the "Same gift?" link,
// and Disconnect, which says what is kept before it does anything.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { askConfirm } from "../ConfirmDialog";
import { errorMessage } from "../../lib/domainError";
import { disconnect } from "../../lib/disconnect";
import { shapeOf } from "../../../../shared/connectionCard.js";
import { EXAMPLE_LABEL } from "../../../../shared/connectionWords.js";

const stamp = at => { const d = new Date(at); return isNaN(d) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
const count = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${Number(n) === 1 ? one : many}`;
const post = (method, path, body) => ({ method, path, body });

// { connected, at, what, n, stopped, step, sentence, title, keeps, calls } -> the one shape, and its badge.
function shapeFor(f) {
  const shape = shapeOf({ connected: f.connected, last: f.at ? { at: f.at, count: f.n ?? null, words: `${f.n != null ? count(f.n, ...f.what) : f.what[0]} ${stamp(f.at)}` } : null,
    stopped: !!f.stopped, step: f.step || null, sentence: f.sentence || "", disconnect: f.calls && f.calls.length ? { title: f.title, keeps: f.keeps, calls: f.calls, now: f.now || null } : null });
  return { shape, badge: { state: f.example ? "example" : !f.connected ? "not_connected" : shape.state === "moving" ? "connected" : "attention",
    label: f.example ? EXAMPLE_LABEL : shape.label, reason: f.reason || null, definition: shape.definition } };
}

export function mailboxShape(mail, badge) {
  const on = (mail.providers || []).filter(p => p.connected), first = on.slice().sort((a, b) => String(b.lastSyncedAt || "").localeCompare(String(a.lastSyncedAt || "")))[0];
  const at = first && ((first.health && first.health.lastMailReadAt) || first.lastSyncedAt);
  return shapeFor({ connected: on.length > 0, at, what: ["Last read"], stopped: !!badge && badge.state === "attention", reason: badge && badge.reason, example: !!badge && badge.state === "example",
    step: mail.archivedSentence ? null : { label: "Read now" }, title: on.length === 1 ? `Disconnect ${on[0].label}?` : "Disconnect both mailboxes?",
    keeps: "Steward stops reading your mail. Every conversation and meeting it already logged stays on the records.",
    calls: on.map(p => post("POST", `/oauth/${p.key}/disconnect`, {})) });
}
export function bccShape(inbound) {
  const on = !!(inbound.enabled && inbound.address);
  return shapeFor({ connected: on, at: inbound.lastLogged && inbound.lastLogged.at, n: inbound.lastLogged && inbound.lastLogged.count, what: ["email logged", "emails logged"],
    step: { label: "BCC it on one email" }, title: "Turn off the BCC address?", keeps: "Mail sent to it is no longer logged. Every email it already logged stays on the person's timeline.",
    calls: [post("POST", "/settings/inbound-email/switch", { on: false })] });
}
// FIX-110: gifts another tool sent, waiting for "Same gift?".
export const apiDoorBadge = n => ({ state: "attention", label: "Needs you", reason: count(n, "question", "questions"), definition: "A gift that came this way looks like one you already have. It isn't added until you say." });
export function keysShape(live) {
  return shapeFor({ connected: live.length > 0, at: live.map(k => k.lastUsedAt).filter(Boolean).sort().pop(), what: ["Last used"], step: { label: "Use a key once" },
    title: `Revoke ${count(live.length, "key", "keys")}?`, keeps: "Any tool using them stops at once, and a key can't be brought back. Every person and gift they added stays in Steward.",
    calls: live.map(k => post("DELETE", `/api-keys/${encodeURIComponent(k.id)}`)),
    now: { path: "/api-keys", what: ["key", "keys"], of: r => keysShape(r.keys.filter(k => !k.revokedAt)).shape.disconnect } });
}
export const isZap = e => /zapier\.com/i.test(e.url || "");
export function hooksShape(eps, { zap = false } = {}) {
  const paused = eps.find(e => e.paused);
  return shapeFor({ connected: eps.length > 0, at: eps.map(e => e.lastDeliveredAt).filter(Boolean).sort().pop(), what: ["Last delivered"], stopped: !!paused, reason: paused ? "paused" : null,
    step: paused ? { label: "Turn back on" } : { label: "Waiting for something to send" }, title: zap ? "Disconnect Zapier?" : `Remove ${count(eps.length, "address", "addresses")}?`,
    keeps: `Steward stops posting to ${eps.length === 1 ? "it" : "them"}, and the delivery history goes too. What already arrived there stays there, and nothing in Steward changes.`,
    calls: eps.map(e => post("DELETE", `/webhooks/${encodeURIComponent(e.id)}`)),
    now: { path: "/webhooks", what: ["address", "addresses"], of: r => hooksShape(zap ? r.endpoints.filter(isZap) : r.endpoints, { zap }).shape.disconnect } });
}

// HONEST-3 item 1: the daily check's last three runs, with what each one read.
export function LastChecks({ card: c }) {
  if (!(c.connected && c.badge && c.badge.state !== "file")) return null;
  return (
    <div data-testid="connection-checks" style={{ marginTop: 10, borderTop: "1px solid " + T.hair, paddingTop: 8 }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>Last three checks</div>
      {(c.checks || []).length ? c.checks.slice(0, 3).map(k => (
        <div key={k.at} data-testid="connection-check-row" data-ok={k.ok ? "1" : "0"}
          style={{ fontSize: 12.5, color: k.ok ? T.ink : T.brassText, lineHeight: 1.6 }}>{k.sentence}</div>))
        : <div data-testid="connection-check-none" style={{ fontSize: 12.5, color: T.ink3 }}>Steward's daily check hasn't run on this one yet.</div>}
    </div>);
}

const link = { background: "none", border: "none", padding: 0, font: "inherit", fontSize: 12.5, color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" };

export function CardFacts({ shape, canPress, onAnswer, onChanged }) {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  if (!shape || shape.state === "not_set_up") return said ? <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{said}</div> : null;
  const d = shape.disconnect;
  const off = async () => {
    setBusy(true); setSaid("");
    try {
      const words = await disconnect(d, { call: apiFetch, ask: askConfirm });
      if (words) { setSaid(words); onChanged && onChanged(); }
    } catch (e) { setSaid(errorMessage(e, "That did not disconnect. Try again in a minute.")); onChanged && onChanged(); }
    setBusy(false);
  };
  return (
    <div data-testid="conn-facts" style={{ marginTop: 6, fontSize: 12.5, color: T.ink, lineHeight: 1.55 }}>
      {shape.state === "set_up" && shape.step && !(shape.questions > 0 && /same gift/i.test(shape.step.label)) && <div data-testid="conn-step">{`Next: ${shape.step.label}.`}</div>}
      {shape.questions > 0 && <div><button type="button" data-testid="conn-questions" data-count={shape.questions} onClick={onAnswer} style={link}>Same gift? {count(shape.questions, "payment waits", "payments wait")} for your answer</button></div>}
      {d && canPress && <div style={{ marginTop: 4 }}><button type="button" data-testid="conn-disconnect" disabled={busy} title="Says what is kept first." onClick={off} style={{ ...link, color: T.ink3, fontWeight: 600 }}>{busy ? "Disconnecting…" : "Disconnect"}</button></div>}
      {said && <div role="status" data-testid="conn-said">{said}</div>}
    </div>);
}
