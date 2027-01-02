// tests/connect5-every-source.test.js · CONNECT-5. THE SAME PAYMENT IS IN STEWARD EXACTLY ONCE, WHATEVER BROUGHT IT.
//
// Every giving source against its own stand-in (tests/connect5/providers.js), through the real routes. Per source:
//   §1  NOT SET UP READS NOTHING, AND EVERY SCREEN SAYS WHAT IS MISSING. Square has no location; the others' key is
//       refused. No gift, no read of history marked, and the one missing step on Connections and on the source's tile.
//   §2  SEEN FIRST. The preview holds every payment, as far back as the provider keeps them, and writes nothing.
//   §3  A GIFT TYPED BY HAND, THEN THE SAME PAYMENT: one gift and one question. A payment that names only a customer is
//       on that person. A second read adds nothing.
//   §4  A REFUND REVERSES ITS OWN GIFT, ONCE: all of one, part of one, and one on a gift matched by "Same gift",
//       given back while the question waited. Two more reads record nothing more.
//   §5  The card says moving, what it last found, its money in 30 days and how to disconnect; every screen agrees.
// Then, across doors:
//   §6  A FILE decides as the source does: a row that looks like a synced gift is asked about, in the preview and in
//       both writes, and "Two gifts" brings it in.
//   §7  THE GIFT FORM asks before a gift that came in from a source, and "Save anyway" records it.
//   §8  MATCH THEM ALL is exactly the set the rule asks one at a time, with any one set to Two gifts.
//   §9  A DONATION THROUGH STEWARD'S OWN PAGES (the Stripe webhook) that looks like a typed gift: a 200, one question, no
//       second gift and no second person, however often Stripe sends it. Both answers; money given back while it waited.
//       The donor is told it arrived, it is never "started, not finished", and the next month's payment is its own gift.
//   §10 ONE LIST SAYS WHICH CONNECTIONS ARE OFFERED (shared/connectionsLive.js, BOOKS-1 item 4; tests/connect5/onTheList.js).
//       Every connection that exists is on it, and no screen or sign-in route offers one it says isn't proven.
//   §12 STRIPE'S OWN PAYMENTS FILE, then its live connection: one gift and one refund each (tests/connect5/stripeFile.js).
//
//   §13 FIX-204: A GIFT'S DAY IS THE ORGANIZATION'S. Paid at 7:30 PM in New York on December 31, it is December 31's gift from
//       every company, in the preview's words, in the gift, in its refund and in the books, on a first read and on a check.
//   §14 FIX-205: SOMEBODY RECORDS THE SAME REFUND BY HAND WHILE A CHECK IS SAVING IT. The check sees the gift changed, writes
//       nothing, reads it again and counts hers. Another amount of hers stays, and the company's is recorded beside it.
//
//   §15 "TWO GIFTS" ON A FILE'S ROW writes what the import would have written, beside the same row brought in with nothing here
//       (tests/connect5/everythingItSaid.js).
//
// HOW IT GOES RED (run against main): see docs/history/CONNECT-5.md for the count per section.
// Standard scratch stack (tests/README.md). Sends nothing; every provider is local.
"use strict";
const http = require("http");
const { execFile } = require("child_process");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const { PROVIDERS, handler } = require("./connect5/providers");
const stripeLib = require("stripe")("sk_test_fixture");
const { BASE } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const back = n => dayOffset(-n, testNow(), "UTC");   // the org's own day: every org here keeps UTC
const world = Object.fromEntries(Object.keys(PROVIDERS).map(k => [k, { list: [], deny: false }]));
const seen = [];
const TABLES = ["source_waiting", "import_gift_ids", "mail_blocked", "ledger_post_batches", "user_sessions", "receipts", "gift_starts", "giving_page_versions", "tribute_notices", "giving_pages", "merge_proposals", "data_health_dismissals", "data_health_runs", "gift_duplicate_questions", "giving_recurring", "imports", "threads", "tasks",
  "donor_merges", "auctions", "events", "pledges", "custom_field_defs", "interactions", "connection_checks", "thank_you_drafts", "fin_transactions", "gifts", "giving_sources", "donors", "households", "budgets", "accounts", "fin_funds", "users"];
const orgs = [];
async function wipe(org) {
  let why = "";
  for (let i = 0; i < 8; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [org]).then(() => true).catch(e => { why = e.message; return false; })) return;
    await new Promise(r => setTimeout(r, 300));
  }
  ok(`${org} is cleared away`, false, why);
}
async function fresh(tag, tz = "UTC") {
  const org = `org_c5_${tag}`; orgs.push(org); await wipe(org);
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team',$4)", [org, `Every source ${tag}`, `every-source-${tag}`, tz]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [`u_${org}`, org, `admin@${tag}.c5-fixture.org`, bcrypt.hashSync("loadtest1234", 4)]);
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${org}`, org]);
  const tok = await login(`admin@${tag}.c5-fixture.org`);
  const mail = n => `${n.toLowerCase()}@${tag}.c5-fixture.org`;
  return {
    org, tok, mail,
    async typed(id, first, last, cents, on) {
      await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','steward',$5,1,'system:test','test')`,
        [`d_${tag}_${id}`, org, `${first} ${last}`, mail(first), cents / 100]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,notes,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash',$6,'typed note',$7,'Rosa Admin')`,
        [`g_${tag}_${id}`, org, `d_${tag}_${id}`, cents / 100, on, `ff_${org}`, `u_${org}`]);
    },
    pay: (id, first, last, cents, on, extra = {}) => ({ id: `${tag}_${id}`, first, last, email: mail(first), cents, on, ...extra }),
    gifts: async (cond = "TRUE", p = []) => q(`SELECT g.id, ROUND(g.amount*100)::int AS cents, g.date, g.refund_of, g.external_id, g.notes, d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND ${cond}`, [org, ...p]),
    asks: async () => (await api("GET", "/giving-sources/duplicates", tok)).body.questions || [],
    connect: async key => (await api("POST", "/giving-sources", tok, { provider: key, credentials: PROVIDERS[key].creds, defaultFundId: `ff_${org}` })).body,
    source: async id => (await q("SELECT backfilled_at, status FROM giving_sources WHERE id=$1", [id]))[0],
    card: async key => ((await api("GET", "/connections", tok)).body.cards || []).find(c => c.provider === key || (key === "stripe" && c.kind === "own_stripe")) || {},
  };
}

