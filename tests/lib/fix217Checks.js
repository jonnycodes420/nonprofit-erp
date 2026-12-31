// tests/lib/fix217Checks.js · FIX-217. FOUR SMALL THINGS THAT SAID WHAT ISN'T SO.
//   grants(), run by tests/grants1-system.test.js: a report that was sent stops being owed, everywhere it was owed.
//   door(), run by tests/members2-isolation.test.js: a printed member card has the code the door reads, and a second scan says so.
//   greetings(), run by tests/send-gate.test.js: a greeting with a name isn't a blank, and a blank still never goes.
//
// HOW IT GOES RED: on main (a52c5db5) in all three. Planted, each seen red: the old greeting pattern put back, a paragraph's
// end read as a space, the deadline left open by a submit, its step left open on Home, a step retyped by a person closed, and a deadline that was taken off the grant closed as if done.
"use strict";
const O = require("../fleet/lib/org");
const { dayOffset } = require("../clock");

async function grants({ ok, api, q }) {
  console.log("\nFIX-217 a report that was sent stops being owed");
  const ORG = "org_fleet_fix217g", tok = await O.freshOrg(ORG, "Saltmarsh Youth Arts");
  const due = dayOffset(10), other = dayOffset(40);
  const g = (await api("POST", "/grants", tok, { program: "Boats", funder: "Tidewell Fund", amount: "5000", status: "submitted" })).body.id;
  const g2 = (await api("POST", "/grants", tok, { program: "Oars", funder: "Quayside Trust", amount: "900", status: "submitted" })).body.id;
  const deadline = async (gid, dueDate, kind = "report_due") => (await api("POST", `/grants/${gid}/milestones`, tok, { kind, dueDate })).body.id;
  const ms = await deadline(g, due);
  await deadline(g2, due);
  await deadline(g, due, "decision");
  const owed = async gid => { const f = await api("GET", "/figures/grant-reports-due/rows", tok); const ids = new Set((await q(`SELECT id FROM grant_milestones WHERE grant_id=$1 UNION ALL SELECT id FROM grant_reports WHERE grant_id=$1`, [gid])).map(r => r.id)); return f.body.rows.filter(r => ids.has(r.id)).map(r => r.id); };
  const state = async id => (await q(`SELECT state, completed_by, completed_by_name FROM grant_milestones WHERE id=$1`, [id]))[0];
  const tasks = async id => q(`SELECT link_kind, done FROM tasks WHERE milestone_id=$1 ORDER BY link_kind`, [id]);
  const onCalendar = async () => { const r = await api("GET", `/calendar/items?from=${due}&to=${due}&types=deadline`, tok); const items = r.body.items || r.body.events || []; return items.filter(i => i.ref && i.ref.grantId === g && /^Report due/.test(i.title)); };
  const steps = async () => q(`SELECT next_step_label AS label, closed_at IS NOT NULL AS closed, close_kind, close_reason FROM threads WHERE org_id=$1 AND next_step_label ~ 'Boats' ORDER BY created_at`, [ORG]);
  const open = async () => (await steps()).filter(t => !t.closed).map(t => t.label);
  const start = (gid, body) => api("POST", `/grants/${gid}/reports`, tok, body);
  const fill = id => api("PUT", `/grant-reports/${id}`, tok, { sections: [{ key: "summary", title: "Summary", text: "It went well." }] });
  const submit = async id => { await fill(id); return api("POST", `/grant-reports/${id}/submit`, tok, { toName: "The fund" }); };

  const r1 = (await start(g, { title: "Year one", dueDate: due })).body.report;
  ok("FIX-217 a report started for a deadline's day is that deadline's report", r1.milestoneId === ms, r1);
  ok("FIX-217 …so one report is owed once, on the count and on the calendar", (await owed(g)).join() === ms && (await onCalendar()).length === 1, { owed: await owed(g), cal: await onCalendar() });
  await fill(r1.id);
  ok("FIX-217 a report still in draft closes nothing", (await state(ms)).state !== "done", await state(ms));
  const empty = (await start(g, { title: "Empty", milestoneId: ms })).body.report;
  const no = await api("POST", `/grant-reports/${empty.id}/submit`, tok, {});
  ok("FIX-217 …and neither does one that's refused", no.status === 400 && (await state(ms)).state !== "done", no.body);
  await api("POST", `/grant-reports/${empty.id}/remove`, tok, {});

  const WRITE = "Write the report for Tidewell Fund: Boats";
  ok("FIX-217 …so Home still asks for it to be written", (await open()).join() === WRITE, await steps());
  const sent = await submit(r1.id);
  const s = await state(ms);
  ok("FIX-217 submitting it marks the deadline done, by the person who submitted", sent.status === 200 && s.state === "done" && s.completed_by === "u_" + ORG && s.completed_by_name === "Fenna Fleetwood", { s, b: sent.body.error });
  ok("FIX-217 …nothing is owed on that grant, and the calendar and its tasks show it done", !(await owed(g)).length && (await onCalendar()).every(i => i.done) && (await tasks(ms)).length > 0 && (await tasks(ms)).every(t => t.done === 1), { owed: await owed(g), cal: await onCalendar(), tasks: await tasks(ms) });
  ok("FIX-217 …and Home's step to write it is done, not left asking", !(await open()).includes(WRITE) && (await steps())[0].close_reason === "done", await steps());
  ok("FIX-217 …and another grant's deadline that day is still owed", (await owed(g2)).length === 1);

  const back = await api("POST", `/grant-reports/${r1.id}/reopen`, tok, {});
  ok("FIX-217 Reopen owes it again, once, with its task", back.status === 200 && (await owed(g)).join() === ms && (await tasks(ms)).some(t => t.link_kind === "deadline" && t.done === 0), { s: await state(ms), tasks: await tasks(ms) });

  ok("FIX-217 …and with Home's step to write it, once", (await open()).filter(l => l === WRITE).length === 1, await steps());

  await submit(r1.id);
  const r2 = (await start(g, { title: "Year one, corrected", milestoneId: ms })).body.report;
  await submit(r2.id);
  await api("POST", `/grant-reports/${r2.id}/reopen`, tok, {});
  ok("FIX-217 reopening one of two reports that went leaves the deadline done", (await state(ms)).state === "done", await state(ms));

  // A report with nothing behind it, and one written before its deadline was put on the grant.
  const r3 = (await start(g, { title: "Year two", dueDate: other })).body.report;
  ok("FIX-217 a report on a day with no deadline has none, and is owed itself", r3.milestoneId === null && (await owed(g)).includes(r3.id), r3);
  const ms3 = await deadline(g, other);
  await submit(r3.id);
  ok("FIX-217 a report started before its deadline was added closes it when it goes", (await state(ms3)).state === "done" && !(await owed(g)).includes(ms3), await state(ms3));

  // Its due date typed again: the report follows the day, and Undo takes it back.
  const d5 = dayOffset(90), d6 = dayOffset(95), ms5 = await deadline(g, d5), ms6 = await deadline(g, d6);
  const r5 = (await start(g, { title: "Year four", dueDate: d5 })).body.report;
  const redate = async dueDate => (await api("PUT", `/grant-reports/${r5.id}`, tok, { dueDate })).body.report.milestoneId;
  const went = [await redate(d6), await redate(dayOffset(99)), await redate(""), await redate(d5)];
  ok("FIX-217 a draft's new due date takes it to that day's deadline, or to none", r5.milestoneId === ms5 && went.join() === [ms6, null, null, ms5].join(), went);
  await redate(d6); await submit(r5.id);
  ok("FIX-217 …and submitting closes that one, not the one it left", (await state(ms6)).state === "done" && (await state(ms5)).state !== "done");

  // The step on Home, retyped by a person into something of their own, is theirs to finish.
  const g3 = (await api("POST", "/grants", tok, { program: "Sails", funder: "Lantern Trust", amount: "700", status: "submitted" })).body.id, ms7 = await deadline(g3, due);
  const r7 = (await start(g3, { title: "Sails", dueDate: due })).body.report;
  await q(`UPDATE threads SET next_step_label='Call Maren about lunch' WHERE id=(SELECT thread_id FROM grant_milestones WHERE id=$1)`, [ms7]);
  await submit(r7.id);
  const own = (await q(`SELECT t.closed_at FROM threads t JOIN grant_milestones m ON m.thread_id=t.id WHERE m.id=$1`, [ms7]))[0];
  ok("FIX-217 a step a person retyped stays open", (await state(ms7)).state === "done" && own && !own.closed_at, own);

  // A deadline somebody took off the grant stays off: neither press puts it back.
  const later = dayOffset(70), ms4 = await deadline(g, later);
  const r4 = (await start(g, { title: "Year three", dueDate: later })).body.report;
  await api("POST", `/grants/milestones/${ms4}/remove`, tok, {});
  await submit(r4.id);
  const off = await state(ms4);
  await api("POST", `/grant-reports/${r4.id}/reopen`, tok, {});
  ok("FIX-217 a deadline taken off the grant stays off", r4.milestoneId === ms4 && off.state === "skipped" && (await state(ms4)).state === "skipped", off);
}

