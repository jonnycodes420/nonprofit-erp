// components/profile/ContactMarksDialog.jsx · FIX-123. THE FIVE DO-NOT MARKS, CHANGED IN ONE PLACE.
//
// Opened by Change on the profile's Contact tab. Save sends only the boxes that changed (server/donors/contactMarks.js). Somebody
// who unsubscribed has the email box ticked and locked, and one button: they asked to get email again. That asks how they asked and
// which day, because it is their word and not ours (server/donors/emailAgain.js). Nothing here sends anything.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLive } from "../../lib/liveRead";
import { displayDate } from "../../../../shared/displayDate.js";
import DateInput from "../inputs/LazyDateInput";
import { Modal, T } from "../shared";

const ROWS = [
  ["doNotContact", "Do not contact at all", "No campaigns, journeys, calls or letters. Receipts for gifts still go."],
  ["doNotSolicit", "Do not ask for money", "Emails that ask for a gift leave them out. News and thank-yous still go."],
  ["doNotEmail", "Do not email", "No campaigns or other marketing email. Receipts still go."],
  ["doNotMail", "Do not send letters", "Left out of thank-you letters and mailing lists."],
  ["doNotCall", "Do not call", "Left out of call lists."],
];
const HOW = [["in_person", "In person"], ["phone", "By phone"], ["writing", "In writing"], ["form", "On a form"]];
const btn = { borderRadius: 9, padding: "0 18px", minHeight: 44, font: "inherit", fontSize: 14, fontWeight: 600, cursor: "pointer" };
const primary = { ...btn, background: T.greenDk, color: T.onFill, border: "none" };
const outlined = { ...btn, background: T.white, color: T.ink, border: "1.5px solid " + T.ink };
const small = { fontSize: 13.5, color: T.ink3, lineHeight: 1.5 };
const label = { display: "block", fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 6 };
const field = { border: "1px solid " + T.bg3, borderRadius: 9, padding: "0 12px", minHeight: 42, fontSize: 15, fontFamily: "inherit", color: T.ink, background: T.white, boxSizing: "border-box", width: "100%" };
const said = e => (e && (e.sentence || e.message)) || "That didn't save. Try again.";

function Problem({ children }) {
  return children ? <p role="alert" data-testid="dp-marks-error" style={{ margin: "14px 0 0", fontSize: 13.5, color: T.ink, lineHeight: 1.5, fontWeight: 600 }}>{children}</p> : null;
}

function EmailAgain({ id, first, email, today, onBack, onClose, onAllowed, reload }) {
  const [how, setHow] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [seen, setSeen] = useState(email.seen);   // the unsubscribe this box was opened on: a newer one is refused, and read first
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const allow = async () => {
    if (busy) return;
    if (!how) return setErr(`Say how ${first} asked.`);
    if (!day) return setErr(`Say which day ${first} asked.`);
    setBusy(true); setErr("");
    try { const r = await apiFetch(`/donors/${id}/email-again`, { method: "POST", body: JSON.stringify({ how, day, note, seen: seen || null }) }); onAllowed(r.sentence); }
    catch (e) {
      const now = await reload();   // they may have unsubscribed again while this was open
      if (now && now.email && now.email.seen !== seen) { setSeen(now.email.seen); setDay(""); }
      setErr(said(e)); setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} title={`Email ${first} again?`} width={500} dirty={!!(how || day || note)}
      footer={<><button type="button" data-testid="dp-again-back" style={outlined} onClick={onBack}>Back</button>
        <button type="button" data-testid="dp-again-allow" style={{ ...primary, opacity: busy ? .7 : 1 }} disabled={busy} onClick={allow}>{busy ? "Saving" : "Allow email again"}</button></>}>
      <div data-testid="dp-again-dialog" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ fontSize: 15, color: T.ink, lineHeight: 1.55 }}>
          {email.kind === "spamBefore" ? `${email.line}.` : `${first} unsubscribed${email.day ? ` on ${displayDate(email.day)}` : ""}.`} Only do this if {first} has asked for your email since then.
          {email.tool && <div data-testid="dp-again-tool" style={{ marginTop: 8 }}>They are still unsubscribed in {email.tool}. Change it there too.</div>}
        </div>
        <div role="group" aria-labelledby="dp-again-how">
          <span id="dp-again-how" style={label}>How did {first} ask?</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {HOW.map(([k, w]) => <button key={k} type="button" aria-pressed={how === k} data-testid={`dp-again-how-${k}`} onClick={() => { setHow(k); setErr(""); }}
              style={{ ...btn, padding: "0 14px", minHeight: 40, color: T.ink, background: how === k ? T.bg : T.white, border: how === k ? "2px solid " + T.gold500 : "1px solid " + T.bg3 }}>{w}</button>)}
          </div>
        </div>
        <div>
          <label style={label} htmlFor="dp-again-day">When</label>
          <DateInput id="dp-again-day" data-testid="dp-again-day" value={day} min={email.day || undefined} max={today} onChange={e => { setDay(e.target.value); setErr(""); }} style={{ ...field, width: 180 }} />
        </div>
        <div>
          <label style={label} htmlFor="dp-again-note">Anything to add</label>
          <input id="dp-again-note" data-testid="dp-again-note" type="text" maxLength={500} value={note} onChange={e => setNote(e.target.value)} style={field} />
          <div style={{ ...small, marginTop: 12 }}>This is kept on {first}'s timeline with your name. Nothing is sent now.</div>
          <Problem>{err}</Problem>
        </div>
      </div>
    </Modal>
  );
}

