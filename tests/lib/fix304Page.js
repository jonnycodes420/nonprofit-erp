// tests/lib/fix304Page.js · FIX-304, run by tests/profile-speed1.test.js §4. A DONOR'S PAGE COSTS LESS, AND IS THE SAME PAGE.
//
// A server of its own (pageWorkChild.js is loaded into it), on the suite's database, answering only this file.
//
//   WHAT ONE OPEN COSTS, counted and not timed, so it can't go red by chance: under 6,000 layers of the app's routes tried
//     (main 20,525), under 150 KB of stored Insights parsed (main 1,003), under 250 files looked up (main 624).
//   THE SHORT WALK IS THE SAME WALK. For every GET route: the layers that match its address, in order, are the same ones in
//     the short list and in the whole one. Routes under another spelling and a check for every address, added after the lists
//     were made, are in it at once. An odd address, and a list of another shape, take the whole one.
//   THE DOORS STAY SHUT. Signed out, another organization's person, a volunteer coordinator, somebody limited to their own
//     people, a person in the Trash: each part answers the same through the inside door as its route does alone.
//   FRESH AT ONCE. A gift, a do-not-ask mark and an erasure show on the very next open.
//   AN ANSWER STORED BEFORE THE UPDATE, cut 300 to a part, still gives a person the same Insights.
//
// HOW IT GOES RED: on main the three counts do. In shortWalk.js, leaving out the routes that start with a parameter, or not
// reading the list again when it has grown, turns the walk red; leaving out the checks for every address turns the walk and
// the doors red.
"use strict";
const { spawn } = require("child_process"), path = require("path"), bcrypt = require("bcryptjs");
const { ok, q, waitFor, civilPlusDays } = require("../helpers");
const { FIRST_SCREEN } = require("../../server/donors/profileBundle");

const MADE = ["fin_transactions", "gifts", "interactions", "donors", "users"];   // what the organization below holds, its books first
const ROOT = path.join(__dirname, "../.."), ORG = "org_ps1doors", BY = "FIX-304 fixture", WHO = "system:tests/profile-speed1";
const MOST = { layers: 6000, parsed: 150 * 1024, requires: 250 };
const partsOf = id => FIRST_SCREEN.map(p => p.split(":id").join(encodeURIComponent(id)));

