// tests/fix113-late-payments.test.js · FIX-113. A PAYMENT STEWARD SAW IS LOOKED FOR UNTIL IT CLEARS OR CAN BE READ.
//
// Every giving source against a stand-in that keeps to the dates it is asked for (tests/fix113/providers.js), through the
// real routes, on a pretend calendar. Per source:
//   §1  A $500 payment that clears after 3, 10 or 59 days comes in once, on its own day. The card names it while it waits.
//   §2  One whose amount can't be read for a while comes in when it can.
//   §3  The list under a new name is a failed check with a sentence, never "nothing new". An empty list is fine.
//   §4  A status nobody has seen is not a gift, and the card says so.
//   §5  The newest payment can't be read: the card needs somebody. One odd payment in the middle doesn't stop the card.
//   §6  61 days: "Never cleared", listed. Two checks at once: one gift. Given back first: none.
//   §7  Nothing waits: no request more than before. The look back over 180 days happens once and adds nothing by itself.
// Then: what a check that reads further back must leave alone (`apart`: a gift a person took out, an old failed payment, a
// Square location off and on, a look back longer than one check, another gift's refund). And a location taken off, a source disconnected and connected again, the alert, who may see the list, the
// thank-you that never starts, and every surface agreeing on the money.
// Last, FIX-203 (tests/fix113/asleep.js, a process of its own): an organization that was archived, and what Restore does.
//
// HOW IT GOES RED (run against main): docs/history/FIX-113.md has the count per section and source.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const { PROVIDERS, start, unix } = require("./fix113/providers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const back = n => dayOffset(-n, testNow(), "UTC");   // every org here keeps UTC
const world = Object.fromEntries(Object.keys(PROVIDERS).map(k => [k, { list: [], newKey: null, hits: [] }]));
const orgs = [];
const TABLES = ["source_messages", "source_addresses", "source_mappings", "source_waiting", "mail_blocked", "ledger_post_batches", "user_sessions", "receipts", "merge_proposals", "data_health_dismissals", "data_health_runs", "gift_duplicate_questions", "giving_recurring", "imports", "threads", "tasks",
  "interactions", "connection_checks", "thank_you_drafts", "journey_enrollments", "fin_transactions", "gifts", "giving_sources", "write_effects", "gifts_taken_out", "insight_reviews", "donor_merges", "erasure_records", "deleted_records", "donors", "budgets", "accounts", "fin_funds", "users"];
async function wipe(org) {
  let why = "";
  for (let i = 0; i < 8; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [org]).then(() => true).catch(e => { why = e.message; return false; })) return;
    await new Promise(r => setTimeout(r, 300));
  }
  ok(`${org} is cleared away`, false, why);
}
// A fresh organization with one source, its history (one gift, 90 days ago) brought in on day `from`.
async function fresh(key, tag, { from = 70, seed = null } = {}) {
  const P = PROVIDERS[key], t = `${key}${tag}`, org = `org_f113_${t}`, S = world[key];
  orgs.push(org); await wipe(org);
  S.list = []; S.newKey = null; S.refunds = []; S.gap = 0; S.down = 0;
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','UTC')", [org, `Late ${t}`, `late-${t}`]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [`u_${org}`, org, `admin@${t}.f113-fixture.org`, bcrypt.hashSync("loadtest1234", 4)]);
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${org}`, org]);
  const tok = await login(`admin@${t}.f113-fixture.org`);
  const pay = (id, name, cents, on, is = "ok", extra = {}) => ({ id: `${t}_${id}`, name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@${t}.f113-fixture.org`, cents, on, is, ...extra });
  S.list = [pay("hist", "Hana Quill", 2500, back(90))];
  const src = (await api("POST", "/giving-sources", tok, { provider: key, credentials: P.creds, defaultFundId: `ff_${org}` })).body;
  if (P.config) await api("PATCH", `/giving-sources/${src.id}`, tok, { config: P.config });
  const R = `/giving-sources/${src.id}`;
  const o = {
    org, tok, S, src, pay, R,
    set(id, is) { const p = S.list.find(x => x.id === `${t}_${id}`); Object.assign(p, { is }); },
    // The ordinary check, on a day. The database stamps the check with the real time, so the pretend day is put back.
    async check(n, what = {}) {
      const r = (await api("POST", R + "/sync", tok, { today: back(n), ...what })).body;
      if (r.ok) await q("UPDATE giving_sources SET last_synced_at=$2::timestamptz WHERE id=$1", [src.id, n ? `${back(n)}T12:00:00Z` : new Date(testNow()).toISOString()]);
      return r;
    },
    async first(n) {
      const r = (await api("POST", R + "/import", tok, { today: back(n) })).body;
      await q("UPDATE giving_sources SET last_synced_at=$2::timestamptz WHERE id=$1", [src.id, `${back(n)}T12:00:00Z`]);
      return r;
    },
    gifts: id => q(`SELECT g.id, ROUND(g.amount*100)::int AS cents, g.date::text AS on, d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.external_id=$2`, [org, `${key}:${t}_${id}`]),
    async card() { await api("POST", "/connections/checks/run", tok, {}); return ((await api("GET", "/connections", tok)).body.cards || []).find(c => c.provider === key || (key === "stripe" && c.kind === "own_stripe")) || {}; },
    async held(id) { return ((await api("GET", `/connections/${encodeURIComponent(id)}/waiting`, tok)).body) || {}; },
    row: async id => (await q("SELECT * FROM source_waiting WHERE org_id=$1 AND external_id=$2", [org, `${t}_${id}`]).catch(() => []))[0] || null,
  };
  if (seed) seed(o);   // what else was already there on that first day
  await o.first(from);
  return o;
}
const words = c => `${(c.badge || {}).label} | ${(c.flow || {}).sentence}`;
const only = process.env.F113_PART || "";   // a local run of one part; CI runs every part

