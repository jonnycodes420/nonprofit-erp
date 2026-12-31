// tests/lib/fix199YourPage.js · FIX-199, PR 2. A DONOR CHANGES THEIR OWN GIFT ON YOUR PAGE, AND ONLY BY PRESSING THE BUTTON.
// The body of plan-changes.test.js §12, and the way that suite presses Your page's buttons everywhere else. It opens the page a
// donor opens, takes the signed note out of the form, and sends the form.
"use strict";
const crypto = require("crypto");

module.exports = function yourPageDoor(H) {
  const { BASE, SLUG, D, R, q, sha, T, ORG } = H;
  const FORM = { "Content-Type": "application/x-www-form-urlencoded" };
  const cookieOf = async (k, x = {}) => {   // a session a one-use link opened just now, unless `proved` says otherwise
    const t = "y" + k + (x.n || "") + T;
    await q(`INSERT INTO supporter_sessions (id,org_id,person_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,NOW()+interval '1 day') ON CONFLICT DO NOTHING`, ["ss_" + k + (x.n || "") + T, x.org || ORG, D(k), sha(t)]);
    if (x.proved !== null) await q(`UPDATE supporter_sessions SET proved_at = NOW() - $2::interval WHERE id=$1`, ["ss_" + k + (x.n || "") + T, x.proved || "0 minutes"]).catch(() => {});   // main has no such column
    return "steward_you=" + t;
  };
  const says = to => { const m = /[?&]r=([^.&]+)\./.exec(to || ""); try { return m ? JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) : null; } catch { return null; } };
  const get = async (path, cookie, method = "GET") => { const r = await fetch(BASE + path, { method, redirect: "manual", headers: cookie ? { Cookie: cookie } : {} }), text = await r.text(); return { status: r.status, text, to: r.headers.get("location") || "", note: (/name="note" value="([^"]+)"/.exec(text) || [])[1] || null }; };
  const at = (k, a, slug = SLUG) => `/you/${slug}/gift/${R(k)}/${a}`;
  const seal = o => { const b = Buffer.from(JSON.stringify(o)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", process.env.JWT_SECRET).update("you-gift:" + b).digest("base64url")}`; };
  const send = async (k, a, note, body = {}, cookie) => {
    const r = await fetch(BASE + at(k, a), { method: "POST", redirect: "manual", headers: { ...FORM, Cookie: cookie || await cookieOf(k) }, body: new URLSearchParams({ note: note || "", ...body }).toString() });
    const to = r.headers.get("location") || "", s = says(to); return { status: r.status, to, saved: !!s && s.k === "ok", says: s ? `${s.b} ${s.m}` : "" };
  };
  // The note a page showing this gift now would carry, for a press the page no longer offers (it has stopped already).
  const noteNow = async (k, a) => { const [r] = await q("SELECT * FROM recurring_subscriptions WHERE id=$1", [R(k)]); return seal({ a, p: r.id, x: "ss_" + k + T, s: r.status, c: Math.round(Number(r.amount) * 100), i: r.interval, r: r.resume_at ? Math.floor(new Date(r.resume_at) / 1000) : null, n: null, d: null }); };
  const press = async (k, a, { qs = "", body = {} } = {}) => { const c = await cookieOf(k), p = await get(at(k, a) + qs, c); return send(k, a, p.note || await noteNow(k, a), body, c); };
  return { cookieOf, says, get, at, seal, send, noteNow, press, run: () => run(H, { cookieOf, says, get, at, seal, send, noteNow, press }) };
};

async function run(H, Y) {
  const { ok, q, plan, bill, row, logs, lines, tasks, mailTo, agree, subs, invoices, S, R, D, E, T, ORG, SLUG, BASE, ACCT, PC, how, MAIL, wait, waitFor, staff, person, sha, gates, setups, opened, asked, fire, portal, DAY, secs } = H;
  const { cookieOf, get, at, seal, send, press } = Y;
  const strip = h => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const page = async (k, qs = "") => strip((await get(`/you/${SLUG}${qs}`, await cookieOf(k))).text);
  const after = async (k, r) => page(k, r.to.replace(/^[^?]*/, ""));
  const came = k => waitFor(() => mailTo(k).length > 0), quiet = () => wait(400);
  const tables = (await q("SELECT c.table_name t FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE c.table_schema='public' AND c.column_name='org_id' AND b.table_type='BASE TABLE' ORDER BY 1")).map(r => r.t);
  const all = async () => Object.fromEntries((await q(tables.map(t => `SELECT '${t}' t, md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) h FROM "${t}" x WHERE org_id::text = $1`).join(" UNION ALL "), [ORG])).map(r => [r.t, r.h]));
  const nothing = async (k, was) => { const r = await row(k), l = (await lines(k)).length, g = (await logs(k)).length; return r.status === was.status && Number(r.amount) === Number(was.amount) && String(r.resume_at) === String(was.resume_at) && !r.pending_change && !l && !g && !mailTo(k).length && !(await agree(k)).length ? null : { status: r.status, amount: r.amount, l, g, mail: mailTo(k).length }; };

  // 1. looking changes nothing, whatever is in the address
  await plan("yg", "active"); await plan("ygp", "paused"); await plan("ygl", "past_due");
  const c0 = await cookieOf("yg"), cp = await cookieOf("ygp"), cl = await cookieOf("ygl"), note = (await get(at("yg", "stop"), c0)).note;
  await wait(300); asked.length = 0; const before = await all(), mails = MAIL.length, seen = [];
  for (const m of ["GET", "HEAD"]) {
    for (const a of ["amount", "skip", "pause", "card", "stop", "start"]) for (const qs of ["", `?to=40&miss=3&note=${encodeURIComponent(note || "")}&confirm=1&why=x`]) seen.push([a, (await get(at("yg", a) + qs, c0, m)).status]);
    for (const a of ["start", "amount", "card", "stop"]) seen.push([a, (await get(at("ygp", a), cp, m)).status]);
    for (const a of ["card", "stop", "pause"]) seen.push([a, (await get(at("ygl", a), cl, m)).status]);
    for (const p of [`${at("yg", "stop")}/link`, `/you/${SLUG}/auto-renew`, `/you/${SLUG}/enter?t=x&to=${R("yg")}/stop`]) seen.push([p, (await get(p, c0, m)).status]);
  }
  await wait(300); const then = await all();
  ok(`§12 GET and HEAD of every change page write nothing in any of ${tables.length} tables, ask Stripe to do nothing and send nothing`, note && tables.length > 100 && seen.every(([, s]) => s < 500) && !tables.filter(t => then[t] !== before[t]).length && !asked.length && MAIL.length === mails,
    { note: !!note, wrote: tables.filter(t => then[t] !== before[t]), asked: asked.map(a => a.path), mail: MAIL.length - mails, seen: seen.filter(([, s]) => s >= 500) });

  // 2. each change, pressed twice
  const ACTS = [
    ["amount", "active", "?to=40", {}, r => Number(r.amount) === 40 && r.status === "active", "amount_up", /^Changed their monthly gift from \$25 to \$40, on their own page\. First charge at \$40: \w+ \d+/, /^Your monthly gift to Harbor Test is now \$40$/, /You now give \$40 a month, starting \d+ \w+\. Harbor Test can see this change\. A note confirming it is on its way to y•••@/, 0],
    ["skip", "active", "", {}, r => r.status === "paused" && r.resume_at, "paused", /^Skipped their gift for \w+ \d+(, \d+)?, on their own page\. The next one is \w+ \d+(, \d+)?\.$/, /^You are skipping one gift to Harbor Test$/, /Saved\. Nothing is charged on \d+ \w+\./, 0],
    ["pause", "active", "", { miss: "3" }, r => r.status === "paused" && r.resume_at, "paused", /^Paused their \$25 a month gift until \w+ \d+(, \d+)?, on their own page\.$/, /^Your monthly gift to Harbor Test is paused$/, /Nothing is charged until \d+ \w+( \d+)?, when it starts again by itself\./, 1],
    ["pause", "recovered", "", { miss: "open" }, r => r.status === "paused" && !r.resume_at, "paused", /^Paused their \$25 a month gift, on their own page\.$/, /is paused$/, /Nothing is charged until you start it again\./, 1],
    ["start", "paused", "", {}, r => r.status === "active", "resumed", /^Started their \$25 a month gift again, on their own page\. The next charge is /, /is on again$/, /Your next \$25 is on \d+ \w+\. Nothing is charged today\./, 0],
    ["stop", "active", "", { why: "Moving away <b>soon</b>" }, r => r.status === "canceled", "canceled_voluntary", /^Stopped their \$25 a month gift, on their own page\. “Moving away <b>soon<\/b>”$/, /^Your monthly gift to Harbor Test has stopped$/, /Your \$25 a month gift has stopped\. Nothing more will be charged\. Thank you for what you gave\./, 1],
    ["stop", "past_due", "", {}, r => r.status === "canceled", "canceled_voluntary", /^Stopped their \$25 a month gift, on their own page\.$/, /has stopped$/, /has stopped\. Nothing more will be charged/, 1],
  ];
  const wrong = [];
  await Promise.all(ACTS.map(async ([a, state, qs, body, is, kind, line, subject, says, calls], i) => {
    const k = `ya${i}`; await plan(k, state); const c = await cookieOf(k), p = await get(at(k, a) + qs, c), bad = x => wrong.push(`${a} from ${state}: ${x}`);
    if (!p.note) return bad(`no form (${p.status} ${p.to})`);
    const one = await send(k, a, p.note, body, c), two = await send(k, a, p.note, body, c); await came(k); await quiet();
    const r = await row(k), g = await logs(k), l = await lines(k), m = mailTo(k), t = await tasks(k), dis = await agree(k), read = await after(k, one);
    if (!is(r)) bad(`is ${r.status} $${r.amount} ${r.resume_at}`); if (dis.length) bad(dis.join("; "));
    if (!one.saved || !two.saved) bad(`said ${one.says} / ${two.says}`);
    if (g.length !== 1 || g[0].kind !== kind || g[0].actor !== "donor") bad("log " + JSON.stringify(g));
    if (l.length !== 1 || !line.test(l[0].note) || l[0].created_by !== "system:your-page") bad("line " + JSON.stringify(l));
    if (m.length !== 1 || !subject.test(m[0].subject) || !/Hello Test,.*If you didn't do this, tell Harbor Test right away\./.test(strip(m[0].html)) || !m[0].html.includes(`/you/${SLUG}"`) || /#t=/.test(m[0].html)) bad("mail " + JSON.stringify(m.map(x => [x.subject, strip(x.html).slice(0, 300)])));
    if (!says.test(read)) bad("the page says " + read.slice(0, 400));
    if (t.length !== calls || (calls && !/A call to say thank you is a good next step\.$/.test(t[0])) || (body.why && !/They wrote a note\./.test(t[0]))) bad("tasks " + JSON.stringify(t));
  }));
  ok(`§12 ${ACTS.length} changes, each pressed twice: saved once, agreed with Stripe, one line for staff, one note to the donor`, !wrong.length, wrong);
  await q("UPDATE users SET notify_portfolio_gifts=true WHERE org_id=$1", [ORG]); await plan("ycall", "active"); await press("ycall", "stop", { body: { why: "<img src=x>" } }); await waitFor(async () => (await tasks("ycall")).length > 0);
  await waitFor(() => MAIL.some(m => m.to.includes(`admin.${T}`) && /Test ycall stopped/.test(m.subject))); const told = MAIL.filter(m => m.to.includes(`admin.${T}`) && /Test ycall/.test(m.subject));
  ok("§12 staff hear of a stop once, and what the donor wrote is text in it", told.length === 1 && /&lt;img src=x&gt;/.test(told[0].html) && !/<img src=x>/.test(told[0].html), told.map(m => m.subject));

  // 3. the days: a skip misses one charge and no more, and starts again before the next
  const end = subs.get(S("ya1")).items.data[0].current_period_end, sk = subs.get(S("ya1")).pause_collection.resumes_at, DAYS = require("../../server/give/planDays"), NY = { timezone: "America/New_York" };
  ok("§12 a skip starts again after the charge it misses and before the next one", sk > end && sk < DAYS.chargeAt(DAYS.fromStripe(subs.get(S("ya1")), new Date(end * 1000).toISOString(), PC.priceOf(subs.get(S("ya1")))), 1).getTime() / 1000, [end, sk]);
  const jan31 = Date.parse("2027-01-31T17:00:00Z") / 1000, s31 = DAYS.fromStripe({ billing_cycle_anchor: jan31 }, jan31, PC.priceOf(subs.get(S("yg"))));
  ok("§12 a gift on the 31st: the day it says it starts again is a day it charges", [1, 2, 3, 6].every(n => { const day = DAYS.chargeAt(s31, n); return DAYS.firstFrom(s31, DAYS.restartFor(day, NY)).at.getTime() === day.getTime(); }), [1, 2, 3].map(n => DAYS.chargeAt(s31, n)));

  // 4. a page that is out of date, and somebody else's
  const stale = [];
  await plan("yst", "active"); const c1 = await cookieOf("yst"), old = {}; for (const a of ["stop", "pause", "skip", "card"]) old[a] = (await get(at("yst", a), c1)).note; old.amount = (await get(at("yst", "amount") + "?to=30", c1)).note;
  await staff("yst", "pause"); const base = (await logs("yst")).length;
  for (const a of ["pause", "skip", "amount"]) { const r = await send("yst", a, old[a], { miss: "2" }, c1); if (r.saved || !/Nothing you pressed was saved\. Your gift changed while this page was open\. Here is how it is now\./.test(await after("yst", r))) stale.push([a, r.says]); }
  if ((await logs("yst")).length !== base || (await row("yst")).status !== "paused") stale.push("something was saved");
  ok("§12 a page staff changed behind: nothing is saved, and it shows the gift as it is now", !stale.length, stale);
  // Changed between the look inside the lock and the page: Stripe itself moved, and Steward's row didn't.
  await plan("ymv", "active"); const c2 = await cookieOf("ymv"), nmv = (await get(at("ymv", "skip"), c2)).note; subs.get(S("ymv")).items.data[0].current_period_end += 3 * DAY; const mv = await send("ymv", "skip", nmv, {}, c2);
  ok("§12 the charge day moved in Stripe while the page was open: no skip of a day nobody was shown", !mv.saved && !(await nothing("ymv", { status: "active", amount: 25, resume_at: null })), mv);
  const theirs = []; await plan("yme", "active"); await plan("yot", "active"); const cm = await cookieOf("yme"), co = await cookieOf("yot"), no = (await get(at("yot", "stop"), co)).note, nm = (await get(at("yme", "stop"), cm)).note;
  for (const [what, k, n] of [["another person's plan with their own form", "yot", no], ["another person's plan with my form", "yot", nm], ["my plan with another person's form", "yme", no], ["a made-up form", "yme", "eyJhIjoic3RvcCJ9.xx"], ["no form", "yme", ""], ["another button's form", "yme", (await get(at("yme", "card"), cm)).note]]) if ((await send(k, "stop", n, {}, cm)).saved) theirs.push(what);
  const peek = await get(at("yot", "stop"), cm); if (peek.status !== 303) theirs.push("their page opened");
  await q("UPDATE recurring_subscriptions SET donor_id=$1 WHERE id=$2", [D("yot"), R("yme")]); if ((await send("yme", "stop", nm, {}, cm)).saved) theirs.push("a plan that is somebody else's now"); await q("UPDATE recurring_subscriptions SET donor_id=$1 WHERE id=$2", [D("yme"), R("yme")]);
  const oth = "org_f199o" + T; await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,emails_enabled,staff_mail_enabled) VALUES ($1,'Other Test',$2,1,'active','team','America/New_York',false,false)`, [oth, SLUG + "o"]);
  const xo = await fetch(`${BASE}/you/${SLUG}o/gift/${R("yme")}/stop`, { method: "POST", redirect: "manual", headers: { Cookie: cm, "Content-Type": "application/x-www-form-urlencoded" }, body: "note=" + nm }); if (xo.headers.get("location") !== `/you/${SLUG}o`) theirs.push("another organization's page took it");
  // Inside the lock: the plan became somebody else's while Stripe was being waited for.
  let r2 = null; if (PC) { let done = false; const g = async (m, p) => { if (!done && p.endsWith(S("yme"))) { done = true; await q("UPDATE recurring_subscriptions SET donor_id=$1 WHERE id=$2", [D("yot"), R("yme")]); } }; gates.add(g); r2 = await send("yme", "stop", nm, {}, cm); gates.delete(g); await q("UPDATE recurring_subscriptions SET donor_id=$1 WHERE id=$2", [D("yme"), R("yme")]); if (r2.saved) theirs.push("moved to somebody else during the press"); }
  for (const k of ["yot", "yme"]) { const n = await nothing(k, { status: "active", amount: 25, resume_at: null }); if (n) theirs.push([k, n]); }
  ok("§12 nobody stops another person's gift, or another organization's", !theirs.length, theirs);

  // 5. only a fresh one-use link can change it
  const proof = [];
  for (const [n, x] of [["old", { n: "old", proved: "61 minutes" }], ["vol", { n: "vol", proved: null }]]) {
    const k = "yp" + n; await plan(k, "active"); await plan(k + "z", "active").catch(() => {}); const fresh = await cookieOf(k), form = (await get(at(k, "stop"), fresh)).note, c = await cookieOf(k, x);
    const look = strip((await get(`/you/${SLUG}`, c)).text), p = await get(at(k, "stop"), c), noteX = seal({ ...JSON.parse(Buffer.from(form.split(".")[0], "base64url")), x: "ss_" + k + x.n + T }), r = await send(k, "stop", noteX, {}, c);
    if (!/You give \$25 a month/.test(look) || !/Stop it/.test(look)) proof.push([n, "can't look", look.slice(0, 200)]);
    if (!/Open a new link first/.test(p.text) || p.note || !/y•••@f199-fixture\.org/.test(p.text) || p.text.includes(E(k))) proof.push([n, "page", strip(p.text).slice(0, 300)]);
    if (r.saved || !r.to.endsWith("/stop") || await nothing(k, { status: "active", amount: 25, resume_at: null })) proof.push([n, r]);
  }
  ok("§12 a session an hour and a minute old, or one a volunteer's link opened, can look and can't change anything", !proof.length, proof);
  const C = require("../../server/boot/share").ctx, mint = await C._supporterSession.mint(ORG, D("ypvol")), [vs] = await q("SELECT proved_at FROM supporter_sessions WHERE token_hash=$1", [sha(mint)]);
  ok("§12 a volunteer's link never counts as proof", vs && vs.proved_at === null, vs);

  // 6. the link they ask for, and back to the gift
  const linksTo = k => MAIL.filter(m => m.to.includes(E(k)) && /^Your page at /.test(m.subject)), code = m => /#t=([^"&]+)(?:&(?:amp;)?to=([^"]+))?"/.exec(m.html) || [];
  const askIn = (k, email = E(k)) => fetch(`${BASE}/you/${SLUG}/link`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "email=" + encodeURIComponent(email) }).then(r => r.headers.get("location"));
  const enter = (t, to = "") => fetch(`${BASE}/you/${SLUG}/enter`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ t, to }).toString() }).then(r => ({ status: r.status, to: r.headers.get("location"), cookie: (/steward_you=[^;]+/.exec(r.headers.get("set-cookie") || "") || [])[0] }));
  await q("UPDATE org_mail_types SET is_on = false WHERE org_id=$1 AND type_key='p2p_link'", [ORG]);
  const cOld = await cookieOf("ypold", { n: "old", proved: "61 minutes" }), pr = await fetch(BASE + at("ypold", "stop") + "/link", { method: "POST", redirect: "manual", headers: { Cookie: cOld } }), checks = strip((await get(pr.headers.get("location"), cOld)).text);
  const l1 = linksTo("ypold")[0], [, tok, to] = l1 ? code(l1) : [], e1 = l1 && await enter(decodeURIComponent(tok), decodeURIComponent(to || "")), back = e1 && await get(e1.to, e1.cookie);
  ok("§12 “Email me a new link” goes with Fundraiser page links off, comes back to the same gift, and lets them press", l1 && linksTo("ypold").length === 1 && /Check your email\. A link that opens this gift goes to y•••@/.test(checks) && e1.to === at("ypold", "stop") && /Stop your \$25 a month\?/.test(strip(back.text)) && !!back.note, { checks: checks.slice(0, 200), to: e1 && e1.to });
  ok("§12 the link says when to ask for a new one, and a return address of its own choosing goes nowhere", l1 && /To change a monthly gift after the first hour, ask for a new link\./.test(l1.html) && (await (async () => { await q("DELETE FROM supporter_links WHERE person_id=$1", [D("ypold")]); await askIn("ypold"); await waitFor(() => linksTo("ypold").length > 1); return enter(decodeURIComponent(code(linksTo("ypold")[1])[1]), "//evil.test/x"); })()).to === `/you/${SLUG}`);
  await person("yrate"); const places = []; places.push(await askIn("yrate")); await waitFor(() => linksTo("yrate").length > 0); places.push(await askIn("yrate")); await wait(400);
  const once = linksTo("yrate").length, still = await enter(decodeURIComponent(code(linksTo("yrate")[0])[1]));
  ok("§12 asked again in the same minute: one email, the same answer, and the first link still opens", once === 1 && still.status === 303 && places[0] === places[1], { once, still, places });
  await q("DELETE FROM supporter_links WHERE person_id=$1", [D("yrate")]); const n0 = linksTo("yrate").length;
  for (let i = 0; i < 6; i++) { await askIn("yrate"); await wait(250); await q("UPDATE supporter_links SET created_at = created_at - interval '61 seconds' WHERE person_id=$1", [D("yrate")]); }
  const five = linksTo("yrate").length - n0, byStaff = await H.api("POST", `/donors/${D("yrate")}/your-page-link`, H.tok);
  ok("§12 six times in an hour, a minute apart: five go, and staff can still send one", five === 5 && byStaff.body.sent === true, { five, staff: byStaff.body });
  await person("ytwo"); await Promise.all([1, 2, 3, 4].map(() => askIn("ytwo"))); await wait(600); ok("§12 four at the same moment: one", linksTo("ytwo").length === 1, linksTo("ytwo").length);
  // who never gets it
  const none = []; await Promise.all(["ybnc", "ydead", "ytrash", "yblk"].map(k => plan(k, "active")));
  await q("UPDATE donors SET email_unreachable=true WHERE id=$1", [D("ybnc")]); await q("UPDATE donors SET deceased=true WHERE id=$1", [D("ydead")]); await q("UPDATE donors SET deleted_at=NOW() WHERE id=$1", [D("ytrash")]);
  const blocked = [...require("../../server/mail/mailBlock").BLOCKED_ADDRESSES][0]; await q("UPDATE donors SET email=$2 WHERE id=$1", [D("yblk"), blocked]);
  for (const k of ["ybnc", "ydead", "ytrash"]) await askIn(k); await askIn("yblk", blocked); await wait(600);
  for (const k of ["ybnc", "ydead", "ytrash"]) if (linksTo(k).length) none.push(k); if (MAIL.some(m => m.to.includes(blocked))) none.push("a blocked address");
  if ((await q("SELECT 1 FROM supporter_links WHERE person_id = ANY($1)", [["ybnc", "ydead", "ytrash", "yblk"].map(D)])).length) none.push("a link was made");
  const dead = strip((await get(at("ydead", "stop"), await cookieOf("ydead", { proved: "2 hours" }))).text); if (!/Open a new link first/.test(dead)) none.push(dead.slice(0, 200));
  await q("UPDATE orgs SET emails_enabled=false WHERE id=$1", [ORG]); await q("UPDATE portal_settings SET contact_email='hello@f199-fixture.org' WHERE org_id=$1", [ORG]); await wait(5200);   // the org's switch is read again every five seconds
  const n1 = MAIL.length, door = async (p, c) => strip((await get(p, c)).text), offs = [await door(`/you/${SLUG}`), await door(`/you/${SLUG}?sent=1`), await door(at("ypold", "stop"), cOld)]; await askIn("yrate"); await wait(300);
  if (MAIL.length !== n1 || !offs.every(t => /Harbor Test can't email links right now\. Write to hello@f199-fixture\.org, and they can pause or stop the gift for you\./.test(t)) || offs.some(t => /on its way|Send me my link|Email me a new link/.test(t))) none.push(["Donor mail off", MAIL.length - n1, offs.map(t => t.slice(0, 260))]);
  await q("UPDATE orgs SET emails_enabled=true WHERE id=$1", [ORG]); await wait(5200);
  ok("§12 no link to a bounced or blocked address, to somebody who died or is in the Trash, or with Donor mail off, and the page never says one went", !none.length, none);
  await q("UPDATE donors SET email=$2 WHERE id=$1", [D("yblk"), E("yblk")]);

  // 7. the note afterwards
  const notes = [];
  await q("UPDATE org_mail_types SET is_on = false WHERE org_id=$1 AND type_key=(SELECT type_key FROM org_mail_types WHERE org_id=$1 AND type_key IN ('portal_change','recurring_changed','monthly_changed') LIMIT 1)", [ORG]);
  const KEY = require("../../server/mail/mailTypes").KIND_TO_TYPE.portal_change; await q("UPDATE org_mail_types SET is_on = false WHERE org_id=$1 AND type_key=$2", [ORG, KEY.key || KEY]);
  await plan("yn1", "active"); let n = await press("yn1", "stop"); await quiet(); if (mailTo("yn1").length || !n.saved || !/No email comes about it\./.test(n.says)) notes.push(["switch off", n.says]);
  await q("UPDATE org_mail_types SET is_on = true WHERE org_id=$1 AND type_key=$2", [ORG, KEY.key || KEY]);
  await plan("yn2", "active"); await q("UPDATE donors SET auto_email_never=true WHERE id=$1", [D("yn2")]); n = await press("yn2", "stop"); await quiet(); if (mailTo("yn2").length || !/No email comes/.test(n.says)) notes.push(["set to Never", n.says]);
  await plan("yn3", "active"); const f3 = (await get(at("yn3", "stop"), await cookieOf("yn3"))).note; how.write = "no"; n = await send("yn3", "stop", f3); how.write = "ok"; await quiet(); if (await nothing("yn3", { status: "active", amount: 25, resume_at: null }) || !/^That was not saved\. Your gift is as it was, \$25 a month\. Try again in a few minutes, or write to hello@/.test(n.says)) notes.push(["Stripe refused", n.says]);
  await plan("yn4", "active"); const f4 = (await get(at("yn4", "stop"), await cookieOf("yn4"))).note; Object.assign(how, { write: "lost-done", read: "after" }); n = await send("yn4", "stop", f4); Object.assign(how, { write: "ok", read: "ok" }); await quiet();
  if (n.saved || !/^We can't tell yet if that was saved\./.test(n.says) || mailTo("yn4").length || !/Checking your \$25 a month gift\. You can change it again once this is settled\./.test(await page("yn4"))) notes.push(["no answer", n.says]);
  await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); await came("yn4"); await quiet(); await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); await quiet(); if (mailTo("yn4").length !== 1 || (await agree("yn4")).length || !/has stopped$/.test(mailTo("yn4")[0].subject)) notes.push(["settled later", mailTo("yn4").length]);
  await plan("yn5", "active"); how.mail = "down"; n = await press("yn5", "stop"); how.mail = null; if ((await row("yn5")).status !== "canceled" || !n.saved || !/We couldn't email you a note, so keep a picture of this page\./.test(n.says)) notes.push(["mail service down", n.says]);
  ok("§12 the note: none with the switch off or for somebody set to Never, none when Stripe says no, one when it settles later, and a stop stays when the note can't go", !notes.length, notes);

  // 8. charge day
  const day = []; await plan("yd1", "active"); const cd = await cookieOf("yd1"), fs = (await get(at("yd1", "skip"), cd)).note, fp = (await get(at("yd1", "pause"), cd)).note; bill("yd1", "draft");
  if (!/Today's \$25 is already on its way, so it can't change now\./.test(await page("yd1"))) day.push(["card", (await page("yd1")).slice(0, 400)]);
  for (const [a, f] of [["skip", fs], ["pause", fp]]) { const r = await send("yd1", a, f, { miss: "2" }, cd); if (r.saved || !/already on its way, so it can't change now\. Try again tomorrow\./.test(r.says)) day.push([a, r.says]); if ((await get(at("yd1", a), cd)).note) day.push([a, "still offers it"]); }
  if (await nothing("yd1", { status: "active", amount: 25, resume_at: null })) day.push("something changed");
  const ds = await press("yd1", "stop"); if (!ds.saved || (await agree("yd1")).length) day.push(["stop", ds.says, await agree("yd1")]);
  await plan("yd2", "active"); bill("yd2", "open"); const tk = strip((await get(at("yd2", "stop"), await cookieOf("yd2"))).text); if (!/Today's \$25 may already have gone through\. If it did, it will show under Your giving\./.test(tk)) day.push(["being paid", tk.slice(0, 300)]);
  ok("§12 on the day of a charge: no skip or pause of a gift already on its way, and a stop leaves today's draft uncharged", !day.length, day);

  // 9. what may be asked at all
  const lim = []; await plan("yl", "active"); const cy = await cookieOf("yl"); for (const [to, w] of [["4.99", /The smallest is \$5\./], ["100000.01", /The largest is \$100,000\./], ["abc", /Write an amount in dollars/], ["40.999", /Write an amount in dollars/], ["-5", /Write an amount/], ["25", /That is what you give now\./]]) { const p = await get(`${at("yl", "amount")}?to=${encodeURIComponent(to)}`, cy); if (p.note || !w.test(strip(p.text)) || !/role="alert"/.test(p.text) || !/aria-invalid="true"/.test(p.text)) lim.push([to, strip(p.text).slice(0, 200)]); }
  const good = JSON.parse(Buffer.from((await get(at("yl", "amount") + "?to=40.50", cy)).note.split(".")[0], "base64url")); if (good.to !== 4050) lim.push(good); if ((await send("yl", "amount", seal({ ...good, to: 100 }), {}, cy)).saved) lim.push("a dollar was saved");
  await plan("ym", "active", { level: true }); const cym = await cookieOf("ym"), mp = await page("ym"), ma = await get(at("ym", "amount") + "?to=40", cym), forged = await send("ym", "amount", seal({ ...good, p: R("ym"), x: "ss_ym" + T }), {}, cym);
  if (!/It renews your Friend membership, so its amount is the membership's price\./.test(mp) || !/Turn off automatic renewal/.test(mp) || /Change the amount|Skip the next one|Pause it/.test(mp) || ma.note || forged.saved || Number((await row("ym")).amount) !== 25) lim.push(["membership", mp.slice(0, 500), forged.says]);
  const mo = await press("ym", "stop"); await came("ym"); if (!mo.saved || !/Your Friend membership won't renew by itself\./.test(mo.says) || !/^Your Friend membership won't renew by itself$/.test((mailTo("ym")[0] || {}).subject)) lim.push(["renewal off", mo.says]);
  await plan("yoff", "active"); const cf = await cookieOf("yoff"), nf = (await get(at("yoff", "stop"), cf)).note;
  for (const [set, un] of [["stripe_connected=false", "stripe_connected=true"], ["archived_at=NOW()", "archived_at=NULL"]]) { await q(`UPDATE orgs SET ${set} WHERE id=$1`, [ORG]); const p = await page("yoff"), r = await send("yoff", "stop", nf, {}, cf); await q(`UPDATE orgs SET ${un} WHERE id=$1`, [ORG]); if (r.saved || /Stop it|Change the card/.test(p) || !/To change this gift, write to hello@f199-fixture\.org\./.test(p)) lim.push([set, r, p.slice(0, 300)]); }
  if (await nothing("yoff", { status: "active", amount: 25, resume_at: null })) lim.push("changed while off");
  ok("§12 an amount too small, too large or not one, a membership's price, and an organization that is disconnected or archived: refused, in words", !lim.length, lim);

  // 10. two people at one address
  await plan("yh1", "active"); await plan("yh2", "active", { amount: 60 }); await q("UPDATE donors SET email=$1 WHERE id=$2", [E("yh1"), D("yh2")]); const h1 = await page("yh1"), h2 = await page("yh2");
  ok("§12 two people at one address each see only their own", /\$25 a month/.test(h1) && !/\$60/.test(h1) && /\$60 a month/.test(h2) && !/\$25 a month/.test(h2) && !(await send("yh2", "stop", (await get(at("yh1", "stop"), await cookieOf("yh1"))).note, {}, await cookieOf("yh1"))).saved && (await row("yh2")).status === "active");

  // 11. the card
  const card = []; await plan("yc", "past_due"); const cc = await cookieOf("yc"); opened.length = 0; const op = await send("yc", "card", (await get(at("yc", "card"), cc)).note, {}, cc), o = opened[0] || {};
  if (op.status !== 303 || !/^https:\/\/checkout\.stripe\.test/.test(op.to) || !new RegExp(`/you/${SLUG}\\?card=${R("yc")}&s=\\{CHECKOUT_SESSION_ID\\}$`).test(o.success_url || "") || o.mode !== "setup") card.push([op, o]);
  if (!/Your \$25 a month gift did not go through on \d+ \w+\. Changing the card tries that \$25 again the same day\./.test(await page("yc"))) card.push((await page("yc")).slice(0, 400));
  const visit = "cs_yc" + T, si = "seti_yc" + T; setups.set(si, { id: si, object: "setup_intent", payment_method: "pm_ok_" + T, metadata: { subscription_id: S("yc"), org_id: ORG, your_page: D("yc") } });
  if (!/Your new card is being saved\./.test(await page("yc", `?card=${R("yc")}&s=${visit}`))) card.push("said something before Stripe did");
  const g = (m, p) => (m === "GET" && /payment_methods/.test(p) ? [200, { id: "pm_ok_" + T, object: "payment_method", card: { brand: "visa", last4: "4242" } }] : undefined); gates.add(g);
  for (let i = 0; i < 2; i++) await fire("checkout.session.completed", { id: visit, object: "checkout.session", mode: "setup", status: "complete", setup_intent: si, customer: "cus_yc_" + T }, { id: "evt_yc" + T }); await came("yc"); await quiet(); gates.delete(g);
  const cn = mailTo("yc").filter(m => /card/.test(m.subject)), cl2 = (await lines("yc")).filter(l => /Changed the card/.test(l.note)), cr = await page("yc", `?card=${R("yc")}&s=${visit}`);
  if (cn.length !== 1 || cn[0].subject !== "You changed the card for your monthly gift" || !/It is now the Visa card ending 4242\./.test(cn[0].html)) card.push(cn.map(m => [m.subject, strip(m.html)]));
  if (cl2.length !== 1 || cl2[0].note !== "Changed the card for their monthly gift, on their own page." || cl2[0].created_by !== "system:your-page") card.push(cl2);
  if (!/Saved\. .*A note confirming it is on its way to y•••@/.test(cr)) card.push(cr.slice(0, 300)); if (subs.get(S("yc")).default_payment_method !== "pm_ok_" + T) card.push("not Stripe's card");
  ok("§12 a new card: typed on Stripe's page, back on Your page, said to be saved only once Stripe says so, one line and one note though Stripe tells it twice", !card.length, card);
  // 12. what staff read, the same on every screen
  const st = [], list = async k => ((await H.api("GET", "/recurring/roster", H.tok)).body.subs || []).find(s => s.id === R(k)) || {}, rail = async k => JSON.stringify((await H.api("GET", `/donors/${D(k)}/rail`, H.tok)).body.recurring || {});
  await q("UPDATE recurring_subscriptions SET current_period_end=$2 WHERE id=$1", [R("ya1"), new Date(end * 1000).toISOString()]);
  const [w1, w2, w3, w4] = await Promise.all(["ya1", "ya2", "ya3", "ya5"].map(list)), rl1 = await rail("ya1"), rl2 = await rail("ya2"), me = await (await fetch(`${BASE}/portal/${SLUG}/me`, { headers: { Cookie: await H.portalCookie("ya1") } })).json(), pt = me.recurring || [];
  if (!/^Skipping \w+ \d+(, \d+)?, next \w+ \d+(, \d+)?$/.test(w1.stands) || !/^Paused by the donor until \w+ \d+/.test(w2.stands) || w3.stands !== "Paused by the donor" || !/^Stopped by the donor, \w+ \d+/.test(w4.stands)) st.push([w1.stands, w2.stands, w3.stands, w4.stands]);
  if (!/gift is skipping \w+ \d+/.test(rl1) || !/gift is paused by the donor until/.test(rl2)) st.push([rl1, rl2]); if (!pt[0] || !pt[0].skips || !pt[0].skipsNext) st.push(me);
  // Home shows a few, oldest first, and the other sections leave many in this organization: this check is of one stop.
  await q("DELETE FROM tasks WHERE org_id=$1 AND donor_id IS DISTINCT FROM $2", [ORG, D("ya5")]); await q("DELETE FROM portal_audit_log WHERE org_id=$1 AND donor_id IS DISTINCT FROM $2", [ORG, D("ya5")]);
  const home = ((await H.api("GET", "/dashboard/today?scope=all", H.tok)).body), hs = JSON.stringify(home); if (!/stopped their \$25 a month gift, on their own page\. (They wrote a note\. )?A call to say thank you is a good next step\./.test(hs)) st.push(hs.slice(0, 600));
  ok("§12 Recurring giving, the profile, the donor portal and Home say what the donor did, in the same words", !st.length, st);
  // 13. an ask staff had waiting is closed by the donor's own change
  await plan("ypr", "active"); await q(`INSERT INTO recurring_proposals (id,org_id,donor_id,subscription_id,kind,proposed_amount,token_hash,expires_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'amount',50,$5,NOW()+interval '7 days','system:test','test')`, ["rp_ypr" + T, ORG, D("ypr"), R("ypr"), sha("ypr" + T)]);
  await press("ypr", "amount", { qs: "?to=30" }); const [pp] = await q("SELECT status FROM recurring_proposals WHERE id=$1", ["rp_ypr" + T]); ok("§12 an amount staff had proposed is closed when the donor changes it themselves", pp.status === "canceled" && Number((await row("ypr")).amount) === 30, pp);
  // 14. what its money review found (31 Dec 2026): the page and the note say only what is so
  const rv = async (n, what, f) => { const bad = []; try { await f(bad); } catch (e) { bad.push(String(e && e.stack).slice(0, 400)); } ok(`§12 review ${n}: ${what}`, !bad.length, bad); };
  const item = k => subs.get(S(k)).items.data[0], roll = k => { item(k).current_period_end += 31 * DAY; }, words = m => strip(m.html);
  const lineOf = async k => ((await lines(k)).at(-1) || {}).note || "";
  await rv(1, "a link the mail service refused is never said to be on its way, pressed once or again inside the minute", async bad => {
    await plan("r1", "active"); const c = await cookieOf("r1", { n: "o", proved: "61 minutes" }), go = async () => { const r = await fetch(BASE + at("r1", "stop") + "/link", { method: "POST", redirect: "manual", headers: { Cookie: c } }); return strip((await get(r.headers.get("location"), c)).text); };
    how.mail = "down"; const one = await go(), two = await go(); how.mail = null;
    for (const t of [one, two]) if (/Check your email/.test(t) || !/can't email links right now/.test(t)) bad.push(t.slice(0, 260));
    await plan("r1b", "active"); const cb = await cookieOf("r1b", { n: "o", proved: "61 minutes" }), ask = async () => { const r = await fetch(BASE + at("r1b", "stop") + "/link", { method: "POST", redirect: "manual", headers: { Cookie: cb } }); return strip((await get(r.headers.get("location"), cb)).text); };
    const both = [...await Promise.all([ask(), ask()]), await ask()]; if (!both.every(t => /Check your email/.test(t)) || linksTo("r1b").length !== 1) bad.push(["one that went", linksTo("r1b").length, both.map(t => t.slice(0, 120))]);
  });
  await rv(2, "a new card on a late gift: paid, turned down or not known, as Stripe answered", async bad => {
    const visitOf = async (k, pm, g) => { await plan(k, "past_due"); setups.set("seti_" + k, { id: "seti_" + k, object: "setup_intent", metadata: { subscription_id: S(k), org_id: ORG, your_page: D(k) }, payment_method: pm }); if (g) gates.add(g);
      await fire("checkout.session.completed", { id: "cs_" + k + T, object: "checkout.session", mode: "setup", status: "complete", setup_intent: "seti_" + k }, { id: "evt_" + k + T }); if (g) gates.delete(g); return page(k, `?card=${R(k)}&s=cs_${k}${T}`); };
    const no = await visitOf("r2n", "pm_declined"), yes = await visitOf("r2y", "pm_fine"), dk = await visitOf("r2d", "pm_fine", (m, p) => (m === "POST" && /in_r2d_.*\/pay$/.test(p) ? "drop" : undefined));
    if (!/Your card is changed\. The bank turned down the \$25 on it, so that \$25 still hasn't gone through\./.test(no)) bad.push(["turned down", no.slice(0, 400)]);
    if (!/Your card is changed\. The \$25 that was owed went through on it\./.test(yes)) bad.push(["paid", yes.slice(0, 400)]);
    if (!/We can't tell yet if the \$25 that was owed went through on it\./.test(dk)) bad.push(["not known", dk.slice(0, 400)]);
    if ([no, yes, dk].some(t => /is being tried again on your new card/.test(t))) bad.push("still being tried");
  });
  await rv(3, "“Don't skip it” and “Start it again” opened before the charge and pressed after it: nothing saved, no day promised", async bad => {
    for (const [k, a, x] of [["r3s", "skip", {}], ["r3p", "pause", { miss: "open" }]]) {
      await plan(k, "active"); await press(k, a, { body: x }); await came(k); const c = await cookieOf(k), form = (await get(at(k, "start"), c)).note, l0 = (await lines(k)).length, m0 = mailTo(k).length; roll(k);
      const r = await send(k, "start", form, {}, c); await quiet(); if (r.saved || !/Nothing you pressed was saved\./.test(r.says) || (await row(k)).status !== "paused" || (await lines(k)).length !== l0 || mailTo(k).length !== m0 || !subs.get(S(k)).pause_collection) bad.push([a, r.says]);
      const again = await press(k, "start"); if (!again.saved || (await row(k)).status !== "active") bad.push([a, "opened again", again.says]);
    }
  });
  await rv(4, "a new amount opened before the charge and pressed after it: the page, the note and the timeline name the same first day", async bad => {
    await plan("r4", "active"); const c = await cookieOf("r4"), form = (await get(at("r4", "amount") + "?to=40", c)).note; roll("r4"); bill("r4", "draft"); const r = await send("r4", "amount", form, {}, c); await came("r4");
    const day = require("../../shared/numbers/orgTime").orgDayOf(new Date(item("r4").current_period_end * 1000), { timezone: "America/New_York" }), D2 = await import("../../shared/displayDate.js"), W = await import("../../shared/supporterPage.js"), l = await lineOf("r4"), m = words(mailTo("r4")[0]);
    if (!r.saved || !r.says.includes(`starting ${W.dayWords(day)}`) || !/Today's \$25 stays as it was/.test(r.says) || !l.includes(D2.displayMonthDay(day)) || !m.includes(W.dayWordsFull(day))) bad.push([day, r.says, l, m.slice(0, 260)]);
  });
  await rv(5, "a draft an old pause holds is not today's charge, on Your page and in the portal", async bad => {
    await plan("r5", "active"); bill("r5", "draft"); await portal("r5", "pause"); await portal("r5", "resume"); const r = await press("r5", "amount", { qs: "?to=40" }); if (!r.saved || /Today's/.test(r.says)) bad.push(r.says);
    const p = await portal("r5", "amount", { amountCents: 5000, amount: 50 }); if (/today/i.test(JSON.stringify(p.body || {}))) bad.push(p.body);
  });
  await rv(6, "a gift that has ended in Stripe reads as stopped, with no button, before Stripe's message comes", async bad => {
    await plan("r6", "active"); Object.assign(subs.get(S("r6")), { status: "canceled" }); item("r6").current_period_end = secs() - DAY; const t = await page("r6");
    if (/already on its way|Change the amount|Stop it|Pause it/.test(t) || !/Your \$25 a month gift has stopped\. Nothing more will be charged\./.test(t)) bad.push(t.slice(0, 500));
  });
  await rv(7, "“Turn off automatic renewal” shows only when its page opens, and the membership still says it renews", async bad => {
    await plan("r7", "active", { level: true, pointer: true }); const link = async () => { const h = (await get(`/you/${SLUG}`, await cookieOf("r7"))).text; return { btn: /class="btn quiet small"[^>]*>Turn off automatic renewal<\/a>/.test(h), renews: /It renews itself each/.test(h), page: (await get(at("r7", "stop"), await cookieOf("r7"))).status }; };
    const on = await link(); if (!on.btn || !on.renews || on.page !== 200) bad.push(["on", on]);
    await q("UPDATE orgs SET stripe_connected=false WHERE id=$1", [ORG]); const off = await link(); await q("UPDATE orgs SET stripe_connected=true WHERE id=$1", [ORG]); if (off.btn || !off.renews) bad.push(["payments disconnected", off]);
    await q("UPDATE recurring_subscriptions SET pending_change=$2 WHERE id=$1", [R("r7"), JSON.stringify({ action: "stop", key: "x", at: new Date(secs() * 1000).toISOString() })]); const chk = await link(); await q("UPDATE recurring_subscriptions SET pending_change=NULL WHERE id=$1", [R("r7")]); if (chk.btn || !chk.renews) bad.push(["being checked", chk]);
  });
  await rv(8, "a gift that becomes somebody else's during the last look is not changed, and nobody else is written to", async bad => {
    for (const [k, a, qs] of [["r8", "skip", ""], ["r8b", "amount", "?to=40"]]) {
      await plan(k, "active"); await person(k + "z"); const c = await cookieOf(k), form = (await get(at(k, a) + qs, c)).note; let n = 0; const g = async (m, p) => { if (m === "GET" && p.endsWith(S(k)) && ++n === 2) await q("UPDATE recurring_subscriptions SET donor_id=$1 WHERE id=$2", [D(k + "z"), R(k)]); };
      gates.add(g); const r = await send(k, a, form, {}, c); gates.delete(g); await quiet(); const now = await row(k);
      if (n < 2 || r.saved || now.status !== "active" || Number(now.amount) !== 25 || now.pending_change || subs.get(S(k)).pause_collection || mailTo(k + "z").length || (await lines(k + "z")).length) bad.push([a, n, r.says, now.status, mailTo(k + "z").length]);
    }
  });
}
