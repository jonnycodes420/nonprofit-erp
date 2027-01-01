// tests/lib/erase2Fixture.js · ERASE-2. One small org with two erased people, and what each surface says about them.
//
// Keeps (never erased): Orrin Talbot-Vey, Maud Ellery. Erased through the app's route: Wrenna Quillfeather ($5 today, $25
// last year). Erased the way rows from before ERASE-2 sit in the tables: Tobias Fennimore ($70 today, 3 volunteer hours
// today), whose open task, Thread step, thank-you draft and calendar meeting are still there.
"use strict";
const bcrypt = require("bcryptjs");
const { api, q, login } = require("../helpers");
const { dayOffset, civilYear } = require("../clock");
const { plant } = require("./rowsFromBefore");
const { person, give, wait, PASSWORD } = require("../fleet/lib/org");

const NAMED = /Erased person|Wrenna|Quillfeather|Tobias|Fennimore|Former donor/;

async function erase2Org(ORG, tok) {
  const today = dayOffset(0), lastYear = `${civilYear() - 1}-06-15`;
  const keep = await person(tok, "Orrin Talbot-Vey"), maud = await person(tok, "Maud Ellery");
  const routed = await person(tok, "Wrenna Quillfeather"), before = await person(tok, "Tobias Fennimore");
  await give(tok, keep, { amount: 40, date: today }); await give(tok, keep, { amount: 30, date: lastYear });
  await give(tok, routed, { amount: 5, date: today, payment_method: "cash" }); await give(tok, routed, { amount: 25, date: lastYear });
  const g70 = await give(tok, before, { amount: 70, date: today, payment_method: "cash" });
  for (const [id, hours] of [[maud, 2], [before, 3]]) await api("POST", `/donors/${id}/volunteer-hours`, tok, { date: today, hours, role: "Desk" });
  const meet = (id, title, people) => plant("calendar_events", `INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name)
      VALUES ($1,$2,$3,'google',$1,$4,$5,$6,$7,'system:test','test')`, [`ce_${id}_${ORG}`, ORG, `u_${ORG}`, title, `${today}T16:00:00Z`, `${today}T17:00:00Z`, people]);
  await wait(900);   // the after-change step runs a moment after each gift

  // FIX-65 item 1: her name typed into somebody else's work, before she is erased: a task on Orrin (title and notes),
  // a task on nobody, and a note on Maud. Each is written through the app, so the audit log holds the words too.
  const planted = [];
  for (const b of [{ title: "Ask Orrin to introduce Wrenna Quillfeather", donorId: keep, notes: "Orrin knows Wrenna Quillfeather from the board" },
                   { title: "Call Wrenna Quillfeather about the Lantern Walk" }]) {
    const t = await api("POST", "/tasks", tok, { ...b, donor_id: b.donorId, due: today, priority: "high" });
    if (t.status !== 201) throw new Error("task not made: " + JSON.stringify(t.body));
    planted.push(t.body.id || (t.body.task && t.body.task.id));
  }
  const note = await api("POST", `/donors/${maud}/interactions`, tok, { type: "note", note: "Maud came with Wrenna Quillfeather.", date: today });
  if (note.status >= 300) throw new Error("note not made: " + JSON.stringify(note.body));
  const er = await api("POST", `/donors/${routed}/erase`, tok, { confirm: "ERASE" });
  if (er.status !== 200) throw new Error("not erased: " + JSON.stringify(er.body));
  // Rows from before: erased by the route too, then open work that points at them, as the tables held it. The database now
  // closes such a row on INSERT, so each is written about Maud and moved, by plant() (rowsFromBefore.js).
  const er2 = await api("POST", `/donors/${before}/erase`, tok, { confirm: "ERASE" });
  if (er2.status !== 200) throw new Error("not erased: " + JSON.stringify(er2.body));
  await wait(900);
  for (const t of ["thank_you_drafts", "tasks", "threads"]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND donor_id=ANY($2)`, [ORG, [maud, before]]);
  await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,done,priority,created_by,created_by_name) VALUES ($1,$2,$3,'Call Tobias Fennimore',$4,0,'high','system:test','test')`, [`t_e2_${ORG}`, ORG, maud, today]);
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name,created_by,created_by_name)
           VALUES ($1,$2,$3,'call','Thank Tobias Fennimore',$4,$4,$5,'Fenna Fleetwood','system:test','test')`, [`th_e2_${ORG}`, ORG, maud, today, `u_${ORG}`]);
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) VALUES ($1,$2,$3,$4,'Dear Tobias, thank you.')`, [`ty_e2_${ORG}`, ORG, maud, g70]);
  // and what a count of people can still count: an ask, a journey run and a night at an event, one each for Maud and Tobias.
  const journey = `ct_e2_${ORG}`;
  await q(`INSERT INTO cultivation_templates (id,org_id,name,trigger_key,steps,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Major giving','by_hand','[{"type":"thank","draft":null,"label":"Call them","offsetDays":3}]'::jsonb,true,true,'system:test','test')`, [journey, ORG]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,created_by,created_by_name) VALUES ($1,$2,'Lantern Walk','other',$3,'system:test','test')`, [`ev_e2_${ORG}`, ORG, today]);
  for (const [k, id] of [["t", before], ["m", maud]]) {
    await plant("opportunities", `INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,status,proposal_stage,officer_id,expected_close,created_by,created_by_name)
             VALUES ($1,$2,$3,'Roof',1000,'open','asked',$4,$5,'system:test','test')`, [`op_${k}_${ORG}`, ORG, id, `u_${ORG}`, today]);
    await plant("event_attendees", `INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,$5,'attended')`,
      [`at_${k}_${ORG}`, `ev_e2_${ORG}`, ORG, id, k === "m" ? "Maud Ellery" : "Erased person"]);
    await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,created_by,created_by_name) VALUES ($1,$2,$3,$4,'Welcome',$5,'system:test','test')`,
      [`cp_${k}_${ORG}`, ORG, maud, journey, today]);
    await plant("cultivation_plans", `UPDATE cultivation_plans SET donor_id=$2 WHERE id=$1`, [`cp_${k}_${ORG}`, id]);
  }
  for (const t of ["threads", "tasks", "thank_you_drafts"]) await plant(t, `UPDATE ${t} SET donor_id=$2 WHERE org_id=$1 AND donor_id=$3`, [ORG, before, maud]);
  await meet("both", "Coffee", [before, keep]); await meet("gone", "Walk the site", [before]);
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sam Staffer','staff')`, [`u_staff_${ORG}`, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  return { today, lastYear, keep, maud, planted, erased: [routed, before], staff: await login(email, PASSWORD), staffEmail: email };
}

