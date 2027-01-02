// tests/lib/fix311Surveys.js · FIX-311. SENDING A SURVEY ASKS EACH PERSON ONCE.
// Run by tests/survey1-anonymous.test.js, in an org of its own. Made-up people; the mail goes to this file's own catcher.
//
//   once      waiting, sent, dismissed and answered are all left out, with everybody who can't be emailed, and the sentence counts them
//   closed    a draft of a closed survey is refused, one by one and on the list she confirms, and none is made for one
//   sent      somebody who answers while their draft waits, or has a second draft of it, isn't emailed
//   anon      an anonymous survey never uses an answer
//   race      two presses at one moment make one draft a person
//   many      252 people: 200, then the last 50, and the sentence says how many are left
//   kinds     a shift reminder and a winner's pay link still go to somebody who unsubscribed; the rest say why before she confirms
//   together  two old drafts of one survey for one person, pressed 0.5 s apart while the mail service is slow, are one email
//   promise   named stays named once its drafts exist, and the log of an anonymous answer never holds a person's link
//   before    somebody who answered with their email before they were on file isn't asked once they are
//   crowded   16 surveys pressed at one moment are all answered (the lock asks the pool for nothing more)
//   lists     a group's and the volunteers' lists are read the same way
//
// PLANTED before it was trusted, each red: see docs/history/FIX-311.md.
"use strict";
const http = require("http"), crypto = require("crypto"), bcrypt = require("bcryptjs");
const SL = require("../../server/mail/surveyLinks");
const T = crypto.randomBytes(4).toString("hex");
const SECTIONS = [{ id: "s1", title: "", questions: [{ id: "why", type: "short", label: "Why?", required: false }] }];

