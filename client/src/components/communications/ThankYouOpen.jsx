// client/src/components/communications/ThankYouOpen.jsx · FIX-103. ONE OPEN THANK-YOU, WHEREVER IT IS READ.
//
// Lifted out of ThankYouDrafts.jsx's open row, unchanged: the letter, what stands in its way (no email address, no signer,
// the same person on file twice), its buttons, and the line that says Steward does not send it. The thank-you list and the
// window a saved gift opens (ThankYouWindow.jsx) both draw it, so there is one letter view and one set of routes.
//
// `fit` draws the whole letter with no box of its own to scroll (the window). `onSent` and `onNotSending` say what the
// screen does; markSent and setAside below are the writes, each with the shared Undo message.
import { useLayoutEffect, useRef, useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { track } from "../../lib/analyticsDoor";   // ANALYTICS-1
import { displayName } from "../../../../shared/displayName.js";
import { dismissDrafts } from "../DraftDismiss";   // COMMS-1 item 4
import { offerUndo } from "../EditHistory";
import { SamePerson } from "../merge/SamePerson";   // FIX-73: the person is on file twice, with the way to merge

export const THANK_YOUS_CHANGED = "steward:thank-yous-changed";
export const announce = () => { try { window.dispatchEvent(new Event(THANK_YOUS_CHANGED)); } catch { /* no window */ } };

const btn = { borderRadius: 8, padding: "7px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const primary = { ...btn, background: T.green, border: "1px solid " + T.green, color: T.onFill, textDecoration: "none", display: "inline-flex", alignItems: "center" };
export const plain = { ...btn, background: T.white, border: "1px solid " + T.ink, color: T.ink };
const quiet = { ...btn, background: "none", border: "none", color: T.ink3, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 2, padding: "7px 4px" };
const warn = { fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8, marginTop: 6 };

export function mailtoFor(d) {
  if (!d.donorEmail) return null;
  // The address keeps its @ (some mail apps do not decode %40); the rest is encoded.
  return `mailto:${encodeURIComponent(d.donorEmail).replace(/%40/g, "@")}?subject=${encodeURIComponent(d.subject || "Thank you for your gift")}&body=${encodeURIComponent(d.body || "")}`;
}
// A note that she looked, never a change any screen re-reads for (COMMS-3).
export const markOpened = d => { if (!d.opened) apiFetch(`/thank-yous/${encodeURIComponent(d.id)}/opened`, { method: "POST" }).catch(() => {}); };

// I sent it, with Undo. `onUndone` runs once Undo has put it back. Throws when it was not saved.
export async function markSent(d, { onProfile = false, onUndone } = {}) {
  await apiFetch(`/thank-yous/${encodeURIComponent(d.id)}/sent`, { method: "POST" });
  track("thank_you_marked_sent", { on_profile: onProfile });
  announce();
  offerUndo({ listed: true, message: `Marked sent: the thank-you to ${displayName(d.donorName)}. Steward sent nothing.`, undoAction: async () => {
    const y = await apiFetch(`/thank-yous/${encodeURIComponent(d.id)}/unsent`, { method: "POST" });
    // TRUST-3 item 4 (fleet: "Mark sent Undo: count stayed 163 and the row stayed missing until reload"): the list
    // had re-read without the row after Mark sent, so unhiding found nothing. Undo re-reads, as Skip's Undo does.
    if (onUndone) onUndone();
    announce();
    return y;
  } }, "thank-you");
}
// Not sending this, with Undo. Throws when it was not saved.
export const setAside = (d, { onGone, onRestored } = {}) => dismissDrafts([{ kind: "thank_you", id: d.id }], { confirm: false, onGone, onRestored });

// What she sees before the letter: what a refund changed (MONEY-2 item 3), and the same person on file twice.
export function ThankYouNotes({ d, onChanged }) {
  return <>
    {d.amountNote && <div data-testid="ty-draft-amount-note" role="note" style={{ fontSize: 12.5, color: d.amountNoteKind === "changed" ? T.brassText : T.ink3, fontWeight: d.amountNoteKind === "changed" ? 700 : 400, marginTop: 2 }}>{d.amountNote}</div>}{/* MONEY-2 item 3: seen without opening the draft */}
    {d.sameAs && <SamePerson donorId={d.donorId} sameAs={d.sameAs} onChanged={onChanged} />}
  </>;
}

export function ThankYouOpen({ d, onProfile = false, fit = false, busy = false, onSent, onNotSending, setErr }) {
  const [copied, setCopied] = useState(false);
  const [sendAnyway, setSendAnyway] = useState(false);   // FIX-75 item 1: the one extra click past "Merge first?"
  const box = useRef(null);
  useLayoutEffect(() => {
    if (!fit || !box.current) return undefined;
    const el = box.current, size = () => { el.style.height = "auto"; el.style.height = el.scrollHeight + 2 + "px"; };
    size();
    window.addEventListener("resize", size);
    return () => window.removeEventListener("resize", size);
  }, [fit, d.body]);
  const mail = mailtoFor(d), who = displayName(d.donorName), noSigner = d.signer && d.signer.missing;
  const copy = async () => {
    try { await navigator.clipboard.writeText(d.body || ""); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { setErr("Your browser would not let Steward reach the clipboard. Select the draft and copy it."); }
  };
  // the window's buttons are the approved picture's: roomier, with a soft edge
  const big = st => (fit ? { ...st, padding: "10px 16px", fontSize: 13.5, ...(st === plain ? { border: "1px solid " + T.bg3 } : {}) } : st);
  const bar = { display: "flex", gap: 8, marginTop: fit ? 14 : 8, flexWrap: "wrap", alignItems: "center" };
  const notSending = <button type="button" data-testid="ty-draft-not-sending" disabled={busy} onClick={onNotSending} style={{ ...big(quiet), marginLeft: "auto" }}>Not sending this</button>;
  return (
    <div style={{ marginTop: fit && !d.amountNote && !d.sameAs ? 0 : 10 }}>
      <textarea ref={box} readOnly value={d.body || ""} aria-label={`Thank-you for ${who}`} data-testid="ty-draft-body"
        style={{ width: "100%", minHeight: 150, background: T.bg, border: "1px solid " + T.bg3, borderRadius: fit ? 12 : 8, padding: fit ? "16px 18px" : "10px 12px", color: T.ink, fontSize: fit ? 14 : 13, lineHeight: fit ? 1.7 : 1.55, fontFamily: "inherit", resize: fit ? "none" : "vertical", overflow: fit ? "hidden" : undefined, boxSizing: "border-box", display: "block" }} />
      {!mail && <div data-testid="ty-draft-no-email" style={warn}>
        There is no email address on file for {who}. Copy the words and send them however you reach {who}.</div>}
      {/* FIX-75 item 3: no Brand kit signer, so it is signed with the org's name only, and Send waits. */}
      {noSigner && <div data-testid="ty-draft-no-signer" role="note" style={warn}>
        No signer set. <a href="/app/settings?section=brandkit" style={{ color: T.greenText, fontWeight: 700 }}>Add one in Brand kit</a>.</div>}
      {/* FIX-75 item 1: while the person may be on file twice, Send waits behind one more click (Merge is first, above). */}
      {d.sameAs && !sendAnyway && !noSigner ? <div style={bar}>
        <button type="button" data-testid="ty-draft-send-anyway" onClick={() => setSendAnyway(true)} style={big(plain)}>Send anyway</button>
        {notSending}
      </div> : noSigner ? <div style={bar}>
        <button type="button" data-testid="ty-draft-copy" onClick={copy} style={big(plain)}>{copied ? "Copied" : "Copy"}</button>
        {notSending}
      </div> : <div style={bar}>
        {mail && <a href={mail} data-testid="ty-draft-mailto" onClick={() => track("draft_opened_in_email", { draft: "thank_you", on_profile: onProfile })} style={big(primary)}>Open in my email</a>}
        <button type="button" data-testid="ty-draft-copy" onClick={copy} style={mail ? big(plain) : { ...big(primary), border: "none" }}>{copied ? "Copied" : "Copy"}</button>
        <button type="button" data-testid="ty-draft-sent" disabled={busy} onClick={onSent} style={big(plain)}>I sent it</button>
        {notSending}
      </div>}
      <div style={{ fontSize: fit ? 12.5 : 11.5, color: T.ink3, marginTop: fit ? 12 : 6 }}>Steward does not send it. It goes from your own email, then you mark it sent.</div>
    </div>
  );
}