async function everySource(key) {
  const label = PROVIDERS[key].label, n = (name, ...a) => ok(`${key}: ${name}`, ...a);
  const bank = key === "givebutter" || key === "paypal" ? "payment" : "bank payment";   // those two never say which it was

  // §1
  for (const days of [3, 10, 59]) {
    const o = await fresh(key, `d${days}`, { from: days });
    o.S.list.push(o.pay("late", "Bo Harlan", 50000, back(days), "pending"), o.pay("wk", "Cy Marlowe", 4500, back(days)));
    for (let d = days; d > 0; d -= Math.max(1, Math.floor(days / 4))) await o.check(d);
    if (days === 10) {
      await o.check(0);
      const c = await o.card();
      n("§1 while it waits the card names it and what it is worth", (c.flow || {}).sentence?.includes(`1 ${bank}, $500 from Bo Harlan, hasn't cleared yet. It comes in when it does.`), words(c));
      n("§1 and it still reads Moving", (c.shape || {}).state === "moving", c.shape);
      n("§1 and it is not in the money", c.dollars30Cents === (c.kind === "own_stripe" ? c.dollars30Cents : 4500), c.dollars30Cents);
    }
    o.set("late", "ok");
    await o.check(0); await o.check(0);
    const g = await o.gifts("late");
    n(`§1 a payment that clears after ${days} days comes in once, on its own day`, g.length === 1 && g[0].cents === 50000 && g[0].on === back(days), g);
    if (days === 10) { const c = await o.card(); n("§1 and the card stops waiting for it", !/cleared/.test(words(c)), words(c)); }
  }

  // §2
  {
    const o = await fresh(key, "amt", { from: 9 });
    o.S.list.push(o.pay("odd", "Di Novak", 7500, back(9), "noamount"));
    await o.check(9);
    o.S.list.push(o.pay("a", "Ed Okafor", 2000, back(4)));
    await o.check(4); await o.check(2);
    o.set("odd", "ok");
    await o.check(0); await o.check(0);
    const g = await o.gifts("odd");
    n("§2 a payment whose amount can be read again comes in once", g.length === 1 && g[0].cents === 7500 && g[0].on === back(9), g);
  }

  // §3
  {
    const o = await fresh(key, "name", { from: 5 });
    o.S.list.push(o.pay("n1", "Flo Prewitt", 6000, back(1)));
    o.S.newKey = "records";
    const r = await o.check(0);
    const c = await o.card();
    n("§3 a list under a new name is a failed check, not an empty one", r.ok === false && r.error === "FORMAT_CHANGED", { ok: r.ok, error: r.error, read: r.rowsRead });
    n("§3 and the card says so, in words", words(c).includes(`${label} changed what it sends, so Steward can't read its gifts. Steward keeps trying.`), words(c));
    o.S.newKey = null;
    const back2 = await o.check(0);
    n("§3 the next good check brings it in", back2.ok === true && (await o.gifts("n1")).length === 1, back2);
    o.S.list = [];
    n("§3 a list with nothing in it is not a fault", (await o.check(0)).ok === true);
  }

  // §4 and §5
  {
    const o = await fresh(key, "odd", { from: 8 });
    o.S.list.push(o.pay("hold", "Gus Reyes", 9000, back(6), "odd"), o.pay("k1", "Ida Stone", 3000, back(5)), o.pay("k2", "Jo Tran", 3500, back(1)));
    await o.check(6); await o.check(3); await o.check(0);
    n("§4 a status nobody has seen is not a gift", (await o.gifts("hold")).length === 0, await o.gifts("hold"));
    let c = await o.card();
    n("§5 one odd payment with newer ones after it leaves the card moving, and says it", (c.shape || {}).state === "moving" && /can't be read/.test(words(c)), { shape: c.shape, words: words(c) });
    o.S.list.push(o.pay("new", "Kay Ulrich", 4000, back(0), "noamount"));
    await o.check(0);
    c = await o.card();
    n("§5 the newest payment can't be read: the card needs somebody", (c.badge || {}).label === "Needs you" && (c.flow || {}).state === "needs_you", words(c));
    n("§5 with the count, the day and the promise", (c.flow || {}).sentence?.includes(`${label} changed what it sends. 2 payments since ${new Date(back(6) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} can't be read. Steward keeps trying them, and none of them is counted yet.`), words(c));
    n("§5 and the button that opens them", (c.flow || {}).step?.label === "See the payments", c.flow && c.flow.step);
    const h = await o.held(c.id);
    n("§5 the list behind it is those two, by id", h.open && h.open.length === 2 && h.count === 2 && h.open.every(r => r.externalId && r.on && r.why), h);
    o.set("hold", "ok"); o.set("new", "ok");
    await o.check(0);
    c = await o.card();
    n("§5 when they can be read both come in and the card is moving again", (await o.gifts("hold")).length === 1 && (await o.gifts("new")).length === 1 && (c.shape || {}).state === "moving" && !/can't be read/.test(words(c)), words(c));
  }

  // §6
  {
    const o = await fresh(key, "never", { from: 61 });
    o.S.list.push(o.pay("never", "Lou Vance", 50000, back(61), "pending"));
    await o.check(61); await o.check(30); await o.check(0);
    const c = await o.card(), h = await o.held(c.id), r = (h.closed || []).find(x => /never$/.test(x.externalId));
    n("§6 after 60 days it is listed as never cleared, and the card stops waiting", !!r && r.outcome === "Never cleared" && !/cleared/.test(words(c)), { closed: h.closed, words: words(c) });

    const t = await fresh(key, "twice", { from: 12 });
    t.S.list.push(t.pay("two", "Mo Wilder", 12000, back(12), "pending"), t.pay("gone", "Ned Xu", 8000, back(12), "pending"));
    await t.check(12); await t.check(6);
    t.set("two", "ok"); t.set("gone", "refunded");
    await Promise.all([t.check(0), t.check(0), t.check(0)]);
    n("§6 three checks at once make one gift", (await t.gifts("two")).length === 1, await t.gifts("two"));
    n("§6 one given back before it cleared makes none", (await t.gifts("gone")).length === 0 && !((await t.held((await t.card()).id)).open || []).length, await t.gifts("gone"));
  }

  // §7
  {
    const o = await fresh(key, "quick", { from: 6 });
    o.S.list.push(o.pay("q1", "Ona Young", 1500, back(5)));
    await o.check(4);
    o.S.hits.length = 0; await o.check(1);
    const calm = o.S.hits.filter(h => !/oauth2/.test(h)).length, want = { zeffy: 2, givebutter: 2, stripe: 2, square: 4, paypal: 1 }[key];
    n("§7 a check with nothing waiting asks for no more than it did before", calm === want, o.S.hits);
    o.S.list.push(o.pay("q2", "Pat Zane", 2200, back(1), "pending"));
    await o.check(1);
    o.S.hits.length = 0; await o.check(0);
    n("§7 nor does one with a payment waiting", o.S.hits.filter(h => !/oauth2/.test(h)).length === want, o.S.hits);

    // A source connected before this build has not been looked back over.
    if (key !== "givebutter") {   // its every check reads everything, so there is nothing to look back for
      await q("UPDATE giving_sources SET lookback_at=NULL WHERE id=$1", [o.src.id]).catch(() => {});
      o.S.list.push(o.pay("missed", "Quin Abbot", 50000, back(40)), o.pay("missed2", "Rae Bond", 3000, back(20)), o.pay("live", "Sal Cole", 1000, back(0)));
      const r = await o.check(0);
      n("§7 the look back adds nothing by itself", r.ok === true && (await o.gifts("missed")).length === 0 && (await o.gifts("live")).length === 1, r);
      const c = await o.card();
      n("§7 the card says how many it found, with a look at them first", (c.flow || {}).sentence?.includes("Steward found 2 payments it hadn't brought in") && (c.flow || {}).step?.label === "See what will come in", words(c));
      const pv = (await api("POST", o.R + "/preview", o.tok, {})).body;
      n("§7 the preview holds those two, to the cent, and writes nothing", pv.needed && pv.held.count === 2 && pv.held.cents === 53000 && (await o.gifts("missed")).length === 0, pv);
      const drafts = async () => Number((await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [o.org]))[0].n);
      const had = await drafts();
      const im = (await api("POST", o.R + "/import", o.tok, {})).body;
      n("§7 Import brings them in once", im.ok === true && (await o.gifts("missed")).length === 1 && (await o.gifts("missed2")).length === 1, im);
      await new Promise(res => setTimeout(res, 700));
      n("§7 and starts no thank-you, even for one from this month", (await drafts()) === had, { had, now: await drafts() });
      o.S.hits.length = 0; await o.check(0);
      n("§7 it looks back once", o.S.hits.filter(h => !/oauth2/.test(h)).length === want && !(await o.card()).flow.sentence.includes("found"), o.S.hits);
    }
    await assertSurfacesAgree(o.org, { token: o.tok, label: `${key} §7` }).then(() => n("§7 every surface says the same money", true), e => n("§7 every surface says the same money", false, e.message));
  }
}

async function theRest() {
  // A location taken off while a payment there waits.
  const o = await fresh("square", "loc", { from: 6 });
  o.S.list.push(o.pay("barn", "Tia Dunn", 7000, back(5), "pending", { loc: "LOC_B" }));
  await o.check(5);
  await api("PATCH", o.R, o.tok, { config: { locationIds: ["LOC_A"] } });
  await o.check(2);
  o.set("barn", "ok"); await o.check(0);
  const c = await o.card();
  ok("a location taken off stops the wait there, and nothing from it comes in", (await o.gifts("barn")).length === 0 && !/cleared/.test(words(c)) && (await o.row("barn"))?.state === "closed", { words: words(c), row: await o.row("barn") });

  // Disconnected and connected again while one waits.
  const z = await fresh("zeffy", "again", { from: 14 });
  z.S.list.push(z.pay("gap", "Uma Ellis", 50000, back(14), "pending"));
  await z.check(14);
  await api("DELETE", z.R, z.tok);
  ok("a disconnected source waits for nothing on its card", !/cleared/.test(words(await z.card())), words(await z.card()));
  z.set("gap", "ok");
  const again = (await api("POST", "/giving-sources", z.tok, { provider: "zeffy", credentials: PROVIDERS.zeffy.creds, defaultFundId: `ff_${z.org}` })).body;
  await api("POST", `/giving-sources/${again.id}/import`, z.tok, {});
  await api("POST", `/giving-sources/${again.id}/sync`, z.tok, {}); await api("POST", `/giving-sources/${again.id}/sync`, z.tok, {});
  ok("connected again, the payment that was waiting comes in once", (await z.gifts("gap")).length === 1, { again, gifts: await z.gifts("gap") });

  // The alert: once for a change, not once a day; and nobody else's organization opens the list.
  const g = await fresh("givebutter", "tell", { from: 5 });
  g.S.list.push(g.pay("t1", "Vic Frost", 1000, back(2)), g.pay("t2", "Wes Gale", 1100, back(1), "odd"), g.pay("t3", "Xan Hope", 1200, back(0), "odd"));
  await g.check(0);
  const tasks = async () => q("SELECT title FROM tasks WHERE org_id=$1 AND title ILIKE '%can''t read%'", [g.org]);
  const sweep = d => api("POST", "/connections/sweep", g.tok, { today: d, notify: false });
  await sweep(back(0)); await sweep(back(0)); await sweep(dayOffset(1, testNow(), "UTC"));
  ok("one task for the change, not one a day", (await tasks()).length === 1, await tasks());
  g.set("t2", "ok"); g.set("t3", "ok"); await g.check(0); await sweep(back(0));
  g.S.list.push(g.pay("t4", "Yul Ince", 1300, back(0), "odd"), g.pay("t5", "Zed Jory", 1400, back(0), "odd")); await g.check(0); await sweep(back(0));
  ok("read again and stopped again is a new change", (await tasks()).length === 2, await tasks());
  const card = await g.card(), theirs = await api("GET", `/connections/${encodeURIComponent(card.id)}/waiting`, z.tok);
  ok("another organization can't open the list", theirs.status === 404, theirs.status);

  // The same payment through two doors: asked, never doubled.
  const t = await fresh("zeffy", "doors", { from: 9 });
  t.S.list.push(t.pay("both", "Abe Kerr", 50000, back(9), "pending"));
  await t.check(9);
  await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,'Abe Kerr',$3,'active','steward',500,1,'system:test','test')", [`d_${t.org}`, t.org, t.S.list.slice(-1)[0].email]);
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'cash',$5,'system:test','test')", [`g_${t.org}`, t.org, `d_${t.org}`, back(8), `ff_${t.org}`]);
  t.set("both", "ok"); await t.check(0);
  const asks = (await api("GET", "/giving-sources/duplicates", t.tok)).body.questions || [];
  ok("one typed by hand while it waited is asked about, not added twice", asks.length === 1 && (await t.gifts("both")).length === 0 && !/cleared/.test(words(await t.card())), asks);

  // A person erased takes their name off a payment that waits.
  const e = await fresh("zeffy", "erase", { from: 4 });
  e.S.list.push(e.pay("er", "Hana Quill", 5000, back(1), "pending")); await e.check(0);
  const { run } = require("../server/erasure/alsoErase"); require("../server/connections/waiting");
  await run({ step: (sql, p) => q(sql, p), orgId: e.org, donorId: "d_none", name: "Hana Quill" });
  ok("an erased person's name leaves the waiting list", (await e.row("er")) && (await e.row("er")).donor_name === null, await e.row("er"));
}

