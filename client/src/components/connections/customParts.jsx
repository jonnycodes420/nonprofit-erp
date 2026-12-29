// connections/customParts.jsx · FIX-111. WHAT THE SETUP PAGE AND THE CARD OF A COMPANY PEOPLE CONNECTED SHARE.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal, fmtFull } from "../shared";
import { useLiveRead } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate";
import { solid, quiet, field, words } from "./GivingNameBox";

export const SERIF = { fontFamily: "var(--font-serif)", fontWeight: 400, letterSpacing: "-0.01em", lineHeight: 1.25, color: T.ink, margin: 0 };
export const usd = cents => fmtFull(cents / 100);
export const many = (n, one, more = one + "s") => `${Number(n).toLocaleString("en-US")} ${Number(n) === 1 ? one : more}`;
export const customPath = (id, rest = "") => `/giving-sources/custom/${encodeURIComponent(id)}${rest}`;
export const post = (id, rest, body = {}, method = "POST") => apiFetch(customPath(id, rest), { method, body: JSON.stringify(body) });

// A whole address is shown once, when it is made. It is kept on this page until the page is left, and nowhere else.
const MADE = new Map();
export const rememberAddress = (id, address) => { if (id && address) MADE.set(id, address); };
export const madeAddress = id => MADE.get(id) || null;
const short = a => a.replace(/(\/in\/.{4}).+(.{4})$/, "$1…$2");

// What bringing messages in came to, in one sentence.
export function cameWords(came) {
  if (!came) return "";
  if (came.running) return `Bringing in ${many(came.count, "message")} now. The numbers here change as they arrive.`;
  const bits = [came.gifts && `${many(came.gifts, "gift")} came in`, came.asked && `${many(came.asked, "gift")} ${came.asked === 1 ? "needs" : "need"} your answer`, came.waiting && `${many(came.waiting, "message")} ${came.waiting === 1 ? "waits" : "wait"}`].filter(Boolean);
  return bits.length ? bits.join(", ") + "." : "";
}

