// SALES-3 item 1-3 · the quote on a deal. Pick the plan and add-ons (Sales settings → Plans),
// the monthly price (a reason below list), the day billing starts (Jan 1, 2027 by default), an
// optional setup fee, the term and (ORDER-2) the billing: Monthly, or Yearly (the year's price paid
// once, prefilled with 12 × the monthly price typed, and editable). Each save is a new version. "Copy link" makes the private
// page Jonathan sends himself; Steward sends nothing. Once a version is accepted, the signed
// agreement is here as a PDF, and what billing did (or why it couldn't) is said in words.
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../../api";
import DateInput from "../../../components/inputs/LazyDateInput";
import { INK, CREAM, EMERALD, says, btn, quiet, box, link, brassTag, usd, dayWords, whenWords, downloadFile, failureWords } from "./salesBits";
import SendToSign from "./SendToSign";   // SALES-6: the one way to a signature
import AmountInput from "../../../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk, typedCents } from "../../../lib/amountInput";

const lab = { display: "block", fontSize: 11, fontWeight: 700, opacity: 0.65, margin: "8px 0 2px" };
const STATE = { draft: "Draft, no link yet", open: "Link made, not signed", expired: "Link expired", superseded: "Replaced by a newer version", accepted: "Accepted", ordered: "Signed as an order" };
const ORDER_STATE = { open: "open, not signed", signed: "signed, card not saved yet", completed: "signed, card on file", expired: "expired", revoked: "replaced by a newer order" };

