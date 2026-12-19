// PRICING-2 items 4 and 5 · /ops → Pricing (super-admins only).
//
// Every org: its plan, its records (with the sentence that defines them), the
// band and price those give under shared/pricing.js, the terms Jonathan set
// (each with its reason and who set it), and any band change waiting for the
// org's renewal. Jonathan sets a term here: a negotiated rate, setup waived,
// free until a date, or a quote for an org over 10,000 records. A quote gets
// its own Stripe prices with one press (prices only; nothing is charged).
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../api";
import DateInput from "../../components/inputs/LazyDateInput";   // POLISH-6: the one date box
import AmountInput from "../../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";

const INK = "#0F1A12", WHITE = "#FFFFFF", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const usd = n => (n == null ? null : "$" + Number(n).toLocaleString("en-US"));
const BOX = { background: WHITE, border: `1px solid ${INK}1f`, borderRadius: 12, padding: "14px 16px", marginBottom: 12 };
const INP = { border: `1px solid ${INK}33`, borderRadius: 8, padding: "6px 8px", fontSize: 13, fontFamily: "inherit" };
const BTN = { background: EMERALD, color: WHITE, border: 0, borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" };
const SOFT = { background: "none", border: `1px solid ${INK}33`, borderRadius: 8, padding: "5px 10px", fontSize: 12, color: INK, cursor: "pointer" };
const SOURCE = { band: "the band's price", rate: "a negotiated rate", free_until: "free, by a term", quote: "a quote", earlier: "an earlier plan, as Stripe bills it", none: "no price yet" };

function priceLine(p) {
  if (!p) return "No price.";
  if (p.source === "free_until") return `Free${p.freeUntil ? ` through ${p.freeUntil}` : ""}.`;
  if (p.monthlyUsd == null) return p.quote ? "Over 10,000 records: no computed price. Set a quote." : p.source === "earlier" ? "An earlier plan, and Stripe bills nothing for it." : "No price yet.";
  return `${usd(p.monthlyUsd)} a month or ${usd(p.annualUsd)} a year, ${SOURCE[p.source]}. Setup ${p.setupWaived ? "waived" : p.setupUsd != null ? usd(p.setupUsd) : "none"}.`;
}

function TermForm({ org, kinds, onDone }) {
  const [kind, setKind] = useState(org.records > 10000 ? "quote" : "rate");
  const [monthly, setMonthly] = useState(""), [annual, setAnnual] = useState(""), [until, setUntil] = useState(""), [reason, setReason] = useState("");
  const [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const money = kind === "rate" || kind === "quote";
  const save = async () => {
    if (!amountsOk(monthly, annual)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setBusy(true); setMsg("");
    try {
      await apiFetch(`/ops/pricing/${encodeURIComponent(org.id)}/terms`, { method: "POST",
        body: JSON.stringify({ kind, monthlyUsd: money ? monthly : undefined, annualUsd: money && annual !== "" ? annual : undefined, untilOn: kind === "free_until" ? until : undefined, reason }) });
      setMonthly(""); setAnnual(""); setUntil(""); setReason(""); setMsg("Saved."); onDone();
    } catch (e) { setMsg(e?.message || "That did not save. Nothing changed."); }
    finally { setBusy(false); }
  };
  return (
    <div data-testid="pricing-term-form" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
      <select aria-label="Term" value={kind} onChange={e => setKind(e.target.value)} style={INP}>
        {kinds.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
      </select>
      {money && <><AmountInput aria-label="Monthly dollars" value={monthly} onChange={e => setMonthly(e.target.value)} placeholder="Monthly $" style={{ ...INP, width: 100 }} />
        <AmountInput aria-label="Annual dollars" value={annual} onChange={e => setAnnual(e.target.value)} placeholder="Annual $ (10× if empty)" style={{ ...INP, width: 170 }} /></>}
      {kind === "free_until" && <DateInput aria-label="Last free day" value={until} onChange={e => setUntil(e.target.value)} style={INP} />}
      <input aria-label="Reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why (every term carries its reason)" style={{ ...INP, flex: 1, minWidth: 220 }} />
      <button data-testid="pricing-term-save" style={{ ...BTN, opacity: busy ? 0.7 : 1 }} disabled={busy || reason.trim().length < 3} title={reason.trim().length < 3 ? "Say why first: every term carries its reason" : undefined} onClick={save}>Set term</button>
      {msg && <span role="status" style={{ fontSize: 12, color: INK }}>{msg}</span>}
    </div>
  );
}

export default function PricingView() {
  const [data, setData] = useState(null), [error, setError] = useState(null), [open, setOpen] = useState(null), [note, setNote] = useState("");
  const load = useCallback(() => apiFetch("/ops/pricing").then(d => { setData(d); setError(null); })
    .catch(() => setError("Pricing could not be read. Try again in a minute.")), []);
  useEffect(() => { load(); }, [load]);
  const end = async id => { setNote(""); try { await apiFetch(`/ops/pricing/terms/${id}/end`, { method: "POST", body: "{}" }); load(); } catch (e) { setNote(e?.message || "That did not end. Nothing changed."); } };
  const stripePrice = async id => { setNote(""); try { const r = await apiFetch(`/ops/pricing/terms/${id}/stripe`, { method: "POST", body: "{}" }); setNote(`Stripe prices ${r.reused ? "already made" : "made"}: ${r.monthly} monthly, ${r.annual} annual. Nothing was charged.`); load(); } catch (e) { setNote(e?.message || "No Stripe price was made."); } };
  if (error) return <div role="alert" style={BOX}>{error}</div>;
  if (!data) return <div style={BOX}>Reading pricing…</div>;
  return (
    <div data-testid="ops-pricing">
      <div style={BOX}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>The bands</div>
        {data.bands.map(b => <div key={b.id} style={{ fontSize: 13, lineHeight: 1.7 }}>{b.label}: {usd(b.monthlyUsd)} a month, {usd(b.annualUsd)} a year, setup {usd(b.setupUsd)}.</div>)}
        <div style={{ fontSize: 13, lineHeight: 1.7 }}>{data.quote.label}: a quote, set below.</div>
        <div style={{ fontSize: 12, color: `${INK}b3`, marginTop: 6 }}>{data.recordSentence}</div>
      </div>
      {note && <div role="status" style={{ ...BOX, borderLeft: `3px solid ${EMERALD}` }}>{note}</div>}
      {data.rows.map(o => (
        <div key={o.id} data-testid="pricing-org" data-org={o.id} style={BOX}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
            <strong style={{ fontSize: 15 }}>{o.name}</strong>
            <span style={{ fontSize: 12, color: `${INK}b3` }}>{o.kind || "customer"} · {o.planName || o.plan || "no plan"} · {o.status || "no status"}</span>
            <span style={{ flex: 1 }} />
            <span style={{ fontSize: 13 }}><strong>{Number(o.records).toLocaleString("en-US")}</strong> records · {o.price && o.price.bandLabel}</span>
          </div>
          <div style={{ fontSize: 13, marginTop: 4 }}>{priceLine(o.price)}</div>
          {o.bandChange && <div data-testid="pricing-band-change" style={{ fontSize: 13, marginTop: 6, paddingLeft: 10, borderLeft: `3px solid ${BRASS}` }}>{o.bandChange.sentence}</div>}
          {o.terms.map(t => (
            <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13, marginTop: 6, flexWrap: "wrap" }}>
              <strong>{t.label}</strong><span>{t.sentence}</span>
              <span style={{ color: `${INK}b3` }}>"{t.reason}", set by {t.created_by_name}</span>
              {t.kind === "quote" && <button style={SOFT} onClick={() => stripePrice(t.id)}>{t.stripe_price_monthly ? "Stripe prices made" : "Make its Stripe prices"}</button>}
              <button style={SOFT} onClick={() => end(t.id)}>End</button>
            </div>
          ))}
          {open === o.id ? <TermForm org={o} kinds={data.kinds} onDone={load} />
            : <button style={{ ...SOFT, marginTop: 8 }} onClick={() => setOpen(o.id)}>Set a term</button>}
        </div>
      ))}
    </div>
  );
}