async function door({ ok, api, q, BASE }) {
  console.log("\nFIX-217 a member's card at the door");
  const ORG = "org_fleet_fix217d", tok = await O.freshOrg(ORG, "Harbor Friends");
  const level = (await api("POST", "/membership-levels", tok, { name: "Friend", price: "50", fmv: "0", term: "12_months" })).body.id;
  const member = async name => { const d = await O.person(tok, name); await api("POST", `/donors/${d}/memberships`, tok, { levelId: level, joinedOn: dayOffset(0) }); return { d, m: (await q(`SELECT id, expires_on FROM memberships WHERE org_id=$1 AND donor_id=$2`, [ORG, d]))[0] }; };
  const ada = await member("Ada Lane"), ben = await member("Ben Moss");
  const card = async id => { const r = await fetch(`${BASE}/memberships/${id}/card.pdf`, { headers: { Authorization: "Bearer " + tok } }); const b = Buffer.from(await r.arrayBuffer()).toString("latin1"); return { status: r.status, pictures: (b.match(/\/Subtype \/Image/g) || []).length }; };
  const good = await card(ada.m.id);
  ok("FIX-217 the card staff print has the code on it", good.status === 200 && good.pictures > 0, good);
  await q(`UPDATE memberships SET status='grace' WHERE id=$1`, [ada.m.id]);
  ok("FIX-217 …in the grace period too", (await card(ada.m.id)).pictures > 0);
  await q(`UPDATE memberships SET status='active' WHERE id=$1`, [ada.m.id]);
  await q(`UPDATE memberships SET status='lapsed' WHERE id=$1`, [ben.m.id]);
  const old = await card(ben.m.id);
  ok("FIX-217 a membership that ended prints no code", old.status === 200 && old.pictures === 0, old);
  await q(`UPDATE memberships SET status='active' WHERE id=$1`, [ben.m.id]);
  // The code in the picture, from the one maker both cards use, held up to the real door.
  const secret = process.env.JWT_SECRET || "local-test-secret", { memberPassCode } = require("../../server/memberships/memberCard");
  const onCard = async p => memberPassCode && memberPassCode(ORG, { id: p.m.id, expires_on: p.m.expires_on, status: "active" }, secret);

  const ev = (await api("POST", "/events", tok, { name: "Harbor Gala", date: dayOffset(0), eventType: "gala" })).body.id;
  for (const [p, name] of [[ada, "Ada Lane"], [ben, "Ben Moss"]]) await api("POST", `/events/${ev}/attendees`, tok, { donorId: p.d, name });
  const scan = async p => (await api("POST", `/events/${ev}/scan`, tok, { code: await onCard(p) })).body;
  const row = async p => (await q(`SELECT id, status, checked_in_at FROM event_attendees WHERE org_id=$1 AND donor_id=$2`, [ORG, p.d]))[0];
  const came = async p => (await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note='Came to Harbor Gala.'`, [ORG, p.d])).length;
  const one = await scan(ada), first = await row(ada);
  ok("FIX-217 the first scan lets them in", one.ok === true && one.sentence === "Ada Lane is in · Friend member." && !!first.checked_in_at, one);
  ok("FIX-217 …and puts it on their timeline", (await came(ada)) === 1, await came(ada));
  const two = await scan(ada), second = await row(ada);
  ok("FIX-217 the second scan says they already came in, and when", two.ok === false && two.already === true && two.reason === "already_in" && /^Already scanned\. Ada Lane came in at \d{1,2}:\d\d [AP]M\.$/.test(two.sentence), two);
  ok("FIX-217 …and changes nothing: same time, one line", String(first.checked_in_at) === String(second.checked_in_at) && new Date(first.checked_in_at).getTime() === new Date(second.checked_in_at).getTime() && (await came(ada)) === 1, { first, second });
  await api("POST", `/events/${ev}/check-in`, tok, { attendeeId: (await row(ben)).id });
  const third = await scan(ben);
  ok("FIX-217 somebody ticked in by hand first is already in, with one line", third.already === true && (await came(ben)) === 1, { third, n: await came(ben) });

  // FIX-325: the card says who this is; what they hold today comes from the record, whatever day the card carries.
  const PASS = await import("../../shared/passCode.js");
  const past = p => PASS.makePassCode({ kind: "membership", orgId: ORG, id: p.m.id, expiresOn: dayOffset(-5), secret });
  const later = async (name, status) => {
    const p = await member(name);
    await api("POST", `/events/${ev}/attendees`, tok, { donorId: p.d, name });
    await q(`UPDATE memberships SET status=$1 WHERE id=$2`, [status, p.m.id]);
    return p;
  };
  const atDoor = async p => (await api("POST", `/events/${ev}/scan`, tok, { code: past(p) })).body;
  const fay = await later("Fay Dunn", "grace"), ivy = await later("Ivy Cole", "renewed"), jo = await later("Jo Webb", "cancelled");
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,status,starts_on,expires_on,joined_on,renewed_from)
           SELECT id||'n',org_id,donor_id,level_id,'active',$2,$3,joined_on,id FROM memberships WHERE id=$1`, [ivy.m.id, dayOffset(-4), dayOffset(360)]);
  const inGrace = await atDoor(fay), renewed = await atDoor(ivy), canceled = await atDoor(jo);
  ok("FIX-325 a card in the grace period lets them in", inGrace.sentence === "Fay Dunn is in · Friend member.", inGrace);
  ok("FIX-325 last year's card, renewed since, lets them in as a member", renewed.sentence === "Ivy Cole is in · Friend member.", renewed);
  ok("FIX-325 a canceled membership is said to have ended", canceled.sentence === "Jo Webb is in. Their Friend membership has ended.", canceled);
  const hal = await member("Hal Pike");
  await q(`UPDATE memberships SET status='lapsed' WHERE id=$1`, [hal.m.id]);
  const ended = await atDoor(hal);
  ok("FIX-325 an ended membership off the list is told to add them or take a payment",
    ended.ok === false && ended.sentence === "Hal Pike's Friend membership has ended, and they are not on the list for Harbor Gala. Add them or take a payment.", ended);
  const kit = await later("Kit Vale", "active");
  const gift = await O.give(tok, kit.d, { amount: 80, date: dayOffset(0), eventId: ev });
  await q(`UPDATE event_attendees SET registration_gift_id=$1 WHERE org_id=$2 AND donor_id=$3`, [gift, ORG, kit.d]);
  await api("POST", `/gifts/${gift}/refund`, tok, { amount: 80, reason: "Requested by donor" });
  const refunded = await atDoor(kit);
  ok("FIX-325 a member's card does not get a refunded ticket in",
    refunded.ok === false && refunded.sentence === "Kit Vale's ticket was refunded. If they are coming after all, check them in by name." && !(await row(kit)).checked_in_at, refunded);
}