async function everySource(key) {
  const P = PROVIDERS[key], n = (name, ...a) => ok(`${key}: ${name}`, ...a);
  const o = await fresh(key), S = world[key];
  await o.typed("ann", "Ann", "Ferris", 30000, back(4));
  S.list = [
    o.pay("same", "Ann", "Ferris", 30000, back(3)),
    o.pay("full", "Bo", "Lindqvist", 8000, back(40)),
    o.pay("part", "Cy", "Marlowe", 50000, back(60)),
    o.pay("old", "Di", "Novak", 7500, back(800)),
    ...(P.customers ? [o.pay("cust", "Ed", "Okafor", 12500, back(20), { cust: true })] : []),
  ];
  S.list.push(o.pay("week", "Flo", "Prewitt", 4500, back(2)));
  const total = S.list.reduce((t, p) => t + p.cents, 0);

  // §1
  S.deny = key !== "square";
  const src = await o.connect(key), R = `/giving-sources/${src.id}`;
  n("§1 it connects", !!src.id, src);
  await api("POST", R + "/sync", o.tok, {});
  await api("POST", R + "/import", o.tok, {});
  const half = await o.source(src.id), card = await o.card(key), tile = ((await api("GET", "/giving-sources", o.tok)).body.sources || []).find(s => s.id === src.id) || {};
  n("§1 half set up, it reads nothing and no history is marked as read", (await o.gifts("g.giving_source_id IS NOT NULL")).length === 0 && half && half.backfilled_at === null, half);
  const cardSays = JSON.stringify([card.flow, card.shape, card.sentence]), tileSays = JSON.stringify(tile);
  n("§1 Connections names the missing step", P.needs.test(cardSays), cardSays.slice(0, 500));
  // Square's tile says it in the browser (tests/connect2/square1.js §11): it holds no error to read here.
  if (key !== "square") n("§1 so does the source's own tile", P.needs.test(tileSays), tileSays.slice(0, 700));
  n("§1 the card does not say it is moving", !!card.shape && card.shape.state !== "moving" && !!card.shape.step, card.shape);

  // §2
  S.deny = false;
  if (P.config) await api("PATCH", R, o.tok, { config: P.config });
  const before = (await o.gifts()).length;
  const pv = (await api("POST", R + "/preview", o.tok, {})).body;
  n("§2 the preview holds every payment, 800 days back, to the cent", pv.held && pv.held.count === S.list.length && pv.held.cents === total, JSON.stringify(pv).slice(0, 300));
  n("§2 one looks like the gift typed by hand, the rest are new", pv.ask && pv.ask.count === 1 && pv.askByHand === 1 && pv.fresh.count === S.list.length - 1, pv.ask);
  n("§2 looking writes nothing", (await o.gifts()).length === before);

  // §3
  const im = (await api("POST", R + "/import", o.tok, { locationIds: pv.locationIds })).body || {};
  n("§3 the read brings in what the preview called new", im.ok === true && pv.fresh && im.giftsCreated === pv.fresh.count, JSON.stringify(im).slice(0, 300));
  const asks = await o.asks();
  n("§3 the typed gift is one gift and one question", (await o.gifts("d.name='Ann Ferris'")).length === 1 && asks.length === 1 && asks[0].existingGiftId === `g_${key}_ann`, asks);
  if (P.customers) n("§3 a payment naming only a customer is on that person", (await o.gifts("g.external_id=$2", [`${key}:${key}_cust`]))[0]?.name === "Ed Okafor");
  const held = (await o.gifts()).length;
  await api("POST", R + "/sync", o.tok, {});
  n("§3 a second read adds and asks nothing", (await o.gifts()).length === held && (await o.asks()).length === 1);

  // §4
  const give = (id, cents) => Object.assign(S.list.find(p => p.id === `${key}_${id}`), { back: cents, backId: `${key}_rf_${id}`, backOn: back(1) });
  give("same", 30000); give("full", 8000); give("part", 2000);
  const s4 = (await api("POST", R + "/sync", o.tok, {})).body;
  const of = async g => (await o.gifts("g.refund_of=$2", [g])).map(x => x.cents);
  const id = async x => (await o.gifts("g.external_id=$2", [`${key}:${key}_${x}`]))[0]?.id || "none";
  n("§4 a payment given back in full reverses its gift", (await of(await id("full"))).join() === "-8000", { got: await of(await id("full")), s4: JSON.stringify(s4).slice(0, 300) });
  n("§4 $20 back on a $500 gift takes off $20", (await of(await id("part"))).join() === "-2000", await of(await id("part")));
  n("§4 the gift in question is untouched while it waits", (await of(`g_${key}_ann`)).length === 0);
  const ans = asks[0] ? await api("POST", `/giving-sources/duplicates/${asks[0].id}/same-gift`, o.tok, {}) : {};
  const ann = await o.gifts("d.name='Ann Ferris' AND g.refund_of IS NULL");
  n("§4 Same gift: one gift, its note kept, reversed once", ans.status === 200 && ann.length === 1 && ann[0].notes === "typed note" && (await of(`g_${key}_ann`)).join() === "-30000", { ans: ans.body, ann });
  const after = (await o.gifts()).length;
  await api("POST", R + "/sync", o.tok, {}); await api("POST", R + "/sync", o.tok, {});
  n("§4 two more reads record nothing more", (await o.gifts()).length === after, { after, now: (await o.gifts()).length });

  // FIX-113: a status nobody has seen is not money, whichever company says it. It is kept on the card's list, not counted.
  S.list.push(o.pay("odd", "Gil", "Orton", 6600, back(2), { status: "on_hold_for_review" }));
  await api("POST", R + "/sync", o.tok, {});
  const odd = (await api("GET", `/connections/${src.id}/waiting`, o.tok)).body;
  n("§4 a payment with a status Steward doesn't know is not a gift, and is listed", (await o.gifts()).length === after && (odd.open || []).length === 1 && odd.open[0].externalId === `${key}_odd` && /status/.test(odd.open[0].why), odd);
  S.list.pop();
  await q("DELETE FROM source_waiting WHERE org_id=$1", [o.org]);

  // §5
  const c5 = await o.card(key), sh = c5.shape || {};
  n("§5 the card says moving, its last read and how to disconnect", sh.state === "moving" && !!sh.last && sh.questions === 0 && !!sh.disconnect && /stay/i.test(sh.disconnect.keeps || ""), { why: c5.reasons, sh });
  const r = await assertSurfacesAgree(o.org, { token: o.tok, soft: true, label: `after ${key}` });
  n("§5 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
  const d = sh.disconnect ? await api(sh.disconnect.method, sh.disconnect.path, o.tok, {}) : {};
  n("§5 Disconnect keeps every gift", d.status === 200 && (await o.gifts()).length === after, d.status);
}

// §13. The last December 31 that is over, at 7:30 PM in New York: 00:30 on January 1 in the company's own clock.
async function eveningGifts(key) {
  const P = PROVIDERS[key], n = (name, ...a) => ok(`${key}: §13 ${name}`, ...a), S = world[key];
  const o = await fresh(`${key}_eve`, "America/New_York"), y = Number(back(3).slice(0, 4)), eve = `${y - 1}-12-31`, night = `${y}-01-01T00:30:00Z`;
  const tonight = `${back(1)}T03:30:00Z`, day = back(2);   // 10:30 or 11:30 PM in New York, the evening before `back(1)`
  S.deny = false;
  S.list = [o.pay("eve", "Una", "Vale", 11100, night), o.pay("noon", "Wes", "Yarrow", 12200, `${eve}T17:00:00Z`), o.pay("lately", "Yan", "Abbot", 14400, back(20))];
  const src = await o.connect(key), R = `/giving-sources/${src.id}`;
  if (P.config) await api("PATCH", R, o.tok, { config: P.config });
  const pv = (await api("POST", R + "/preview", o.tok, {})).body, months = JSON.stringify(pv);
  n("the preview calls it that December's", !months.includes(`"${y}-01`) && !months.includes(`January ${y}`), months.slice(0, 500));
  await api("POST", R + "/import", o.tok, { locationIds: pv.locationIds });
  const dated = async id => (await o.gifts("g.external_id=$2", [`${key}:${key}_eve_${id}`]))[0]?.date;
  n("a first read dates it December 31", (await dated("eve")) === eve && (await dated("noon")) === eve, { eve: await dated("eve"), noon: await dated("noon") });
  S.list.push(o.pay("now", "Xia", "Zell", 13300, tonight));
  Object.assign(S.list[2], { back: 14400, backId: `${key}_rf_lately`, backOn: tonight });
  await api("POST", R + "/sync", o.tok, {});
  n("an ordinary check dates an evening gift that evening", (await dated("now")) === day, { want: day, got: await dated("now") });
  const rf = await o.gifts("g.refund_of IS NOT NULL");
  // Zeffy never says when: its refund is dated the day a check found it (docs/decisions/recurring-and-stripe.md).
  const gaveBack = key === "zeffy" ? dayOffset(0, testNow(), "America/New_York") : day;
  n("money given back in the evening is given back that day", rf.length === 1 && rf[0].date === gaveBack, rf);
  // A question asked before FIX-204 holds the next day. The next check puts it right, so "Two gifts" writes the right one.
  await o.typed(`${key}q`, "Zoe", "Birch", 15500, day);
  S.list.push(o.pay("asked", "Zoe", "Birch", 15500, tonight));
  await api("POST", R + "/sync", o.tok, {});
  const [ask] = await o.asks();
  await q("UPDATE gift_duplicate_questions SET occurred_at=$2, candidate=jsonb_set(candidate, '{occurredAt}', to_jsonb($2::text)) WHERE org_id=$1", [o.org, back(1)]);
  await api("POST", R + "/sync", o.tok, {});
  if (ask) await api("POST", `/giving-sources/duplicates/${ask.id}/keep-both`, o.tok, {});
  n("a question already waiting writes the right day", !!ask && (await dated("asked")) === day, { ask: !!ask, got: await dated("asked") });
  // A gift read before FIX-204 keeps the day it has: a later check neither moves it nor brings it in again.
  await q("UPDATE gifts SET date=$2 WHERE org_id=$1 AND external_id=$3", [o.org, back(1), `${key}:${key}_eve_now`]);
  const held = (await o.gifts()).length;
  await api("POST", R + "/sync", o.tok, {});
  n("a gift already saved is not moved or doubled", (await dated("now")) === back(1) && (await o.gifts()).length === held && (await o.asks()).length === 0);
  await theCount(key, o, src.id, { S, n, dated, eve, y, day, tonight });
}

// §14. The person's row is held, so the check waits just before its save; the refund typed here lands first.
async function sameRefundTwice(key) {
  const S = world[key], o = await fresh(`${key}_beside`);
  S.deny = false; S.list = [o.pay("a", "Una", "Vale", 20000, back(20)), o.pay("b", "Wes", "Yarrow", 20000, back(21))];
  const src = await o.connect(key), R = `/giving-sources/${src.id}`;
  if (PROVIDERS[key].config) await api("PATCH", R, o.tok, { config: PROVIDERS[key].config });
  const pv = (await api("POST", R + "/preview", o.tok, {})).body;
  await api("POST", R + "/import", o.tok, { locationIds: pv.locationIds });
  const { Client } = require("pg");
  for (const [i, hers, want] of [[0, 3000, "-3000"], [1, 1000, "-1000,-3000"]]) {
    const [g] = await q("SELECT id, donor_id FROM gifts WHERE org_id=$1 AND external_id=$2", [o.org, `${key}:${S.list[i].id}`]);
    Object.assign(S.list[i], { back: 3000, backId: `${key}_rf_beside${i}`, backOn: back(1) });
    const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    await c.query("BEGIN"); await c.query("SELECT 1 FROM donors WHERE id=$1 FOR NO KEY UPDATE", [g.donor_id]);
    const me = (await c.query("SELECT pg_backend_pid() p")).rows[0].p, sync = api("POST", R + "/sync", o.tok, {});
    let waits = false;
    for (let n = 0; n < 200 && !waits; n++) { await new Promise(r => setTimeout(r, 50)); waits = (await q("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [me])).length > 0; }
    await c.query(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,refund_reason,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'refund',$6,'typed',$7,'Rosa Admin')`,
      [`g_${key}_hers${i}`, o.org, g.donor_id, -hers / 100, back(1), g.id, `u_${o.org}`]);
    await c.query("COMMIT"); await c.end(); await sync;
    await api("POST", R + "/sync", o.tok, {});
    const rows = (await o.gifts("g.refund_of=$2", [g.id])).map(x => x.cents).sort((a, b) => b - a).join();
    ok(`§14 ${key}: ${hers === 3000 ? "the refund she recorded meanwhile is that refund, once" : "one of another amount is hers, and the company's is recorded too"}`, waits && rows === want, { waits, rows, want });
    ok(`§14 ${key}: the person's total is what is left`, Math.round(100 * (await q("SELECT total_giving t FROM donors WHERE id=$1", [g.donor_id]))[0].t) === 20000 + want.split(",").reduce((a, b) => a + Number(b), 0));
  }
}

// §13, the gifts saved before FIX-204, counted by scripts/ops/fix204-evening-gifts-readonly.js. Going in: "now" is a day out. Planted: "eve" in the
// wrong year, with a receipt, on a person whose household has a statement; "noon" moved ten days by somebody here; one question with the wrong day.
const mockPort = Number(process.env.CALENDAR_MOCK_PORT || 5618), at = p => `http://localhost:${mockPort}${p}`;
const script = (name, env = {}) => new Promise(done => execFile("node", [`scripts/ops/${name}.js`], { cwd: require("path").join(__dirname, ".."), env: { ...process.env,
  GIVEBUTTER_API_BASE: at("/givebutter/v1"), ZEFFY_API_BASE: at("/zeffy/api/v1"), SQUARE_API_BASE: at("/square/v2"), PAYPAL_API_BASE: at("/paypal"), STRIPE_SOURCE_API_BASE: at("/v1"),
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", ...env } },
  (e, out, err) => done({ code: e ? e.code || 1 : 0, out: String(out), err: String(err) })));
async function theCount(key, o, src, { S, n, dated, eve, y, day, tonight }) {
  await o.typed(`${key}w`, "Abe", "Colt", 16600, day);
  S.list.push(o.pay("waits", "Abe", "Colt", 16600, tonight));
  await api("POST", `/giving-sources/${src}/sync`, o.tok, {});
  await q("UPDATE gift_duplicate_questions SET occurred_at=$2 WHERE org_id=$1 AND status='open'", [o.org, back(1)]);
  const [una] = await q("SELECT id, donor_id FROM gifts WHERE org_id=$1 AND external_id=$2", [o.org, `${key}:${key}_eve_eve`]), hh = `hh_${o.org}`;
  await q("UPDATE gifts SET date=$2 WHERE id=$1", [una.id, `${y}-01-01`]);
  await q("UPDATE gifts SET date=(date::date - 10)::text WHERE org_id=$1 AND external_id=$2", [o.org, `${key}:${key}_eve_noon`]);
  await q("INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ($1,$2,'Vale household',$3)", [hh, o.org, `d_${key}_eve_${key}w`]).catch(() => {});
  await q("UPDATE donors SET household_id=$2 WHERE id=$1", [una.donor_id, hh]);
  const receipt = (id, donor, gift, type, year, house) => q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,household_id,receipt_number,amount,deductible_amount,snapshot,created_by,created_by_name)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$1,111,111,'{}','system:test','test')`, [`rc_${o.org}_${id}`, o.org, donor, gift, type, year, house]);
  await receipt("own", una.donor_id, una.id, "gift", y, null);
  await receipt("ye", `d_${key}_eve_${key}w`, null, "household_year_end", y - 1, hh);
  const all = async () => JSON.stringify([await q("SELECT * FROM gifts WHERE org_id=$1 ORDER BY id", [o.org]), await q("SELECT * FROM gift_duplicate_questions WHERE org_id=$1 ORDER BY id", [o.org]),
    await q("SELECT * FROM giving_sources WHERE org_id=$1", [o.org]), await q("SELECT * FROM receipts WHERE org_id=$1 ORDER BY id", [o.org])]);
  const before = await all(), r = await script("fix204-evening-gifts-readonly");
  const lines = r.out.split("\n"), from = lines.findIndex(l => l.startsWith(`${o.org}  ${key}  `)), mine = from < 0 ? "" : [lines[from], ...lines.slice(from + 1, lines.findIndex((l, i) => i > from && !l.startsWith("    ")))].join("\n");
  const crossed = f => (back(1).slice(0, f) !== day.slice(0, f) ? 1 : 0), yearCents = 111 + 133 * crossed(4);   // "now" crosses a month or a year too on some days
  n("the count finds the two gifts a day out, and the one in the wrong year", r.code === 0 && mine.includes(`5 gifts here, 5 still at the company. A day out: 2, $244.00. In the wrong month: ${1 + crossed(7)}. In the wrong year: ${1 + crossed(4)}, $${yearCents}.00.`), mine || r);
  n("it names that payment, its receipt and its household's statement", mine.includes(`${key}_eve_eve  $111.00  saved as ${y}-01-01, paid ${eve}  (has its own receipt)  (its donor or their household has a year-end statement`), mine);
  n("it leaves out a day somebody changed, and counts the waiting question", mine.includes("1 gift more than a day apart") && mine.includes(`1 "Same gift?" question waits with the wrong day`), mine);
  n("it prints no name and no email", !/Una|Vale|Zell|Colt|@/.test(r.out + r.err), r.out.slice(0, 600));
  n("and every gift, question and receipt is as it was", (await all()) === before);
}

// §13, the day itself. No server: what a reader makes of what a company wrote.
function theDay() {
  const { toCivilDate: d } = require("../sources/field"), n = (name, got, want) => ok(`§13 ${name}`, got === want, { got, want });
  const LA = "America/Los_Angeles", NY = "America/New_York", late = "2027-01-01T07:30:00Z";
  n("11:30 PM in Los Angeles on December 31 is December 31", d(late, LA), "2026-12-31");
  n("the same moment in unix seconds is the same day", d(Date.parse(late) / 1000, LA), "2026-12-31");
  n("the morning of January 1 in Auckland is January 1, while it is still December 31 in UTC", d("2026-12-31T20:00:00Z", "Pacific/Auckland"), "2027-01-01");
  n("a value that is only a day stays that day", d("2026-12-31", LA), "2026-12-31");
  n("an offset on the value is read (PayPal)", d("2027-01-01T00:30:00+0000", NY), "2026-12-31");
  n("a short offset is read too", d("2026-12-31 19:30:00-05", NY), "2026-12-31");
  n("no zone handed in means New York", d("2027-01-01T00:30:00Z"), "2026-12-31");
  n("a time nobody can read keeps the day beside it, so the gift still comes in", d("2026-12-31 07:30 PM", NY), "2026-12-31");
  // A moment with no zone on it is UTC, wherever the server runs.
  const was = process.env.TZ, got = [];
  for (const tz of ["Asia/Tokyo", LA]) { process.env.TZ = tz; got.push(d("2027-01-01 00:30:00", NY)); }
  if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  n("the server's own zone decides nothing", got.join(), "2026-12-31,2026-12-31");
  const { mapTransaction, mapStoppedPlan } = require("../sources/givebutter"), typed = on => mapTransaction({ id: "c1", amount: 25, status: "succeeded", created_at: on, first_name: "Ida" }, { timezone: NY }).row.occurredAt;
  n("a check typed into Givebutter for December 31 (midnight, UTC) stays December 31", typed("2026-12-31T00:00:00Z"), "2026-12-31");
  // The key is what stops one stopped plan being raised twice, so it keeps the day every plan already read has in it.
  const plan = mapStoppedPlan({ id: "p1", status: "cancelled", amount: 25, updated_at: "2027-01-01T00:30:00Z", first_name: "Ida" }, { today: "2027-01-05", timezone: NY }).row;
  n("a stopped plan is dated the evening it stopped", plan.occurredAt, "2026-12-31");
  n("and its key keeps the day it always had", plan.externalId, "plan:p1:cancelled:2027-01-01");
}

// §13. East of UTC the organization's day starts first: a payment a look back found, dated the 2nd there, was the 1st in the company's clock.
async function eastOfUtc() {
  const o = await fresh("east", "Pacific/Auckland"), S = world.stripe; S.deny = false; S.list = [];
  const src = await o.connect("stripe"), R = `/giving-sources/${src.id}`;
  await api("POST", R + "/import", o.tok, {});
  S.list.push(o.pay("early", "Kiri", "Ngata", 9900, `${back(31)}T20:00:00Z`));
  await q("UPDATE giving_sources SET lookback_at=NULL WHERE id=$1", [src.id]);
  await api("POST", R + "/sync", o.tok, {});
  const [w] = await q("SELECT state, made_on::text AS on FROM source_waiting WHERE source_id=$1", [src.id]);
  ok("§13 a look back dates it the organization's day", w && w.state === "found" && w.on === back(30), w);
  const pv = (await api("POST", R + "/preview", o.tok, {})).body;
  ok("§13 and the preview still shows it", pv.fresh && pv.fresh.count === 1 && pv.fresh.rows[0].on === back(30), JSON.stringify(pv).slice(0, 400));
  // FIX-113's count looks back 180 of the organization's own days. At 8 AM on the 10th in Auckland it is still the 9th in New York, whose day starts a day earlier.
  const noon = `${back(-3)}T20:00:00Z`;   // the instant the script is told it is: `back(-4)` in Auckland, `back(-3)` in New York
  S.list = [o.pay("in", "Kiri", "Ngata", 5100, `${back(175)}T12:30:00Z`), o.pay("out", "Kiri", "Ngata", 5200, `${back(177)}T06:00:00Z`)];
  const r = await script("fix113-missed-payments-readonly", { TEST_MODE: "1", NODE_OPTIONS: `-r ${require("path").join(__dirname, "clock.js")}`, STEWARD_TEST_NOW: noon, STEWARD_TEST_OFFSET_MS: "" });
  ok("§13 FIX-113's count uses the organization's own day", r.code === 0 && r.out.includes(`${o.org}  stripe: 1 payments in 180 days, 1 not in Steward, $51.00`), r.out.split("\n").filter(l => l.includes(o.org)).join() || r);
}

// §6, §7: one synced gift, then a file and the form.
async function otherDoors() {
  const o = await fresh("doors"), S = world.zeffy; S.deny = false;
  S.list = [o.pay("a", "Fay", "Quill", 21000, back(50)), o.pay("b", "Gus", "Rowe", 22000, back(50)), o.pay("c", "Hal", "Stone", 300000, back(5))];
  const src = await o.connect("zeffy");
  await api("POST", `/giving-sources/${src.id}/import`, o.tok, {});
  ok("§6 three gifts are here from Zeffy", (await o.gifts()).length === 3);
  const file = { fileName: "old list.csv", sheets: [{ name: "Sheet1", grid: [["Date", "Donor", "Email", "Amount"], [back(51), "Fay Quill", o.mail("Fay"), "210"], [back(51), "Ivy Trent", o.mail("Ivy"), "40"]] }] };
  const u = (await api("POST", "/sheet-import/understand", o.tok, file)).body || {};
  ok("§6 the file's preview asks about the row that looks like Zeffy's gift", /same \$210 gift already here from Zeffy/.test(JSON.stringify(u)), JSON.stringify(u.aside || u.setAside || Object.keys(u)).slice(0, 400));
  const c = await api("POST", "/sheet-import/commit", o.tok, { ...file, background: true });
  for (let i = 0; i < 200 && c.status === 202; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, o.tok); if (j.body.status !== "running") break; await new Promise(r => setTimeout(r, 150)); }
  const fay = async () => (await o.gifts("d.name='Fay Quill'")).length;
  let asks = await o.asks();
  ok("§6 the import writes one new gift and one question", (await fay()) === 1 && (await o.gifts("d.name='Ivy Trent'")).length === 1 && asks.length === 1 && asks[0].door === "file", asks);
  const two = asks[0] ? await api("POST", `/giving-sources/duplicates/${asks[0].id}/keep-both`, o.tok, {}) : {};
  ok("§6 Two gifts brings the row in", two.status === 200 && (await fay()) === 2, two.body);
  // the column-mapped door, with an old and a twin
  const [gus] = await q("SELECT id FROM donors WHERE org_id=$1 AND name='Gus Rowe'", [o.org]);
  const h = await api("POST", "/gifts/import-history", o.tok, { importId: "imp_c5doors0001", gifts: [{ donorId: gus.id, amount: 220, date: back(50), type: "cash" }, { donorId: gus.id, amount: 15, date: back(50), type: "cash" }] });
  ok("§6 the gift-history door asks too, and writes the other row", h.status === 200 && (await o.gifts("d.name='Gus Rowe'")).length === 2 && (await o.asks()).length === 1, JSON.stringify(h.body).slice(0, 400));
  const cb = await api("POST", "/donors/import-combined", o.tok, { importId: "imp_c5doors0002", donors: [{ name: "Hal Stone", email: o.mail("Hal") }], gifts: [{ donorIndex: 0, amount: 3000, date: back(6), type: "cash" }] });
  ok("§6 so does the people-and-gifts door", cb.status === 200 && (await o.gifts("d.name='Hal Stone'")).length === 1 && (await o.asks()).length === 2, JSON.stringify(cb.body).slice(0, 400));
  // §7
  const [hal] = await q("SELECT id FROM donors WHERE org_id=$1 AND name='Hal Stone'", [o.org]);
  for (const x of await o.asks()) if (/Hal/.test(x.donorName || "")) await api("POST", `/giving-sources/duplicates/${x.id}/same-gift`, o.tok, {});
  const form = { amount: "3000", date: back(4), type: "cash", askIfOnFile: true };
  const warn = await api("POST", `/donors/${hal.id}/gifts`, o.tok, form);
  ok("§7 the form asks: it looks like the one that came in from Zeffy", warn.status === 409 && /^A \$3,000 gift from Zeffy on [A-Z][a-z]{2} \d{1,2} already exists\. Same gift\?$/.test(warn.body.sentence || "") && !!warn.body.giftId && (await o.gifts("d.name='Hal Stone'")).length === 1, warn.body);
  const anyway = await api("POST", `/donors/${hal.id}/gifts`, o.tok, { ...form, confirmOnFile: true });
  ok("§7 Save anyway records it", anyway.status === 201 && (await o.gifts("d.name='Hal Stone'")).length === 2, anyway.status);
  const r = await assertSurfacesAgree(o.org, { token: o.tok, soft: true, label: "after a file and the form" });
  ok("§7 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
}

// §8: the same five typed gifts in two organisations. One answers each question, the other presses Match them all.
async function matchAll() {
  const run = async (tag, press) => {
    const o = await fresh(tag), S = world.givebutter; S.deny = false; S.list = [];
    for (let i = 0; i < 5; i++) { const nm = ["Jo", "Kit", "Lou", "Max", "Nan"][i]; await o.typed(`t${i}`, nm, "Upton", 10000 + i * 100, back(10 + i)); S.list.push(o.pay(`t${i}`, nm, "Upton", 10000 + i * 100, back(9 + i))); }
    S.list.push(o.pay("far", "Jo", "Upton", 10000, back(30)), o.pay("new", "Oz", "Vale", 5000, back(8)));
    const src = await o.connect("givebutter"), R = `/giving-sources/${src.id}`;
    const pv = (await api("POST", R + "/preview", o.tok, {})).body;
    const im = (await api("POST", R + "/import", o.tok, press ? { match: { keys: pv.ask.rows.map(r => r.key), two: [`givebutter:${tag}_t4`] } } : {})).body;
    if (!press) for (const x of await o.asks()) await api("POST", `/giving-sources/duplicates/${x.id}/${/_t4$/.test(x.existingGiftId) ? "keep-both" : "same-gift"}`, o.tok, {});
    const rows = (await o.gifts()).map(g => `${g.name}|${g.cents}|${g.date}|${String(g.external_id || "").replace(tag, "")}|${g.notes || ""}`).sort();
    return { o, pv, im, rows, left: (await o.asks()).length };
  };
  const one = await run("each", false), all = await run("all", true);
  ok("§8 the preview lists every one that looks alike, with the gift to open", all.pv.ask && all.pv.ask.count === 5 && all.pv.ask.rows.length === 5 && all.pv.ask.rows.every(r => r.key && r.giftId && r.donorId), all.pv.ask);
  ok("§8 one press matches four, adds the one set to Two gifts, and leaves nothing to ask", all.im && all.im.matched === 4 && all.im.matchedAdded === 1 && all.im.giftsCreated === 3 && all.left === 0, JSON.stringify(all.im).slice(0, 400));
  ok("§8 the gifts are exactly those of answering one at a time", one.left === 0 && JSON.stringify(one.rows) === JSON.stringify(all.rows), { one: one.rows, all: all.rows });
  const r = await assertSurfacesAgree(all.o.org, { token: all.o.tok, soft: true, label: "after Match them all" });
  ok("§8 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
}

// §9
const settle = () => new Promise(r => setTimeout(r, 1200));
async function ownPages() {
  const o = await fresh("own"), acct = "acct_c5_own", day = dayOffset(0, testNow(), "UTC");
  await q("UPDATE orgs SET stripe_account_id=$2, stripe_connected=true, receipts_enabled=true, legal_name='Every source own', ein='12-3456789' WHERE id=$1", [o.org, acct]);
  await q("INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_c5_own',$1,'c5-own','Give','active')", [o.org]);
  let seq = 0;
  const fire = async (type, object, id = `evt_c5_${++seq}`) => {
    const payload = JSON.stringify({ id, type, account: acct, data: { object } });
    const r = await fetch(BASE + "/stripe/webhook", { method: "POST", body: payload, headers: { "Content-Type": "application/json",
      "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const pays = (id, email, name, cents, md = {}) => fire("payment_intent.succeeded", { id, object: "payment_intent", amount_received: cents, receipt_email: email,
    metadata: { donor_email: email, donor_name: name, giving_page_id: "gp_c5_own", ...md } });
  const back = (pi, cents, of) => fire("charge.refunded", { id: `ch_${pi}`, object: "charge", payment_intent: pi, amount: of, amount_refunded: cents });
  const of = async name => o.gifts("d.name=$2 AND g.refund_of IS NULL", [name]);
  const people = async name => (await q("SELECT id FROM donors WHERE org_id=$1 AND name=$2", [o.org, name])).length;
  const ask = async name => (await o.asks()).filter(x => x.door === "stripe" && x.donorName === name);
  const say = (x, how) => api("POST", `/giving-sources/duplicates/${x.id}/${how}`, o.tok, {});

  await o.typed("jo", "Jo", "Keller", 25000, dayOffset(-1, testNow(), "UTC"));
  await q("INSERT INTO gift_starts (id,org_id,checkout_session_id,giving_page_id,form_name,amount,frequency,email,started_at) VALUES ('gs_c5_own',$1,'cs_c5_own','gp_c5_own','Give',250,'once',$2,NOW())", [o.org, o.mail("Jo")]);
  const one = await pays("pi_c5_jo", o.mail("Jo"), "Jo Keller", 25000, { tribute_type: "memory", tribute_name: "Lou Keller" });
  const again = await pays("pi_c5_jo", o.mail("Jo"), "Jo Keller", 25000);
  ok("§9 Stripe gets its 200, both times it sends it", one.status === 200 && again.status === 200, { one, again });
  ok("§9 a donation that looks like a typed gift is one question and no second gift", (await of("Jo Keller")).length === 1 && (await ask("Jo Keller")).length === 1, { g: await of("Jo Keller"), asks: await o.asks() });
  const x = (await ask("Jo Keller"))[0] || {};
  ok("§9 the question says whose gift it looks like, and when the receipt goes", /same \$250 gift Rosa Admin entered by hand/.test(x.sentence) && /receipt goes out when you answer/.test(x.sentence), x.sentence);
  const card = await o.card("stripe");
  ok("§9 the Stripe card carries the question", card.shape && card.shape.questions === 1, card.shape);
  const conf = (await api("GET", "/give/every-source-own/confirmation?s=cs_c5_own")).body;
  ok("§9 the donor's page says it was received", conf.landed === true && conf.amount === 250 && /has been received/.test(conf.sentence), conf);
  await q("UPDATE gift_starts SET expired_at=NOW() WHERE id='gs_c5_own'");
  const open = (await api("GET", "/gift-starts", o.tok)).body;
  ok("§9 it is never on the 'started, not finished' list", !(open.rows || []).some(r => r.status === "open"), open.rows);
  const same = await say(x, "same-gift"); await settle();
  const [jo] = await q("SELECT * FROM gifts WHERE org_id=$1 AND stripe_payment_id='pi_c5_jo'", [o.org]);
  ok("§9 Same gift: one gift, its note kept, carrying the payment, its page and the tribute", same.status === 200 && (await of("Jo Keller")).length === 1 && jo && jo.id === "g_own_jo" && jo.notes === "typed note" && jo.giving_page_id === "gp_c5_own" && jo.tribute_name === "Lou Keller", { same: same.body, jo });
  ok("§9 and one receipt", (await q("SELECT id FROM receipts WHERE org_id=$1 AND gift_id='g_own_jo' AND voided_at IS NULL", [o.org])).length === 1);
  await pays("pi_c5_jo", o.mail("Jo"), "Jo Keller", 25000);
  const month = await pays("pi_c5_jo2", o.mail("Jo"), "Jo Keller", 25000);
  ok("§9 the same event again adds nothing, and her next payment is its own gift", month.status === 200 && (await of("Jo Keller")).length === 2 && (await ask("Jo Keller")).length === 0, await of("Jo Keller"));

  // Typed with no email, then given online with one: no second person while it waits. $30 comes back before the answer.
  await o.typed("kit", "Kit", "Moreno", 9000, day);
  await q("UPDATE donors SET email=NULL WHERE id='d_own_kit'");
  await pays("pi_c5_kit", o.mail("Kit"), "Kit Moreno", 9000);
  ok("§9 a donor typed with no email is asked about, and is still one person", await people("Kit Moreno") === 1 && (await ask("Kit Moreno")).length === 1);
  const held = await back("pi_c5_kit", 3000, 9000);
  const kitAsk = (await ask("Kit Moreno"))[0] || {};
  ok("§9 money given back while it waits is kept, and said", held.status === 200 && /Part of it has since been given back/.test(kitAsk.sentence) && (await of("Kit Moreno"))[0].cents === 9000, kitAsk.sentence);
  await say(kitAsk, "same-gift"); await settle();
  const kit = await of("Kit Moreno");
  ok("§9 and comes off the one gift when it is answered", kit.length === 1 && kit[0].cents === 6000, kit);

  // Two gifts: the payment as the page would have written it, on the day it came.
  await o.typed("lee", "Lee", "Osei", 4000, day);
  await pays("pi_c5_lee", o.mail("Lee"), "Lee Osei", 4000);
  const lee = (await ask("Lee Osei"))[0] || {};
  await q("UPDATE gift_duplicate_questions SET occurred_at=$2 WHERE id=$1", [lee.id, dayOffset(-1, testNow(), "UTC")]);
  const two = await say(lee, "keep-both"); await settle();
  const leeNow = await q("SELECT id, date, giving_page_id, stripe_payment_id FROM gifts WHERE org_id=$1 AND donor_id='d_own_lee'", [o.org]);
  const online = leeNow.find(g => g.stripe_payment_id === "pi_c5_lee");
  ok("§9 Two gifts: the second is the page's, dated the day it came", two.status === 200 && leeNow.length === 2 && !!online && online.giving_page_id === "gp_c5_own" && String(online.date).slice(0, 10) === dayOffset(-1, testNow(), "UTC"), { two: two.body, leeNow });

  // Given back in full while it waited: Two gifts adds no second one.
  await o.typed("max", "Max", "Petrov", 7000, day);
  await pays("pi_c5_max", o.mail("Max"), "Max Petrov", 7000);
  await back("pi_c5_max", 7000, 7000);
  await say((await ask("Max Petrov"))[0] || {}, "keep-both");
  ok("§9 one given back in full while it waited adds nothing", (await of("Max Petrov")).length === 1 && (await o.asks()).length === 0, await of("Max Petrov"));
  const r = await assertSurfacesAgree(o.org, { token: o.tok, soft: true, label: "after the giving pages' answers" });
  ok("§9 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
}

// §11 FIX-76 item 2: ONE CARD, ONE LAST ACTIVITY. A gift taken on the pages this morning, dated five days ago (the
// fleet's Stripe card: "4 gifts taken Dec 21" beside "The last gift came through 5 days ago. Usually about 5.6 a week").
// Every line on the card reads the one fact; the usual rhythm is said only when the gap is real. And QuickBooks and Xero,
// not set up, say what waits and what is missing by the same lines a connected one does, with Connect as the step.
async function oneLastActivity() {
  const o = await fresh("last"), acct = "acct_c5_last";
  await q("UPDATE orgs SET stripe_account_id=$2, stripe_connected=true, qbo_sync_enabled=true WHERE id=$1", [o.org, acct]);
  await q("INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_c5_last',$1,'c5-last','Give','active')", [o.org]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_last_g',$1,'Gil Hart','gil@last.c5-fixture.org','active','steward','system:test','test')`, [o.org]);
  const gift = (i, daysBack, takenNow) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,stripe_payment_id,created_at,created_by,created_by_name)
      VALUES ($1,$2,'d_last_g',15,$3::text,'online',$4,$5,${takenNow ? "NOW()" : "($3::text)::date + time '12:00'"},'system:stripe-webhook','Stripe')`,
    [`g_last_${i}`, o.org, back(daysBack), `ff_${o.org}`, `pi_c5_last_${i}`]);
  for (let i = 0; i < 12; i++) await gift(i, 6 + i, false);     // about one a day for twelve days
  await gift("now", 5, true);                                     // taken this morning, dated five days ago
  const c = await o.card("stripe"); const lastAt = c.proof && c.proof.last && c.proof.last.at;
  const stampDay = lastAt ? new Date(lastAt).toISOString().slice(0, 10) : null;   // the org keeps UTC
  const flowDay = c.flow && c.flow.lastFlow && String(c.flow.lastFlow.at).slice(0, 10);
  ok("§11 FIX-76 the Stripe card's lines read one last-activity day: the flow's day is the stamp's day",
    !!stampDay && flowDay === stampDay && c.flow.lastFlow.days === 0 && c.silentDays === 0, { stampDay, flow: c.flow, silentDays: c.silentDays, shape: c.shape && c.shape.last });
  ok("§11 FIX-76 it says the gift came through today, and no usual rhythm when the gap is not real",
    /came through today/.test(c.flow.sentence) && !/Usually/.test(c.flow.sentence) && !/\d+ days ago/.test(c.word ? c.word.sentence : ""), { flow: c.flow.sentence, word: c.word });
  // The card's flow comes from the same code on every deployment; a laptop holds no Intuit or Xero sign-in app, so its card
  // reads "Not available yet" there, and the lines are read with connecting on (oauthReady), as staging and prod have it.
  const BF = require("../server/finance/booksFacts"), ST = require("../server/connections/status"), dbq = require("../db").query;
  const [orgRow] = await q("SELECT org_kind, qbo_auto_sync, qbo_sync_enabled, xero_auto_sync, timezone FROM orgs WHERE id=$1", [o.org]);
  for (const key of ["quickbooks", "xero"]) {
    const card = await o.card(key), books = await (key === "xero" ? BF.xeroFacts : BF.qboFacts)(dbq, o.org, orgRow);
    const b = { ...card, flow: ST.flowOf({ ...card, heldForOrg: false }, { books, oauthReady: true, today: back(0), tz: "UTC" }) }, f = b.flow || {};
    ok(`§11 FIX-76 ${key} not set up says what waits and what is missing, with Connect as its step`,
      !b.connected && /waiting\./.test(f.head || "") && (f.fixes || []).some(x => /General/.test(x.words)) && !!f.step && /^Connect /.test(f.step.label) && f.sentence.startsWith(f.head),
      { connected: b.connected, flow: f });
  }
}

(async () => {
  const ports = [...new Set([Number(process.env.CALENDAR_MOCK_PORT || 5618), Number(process.env.STRIPE_MOCK_PORT || 5603)])];
  const servers = [];
  for (const p of ports) { const s = http.createServer(handler(world, seen)); await new Promise((r, j) => s.once("error", j).listen(p, r)); servers.push(s); }
  const only = process.env.C5_PART || "";   // a local run of one part; CI sets nothing and runs every part
  const part = async (name, f) => { if (only && name !== only && !(only === "in the evening" && name.endsWith(only))) return; console.log(`\n── ${name} ──`); try { await f(); } catch (e) { ok(`${name}: ran to the end`, false, e.stack || e.message); } };
  try {
    for (const key of Object.keys(PROVIDERS)) await part(key, () => everySource(key));
    for (const key of Object.keys(PROVIDERS)) await part(`${key} in the evening`, () => eveningGifts(key));
    await part("the same refund twice", () => sameRefundTwice("givebutter"));
    await part("the day itself in the evening", async () => theDay());
    await part("east of UTC in the evening", eastOfUtc);
    await part("a file and the form", otherDoors);
    await part("match them all", matchAll);
    await part("Steward's own giving pages", ownPages);
    await part("one card, one last activity", oneLastActivity);
    await part("which connections are offered", async () => require("./connect5/onTheList")({ ok, api, o: await fresh("list") }));
    await part("a Stripe file and its connection", async () => require("./connect5/stripeFile")({ ok, api, o: await fresh("sfile"), evening: () => fresh("sfileny", "America/New_York"), S: world.stripe, back, assertSurfacesAgree }));
    await part("everything its row said", async () => require("./connect5/everythingItSaid")({ ok, api, BASE, fresh, back, assertSurfacesAgree }));
    if (!only) ok("Steward only ever read from a provider", seen.length > 0 && seen.every(s => s.method === "GET" || s.token));
  } finally {
    for (const s of servers) await new Promise(r => s.close(r));
    for (const o of orgs) await wipe(o);
    await closeDb();
  }
  summary();
})();
