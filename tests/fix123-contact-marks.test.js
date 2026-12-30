// tests/fix123-contact-marks.test.js · FIX-123. STAFF CAN SEE WHO MARKED A PERSON DO NOT EMAIL AND CHANGE ANY OF THE FIVE MARKS,
// AND NOBODY WHO UNSUBSCRIBED IS EMAILED AGAIN UNLESS THEY ASKED.
// touches INV-9, INV-11, INV-12 and INV-15; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people.
//   §1 each of the five marks set and taken off from the profile, with the right person on it; a viewer is refused
//   §2 a mark staff made, taken off: a campaign counts them again. Somebody who unsubscribed can't be brought back that way
//   §3 "asked to get email again": refused without how or a day, and nothing changes; with both, counted again and one line
//   §4 what that never removes: another organization's unsubscribe, one for every organization, a complaint, a bounce
//   §5 people who share an address: whoever didn't ask is still unsubscribed
//   §6 the email tool's older unsubscribe doesn't come back; a newer one, and one with no date, do; so does the link
//   §7 do not mail: campaign letters leave them out and say why; a waiting thank-you carries the mark
//   §8 erased with the person, and moved with a merge
//   §9 what a person said stays theirs: marked already, a shared address, a new address, an Undo, a merge undone, a couple split,
//      somebody else erased, a spam complaint; and a box opened before a newer unsubscribe is refused
//
// HOW IT GOES RED: main (no way to do either, and letters go). Planted: "asked again" removing every line for the address whatever
// its organization (§4); saving the mark without asking who said it (§2); no asks read in emailToolOptOuts (§6); nothing kept on
// the person when they press, or when a housemate's ask takes the line (§9, server/core/ownNo.js write and keep); `seen` ignored (§9).
"use strict";
const http = require("http");
const crypto = require("crypto");
const PORT = Number(process.env.MATRIX_PORT || 5698), SINK = Number(process.env.SINK_PORT || 5617);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.TEST_MODE = "1";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = "re_dummy_local";
process.env.RESEND_BASE_URL = `http://localhost:${SINK}`;
process.env.DEMO_SMTP_FROM = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const bcrypt = require("bcryptjs");
const { testNow, dayOffset } = require("./clock");
const { ok, summary, login, api, q, closeDb, mailTypesOn, BASE } = require("./helpers");
const run = crypto.randomBytes(4).toString("hex"), PW = "loadtest1234", sys = "'system:test','test'";
let sent = 0;
const sink = http.createServer((req, res) => { req.resume(); req.on("end", () => { sent++; res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"id":"re_sink"}'); }); });

(async () => {
  console.log("fix123-contact-marks (FIX-123)");
  await new Promise(r => sink.listen(SINK, r));
  require("../server.js");
  await require("./helpers").untilReady();
  const { displayDate } = await import("../shared/displayDate.js");
  const NY = { timezone: "America/New_York" }, today = dayOffset(0), ago = n => dayOffset(-n);
  // The database keeps its own clock, so what it dates "now" is that day (tests/clock.js can set the run's later).
  const [{ day: dbToday, ten: dbTen }] = await q("SELECT (NOW() AT TIME ZONE 'America/New_York')::date::text AS day, ((NOW() - INTERVAL '10 days') AT TIME ZONE 'America/New_York')::date::text AS ten");
  const ORG = `org_fix123_${run}`, OTHER = `org_fix123b_${run}`;
  for (const o of [ORG, OTHER]) await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
      VALUES ($1,'Fix One Two Three Arts',$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Arts Inc','12-3456781','Wren Halloway','Director')`, [o]);
  const mail = who => `${who}-${run}@fix123.invalid`, hash = bcrypt.hashSync(PW, 4);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Halloway','admin'),($5,$2,$6,$4,'Priya Raman','member'),($7,$2,$8,$4,'Theo Vance','viewer')`,
    [`u1_${run}`, ORG, mail("wren"), hash, `u2_${run}`, mail("priya"), `u3_${run}`, mail("theo")]);
  const tok = await login(mail("wren"), PW), member = await login(mail("priya"), PW), viewer = await login(mail("theo"), PW);
  const D = id => `d_f123_${run}_${id}`;
  // On file since before their history was kept, so a mark made here is told from one they came with.
  const person = async (id, name, { email = mail(id), org = ORG, no = false } = {}) => { await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,do_not_email,total_giving,gift_count,address,city,state,zip,created_at,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,$5,100,1,'4 Mill Lane','Saltmarsh','ME','04101',NOW() - INTERVAL '400 days',${sys})`, [D(id), org, name, email, no]); return D(id); };
  const row = async id => (await q("SELECT * FROM donors WHERE id=$1", [id]))[0];
  const line = async (id, org, email, reason, source, days) => q("INSERT INTO email_suppressions (id,org_id,email,reason,source,created_at) VALUES ($1,$2,$3,$4,$5,NOW() - make_interval(days => $6))", [`sup_${id}_${run}`, org, email, reason, source, days]);
  const lines = email => q("SELECT org_id, reason FROM email_suppressions WHERE LOWER(email)=$1 ORDER BY id", [email]);
  await mailTypesOn(ORG, "everyone");
  const counted = async id => { const r = await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "manual", donorIds: [id, D("control")] } }); if (r.status !== 200) throw new Error("preview " + r.status); return r.body.count - 1; };
  const token = email => { const p = Buffer.from(JSON.stringify({ email, orgId: ORG, source: "campaign" })).toString("base64url"); return `${p}.${crypto.createHmac("sha256", process.env.UNSUB_SECRET || process.env.JWT_SECRET).update(p).digest("base64url")}`; };
  const press = async email => (await fetch(`${BASE}/unsubscribe?token=${token(email)}`, { method: "POST", headers: { Accept: "text/html" } })).status;
  const set = (id, marks, t = tok) => api("PUT", `/donors/${id}/contact-marks`, t, { marks });
  const again = (id, body, t = tok) => api("POST", `/donors/${id}/email-again`, t, body);
  const ASK = { how: "in_person", day: today, note: "Asked at the holiday concert" };
  const contact = async id => ((await api("GET", `/donors/${id}/rail`, tok)).body || {}).contact || {};
  const pill = c => ((c.flags || []).find(f => f.key === "do_not_email") || {}).label || null;
  await person("control", "Control Person");

  console.log("\n§1 the five marks");
  const ada = await person("ada", "Ada Okafor"), COLS = { doNotContact: "do_not_contact", doNotSolicit: "do_not_solicit", doNotEmail: "do_not_email", doNotMail: "do_not_mail", doNotCall: "do_not_call" };
  const wrong = [];
  for (const [k, c] of Object.entries(COLS)) for (const v of [true, false]) {
    const r = await set(ada, { [k]: v }, member), d = await row(ada), others = Object.values(COLS).filter(x => x !== c && d[x] === true);
    const [h] = await q("SELECT created_by, created_by_name FROM person_changes WHERE donor_id=$1 AND after ->> $2 IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1", [ada, c]);
    if (r.status !== 200 || (d[c] === true) !== v || others.length || !h || h.created_by !== `u2_${run}` || h.created_by_name !== "Priya Raman") wrong.push({ k, v, status: r.status, now: d[c], others, h });
  }
  ok("§1 each of the five goes on and comes off, alone, with the person who did it on it", !wrong.length, wrong);
  const v = await set(ada, { doNotCall: true }, viewer), v2 = await again(ada, ASK, viewer);
  ok("§1 somebody who can only look is refused", v.status === 403 && v2.status === 403 && (await row(ada)).do_not_call !== true, { v: v.status, v2: v2.status });
  await set(ada, { doNotEmail: true, doNotCall: true });
  const c1 = await contact(ada);
  ok("§1 the Contact tab says who marked them, and when", pill(c1) === "Do not email" && c1.emailLine === `Marked by Wren Halloway on ${displayDate(dbToday)}`, c1);
  const old = await person("old", "Olive Trent", { no: true }), cOld = await contact(old);
  ok("§1 and says so when nothing was kept", cOld.emailLine === "Marked before Steward kept who did it", cOld);
  const theirs = await person("theirs", "Somebody Else", { org: OTHER });
  ok("§1 another organization's person isn't there to change", (await set(theirs, { doNotCall: true })).status === 404 && (await again(theirs, ASK)).status === 404 && (await api("GET", `/donors/${theirs}/contact-marks`, tok)).status === 404);

  console.log("\n§2 who said it decides who can take it off");
  const before = await counted(ada), off = await set(ada, { doNotEmail: false });
  ok("§2 staff's own mark, taken off: a campaign counts them again", before === 0 && off.status === 200 && off.body.sentence === "Saved." && await counted(ada) === 1, { before, off: off.body, now: await counted(ada) });
  const ben = await person("ben", "Ben Ruiz"), pressed = await press(mail("ben")), cBen = await contact(ben), look = (await api("GET", `/donors/${ben}/contact-marks`, tok)).body || {};
  ok("§2 somebody who pressed the link reads Unsubscribed, by a link, and their box is locked", pressed === 200 && pill(cBen) === "Unsubscribed" && cBen.emailLine === `Ben unsubscribed on ${displayDate(dbToday)}, from a link in your email`
    && !!look.email && look.email.locked === true && look.email.canAsk === true && look.marks.doNotEmail === true, { cBen, look });
  const no = await set(ben, { doNotEmail: false, doNotCall: true }), bRow = await row(ben);
  ok("§2 and saving can't bring them back, nor save half of what was asked", no.status === 409 && no.body.error === "unsubscribed" && bRow.do_not_email === true && bRow.do_not_call !== true && await counted(ben) === 0, no.body);
  await q("UPDATE donors SET do_not_email=false WHERE id=$1", [ben]);
  ok("§2 with only the mark gone they are still left out, and still read Unsubscribed", await counted(ben) === 0 && pill(await contact(ben)) === "Unsubscribed");
  await q("UPDATE donors SET do_not_email=true WHERE id=$1", [ben]);

  console.log("\n§3 they asked for email again");
  const state = async () => JSON.stringify([await row(ben), await lines(mail("ben")), await q("SELECT COUNT(*) FROM interactions WHERE donor_id=$1", [ben])]);
  const was = await state(), bad = {};
  for (const [k, b] of Object.entries({ nothing: {}, noHow: { ...ASK, how: undefined }, otherHow: { ...ASK, how: "constructor" }, noDay: { ...ASK, day: "" }, notADay: { ...ASK, day: "2026-02-31" }, tomorrow: { ...ASK, day: ago(-2) }, beforeIt: { ...ASK, day: ago(3) } })) bad[k] = (await again(ben, b)).status;
  ok("§3 without how, without a day, or with a day that can't be right: refused, and nothing changed", Object.values(bad).every(s => s === 400) && await state() === was, bad);
  ok("§3 nobody who hasn't unsubscribed can be asked for", (await again(D("control"), ASK)).status === 409);
  const mails = sent, yes = await again(ben, ASK, member), notes = await q("SELECT note, date::text AS date, logged_by_name AS created_by_name FROM interactions WHERE donor_id=$1 AND note LIKE 'Asked for email again%'", [ben]);
  ok("§3 with both: counted again, the pill gone, nothing sent", yes.status === 200 && await counted(ben) === 1 && !pill(await contact(ben)) && !(await contact(ben)).emailLine && sent === mails, { yes: yes.body, n: await counted(ben) });
  ok("§3 one line on their timeline, with who saved it", notes.length === 1 && notes[0].note === `Asked for email again, in person, on ${displayDate(today)}. Asked at the holiday concert.` && notes[0].created_by_name === "Priya Raman", notes);
  const twice = await again(ben, ASK);
  ok("§3 pressed again: nothing left to change, and no second line", twice.status === 409 && (await q("SELECT 1 FROM interactions WHERE donor_id=$1 AND note LIKE 'Asked for email again%'", [ben])).length === 1, twice.body);
  await press(mail("ben"));
  ok("§3 a new unsubscribe wins at once", await counted(ben) === 0 && pill(await contact(ben)) === "Unsubscribed" && (await set(ben, { doNotEmail: false })).status === 409);

  console.log("\n§4 what it never removes");
  const cy = await person("cy", "Cy Marsh"), ce = mail("cy");
  await line("cy1", ORG, ce, "unsubscribed", "campaign", 10); await line("cy2", OTHER, ce, "unsubscribed", "campaign", 10); await line("cy3", ORG, ce, "bounced", "resend", 5);
  const r4 = await again(cy, ASK), left = await lines(ce);
  ok("§4 another organization's unsubscribe and a bounce stay", r4.status === 200 && JSON.stringify(left) === JSON.stringify([{ org_id: OTHER, reason: "unsubscribed" }, { org_id: ORG, reason: "bounced" }]) && await counted(cy) === 0, { r4: r4.body, left });
  const stuck = {};
  for (const [k, org, reason] of [["spam", ORG, "complained"], ["every", null, "unsubscribed"], ["everyspam", null, "complained"]]) {
    const id = await person(k, "Dee Lund"); await line(k + "1", ORG, mail(k), "unsubscribed", "campaign", 10); await line(k + "2", org, mail(k), reason, "resend", 5);
    const l = ((await api("GET", `/donors/${id}/contact-marks`, tok)).body || {}).email || {}, a = await again(id, ASK), m = await set(id, { doNotEmail: false });
    stuck[k] = [l.locked, l.canAsk, a.status, m.status, (await lines(mail(k))).length, await counted(id)].join(" ");
  }
  ok("§4 a complaint, or an unsubscribe from every organization: no button, refused, and every line stays", Object.values(stuck).every(s => s === "true false 409 409 2 0"), stuck);

  console.log("\n§5 one address, two people");
  const shared = mail("shared"), eve = await person("eve", "Eve Lark", { email: shared }), finn = await person("finn", "Finn Lark", { email: shared });
  await line("sh", ORG, shared, "unsubscribed", "campaign", 10);
  const r5 = await again(eve, ASK), cf = await contact(finn);
  ok("§5 the one who asked is asked for; the other is unsubscribed still, and the address gets nothing", r5.status === 200 && (await row(eve)).do_not_email !== true && (await row(finn)).do_not_email === true && pill(cf) === "Unsubscribed" && await counted(eve) === 0, { r5: r5.body, cf });
  ok("§5 and it says why without saying who", r5.body.sentence === "Saved. Email to this address is still off, because someone else who uses it is marked.", r5.body);
  const f1 = await set(finn, { doNotEmail: false }), f2 = await again(finn, ASK), f3 = await counted(finn);
  ok("§5 the other can't be taken off by staff either, only by asking", cf.emailLine === `Finn unsubscribed on ${displayDate(dbTen)}, from a link in your email` && f1.status === 409 && f2.status === 200 && f3 === 1, { f1: f1.body, f2: f2.body, f3 });

  console.log("\n§6 the email tool");
  const { recordUnsubscribe: record } = require("../server/webhooks/unsubscribe"), { saveOptOuts } = require("../server/core/emailToolOptOuts");
  const tool = (email, at) => saveOptOuts({ orgId: ORG, org: NY, tool: { key: "mailchimp", label: "Mailchimp" }, record, rows: [{ email, kind: "unsubscribed", status: "unsubscribed", at }] });
  const iso = d => new Date(testNow() - d * 864e5).toISOString(), gil = await person("gil", "Gil Moss");
  await tool(mail("gil"), iso(20));
  const cg = await contact(gil), askGil = await again(gil, { ...ASK, day: ago(4) });
  ok("§6 the tool's word names the tool and its day, not a link", cg.emailLine === `Gil unsubscribed on ${displayDate(ago(20))}, in Mailchimp`, cg.emailLine);
  await tool(mail("gil"), iso(20));
  const kept = await counted(gil);
  await tool(mail("gil"), iso(1));
  ok("§6 its old unsubscribe doesn't come back; one from after they asked does", askGil.status === 200 && kept === 1 && await counted(gil) === 0, { askGil: askGil.body, kept });
  const hal = await person("hal", "Hal Nye"); await tool(mail("hal"), iso(20)); await again(hal, ASK); const h1 = await counted(hal); await tool(mail("hal"), null);
  ok("§6 and one with no date counts", h1 === 1 && await counted(hal) === 0, { h1 });

  console.log("\n§7 letters");
  const ivy = await person("ivy", "Ivy Stone"), jo = await person("jo", "Jo Birch");
  await q("INSERT INTO campaigns (id,org_id,name,status,created_by,created_by_name) VALUES ($1,$2,'Spring Fund','draft',$3,'Wren Halloway')", [`c_${run}`, ORG, `u1_${run}`]);
  for (const id of [ivy, jo]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,campaign_id,created_by,created_by_name) VALUES ($1,$2,$3,60,$4,'Check',$5,${sys})`, [`g_${id}`, ORG, id, ago(20), `c_${run}`]);
  await set(ivy, { doNotMail: true });
  const letters = (await api("POST", "/letters/giving/preview", tok, { campaignId: `c_${run}`, from: ago(60), to: today })).body || {};
  ok("§7 a campaign's letters leave them out by name and say why", (letters.letters || []).map(l => l.donorId).join() === jo && (letters.skipped || []).some(s => s.donorId === ivy && s.why === "marked do not mail"), letters);
  const wait = ((await api("GET", "/acknowledgments/backlog", tok)).body || {}).gifts || [], of = id => wait.find(g => g.donorId === id) || {};
  ok("§7 the waiting thank-you carries the mark, and only theirs", of(ivy).doNotMail === true && of(jo).doNotMail === false, { ivy: of(ivy), jo: of(jo) });

  console.log("\n§8 kept with the person");
  const kit = await person("kit", "Kit Rowe"), kit2 = await person("kit2", "Kit Rowe"); await line("kit", ORG, mail("kit2"), "unsubscribed", "campaign", 10);
  await again(kit2, ASK);
  const m = await api("POST", "/data-health/merge", tok, { keptId: kit, mergedId: kit2 });
  const asks = await q("SELECT donor_id FROM email_asked_again WHERE donor_id = ANY($1)", [[kit, kit2]]);
  ok("§8 a merge takes the ask along", m.status < 300 && asks.length === 1 && asks[0].donor_id === kit, { m: m.body, asks });

  console.log("\n§9 what a person said is kept with them");
  const move = async (id, to) => { const r = await api("PATCH", `/donors/${id}/contact`, tok, { email: mail(to) }); if (r.status > 201) throw new Error("contact " + JSON.stringify(r.body)); };
  // At the desk: what the tab says, whether staff can untick it, and whether a campaign then counts them.
  const desk = async id => { const p = pill(await contact(id)), r = await set(id, { doNotEmail: false }); return `${p} ${r.status} ${await counted(id)}`; }, HOLDS = "Unsubscribed 409 0", held = {};
  const two = async (tag, opt = {}) => [await person(tag + "1", "Lena Voss", { email: mail(tag) }), await person(tag + "2", "Marc Voss", { email: mail(tag), ...opt })];
  { const [a, b] = await two("nmoved"); await set(b, { doNotEmail: true }); await press(mail("nmoved")); await move(b, "nmoved3"); held.markedThenMoved = await desk(b); }
  { const o = await person("nold", "Otto Rusk"); await set(o, { doNotEmail: true }); await move(o, "nold2"); await press(mail("nold")); await person("nold3", "Pia Lund", { email: mail("nold") }); held.oldLinkThenReused = await desk(o); }
  { const [a, b] = await two("nasked"); await set(b, { doNotEmail: true }); await line("nasked", ORG, mail("nasked"), "unsubscribed", "campaign", 10); await again(a, ASK); await move(b, "nasked3"); held.housemateAsked = await desk(b); }
  { const [a, b] = await two("ngone"); await set(b, { doNotEmail: true }); await press(mail("ngone")); await again(a, ASK); const e = await api("POST", `/donors/${a}/erase`, tok, { confirm: "ERASE", reason: "asked" }); await move(b, "ngone3"); held.housemateErased = `${e.status} ${await desk(b)}`; }
  { const [a, b] = await two("nmemo"), m = `vm_${run}`, card = JSON.stringify([{ id: "c1", kind: "flag", state: "saved", donorId: b, value: true, before: { do_not_email: false } }]);
    await q("INSERT INTO voice_memos (id,org_id,created_by,created_by_name,status,text,cards,created_at) VALUES ($1,$2,$3,'Wren Halloway','done','No email for Marc',$4,NOW())", [m, ORG, `u1_${run}`, card]);
    await set(b, { doNotEmail: true }); await press(mail("nmemo")); await again(a, ASK); const u = await api("POST", `/voice/memos/${m}/undo`, tok, {}); await move(b, "nmemo3"); held.memoUndone = `${u.status} ${await desk(b)}`; }
  { const k = await person("nk", "Nora Kell"), o = await person("no", "Norah Kehl"); await line("no", ORG, mail("no"), "unsubscribed", "campaign", 10); await press(mail("nk"));
    const g = await api("POST", "/data-health/merge", tok, { keptId: k, mergedId: o, choices: { email: "kept" } }), a = await again(k, ASK), u = await api("POST", `/data-health/merges/${g.body.mergeId}/undo`, tok, {});
    held.mergeUndone = `${a.status} ${u.status} ${await desk(o)}`; held.andTheOneWhoAsked = `${pill(await contact(k))} ${await counted(k)}`; }
  { const c = await person("ncouple", "Ada, Bert Hollins"); await press(mail("ncouple")); await api("POST", "/data-health/couples/apply", tok, { donorIds: [c], ids: [c] });
    const [f] = await q("SELECT created_donor_id AS id FROM name_fixes WHERE donor_id=$1", [c]); await again(c, ASK); await move(f.id, "nbert"); held.coupleSplit = await desk(f.id); }
  { const s = await person("nspam", "Sol Dane"); await set(s, { doNotEmail: true }); await line("nspam", null, mail("nspam"), "complained", "webhook", 0); await move(s, "nspam2"); await person("nspam3", "Una Dane", { email: mail("nspam") }); held.spamBefore = await desk(s); }
  const want = { markedThenMoved: HOLDS, oldLinkThenReused: HOLDS, housemateAsked: HOLDS, housemateErased: "200 " + HOLDS, memoUndone: "200 " + HOLDS, mergeUndone: "200 200 " + HOLDS, andTheOneWhoAsked: "null 1", coupleSplit: HOLDS, spamBefore: "Do not email 409 0" };
  ok("§9 nobody who said no is reached because something around them changed, and who asked is", JSON.stringify(held) === JSON.stringify(want), held);
  const una = await person("nseen", "Una Pell"); await line("nseen", ORG, mail("nseen"), "unsubscribed", "campaign", 10);
  const box = ((await api("GET", `/donors/${una}/contact-marks`, tok)).body || {}).email || {}; await press(mail("nseen"));
  const late = await again(una, { ...ASK, seen: box.seen }), stays = await counted(una), box2 = ((await api("GET", `/donors/${una}/contact-marks`, tok)).body || {}).email || {}, fresh = await again(una, { ...ASK, seen: box2.seen });
  ok("§9 a box opened before a newer unsubscribe can't take it off; opened again, it can", !!box.seen && late.status === 409 && late.body.error === "said_since" && stays === 0 && fresh.status === 200 && await counted(una) === 1, { box, late: late.body, stays, fresh: fresh.body });

  sink.close();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
