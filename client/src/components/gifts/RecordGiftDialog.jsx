// RecordGiftDialog.jsx · GIFTS-1. RECORD A GIFT FROM WHERE YOU ARE.
//
// The event page's "Record a gift" (the attendee menu prefills the person and
// the event; the page's own button prefills only the event), a grant's
// "Record a payment received" (the funder and the award pledge fixed), and
// QUICKADD-1's "Record a gift" on Donors. Every one saves through POST
// /donors/:id/gifts, the gift form's own route, so the gift is recorded,
// receipted, put on the ledger and waiting for its deposit exactly as one typed
// on the profile. Nothing here counts anything: the event's Raised, the
// attendee's row and the grant's Received re-read.
//
// QUICKADD-1 (a beta customer, six Good Giving Challenge donors):
//   · the person search ends with "+ New person: 'Maria Lopez'", which opens
//     first name, last name, email, phone and address; Save adds the person
//     and the gift in one write (POST /gifts/new-person), and a name already
//     on file asks "Maria Lopez is already on file. Use that record?";
//   · Campaign, Appeal and Fundraiser / giving page, each searched, Campaign
//     and Appeal made inline;
//   · Save and add another, with the date, method, fund, campaign, appeal and
//     fundraiser carried as "Same as last" (lib/stickyGift.js).
import { savedWords } from "../../../../shared/savedGiftWords.js";   // FIX-251
import { ANON_PROMISE } from "../../../../shared/anonymousWords.js";   // SAFE-3 item 3
import { useEffect, useRef, useState } from "react";
import { useCursorTo } from "../../lib/cursorTo";
import FieldMsg from "../inputs/FieldMsg";
import { useRequired } from "../../lib/required";   // NUMBERS-11 item 5
import { apiFetch } from "../../api";
import { track } from "../../lib/analyticsDoor";   // ANALYTICS-1
import { T, Modal, fmtFull } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { orgTodayCivil } from "../../lib/orgToday";
import { peopleNamed } from "../../lib/people";
import { lastGift, rememberGift } from "../../lib/stickyGift";
import FromPerson from "./FromPerson";   // FLOWS-7: the Donors list's person search, on the page
import EventField from "./EventField";
import FundField, { emptyFund, fundBody, fundLinesProblem } from "./FundField";
import AttributionField from "./AttributionField";
import NewPersonFields, { splitName, personName } from "./NewPersonFields";
import SameAsLast from "./SameAsLast";
import { saySaved, savedFrom } from "./SavedGift";   // FIX-103: the page says the gift is saved, once this closes
import TributeFields, { tributeBody } from "./TributeFields";   // THANKS-1 item 5: the full form's tribute, here too
import DateInput from "../inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown

const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", color: T.ink, fontSize: 13, outline: "none", fontFamily: "inherit", boxSizing: "border-box", width: "100%" };
const lbl = { fontSize: 11.5, fontWeight: 700, color: T.ink3, marginBottom: 4, display: "block" };
const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: primary ? "none" : "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
import { methodChoices, methodValue, NOT_SET } from "../../../../shared/giftMethods.js";   // GIFTS-3: one list of methods
import { giftAmountProblem } from "../../lib/amountCheck";   // INPUT-1
import { sendAsking } from "../../lib/farOutside";   // IMPORT-11; SAFE-5: far outside the pattern, or already on file, asks first
import { askConfirm } from "../ConfirmDialog";
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";

// The form's starting values: today, Check, the org's default fund, nothing
// attributed; or, when `carry`, what the last gift said (and which fields those were).
function startForm(eventId, carry) {
  const base = { amount: "", date: orgTodayCivil(), method: "Check", fund: emptyFund(), campaign: null, appeal: null, page: null, eventId: eventId || "" };
  if (!carry) return { f: base, same: {} };
  const last = lastGift(), same = {}, f = { ...base };
  for (const k of ["date", "method", "fund", "campaign", "appeal", "page"]) if (last[k] != null && last[k] !== "") { f[k] = last[k]; same[k] = true; }
  return { f, same };
}

