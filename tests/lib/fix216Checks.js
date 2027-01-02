// FIX-216, run from parity3-volunteers: a volunteer gives up a place, signs and adds hours from Your page;
// staff hear; whoever moved up is drafted for and nothing is sent; an archived event takes nobody new.
//
// HOW IT GOES RED: Your page without the forms (main) → §216 "finds the way to cancel"; PLACE.afterCancel not
// called → "one task" and "one draft"; the archive question taken out of signUp and its lists → "takes nobody".
module.exports.own = async function ({ ok, api, q, ORG, tok, civilPlusDays }) {
  const BASE = process.env.BASE;
  const raw = (method, path, fields, cookie) => fetch(BASE + path, { method, redirect: "manual",
    headers: { ...(fields ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(cookie ? { cookie } : {}) },
    ...(fields ? { body: new URLSearchParams(fields).toString() } : {}) });
  const count = async (sql, p) => Number((await q(sql, p))[0].n);
  const day = civilPlusDays(7);
  const op = (await api("POST", "/volunteer-hub/opportunities", tok, { name: "Fix216 sort", isPublic: true, requiresWaiver: true, location: "Harbor hall" })).body;
  const slot = (await api("POST", "/volunteer-hub/slots", tok, { opportunityId: op.id, date: day, startTime: "09:00", endTime: "12:00", capacity: 1 })).body;
  const [o] = await q("SELECT org_slug FROM orgs WHERE id=$1", [ORG]);
  const base = `/volunteer-with/${o.org_slug}/${op.slug}`, you = `/you/${o.org_slug}`;
  const signUp = async (name, email) => (await raw("POST", `${base}/signup`, { slot: slot.id, name, email })).text();
  const pageFor = async html => {
    const t = /volunteer\/me\?t=([^"&]+)/.exec(html)[1];
    return (await raw("GET", "/volunteer/me?t=" + t)).headers.getSetCookie()[0].split(";")[0];
  };
  const ada = await pageFor(await signUp("Ada Fixlane", "ada.fix216@fleet.invalid"));
  await signUp("Ben Fixmoss", "ben.fix216@fleet.invalid");
  let html = await (await raw("GET", you, null, ada)).text();
  const signup = (/name="signup" value="([^"]+)"/.exec(html) || [])[1];
  ok("§216 Your page finds the way to cancel, asks for the waiver and takes hours", !!signup && /Take me off this shift/.test(html) && /Read and sign the waiver/.test(html) && /Add hours you gave/.test(html));
  await raw("POST", `${you}/waiver`, { signature: "Ada Fixlane" }, ada);
  await raw("POST", `${you}/hours`, { date: civilPlusDays(-3), hours: "2", role: "Sorting" }, ada);
  html = await (await raw("GET", you, null, ada)).text();
  ok("§216 signing takes the waiver card away, and her 2 hours are on file", !/Read and sign the waiver/.test(html)
    && await count(`SELECT COALESCE(SUM(v.hours),0) AS n FROM volunteer_shifts v JOIN donors d ON d.id=v.person_id WHERE v.org_id=$1 AND d.email='ada.fix216@fleet.invalid'`, [ORG]) === 2);
  const first = await raw("POST", `${you}/shift-cancel`, { signup }, ada);
  await raw("POST", `${you}/shift-cancel`, { signup }, ada);
  const rows = await q(`SELECT d.name, s.status FROM volunteer_signups s JOIN donors d ON d.id=s.person_id WHERE s.slot_id=$1 ORDER BY d.name`, [slot.id]);
  ok("§216 she is off and Ben is confirmed", /shift=off/.test(first.headers.get("location")) && rows[0].status === "cancelled" && rows[1].status === "confirmed", rows);
  const tasks = await q(`SELECT title, assigned_to, created_by FROM tasks WHERE org_id=$1 AND title LIKE 'Ada Fixlane can%'`, [ORG]);
  ok("§216 pressed twice, one task, which names both and has an owner", tasks.length === 1 && /Ben Fixmoss came off the waiting list into the place and hasn't been told\./.test(tasks[0].title) && !!tasks[0].assigned_to && tasks[0].created_by === "system:your-page", tasks);
  const drafts = await q(`SELECT subject, body, status, sent_at FROM milestone_drafts WHERE org_id=$1 AND milestone_key LIKE 'vol:place:%' AND subject='You have a place on Fix216 sort'`, [ORG]);
  ok("§216 one draft for Ben, waiting, nothing sent", drafts.length === 1 && drafts[0].status === "pending_review" && !drafts[0].sent_at && drafts[0].subject === "You have a place on Fix216 sort" && /^Hi Ben, a place opened up/.test(drafts[0].body), drafts);
  const listed = async () => (await api("GET", "/volunteer-hub/drafts", tok)).body.drafts.filter(d => d.subject === "You have a place on Fix216 sort").length;
  const before = await listed();
  const [ben] = await q(`SELECT s.id FROM volunteer_signups s WHERE s.slot_id=$1 AND s.status='confirmed'`, [slot.id]);
  await api("POST", `/volunteer-hub/signups/${ben.id}/cancel`, tok, {});
  ok("§216 the draft is listed, and set aside once Ben comes off", before === 1 && await listed() === 0, before);

  // The words for a refused sign-up from Your page.
  await q("UPDATE volunteer_slots SET waitlist=false WHERE id=$1", [slot.id]);
  await signUp("Cal Fixfull", "cal.fix216@fleet.invalid");
  const full = await raw("POST", `${you}/shift-signup`, { slot: slot.id }, ada);
  html = await (await raw("GET", full.headers.get("location"), null, ada)).text();
  ok("§216 a full shift says so, never \"You are on it\"", /That shift is full\./.test(html) && !/You are on it/.test(html));

  // Archived takes nobody new; the same event not archived does (control).
  const ev = (await api("POST", "/events", tok, { name: "Fix216 Gala", date: civilPlusDays(9), eventType: "gala" })).body;
  const gs = (await api("POST", "/volunteer-hub/slots", tok, { opportunityId: op.id, date: civilPlusDays(9), startTime: "17:00", endTime: "21:00", capacity: 5, eventId: ev.id })).body;
  const on = (email) => count(`SELECT COUNT(*)::int AS n FROM volunteer_signups s JOIN donors d ON d.id=s.person_id WHERE s.slot_id=$1 AND d.email=$2 AND s.status<>'cancelled'`, [gs.id, email]);
  const post = (name, email) => raw("POST", `${base}/signup`, { slot: gs.id, name, email });
  await post("Early Fixbird", "early.fix216@fleet.invalid");
  const arch = await api("POST", `/events/${ev.id}/archive`, tok, {});
  ok("§216 Archive says what it closes", /Its 1 coming shift takes nobody new\. The 1 person already signed up hasn't been told\./.test(arch.body.message || ""), arch.body);
  const refused = await (await post("Late Fixlane", "late.fix216@fleet.invalid")).text();
  const listedPage = await (await raw("GET", base)).text();
  await raw("POST", `${you}/shift-signup`, { slot: gs.id }, ada);
  ok("§216 an archived event's shift takes nobody new and is not listed; who was on it stays", /That shift is not here any more/.test(refused) && !listedPage.includes(gs.id)
    && await on("late.fix216@fleet.invalid") === 0 && await on("ada.fix216@fleet.invalid") === 0 && await on("early.fix216@fleet.invalid") === 1);
  await api("POST", `/events/${ev.id}/unarchive`, tok, {});
  await post("Late Fixlane", "late.fix216@fleet.invalid");
  ok("§216 restored, it takes them again", await on("late.fix216@fleet.invalid") === 1);
};
