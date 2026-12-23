// client/src/components/finance/UnrecordedCharges.jsx · FIX-86 item 4. MONEY ON STRIPE THAT IS NO GIFT HERE, WITH ITS TWO ANSWERS.
//
// The hourly check finds a charge on this organization's own Stripe account that never became a gift. It was said only on
// the public status page. Here it says the amount, the day and who paid, with "Record it" (through the one gift path) and
// "Not a gift" (server/finance/unrecordedCharges.js). Nothing to say, nothing shown.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T, fmtFull } from "../shared";
import { displayDate } from "../../../../shared/displayDate";
import { errorMessage } from "../../lib/domainError";
import { useLive } from "../../lib/liveRead";
import { askConfirm } from "../ConfirmDialog";

const btn = { background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "8px 13px", minHeight: 36, color: T.ink, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const usd = c => fmtFull(c / 100);

function Charge({ c, isReadOnly, onSaid }) {
  const [who, setWho] = useState(null);      // the person she picked
  const [pick, setPick] = useState(false);
  const [text, setText] = useState("");
  const [hits, setHits] = useState([]);
  const [ask, setAsk] = useState(null);      // "Same gift?"
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const t = useRef(null);
  useEffect(() => {
    clearTimeout(t.current);
    if (!pick || !text.trim()) { setHits([]); return undefined; }
    t.current = setTimeout(() => apiFetch(`/donors?search=${encodeURIComponent(text.trim())}&limit=6`)
      .then(x => setHits(((x && (x.donors || x.rows)) || (Array.isArray(x) ? x : [])).slice(0, 6))).catch(() => setHits([])), 220);
    return () => clearTimeout(t.current);
  }, [text, pick]);
  const known = c.donorId || c.canCreate;
  const send = async (path, body) => {
    setBusy(true); setErr("");
    try { const r = await apiFetch(`/finance/unrecorded-charges/${encodeURIComponent(c.id)}/${path}`, { method: "POST", body: JSON.stringify(body || {}) }); onSaid(r.sentence); }
    catch (e) {
      const b = e || {};   // apiFetch puts the answer's own fields on the error
      if (b.error === "already_on_file") setAsk({ giftId: b.giftId, sentence: b.sentence });
      else if (b.error === "pick_person") setPick(true);
      else setErr(errorMessage(e, "Nothing was recorded. Try again."));
    }
    setBusy(false);
  };
  const record = (d, more) => { if (d) setWho(d); setPick(false); send("record", { ...((d || who) ? { donorId: (d || who).id } : {}), ...more }); };
  const no = async () => { if (await askConfirm({ title: "Not a gift?", body: `The ${usd(c.cents)} charge of ${displayDate(c.date)} leaves this list and stays out of every total. The money in Stripe doesn't change.`, yes: "Not a gift" })) send("not-a-gift"); };
  const from = c.donorId ? c.donorName : c.payer;
  return (
    <div data-testid="unrecorded-charge" style={{ borderTop: "1px solid " + T.hair, padding: "10px 0" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ flex: "1 1 200px", minWidth: 0, fontSize: 13, color: T.ink, lineHeight: 1.5 }}>
          <strong>{usd(c.cents)}</strong>{` on ${displayDate(c.date)}${from ? `, from ${from}` : ""}`}{c.canCreate ? <span style={{ color: T.ink3 }}> (not on file yet; recording it adds them)</span> : null}
        </span>
        {!isReadOnly && !ask && <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" data-testid="unrecorded-record" disabled={busy} title={busy ? "Working on it" : undefined} onClick={() => (known ? record(null) : setPick(true))} style={{ ...btn, background: T.greenDk, borderColor: T.greenLine, color: T.onFill }}>{busy ? "Recording…" : "Record it"}</button>
          <button type="button" data-testid="unrecorded-not-gift" disabled={busy} title={busy ? "Working on it" : undefined} onClick={no} style={btn}>Not a gift</button></span>}
      </div>
      {pick && <div style={{ marginTop: 8, maxWidth: 320, display: "flex", flexDirection: "column", gap: 4 }}>
        <input autoFocus data-testid="unrecorded-search" value={text} onChange={e => setText(e.target.value)} placeholder="Who gave it? Type a name" aria-label="Who gave it"
          style={{ fontSize: 16, padding: "8px 10px", border: "1px solid " + T.bg3, borderRadius: 8, fontFamily: "inherit", background: T.white, color: T.ink }} />
        {hits.map(d => <button key={d.id} type="button" data-testid="unrecorded-pick" disabled={busy} title={busy ? "Working on it" : undefined} onClick={() => record(d)} style={{ ...btn, textAlign: "left", fontWeight: 600, borderColor: T.bg3 }}>{d.name}</button>)}
      </div>}
      {ask && <div data-testid="unrecorded-same" role="alert" style={{ marginTop: 8, borderLeft: "3px solid " + T.gold, paddingLeft: 10, fontSize: 13, color: T.ink, lineHeight: 1.5 }}>
        {ask.sentence}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          <button type="button" disabled={busy} title={busy ? "Working on it" : undefined} onClick={() => record(null, { sameAs: ask.giftId })} style={btn}>Same gift</button>
          <button type="button" disabled={busy} title={busy ? "Working on it" : undefined} onClick={() => record(null, { second: true })} style={btn}>Two gifts</button>
        </div></div>}
      {err && <div role="alert" style={{ marginTop: 6, fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8 }}>{err}</div>}
    </div>
  );
}

export default function UnrecordedCharges({ isReadOnly }) {
  const [d, setD] = useState(null);
  const [said, setSaid] = useState("");
  const load = () => apiFetch("/finance/unrecorded-charges").then(setD).catch(e => console.error("[finance] unrecorded charges", e));
  useEffect(() => { load(); }, []);
  useLive("finance.unrecorded", ["gift"], load);
  const list = (d && d.charges) || [];
  if (!list.length && !said) return null;
  return (
    <div data-testid="fin-unrecorded" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 16px" }}>
      {said && <div role="status" data-testid="unrecorded-said" style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginBottom: list.length ? 8 : 0 }}>{said}</div>}
      {list.length > 0 && <>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{list.length === 1 ? "1 Stripe charge isn't a gift here yet" : `${list.length} Stripe charges aren't gifts here yet`}</div>
        <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, margin: "2px 0 8px" }}>{d.sentence}</div>
        {list.map(c => <Charge key={c.id} c={c} isReadOnly={isReadOnly} onSaid={s => { setSaid(s); load(); }} />)}
      </>}
    </div>
  );
}