module.exports = async function run({ ok, api, q, login, civilPlusDays, mailTypesOn, SINK_PORT, BASE }) {
  console.log("\n§FIX-311 each person once");
  const ORG = `org_f311_${T}`, slug = `f311-${T}`, mail = [], pause = { ms: 0 };
  const sink = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => (b += c)); rq.on("end", () => {
    try { mail.push(...[JSON.parse(b)].flat()); } catch { /* not an email */ }
    setTimeout(() => { rs.setHeader("Content-Type", "application/json"); rs.end(`{"id":"em_${mail.length}"}`); }, pause.ms); }); });
  await new Promise((y, n) => sink.on("error", n).listen(SINK_PORT, y));
  try {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address)
             VALUES ($1,'Saltmarsh Youth Arts',$2,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101')`, [ORG, slug]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [`u_${ORG}`, ORG, `f311-${T}@example.org`, bcrypt.hashSync("loadtest1234", 4)]);
    await mailTypesOn(ORG);
    const tok = await login(`f311-${T}@example.org`);
    const day = civilPlusDays(-40);
    const id = k => `d_f311_${T}_${k}`;
    const addr = k => `${k}.${T}@example.org`;
    async function person(k, name, set = "") {
      await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,gift_count,total_giving,last_gift_date) VALUES ($1,$2,$3,$4,'active','["donor"]','system:test','test',1,50,$5)`, [id(k), ORG, name, addr(k), day]);
      if (set) await q(`UPDATE donors SET ${set} WHERE id=$1`, [id(k)]);
    }
    const gift = k => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'check','system:test','test')`, [`g_${id(k)}`, ORG, id(k), day]);
    const survey = async (title, mode = "named", audience = "donors") => (await api("POST", "/surveys", tok, { title, mode, audience, sections: SECTIONS })).body;
    const press = async (s, body = {}) => (await api("POST", `/surveys/${s.id}/drafts`, tok, body));
    const drafts = s => q(`SELECT id, donor_id, status FROM milestone_drafts WHERE org_id=$1 AND milestone_key=$2 ORDER BY donor_id, created_at`, [ORG, `survey:${s.id}`]);
    const draftOf = async (s, k) => (await drafts(s)).find(d => d.donor_id === id(k));
    const send = d => api("POST", `/milestone-drafts/${d.id}/send`, tok, {});
    const plan = ids => api("POST", "/send-plans", tok, { kind: "milestone", ids });
    const mailed = k => mail.filter(m => [m.to].flat().includes(addr(k))).length;
    const answer = (s, k) => fetch(`${BASE}/survey/${slug}/${s.slug}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ t: SL.personalToken(s.id, id(k)), why: "Because" }).toString() });

    // ── once ──
    for (const [k, name, set] of [["wren", "Wren Vale"], ["gil", "Gil Thorn"], ["cy", "Cy Marsh", "do_not_solicit=true"], ["bea", "Bea Lark"],
      ["ida", "Ida Moss", "deceased=true"], ["otis", "Otis Fell", "do_not_contact=true"], ["nell", "Nell Birch", "do_not_email=true"], ["una", "Una Reed"]]) { await person(k, name, set); await gift(k); }
    await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ($1,$2,$3,'unsubscribed','test')`, [`sup_${T}`, ORG, addr("una")]);
    const s = await survey("How are we doing");
    ok("the named answer went in", (await answer(s, "bea")).status === 200);
    const one = await press(s), first = await drafts(s);
    ok("the first press drafts for the three it can ask, and nobody marked", one.status === 201 && first.map(d => d.donor_id).sort().join() === ["cy", "gil", "wren"].map(id).join(), first);
    ok("it says who was left out and why", one.body.sentence === "3 drafts are waiting in Communications for you to read. Nothing goes out until you send them. Left out: 1 has answered and 4 can't be emailed.", one.body.sentence);
    ok("making drafts emails nobody", mail.length === 0, mail.length);
    const wren = await send(await draftOf(s, "wren"));
    ok("a draft still goes when she presses Send", wren.status === 200 && mailed("wren") === 1, wren.body);
    await q(`UPDATE milestone_drafts SET status='dismissed' WHERE id=$1`, [(await draftOf(s, "cy")).id]);
    const two = await press(s), after = await drafts(s);
    ok("pressed again, nobody gets a second draft", two.status === 201 && two.body.drafts === 0 && after.length === 3, after);
    ok("and it says nobody is left, with the state of each", two.body.sentence === "Nobody is left to ask. Left out: 1 has a draft waiting, 1 was sent it, 1 has answered, 1 had their draft dismissed and 4 can't be emailed.", two.body.sentence);
    ok("one is still waiting, so the button to read them shows", two.body.waiting === 1, two.body);

    // ── sent ── (Gil's draft waits; Gil answers meanwhile)
    const gil = await draftOf(s, "gil");
    await answer(s, "gil");
    const g1 = await send(gil), gp = await plan([gil.id]);
    ok("somebody who answered while their draft waited isn't asked", g1.status === 409 && /already answered this survey/.test(g1.body.error) && mailed("gil") === 0, g1.body);
    ok("and the list she confirms says so", gp.body.refused && gp.body.refused[0].why === "They have already answered this survey." && !gp.body.recipients.length, gp.body);
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,'How are we doing','Hello','pending_review','survey','system:test','test')`, [`md_${T}_2`, ORG, id("wren"), `survey:${s.id}`]);
    const w2 = await send({ id: `md_${T}_2` });
    ok("a second draft an older press left isn't sent to somebody who was sent it", w2.status === 409 && /already sent this survey/.test(w2.body.error) && mailed("wren") === 1, w2.body);
    await q(`DELETE FROM milestone_drafts WHERE id=$1`, [`md_${T}_2`]);

    // ── closed ──
    const c = await survey("Closing soon"); await press(c);
    await api("PUT", `/surveys/${c.id}`, tok, { status: "closed" });
    const cd = await draftOf(c, "gil"), shut = await send(cd), sp = await plan([cd.id]);
    ok("a draft of a closed survey is refused, with the reason", shut.status === 409 && shut.body.error === "That survey is closed, so its link has nothing to answer. Reopen the survey, or dismiss this draft. Nothing was sent." && mailed("gil") === 0, shut.body);
    ok("the list she confirms leaves it out too", sp.body.refused && sp.body.refused[0].why === "That survey is closed." && !sp.body.recipients.length, sp.body);
    const before = (await drafts(c)).length, no = await press(c);
    ok("no drafts are made for a closed survey, and it says so", no.status === 409 && no.body.sentence === "This survey is closed, so there is nothing to ask. Reopen it first. No drafts were made." && (await drafts(c)).length === before, no.body);
    await api("PUT", `/surveys/${c.id}`, tok, { status: "open" });
    ok("reopened, that same draft goes", (await send(cd)).status === 200 && mailed("gil") === 1, mailed("gil"));

    // ── anon ──
    const a = await survey("Tell us quietly", "anonymous");
    await answer(a, "wren");
    const an = await press(a);
    ok("an anonymous survey never uses an answer: everybody is asked, and no count hints at one", (await draftOf(a, "wren")) && an.body.drafts === 4 && !/answered/.test(an.body.sentence), an.body);

    await fetch(`${BASE}/survey/${slug}/${a.slug}?t=${encodeURIComponent(SL.personalToken(a.id, id("gil")))}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "why=Quietly" });
    let log = [];
    for (let i = 0; i < 50 && log.length < 2; i++) { log = await q(`SELECT request_path FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE $2`, [ORG, `/survey/%/${a.slug}%`]); if (log.length < 2) await new Promise(r => setTimeout(r, 100)); }
    ok("an anonymous answer opened from a person's own link is logged without that link", log.length === 2 && log.every(l => !l.request_path.includes("?") && !l.request_path.includes(id("gil"))), log);

    // ── promise ──
    const pr = await survey("Named for good"), edit = (x, mode) => api("PUT", `/surveys/${x.id}`, tok, { title: x.title, mode, audience: "donors", sections: SECTIONS });
    ok("before any draft, named can become anonymous and back", (await edit(pr, "anonymous")).status === 200 && (await edit(pr, "named")).status === 200);
    await press(pr);
    const flip = await edit(pr, "anonymous");
    ok("once its drafts say it is named, it stays named, with the reason", flip.status === 409 && flip.body.sentence === "Emails for this survey already say it is named. Make a new survey to ask it the other way."
      && (await q(`SELECT mode FROM surveys WHERE id=$1`, [pr.id]))[0].mode === "named", flip.body);
    ok("its words can still change", (await edit({ ...pr, title: "Named for good, again" }, "named")).status === 200);

    // ── together ──
    const tw = await draftOf(pr, "wren"), had = mailed("wren");
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,'Named for good','Hello','pending_review','survey','system:test','test')`, [`md_${T}_3`, ORG, id("wren"), `survey:${pr.id}`]);
    pause.ms = 1500;
    const pair = await Promise.all([send(tw), new Promise(r => setTimeout(r, 500)).then(() => send({ id: `md_${T}_3` }))]);
    pause.ms = 0;
    ok("two old drafts of one survey for one person, pressed together, are one email", mailed("wren") === had + 1 && pair.map(x => x.status).join() === "200,409", { mails: mailed("wren") - had, answers: pair.map(x => [x.status, x.body.error]) });

    // ── before ──
    const be = await survey("Before they were on file");
    await fetch(`${BASE}/survey/${slug}/${be.slug}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ __name: "Lou Finch", __email: addr("lou"), why: "Because" }).toString() });
    await person("lou", "Lou Finch");
    const lou = await press(be, { donorIds: [id("lou")] });
    ok("somebody who answered before they were on file isn't asked again", lou.body.sentence === "Nobody is left to ask. Left out: 1 has answered.", lou.body);
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,'Before','Hello','pending_review','survey','system:test','test')`, [`md_${T}_4`, ORG, id("lou"), `survey:${be.id}`]);
    const lp = await plan([`md_${T}_4`]), ls = await send({ id: `md_${T}_4` });
    ok("nor sent a draft that was waiting, on the list or at the press", lp.body.refused?.[0]?.why === "They have already answered this survey." && ls.status === 409 && mailed("lou") === 0, [lp.body, ls.body]);

    // ── kinds ──
    const K = [["a", "wren", "milestone:x", "task"], ["b", "ida", "milestone:x", "task"], ["c", "nell", "milestone:y", "task"], ["d", "otis", `shift:${T}`, "volunteer_reminder"], ["e", "nell", `auction-winner:${T}`, "task"], ["f", "una", "milestone:z", "task"]];
    for (const [k, who, key, src] of K) await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'Hello there','pending_review',$6,'system:test','test')`, [`md_${T}_${k}`, ORG, id(who), key, `Hello ${k}`, src]);
    const kp = await plan(K.map(x => `md_${T}_${x[0]}`)), why = Object.fromEntries((kp.body.refused || []).map(r => [r.name, r.why]));
    ok("the list she confirms is the ordinary email, the shift reminder and the pay link", kp.body.count === 3 && kp.body.recipients.map(r => r.name).sort().join() === "Nell Birch,Otis Fell,Wren Vale", kp.body);
    ok("and each of the others has its reason before she confirms", why["Ida Moss"] === "They are marked deceased." && why["Nell Birch"] === "They unsubscribed from your email." && why["Una Reed"] === "They unsubscribed from your email.", why);
    const was = mail.length, went = await api("POST", `/send-plans/${kp.body.planId}/commit`, tok, {});
    for (let i = 0; i < 80 && mail.length < was + 3; i++) await new Promise(r => setTimeout(r, 100));
    ok("what goes is that list", mail.length === was + 3 && ["Hello a", "Hello d", "Hello e"].every(x => mail.some(m => m.subject === x)), { status: went.status, body: went.body, subjects: mail.slice(was).map(m => m.subject) });

    // ── lists ──
    const grp = (await api("POST", "/groups", tok, { name: "Harbor friends", kind: "static" })).body, gid = (grp.group || grp).id;
    await api("POST", `/groups/${gid}/members`, tok, { donorIds: [id("wren"), id("nell")] });
    const gs = await survey("For a group", "named", `group:${gid}`), gr = await press(gs);
    ok("a group's list", gr.body.sentence === "1 draft is waiting in Communications for you to read. Nothing goes out until you send it. Left out: 1 can't be emailed.", gr.body);
    const vs = await survey("For volunteers", "named", "volunteers"), v0 = await press(vs);
    ok("an empty list says so", v0.body.sentence === "Nobody with an email address is in this survey's list.", v0.body);
    await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,created_by,created_by_name) SELECT $1||i,$2,$3,$4,2,'system:test','test' FROM generate_series(1,2) i`, [`vs_${T}_`, ORG, id("wren"), day]);
    const v1 = await press(vs);
    ok("a volunteer with two shifts gets one", v1.body.drafts === 1 && (await drafts(vs)).length === 1, v1.body);

    // ── race, then many ──
    const crowd = (from, to) => q(`WITH p AS (INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,gift_count,total_giving,last_gift_date)
        SELECT $1||i,$2,'Person '||i,'p'||i||'.'||$3||'@example.org','active','["donor"]','system:test','test',1,50,$4 FROM generate_series($5::int,$6::int) i RETURNING id)
      INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT 'g_'||id,$2,id,50,$4,'check','system:test','test' FROM p`, [id("p"), ORG, T, day, from, to]);
    await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);   // the crowd only
    await crowd(1, 60);
    const r = await survey("Two presses"), both = await Promise.all([press(r), press(r)]), rd = await drafts(r);
    ok("two presses at the same moment make one draft a person", rd.length === 60 && new Set(rd.map(d => d.donor_id)).size === 60, { drafts: rd.length, answers: both.map(x => x.body.drafts) });
    await crowd(61, 252);
    const m = await survey("Everybody");
    await press(m, { donorIds: [id("p1"), id("p2")] });
    await q(`UPDATE milestone_drafts SET status='sent', sent_at=NOW() WHERE org_id=$1 AND milestone_key=$2`, [ORG, `survey:${m.id}`]);
    const m1 = await press(m);
    ok("252 people: 200 drafts, and how many are left", m1.body.drafts === 200 && m1.body.sentence === "200 drafts are waiting in Communications for you to read. Nothing goes out until you send them. 50 more people are left. Press Send this survey again for the next ones. Left out: 2 were sent it.", m1.body);
    const m2 = await press(m), md = await drafts(m);
    ok("pressed again, the last 50", m2.body.drafts === 50 && m2.body.sentence === "50 drafts are waiting in Communications for you to read. Nothing goes out until you send them. Left out: 200 have a draft waiting and 2 were sent it.", m2.body);
    ok("everybody has one, and nobody two", md.length === 252 && new Set(md.map(d => d.donor_id)).size === 252, md.length);
    const many = []; for (let i = 0; i < 16; i++) many.push(await survey(`Rush ${i}`));
    const rush = await Promise.all(many.map(x => press(x, { donorIds: [id("p1"), id("p2")] })));
    ok("16 surveys pressed at the same moment are all answered", rush.every(x => x.status === 201 && x.body.drafts === 2), rush.map(x => x.status));
  } finally {
    await new Promise(y => { sink.close(y); sink.closeAllConnections && sink.closeAllConnections(); });
    for (let i = 0; i < 3; i++) for (const t of ["send_confirms", "milestone_drafts", "interactions", "survey_responses", "surveys", "volunteer_shifts", "group_members", "groups", "gifts", "email_suppressions", "fin_audit_log", "donors", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  }
};