// person: { id, name } or null (then she types a name on file, or a new one);
// eventId: the event, or "" for none; pledgeId: the pledge this pays (a grant's
// award); title: the dialog's name. `carry` starts from the last gift's values
// (Donors passes it; an event's or a grant's dialog starts clean).
export default function RecordGiftDialog({ person = null, eventId = "", pledgeId = null, title = "Record a gift", fixedPerson = false, onClose, onSaved, testid = "record-gift", carry = false }) {
  const [who, setWho] = useState(person ? person.name : "");
  const [picked, setPicked] = useState(person);   // FLOWS-7: the person chosen from the matches
  const marked = useRef(null);   // FIX-192: somebody marked in the matches and not chosen
  const [{ f, same }, setForm] = useState(() => startForm(eventId, carry));
  // FIX-92: what the last Save said goes as soon as the form is changed (the amount fixed, the person picked).
  const setF = patch => { setErr(""); setForm(s => ({ f: { ...s.f, ...patch }, same: Object.fromEntries(Object.entries(s.same).filter(([k]) => !(k in patch))) })); };
  const [np, setNp] = useState(null);          // the new person's fields, or null
  const [dup, setDup] = useState(null);        // { sentence, matches } from a 409
  const [saved, setSaved] = useState("");      // "Saved $60 from Kit Ravensworth." after Save and add another
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const req = useRequired();   // NUMBERS-11 item 5
  const idem = useRef(null);
  // FIX-103: what was saved here, said once this window is gone, whichever way she leaves it (Save, Done, the ×, Escape).
  const savedHere = useRef([]);
  useEffect(() => () => { saySaved(savedHere.current); savedHere.current = []; }, []);
  const newPersonOk = !fixedPerson;
  // FIX-192: the cursor goes where the next thing is typed.
  const cursorTo = useCursorTo(), fromBox = useRef(null), box = useRef(null);
  const part = k => () => box.current && box.current.querySelector(`[data-testid="${testid}-${k}"]`);
  const [tribOpen, setTribOpen] = useState(false);
  const typedAs = k => t => setForm(s => ({ ...s, f: { ...s.f, typed: { ...(s.f.typed || {}), [k]: t } } }));
  const pickAs = k => v => { setErr(""); setForm(s => ({ ...s, f: { ...s.f, [k]: v, typed: { ...(s.f.typed || {}), [k]: "" } } })); };

  const giftBody = () => ({
    amount: f.amount, date: f.date, type: "cash", payment_method: methodValue(f.method), ...fundBody(f.fund), anonymous: !!f.anonymous,
    campaignId: (!pledgeId && f.campaign && f.campaign.id) || undefined,
    appealId: (f.appeal && f.appeal.id) || undefined,
    givingPageId: (f.page && f.page.givingPageId) || undefined, peerFundraiserId: (f.page && f.page.peerFundraiserId) || undefined,
    eventId: f.eventId || undefined, pledgeId: pledgeId || undefined, idempotencyKey: idem.current, ...tributeBody(f),
  });

  const done = (r, p, another) => {
    idem.current = null;
    rememberGift(f);
    track("gift_recorded", { via: eventId ? "event" : pledgeId ? "pledge" : "dialog", new_person: !!np, tribute: !!f.tribType, split_funds: Array.isArray(f.fund) && f.fund.length > 1 });
    savedHere.current.push(savedFrom(r, p));
    onSaved && onSaved(r, p);
    if (!another) { onClose(); return; }
    setSaved(r && r.savedOn ? savedWords(`Saved ${fmtFull(Number(f.amount) || 0)}`, { ...r.savedOn, was: r.savedOn.was || p.name }) : `Saved ${fmtFull(Number(f.amount) || 0)} from ${p.name}.`);   // FIX-251
    setWho(""); setPicked(null); setNp(null); setDup(null); setTribOpen(false);
    setForm(startForm(eventId, true)); cursorTo(() => fromBox.current);
  };

  // `pressed` is the button she pressed. Nothing saved (refused, or "Go back") puts the cursor back on it.
  const save = async (another, pressed, answer = null) => {
    const notSaved = () => cursorTo(() => pressed);
    if (!amountsOk(f.amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr(""); setSaved("");
    // NUMBERS-11 item 5: an amount problem is said beside Amount, with the cursor put there.
    const amountMsg = giftAmountProblem(f.amount) || (!(Number(f.amount) > 0) ? "Type the amount." : "");
    // SAFE-6 item 1: a blank date (the box cleared, or a date it could not read) is said beside Date. It was sent, the
    // server refused the date before it asked about the amount, and the fleet's $750,000 was never asked about.
    if (!req.check([["amount", !amountMsg, amountMsg], ["date", /^\d{4}-\d{2}-\d{2}$/.test(f.date || ""), "Type the date."]])) return;
    // GIFTS-3 item 2: text typed into a picker and never picked is not saved, and not dropped either.
    const unpicked = Object.entries(f.typed || {}).find(([k, t]) => t && !f[k]);
    if (unpicked) { setErr(`You typed '${unpicked[1]}' for the ${{ page: "fundraiser or giving page", trib: "person the tribute honors" }[unpicked[0]] || unpicked[0]} but did not pick one. Pick it from the list, or clear the box.`); return; }
    const fundProblem = fundLinesProblem(f.amount, f.fund);
    if (fundProblem) { setErr(fundProblem); return; }
    if (f.tribType && !f.trib) { setErr("Pick who the tribute honors, or choose Not a tribute gift."); return; }
    if (np && !personName(np)) { setErr("Type the new person's first or last name."); return; }
    let p = null;
    if (!np) {
      // FIX-192: never a guess. The marked person when that is the name typed, or the only person of that name; else she chooses.
      const m = marked.current, name = who.trim(), chosen = picked && who === picked.name;
      if (!chosen && m && m.name.trim().toLowerCase() !== name.toLowerCase()) { setErr(`${m.name} is marked, not chosen. Choose who this gift is from in the list${newPersonOk ? ", or add a new person" : ""}.`); return; }
      const named = chosen ? [picked] : m ? [m] : await peopleNamed(name, 2).catch(() => []);
      if (named.length > 1) { setErr(`There is more than one ${named[0].name} on file. Choose which one in the list under From.`); return; }
      p = named[0] || null;
      if (!p) { setErr(`${who.trim() || "That name"} is not on file. Choose someone from your records${newPersonOk ? ", or add them as a new person" : ""}.`); return; }
    }
    setBusy(true);
    if (!idem.current) idem.current = crypto.randomUUID();
    try {
      if (np) {
        // QUICKADD-1: the person and the gift in one write. `answer` is her
        // reply to "already on file": { useExistingId } or { confirmNew }.
        const r = await sendAsking(a => apiFetch("/gifts/new-person", { method: "POST", body: JSON.stringify({ person: np, ...giftBody(), askIfOnFile: true, ...(answer || {}), ...a }) }), askConfirm);
        if (!r) { setBusy(false); notSaved(); return; }   // "Go back": nothing saved, the form as she left it
        const d = r && r.donor;
        done(r, { id: d ? d.id : (r.person && r.person.id), name: d ? d.name : personName(np) }, another);
      } else {
        // IMPORT-11 + SAFE-5: a gift far outside the pattern, or one already on file, asks first, in the server's words
        const r = await sendAsking(a => apiFetch(`/donors/${p.id}/gifts`, { method: "POST", body: JSON.stringify({ ...giftBody(), askIfOnFile: true, ...a }) }), askConfirm);
        if (!r) { setBusy(false); notSaved(); return; }
        done(r, p, another);
      }
    } catch (e) {
      const b = (e && e.body) || e || {};
      if (b.code === "possible_duplicate" || b.error === "possible_duplicate") setDup({ sentence: b.sentence, matches: b.matches || [], another });
      else setErr(errorMessage(e, "The gift could not be saved."));
      notSaved();
    }
    setBusy(false);
  };

  return (
    <Modal onClose={onClose} width={520} ariaLabel={title}>
      <div ref={box} data-testid={testid} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: T.ink }}>{title}</div>
        {saved && <div role="status" data-testid={testid + "-saved"} style={{ fontSize: 12.5, color: T.greenText, fontWeight: 700 }}>{saved}</div>}
        {np ? <NewPersonFields value={np} onChange={v => { setNp(v); setDup(null); setErr(""); }} testid={testid + "-np"} onCancel={() => { setNp(null); setDup(null); }} />
          : <div><span style={lbl}>From</span>
            {fixedPerson ? <div data-testid={testid + "-who"} style={{ fontSize: 14, color: T.ink, fontWeight: 700 }}>{who}</div>
              : <FromPerson value={who} chosen={picked} onType={t => { setWho(t); setPicked(null); setErr(""); }} onMark={x => { marked.current = x; }} onChoose={x => { setPicked(x); setWho(x.name); setErr(""); cursorTo(part("amount")); }} boxRef={fromBox}
                  onNew={t => { setNp(splitName(t)); setErr(""); cursorTo(part("np-first")); }} newPersonOk={newPersonOk} inputStyle={inp} testid={testid} />}
          </div>}
        {dup && (
          <div data-testid={testid + "-dup"} role="alert" style={{ border: "1px solid " + T.gold300, background: T.gold50, borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontSize: 13, color: T.ink }}>{dup.sentence}</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {dup.matches[0] && <button type="button" style={btn(true)} data-testid={testid + "-dup-use"} disabled={busy}
                onClick={e => save(dup.another, e.currentTarget, { useExistingId: dup.matches[0].id })}>Use {dup.matches[0].name}</button>}
              <button type="button" style={btn(false)} data-testid={testid + "-dup-new"} disabled={busy}
                onClick={e => save(dup.another, e.currentTarget, { confirmNew: true })}>No, add a new person</button>
            </div>
          </div>)}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <label><span style={lbl}>Amount ($)</span>
            <AmountInput value={f.amount} onChange={e => setF({ amount: e.target.value })} data-testid={testid + "-amount"} style={inp} autoFocus {...req.field("amount")} /><FieldMsg {...req.msg("amount")} /></label>
          <label><span style={lbl}>Date</span>
            <DateInput value={f.date} onChange={e => { setF({ date: e.target.value }); if (e.target.value) req.clear("date"); }} data-testid={testid + "-date"} style={inp}
              aria-invalid={req.field("date")["aria-invalid"]} aria-describedby={req.field("date")["aria-describedby"]} /><FieldMsg {...req.msg("date")} /></label>
          <label><span style={lbl}>Method</span>
            <select value={f.method} onChange={e => setF({ method: e.target.value })} data-testid={testid + "-method"} style={inp}>
              <option value="">{NOT_SET}</option>
              {methodChoices(f.method).map(m => <option key={m} value={m}>{m}</option>)}
            </select></label>
        </div>
        <SameAsLast carried={{ date: same.date && f.date, method: same.method && f.method, fund: same.fund && f.fund }} testid={testid}
          onClear={k => setF({ [k]: k === "date" ? orgTodayCivil() : k === "method" ? "Check" : emptyFund() })} />
        <FundField value={f.fund} amount={f.amount} onChange={v => setF({ fund: v })} testid={testid + "-fund"} />
        {!pledgeId && <AttributionField kind="campaign" value={f.campaign} sticky={!!same.campaign} date={f.date} testid={testid + "-campaign"} onChange={v => setF({ campaign: v })} onTyped={t => setForm(s => ({ ...s, f: { ...s.f, typed: { ...(s.f.typed || {}), campaign: t } } }))} />}
        <AttributionField kind="appeal" value={f.appeal} sticky={!!same.appeal} campaignId={f.campaign && f.campaign.id} testid={testid + "-appeal"} onChange={v => setF({ appeal: v })} onTyped={t => setForm(s => ({ ...s, f: { ...s.f, typed: { ...(s.f.typed || {}), appeal: t } } }))} />
        <AttributionField kind="page" value={f.page} sticky={!!same.page} testid={testid + "-page"} onChange={v => setF({ page: v })} onTyped={t => setForm(s => ({ ...s, f: { ...s.f, typed: { ...(s.f.typed || {}), page: t } } }))} />
        {!pledgeId && <label><span style={lbl}>Event</span>
          <EventField value={f.eventId} onChange={id => setF({ eventId: id })} testid={testid + "-event"} /></label>}
        {tribOpen || f.tribType
          ? <div data-testid={testid + "-tribute"} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <TributeFields form={f} set={setF} pickPerson={pickAs} typed={typedAs} inp={inp} testid={testid + "-trib"} /></div>
          : <button type="button" onClick={() => setTribOpen(true)} data-testid={testid + "-tribute-toggle"}
              style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 12.5, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>In honor or in memory of someone</button>}
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.ink }}>
          <input type="checkbox" checked={!!f.anonymous} onChange={e => setF({ anonymous: e.target.checked })} data-testid={testid + "-anonymous"} style={{ accentColor: T.greenLine }} />
          Anonymous
        </label>
        {f.anonymous && <div data-testid={testid + "-anonymous-says"} style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{ANON_PROMISE /* SAFE-3 item 3 */}</div>}
        {/* THANKS-1 item 5 (LEDGER-3): a gift recorded by hand posts at once; imports wait to post */}
        <div data-testid={testid + "-posts"} style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>Saved here, the gift goes on the books at once, to its fund. Imported gifts wait on Finance under Waiting to post.</div>
        {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" style={btn(false)} onClick={onClose}>{saved ? "Done" : "Cancel"}</button>
          {!fixedPerson && <button type="button" style={btn(false)} onClick={e => save(true, e.currentTarget)} disabled={busy} data-testid={testid + "-save-another"}>Save and add another</button>}
          <button type="button" style={btn(true)} onClick={e => save(false, e.currentTarget)} disabled={busy} data-testid={testid + "-save"}>{busy ? "Saving…" : "Save the gift"}</button>
        </div>
      </div>
    </Modal>
  );
}