// [surface, method, path, body]: every screen the fleet named, then the ones found beside them.
function surfaces(f) {
  const y = f.today.slice(0, 4), month = f.today.slice(0, 7);
  const ask = text => ["POST", "/atlas", { text }];
  return [
    ["Atlas, who gave exactly $5", ...ask("Who gave exactly $5 this week?")],
    ["Atlas, the largest gift", ...ask("What was our largest gift this month?")], ["Atlas, who gave the most", ...ask("Who gave the most this month?")],
    ["Atlas, volunteers", ...ask("How many volunteers do we have this month?")],
    ["Atlas, everyone who gave", ...ask("List everyone who gave this year")],
    ["Calendar", "GET", `/calendar/items?from=${month}-01&to=${month}-31`],
    ["the Thread", "GET", "/threads"], ["Tasks", "GET", "/tasks"], ["Home", "GET", "/home/bundle"],
    ["thank-yous to send", "GET", "/thank-yous"],
    ["Reports comparison", "GET", "/reports/three-year"],
    ["Finance gift detail", "GET", `/reports/bookkeeper?from=${month}-01&to=${f.today}`],
    ["Finance gift detail file", "GET", `/reports/bookkeeper?from=${month}-01&to=${f.today}&format=csv`],
    ["Finance transactions", "GET", `/finance/transactions?year=${y}`],
    ["Donors", "GET", "/donors?limit=100"], ["Donors search", "GET", "/search?q=Erased"],
    ["Proposals", "GET", "/proposals"], ["Major gifts", "GET", "/major-gifts/dashboard"], ["Journeys", "GET", "/journeys"], ["Events", "GET", "/events"],
    ["Volunteer hours", "GET", `/volunteer-hub/report?from=${month}-01&to=${f.today}`],
  ];
}

// What is wrong with one answer, or null: the stored or the old name, or an erased record's id.
function leak(f, r) {
  const t = typeof r.body === "string" ? r.body : JSON.stringify(r.body || {});
  const name = (t.match(NAMED) || [])[0], id = f.erased.find(x => t.includes(x));
  if (!name && !id) return null;
  const at = name ? t.search(NAMED) : t.indexOf(id);
  return { name, id, near: t.slice(Math.max(0, at - 120), at + 80) };
}

module.exports = { erase2Org, surfaces, leak, NAMED };
