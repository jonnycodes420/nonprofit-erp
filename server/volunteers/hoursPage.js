// server/volunteers/hoursPage.js · DONOR-2. A VOLUNTEER LOGS THEIR HOURS, ON THEIR PHONE, IN THE ORG'S LOOK.
//
// GET /volunteer/log?token= (the link in their email; routes/volunteer.js keeps
// the token and the write). The mockup is
// _briefs/DONOR-1-mockups/library/volunteer-hours-phone.png: the org's mark and
// "Volunteer hours"; a photo card that greets them by first name and thanks them
// for the day of their last shift; Log a shift (which shift, 2, 3, 3.5 hours or
// another number, a note); and their hours this year, how many shifts, and the
// next one.
//
// The rules it keeps:
//   · it reads and writes nothing on GET or HEAD; the one write is the POST,
//     through insertShift exactly as before (routes/volunteer.js);
//   · "this year" is the org's own calendar year in its own time zone, and an
//     hour counts once its day has come (shared/numbers/served.js), the rule
//     every other volunteer total uses;
//   · the look is the org's volunteer page's look, else Evening;
//   · it works with no script: the chips are radio buttons and the shift is a select.
"use strict";
const LH = require("../public/lookHtml");
const SERVED_RULE = require("../../shared/numbers/served");

const CHIPS = ["2", "3", "3.5"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayOf = d => { const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
const weekday = d => WEEKDAY[dayOf(d).getUTCDay()];
const dayWords = d => { const x = dayOf(d); return `${WEEKDAY[x.getUTCDay()]} ${MONTH[x.getUTCMonth()]} ${x.getUTCDate()}`; };
const clock = t => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || "")); if (!m) return "";
  const h = +m[1], mm = m[2], ap = h >= 12 ? "pm" : "am", h12 = h % 12 || 12;
  return mm === "00" ? `${h12} ${ap}` : `${h12}:${mm} ${ap}`;
};
const hoursWords = n => { const r = Math.round(n * 100) / 100; return `${r} hour${r === 1 ? "" : "s"}`; };
// Two months back is plenty for "which shift was this"; older shifts are typed as a date.
const RECENT_DAYS = 60;

