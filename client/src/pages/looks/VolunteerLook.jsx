// client/src/pages/looks/VolunteerLook.jsx · DONOR-2. A VOLUNTEER SIGN-UP PAGE IN ONE OF THE FOUR LOOKS.
//
// Props: { look, data, orgSlug, pageSlug, signup, hasGroup, preview, onSelectLayer }
//   look      the public read's `look` (server/org/pageLook.js)
//   data      the public read's `data` (server/volunteers/volunteerPage.js
//             pageData): shifts with their spots, ages and three switches
//   signup    the page's volsignup block, if any (its heading and askPhone)
//   hasGroup  the page carries a group sign-up block
//   preview   true in the editor: the form draws but never posts
//   blocks    the page's block list; the ones this look doesn't draw itself show after the sign-up, by band(blocks, lede) (LookBlocks.jsx, FIX-299)
//
// Every number is the shift's own: "N of M spots open" is its capacity less
// the people confirmed on it, the same arithmetic Volunteers uses. A full
// shift offers its waiting list only while its waitlist switch is on; with it
// off the shift says Full and offers nothing, and the server refuses the same
// (signUp in routes/volunteerScheduling.js). The sign-up posts to the very
// same route as the Classic form (postVolunteerSignup).
import { useState } from "react";
import { useFault, focusHere } from "../../lib/formFault";   // FIX-298
import { LookShell, LookHero, LookFooter } from "./lookParts";
import { postVolunteerSignup, VolunteerProvider, asksFirst, whatToAsk, askedAnswers, AVAILABILITY } from "../../components/VolunteerBlocks";
import { Fragment } from "react";   // FIX-299
import { visibleSectionIds, isHidden, ownBlocks, bandAfter } from "../../../../shared/pageLayers.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function dayParts(iso) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(iso || ""))) return { num: "", word: "" };
  const t = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  return { num: String(t.getUTCDate()), word: t.toLocaleDateString("en-US", { weekday: "short", month: "short", timeZone: "UTC" }) };
}
function openWords(s) {
  if (s.needed == null) return { line: `${s.filled} signed up, room for everyone`, pct: null };
  const open = Math.max(0, s.needed - s.filled);
  return { line: `${open} of ${s.needed} ${s.needed === 1 ? "spot" : "spots"} open`, pct: s.needed ? Math.min(100, Math.round((s.filled / s.needed) * 100)) : 0 };
}
const canJoin = s => !s.full || s.waitlist !== false;

function ShiftRow({ s, chosen, onPick }) {
  const d = dayParts(s.date);
  const o = openWords(s);
  const which = `${s.oppName}, ${s.repeats ? `${s.repeats} ${s.timeWords}` : s.label}`;   // FIX-298: a row of buttons that each say which shift
  return (
    <div className={"lkp-shift" + (chosen ? " lkp-on" : "")} data-testid="volunteer-look-shift" data-slot={s.slotId} data-full={s.full ? "1" : undefined}>
      <div className="lkp-day">{d.num}<small>{d.word}</small></div>
      <div style={{ minWidth: 0 }}>
        <h3>{s.oppName}{s.minAge ? <span className="lkp-tag" data-testid="volunteer-look-age">Ages {s.minAge}+</span> : null}</h3>
        {s.description ? <p>{s.description}</p> : null}
        <p data-testid="volunteer-look-when">{s.repeats ? `${s.repeats} · ${s.timeWords}` : s.label}</p>
      </div>
      <div className="lkp-when">
        <div className="lkp-open" title="Places on the shift less the people already confirmed on it.">
          <span data-testid="volunteer-look-open">{s.full ? `All ${s.needed} ${s.needed === 1 ? "spot" : "spots"} taken` + (s.waitlist !== false && s.waitlisted ? `, ${s.waitlisted} on the waiting list` : "") : o.line}</span>
          {o.pct != null && <div className="lk-bar"><b style={{ width: o.pct + "%" }} /></div>}
        </div>
        {!s.full
          ? <button type="button" className="lkp-signbtn" data-testid="volunteer-look-signup" aria-label={`${chosen ? "Chosen" : "Sign up"}, ${which}`} onClick={() => onPick(s.slotId)}>{chosen ? "Chosen" : "Sign up"}</button>
          : s.waitlist !== false
            ? <button type="button" className="lkp-signbtn lkp-wait" data-testid="volunteer-look-waitlist" aria-label={`Join waitlist, ${which}`} onClick={() => onPick(s.slotId)}>Join waitlist</button>
            : <span className="lkp-full" data-testid="volunteer-look-full">Full</span>}
      </div>
    </div>
  );
}