// A CHECK THAT READS FURTHER BACK CHANGES NOTHING IT DIDN'T COME FOR.
async function apart() {
  const forget = o => q("UPDATE giving_sources SET lookback_at=NULL WHERE id=$1", [o.src.id]);   // as a source connected before this build
  const finance = o => q("SELECT ROUND(SUM(amount)*100)::int AS cents FROM fin_transactions WHERE org_id=$1 AND ROUND(amount*100)=50000", [o.org]).then(r => r[0].cents || 0);
  // Each way a person takes a gift out, and its Undo. `p` waits, so every check from here reads back past the gift.
  const ways = {
    del: { name: "deleted", out: async (o, g) => (await api("DELETE", `/gifts/${g.id}`, o.tok)).status, back: async (o, g) => (await api("POST", `/gifts/${g.id}/restore`, o.tok, {})).status },
    not: { name: "marked Not a gift", out: async (o, g) => (await api("POST", `/insights/review/${g.id}`, o.tok, { decision: "not_gift", as: "purchase" })).status, back: async (o, g) => (await api("POST", `/insights/review/${g.id}/undo`, o.tok, {})).status },
    merge: { name: "taken off as the copy in a merge",
      out: async (o, g) => {
        const [d] = await q("SELECT donor_id FROM gifts WHERE id=$1", [g.id]);
        await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,'Bo Harlan','bo.h@f113-fixture.org','active','steward',500,1,'system:test','test')", [`dk_${o.org}`, o.org]);
        await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'cash',$5,'system:test','test')", [`gk_${o.org}`, o.org, `dk_${o.org}`, back(20), `ff_${o.org}`]);
        const m = await api("POST", "/data-health/merge", o.tok, { keptId: `dk_${o.org}`, mergedId: d.donor_id, oneGift: [g.id] });
        o.mergeId = m.body.mergeId; return m.status === 201 ? 200 : m.status;
      },
      back: async o => (await api("POST", `/data-health/merges/${o.mergeId}/undo`, o.tok, {})).status },
    purge: { name: "on somebody deleted for good", out: async (o, g) => {
      const [d] = await q("SELECT donor_id FROM gifts WHERE id=$1", [g.id]);
      await api("DELETE", `/donors/${d.donor_id}`, o.tok);
      return (await api("POST", "/donors/purge-trash", o.tok, { confirm: "empty" })).status;
    } },
  };
  for (const [tag, w] of Object.entries(ways)) {
    const o = await fresh("zeffy", `out${tag}`, { from: 22 });
    o.S.list.push(o.pay("g", "Bo Harlan", 50000, back(20)), o.pay("p", "Cy Marlowe", 1000, back(21), "pending"));
    await o.check(20); await o.check(16);
    const [g] = await o.gifts("g"), did = await w.out(o, g), booked = await finance(o), n = tag === "merge" ? 1 : 0;
    ok(`a gift ${w.name} is out`, did === 200 && (await o.gifts("g")).length === 0, did);
    await o.check(8); await o.check(0);
    ok(`and a payment that waits doesn't bring it back`, (await o.gifts("g")).length === 0 && (await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=500", [o.org])).length === n, await o.gifts("g"));
    ok(`nor is it on the books again`, (await finance(o)) === booked, { booked, now: await finance(o) });
    ok(`nor is anybody asked about it`, !(await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.org])).length);
    if (w.back) {
      ok(`its Undo puts back that one gift`, (await w.back(o, g)) === 200 && (await o.gifts("g")).length === 1, await o.gifts("g"));
      await o.check(0);
      ok(`and the next check leaves it one`, (await o.gifts("g")).length === 1, await o.gifts("g"));
    }
    // The same, met first by the look back.
    const l = await fresh("zeffy", `look${tag}`, { from: 22 });
    l.S.list.push(l.pay("g", "Bo Harlan", 50000, back(20)));
    await l.check(20); await l.check(16);
    await w.out(l, (await l.gifts("g"))[0]);
    l.S.list.push(l.pay("p", "Cy Marlowe", 1000, back(21), "pending"));
    await forget(l); await l.check(0);
    ok(`the look back doesn't offer it`, !/found/.test(words(await l.card())) && !(await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [l.org])).length, words(await l.card()));
    l.set("g", "odd"); await l.check(0);
    ok(`nor does the card wait for it`, !/can't be read/.test(words(await l.card())), words(await l.card()));
  }

  // A merge's copy, after an erasure cleared what the merge kept. The merged record goes with the kept one, never by itself
  // (FIX-241); and with whoever that one was merged into since.
  for (const side of ["kept", "last"]) {
    const o = await fresh("zeffy", `outerase${side}`, { from: 22 });
    o.S.list.push(o.pay("g", "Bo Harlan", 50000, back(20)), o.pay("p", "Cy Marlowe", 1000, back(21), "pending"));
    await o.check(20); await o.check(16);
    const [g] = await o.gifts("g"), [d] = await q("SELECT donor_id FROM gifts WHERE id=$1", [g.id]);
    await ways.merge.out(o, g);
    const alone = (await api("POST", `/donors/${d.donor_id}/erase`, o.tok, { confirm: "ERASE" })).status;
    let id = `dk_${o.org}`;
    if (side === "last") { const top = (await api("POST", "/donors", o.tok, { name: "Bo Harlan Senior" })).body.id; await api("POST", "/data-health/merge", o.tok, { keptId: top, mergedId: id }); id = top; }
    const er = await api("POST", `/donors/${id}/erase`, o.tok, { confirm: "ERASE" });
    const cleared = (await q("SELECT gift_undo FROM donor_merges WHERE id=$1", [o.mergeId]))[0].gift_undo === null;
    await o.check(0);
    const asked = await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.org]);
    ok(`a copy taken off in a merge stays out, and isn't asked about, after the ${side} record is erased`, alone === 409 && er.status === 200 && cleared && !(await o.gifts("g")).length && !asked.length, { alone, status: er.status, cleared, asked: asked.length, gifts: await o.gifts("g") });
  }

  // An old failed payment of somebody who has paid since.
  {
    const o = await fresh("stripe", "plan", { from: 100 }), S = { sub: "sub_113" };
    o.S.list.push(o.pay("m1", "Bo Harlan", 5000, back(80), "ok", S), o.pay("m2", "Bo Harlan", 5000, back(50), "ok", S));
    await o.check(80); await o.check(50);
    o.S.list.push(o.pay("p", "Cy Marlowe", 1000, back(24), "pending"), o.pay("mf", "Bo Harlan", 5000, back(20), "failed", S));
    await o.check(20);
    const plan = async () => (await q("SELECT status, missed_for::text AS missed_for, expected_next::text AS next FROM giving_recurring WHERE org_id=$1", [o.org]))[0] || {};
    ok("a monthly payment that fails is told the day it does", (await plan()).status === "missed", await plan());
    o.S.list.push(o.pay("m3", "Bo Harlan", 5000, back(18), "ok", S));
    await o.check(16); await o.check(10); await o.check(4);
    o.S.list.push(o.pay("m4", "Bo Harlan", 5000, back(0), "ok", S));
    const seen = [];
    for (let i = 0; i < 2; i++) { await o.check(0); seen.push((await plan()).status); }
    ok("and once they have paid, reading back over it says nothing more", seen.every(x => x === "active") && (await plan()).missed_for !== (await plan()).next, { seen, plan: await plan() });
  }

  // A Square location taken off, and put back, with a payment there that a look back found.
  {
    const o = await fresh("square", "found", { from: 100 });
    await o.check(10); await forget(o);
    o.S.list.push(o.pay("old", "Tia Dunn", 7000, back(50), "ok", { loc: "LOC_B" })); await o.check(0);
    ok("square: the look back finds the payment at the Barn", /found 1 payment/.test(words(await o.card())), words(await o.card()));
    const put = ids => api("PATCH", o.R, o.tok, { config: { locationIds: ids } });
    await put(["LOC_A"]);
    ok("square: with that location off, the card offers nothing its preview wouldn't show", !/found/.test(words(await o.card())) && (await api("POST", o.R + "/preview", o.tok, {})).body.needed === false, words(await o.card()));
    await put(["LOC_A", "LOC_B"]);
    const pv = (await api("POST", o.R + "/preview", o.tok, {})).body, im = (await api("POST", o.R + "/import", o.tok, {})).body;
    ok("square: put back, Import adds what the preview showed", pv.fresh?.count === 1 && pv.fresh.cents === 7000 && im.giftsCreated === 1 && (await o.gifts("old")).length === 1, { fresh: pv.fresh, im });
    ok("square: and the card stops offering it", !/found/.test(words(await o.card())), words(await o.card()));
  }

  // A look back longer than one check is allowed to be (400 pages).
  {
    const o = await fresh("zeffy", "long", { from: 5 });
    o.S.list.push(o.pay("now", "Ed Okafor", 900, back(0)), o.pay("o2", "Cy Marlowe", 3000, back(100)), o.pay("o3", "Di Novak", 3100, back(80)));
    await o.check(1); await forget(o); o.S.gap = 401;
    const one = (await api("POST", o.R + "/sync", o.tok, {})).body, two = (await api("POST", o.R + "/sync", o.tok, {})).body;
    ok("a look back that stops at the page limit adds nothing old when it carries on", (await o.gifts("now")).length === 1 && !(await o.gifts("o2")).length && !(await o.gifts("o3")).length, { one: one.notices, created: two.giftsCreated });
    ok("and it finishes, and offers what it found", /found 2 payments/.test(words(await o.card())) && !!(await q("SELECT lookback_at FROM giving_sources WHERE id=$1", [o.src.id]))[0].lookback_at, words(await o.card()));
    o.S.gap = 0;
  }

  // Import of what a look back found, while another gift has a refund of its own.
  {
    const o = await fresh("stripe", "money", { from: 80 });
    o.S.list.push(o.pay("kept", "Cy Marlowe", 9000, back(70)), o.pay("miss", "Di Novak", 7000, back(65)));
    o.S.list.pop(); await o.check(70); await o.check(20);
    o.S.list.push(o.pay("miss", "Di Novak", 7000, back(65)));
    const re = (id, of, cents, n) => ({ id: `re_${id}`, charge: o.S.list.find(x => x.id.endsWith("_" + of)).id, amount: cents, status: "succeeded", created: unix(back(n)) });
    o.S.refunds = [re("other", "kept", 9000, 40), re("own", "miss", 500, 30)];
    await forget(o); await o.check(0);
    const pv = (await api("POST", o.R + "/preview", o.tok, {})).body, im = (await api("POST", o.R + "/import", o.tok, {})).body;
    ok("Import records the refunds its preview showed, and no other", pv.refunds.count === 1 && pv.refunds.cents === 500 && im.refundsRecorded === 1 && im.refundCents === 500, { shown: pv.refunds, recorded: im.refundsRecorded, cents: im.refundCents });
  }
}