// Everything the page shows, read in one place. Reads only.
async function hoursFacts(ctx, orgId, personId) {
  const { query, orgToday, orgTz } = ctx;
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const from = new Date(dayOf(today).getTime() - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
  const person = await require("../donors/peopleByIds").personAbout(query, orgId, personId);   // Core's read of the person
  if (!person) return null;
  const recent = await query(
    `SELECT s.id, s.date, s.start_time, s.end_time, COALESCE(NULLIF(s.name,''), o.name) AS what, s.venue, s.opportunity_id
       FROM volunteer_signups g JOIN volunteer_slots s ON s.id = g.slot_id AND s.org_id = g.org_id
       LEFT JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
      WHERE g.org_id=? AND g.person_id=? AND g.status='confirmed' AND g.cancelled_at IS NULL AND s.cancelled_at IS NULL
        AND s.date <= ? AND s.date >= ?
      ORDER BY s.date DESC, s.start_time DESC NULLS LAST LIMIT 12`, [orgId, personId, today, from]);
  const [next] = await query(
    `SELECT s.date, s.start_time, s.end_time, COALESCE(NULLIF(s.name,''), o.name) AS what
       FROM volunteer_signups g JOIN volunteer_slots s ON s.id = g.slot_id AND s.org_id = g.org_id
       LEFT JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
      WHERE g.org_id=? AND g.person_id=? AND g.status='confirmed' AND g.cancelled_at IS NULL AND s.cancelled_at IS NULL AND s.date > ?
      ORDER BY s.date, s.start_time NULLS LAST LIMIT 1`, [orgId, personId, today]);
  // This year's served shifts, January 1 to today (the profile's "Hours in <year>" rule), added up in hundredths.
  const yearRows = await query(`SELECT hours FROM volunteer_shifts WHERE org_id=? AND person_id=? AND date >= ? AND ${SERVED_RULE.SERVED(null, today)}`,
    [orgId, personId, today.slice(0, 4) + "-01-01"]);
  const year = { hundredths: yearRows.reduce((n, r) => n + Math.round(Number(r.hours) * 100 || 0), 0), shifts: yearRows.length };
  const [last] = await query(`SELECT MAX(date) AS d FROM volunteer_shifts WHERE org_id=? AND person_id=? AND ${SERVED_RULE.SERVED(null, today)}`, [orgId, personId]);
  // The volunteer page's look and photo, from Money through the boot wiring (server/give/volunteerPageLook.js).
  const vp = ctx.volunteerPageLook ? await ctx.volunteerPageLook(orgId) : { look: null, photo: null };
  return {
    today, first: require("../../shared/spokenName.cjs").spokenFirst(person.name) || "there", recent, next: next || null,
    yearHundredths: year.hundredths, yearShifts: year.shifts,
    thanksDay: recent[0] ? recent[0].date : (last && last.d) || null,
    look: vp.look, photo: vp.photo,
  };
}

// Which shift the form names: one of their own recent sign-ups (checked
// again on the server, org and person), else the date they typed.
function shiftFromForm(body, facts) {
  const b = body || {};
  const pick = String(b.slot || "");
  const s = pick && pick !== "other" ? facts.recent.find(r => r.id === pick) : null;
  if (pick && pick !== "other" && !s) return { error: "That shift is not one of your recent ones. Choose another, or type the date." };
  const hours = b.hours === "other" || !b.hours ? String(b.hours_other || "") : String(b.hours);
  return {
    raw: { date: s ? String(s.date).slice(0, 10) : String(b.date || ""), hours, role: s ? s.what : "", note: b.note },
    opportunityId: s ? s.opportunity_id : null,
  };
}

const CSS = `
.vh{max-width:480px;margin:0 auto;padding:0 18px 36px}
.vh-top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 0}
.vh-top .lk-mark img{height:36px}
.vh-kicker{font-size:.8rem;letter-spacing:.02em;font-weight:600;color:var(--lk-muted);text-align:right}
.vh-hello{border-radius:22px;min-height:190px;display:flex;align-items:flex-end;margin:0 0 22px}
.vh-hello .vh-words{position:relative;padding:22px;width:100%}
.vh-hello h1{font-size:2rem;line-height:1.1;color:#fff}
.vh-hello p{color:rgba(255,255,255,.9);font-family:var(--lk-serif);font-style:italic;font-size:1.2rem;margin-top:4px}
.vh-hello.lk-nophoto h1{color:var(--lk-text)}
.vh-hello.lk-nophoto p{color:var(--lk-acc)}
.vh-card{padding:22px;margin:0 0 18px}
.vh-card h2{font-size:1.4rem;margin:0 0 16px}
.vh-field{margin:0 0 16px}
.vh-chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.vh-chips label{position:relative}
.vh-chips input{position:absolute;opacity:0;width:1px;height:1px}
.vh-chips span{display:flex;align-items:center;justify-content:center;min-height:48px;border:1px solid var(--lk-line);border-radius:12px;color:var(--lk-text);font-weight:600;cursor:pointer;background:var(--lk-bg)}
.vh-chips input:checked + span{background:var(--lk-act);color:var(--lk-act-text);border-color:var(--lk-act)}
.vh-chips input:focus-visible + span{outline:2px solid var(--lk-text);outline-offset:2px;box-shadow:0 0 0 2px var(--lk-bg)}
.vh-other{margin-top:8px}
.vh-stats{display:grid;grid-template-columns:1fr 1fr;gap:14px 18px}
.vh-big{font-family:var(--lk-serif);font-size:2.4rem;line-height:1;color:var(--lk-text)}
.vh-next{grid-column:1/-1;border-top:1px solid var(--lk-line);padding-top:14px}
.vh-next b{display:block;font-weight:500;color:var(--lk-text);margin-top:2px}
.vh-signed{text-align:center;margin-top:18px}
`;
// With a script, "Other" shows its number box and the date only when the shift is "another".
const SCRIPT = `(function(){var f=document.getElementById('vh-form');if(!f)return;var o=f.querySelector('.vh-other'),d=f.querySelector('.vh-date'),s=f.querySelector('select[name=slot]');
function sync(){var c=f.querySelector('input[name=hours]:checked');if(o)o.hidden=!(c&&c.value==='other');if(d&&s)d.hidden=s.value!=='other'}
f.addEventListener('change',sync);sync()})();`;

function slotWords(s) {
  const t = [clock(s.start_time), clock(s.end_time)].filter(Boolean).join(" to ");
  return `${dayWords(s.date)} · ${s.what || "Shift"}${t ? `, ${t}` : ""}`;
}

// inert: the editor's sandboxed preview: no script and no inline handler (lookHtml.js lookKit inert).
async function hoursPageHtml(ctx, { token, orgId, facts, note = "", problem = "", form = {}, inert = false }) {
  const esc = LH.esc;
  const org = await LH.lookOrg(ctx.query, orgId);
  const kit = await LH.lookKit(org, facts.look || "evening", { inert });
  const pickSlot = form.slot !== undefined ? String(form.slot) : (facts.recent[0] ? facts.recent[0].id : "other");
  const pickHours = form.hours !== undefined ? String(form.hours) : "3";
  const hello = LH.photoHtml(facts.photo, { cls: "vh-hello", alt: "", width: 960, inert,
    inner: `<div class="lk-fade"></div><div class="vh-words"><h1>Hi ${esc(facts.first)}</h1><p>${facts.thanksDay ? `Thanks for ${esc(weekday(facts.thanksDay))}.` : "Thanks for giving your time."}</p></div>`,
    attrs: ` data-testid="hours-hello"` });
  const options = facts.recent.map(s => `<option value="${esc(s.id)}"${pickSlot === s.id ? " selected" : ""}>${esc(slotWords(s))}</option>`).join("")
    + `<option value="other"${pickSlot === "other" ? " selected" : ""}>Another shift</option>`;
  const chips = [...CHIPS, "other"].map(v => `<label><input type="radio" name="hours" value="${v}"${pickHours === v ? " checked" : ""}><span>${v === "other" ? "Other" : v}</span></label>`).join("");
  const total = facts.yearHundredths / 100;
  const body = `<div class="vh">
    <div class="vh-top">${LH.markHtml(kit)}<div class="vh-kicker">Volunteer hours</div></div>
    ${note ? `<div class="lk-note" role="status" data-testid="hours-logged">${esc(note)}</div>` : ""}
    ${problem ? `<div class="lk-note" role="alert" data-testid="hours-problem">${esc(problem)}</div>` : ""}
    ${hello}
    <div class="lk-card vh-card"><h2>Log a shift</h2>
      <form id="vh-form" method="post" action="/volunteer/log">
        <input type="hidden" name="token" value="${esc(token)}">
        <div class="vh-field"><label class="lk-label" for="vh-slot">Which shift</label>
          <select id="vh-slot" name="slot" data-testid="hours-slot">${options}</select></div>
        <div class="vh-field vh-date"><label class="lk-label" for="vh-date">The day of the shift</label>
          <input id="vh-date" name="date" type="date" max="${esc(facts.today)}" value="${esc(form.date || facts.today)}"></div>
        <div class="vh-field"><span class="lk-label">Hours</span><div class="vh-chips" role="radiogroup" aria-label="Hours" data-testid="hours-chips">${chips}</div>
          <div class="vh-other"><input name="hours_other" type="number" step="0.25" min="0.25" max="24" inputmode="decimal" placeholder="How many hours" aria-label="How many hours" value="${esc(form.hours_other || "")}"></div></div>
        <div class="vh-field"><label class="lk-label" for="vh-note">A note (optional)</label>
          <textarea id="vh-note" name="note" rows="2" maxlength="500" placeholder="What you did, or anything we should know">${esc(form.note || "")}</textarea></div>
        <button class="lk-btn lk-block" type="submit" data-testid="hours-submit">Log my hours</button>
      </form></div>
    <div class="lk-card vh-card" data-testid="hours-year"><h2>Your hours this year</h2>
      <div class="vh-stats">
        <div><div class="vh-big" data-testid="hours-total">${esc(String(Math.round(total * 100) / 100))}</div><div class="lk-small">hours in ${esc(facts.today.slice(0, 4))}</div></div>
        <div><div class="vh-big" data-testid="hours-shifts">${facts.yearShifts}</div><div class="lk-small">shift${facts.yearShifts === 1 ? "" : "s"}</div></div>
        <div class="vh-next"><span class="lk-label">Next shift</span>${facts.next
          ? `<b data-testid="hours-next">${esc(slotWords(facts.next))}</b>`
          : `<b data-testid="hours-next">Nothing booked yet.</b>`}</div>
      </div></div>
    <p class="lk-small vh-signed">Signed in by the link in your email. No password.</p>
    </div>${LH.footerHtml(kit)}`;
  return LH.pageHtml(kit, { title: `Volunteer hours · ${kit.mark.name}`, css: CSS, body, script: inert ? "" : SCRIPT });
}

module.exports = { hoursFacts, hoursPageHtml, shiftFromForm, hoursWords };