function QuoteForm({ data, last, onSaved, onCancel }) {
  const plans = data.plans.plans, addons = data.plans.addons;
  const [f, setF] = useState(() => ({
    plan: last ? last.plan_key : plans[0].key, addons: last ? last.addons.map(a => a.key) : [],
    price: last ? String(last.price_cents / 100) : "", reason: last ? last.below_list_reason || "" : "",
    start_on: last ? last.start_on : data.defaultStart, setup_fee: last && last.setup_fee_cents ? String(last.setup_fee_cents / 100) : "", term: last ? last.term : "month_to_month",
    billing: last && last.billing === "yearly" ? "yearly" : "monthly",
  }));
  const [err, setErr] = useState(null);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const plan = plans.find(p => p.key === f.plan) || plans[0];
  const monthlyList = plan.listCents + addons.filter(a => f.addons.includes(a.key)).reduce((n, a) => n + a.listCents, 0);
  const yearly = f.billing === "yearly";
  // A yearly quote's list is the annual list (PRICING-2's months for twelve, from the server).
  const listCents = yearly ? monthlyList * data.annualMonths : monthlyList;
  const centsOf = v => typedCents(v) ?? NaN;
  const priceCents = f.price === "" ? listCents : centsOf(f.price);
  // Switching to Yearly prefills 12 × the monthly price typed (or the monthly list); back to Monthly, the year ÷ 12.
  const setBilling = b => setF(x => {
    if (b === x.billing) return x;
    const typed = x.price === "" ? null : centsOf(x.price);
    const base = typed != null && Number.isFinite(typed) ? typed : b === "yearly" ? monthlyList : null;
    const next = base == null ? "" : String((b === "yearly" ? base * 12 : Math.round(base / 12)) / 100);
    return { ...x, billing: b, price: next };
  });
  const below = Number.isFinite(priceCents) && priceCents < listCents;
  const save = async () => {
    if (!amountsOk(f.price, f.setup_fee)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr(null);
    try { await apiFetch(`/ops/sales/deals/${encodeURIComponent(data.dealId)}/quotes`, { method: "POST", body: JSON.stringify(f) }); onSaved(); }
    catch (e) { setErr(failureWords(e, "Not saved.")); }
  };
  return <div data-quote-form="1">
    <label style={lab} htmlFor="q-plan">Plan</label>
    <select id="q-plan" value={f.plan} onChange={e => set("plan", e.target.value)} style={{ ...box, width: "100%" }} data-quote-plan="1">
      {plans.map(p => <option key={p.key} value={p.key}>{p.name} · {usd(p.listCents)}/mo</option>)}</select>
    {addons.length ? <><span style={lab}>Add-ons</span>{addons.map(a => <label key={a.key} style={{ display: "block", fontSize: 13 }}>
      <input type="checkbox" checked={f.addons.includes(a.key)} onChange={e => set("addons", e.target.checked ? [...f.addons, a.key] : f.addons.filter(k => k !== a.key))} /> {a.name} · {usd(a.listCents)}/mo</label>)}</> : null}
    <label style={lab} htmlFor="q-billing">Billing</label>
    <select id="q-billing" value={f.billing} onChange={e => setBilling(e.target.value)} style={{ ...box, width: "100%" }} data-quote-billing-select="1">
      {Object.entries(data.billing || { monthly: "Monthly", yearly: "Yearly" }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    <label style={lab} htmlFor="q-price">{yearly ? "Yearly price ($)" : "Monthly price ($)"} · list {usd(listCents)}{yearly ? " a year" : ""}</label>
    <AmountInput id="q-price" value={f.price} onChange={e => set("price", e.target.value)} placeholder={String(listCents / 100)} style={{ ...box, width: "100%" }} data-quote-price="1" />
    {below ? <><label style={lab} htmlFor="q-reason">Why below list (kept here, not shown to her)</label>
      <input id="q-reason" value={f.reason} onChange={e => set("reason", e.target.value)} placeholder="family pricing, beta" style={{ ...box, width: "100%" }} data-quote-reason="1" /></> : null}
    <label style={lab} htmlFor="q-start">Billing starts</label>
    <DateInput id="q-start" value={f.start_on} onChange={e => set("start_on", e.target.value)} style={{ ...box, width: "100%" }} aria-label="Billing starts" data-quote-start="1" />
    <label style={lab} htmlFor="q-setup">Setup fee ($, optional, charged with the first {yearly ? "yearly" : "monthly"} charge)</label>
    <AmountInput id="q-setup" value={f.setup_fee} onChange={e => set("setup_fee", e.target.value)} placeholder="none" style={{ ...box, width: "100%" }} data-quote-setup="1" />
    <label style={lab} htmlFor="q-term">Term</label>
    <select id="q-term" value={f.term} onChange={e => set("term", e.target.value)} style={{ ...box, width: "100%" }}>
      {Object.entries(data.terms).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
      <button type="button" style={btn} onClick={save} data-quote-save="1">Save as version {(last ? last.version : 0) + 1}</button>
      {onCancel ? <button type="button" style={quiet} onClick={onCancel}>Cancel</button> : null}
    </div>
    {err ? <p style={{ ...says, opacity: 1, marginTop: 6 }} data-quote-error="1"><span style={brassTag}>Not saved</span> {err}</p> : null}
  </div>;
}

function Version({ q, reload, send }) {
  const [err, setErr] = useState(null);
  const schedule = async () => { setErr(null); try { await apiFetch(`/ops/sales/quotes/${encodeURIComponent(q.id)}/schedule`, { method: "POST" }); reload(); } catch (e) { setErr(failureWords(e, "Not scheduled.")); } };
  const live = q.state === "draft" || q.state === "open" || q.state === "expired";
  return <div style={{ fontSize: 13, padding: "8px 0", borderTop: `1px solid ${CREAM}` }} data-quote-version={q.version} data-quote-state={q.state}>
    <div><b>Version {q.version}</b> · {q.plan_name} · <b data-quote-price-words={q.version}>{q.priceWords || `${usd(q.price_cents)}/mo`}</b>{q.price_cents < q.list_cents ? <span style={{ opacity: 0.7 }}> (list {q.billing === "yearly" ? `${usd(q.list_cents)} a year` : usd(q.list_cents)}: {q.below_list_reason})</span> : null}</div>
    <div style={{ opacity: 0.75 }}>{q.billing === "yearly" ? "Billed once a year from" : "Starts"} {dayWords(q.start_on)}{q.setup_fee_cents ? ` · setup ${usd(q.setup_fee_cents)}` : ""} · {STATE[q.state]}{q.state === "open" ? `, link made ${whenWords(q.link_made_at)}` : ""}</div>
    {q.state === "accepted" ? <div style={{ marginTop: 4 }} data-quote-accepted="1">
      Signed by <b>{q.signer_name}</b>, {q.signer_title}, {whenWords(q.accepted_at)}.{" "}
      <button type="button" style={{ ...link, fontSize: 12.5 }} onClick={() => downloadFile(`/ops/sales/quotes/${encodeURIComponent(q.id)}/pdf`, `steward-quote-v${q.version}-signed.pdf`)} data-quote-pdf="1">Signed agreement (PDF)</button>
      <div style={{ marginTop: 3 }} data-quote-billing="1">{q.billing_scheduled_at
        ? <>Billing scheduled: first charge {whenWords(q.billing_starts_at)}{q.card_saved_at ? `, ${q.card_brand || "card"} ending ${q.card_last4} on file` : ", no card on file yet"}.</>
        : <><span style={brassTag}>Billing not scheduled</span> {q.billing_error} <button type="button" style={{ ...link, fontSize: 12.5 }} onClick={schedule} data-quote-schedule="1">Schedule billing</button></>}</div>
    </div> : null}
    {q.order ? <div style={{ marginTop: 3 }} data-quote-order={q.order.state}>Order <b>{q.order.number}</b>: {ORDER_STATE[q.order.state] || q.order.state}.{q.order.state === "signed" || q.order.state === "completed" ? " The signed PDF is under Orders." : ""}</div> : null}
    {live && q.state !== "ordered" ? <div style={{ marginTop: 6 }} data-quote-link="1">
      {send && send.ok ? <SendToSign dealId={q.deal_id} label={q.state === "draft" ? "Send to sign" : "Make a new link"} primary={q.state === "draft"} onDone={reload} />
        : <span style={says}><b>Send to sign</b> isn't ready: {send ? send.says : ""}</span>}
    </div> : null}
    {err ? <p style={{ ...says, opacity: 1 }}><span style={brassTag}>Not done</span> {err}</p> : null}
  </div>;
}

export default function QuotePanel({ dealId, onChanged }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [making, setMaking] = useState(false);
  const load = useCallback(() => apiFetch(`/ops/sales/deals/${encodeURIComponent(dealId)}/quotes`).then(d => { setData({ ...d, dealId }); setErr(null); }).catch(e => setErr(e)), [dealId]);
  useEffect(() => { load(); }, [load]);
  if (err) return <p style={says}>The quotes could not be read.</p>;
  if (!data) return <p style={says}>Loading…</p>;
  const accepted = data.quotes.find(q => q.state === "accepted" || q.state === "ordered");
  const reload = () => { load(); onChanged(); };
  return <div data-sales-quotes="1">
    <p style={says}>{data.sentences.value} Steward sends nothing: copy the link, or open it in your own email.</p>
    {!accepted && (making || !data.quotes.length) ? <QuoteForm data={data} last={data.quotes[0] || null} onSaved={() => { setMaking(false); reload(); }} onCancel={data.quotes.length ? () => setMaking(false) : null} />
      : !accepted ? <button type="button" style={{ ...link, fontSize: 13, color: EMERALD }} onClick={() => setMaking(true)} data-quote-new="1">New version</button> : null}
    {data.send && data.send.ok && !accepted ? <p style={{ ...says, color: INK, opacity: 0.85 }} data-quote-send-says="1">Send to sign makes the order from the newest version. {data.send.says}</p> : null}
    {data.quotes.map(q => <Version key={q.id} q={q} reload={reload} send={data.send} />)}
    <p style={{ ...says, marginTop: 8, color: INK }}>{data.sentences.price}</p>
  </div>;
}
