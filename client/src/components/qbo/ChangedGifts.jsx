// client/src/components/qbo/ChangedGifts.jsx · FIX-296 item 5. GIFTS CHANGED AFTER THEY WENT, AND THE ONE PRESS THAT PUTS EACH RIGHT.
//
// Update QuickBooks opens both sides, read from QuickBooks a moment ago; the second press sends the change. When Steward won't
// (somebody changed it there, it's on a deposit, the books are closed), the dialog says why, with the two things a person can
// do instead. One gift at a time, an admin's own press: nothing here runs by itself.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";
import { Figure } from "../Figure";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate.js";
import CustomerAsk from "./CustomerAsk";

const row = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "10px 0", borderTop: "1px solid " + T.hair, fontSize: 13, color: T.ink };
const cell = { padding: "9px 10px 9px 0", borderTop: "1px solid " + T.hair, textAlign: "left", verticalAlign: "top", overflowWrap: "anywhere", fontSize: 14 };
const said = e => (e && e.body && e.body.sentence) || (e && e.sentence) || errorMessage(e, "That didn't go through. Try again in a minute.");
const OpenIn = ({ href }) => <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: T.ink, fontWeight: 700, fontSize: 12.5 }}>Open in QuickBooks</a>;
const post = (path, body) => apiFetch("/qbo/changed/" + path, { method: "POST", body: JSON.stringify(body) });

export function UpdateGift({ gift, btn, onClose, onDone }) {
  const [l, setL] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const read = () => post("look", { giftId: gift.giftId }).then(r => { if (r.finished) onDone(r.sentence); else setL(r); }).catch(e => { setL(null); setErr(said(e)); });
  useEffect(() => { read(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const go = async (path, body) => {
    setBusy(true); setErr("");
    try { const r = await post(path, { giftId: gift.giftId, ...body }); if (r.updated || r.finished || path === "done" || r.asks) return onDone(r.sentence); setL(r); }
    catch (e) { setErr(said(e)); setL(null); }
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} title="Update this gift in QuickBooks" width={640} padding="22px 24px">
      <div data-testid="qbo-update">
        {err && <div role="alert" data-testid="qbo-update-err" style={{ fontSize: 13, color: T.brassText, lineHeight: 1.5 }}>{err}</div>}
        {!l && !err && <div style={{ fontSize: 13, color: T.ink3 }}>Looking at it in QuickBooks…</div>}
        {l && <div data-testid="qbo-update-says" style={{ fontSize: 13.5, color: l.can ? T.ink3 : T.brassText, lineHeight: 1.5 }}>{l.sentence}</div>}
        {l && l.can && <table style={{ width: "100%", borderCollapse: "collapse", color: T.ink, marginTop: 12, tableLayout: "fixed" }}>
          <thead><tr style={{ fontSize: 12.5, color: T.ink3, textAlign: "left" }}><th aria-label="What" style={{ width: "24%" }} /><th style={{ fontWeight: 400, paddingBottom: 6 }}>In QuickBooks</th><th style={{ fontWeight: 400, paddingBottom: 6 }}>Will become</th></tr></thead>
          <tbody>{l.sides.map(s => <tr key={s.label} data-testid="qbo-update-side" data-changed={s.changed ? 1 : 0}>
            <th scope="row" style={{ ...cell, fontWeight: 400 }}>{s.label}</th><td style={cell}>{s.was}</td><td style={{ ...cell, fontWeight: s.changed ? 700 : 400 }}>{s.will}</td></tr>)}</tbody>
        </table>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
          {l && !l.can && l.link && <OpenIn href={l.link} />}
          {l && !l.can && l.done && <button type="button" data-testid="qbo-update-done" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(false)} onClick={() => go("done", {})}>Done in QuickBooks</button>}
          <button type="button" data-testid="qbo-update-cancel" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(false)} onClick={onClose}>{l && l.can ? "Cancel" : "Close"}</button>
          {l && l.can && <button type="button" data-testid="qbo-update-go" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(true)} onClick={() => go("update", { token: l.token, key: l.key })}>{busy ? "Updating…" : "Update QuickBooks"}</button>}
        </div>
      </div>
    </Modal>);
}

export default function ChangedGifts({ rows, can, busy, btn, onChoose, onAnswer, onDone }) {
  const [open, setOpen] = useState(null);
  const [own, setOwn] = useState("");
  const done = async x => { setOwn(x.giftId); try { onDone((await post("done", { giftId: x.giftId })).sentence); } catch (e) { onDone(said(e)); } setOwn(""); };
  if (!rows.length) return null;
  return (
    <div data-testid="qbo-changed" style={{ marginTop: 18 }}>
      <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink, paddingBottom: 6 }}>Changed since it was sent</div>
      {rows.map(x => (
        <div key={x.giftId} data-testid="qbo-changed-row" data-id={x.giftId} style={row}>
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            <strong style={{ overflowWrap: "anywhere" }}>{x.donorName}</strong>{" "}
            <Figure variant="cell" cents figureKey={"qbo-changed-" + x.giftId} value={x.amount} kind="money" label={`${x.donorName} · the gift today`} definition="This one gift, at its amount in Steward today, less anything refunded." source={x.source} />
            {x.date && <span style={{ color: T.ink3, fontSize: 12.5 }}>{" "}{displayDate(x.date)}</span>}
            <div data-testid="qbo-changed-why" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 2 }}>{x.reason}</div>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {x.act === "there" ? <><OpenIn href={x.link} />{can && <button type="button" data-testid="qbo-changed-done" disabled={busy || own === x.giftId} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(false)} onClick={() => done(x)}>Done in QuickBooks</button>}</>
              : <>{can && (x.act === "ask" && x.ask ? <CustomerAsk x={x} busy={busy} btn={btn(false)} onAnswer={same => onAnswer(x, same)} />
                : x.act === "choose" ? <button type="button" data-testid="qbo-choose" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(false)} onClick={onChoose}>Choose an account</button>
                : <button type="button" data-testid="qbo-changed-update" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(true)} onClick={() => setOpen(x)}>Update QuickBooks</button>)}<OpenIn href={x.link} /></>}
          </div>
        </div>))}
      {open && <UpdateGift gift={open} btn={btn} onClose={() => setOpen(null)} onDone={s => { setOpen(null); onDone(s); }} />}
    </div>);
}