async function fix304(big) {
  const [port] = await require("./freePorts")(1), BASE = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["-r", path.join(__dirname, "pageWorkChild.js"), "server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { JWT_SECRET: "local-test-secret", RESEND_API_KEY: "re_dummy_local", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: "whsec_localtest", ...process.env,
      PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SIGNED_IN_LIMIT: "1000000" } });
  let log = ""; const keep = d => { log = (log + d).slice(-4000); };
  child.stdout.on("data", keep); child.stderr.on("data", keep);
  const waiting = new Map(); let n = 0;
  child.on("message", m => { const f = waiting.get(m.id); waiting.delete(m.id); if (f) f(m.answer); });
  const ask = (what, more = {}) => new Promise(r => { const id = ++n; waiting.set(id, r); child.send({ id, ask: what, ...more }); });
  const call = async (tok, method, url, body) => {
    const r = await fetch(BASE + url, { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not every refusal is JSON */ }
    return { status: r.status, text, body: json };
  };
  const signIn = async email => ((await call(null, "POST", "/auth/login", { email, password: "loadtest1234" })).body || {}).token;
  try {
    if (!await waitFor(async () => (await fetch(`${BASE}/ready`).catch(() => null))?.status === 200, { timeout: 240000, interval: 500 })) throw new Error(`§4's server never became ready: ${log.slice(-600)}`);

    // What one open costs, on the 10,000-person organization, once its first Insights are stored.
    const bigTok = await signIn(`admin@${big.slug}.load`), who = i => `${big.id}_d${i}`;
    const built = await waitFor(async () => { const r = await call(bigTok, "GET", `/insights/donor/${who(7)}`); return r.status === 200 && !r.body.preparing; }, { timeout: 120000, interval: 500 });
    for (let i = 1; i <= 12; i++) await call(bigTok, "GET", `/donors/${who(i)}/profile`);
    await ask("start");
    const one = await call(bigTok, "GET", `/donors/${who(40)}/profile`);
    const cost = await ask("stop");
    const all = one.status === 200 && Object.values(one.body).every(p => p.status === 200);
    console.log(`   one open: ${cost.layers} layers tried, ${Math.round(cost.parsed / 1024)} KB of stored Insights parsed, ${cost.requires} files looked up`);
    ok("§4 the page opens whole, from stored Insights (the counts are not vacuous)", built && all && cost.parsed > 0 && cost.layers > 1000, { built: !!built, status: one.status, cost });
    ok(`§4 one open tries under ${MOST.layers} of the app's layers`, cost.layers < MOST.layers, cost.layers);
    ok(`§4 one open parses under ${MOST.parsed / 1024} KB of stored Insights`, cost.parsed < MOST.parsed, cost.parsed);
    ok(`§4 one open looks up under ${MOST.requires} files`, cost.requires < MOST.requires, cost.requires);

    // An answer stored before the update: the same people, cut 300 to a part.
    const insights = async () => (await Promise.all([3, 40, 611, 9999].map(i => call(bigTok, "GET", `/insights/donor/${who(i)}`)))).map(r => r.text).join("\n");
    const { numberOf } = require("../../server/insights/peopleParts");
    const now = await insights(), kept = await q(`SELECT as_of, part, parts, built_at::text AS built_at, body FROM stored_insights_parts WHERE org_id = $1 AND part >= 0 ORDER BY as_of DESC, part`, [big.id]);
    const day = kept[0].as_of, mine = kept.filter(r => r.as_of === day), people = Object.assign({}, ...mine.map(r => JSON.parse(r.body).people));
    const old = Math.min(96, Math.ceil(Object.keys(people).length / 300)), { people: _gone, ...top } = JSON.parse(mine[0].body);
    const bins = Array.from({ length: old }, () => ({}));
    for (const [id, p] of Object.entries(people)) bins[numberOf(id) % old][id] = p;
    await q(`WITH gone AS (DELETE FROM stored_insights_parts WHERE org_id = $1 AND as_of = $2 AND part >= $3), head AS (UPDATE stored_insights_parts SET parts = $3 WHERE org_id = $1 AND as_of = $2 AND part = -1)
             UPDATE stored_insights_parts p SET parts = $3, body = b.body FROM unnest($4::int[], $5::text[]) AS b(part, body) WHERE p.org_id = $1 AND p.as_of = $2 AND p.part = b.part`,
      [big.id, day, old, bins.map((_, i) => i), bins.map(b => JSON.stringify({ ...top, people: b }))]);
    const [{ n: left }] = await q(`SELECT COUNT(*)::int AS n FROM stored_insights_parts WHERE org_id = $1 AND as_of = $2 AND part >= 0`, [big.id, day]);
    const then = await insights();
    ok(`§4 an answer stored before the update (${old} parts, now ${mine.length}) gives four people the same Insights`, left === old && mine.length > old && then === now && now.includes('"move"'), { left, old, parts: mine.length, same: then === now });

    // The doors.
    for (const t of MADE) await q(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Profile Doors','profile-doors',1,'active','team','America/New_York') ON CONFLICT (id) DO NOTHING`, [ORG]);
    const hash = bcrypt.hashSync("loadtest1234", 4);
    for (const [u, role, sees] of [["admin", "admin", "everyone"], ["coord", "volunteer_coordinator", "everyone"], ["limited", "staff", "assigned"]])
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [`u_ps1d_${u}`, ORG, `${u}@ps1doors.test`, hash, `Doors ${u}`, role, sees]);
    const person = (id, name, more = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,assigned_to,deleted_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'prospect',$5,$6,$7,$8)`,
      [id, ORG, name, `${id}@example.test`, more.of || null, more.trash ? `${civilPlusDays(-1)}T12:00:00Z` : null, WHO, BY]);
    await person("d_ps1d_hers", "Calla Winterbourne", { of: "u_ps1d_limited" });
    await person("d_ps1d_else", "Dorian Ashgrove", { of: "u_ps1d_admin" });
    await person("d_ps1d_trash", "Imogen Farrow", { trash: true });
    for (const d of ["hers", "else", "trash"]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,120,$4,'cash',$5,$6)`, [`g_ps1d_${d}`, ORG, `d_ps1d_${d}`, civilPlusDays(-20), WHO, BY]);
    const toks = { admin: await signIn("admin@ps1doors.test"), coord: await signIn("coord@ps1doors.test"), limited: await signIn("limited@ps1doors.test") };
    await waitFor(async () => !(await call(toks.admin, "GET", "/insights/donor/d_ps1d_hers")).body.preparing, { timeout: 60000, interval: 300 });
    const asked = [["signed out", null, "d_ps1d_hers"], ["another organization's person", toks.admin, who(7)], ["a volunteer coordinator", toks.coord, "d_ps1d_else"],
      ["limited, a colleague's person", toks.limited, "d_ps1d_else"], ["limited, one of theirs", toks.limited, "d_ps1d_hers"], ["a person in the Trash", toks.admin, "d_ps1d_trash"], ["an admin", toks.admin, "d_ps1d_else"]];
    const differ = [], seen = {};
    for (const [what, tok, id] of asked) for (const p of partsOf(id)) {
      const alone = await call(tok, "GET", p), inside = await ask("part", { path: p, headers: tok ? { authorization: `Bearer ${tok}` } : {} });
      (seen[what] = seen[what] || new Set()).add(alone.status);
      if (inside.status !== alone.status || inside.body !== alone.text) differ.push(`${what} ${p}: ${inside.status} inside, ${alone.status} alone`);
    }
    ok(`§4 the doors stay shut: ${asked.length} people asking, every part the same through the inside door as its route alone`, differ.length === 0, differ.slice(0, 5));
    ok("§4 and they are shut: signed out is refused everything, and the others something", [...seen["signed out"]].join() === "401"
      && ["another organization's person", "a volunteer coordinator", "limited, a colleague's person", "a person in the Trash"].every(k => [...seen[k]].some(s => s === 403 || s === 404)) && [...seen["an admin"]].join() === "200",
      Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v]])));

    // Fresh at once: each change, then the next open.
    const open = async id => { const r = await call(toks.admin, "GET", `/donors/${id}/profile`); return { status: r.status, text: r.text, rec: ((r.body || {})[`/donors/${id}`] || {}).body || {} }; };
    const before = await open("d_ps1d_else");
    const gift = await call(toks.admin, "POST", "/donors/d_ps1d_else/gifts", { amount: 35, date: civilPlusDays(0), type: "cash", payment_method: "check" });
    const paid = await open("d_ps1d_else");
    ok("§4 a gift is in Lifetime and the last gift on the very next open", gift.status < 300 && before.rec.figures.lifetime.cents === 12000 && paid.rec.figures.lifetime.cents === 15500, { gift: gift.status, before: before.rec.figures && before.rec.figures.lifetime, after: paid.rec.figures && paid.rec.figures.lifetime });
    const mark = await call(toks.admin, "PUT", "/donors/d_ps1d_else/contact-marks", { marks: { doNotSolicit: true } });
    const marked = await open("d_ps1d_else");
    ok("§4 a do-not-ask mark is on it on the very next open", mark.status < 300 && before.rec.do_not_solicit !== true && marked.rec.do_not_solicit === true, { mark: mark.status, was: before.rec.do_not_solicit, is: marked.rec.do_not_solicit });
    const gone = await call(toks.admin, "POST", "/donors/d_ps1d_else/erase", { confirm: "ERASE" });
    const erased = await open("d_ps1d_else");
    ok("§4 an erased person's name is nowhere in the very next open", gone.status === 200 && before.text.includes("Ashgrove") && !/Ashgrove|d_ps1d_else@example/.test(erased.text), { erase: gone.status, open: erased.status });

    // Last, because it adds routes to this server.
    const w = await ask("walk");
    console.log(`   the app holds ${w.whole} layers; a donor's part tries ${w.donors}; ${w.short} of ${w.routes} GET addresses have a short list`);
    ok(`§4 for every GET route the short list matches the same layers, in the same order, as the whole one`, w.routes > 500 && w.short > w.routes * 0.9 && w.donors < w.whole / 4 && w.wrong.length === 0, w.error || w);
    ok("§4 routes and a check added after boot are met at once, in their place", w.planted === 5 && w.plantedSame, w);
    ok("§4 and the comparison notices a list that lost a check", w.sees === true, w);
    ok("§4 an odd address, and a list of another shape, take the whole list", w.fallsBack && w.oddShape, w);
  } finally {
    const ended = new Promise(r => child.once("exit", r));
    child.kill("SIGTERM");
    const t = setTimeout(() => child.kill("SIGKILL"), 15000);
    await ended; clearTimeout(t);
    for (const t2 of MADE) await q(`DELETE FROM ${t2} WHERE org_id = $1`, [ORG]).catch(() => {});
  }
}

module.exports = { fix304 };