// FIX-324: a monthly gift seen only by its pattern, stopped and started again. The longer run takes over the plan's
// counts; what has been given through it never goes down for a new gift.
async function longerRun() {
  const pay = (o, n) => o.S.list.push(o.pay(`m${n}`, "Pat Tern", 2000, back(n)));
  const o = await fresh("zeffy", "run", { from: 30, seed: o => [500, 470, 440, 410, 380, 170, 140, 110, 80, 50].forEach(n => pay(o, n)) });
  const given = async () => {
    const [d] = await q("SELECT donor_id FROM giving_recurring WHERE org_id=$1", [o.org]);
    return d ? ((await api("GET", `/donors/${d.donor_id}/rail`, o.tok)).body.recurringAll || [])[0]?.given?.value : null;
  };
  const before = await given();
  pay(o, 20); await o.check(0);
  const after = await given();
  ok("a sixth gift in the newer run adds to what was given through it", before === 200 && after === 220, { before, after });
}

// FIX-203. Every check it makes is counted here, and a part that stops early is a check that fails.
// It runs whole hours of every background job, for every organization there is, so it has a database of its own: in a shard's, the
// organizations thirty suites left behind would be worked through too.
async function asleep() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest"), main = new URL(url), own = `${url.pathname.slice(1)}_asleep`;
  url.pathname = "/" + own; main.pathname = "/postgres";
  const admin = async sql => { const c = new (require("pg").Client)({ connectionString: main.toString() }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  const drop = () => admin(`DROP DATABASE IF EXISTS "${own}" WITH (FORCE)`);
  await drop(); await admin(`CREATE DATABASE "${own}"`);
  try { await archived(url.toString()); } finally { await drop(); }
}
function archived(DATABASE_URL) {
  return new Promise(done => {
    const c = require("child_process").spawn(process.execPath, [require("path").join(__dirname, "fix113/asleep.js")], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL } });
    let buf = "", tail = "", n = 0;
    const line = l => { if (!l.startsWith("@@")) { tail = (tail + l + "\n").slice(-1500); return; } const r = JSON.parse(l.slice(2)); n++; ok(r.name, r.pass, r.detail); };
    c.stdout.on("data", d => { const a = (buf + d).split("\n"); buf = a.pop(); a.forEach(line); }); c.stderr.on("data", d => { tail = (tail + d).slice(-1500); });
    c.on("close", code => { ok("an archived organization: every part ran", code === 0 && n >= 40, { code, n, tail }); done(); });
  });
}

