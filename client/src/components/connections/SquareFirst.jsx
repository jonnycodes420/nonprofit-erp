// connections/SquareFirst.jsx · FIX-64 item 3. SQUARE'S FIRST SCREEN, BEFORE SQUARE'S OWN.
//
// The fleet (17 Dec): Connect on Square went straight to squareup.com with no word from Steward, where PayPal, Zeffy and
// Givebutter open a first screen that says what is about to happen. This is Square's: what Steward reads and from when,
// the one choice it needs afterwards, that it never moves money, and where Continue goes. Nothing is asked of Square
// until Continue. The facts are sources/square.js's (every payment, from the first), shared/oauth.js's (five read-only
// scopes) and firstRead.js's (nothing is written until Import).
import { useState } from "react";
import { T, Modal } from "../shared";

const btn = primary => ({ font: "inherit", fontSize: 13, fontWeight: primary ? 700 : 600, padding: "8px 16px", borderRadius: 8, cursor: "pointer",
  border: primary ? "none" : "1px solid " + T.bg3, background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink });

const STEPS = [
  "Continue opens Square's own sign-in page. Sign in there, not here: Steward never sees your Square password. You can stop on that page and nothing is connected.",
  "Square asks you to let Steward read payments, orders, items, customers and your business name. Every one of them is read only.",
  "Back in Steward, choose which Square locations take donations. Square records a donation and a lesson fee the same way, so Steward reads nothing until you say which locations are giving.",
  "Steward shows you what it found before anything is added: every payment at those locations, from the first one Square has. You press Import, or you don't. After that it looks once a day for new ones.",
];

function SquareFirst({ busy, onContinue, onClose }) {
  return (
    <Modal onClose={onClose} width={520} title="Connect Square" ariaLabel="Connect Square"
      footer={<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button type="button" data-testid="square-first-cancel" onClick={onClose} style={btn(false)}>Not now</button>
        <button type="button" data-testid="square-first-continue" disabled={busy} onClick={onContinue} style={btn(true)}>{busy ? "Opening…" : "Continue to Square"}</button>
      </div>}>
      <div data-testid="square-first">
        <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.6, marginBottom: 12 }}>
          Steward reads the gifts people pay through Square and puts each one on the right person. It only reads: it never takes a payment, refunds one or moves money.</div>
        <ol style={{ margin: "0 0 12px", paddingLeft: 20, fontSize: 13, color: T.ink, lineHeight: 1.65 }}>
          {STEPS.map(s => <li key={s} style={{ marginBottom: 6 }}>{s}</li>)}
        </ol>
        <div data-testid="square-first-worked" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.6 }}>
          You'll know it worked when you land back on this page and the Square card asks which locations take donations.</div>
      </div>
    </Modal>);
}

// `start(card)` is the caller's own way to open a provider's sign-in. `ask(card)` opens the first screen for Square and
// goes straight on for the rest; `screen` is the dialog to draw.
export function useSquareFirst(start, busyId) {
  const [card, setCard] = useState(null);
  const ask = c => (c.provider === "square" ? setCard(c) : start(c));
  const screen = card ? <SquareFirst busy={busyId === "connect:" + card.id} onClose={() => setCard(null)}
    onContinue={async () => { await start(card); setCard(null); }} /> : null;
  return [ask, screen];
}
