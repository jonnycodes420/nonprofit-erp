// client/src/components/gifts/SavedGift.jsx · FIX-103. SAVING A GIFT SAYS SO, AND OFFERS THE THANK-YOU.
//
// The fault: a gift saved from Donors closed its window and the page said nothing, while the thank-you was already written.
// saySaved() is called by the two saves every place shares: the Record a gift window (Donors, an event's page, a grant
// payment) once it closes, and the profile's Giving tab. The words are shared/savedGiftWords.js; what they say about the
// thank-you is only ever what the server answered (GET /thank-yous/for-gifts), asked at once and then after 1, 2, 4 and 8
// seconds, because a queued job writes the letter.
//
// It is the Undo message's twin (EditHistory.jsx): the same ground and place, one host on document.body so it survives a
// page change, and only one of the two on screen, the newer. It stays 15 seconds after the last thing it has to say; the
// clock stops while the pointer or the keyboard is on it, the tab is in the background, or a window is open over it. It sits
// under open windows (zIndex 390 under Modal's 400), so it never covers a Save button, and it never takes the focus.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { fmtFull } from "../../lib/money";
import { announce } from "../../lib/announce";   // FIX-298
import { daysAgo } from "../../lib/orgToday";
import { useLiveRead } from "../../lib/liveRead";
import { displayName } from "../../../../shared/displayName.js";
import { savedGiftWords } from "../../../../shared/savedGiftWords.js";
import SUMS from "../../../../shared/numbers/chosenSums.js";
import { dismissUndo, UNDO_SHOWN } from "../EditHistory";

const STAYS_SECONDS = 15, ASK_AFTER_MS = [1000, 2000, 4000, 8000];
export const READ_THANK_YOU = "steward:read-thank-you";   // App.jsx opens the letter over the page
const tell = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

// One save, from the server's own answer to it: what was recorded, a pledge payment and its extra gift together.
export function savedFrom(r, person) {
  const gifts = [r && r.gift, r && r.extraGift].filter(g => g && g.id);
  const on = r && r.savedOn;   // FIX-251: merged away while the form was open, so it went on the record that was kept
  return gifts.length ? { giftIds: gifts.map(g => g.id), donorId: on ? on.id : person.id, name: displayName(on ? on.name : person.name), cents: SUMS.savedCents(gifts), ...(on ? { was: displayName(on.was || person.name) } : {}) } : null;
}

