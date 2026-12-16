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
//
// HOW IT GOES RED (run against main): see docs/history/CONNECT-5.md for the count per section.
// Standard scratch stack (tests/README.md). Sends nothing; every provider is local.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const { PROVIDERS, handler } = require("./connect5/providers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const back = n => dayOffset(-n, testNow(), "UTC");   // the org's own day: every org here keeps UTC
const world = Object.fromEntries(Object.keys(PROVIDERS).map(k => [k, { list: [], deny: false }]));
const seen = [];
const TABLES = ["merge_proposals", "data_health_dismissals", "data_health_runs", "gift_duplicate_questions", "giving_recurring", "imports", "threads", "tasks",
  "interactions", "connection_checks", "thank_you_drafts", "fin_transactions", "gifts", "giving_sources", "donors", "budgets", "accounts", "fin_funds", "users"];
const orgs = [];
async function wipe(org) {
  for (let i = 0; i < 8; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [org]).then(() => true).catch(() => false)) return;
    await new Promise(r => setTimeout(r, 300));
  }
}
async function fresh(tag) {
  const org = `org_c5_${tag}`; orgs.push(org); await wipe(org);
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','UTC')", [org, `Every source ${tag}`, `every-source-${tag}`]);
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

  // §5
  const c5 = await o.card(key), sh = c5.shape || {};
  n("§5 the card says moving, its last read and how to disconnect", sh.state === "moving" && !!sh.last && sh.questions === 0 && !!sh.disconnect && /stay/i.test(sh.disconnect.keeps || ""), { why: c5.reasons, sh });
  const r = await assertSurfacesAgree(o.org, { token: o.tok, soft: true, label: `after ${key}` });
  n("§5 every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
  const d = sh.disconnect ? await api(sh.disconnect.method, sh.disconnect.path, o.tok, {}) : {};
  n("§5 Disconnect keeps every gift", d.status === 200 && (await o.gifts()).length === after, d.status);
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
  ok("§7 the form asks: it looks like the one that came in from Zeffy", warn.status === 409 && /^This looks like the \$3,000 that came in from Zeffy on /.test(warn.body.sentence || "") && !!warn.body.giftId && (await o.gifts("d.name='Hal Stone'")).length === 1, warn.body);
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

(async () => {
  const ports = [...new Set([Number(process.env.CALENDAR_MOCK_PORT || 5618), Number(process.env.STRIPE_MOCK_PORT || 5603)])];
  const servers = [];
  for (const p of ports) { const s = http.createServer(handler(world, seen)); await new Promise((r, j) => s.once("error", j).listen(p, r)); servers.push(s); }
  const part = async (name, f) => { console.log(`\n── ${name} ──`); try { await f(); } catch (e) { ok(`${name}: ran to the end`, false, e.stack || e.message); } };
  try {
    for (const key of Object.keys(PROVIDERS)) await part(key, () => everySource(key));
    await part("a file and the form", otherDoors);
    await part("match them all", matchAll);
    ok("Steward only ever read from a provider", seen.length > 0 && seen.every(s => s.method === "GET" || s.token));
  } finally {
    for (const s of servers) await new Promise(r => s.close(r));
    for (const o of orgs) await wipe(o);
    await closeDb();
  }
  summary();
})();
