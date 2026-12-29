// ORDER-1 · the order on the close link (/start/:token when the link carries an order). ORDER-5: a one-page
// order form (the organization, contacts, the plan table, three boxes, two signatures), the Agreement linked.
// Jonathan approved the mockup on 24 Nov 2026: steps across the top, who it's for, what
// you're getting, the short version of the terms, then Sign. After signing, the card
// (Stripe, nothing charged today), then the setup call.
//
// Every word and figure in the order cards is the server's snapshot, shown as it came;
// the page sends back the snapshot's hash with the signature, and the server refuses a
// mismatch (an order Jonathan edited, or a page left open past midnight, reloads).
import { useState } from "react";
import { StewardLogo } from "../../components/StewardLogo";   // LOGO-1
import { apiFetch, API } from "../../api";
import { SlotPicker } from "../../marketing/booking/slots";

const C = { ink: "#0F1A12", white: "#FFFFFF", cream: "#F0EDE6", em: "#0D5C3A", brass: "#C9A84C" };
const DIM = "rgba(15,26,18,.62)", LINE = "rgba(15,26,18,.12)";
const SERIF = "var(--font-serif)";
const SIG_FACE = "'Brush Script MT','Segoe Script','Snell Roundhand',cursive";

const S = {
  page: { minHeight: "100vh", background: C.cream, color: C.ink, fontFamily: "var(--font-sans)", fontSize: 15, lineHeight: 1.55 },
  bar: { background: C.ink, color: C.white, padding: "16px 24px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" },
  wrap: { maxWidth: 760, margin: "0 auto", padding: "28px 16px 60px", boxSizing: "border-box" },
  card: { background: C.white, border: `1px solid ${LINE}`, borderRadius: 14, padding: "22px 22px", marginBottom: 16, boxSizing: "border-box" },
  label: { fontSize: 11, letterSpacing: ".08em", textTransform: "uppercase", fontWeight: 700, color: DIM },
  h1: { fontFamily: SERIF, fontWeight: 400, fontSize: 30, margin: "0 0 4px", lineHeight: 1.15 },
  lead: { color: DIM, margin: "0 0 20px" },
  h2: { fontSize: 13, letterSpacing: ".08em", textTransform: "uppercase", color: DIM, margin: "0 0 16px", fontWeight: 700 },
  sub: { fontSize: 14, fontWeight: 700, margin: "20px 0 10px" },
  input: { width: "100%", boxSizing: "border-box", border: `1px solid ${LINE}`, borderRadius: 9, padding: "11px 12px", font: "inherit", color: C.ink, background: C.white },
  btn: off => ({ display: "block", width: "100%", background: C.em, color: C.white, border: 0, borderRadius: 11, padding: 15, font: "inherit",
    fontWeight: 700, fontSize: 16, marginTop: 18, cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.45 : 1 }),
  fine: { fontSize: 12.5, color: DIM, marginTop: 10, textAlign: "center" },
};

function Steps({ at, byCheck }) {
  const names = ["Your details", "Review and sign", byCheck ? "Pay by check" : "Card on file", "Book your setup"];
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }} data-order-steps={at}>
      {names.map((n, i) => {
        const done = i + 1 < at, on = i + 1 === at;
        return <div key={n} aria-current={on ? "step" : undefined} style={{ flex: 1, minWidth: 120, fontSize: 12.5, fontWeight: 600, paddingTop: 8,
          color: on ? C.em : done ? C.ink : DIM, borderTop: `3px solid ${on ? C.em : done ? C.ink : LINE}` }}>{i + 1} · {n}</div>;
      })}
    </div>
  );
}