export function ContactMarksDialog({ donor, onClose, onSaved }) {
  const [at, setAt] = useState(null);     // what the server says: { first, marks, email, today }
  const [ticks, setTicks] = useState({});  // only the boxes pressed here
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = () => apiFetch(`/donors/${donor.id}/contact-marks`).then(r => { setAt(r); setErr(""); return r; }).catch(e => setErr(said(e)));
  useEffect(() => { load(); }, [donor.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive("profile.contact-marks", ["person"], () => { if (!busy) load(); });

  const first = (at && at.first) || (donor.name || "").trim().split(/\s+/)[0] || "they";
  const email = (at && at.email) || {};
  const changed = at ? Object.fromEntries(Object.entries(ticks).filter(([k, v]) => at.marks[k] !== v)) : {};
  const n = Object.keys(changed).length;
  const save = async () => {
    if (busy || !at) return;
    if (!n) return onClose();
    setBusy(true); setErr("");
    try { const r = await apiFetch(`/donors/${donor.id}/contact-marks`, { method: "PUT", body: JSON.stringify({ marks: changed }) }); onSaved(r.sentence); }
    catch (e) { await load(); setErr(said(e)); setBusy(false); }   // an unsubscribe may have come in while this was open
  };
  // Boxes ticked before "asked to get email again" are still waiting for Save.
  const allowed = async sentence => { if (!n) return onSaved(sentence); setAsking(false); await load(); };

  if (asking) return <EmailAgain key="again" id={donor.id} first={first} email={email} today={at.today} onBack={() => setAsking(false)} onClose={onClose} onAllowed={allowed} reload={load} />;
  return (
    <Modal key="marks" onClose={onClose} title={`How ${first} wants to be contacted`} width={520} dirty={n > 0}
      footer={<><button type="button" data-testid="dp-marks-cancel" style={outlined} onClick={onClose}>Cancel</button>
        <button type="button" data-testid="dp-marks-save" style={{ ...primary, opacity: busy || !at ? .7 : 1 }} disabled={busy} onClick={save}>{busy ? "Saving" : "Save"}</button></>}>
      <div data-testid="dp-marks-dialog" style={{ paddingTop: 8 }}>
        {!at && !err && <div style={small}>Loading</div>}
        {at && ROWS.map(([key, title, sentence], i) => {
          const isEmail = key === "doNotEmail", locked = isEmail && email.locked;
          return <div key={key} style={{ borderTop: i ? "1px solid " + T.bg3 : "none", padding: i ? "14px 0" : "0 0 14px" }}>
            <label style={{ display: "flex", gap: 13, alignItems: "flex-start", cursor: locked ? "default" : "pointer" }}>
              <input type="checkbox" data-testid={`dp-mark-${key}`} disabled={locked || busy} checked={locked || (ticks[key] === undefined ? at.marks[key] : ticks[key])}
                onChange={e => { const v = e.target.checked; setTicks(t => ({ ...t, [key]: v })); }} style={{ width: 20, height: 20, margin: "1px 0 0", flexShrink: 0, accentColor: T.greenDk }} />
              <span><span style={{ display: "block", fontSize: 15.5, fontWeight: 600, color: T.ink, lineHeight: 1.4 }}>{title}</span>
                <span style={{ ...small, display: "block", marginTop: 1 }}>{sentence}</span></span>
            </label>
            {isEmail && <div style={{ marginLeft: 33 }}>
              {!locked && at.marks.doNotEmail && email.line && <div data-testid="dp-marks-who" style={{ ...small, marginTop: 4 }}>{email.line}.</div>}
              {locked && <div data-testid="dp-marks-locked" style={{ marginTop: 8, background: T.bg, borderLeft: "3px solid " + T.gold500, borderRadius: 9, padding: "11px 14px", fontSize: 14, color: T.ink, lineHeight: 1.5 }}>
                {email.line}.
                {email.canAsk && <div><button type="button" data-testid="dp-marks-asked" style={{ ...outlined, fontSize: 13.5, minHeight: 38, padding: "4px 13px", marginTop: 9 }} onClick={() => { if (busy) return; setErr(""); setAsking(true); }}>{first} asked to get email again</button></div>}
              </div>}
              {email.bounced && <div data-testid="dp-marks-bounced" style={{ ...small, marginTop: 6 }}>Email to this address came back. Fix it in Data health, under emails that bounced.</div>}
            </div>}
          </div>;
        })}
        <Problem>{err}</Problem>
      </div>
    </Modal>
  );
}
