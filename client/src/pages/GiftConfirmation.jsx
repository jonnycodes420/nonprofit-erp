// HONEST-9 item 1 (fleet: "The confirmation page shows no amount and no reference number"). The thank-you after Stripe
// Checkout reads its gift (server/give/confirmation.js): the amount, the org's name and a reference the donor can quote.
// Before the webhook lands it says the gift is going through, and asks again every two seconds for half a minute.
//
// FIX-74 item 6: THE ONE PART EVERY THANK-YOU DRAWS. Every look's thank-you, and a monthly gift's, shows the same facts
// from here, in the order shared/giftStartWords.js giftFactRows says: the amount, the fund, the receipt number, and for
// a monthly gift the next charge. A gift the page cannot find says so in the server's own sentence instead of nothing.
//
// FIX-86 item 2: it always draws. Before Stripe confirms, the amount, how often and the org's name, which the page already
// has (`first`), with a line that says what is still coming; after half a minute, that the gift went through and who can
// confirm the rest. It goes on asking, more slowly, so the reference still fills in when it lands.
import { useEffect, useState } from "react";
import FactList from "../components/FactList";
import { STRIPE_RECEIPT_SENTENCE, comingFacts, giftFactRows, referenceReady } from "../../../shared/giftStartWords.js";

const LATE_MS = 30000, TRIES = 27;   // every two seconds for half a minute, then every ten for two more

export function GiftConfirmation({ api, orgSlug, sessionId, color, receiptComing = false, orgName = "", first = null }) {
  const [c, setC] = useState(null);
  const [late, setLate] = useState(!sessionId);
  useEffect(() => { if (!sessionId) return undefined; const t = setTimeout(() => setLate(true), LATE_MS); return () => clearTimeout(t); }, [sessionId]);
  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true, tries = 0, timer = null;
    const wait = () => (tries < 15 ? 2000 : 10000);
    const read = () => fetch(`${api}/give/${encodeURIComponent(orgSlug)}/confirmation?s=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : r.status === 404 ? r.json().then(b => ({ missing: true, sentence: b && b.sentence }), () => null) : null)).then(x => {
        if (!live) return;
        // FIX-90 item 3: landed without its reference, or before its receipt is numbered, it asks again; and "could not
        // find that gift" is believed only the third time, since the donor can be back before the start is written.
        tries++;
        if (x && !(x.missing && tries < 3)) setC(x);
        if (!(x && x.missing && tries >= 3) && !referenceReady(x, receiptComing) && tries < TRIES) timer = setTimeout(read, wait());
      }).catch(() => { if (live && ++tries < TRIES) timer = setTimeout(read, wait()); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [api, orgSlug, sessionId, receiptComing]);
  if (c && c.missing) return c.sentence ? <div data-testid="gift-confirmation-missing" style={{ fontSize: 15, color, maxWidth: 440, lineHeight: 1.6, marginBottom: 10 }}>{c.sentence}</div> : null;
  const f = c && c.landed ? c : { ...comingFacts({ first: first || (c ? { cents: Math.round(c.amount * 100), per: c.per } : null), orgName: orgName || (c && c.orgName) || "", late, receipts: receiptComing }), fund: c && c.fund };
  const rows = giftFactRows(f);
  return (
    <div data-testid="gift-confirmation" style={{ fontSize: 15, color, maxWidth: 440, lineHeight: 1.6, marginBottom: 10 }}>
      <div data-testid="gift-confirmation-amount">{f.sentence}</div>
      <FactList rows={rows} />
      {c && c.landed && !c.reference && <div data-testid="gift-confirmation-coming" aria-live="polite" style={{ fontSize: 13.5, marginTop: 4, opacity: 0.85 }}>{late ? `Your reference is taking longer than usual to arrive. ${f.orgName} can confirm it.` : "Your reference is on the way. This page fills it in by itself."}</div>}
      {f.note && <div data-testid="gift-confirmation-coming" aria-live="polite" style={{ fontSize: 13.5, marginTop: 4, opacity: 0.85 }}>{f.note}</div>}
      {f.reference && <div style={{ fontSize: 13, marginTop: 4, opacity: 0.8 }}>Quote it if you ever need to ask {f.orgName} about this gift.</div>}
      {/* HONEST-12 item 2: only when Stripe itself will send one (a live one-time payment with a receipt address, asked of Stripe) */}
      {c && c.stripeReceipt && !receiptComing && <div data-testid="gift-confirmation-stripe-receipt" style={{ fontSize: 13.5, marginTop: 4 }}>{STRIPE_RECEIPT_SENTENCE}</div>}
    </div>
  );
}