function SignupPanel({ data, slot, setSlot, role, orgSlug, pageSlug, signup, hasGroup, preview }) {
  const [f, setF] = useState({ name: "", email: "", phone: "", website: "", isGroup: false, groupName: "", size: "", availability: [], interests: [], answers: {} });
  const [busy, setBusy] = useState(false);
  const fault = useFault();
  const [done, setDone] = useState(null);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const toggle = (k, v) => setF(x => ({ ...x, [k]: x[k].includes(v) ? x[k].filter(y => y !== v) : [...x[k], v] }));
  // FIX-320: what the plain page asks. With no sign-up block there is nothing set up to ask.
  const asked = whatToAsk(signup || { askAvailability: false, askInterests: false }, data);
  const shifts = (data.shifts || []).filter(canJoin);
  const askMobile = !!(slot && slot.textReminder);
  const asks = asksFirst(slot ? (data.opportunities || []).find(o => o.id === slot.opportunityId) : role);   // FIX-299: said before they sign up, not after

  async function submit(e) {
    e.preventDefault();
    if (preview || busy) return;
    fault.say("");
    if (!f.name.trim() || !EMAIL_RE.test(f.email.trim())) { fault.say("Please give your name and an email address.", f.name.trim() ? "email" : "name"); return; }
    if (f.isGroup && !f.groupName.trim()) { fault.say("Please give your group's name.", "group"); return; }
    setBusy(true);
    try {
      const body = {
        name: f.name.trim(), email: f.email.trim(), phone: askMobile ? f.phone.trim() : "",
        ...askedAnswers(asked, f, role && !slot ? role.name : null), slotId: slot ? slot.slotId : "", website: f.website,
        ...(f.isGroup ? { group: { name: f.groupName.trim(), kind: "other", size: Math.max(1, parseInt(f.size, 10) || 1) } } : {}),
      };
      const { ok, j } = await postVolunteerSignup(orgSlug, pageSlug, body);
      if (!ok) fault.say(j.message); else setDone(j);
    } catch {
      fault.say("We could not reach the sign-up. Please check your connection and try again.");
    }
    setBusy(false);
  }

  if (done) {
    return (
      <div className="lkp-panel" data-testid="volunteer-look-done" role="status" tabIndex={-1} ref={focusHere}>
        <h3>Thank you.</h3>
        <p style={{ lineHeight: 1.6 }}>{done.message || "You are signed up."}</p>
        {done.link && <p className="lk-fine" style={{ textAlign: "left" }}>Your shifts, in one place: <a href={done.link} style={{ color: "var(--lk-text)", fontWeight: 700 }}>open your volunteer page</a>. Keep the link; it works for thirty days.</p>}
      </div>
    );
  }
  return (
    <form className="lkp-panel" onSubmit={submit} noValidate data-testid="volunteer-look-form">
      <h3>{(signup && signup.heading) || "Sign up to help"}</h3>
      <label className="lk-field">Shift
        <select value={slot ? slot.slotId : ""} onChange={e => setSlot(e.target.value)} data-testid="volunteer-look-shift-select">
          <option value="">No particular shift yet, keep me posted</option>
          {shifts.map(s => <option key={s.slotId} value={s.slotId}>{s.label}, {s.oppName}{s.full ? " (waiting list)" : ""}</option>)}
        </select>
      </label>
      <label className="lk-field">Your name<input autoComplete="name" {...fault.box("name")} value={f.name} onChange={e => set("name", e.target.value)} /></label>
      <label className="lk-field">Email<input type="email" autoComplete="email" {...fault.box("email")} value={f.email} onChange={e => set("email", e.target.value)} /></label>
      {askMobile && (
        <label className="lk-field" data-testid="volunteer-look-mobile">Mobile, for shift reminders (optional)
          <input type="tel" autoComplete="tel" value={f.phone} onChange={e => set("phone", e.target.value)} /></label>)}
      {hasGroup && (
        <label className="lk-check"><input type="checkbox" checked={f.isGroup} onChange={e => set("isGroup", e.target.checked)} /><span>I am bringing a group</span></label>)}
      {hasGroup && f.isGroup && (
        <div className="lkp-fields">
          <label className="lk-field">Group name<input {...fault.box("group")} value={f.groupName} onChange={e => set("groupName", e.target.value)} /></label>
          <label className="lk-field">How many people<input inputMode="numeric" value={f.size} onChange={e => set("size", e.target.value.replace(/[^0-9]/g, ""))} /></label>
        </div>)}
      {asked.availability && <fieldset className="lk-asks" data-testid="volunteer-look-availability" style={{ border: 0, padding: 0, margin: "0 0 10px" }}>
        <legend style={{ fontWeight: 700, fontSize: ".95rem", marginBottom: 6, padding: 0 }}>When can you usually help?</legend>
        {AVAILABILITY.map(a => <label key={a} className="lk-check"><input type="checkbox" checked={f.availability.includes(a)} onChange={() => toggle("availability", a)} /><span>{a}</span></label>)}
      </fieldset>}
      {asked.interests && <fieldset className="lk-asks" data-testid="volunteer-look-interests" style={{ border: 0, padding: 0, margin: "0 0 10px" }}>
        <legend style={{ fontWeight: 700, fontSize: ".95rem", marginBottom: 6, padding: 0 }}>What would you like to help with?</legend>
        {(data.opportunities || []).map(o => <label key={o.id} className="lk-check"><input type="checkbox" checked={f.interests.includes(o.name)} onChange={() => toggle("interests", o.name)} /><span>{o.name}</span></label>)}
      </fieldset>}
      {asked.questions.map(q => <label key={q} className="lk-field">{q}<input value={f.answers[q] || ""} onChange={e => set("answers", { ...f.answers, [q]: e.target.value })} /></label>)}
      {slot && slot.minAge ? <div className="lk-fine" style={{ textAlign: "left" }}>This shift is for ages {slot.minAge} and up.</div> : null}
      {role && !slot ? <div className="lk-fine" style={{ textAlign: "left" }} data-testid="volunteer-look-for">You are signing up for {role.name}.</div> : null}
      {asks ? <div className="lk-fine" style={{ textAlign: "left" }} data-testid="volunteer-look-asks">{asks}</div> : null}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website}
        onChange={e => set("website", e.target.value)} style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} />
      {fault.words && <div {...fault.alert} style={{ fontSize: ".9rem", color: "var(--lk-text)", border: "1px solid var(--lk-acc)", borderRadius: 10, padding: "10px 12px" }}>{fault.words}</div>}
      <button type="submit" className="lk-btn lk-block" disabled={busy || preview} title={preview ? "The form takes sign-ups once the page is published" : undefined} data-testid="volunteer-look-submit">
        {busy ? "Signing you up…" : slot && slot.full ? "Join the waiting list" : f.isGroup ? "Sign up our group" : "Sign me up"}
      </button>
      <div className="lk-fine">{preview ? "This is a preview. The form takes sign-ups once the page is published." : "No account needed. We email you a link to your own page with your shifts."}</div>
    </form>
  );
}