(async () => {
  const ports = [...new Set([Number(process.env.CALENDAR_MOCK_PORT || 5618), Number(process.env.STRIPE_MOCK_PORT || 5603)])], servers = [];
  for (const p of ports) servers.push(await start(world, p));
  const part = async (name, f) => { if (only && !only.split(",").includes(name)) return; console.log(`\n── ${name} ──`); try { await f(); } catch (e) { ok(`${name}: ran to the end`, false, e.stack || e.message); } };
  try {
    for (const key of Object.keys(PROVIDERS)) await part(key, () => everySource(key));
    await part("apart", apart);
    await part("rest", theRest);
    await part("run", longerRun);
    // FIX-273: a monthly gift "did not arrive" only on the word of a good, whole read (tests/lib/fix273Checks.js)
    const F273 = require("./lib/fix273Checks")({ ok, api, q, fresh, back });
    for (const key of Object.keys(PROVIDERS)) await part(`late-${key}`, () => F273.everySource(key));
    await part("late-rest", F273.theRest);
    await part("late-held", F273.held);
  } finally {
    for (const s of servers) await new Promise(r => s.close(r));
    await part("asleep", asleep);   // it needs these ports for stand-ins of its own
    for (const o of orgs) await wipe(o);
    await closeDb();
  }
  summary();
})();
