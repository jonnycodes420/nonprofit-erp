// tests/lib/fix201Checks.js · FIX-201. A CAMPAIGN SOMEBODY SENT REACHES ITS WHOLE LIST ONCE, EVEN WHEN STEWARD RESTARTS PARTWAY.
// Run by tests/fix201-campaign-restart.test.js (§7 to §12), because it stops this process's own queue for good: from
// then on this process is the web server, and worker.js runs beside it and is stopped the way a deploy or a crash stops it.
//
// HOW IT GOES RED: on main nothing carries on, so §7 to §11 fail. §12 is red on this build as it was before its review. Planted, each seen red: a new key each time an email is
// asked for (§8), the audience read again in place of the kept list (§7), the job queued outside the press's own save (§10).
"use strict";
const path = require("path");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");
const ROOT = path.join(__dirname, "..", "..");

async function server({ ok, api, login, q, wait, mailTypesOn, MAIL, KEYS, ASKED, setHook, NEWS, run, sys, PW }) {
  const JQ = require("../../server/jobs/jobQueue");
  await JQ.stop({ graceMs: 5000 });
  const until = async (fn, ms = 60000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; };
  const part = async (title, fn) => { console.log("\n" + title); try { await fn(); } catch (e) { ok(`${title.split(" ")[0]} ran to its end`, false, e.message); } };

  // ── the worker, a process of its own ──
  const kids = [];
  process.on("exit", () => { for (const k of kids) if (k.exitCode === null) k.kill("SIGKILL"); });
  const worker = async (extra = {}) => {
    const [port] = await require("./freePorts")(1);
    const c = spawn(process.execPath, ["worker.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PORT: String(port), BASE: `http://localhost:${port}`, WORKER_CONCURRENCY: "6", DB_POOL_MAX: "8", JOB_POLL_MS: "200", JOB_BACKOFF_MS: "200", JOB_REAP_MS: "1000", ...extra } });
    kids.push(c); c.log = ""; for (const s of [c.stdout, c.stderr]) s.on("data", d => { c.log = (c.log + d).slice(-20000); });
    c.gone = new Promise(r => c.on("exit", r));
    if (!await until(async () => (await fetch(`http://localhost:${port}/ready`).catch(() => null))?.status === 200, 120000)) throw new Error("the worker never started: " + c.log.slice(-400));
    return c;
  };
  const stop = async (c, sig = "SIGTERM") => { c.kill(sig); await c.gone; };

  // ── one organization, its admin, its people and its email ──
  const at = (o, who) => `${who}.${o.key}@fix201.invalid`;
  const place = async (key, n, { press = true, segment = { mode: "everyone" }, scheduled = false } = {}) => {
    const o = { key: key + run, n }; o.id = "org_f201_" + o.key; o.camp = null; o.d = i => `d_f201_${o.key}_${i}`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein)
             VALUES ($1,'Cut Off Arts',$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Cut Off Arts Inc','12-3456782')`, [o.id]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')`, ["u_" + o.key, o.id, at(o, "rae"), bcrypt.hashSync(PW, 4)]);
    await mailTypesOn(o.id, "everyone");
    // Everybody is added a minute after the one before, so the email goes p0, p1, p2 …
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_at,created_by,created_by_name)
             SELECT 'd_f201_' || $2 || '_' || i, $1, 'Person ' || i, 'p' || i || '.' || $2 || '@fix201.invalid', 'active', '["donor"]'::jsonb, 100, 1, NOW() - INTERVAL '100 days' + i * INTERVAL '1 minute', ${sys} FROM generate_series(0, $3::int - 1) i`, [o.id, o.key, n]);
    o.tok = await login(at(o, "rae"), PW);
    o.camp = (await api("POST", "/campaigns", o.tok, { name: "Winter news", subject: "News from the garden", segment, emailBlocks: NEWS, body: "" })).body.id;
    if (scheduled) await q(`UPDATE campaigns SET status='scheduled', scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [o.camp]);
    else if (press) o.press = await api("POST", `/campaigns/${o.camp}/send`, o.tok, {});
    return o;
  };
  const mine = (o, from = 0) => MAIL.slice(from).filter(m => m.to.endsWith(`.${o.key}@fix201.invalid`) && !m.to.startsWith("rae."));
  const got = (o, who) => mine(o).filter(m => m.to === at(o, who)).length;
  const once = (o, n = o.n) => { const t = mine(o).map(m => m.to); return t.length === n && new Set(t).size === n; };
  const row = async o => (await q(`SELECT status, recipient_count FROM campaigns WHERE id=$1`, [o.camp]))[0];
  const over = o => until(async () => ["sent", "failed"].includes((await row(o)).status));
  const said = async o => (await api("GET", `/campaigns/${o.camp}`, o.tok)).body;
  const sends = async o => (await q(`SELECT * FROM campaign_sends WHERE campaign_id=$1 ORDER BY created_at`, [o.camp]));
  const whys = async o => new Map((await q(`SELECT donor_id, failure_reason AS why, sent_at IS NOT NULL AS went FROM campaign_recipients WHERE campaign_id=$1`, [o.camp])).map(r => [r.donor_id, r]));
  const jobs = async o => (await q(`SELECT id, status FROM job_queue WHERE org_id=$1 AND name='campaignSend'`, [o.id]));
  // Had it already, as an earlier turn would have left it.
  const had = (o, a, b) => q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,address_key,sent_at)
      SELECT 'cr_' || id, org_id, $2, id, email, LOWER(email), NOW() FROM donors WHERE org_id=$1 AND id = ANY(SELECT 'd_f201_' || $3 || '_' || i FROM generate_series($4::int, $5::int) i)`, [o.id, o.camp, o.key, a, b]);

  const slowly = ms => async m => (/@fix201\.invalid$/.test(m.to) ? () => wait(ms) : null);
  let K = null, dep, tbl;

  await part("§7 stopped by a deploy partway, and started again", async () => {
    dep = await place("dep", 12); tbl = await place("tbl", 13, { segment: { mode: "byStage", stages: ["active"] } });
    setHook(slowly(250));
    K = await worker();
    await until(() => mine(dep).length >= 2 && mine(tbl).length >= 2);
    await stop(K);
    const cut = [mine(dep).length, mine(tbl).length], way = await said(dep);
    ok("§7 it was cut off partway, and the row says how far it has got, of the number pressed", cut.every(n => n >= 2 && n < 9) && way.status === "sending" && way.delivery.sentence === `Sending · ${cut[0]} of 12 so far`, [cut, way.delivery]);
    // While it was stopped (p0 to p8 at the most have it): one of everything that can change about somebody.
    const set = (i, x) => q(`UPDATE donors SET ${x} WHERE id=$1`, [tbl.d(i)]);
    const first = cut[1];   // the first who hasn't had it
    tbl.at = Object.fromEntries(["unsub", "contact", "died"].map((k, i) => [k, first + i])); Object.assign(tbl.at, { trash: 12, moved: 11, left: 10 });
    ok("§7 (there is somebody left for each)", first + 3 <= 10, first);
    await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ($1,$2,$3,'unsubscribed','test')`, ["es_" + tbl.key, tbl.id, at(tbl, "p" + tbl.at.unsub)]);
    await set(tbl.at.contact, "do_not_contact=true"); await set(tbl.at.died, "deceased=true"); await set(tbl.at.trash, "deleted_at=NOW()");
    await set(tbl.at.moved, `email='moved.${tbl.key}@fix201.invalid'`); await set(tbl.at.left, "stage='lapsed'");
    await set(0, `email='p0new.${tbl.key}@fix201.invalid'`);   // had it already, and moved since
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name) SELECT $1 || x, $2, 'New ' || x, x || '.' || $3 || '@fix201.invalid', CASE x WHEN 'kept' THEN 'lapsed' ELSE 'active' END, '["donor"]'::jsonb, 100, 1, ${sys} FROM unnest(ARRAY['joined','kept']) x`, [tbl.d(""), tbl.id, tbl.key]);
    const merged = async (kept, gone) => { await q(`INSERT INTO donor_merges (id,org_id,kept_id,merged_id,kept_before,merged_before,moved,set_aside,created_by,created_by_name) VALUES ($1,$2,$3,$4,'{}','{}','{}','{}',${sys})`, ["dm_" + gone, tbl.id, kept, gone]); await q(`DELETE FROM donors WHERE id=$1`, [gone]); };
    await merged(tbl.d("kept"), tbl.d(9));    // into somebody who wasn't on the list
    await merged(tbl.d(1), tbl.d(8));         // into somebody who already has it
    await q(`UPDATE campaigns SET name='Renamed since', subject='Other words' WHERE id=$1`, [tbl.camp]);
    K = await worker({ JOB_STALE_MS: "3000" });
    await over(dep); await over(tbl);
    ok("§7 everybody gets it once, and the number is the number pressed", once(dep) && dep.press.body.recipientCount === 12 && Number((await row(dep)).recipient_count) === 12 && (await said(dep)).delivery.sentence === "Sent to 12", [mine(dep).length, await row(dep)]);
    const w = await whys(tbl), why = i => (w.get(tbl.d(i)) || {}).why;
    ok("§7 unsubscribed, do not contact, died, in the Trash: nobody is mailed, and each row says why", ["unsub", "contact", "died", "trash"].every(k => !got(tbl, "p" + tbl.at[k]))
      && why(tbl.at.unsub) === "suppressed: unsubscribed" && why(tbl.at.contact) === "suppressed: do_not_contact" && why(tbl.at.died) === "suppressed: deceased" && why(tbl.at.trash) === "suppressed: in_trash", Object.entries(tbl.at).map(([k, i]) => [k, why(i)]));
    ok("§7 merged since: the person they were merged into gets it, unless they already had", got(tbl, "kept") === 1 && !got(tbl, "p9") && got(tbl, "p1") === 1 && !got(tbl, "p8"), mine(tbl).map(m => m.to));
    ok("§7 a new address gets it, and somebody who already had it gets nothing at theirs", got(tbl, "moved") === 1 && !got(tbl, "p11") && got(tbl, "p0") === 1 && !got(tbl, "p0new"), mine(tbl).map(m => m.to));
    ok("§7 somebody who left the audience still gets it, and somebody who joined doesn't", got(tbl, "p10") === 1 && !got(tbl, "joined"), [got(tbl, "p10"), got(tbl, "joined")]);
    ok("§7 and nobody twice, with the words that were sent", new Set(mine(tbl).map(m => m.to)).size === mine(tbl).length && mine(tbl).every(m => m.subject === "News from the garden"), mine(tbl).map(m => m.subject));
  });

  await part("§8 killed while an email was on its way", async () => {
    let hang = true; const held = new Set();
    // p2's email is taken, and the answer never comes. The worker dies with both in the air.
    setHook(async m => (hang && /^p2\.(kil|oth)/.test(m.to) ? () => { held.add(m.to); return until(() => !hang, 90000); } : null));
    const kil = await place("kil", 6), oth = await place("oth", 6);
    await until(() => held.size === 2); await stop(K, "SIGKILL"); hang = false;
    for (const [k, v] of KEYS) if (v.to === at(oth, "p2")) v.b = "other words";   // the service remembers this one with other words
    setHook(null);
    K = await worker({ JOB_STALE_MS: "3000" });
    await over(kil); await over(oth);
    const again = o => ASKED.filter(a => a.to === at(o, "p2"));
    ok("§8 everybody has it once, the one in the air included: asked for again with the same key and the same words", once(kil) && again(kil).length === 2 && new Set(again(kil).map(a => a.k)).size === 1 && !!again(kil)[0].k && again(kil)[1].answer === "the same" && Number((await row(kil)).recipient_count) === 6, [mine(kil).length, again(kil)]);
    ok("§8 nobody else is asked for twice", ASKED.filter(a => a.to.endsWith(`.${kil.key}@fix201.invalid`)).length === 7, ASKED.length);
    const w = (await whys(oth)).get(oth.d(2)), d = (await said(oth)).delivery;
    ok("§8 a key refused for other words stays May have gone, and never gets a new key", got(oth, "p2") === 1 && new Set(again(oth).map(a => a.k)).size === 1 && !w.went && /^unsure: /.test(w.why) && d.reasons.some(r => r.n === 1 && /^May have gone/.test(r.reason)), [again(oth), w, d]);
    // No key (from before this build), and one the service may have forgotten: neither is asked for.
    const old = await place("old", 3, { press: false });
    for (const [i, key] of [[0, null], [1, "NOW() - INTERVAL '23 hours 1 minute'"]]) await q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,address_key,send_key_at,send_asks) VALUES ($1,$2,$3,$4,$5,$5,${key || "NULL"},1)`, [`cr_${old.key}_${i}`, old.id, old.camp, old.d(i), at(old, "p" + i)]);
    await api("POST", `/campaigns/${old.camp}/send`, old.tok, {}); await over(old);
    ok("§8 a row with no key, or one over 23 hours old, isn't asked for", ASKED.filter(a => a.to.endsWith(`.${old.key}@fix201.invalid`)).map(a => a.to).join() === at(old, "p2"), ASKED.slice(-3));
    await stop(K); K = null;
  });

  await part("§9 what stops it, and the two ways on", async () => {
    const S = {}, lift = {}, full = new Set();
    const WORDS = { late: /more than an hour/, quota: /reached its limit/, tries: /tried five times/, unpaid: /subscription isn't active/, address: /no mailing address/, off: /Donor mail is off/, gone: /is archived/, before: /cut off partway, and some/, ended: /more than an hour/, oldend: /cut off partway, and some/ };
    const org = (o, x) => q(`UPDATE orgs SET ${x} WHERE id=$1`, [o.id]);
    for (const k of Object.keys(WORDS)) { S[k] = await place(k, 6, { press: !/before|oldend/.test(k) }); await had(S[k], 0, 1); }
    for (const k of ["late", "ended"]) await q(`UPDATE campaign_sends SET moved_at=NOW() - INTERVAL '61 minutes' WHERE campaign_id=$1`, [S[k].camp]);
    full.add(S.quota.key); lift.quota = async () => full.clear();
    setHook(async m => ([...full].some(k => m.to.endsWith(`.${k}@fix201.invalid`)) ? { status: 429, body: { statusCode: 429, name: "daily_quota_exceeded", message: "You have reached your daily email sending quota." } } : null));
    await q(`UPDATE job_queue SET status='dead', attempts=5, failed_at=NOW(), last_error='made to fail' WHERE org_id=$1 AND name='campaignSend'`, [S.tries.id]);
    await q(`UPDATE campaign_sends SET created_at=NOW() - INTERVAL '5 minutes', moved_at=NOW() - INTERVAL '5 minutes' WHERE campaign_id=$1`, [S.tries.camp]);
    await org(S.unpaid, "subscription_status='past_due', grace_until=NULL"); lift.unpaid = () => org(S.unpaid, "subscription_status='active'");
    await org(S.address, "receipt_address=NULL"); lift.address = () => org(S.address, "receipt_address='12 Quay Street, Saltmarsh, ME 04101'");
    await org(S.off, "emails_enabled=false"); lift.off = () => org(S.off, "emails_enabled=true");
    await org(S.gone, "archived_at=NOW()"); lift.gone = () => org(S.gone, "archived_at=NULL");
    for (const k of ["before", "oldend"]) { await q(`UPDATE campaigns SET status='sending', updated_at=NOW() - INTERVAL '3 hours' WHERE id=$1`, [S[k].camp]); await q(`UPDATE campaign_recipients SET sent_at=NULL, address_key=NULL WHERE campaign_id=$1 AND donor_id=$2`, [S[k].camp, S[k].d(1)]); }
    const from = MAIL.length;
    K = await worker();
    await require("../../routes/jobs").processScheduledCampaigns();   // the five-minute pass
    const kept = Object.keys(WORDS).filter(k => !/before|oldend/.test(k));
    await until(async () => { for (const k of kept) if ((await sends(S[k]))[0].state !== "stopped") return false; return true; }, 30000);
    await require("../../routes/jobs").processScheduledCampaigns();   // and again: nothing starts by itself, and nobody is told twice
    await wait(1500);
    await lift.gone();   // nobody can sign in to an archived one
    const bad = [];
    for (const [k, words] of Object.entries(WORDS)) {
      const d = (await said(S[k])).delivery || {}, tasks = await q(`SELECT title, created_by FROM tasks WHERE org_id=$1 AND title='Finish sending Winter news' AND COALESCE(done,0)=0`, [S[k].id]);
      const older = /before|oldend/.test(k), sentence = older ? "Stopped · sent to 1" : "Stopped · sent to 2 of 6";
      if (d.sentence !== sentence || !words.test(d.stoppedWhy || "") || (older ? d.left != null : d.left !== 4) || tasks.length !== (k === "gone" ? 0 : 1) || tasks.some(t => t.created_by !== "system:campaign-send")) bad.push([k, d, tasks]);
    }
    ok("§9 each of the ten stops, says why and how many haven't had it, and gives an admin one task", !bad.length, bad);
    ok("§9 and nobody was mailed by itself", MAIL.length === from, MAIL.slice(from).map(m => m.to));
    for (const k of Object.keys(lift)) await lift[k]();
    bad.length = 0;
    for (const k of Object.keys(WORDS).filter(k => !/end/.test(k))) {
      const o = S[k], n = 4, who = (await api("GET", `/campaigns/${o.camp}/who`, o.tok)).body, was = mine(o).length;
      const press = expect => api("POST", `/campaigns/${o.camp}/send`, o.tok, { expect });
      const wrong = await press({ who: who.who, count: who.count + 1 }), two = await Promise.all([press({ who: who.who, count: who.count }), press({ who: who.who, count: who.count })]);
      await over(o); const third = await press();
      if (who.count !== n || !who.rest || wrong.status !== 409 || two.map(r => r.status).sort().join() !== "200,409" || third.status === 200 || mine(o).length - was !== n || [2, 3, 4, 5].some(i => got(o, "p" + i) !== 1) || got(o, "p0") || got(o, "p1")
        || (await q(`SELECT 1 FROM tasks WHERE org_id=$1 AND title='Finish sending Winter news' AND COALESCE(done,0)=0`, [o.id])).length) bad.push([k, { count: who.count, rest: who.rest, wrong: wrong.status, two: two.map(r => r.status), third: third.status, mailed: mine(o).length - was, now: (await said(o)).delivery }]);
    }
    ok("§9 Send the rest finishes each of them once: a press that saw another number sends nothing, two presses are one, and its task closes", !bad.length, bad);
    const before = (await whys(S.before)).get(S.before.d(1));
    ok("§9 in one from before this build, somebody whose email was on its way is left alone", !before.went && !before.why && (await said(S.before)).delivery.reasons.some(r => /^May have gone/.test(r.reason)), before);
    const e = await api("POST", `/campaigns/${S.ended.camp}/end-send`, S.ended.tok, {}), e2 = await api("POST", `/campaigns/${S.oldend.camp}/end-send`, S.oldend.tok, {}), twice = await api("POST", `/campaigns/${S.ended.camp}/end-send`, S.ended.tok, {}), late = await api("POST", `/campaigns/${S.ended.camp}/send`, S.ended.tok, {});
    await wait(1000);
    const d = (await said(S.ended)).delivery, d2 = (await said(S.oldend)).delivery;
    ok("§9 Don't send the rest mails nobody, and says so on each row", e.status === 200 && e2.status === 200 && twice.status === 409 && late.status !== 200 && !mine(S.ended).length && !mine(S.oldend).length && d.sentence === "Sent to 2 of 6 · 4 not sent" && JSON.stringify(d.reasons) === JSON.stringify([{ reason: "Not sent: the rest of this email was ended", n: 4 }]) && /^Sent to 1/.test(d2.sentence)
      && !(await q(`SELECT 1 FROM tasks WHERE org_id = ANY($1) AND title='Finish sending Winter news' AND COALESCE(done,0)=0`, [[S.ended.id, S.oldend.id]])).length, [e.status, e2.status, twice.status, late.status, d, d2]);
    await stop(K); K = null;
  });

  await part("§10 the press, the list and the job are one save", async () => {
    const SEND = require("../../server/outreach/campaignSend"), keep = SEND.keep, J = require("../../routes/jobs");
    setHook(null);
    const now = await place("now", 4, { press: false }), sch = await place("sch", 4, { scheduled: true });
    const nothing = async (o, status) => (await row(o)).status === status && !(await sends(o)).length && !(await jobs(o)).length;
    // Stopped after the list is kept and before the save is finished: none of it happened.
    SEND.keep = async (...a) => { await keep(...a); throw new Error("the server stopped here"); };
    const r = await api("POST", `/campaigns/${now.camp}/send`, now.tok, {}); await J.processScheduledCampaigns(); SEND.keep = keep;
    ok("§10 stopped before it is saved: a pressed one is still a draft, a scheduled one still scheduled, with no list and no job", r.status === 500 && await nothing(now, "draft") && await nothing(sch, "scheduled"), [r.status, await row(now), await row(sch), await jobs(now), await jobs(sch)]);
    await api("POST", `/campaigns/${now.camp}/send`, now.tok, {}); await J.processScheduledCampaigns();
    const saved = [(await row(now)).status, (await row(sch)).status, (await jobs(now)).length, (await jobs(sch)).length, mine(now).length + mine(sch).length];
    K = await worker(); await over(now); await over(sch);
    ok("§10 stopped after: it is sending, with a job, nobody mailed by the web server, and the next worker sends it once", saved.join() === "sending,sending,1,1,0" && once(now) && once(sch), [saved, mine(now).length, mine(sch).length]);
    await stop(K); K = null;
  });

  await part("§11 three sizes, each in several turns", async () => {
    const SIZES = [["forty", 40, 0], ["two", 2000, 1940], ["twenty", 20000, 19940]], P = [];
    for (const [k, n, done] of SIZES) { const o = await place(k, n); await q("ANALYZE donors"); if (done) await had(o, 0, done - 1); P.push([o, n, done]); }   // ANALYZE: or a new table's plan takes up to a minute to save 20,000 rows
    setHook(slowly(60));
    K = await worker({ CAMPAIGN_TURN_MS: "800" });
    for (const [o, n, done] of P) {
      await until(async () => (await row(o)).status === "sent", 90000);
      const turns = (await jobs(o)).length;
      ok(`§11 ${n} people, ${n - done} still to mail: ${turns} turns, and each once`, turns >= 3 && once(o, n - done) && Number((await row(o)).recipient_count) === n && o.press.body.recipientCount === n, [turns, mine(o).length, await row(o)]);
    }
    await stop(K); K = null;
  });
  await part("§12 what the separate review found", async () => {
    require("../helpers").queueAutoDrain(false);   // no worker runs between the two, so nothing here waits for one
    const dup = o => { const t = mine(o).map(m => m.to); return t.filter((x, i) => t.indexOf(x) !== i); }, hi = h => (/Hello ([^,<]+),/.exec(String(h || "").replace(/<[^>]+>/g, " ")) || [])[1];
    const share = (o, i, j) => q(`UPDATE donors SET email=(SELECT email FROM donors WHERE id=$2) WHERE id=$1`, [o.d(i), o.d(j)]);
    const press = o => api("POST", `/campaigns/${o.camp}/send`, o.tok, {});
    // off (mto): p2's email is taken and never answered, then somebody turns Campaign emails off. rmv, ers: p3 is at p0's address, and p0 has it.
    const off = await place("mto", 5, { press: false }), rmv = await place("rmv", 6, { press: false }), ers = await place("ers", 6, { press: false });
    for (const o of [rmv, ers]) await share(o, 3, 0);
    let hang = true, held = 0;
    setHook(async m => (hang && /^p2\.(mto|rmv|ers)/.test(m.to) ? () => { held++; return until(() => !hang, 90000); } : null));
    for (const o of [off, rmv, ers]) await press(o);
    K = await worker(); await until(() => held === 3); await stop(K, "SIGKILL"); hang = false;
    await q(`UPDATE org_mail_types SET is_on=false WHERE org_id=$1 AND type_key='campaign'`, [off.id]);
    await q(`DELETE FROM interactions WHERE donor_id=$1`, [rmv.d(0)]); await q(`DELETE FROM donors WHERE id=$1`, [rmv.d(0)]);
    const gone = await api("POST", `/donors/${ers.d(0)}/erase`, ers.tok, { confirm: "ERASE", askedBy: "donor_email" });
    ok("§12 (erased, and its row with it)", gone.status === 200 && !(await whys(ers)).has(ers.d(0)), [gone.status, gone.body]);
    const kept = await q(`SELECT address_hash AS h FROM campaign_used WHERE campaign_id=$1`, [ers.camp]).catch(() => []);
    ok("§12 what is kept of a used address can't be read", kept.length >= 3 && kept.every(r => /^[0-9a-f]{64}$/.test(r.h)), kept);
    // ref: the service refuses p1, over many turns. off2: due with Donor mail off. trio: three at one address, one of them dead.
    setHook(async m => (/^p1\.ref/.test(m.to) ? { status: 422, body: { statusCode: 422, name: "validation_error", message: "Invalid `to` field." } } : /\.ref/.test(m.to) ? () => wait(100) : null));
    const ref = await place("ref", 24), due = await place("due", 4, { scheduled: true }), trio = await place("trio", 3, { press: false });
    await q(`UPDATE orgs SET emails_enabled=false WHERE id=$1`, [due.id]); await require("../../routes/jobs").processScheduledCampaigns();
    await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'H',${sys})`, ["h_" + trio.key, trio.id]);
    for (const [i, n] of ["Kit Moss", "Lee Moss", "Old Moss"].entries()) await q(`UPDATE donors SET name=$2, email=$3, household_id=$4, deceased=$5 WHERE id=$1`, [trio.d(i), n, at(trio, "moss"), "h_" + trio.key, i === 2]);
    const pv = (await api("POST", `/campaigns/${trio.camp}/preview`, trio.tok, {})).body; await press(trio);
    K = await worker({ JOB_STALE_MS: "3000", CAMPAIGN_TURN_MS: "400" });
    for (const o of [off, rmv, ers, ref, trio]) await over(o);
    await until(async () => (await sends(due))[0].state === "stopped");
    await stop(K); K = null; setHook(null);
    const copies = await q(`SELECT id, donor_id FROM mail_blocked WHERE org_id=$1 AND sent_at IS NULL`, [off.id]);
    ok("§12 Campaign emails off: the rest wait as held copies, and the one that may have gone has none", copies.length === 2 && !copies.some(c => c.donor_id === off.d(2)) && /^(unsure: |$)/.test((await whys(off)).get(off.d(2)).why || ""), copies);
    for (const c of copies) await api("POST", `/going-out/held/${c.id}/send`, off.tok, { confirm: true });
    ok("§12 every held copy let go: everybody once", once(off), mine(off).map(m => m.to));
    await require("../../server/mail/sendGate").recordOrgOff({ _stewardOrgId: off.id, _stewardKind: "campaign", _stewardDonorId: off.d(2), _stewardNeverHold: true, to: at(off, "p2"), subject: "x", html: "x" });
    ok("§12 nor when Donor mail goes off at that moment", !(await q(`SELECT 1 FROM mail_blocked WHERE org_id=$1 AND donor_id=$2`, [off.id, off.d(2)])).length);
    for (const [o, how] of [[rmv, "removed for good"], [ers, "erased"]]) ok(`§12 the one who had it is ${how}: nobody else at the address is mailed`, !dup(o).length && mine(o).length === 5, mine(o).map(m => m.to));
    ok("§12 and the hashes go when the email has", !(await q(`SELECT 1 FROM campaign_used WHERE campaign_id = ANY($1)`, [[off, rmv, ers, ref, trio].map(o => o.camp)]).catch(() => ["no table"])).length);
    ok(`§12 refused once since the press: asked for once in ${(await jobs(ref)).length} turns, and everybody else has it`, (await jobs(ref)).length >= 3 && ASKED.filter(a => a.to === at(ref, "p1")).length === 1 && mine(ref).length === 23 && !dup(ref).length, [ASKED.filter(a => a.to === at(ref, "p1")).length, mine(ref).length]);
    const d = (await said(due)).delivery; ok("§12 due with Donor mail off: it counts who it was for", d.sentence === "Stopped · sent to 0 of 4" && d.left === 4, d);
    ok("§12 three at an address, one of them dead: the email greets who the preview did", mine(trio).length === 1 && hi(mine(trio)[0].html) === hi(pv.html || pv.body) && hi(pv.html || pv.body) === "Kit", [hi(pv.html || pv.body), mine(trio).map(m => hi(m.html))]);
    // fre: the service says "slow down" to p1, and the worker is killed in the middle of setting the address free.
    await q(`CREATE OR REPLACE FUNCTION f201_cut() RETURNS trigger AS $$ BEGIN PERFORM pg_sleep(3); RAISE EXCEPTION 'cut'; END $$ LANGUAGE plpgsql`);
    await q(`CREATE TRIGGER f201_cut BEFORE DELETE ON campaign_used FOR EACH ROW EXECUTE FUNCTION f201_cut()`);
    let slow = true; setHook(async m => (slow && /^p1\.fre/.test(m.to) ? { status: 429, body: { statusCode: 429, name: "rate_limit_exceeded", message: "Too many requests" } } : null));
    const fre = await place("fre", 4, { press: false }); await press(fre); K = await worker();
    await until(async () => (await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`)).length);
    await stop(K, "SIGKILL"); await wait(3500); await q(`DROP TRIGGER f201_cut ON campaign_used`); slow = false;
    K = await worker({ JOB_STALE_MS: "1500" }); await over(fre); await stop(K); K = null; setHook(null);
    ok("§12 killed while an address is set free: that person still gets it, once", once(fre), [mine(fre).map(m => m.to.split(".")[0]), [...(await whys(fre)).values()].map(v => v.why)]);
  });
  setHook(null);
  for (const k of kids) if (k.exitCode === null && !k.killed) await stop(k);
}
module.exports = { server };
