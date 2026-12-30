// connections/CustomSetup.jsx · FIX-111 items 2 to 4. SETTING UP A COMPANY STEWARD HAS NEVER HEARD OF, ON ONE PAGE.
//
// Send one message, match the fields, turn it on. Before the first message there is only the address and a page that
// changes by itself when one arrives. After it, the fields are on the left and the gift they make is on the right (first on
// a phone), and the gift is read again by the server after every choice, so nothing here works an amount out for itself.
// The same page opens from "Change the fields" on a connection that is on: then the button saves, and what it already
// brought in stays as it is.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { askConfirm } from "../ConfirmDialog";
import { useLive } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate";
import { solid, quiet, field, words, SERIF, usd, many, customPath, post, rememberAddress, cameWords, CopyAddress, PasteSample, SeeMessage, SigningSecret } from "./customParts";

const CSS = `.custom-two{display:grid;grid-template-columns:minmax(0,1.75fr) minmax(0,1fr);gap:20px;align-items:start}
.custom-row{display:grid;grid-template-columns:104px minmax(0,1.25fr) minmax(0,.8fr);gap:6px 14px;align-items:center;border-top:1px solid ${T.hair};padding:12px 0}
.custom-row .custom-under{grid-column:2 / -1}
@media (max-width:1100px){.custom-two{grid-template-columns:minmax(0,1fr)}.custom-gift{order:-1}}
@media (max-width:620px){.custom-row{grid-template-columns:minmax(0,1fr)}.custom-row .custom-under{grid-column:1}}`;
const card = { background: T.white, border: "1px solid " + T.hair, borderRadius: 14, padding: "22px 24px", minWidth: 0, boxSizing: "border-box" };
const grey = { fontSize: 14, color: T.ink3, lineHeight: 1.55 };
const key = path => (path ? JSON.stringify(path) : "");
const path = k => (k ? JSON.parse(k) : null);
const day = d => (d ? displayDate(d) : "");

function Steps({ at }) {
  return <ol data-testid="custom-steps" style={{ listStyle: "none", display: "flex", gap: "8px 26px", flexWrap: "wrap", margin: 0, padding: 0, fontSize: 14.5 }}>
    {["Send one message", "Match the fields", "Turn it on"].map((s, i) => <li key={s} aria-current={at === i + 1 ? "step" : undefined} style={{ paddingBottom: 6, borderBottom: "3px solid " + (at === i + 1 ? T.mark : "transparent"), fontWeight: at === i + 1 ? 700 : 400, color: at === i + 1 ? T.ink : T.ink3 }}>{i + 1}. {s}</li>)}
  </ol>;
}

function SendOne({ d, onNew, onPaste, onSecret }) {
  return (
    <div data-testid="custom-send" style={card}>
      <h2 style={{ ...SERIF, fontSize: 24 }}>Send one message from {d.name}</h2>
      <p style={{ ...grey, margin: "6px 0 18px" }}>Steward needs to see one real or test gift before it can read the rest.</p>
      <CopyAddress id={d.id} name={d.name} hint={d.addressHint} onMade={onNew} />
      <p style={{ fontSize: 14.5, color: T.ink, lineHeight: 1.6, margin: "14px 0 6px" }}>In {d.name}, open the settings page for webhooks and paste this address. If your tool has no webhooks, a Zap in Zapier can send to the same address.</p>
      <p style={{ ...grey, margin: 0 }}>Keep this address private. Anyone who has it can send gifts to this connection.</p>
      <div style={{ borderTop: "1px solid " + T.hair, margin: "18px 0 0", paddingTop: 16, display: "flex", gap: "14px 20px", alignItems: "center", flexWrap: "wrap" }}>
        <div role="status" style={{ flex: "1 1 260px", minWidth: 0 }}>
          <div style={{ display: "flex", gap: 9, alignItems: "center", fontSize: 15, fontWeight: 700, color: T.ink }}><span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 99, border: "1.5px solid " + T.ink, boxSizing: "border-box", flexShrink: 0 }} />Waiting for the first message</div>
          <div style={grey}>This page changes by itself when one arrives.</div>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" data-testid="custom-paste" onClick={onPaste} style={quiet}>Paste a sample instead</button>
          <button type="button" data-testid="custom-new-address" onClick={onNew} style={quiet}>Make a new address</button>
        </div>
      </div>
      <button type="button" data-testid="custom-secret-open" onClick={onSecret} style={{ ...words, fontSize: 14, marginTop: 14 }}>{d.signed ? "Change the signing secret" : `${d.name} gave me a signing secret`}</button>
    </div>);
}