// ORDER-5 item 2 · the one-page order form, in the mockup's order (_briefs/ORDER-5-mockups/steward-order-form.html):
// the organization, the main contact who signs, a billing contact; the plan table; what is charged today and on
// the first charge date; three boxes, all required; a typed signature beside Steward's. The Customer Agreement is
// linked (/agreement), never pasted (item 3).
function Field({ id, label, value, onChange, type = "text", placeholder, readOnly, full, auto, required, note }) {
  return (
    <div style={full ? { gridColumn: "1 / -1" } : undefined}>
      <label htmlFor={id} style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{label}</label>
      <input id={id} type={type} value={value} placeholder={placeholder} readOnly={readOnly} autoComplete={auto} aria-required={required ? "true" : undefined} aria-describedby={note ? `${id}-note` : undefined}
        onChange={onChange ? e => onChange(e.target.value) : undefined} data-order-input={id.replace(/^order-/, "")}
        style={{ ...S.input, ...(readOnly ? { background: C.cream } : {}) }} />
      {note ? <div id={`${id}-note`} style={{ fontSize: 13, color: DIM, marginTop: 4 }} data-order-note={id.replace(/^order-/, "")}>{note}</div> : null}
    </div>
  );
}

function PlanTable({ s }) {
  const p = s.plan;
  const td = { padding: "12px 0", borderBottom: `1px solid ${LINE}`, verticalAlign: "top" };
  const strike = t => t ? <span style={{ color: DIM, textDecoration: "line-through", fontWeight: 400, marginRight: 6 }}>{t}</span> : null;
  const row = (k, v, key) => <tr key={key} data-order-plan={key}><td style={td}>{k}</td><td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{v}</td></tr>;
  return (
    <div style={S.card}>
      <h2 style={S.h2}>Your plan</h2>
      <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>
        <tr data-order-plan="plan"><td style={td}><b>{p.name}</b><small style={{ display: "block", color: DIM, fontSize: 13 }}>{p.detail}</small></td>
          <td style={{ ...td, textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>{p.band}</td></tr>
        {row(p.priceLabel, <>{strike(p.list)}<span data-order-amount="plan">{p.price}</span></>, "price")}
        {p.reason ? row("Why it's lower", <span style={{ display: "inline-block", border: `1px solid ${C.brass}`, borderRadius: 999, padding: "1px 10px", fontSize: 13, fontWeight: 600 }}>{p.reason}</span>, "reason") : null}
        {row(p.setupLabel, <>{strike(p.setupList)}<span data-order-amount="setup">{p.setup}</span></>, "setup")}
        {row("Billed", p.billed, "billed")}
        {row("First charge", p.firstCharge, "first")}
        {row("Term", p.term, "term")}
      </tbody></table>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, background: C.cream, borderRadius: 8, padding: 16, marginTop: 12, flexWrap: "wrap" }} data-order-today="1">
        <span>Charged today</span><b style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 28 }}>{s.charges.today}</b></div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, padding: "12px 16px 0", flexWrap: "wrap" }} data-order-first="1">
        <span>On {s.charges.firstOn}</span><b style={{ fontSize: 20 }} data-order-amount="first">{s.charges.first}</b></div>
      <p style={{ fontSize: 14, color: DIM, margin: "12px 0 0" }}>{s.charges.reminder}</p>
      {s.note ? <div style={{ background: C.cream, borderRadius: 10, padding: "12px 14px", fontSize: 13.5, marginTop: 14 }} data-order-note="1">{s.note}</div> : null}
    </div>
  );
}

// PAYCHECK-1 · how she pays: card, bank account, or the check line. Three choices in one list, one type and one
// colour, the check worded exactly as every email and invoice words it (shared/billing/payByCheck.js, via the server).
function HowYouPay({ ways, payBy, setPayBy }) {
  return (
    <div style={S.card} data-order-ways="1">
      <h2 style={S.h2}>How you'll pay</h2>
      {ways.map((w, i) => (
        <div key={w.key} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderBottom: i < ways.length - 1 ? `1px solid ${LINE}` : 0, fontSize: 15 }}>
          <input id={`order-pay-${w.key}`} type="radio" name="order-pay" checked={payBy === w.key} onChange={() => setPayBy(w.key)}
            style={{ width: 18, height: 18, marginTop: 3, accentColor: C.em, flex: "none" }} data-order-pay={w.key} />
          <label htmlFor={`order-pay-${w.key}`}>{w.label}</label>
        </div>
      ))}
    </div>
  );
}