export function CopyAddress({ id, name, hint, onMade, bare = false }) {
  const [address, setAddress] = useState(() => madeAddress(id));
  const [said, setSaid] = useState("");
  const copy = async () => { try { await navigator.clipboard.writeText(address); setSaid("Copied."); } catch { setSaid("Steward couldn't copy it. Select the address and copy it yourself."); } };
  useEffect(() => { setAddress(madeAddress(id)); setSaid(""); }, [id, hint]);
  const shown = address || hint || "";
  return (
    <div>
      {!bare && <label htmlFor={"address-" + id} style={{ display: "block", fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 6 }}>Your private address for {name}</label>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input id={"address-" + id} data-testid="custom-address" aria-label={bare ? `Your private address for ${name}` : undefined} readOnly value={said.startsWith("Steward") ? shown : short(shown)} onFocus={e => e.target.select()} style={{ ...field, flex: "1 1 240px", width: "auto", minWidth: 0, background: T.ground }} />
        {address ? <button type="button" data-testid="custom-copy" onClick={copy} style={solid}>Copy</button>
          : <button type="button" data-testid="custom-new-address-here" onClick={onMade} style={solid}>Make a new address</button>}
      </div>
      <div role="status" style={{ fontSize: 13.5, color: T.ink3, minHeight: 20, marginTop: 4, lineHeight: 1.5 }}>{said || (address ? "The whole address is only shown now. Copy it before you leave this page." : "The whole address is shown once, when it is made. If it isn't pasted yet, make a new one.")}</div>
    </div>);
}

export function PasteSample({ id, name, onClose, onDone }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const send = async () => {
    setBusy(true); setError("");
    try { const r = await post(id, "/sample", { text }); onDone(r, r.isNew ? "" : "Steward already has that message, so nothing was added."); }
    catch (e) { setError(errorMessage(e, "Steward couldn't read that.")); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} width={560} title="Paste a sample" ariaLabel="Paste a sample" dirty={!!text.trim()}
      footer={<div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button type="button" data-testid="custom-sample-send" disabled={busy || !text.trim()} title={text.trim() ? undefined : "Paste a message first."} onClick={send} style={{ ...solid, opacity: busy || !text.trim() ? 0.5 : 1 }}>{busy ? "Reading it…" : "Use this message"}</button>
        <button type="button" onClick={onClose} style={quiet}>Cancel</button></div>}>
      <label htmlFor="custom-sample" style={{ display: "block", fontSize: 14, color: T.ink, lineHeight: 1.55, marginBottom: 8 }}>Copy one gift's whole message from {name} and paste it here. Steward treats it like a message that was sent, so if it is a real gift it comes in as one.</label>
      <textarea id="custom-sample" data-testid="custom-sample" value={text} onChange={e => setText(e.target.value)} rows={10} spellCheck={false} style={{ ...field, fontFamily: "ui-monospace, monospace", fontSize: 13, lineHeight: 1.5, resize: "vertical" }} />
      {error && <div role="alert" data-testid="custom-sample-error" style={{ fontSize: 14, color: T.terraText, marginTop: 8 }}>{error}</div>}
    </Modal>);
}

export function SeeMessage({ id, messageId, name, onClose }) {
  // Somebody erased is erased from the message too, so it is read again when people or gifts change.
  const { data: m, error: failed } = useLiveRead("connections.custom-message", ["person", "gift"], () => apiFetch(customPath(id, "/messages/" + encodeURIComponent(messageId))), [id, messageId]);
  const error = failed && !m ? errorMessage(failed, "The message did not load.") : "";
  return (
    <Modal onClose={onClose} width={620} title={`A message from ${name}`} ariaLabel={`A message from ${name}`}>
      {error && <div role="alert" style={{ fontSize: 14, color: T.terraText }}>{error}</div>}
      {!m && !error && <div style={{ fontSize: 14, color: T.ink3 }}>Loading…</div>}
      {m && <div data-testid="custom-message">
        <div style={{ fontSize: 14, color: T.ink3, marginBottom: 8 }}>{m.pasted ? "Pasted" : "Arrived"} {displayDate(m.on)}.{m.blanked ? " Steward keeps a message for 90 days after it becomes a gift. This one's words are gone, and the gift stays." : ""}</div>
        <dl style={{ margin: 0 }}>{m.lines.map((l, i) => <div key={i} style={{ display: "flex", gap: "2px 14px", flexWrap: "wrap", borderTop: "1px solid " + T.hair, padding: "7px 0", fontSize: 14 }}>
          <dt style={{ flex: "0 1 200px", fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{l.label}</dt><dd style={{ flex: "1 1 200px", margin: 0, color: T.ink, overflowWrap: "anywhere" }}>{l.value || "Empty"}</dd></div>)}</dl>
      </div>}
    </Modal>);
}

export function SigningSecret({ id, name, signed, onClose, onDone }) {
  const [secret, setSecret] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async value => { setBusy(true); setError(""); try { const r = await post(id, "/secret", { secret: value }); onDone(r.signed); } catch (e) { setError(errorMessage(e, "That was not saved.")); setBusy(false); } };
  return (
    <Modal onClose={onClose} width={500} title="Signing secret" ariaLabel="Signing secret" dirty={!!secret}
      footer={<div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button type="button" data-testid="custom-secret-save" disabled={busy || !secret.trim()} title={secret.trim() ? undefined : "Paste the secret first."} onClick={() => save(secret)} style={{ ...solid, opacity: busy || !secret.trim() ? 0.5 : 1 }}>Save the secret</button>
        {signed && <button type="button" disabled={busy} onClick={() => save("")} style={quiet}>Take it off</button>}
        <button type="button" onClick={onClose} style={quiet}>Cancel</button></div>}>
      <label htmlFor="custom-secret" style={{ display: "block", fontSize: 14, color: T.ink, lineHeight: 1.55, marginBottom: 8 }}>If {name} gives you a signing secret for its webhooks, paste it here. From then on Steward turns away any message that isn't signed with it. {signed ? "One is saved now. It is never shown again." : "You can leave this empty."}</label>
      <input id="custom-secret" data-testid="custom-secret" type="password" autoComplete="off" value={secret} onChange={e => setSecret(e.target.value)} style={field} />
      {error && <div role="alert" style={{ fontSize: 14, color: T.terraText, marginTop: 8 }}>{error}</div>}
    </Modal>);
}

export { solid, quiet, field, words };