const Row = ({ id, label, children, value, under }) => (
  <div className="custom-row" data-testid="custom-field" data-field={id}>
    <label htmlFor={"field-" + id} style={{ fontSize: 14.5, fontWeight: 700, color: T.ink }}>{label}</label>
    <div style={{ minWidth: 0 }}>{children}</div>
    <div data-testid="custom-field-value" style={{ fontSize: 14, color: T.ink3, overflowWrap: "anywhere", lineHeight: 1.45 }}>{value}</div>
    {under && <div className="custom-under" style={{ minWidth: 0 }}>{under}</div>}
  </div>);
const Need = ({ children }) => <div data-testid="custom-need" style={{ fontSize: 14, color: T.brassText, fontWeight: 600, lineHeight: 1.5 }}>{children}</div>;
const Choice = ({ on, onClick, children }) => <button type="button" aria-pressed={!!on} onClick={onClick} style={{ ...quiet, fontSize: 13.5, minHeight: 36, padding: "6px 13px", ...(on ? { background: T.wash, borderColor: T.mark, boxShadow: "inset 3px 0 0 " + T.mark } : {}) }}>{children}</button>;

function Fields({ d, set, onSee }) {
  const m = d.mapping, all = d.message.choices, of = p => { const c = p && all.find(x => key(x.path) === key(p)); return c ? c.value || "Empty in this message" : p ? "Not in this message" : ""; };
  const need = f => d.missing.find(x => x.field === f);
  const [more, setMore] = useState(!!(m.refund || m.campaign));
  const [second, setSecond] = useState(false);
  const options = all.map(c => <option key={key(c.path)} value={key(c.path)}>{c.label}</option>);
  // A field chosen from an earlier message is still said by name when this one doesn't have it.
  const gone = p => p && !all.some(c => key(c.path) === key(p)) ? <option value={key(p)}>{p.filter(x => x !== "^").join(".")}</option> : null;
  const pick = (f, none = "Choose a field") => <select id={"field-" + f} data-testid={"pick-" + f} value={key(m[f])} onChange={e => set({ [f]: path(e.target.value) })} style={field}><option value="">{none}</option>{gone(m[f])}{options}</select>;
  const nameAt = i => <select key={i} id={i ? undefined : "field-donorName"} aria-label={i ? "Last name" : undefined} data-testid={"pick-donorName" + (i || "")} value={key(m.donorName[i])} style={{ ...field, marginTop: i ? 8 : 0 }}
    onChange={e => { const next = [...m.donorName]; if (e.target.value) next[i] = path(e.target.value); else next.splice(i, 1); set({ donorName: next.filter(Boolean) }); }}><option value="">{i ? "Nothing more" : "Choose a field"}</option>{gone(m.donorName[i])}{options}</select>;
  const amountNeed = need("amount"), dateNeed = need("date"), idNeed = need("paymentId"), whoNeed = need("donor"), feeNeed = need("fee");
  const two = [...m.donorName.keys()].slice(1), names = second || two.length ? [0, 1] : [0];
  const taken = new Set([m.amount, m.date, m.paymentId, ...m.donorName, m.email, m.fee, m.net, m.fund, m.repeats, m.status, m.refund, m.campaign].filter(Boolean).map(key));
  const left = all.filter(c => !taken.has(key(c.path)) && !m.notes.some(n => key(n) === key(c.path)));
  return (
    <div data-testid="custom-fields" style={card}>
      <h2 style={{ ...SERIF, fontSize: 24 }}>Match the fields</h2>
      <p style={{ ...grey, margin: "6px 0 14px" }}>Steward filled in what it could. Check each one against the message it received{d.message.on ? ` on ${day(d.message.on)}` : ""}. <button type="button" data-testid="custom-see" onClick={onSee} style={words}>See the message</button></p>
      {d.message.gifts > 1 && <p style={{ ...grey, margin: "0 0 12px", color: T.ink }}>This message holds {many(d.message.gifts, "gift")}. The first one is shown here, and the same fields read them all.</p>}
      <Row id="amount" label="Amount" value={of(m.amount)} under={amountNeed && <><Need>{amountNeed.sentence}</Need>{amountNeed.reason === "unit" && <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}><Choice onClick={() => set({ units: { ...m.units, [key(m.amount)]: "dollars" } })}>Dollars</Choice><Choice onClick={() => set({ units: { ...m.units, [key(m.amount)]: "cents" } })}>Cents</Choice></div>}</>}>{pick("amount")}</Row>
      <Row id="date" label="Date" value={of(m.date)} under={dateNeed && <><Need>{dateNeed.sentence}</Need>{dateNeed.reason === "date_order" && <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}><Choice onClick={() => set({ dateOrder: "mdy" })}>{day(dateNeed.detail.a)}</Choice><Choice onClick={() => set({ dateOrder: "dmy" })}>{day(dateNeed.detail.b)}</Choice></div>}</>}>{pick("date")}</Row>
      <Row id="paymentId" label="Payment ID" value={m.noPaymentId ? "Two messages that are exactly the same count as one gift." : of(m.paymentId)} under={idNeed && <Need>{idNeed.sentence}</Need>}>
        <select id="field-paymentId" data-testid="pick-paymentId" value={m.noPaymentId ? "none" : key(m.paymentId)} onChange={e => set(e.target.value === "none" ? { paymentId: null, noPaymentId: true } : { paymentId: path(e.target.value), noPaymentId: false })} style={field}>
          <option value="">Choose a field</option><option value="none">There isn't one</option>{gone(m.paymentId)}{options}</select></Row>
      <Row id="donorName" label="Donor name" value={m.donorName.map(of).join(" ")} under={whoNeed && <Need>{whoNeed.sentence}</Need>}>
        {names.map(nameAt)}
        {names.length === 1 && m.donorName.length === 1 && <button type="button" onClick={() => setSecond(true)} style={{ ...words, fontSize: 13.5, marginTop: 6 }}>The last name is in another field</button>}</Row>
      <Row id="email" label="Donor email" value={of(m.email)}>{pick("email", "Not sent")}</Row>
      <Row id="fund" label="Fund" value={m.fund ? of(m.fund) : "Every gift goes to the same fund"} under={d.fundNames.length > 0 && <div style={{ display: "grid", gap: 8 }}>
        {d.fundNames.map(v => <label key={v.key} style={{ display: "flex", gap: "6px 12px", flexWrap: "wrap", alignItems: "center", fontSize: 14, color: v.answer ? T.ink : T.brassText }}><span style={{ flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>“{v.value}” goes to</span>
          <select data-testid="pick-fund-name" value={v.answer || ""} onChange={e => { const funds = { ...m.funds }; if (e.target.value) funds[v.key] = e.target.value; else delete funds[v.key]; set({ funds }); }} style={{ ...field, flex: "1 1 180px", width: "auto" }}>
            <option value="">Choose the fund</option>{d.funds.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}<option value="none">No fund</option></select></label>)}</div>}>{pick("fund", "Not sent")}</Row>
      <Row id="fee" label="Fee" value={m.net && !m.fee ? `${of(m.net)} is left after the fee` : of(m.fee)} under={feeNeed && <Need>{feeNeed.sentence}</Need>}>
        <select id="field-fee" data-testid="pick-fee" value={m.fee ? "fee" + key(m.fee) : m.net ? "net" + key(m.net) : ""} onChange={e => { const v = e.target.value; set({ fee: v.startsWith("fee") ? path(v.slice(3)) : null, net: v.startsWith("net") ? path(v.slice(3)) : null }); }} style={field}>
          <option value="">Not sent</option>
          <optgroup label="The fee is in">{all.map(c => <option key={"fee" + key(c.path)} value={"fee" + key(c.path)}>{c.label}</option>)}</optgroup>
          <optgroup label="Or work it out">{all.map(c => <option key={"net" + key(c.path)} value={"net" + key(c.path)}>amount less {c.label}</option>)}</optgroup></select></Row>
      <Row id="repeats" label="Repeats" value={m.repeats ? of(m.repeats) : "Every gift is a one-time gift"}>{pick("repeats", "Not sent")}</Row>
      <Row id="status" label="Status" value={m.status ? of(m.status) : "Every message counts as paid"} under={d.statuses.length > 0 && <div style={{ display: "grid", gap: 8 }}>
        {d.statuses.map(v => <label key={v.key} style={{ display: "flex", gap: "6px 12px", flexWrap: "wrap", alignItems: "center", fontSize: 14, color: v.answer ? T.ink : T.brassText }}><span style={{ flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>“{v.value}” means</span>
          <select data-testid="pick-status-word" value={v.answer || ""} onChange={e => { const statuses = { ...m.statuses }; if (e.target.value) statuses[v.key] = e.target.value; else delete statuses[v.key]; set({ statuses }); }} style={{ ...field, flex: "1 1 180px", width: "auto" }}>
            <option value="">Choose what it means</option><option value="paid">Paid</option><option value="not_yet">Not yet</option><option value="never">Never a gift</option><option value="given_back">Given back</option></select></label>)}</div>}>{pick("status", "Not sent")}</Row>
      {more ? <>
        <Row id="refund" label="Given back" value={m.refund ? of(m.refund) : ""}>{pick("refund", "Not sent")}</Row>
        <Row id="campaign" label="Campaign" value={m.campaign ? of(m.campaign) : ""}>{pick("campaign", "Not sent")}</Row>
      </> : <div style={{ borderTop: "1px solid " + T.hair, paddingTop: 12 }}><button type="button" data-testid="custom-more" onClick={() => setMore(true)} style={{ ...words, fontSize: 14, textAlign: "left" }}>It also sends a campaign, or how much was given back</button></div>}
      <div style={{ borderTop: "1px solid " + T.hair, marginTop: 12, paddingTop: 14 }}>
        {left.length > 0 && <p data-testid="custom-left" style={{ ...grey, margin: "0 0 10px", overflowWrap: "anywhere" }}>Fields left over: {left.slice(0, 40).map(c => c.label).join(", ")}{left.length > 40 ? ` and ${left.length - 40} more` : ""}. They are kept in the gift's note only if you choose them.</p>}
        {m.notes.map(n => <div key={key(n)} style={{ display: "flex", gap: 12, alignItems: "center", fontSize: 14, color: T.ink, marginBottom: 8, flexWrap: "wrap" }}><span style={{ overflowWrap: "anywhere" }}>In the note: <strong>{n.filter(x => x !== "^").join(".")}</strong>, {of(n)}</span><button type="button" onClick={() => set({ notes: m.notes.filter(x => key(x) !== key(n)) })} style={words}>Take it out</button></div>)}
        {left.length > 0 && <select aria-label="Put a field in the note" data-testid="custom-note" value="" onChange={e => e.target.value && set({ notes: [...m.notes, path(e.target.value)] })} style={{ ...field, width: "auto", maxWidth: "100%", fontWeight: 700 }}><option value="">Put a field in the note</option>{left.map(c => <option key={key(c.path)} value={key(c.path)}>{c.label}</option>)}</select>}
      </div>
    </div>);
}

function Gift({ d, busy, onGo, onSave, reading }) {
  const g = d.gift, stop = d.missing[0], line = (l, v) => <div style={{ display: "flex", gap: 14, justifyContent: "space-between", fontSize: 14.5, color: T.ink, padding: "5px 0" }}><span style={{ color: T.ink3 }}>{l}</span><span style={{ textAlign: "right", overflowWrap: "anywhere", minWidth: 0 }}>{v}</span></div>;
  const off = busy || reading || !!stop;
  return (
    <div className="custom-gift" data-testid="custom-gift" data-ready={g ? "1" : "0"} aria-busy={reading} style={{ ...card, position: "sticky", top: 72 }}>
      <h2 style={{ ...SERIF, fontSize: 21 }}>The gift this makes</h2>
      <div aria-live="polite">
        {g ? <>
          <div data-testid="custom-gift-amount" style={{ ...SERIF, fontSize: 44, marginTop: 10 }}>{usd(g.cents)}</div>
          <div data-testid="custom-gift-who" style={{ fontSize: 15, color: T.ink, lineHeight: 1.5, overflowWrap: "anywhere" }}>from {g.who} on {day(g.on)}</div>
          <div style={{ borderTop: "1px solid " + T.hair, margin: "14px 0", paddingTop: 10 }}>
            {line("Fund", g.fund)}
            {line("Fee", g.feeCents == null ? "Not sent" : usd(g.feeCents))}
            {line("Repeats", g.repeats || "No")}
            {g.campaign && line("Campaign", g.campaign)}
            {g.refundCents ? line("Given back", usd(g.refundCents)) : null}
            {g.note && line("Note", g.note)}
          </div>
          <p data-testid="custom-gift-person" style={{ fontSize: 14, color: T.ink, lineHeight: 1.55, margin: "0 0 10px" }}>{g.person}</p>
          <p data-testid="custom-gift-same" style={{ ...grey, margin: 0, color: g.same ? T.ink : T.ink3 }}>{g.here ? "Steward already has this gift, so it isn't added again." : g.same ? `${g.same} Steward will ask “Same gift?” before adding it.` : "If a gift is already here, Steward asks “Same gift?” and never adds it twice."}</p>
        </> : <p data-testid="custom-gift-none" style={{ fontSize: 14.5, lineHeight: 1.55, margin: "10px 0 0", color: stop ? T.brassText : T.ink, fontWeight: stop ? 600 : 400 }}>{stop ? stop.sentence : d.other || "Nothing to show yet."}</p>}
      </div>
      <button type="button" data-testid="custom-go" disabled={off} aria-describedby="custom-go-why" onClick={onGo} style={{ ...solid, width: "100%", marginTop: 18, opacity: off ? 0.5 : 1, cursor: off ? "not-allowed" : "pointer" }}>{busy ? "Saving…" : d.on ? "Save the fields" : "Turn it on"}</button>
      <p id="custom-go-why" data-testid="custom-go-why" style={{ ...grey, fontSize: 13.5, margin: "10px 0 0" }}>{stop && g ? stop.sentence : d.on ? "Used from the next message on. Gifts already in Steward stay as they are."
        : `The ${many(d.toBringIn, "message")} received so far ${d.toBringIn === 1 ? "comes" : "come"} in when you turn it on. Nothing is sent to a donor.`}</p>
      {!d.on && <button type="button" data-testid="custom-save" disabled={busy || reading} title={busy || reading ? "Steward is still reading your last choice." : undefined} onClick={onSave} style={{ ...words, fontSize: 14, marginTop: 10 }}>Save the fields and finish later</button>}
      {d.saved && <p data-testid="custom-saved" style={{ ...grey, fontSize: 13, margin: "10px 0 0" }}>Saved by {d.saved.byName} on {day(d.saved.on)}.</p>}
    </div>);
}

export default function CustomSetup({ id, name, onHeading, onClose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(""), [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false), [reading, setReading] = useState(false);
  const [dialog, setDialog] = useState("");
  const turn = useRef(0), touched = useRef(false);
  const waiting = !!d && !d.message && !d.on;
  const load = () => apiFetch(customPath(id)).then(r => { setD(r); setError(""); }).catch(e => setError(errorMessage(e, "This connection did not load.")));
  useEffect(() => { load(); onHeading({ title: name, line: "Its gifts come in by themselves, once Steward knows which field is which." }); window.scrollTo(0, 0); return () => onHeading(null); }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Until the first message arrives, looked at again every four seconds while the page is on screen.
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => { if (document.visibilityState === "visible") apiFetch(customPath(id)).then(r => { if (r.message) setD(r); }).catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [waiting, id]);
  // Each choice is read by the server before the gift is drawn again; only the newest answer is kept.
  const set = part => read({ ...d.mapping, ...part });
  // A newer message, read by the fields she has already chosen here.
  const newer = r => { setD(r); if (touched.current && r.message) read(d.mapping); };
  const read = async mapping => {
    const mine = ++turn.current;
    touched.current = true; setD(x => ({ ...x, mapping })); setReading(true); setSaid(""); setError("");
    try { const r = await post(id, "/preview", { mapping }); if (mine === turn.current) setD(x => ({ ...x, gift: null, other: undefined, ...r })); }
    catch (e) { if (mine === turn.current) setError(errorMessage(e, "Steward couldn't read the message by that choice.")); }
    if (mine === turn.current) setReading(false);
  };
  // A gift, a person or a fund saved elsewhere changes what this page says. Fields she has chosen and not saved stay chosen.
  useLive("connections.custom-setup", ["gift", "person", "fund"], () => { if (!busy) apiFetch(customPath(id)).then(r => newer(r)).catch(() => {}); });
  const leave = async () => {
    if (touched.current && !(await askConfirm({ title: "Leave without saving?", body: "The fields you chose here aren't saved yet.", yes: "Leave", no: "Stay" }))) return;
    onClose("");
  };
  const save = async (rest, method) => {
    setBusy(true); setError("");
    try {
      const r = await post(id, rest, { mapping: d.mapping }, method), came = cameWords(r.came);
      touched.current = false;
      onClose(rest === "/on" ? `${r.name} is on. ${came}`.trim() : r.on ? `The fields are saved. ${came}`.trim() : "The fields are saved. Turn it on when you are ready.");
    } catch (e) { setError(errorMessage(e, "That was not saved.")); setBusy(false); }
  };
  const newAddress = async () => {
    if (d.received > 0 || d.on ? !(await askConfirm({ title: "Make a new address?", body: `The address ${d.name} has now stops at once. Paste the new one there, or its gifts won't reach Steward.`, yes: "Make a new address", no: "Keep this one" })) : false) return;
    try { const r = await post(id, "/address"); rememberAddress(id, r.address); await load(); setSaid("This is the new address. The old one has stopped."); } catch (e) { setError(errorMessage(e, "No new address was made.")); }
  };
  return (
    <div data-testid="custom-setup" data-id={id} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <style>{CSS}</style>
      <div style={{ display: "flex", gap: "14px 26px", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        {d && !d.on ? <Steps at={d.message ? 2 : 1} /> : <span />}
        <button type="button" data-testid="custom-back" onClick={leave} style={quiet}>Back to Connections</button>
      </div>
      {error && <div role="alert" data-testid="custom-error" style={{ fontSize: 14.5, color: T.terraText, lineHeight: 1.5 }}>{error}</div>}
      {said && <div role="status" data-testid="custom-said" style={{ fontSize: 14.5, color: T.ink, lineHeight: 1.5 }}>{said}</div>}
      {!d && !error && <div style={grey}>Loading…</div>}
      {d && !d.message && (d.on ? <div style={card}><p style={{ ...grey, margin: "0 0 12px" }}>Steward needs a message to show you the fields. Its older ones have been cleared, so send one, or paste one here.</p><button type="button" onClick={() => setDialog("paste")} style={quiet}>Paste a sample</button></div>
        : <SendOne key={d.addressHint} d={d} onNew={newAddress} onPaste={() => setDialog("paste")} onSecret={() => setDialog("secret")} />)}
      {d && d.message && <div className="custom-two">
        <Fields d={d} set={set} onSee={() => setDialog("see")} />
        <Gift d={d} busy={busy} reading={reading} onGo={() => (d.on ? save("/fields", "PUT") : save("/on"))} onSave={() => save("/fields", "PUT")} />
      </div>}
      {d && d.message && !d.on && <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 14 }}>
        <button type="button" onClick={() => setDialog("paste")} style={words}>Paste another sample</button>
        <button type="button" onClick={() => apiFetch(customPath(id)).then(newer).catch(e => setError(errorMessage(e, "Steward couldn't look just now.")))} style={words}>Look for a newer message</button></div>}
      {dialog === "paste" && <PasteSample id={id} name={d.name} onClose={() => setDialog("")} onDone={(r, note) => { setDialog(""); newer(r); setSaid(note || cameWords(r.came)); }} />}
      {dialog === "see" && <SeeMessage id={id} messageId={d.message.id} name={d.name} onClose={() => setDialog("")} />}
      {dialog === "secret" && <SigningSecret id={id} name={d.name} signed={d.signed} onClose={() => setDialog("")} onDone={signed => { setDialog(""); setD(x => ({ ...x, signed })); setSaid(signed ? "The signing secret is saved." : "The signing secret is off."); }} />}
    </div>);
}