export default function OrderView({ token, data, setData, done }) {
  const order = data.order;
  const s = order.snapshot;
  const [name, setName] = useState(s.signer.name || "");
  const [title, setTitle] = useState(s.signer.title || "");
  const [boxes, setBoxes] = useState({ agreement: false, renewal: false, charge: false });
  const ways = order.ways || (s.payment && s.payment.ways) || [];
  const [payBy, choose] = useState(order.payBy || "card");
  const third = payBy === "check" && s.boxes.check ? "check" : "charge";   // the box that says how it's paid
  const setPayBy = k => { choose(k); setBoxes(b => ({ ...b, charge: false, check: false })); };
  const [f, setF] = useState({ orgName: s.orgName || "", address: "", phone: "", billingName: "", billingEmail: "" });
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const pdfUrl = `${API}/public/start/${encodeURIComponent(token)}/order.pdf`;
  const ready = boxes.agreement && boxes.renewal && boxes[third] && name.trim().length >= 2 && title.trim().length > 0;

  async function sign(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setErr(null);
    try {
      const r = await apiFetch(`/public/start/${encodeURIComponent(token)}/sign`, { method: "POST", body: JSON.stringify({ name, title, boxes, payBy, ...f, sha256: order.sha256 }) });
      if (r.checkoutUrl) window.location.assign(r.checkoutUrl);
      else { setData(d => ({ ...d, state: r.completed ? "completed" : "signed", confirmation: r.confirmation, order: { ...d.order, signed: r.signed, payBy: r.payBy || d.order.payBy } })); setBusy(false); window.scrollTo(0, 0); }
    } catch (e2) {
      if (e2 && e2.error === "order_changed" && e2.order) { setData(d => ({ ...d, order: e2.order })); setBoxes({ agreement: false, renewal: false, charge: false }); window.scrollTo(0, 0); }
      // ORDER-3 items 3 and 4: she signed and the card step failed (or the order hit its hourly limit after
      // signing). Her signature is saved: the page moves to the card step, says so, and offers Try again.
      if (e2 && (e2.error === "card_step_failed" || (e2.error === "rate_limited" && e2.signed)) && (e2.signed || e2.state === "signed")) {
        setData(d => ({ ...d, state: "signed", confirmation: e2.confirmation || d.confirmation, order: e2.signed && typeof e2.signed === "object" ? { ...d.order, signed: e2.signed } : d.order }));
        window.scrollTo(0, 0);
      }
      setErr((e2 && e2.message) || "That didn't go through. Try again.");
      setBusy(false);
    }
  }
  // After signing: the card step, or (PAYCHECK-1) a check instead. `way` changes how she pays; none tries the same again.
  async function card(way) {
    setBusy(true); setErr(null);
    try {
      const r = await apiFetch(`/public/start/${encodeURIComponent(token)}/sign`, { method: "POST", body: JSON.stringify(way ? { payBy: way } : {}) });
      if (r.checkoutUrl) window.location.assign(r.checkoutUrl);
      else if (r.completed) {
        setData(d => ({ ...d, state: "completed", confirmation: r.confirmation, order: { ...d.order, signed: r.signed || d.order.signed, payBy: r.payBy || d.order.payBy } }));
        setBusy(false); window.scrollTo(0, 0);
      }
    } catch (e2) {
      if (way) setData(d => ({ ...d, order: { ...d.order, payBy: way } }));
      setErr((e2 && e2.message) || "That didn't go through."); setBusy(false);
    }
  }
  const byCheck = order.payBy === "check";

  const step = data.state === "completed" || (data.state === "signed" && done) ? 4 : data.state === "signed" ? 3 : 2;
  const signed = order.signed;
  const stampCard = signed ? (
    <div style={S.card} data-order-signed="1">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div aria-hidden="true" style={{ width: 34, height: 34, borderRadius: "50%", background: C.em, color: C.white, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flex: "none" }}>✓</div>
        <div><b>{signed.stamp}.</b><br /><span style={{ color: DIM, fontSize: 14 }}>
          {signed.copySent ? `Your signed copy is on its way to ${signed.email}.` : byCheck && data.state === "completed" ? <>Your signed copy couldn't be emailed to {signed.email} just now.</> : <>Your signed copy is emailed once {byCheck ? "your invoice is set up" : "your card is added"}. <a href={pdfUrl} style={{ color: C.em }}>Download it now</a>.</>}</span></div>
      </div>
    </div>
  ) : null;

  return (
    <div style={S.page}>
      <style>{`.order-grid{grid-template-columns:1fr 1fr}.order-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
        @media (max-width:600px){.order-grid,.order-two{grid-template-columns:1fr}}`}</style>
      <div style={S.bar}>
        <StewardLogo on="dark" height={30} />
        <div style={{ marginLeft: "auto", fontSize: 13, opacity: 0.75 }}>Secure · Prepared for {s.orgName}</div>
      </div>
      <div style={S.wrap}>
        <Steps at={step} byCheck={byCheck || (step === 2 && payBy === "check")} />
        {step === 2 ? <form onSubmit={sign} data-order-form="1">
          <h1 style={S.h1}>Your Steward order</h1>
          <p style={S.lead}>Order {s.orderNumber}, prepared {s.preparedOn}. Between Steward Software LLC, Wilmore, Kentucky, and the organization below. Check the details, choose how you'll pay, and sign. Nothing is charged today.</p>
          {order.updatedOn ? <div role="status" style={{ ...S.card, borderColor: C.brass, borderWidth: 2 }} data-order-updated="1">
            <b>This order was updated on {order.updatedOn}.</b> Read it again and sign this version.</div> : null}
          {data.replaces ? <div role="status" style={{ ...S.card, borderColor: C.brass, borderWidth: 2 }} data-order-replaces={data.replaces}>
            <b>Order {data.replaces} was replaced by this one, {s.orderNumber}.</b> Read this order and sign it; the earlier one can't be signed.</div> : null}
          <div style={S.card}>
            <h2 style={S.h2}>Your organization</h2>
            <div className="order-grid" style={{ display: "grid", gap: 16 }}>
              <Field id="order-orgName" label="Organization name" value={f.orgName} onChange={v => set("orgName", v)} full auto="organization" />
              <Field id="order-address" label="Mailing address" value={f.address} onChange={v => set("address", v)} placeholder="Street, city, state, ZIP" full auto="street-address" />
            </div>
            <div style={S.sub}>Main contact (signs this order)</div>
            <div className="order-grid" style={{ display: "grid", gap: 16 }}>
              <Field id="order-name" label="Name" value={name} onChange={setName} auto="name" />
              <Field id="order-title" label="Role" value={title} onChange={setTitle} auto="organization-title" />
              <Field id="order-email" label="Email" value={s.signer.email} type="email" readOnly />
              <Field id="order-phone" label="Your mobile number" value={f.phone} onChange={v => set("phone", v)} type="tel" placeholder="(859) 555-0100" auto="tel" required
                note="We'll only use this to reach you about your account, like billing or anything urgent. Never for marketing." />
            </div>
            <div style={S.sub}>Billing contact (receipts and renewal notices)</div>
            <div className="order-grid" style={{ display: "grid", gap: 16 }}>
              <Field id="order-billingName" label="Name" value={f.billingName} onChange={v => set("billingName", v)} placeholder="Same as main contact" />
              <Field id="order-billingEmail" label="Email" value={f.billingEmail} onChange={v => set("billingEmail", v)} type="email" placeholder={s.signer.email} />
            </div>
          </div>
          <PlanTable s={s} />
          {ways.length ? <HowYouPay ways={ways} payBy={payBy} setPayBy={setPayBy} /> : null}
          <div style={S.card}>
            <h2 style={S.h2}>What you're agreeing to</h2>
            {[["agreement", <>I've read the <a href={s.agreement.url} target="_blank" rel="noreferrer" style={{ color: C.em }} data-order-agreement-link={s.agreement.version}>Steward Customer Agreement</a> (version {s.agreement.version}). {s.boxes.agreement}</>],
              ["renewal", s.boxes.renewal], [third, s.boxes[third]]].map(([k, words], i) => (
              <div key={k} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "14px 0", borderBottom: i < 2 ? `1px solid ${LINE}` : 0, fontSize: 15 }}>
                <input id={`order-box-${k}`} type="checkbox" checked={boxes[k]} onChange={e => setBoxes(b => ({ ...b, [k]: e.target.checked }))}
                  style={{ width: 20, height: 20, marginTop: 2, accentColor: C.em, flex: "none" }} data-order-box={k} />
                <label htmlFor={`order-box-${k}`}>{words}</label>
              </div>
            ))}
            <div style={{ fontSize: 13, color: DIM, marginTop: 8 }}>
              <a href={pdfUrl} style={{ color: C.em }} data-order-pdf="1">Download this order as a PDF</a>{" · "}
              <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: C.em }}>Privacy Policy</a>
            </div>
          </div>
          <div style={S.card}>
            <h2 style={S.h2}>Signatures</h2>
            <div className="order-grid" style={{ display: "grid", gap: 24 }}>
              <div>
                <label htmlFor="order-sign" style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Type your name to sign</label>
                <input id="order-sign" value={name} onChange={e => setName(e.target.value)} aria-label="Type your name to sign" data-order-signature="1"
                  style={{ fontFamily: SIG_FACE, fontSize: 28, width: "100%", border: 0, borderBottom: `1.5px solid ${C.ink}`, padding: "6px 0", background: "transparent", color: C.ink, boxSizing: "border-box" }} />
                <div style={{ fontSize: 13, color: DIM, marginTop: 8 }}><b style={{ display: "block", color: C.ink, fontSize: 15 }}>For {f.orgName || s.orgName}</b>{title ? `${title}. ` : ""}Date added when you sign</div>
              </div>
              <div>
                <div style={{ fontFamily: SERIF, fontSize: 24, borderBottom: `1.5px solid ${C.ink}`, padding: "8px 0", minHeight: 50, boxSizing: "border-box" }}>Steward Software LLC</div>
                <div style={{ fontSize: 13, color: DIM, marginTop: 8 }} data-order-steward-signs="1"><b style={{ display: "block", color: C.ink, fontSize: 15 }}>For Steward Software LLC</b>{s.stewardSigns.replace(/^Steward Software LLC, s/, "S")}</div>
              </div>
            </div>
            <button type="submit" disabled={!ready || busy} style={S.btn(!ready || busy)} data-order-submit="1">{busy ? "Signing…" : payBy === "check" ? "Sign and pay by check" : payBy === "bank" ? "Sign and add a bank account" : "Sign and add a card"}</button>
            <div style={S.fine}>{payBy === "check" ? `Nothing is charged today. Stripe emails your first invoice on ${s.figures.firstChargeOn}, and your signed copy comes by email now.`
              : "Nothing is charged today. You'll get a signed copy as a PDF by email once your card or bank account is added."}</div>
            {err ? <p role="alert" style={{ fontWeight: 600, marginTop: 10 }} data-order-error="1">{err}</p> : null}
          </div>
        </form> : null}

        {step === 3 && byCheck ? <div data-order-check-step="1">
          {stampCard}
          <h1 style={S.h1}>Pay by check</h1>
          <p style={S.lead}>Your signature is saved, even if you stop here. Nothing is charged; Stripe emails an invoice on {s.figures.firstChargeOn}.</p>
          <div style={S.card}>
            <p style={{ margin: 0 }} data-order-check-line="1">{(ways.find(w => w.key === "check") || {}).label}</p>
            {err ? <p role="alert" style={{ fontWeight: 600, marginTop: 10 }} data-order-card-error="1">{err}</p> : null}
            <button type="button" onClick={() => card()} disabled={busy} style={S.btn(busy)} data-order-check="1">{busy ? "Setting it up…" : "Try again"}</button>
            <button type="button" onClick={() => card("card")} disabled={busy} style={{ ...S.btn(busy), background: C.white, color: C.em, border: `1px solid ${C.em}`, marginTop: 10 }} data-order-switch="card">Add a card or bank account instead</button>
          </div>
        </div> : null}

        {step === 3 && !byCheck ? <div data-order-card-step="1">
          {stampCard}
          <h1 style={S.h1}>Card on file</h1>
          <p style={S.lead}>Your signature is saved, even if you stop here. Nothing is charged until {s.figures.firstChargeOn}.</p>
          <div style={S.card}>
            <h2 style={S.h2}>What happens with your card</h2>
            <table style={{ width: "100%", borderCollapse: "collapse" }} data-order-card-plan="1"><tbody>
              {[["Today", s.charges ? s.charges.today : "$0.00"], [s.figures.firstChargeOn, s.charges ? s.charges.first : s.total.amount],
                [s.plan ? `Each ${s.plan.billed === "Once a year" ? s.figures.firstChargeOn.replace(/, \d{4}$/, "") : "month"} after` : "After that", s.plan ? `${s.plan.price}, unless you cancel` : s.total.detail]]
                .map(([k, v]) => <tr key={k}><td style={{ padding: "10px 0", borderBottom: `1px solid ${LINE}` }}>{k}</td><td style={{ padding: "10px 0", borderBottom: `1px solid ${LINE}`, textAlign: "right", fontWeight: 600 }}>{v}</td></tr>)}
            </tbody></table>
            <p style={{ margin: "12px 0 0", fontSize: 14, color: DIM }}>Card or bank account. Stripe holds the details; Steward never sees the full number. Stripe's secure card page opens next.</p>
            {err ? <p role="alert" style={{ fontWeight: 600, marginTop: 10 }} data-order-card-error="1">{err}</p> : null}
            <button type="button" onClick={() => card()} disabled={busy} style={S.btn(busy)} data-order-card="1">{busy ? "Opening…" : err ? "Try again" : "Add a card, $0 today"}</button>
            <p style={{ margin: "16px 0 0" }} data-order-check-line="1">{(ways.find(w => w.key === "check") || {}).label}</p>
            <button type="button" onClick={() => card("check")} disabled={busy} style={{ ...S.btn(busy), background: C.white, color: C.em, border: `1px solid ${C.em}`, marginTop: 10 }} data-order-switch="check">Pay by check instead</button>
          </div>
        </div> : null}

        {step === 4 ? <div data-order-book-step="1">
          {stampCard}
          <h1 style={S.h1}>Book your setup</h1>
          <p style={S.lead}>{byCheck ? `You're paying by check. Stripe emails your first invoice on ${s.figures.firstChargeOn}; mail your check when it comes.` : `Your card is on file. Nothing is charged until ${s.figures.firstChargeOn}.`} Pick a time and your Steward contact sets Steward up with you.</p>
          {byCheck ? <div style={S.card} data-order-check-line="1">{(ways.find(w => w.key === "check") || {}).label}</div> : null}
          <div style={S.card}><SlotPicker name={signed ? signed.name : s.signer.name} email={signed ? signed.email : s.billingEmail} /></div>
        </div> : null}
      </div>
    </div>
  );
}