// The message itself: its words, one button when there is something to open, and Dismiss.
function Bar({ left, setHeld, text, label, press, onClose }) {
  useEffect(() => { announce(text); }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- a change to it is read by the role below
  return (
    <div role="status" data-testid="gift-saved" data-left={left}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      style={{ position: "fixed", left: "50%", bottom: 24, transform: "translateX(-50%)", zIndex: 390, background: T.inkFill, color: T.onFill, borderRadius: 12, padding: "10px 18px", display: "flex", gap: 16, alignItems: "center", fontSize: 14, lineHeight: 1.45, boxShadow: "0 8px 24px rgba(var(--t-shade,15,26,18),0.25)", width: "max-content", maxWidth: "calc(100vw - 32px)", boxSizing: "border-box" }}>
      <style>{`@media (max-width: 768px) { [data-testid="gift-saved"] { width: calc(100vw - 32px) !important; bottom: calc(84px + env(safe-area-inset-bottom, 0px)) !important; flex-wrap: wrap; row-gap: 12px !important; padding: 14px 18px !important; }
        [data-testid="gift-saved-words"] { flex: 1 1 0 !important; }
        [data-testid="gift-saved-go"] { order: 3; width: 100%; min-height: 44px; } }`}</style>
      <span data-testid="gift-saved-words" style={{ flex: "0 1 auto", minWidth: 0 }}>{text}</span>
      {label && <button type="button" data-testid="gift-saved-go" onClick={press} style={{ background: T.gold, color: T.onBrass, border: "none", borderRadius: 8, padding: "9px 16px", font: "inherit", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>
        {label}</button>}
      <button type="button" data-testid="gift-saved-dismiss" aria-label="Dismiss" onClick={onClose} style={{ background: "none", border: "none", color: T.onFill, font: "inherit", fontSize: 18, lineHeight: 1, padding: "6px 4px", cursor: "pointer" }}>×</button>
    </div>
  );
}

function Message({ saved, onClose }) {
  const [asked, setAsked] = useState(0);
  const [held, setHeld] = useState(false);
  const [left, setLeft] = useState(STAYS_SECONDS);
  const ids = saved.flatMap(s => s.giftIds), first = ids[0];
  const read = useLiveRead("gifts.saved", ["draft"], () => apiFetch(`/thank-yous/for-gifts?ids=${ids.map(encodeURIComponent).join(",")}`), [ids.join(",")]);
  const letters = read.data ? new Map(read.data.gifts.map(g => [g.giftId, g])) : read.error ? new Map() : null;
  const { text, button, draftId, writing } = savedGiftWords(saved, letters, { daysAgo, usd: fmtFull });
  const gone = !!read.data && !letters.size;   // every gift it speaks of has been removed since: nothing left to say
  useEffect(() => { if (gone) onClose(); }, [gone]);   // eslint-disable-line react-hooks/exhaustive-deps
  const asking = writing && asked < ASK_AFTER_MS.length;
  const { reload } = read;
  useEffect(() => {
    if (!asking) return undefined;
    const t = setTimeout(() => { reload().then(() => setAsked(n => n + 1)); }, ASK_AFTER_MS[asked]);
    return () => clearTimeout(t);
  }, [asking, asked, reload]);
  const waiting = asking || (!letters && read.loading);
  useEffect(() => { if (button) setLeft(STAYS_SECONDS); }, [button]);
  useEffect(() => {
    if (waiting) return undefined;
    if (left <= 0) { onClose(); return undefined; }
    const t = setInterval(() => { if (!held && !document.hidden && !document.querySelector('[aria-modal="true"]')) setLeft(n => n - 1); }, 1000);
    return () => clearInterval(t);
  }, [waiting, held, left <= 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const press = () => {
    onClose();
    if (button === "letter") tell(READ_THANK_YOU, { draftId });
    else if (button === "letters") tell("steward:go", { tab: "fundraising", opts: { frSection: "acknowledgments" } });
    else tell("steward:go", { tab: "donors", opts: { selectDonorId: saved[0].donorId, anchor: "gift-" + first } });
  };
  if (gone) return null;
  return <Bar left={left} setHeld={setHeld} text={text} press={press} onClose={onClose}
    label={{ letter: "Read the thank-you", letters: "Read the thank-yous", gift: "Open the gift" }[button]} />;
}

// FIX-108: a receipt made from Home. The same message in the same place: it was made, it was not sent, and where it is.
function ReceiptMade({ of, onClose }) {
  const [held, setHeld] = useState(false);
  const [left, setLeft] = useState(STAYS_SECONDS);
  useEffect(() => {
    if (left <= 0) { onClose(); return undefined; }
    const t = setInterval(() => { if (!held && !document.hidden && !document.querySelector('[aria-modal="true"]')) setLeft(n => n - 1); }, 1000);
    return () => clearInterval(t);
  }, [held, left <= 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const press = () => { onClose(); tell("steward:go", { tab: "donors", opts: { selectDonorId: of.donorId, anchor: "gift-" + of.giftId } }); };
  return <Bar left={left} setHeld={setHeld} text={`Made ${displayName(of.name)}'s receipt. It has not been sent.`} label="Open the receipt" press={press} onClose={onClose} />;
}

let host = null, showing = 0;
const draw = el => { if (host) host.render(el); };
const clear = () => draw(null);
function say(message) {
  if (typeof document === "undefined") return;
  if (!host) {
    const el = document.createElement("div");
    el.setAttribute("data-saved-gift-host", "");
    document.body.appendChild(el);
    host = createRoot(el);
    window.addEventListener(UNDO_SHOWN, clear);   // only one of the two at a time: the newer
  }
  dismissUndo();
  draw(message(++showing));
}
// saved: one entry a save, from savedFrom(). Nothing saved, nothing said.
export function saySaved(saved) {
  const list = (saved || []).filter(Boolean);
  if (list.length) say(key => <Message key={key} saved={list} onClose={clear} />);
}
// of: { name, donorId, giftId }
export const sayReceiptMade = of => say(key => <ReceiptMade key={key} of={of} onClose={clear} />);