export default function VolunteerLook({ look, data = {}, orgSlug, pageSlug, signup, hasGroup = false, preview = false, onSelectLayer, blocks, band }) {
  const layers = look.layers || null;
  const [slotId, setSlotId] = useState("");
  const shifts = Array.isArray(data.shifts) ? data.shifts : [];
  const slot = shifts.find(s => s.slotId === slotId) || null;
  // FIX-299: Sign up on a role's card shows that role's shifts, and the sign-up says which role it is for.
  const [roleId, setRoleId] = useState(null);
  const role = (data.opportunities || []).find(o => o.id === roleId) || null;
  const shownShifts = role ? shifts.filter(s => s.opportunityId === roleId) : shifts;
  const pickRole = id => {
    const its = shifts.filter(s => s.opportunityId === id), open = its.filter(canJoin);
    setRoleId(id); setSlotId(open.length === 1 ? open[0].slotId : "");
    const el = document.getElementById(its.length ? "lkp-shifts" : "lkp-signup");
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pick = id => {
    setSlotId(id);
    const el = typeof document !== "undefined" ? document.getElementById("lkp-signup") : null;
    if (el && el.scrollIntoView && typeof window !== "undefined" && window.innerWidth < 880) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const order = visibleSectionIds("volunteer", { look: look.key, layers });
  let drewBody = false;
  const body = () => {
    if (drewBody) return null;
    drewBody = true;
    return (
      <section key="body" className="lkp-sec">
        <div className="lk-in lkp-vgrid">
          {order.includes("shifts") ? (
            <div id="lkp-shifts" data-layer="shifts">
              <h2 className="lkp-h2">Pick a shift</h2>
              {role ? <p data-testid="volunteer-look-role" style={{ marginBottom: 12 }}>Showing shifts for {role.name}. <button type="button" className="lkp-every" onClick={() => setRoleId(null)}>Show every shift</button></p> : null}
              {shownShifts.length === 0
                ? <p data-testid="volunteer-look-noshifts">No upcoming shifts right now. Sign up and we will be in touch when the next ones are set.</p>
                : <div className="lkp-shifts">{shownShifts.map(s => <ShiftRow key={s.slotId} s={s} chosen={s.slotId === slotId} onPick={pick} />)}</div>}
            </div>) : <div />}
          {order.includes("signup") ? (
            <div id="lkp-signup" data-layer="signup">
              <SignupPanel data={data} slot={slot} setSlot={setSlotId} role={role} orgSlug={orgSlug} pageSlug={pageSlug} signup={signup} hasGroup={hasGroup} preview={preview} />
            </div>) : null}
        </div>
      </section>
    );
  };
  const sections = {
    hero: () => (
      <section key="hero" data-layer="hero">
        <LookHero look={look} layers={layers} eyebrow="Volunteer" fallback="Volunteer with us" />
      </section>),
    shifts: body, signup: body,
    footer: () => <LookFooter key="footer" look={look} layers={layers} />,
  };
  const onClickCapture = preview && onSelectLayer ? e => {
    const el = e.target && e.target.closest ? e.target.closest("[data-layer]") : null;
    if (el) onSelectLayer(el.getAttribute("data-layer"));
  } : undefined;
  return (
    <LookShell look={look} kind="volunteer" onClickCapture={onClickCapture}>
      {order.map(id => <Fragment key={id}>{sections[id] ? sections[id]() : null}{band && id === bandAfter("volunteer", order) ? (
        <VolunteerProvider data={data} orgSlug={orgSlug} pageSlug={pageSlug} preview={preview} onRole={pickRole}>
          {band(ownBlocks("volunteer", blocks), isHidden(layers, "hero.lede") ? "" : look.lede)}
        </VolunteerProvider>) : null}</Fragment>)}
    </LookShell>
  );
}