async function greetings({ ok }) {
  console.log("\nFIX-217 a greeting with a name isn't a blank");
  const B = await import("../../shared/brandKit.js"), stopped = t => B.placeholdersIn(t).length > 0;
  const BLANK = ["Dear ,\n\nThank you for your gift.", "<p>Dear&nbsp;,</p><p>Thank you</p>", "<p>Dear&#160;,</p>", "Hi, \n\nThank you", "Hi,\r\n\r\nThank you", "Hello ,\nthank you", "Dear , thank you for your gift.", "<p>Dear ,</p><p>Your gift mattered.</p>",
    "Hi,", "Dear, thank you for your gift.", "<p>Dear,</p><p>Thank you</p>", "<p>Hi,</p><p>Thank you</p>", "<div>Hello,</div><div>Thank you</div>", "Hi,<div>Thank you</div>", "Hi,<br>Thank you", "Hi,<br/>Thank you", "Hi,&nbsp;<br />Thank you",
    "<table><tr><td>Hello,</td><td>Thank you</td></tr></table>", "<p><span>Hi <b></b>,</span></p>", "<p>Hi<b></b>, thank you</p>", "<h2>Hello,</h2>Thank you", "<li>Hi,<ul><li>Thank you</li></ul></li>", "<blockquote>Hi,</blockquote>Thank you"];
  for (const t of BLANK) ok(`FIX-217 stopped: ${JSON.stringify(t)}`, stopped(t));
  const NAMED = ["Hello, Gus.\n\nThank you", "Hi, Mrs. Lane,\n\nThank you", "<p>Hi, Gus!</p><p>Thank you</p>", "Hello, friends of the harbor!\n\nThank you", "Dear Gus,\n\nThank you", "I said hello. Hello, again.", "<p>Hello, <b>Gus</b>.</p>", "Oh dear, we missed you."];
  for (const t of NAMED) ok(`FIX-217 goes: ${JSON.stringify(t)}`, !stopped(t), B.placeholdersIn(t));
  // Steward's own words, every one that greets by a field, with the name empty: as text and as each way an email writes it.
  const M = await Promise.all(["emailTemplateLibrary", "emailTemplates"].map(f => import(`../../shared/${f}.js`)));
  const words = x => typeof x === "string" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(words) : [];
  const own = [...words(B.TEMPLATE_KINDS), ...words(M[0].EMAIL_STARTERS), ...words(M[1].emailTemplates({}))];
  const GREETS = /\b(?:Dear|Hi|Hello),?[ \t]+\{\{\s*[a-z_]+\s*\}\},/;
  const empty = own.filter(w => GREETS.test(w)).map(w => w.replace(/\{\{\s*[a-z_]*name\s*\}\}/g, ""));
  const ways = { "plain text": t => t, "a paragraph each": t => t.split(/\n+/).map(p => `<p>${p}</p>`).join(""), "line breaks": t => t.replace(/\n/g, "<br>"), "the space tidied away": t => t.replace(/ +,/g, ",").split(/\n+/).map(p => `<div>${p}</div>`).join("") };
  for (const [how, f] of Object.entries(ways)) { const through = empty.map(f).filter(t => !stopped(t)); ok(`FIX-217 every one of Steward's templates with no name is stopped, ${how} (${empty.length} read)`, empty.length >= B.TEMPLATE_KINDS.filter(k => GREETS.test(k.body)).length && empty.length > 8 && !through.length, through.slice(0, 3)); }
}

module.exports = { grants, door, greetings };
