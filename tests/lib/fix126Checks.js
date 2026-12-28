// tests/lib/fix126Checks.js · FIX-126, run by tests/fix73-one-thank-you.test.js §4 and §5.
//
//   §4 THE LIST OPENS ON OLD STATISTICS (and Data health on none). The minutes after a big import: the database's statistics on the drafts were taken
//      when this org had none. 5,000 drafts, the product's own 10 s limit, the count and the list's own rule.
//   §5 THE SAME ANSWER, DRAFT BY DRAFT. Small made-up organizations from a fixed seed. Three answers for every draft and gift:
//      HELD (one person's read), IS_HELD (a whole organization's), and the rule written out again here in plain JavaScript,
//      because the first two share their judging and would go wrong together.
//
// The drafts are written in transactions that are rolled back, on one connection with JIT off, as the application runs.
// HOW IT GOES RED: in shared/numbers/sameThanks.js HELD_DRAFTS, group by the email as typed (drop LOWER and TRIM): §5's two
// ways part. Take noClash "phone" out of LOOKALIKE: both part from the rule here. Put HELD back in thankBacklog.js backlog, or `query` back
// for querySetwise in routes/dataHealth.js: §4.
"use strict";
const { Client } = require("pg");
const { dayOffset } = require("../clock");
const TB = require("../../shared/numbers/thankBacklog");
const ST = require("../../shared/numbers/sameThanks");

const ROUNDS = 150, LIMIT_S = 10;
const dollars = s => { let i = 0; return s.replace(/\?/g, () => "$" + (++i)); };

async function oldStatistics(c, ok) {
  const query = async (s, a) => (await c.query(dollars(s), a)).rows;
  await c.query("BEGIN");
  try {
    // another org's few drafts, so the statistics say "nearly none" rather than nothing at all
    await c.query(`INSERT INTO orgs (id,name,org_slug) VALUES ('org_fix126z','Larkmoor Pantry','org_fix126z'), ('org_fix126a','Fernhollow Arts','org_fix126a')`);
    await c.query(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('f126z','org_fix126z','Ottilie Marsh','system:test','test')`);
    await c.query(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) SELECT 'f126z'||i,'org_fix126z','f126z',5,$1,'system:test','test' FROM generate_series(1,50) i`, [dayOffset(-5)]);
    await c.query(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) SELECT 'f126z'||i,'org_fix126z','f126z','f126z'||i,'x' FROM generate_series(1,50) i`);
    await c.query("ANALYZE thank_you_drafts");
    await c.query(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) SELECT 'f126d'||i,'org_fix126a','Name '||(i%2500),'p'||i||'@fix126.test','system:test','test' FROM generate_series(0,4999) i`);
    await c.query(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT 'f126g'||i,'org_fix126a','f126d'||(i%5000),25+(i%30)*5,($1::text[])[1+i%5],'cash','system:test','test' FROM generate_series(0,9999) i`,
      [[-2, -3, -4, -5, -6].map(n => dayOffset(n))]);
    await c.query("ANALYZE donors"); await c.query("ANALYZE gifts");   // what an import refreshes; the drafts come after
    await c.query(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) SELECT 'f126t'||i,'org_fix126a','f126d'||i,'f126g'||i,'x' FROM generate_series(0,4999) i`);
    await c.query(`SET LOCAL statement_timeout = '${LIMIT_S}s'`);
    const timed = async fn => { await c.query("SAVEPOINT s"); const t = performance.now(); let r; try { r = await fn(); } catch (e) { r = e.message; await c.query("ROLLBACK TO s"); } return { r, ms: Math.round(performance.now() - t) }; };
    const count = await timed(async () => (await TB.backlog(query, "org_fix126a", dayOffset(-30))).ready);
    ok(`§4 right after an import the count of 5,000 drafts answers inside the ${LIMIT_S} s limit`, count.r === 5000, count);
    const list = await timed(async () => (await query(`WITH ${TB.HELD_DRAFTS} SELECT t.id FROM thank_you_drafts t ${TB.OF_DRAFT("t", "g", "d")} WHERE t.org_id = ? AND ${TB.OPEN_DRAFT("t", "g", "d", TB.IS_HELD("t", "g"))}`, ["org_fix126a", "org_fix126a"])).length);
    ok(`§4 … and so does the list's own rule`, list.r === 5000, list);
    // Clear, for drafts from before Steward: with today as the day the org started, all 5,000 are old
    const who = { id: "u_fix126", name: "Wren Tester" };
    const clear = await timed(async () => (await require("../../server/outreach/beforeSteward").clear({ query, newId: p => p + "_fix126" }, "org_fix126a", dayOffset(0), who)).cleared);
    ok(`§4 … and Clear sets the 5,000 aside`, clear.r === 5000, clear);
    const [put] = await query(`SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id = ? AND skipped_by = ? AND skipped_by_name = ? AND archived_by = ? AND archived_by_name = ? AND sent_batch_id = ? AND skipped_at IS NOT NULL AND archived_at IS NOT NULL`,
      ["org_fix126a", who.id, who.name, who.id, who.name, "tybs_fix126"]);
    ok(`§4 … each with who did it and the batch its Undo reads`, put.n === 5000, put);
    console.log(`  §4 5,000 drafts on old statistics: the count ${count.ms} ms, the list ${list.ms} ms, Clear ${clear.ms} ms`);
  } finally { await c.query("ROLLBACK"); }
}

// One small organization (and a second beside it), as rows. Ids are padded so every collation orders them alike.
function madeUp(rnd) {
  const pick = a => a[Math.floor(rnd() * a.length)], p = x => rnd() < x, id = (k, i) => `f126${k}${String(i).padStart(3, "0")}`;
  const donors = Array.from({ length: 14 }, (_, i) => ({ id: id("d", i), org_id: p(.1) ? "org_fix126z" : "org_fix126a", name: pick(["Ann Lee", " ann lee", "Ann Lee", "Bo Ray", "Friend", ""]),
    email: pick(["", "a@fix126.test", "A@Fix126.test ", null]), phone: pick([null, "", "1", "1", "2"]), address: pick([null, "", " ", "Elm 1", "Oak 2"]),
    kind: p(.06) ? "anonymous" : pick(["person", null]), deceased: p(.05), do_not_contact: p(.05), deleted_at: p(.06) ? "2026-01-01" : null }));
  const gifts = Array.from({ length: 34 }, (_, i) => { const d = pick(donors); return { id: id("g", i), org_id: d.org_id, donor_id: d.id, amount: pick([25, 50]), date: pick(["2026-12-01", "2026-12-02"]),
    payment_method: pick(["Cash", "Check", null]), refunded_in_full: p(.06) }; });
  const used = new Set(), drafts = [];
  for (const g of gifts) {
    if (used.has(g.id) || p(.15)) continue;
    const also = gifts.filter(x => x !== g && x.donor_id === g.donor_id && !used.has(x.id) && p(.4)).slice(0, 3);
    [g, ...also].forEach(x => used.add(x.id));
    drafts.push({ id: id("t", drafts.length), org_id: g.org_id, donor_id: g.donor_id, gift_id: g.id, also_gift_ids: also.map(x => x.id), sent_at: p(.12) ? "2026-12-03" : null, skipped_at: p(.12) ? "2026-12-03" : null,
      retired_reason: p(.07) ? "thanked_elsewhere" : p(.05) ? "other" : null, created_at: new Date(Date.UTC(2026, 11, 3, 0, 0, Math.floor(rnd() * 3))).toISOString() });
  }
  if (p(.3)) { const to = donors[0], g = gifts.find(x => x.org_id === to.org_id && x.donor_id !== to.id); if (g) g.donor_id = to.id; }   // a gift moved after its draft was written
  const answers = new Map();
  for (let i = 0; i < 8; i++) { const a = pick(donors), b = pick(donors), kind = pick(["pair", "pair_gift"]); if (a !== b) { const key = [a.id, b.id].sort().join("|"); answers.set(kind + key, { id: id("x", i), org_id: "org_fix126a", kind, key }); } }
  return { donors, gifts, drafts, answers: [...answers.values()] };
}

// The rule in words, from the rows alone: is draft `t`, read by its gift `g`, held?
function heldByHand({ donors, gifts, drafts, answers }, t, g) {
  const norm = v => String(v || "").trim().toLowerCase(), clash = (a, b) => !!norm(a) && !!norm(b) && norm(a) !== norm(b);
  const donor = new Map(donors.map(d => [d.id, d])), gift = new Map(gifts.map(x => [x.id, x])), covers = x => [x.gift_id, ...x.also_gift_ids].map(i => gift.get(i)).filter(w => w.org_id === x.org_id);
  const done = x => !!x.sent_at || x.retired_reason === "thanked_elsewhere", d = donor.get(t.donor_id);
  const said = (kind, a, b) => answers.some(n => n.org_id === a.org_id && n.kind === kind && n.key === [a.id, b.id].sort().join("|"));
  const copies = (a, b) => gifts.some(x => x.donor_id === a.id && !x.refunded_in_full && gifts.some(y => y.donor_id === b.id && y.amount === x.amount && y.date === x.date && (y.payment_method || "") === (x.payment_method || "")));
  const alike = h => h.org_id === d.org_id && h.id !== d.id && !h.deleted_at && d.kind !== "anonymous" && h.kind !== "anonymous" && !!norm(d.name) && norm(h.name) === norm(d.name) && norm(h.email) === norm(d.email)
    && !clash(h.phone, d.phone) && !clash(h.address, d.address) && !said("pair_gift", d, h) && (!said("pair", d, h) || copies(d, h));
  const first = h => { const a = [done(h) ? 1 : 0, h.also_gift_ids.length, t.created_at, t.id], b = [0, t.also_gift_ids.length, h.created_at, h.id]; const i = a.findIndex((v, k) => v !== b[k]); return i >= 0 && a[i] > b[i]; };
  const like = (list, w) => list.filter(x => x.date === w.date && x.amount === w.amount).length;
  return drafts.some(h => { const hd = donor.get(h.donor_id);
    return h.org_id === g.org_id && covers(h).some(hg => hg.date === g.date && hg.amount === g.amount && hg.donor_id !== g.donor_id && hg.donor_id === h.donor_id) && alike(hd) && !hd.deceased && !hd.do_not_contact
      && (done(h) || !h.skipped_at) && first(h) && (!t.also_gift_ids.length || covers(t).every(w => like(covers(t), w) <= like(covers(h), w))); });
}

async function sameAnswer(c, ok) {
  let seed = 126; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const put = (table, cols, rows) => c.query(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
  const by = rows => rows.map(r => ({ created_by: "system:test", created_by_name: "test", ...r }));
  const read = `WITH ${ST.HELD_DRAFTS} SELECT td.id AS t, g.id AS g, ${ST.HELD("td", "g", "d")} AS one, ${ST.IS_HELD("td", "g")} AS whole
     FROM thank_you_drafts td JOIN donors d ON d.id = td.donor_id AND d.org_id = td.org_id CROSS JOIN LATERAL (SELECT w.* FROM ${TB.GIFTS_OF("td", "w")}) g WHERE td.org_id = ?`;
  let asked = 0, held = 0; const ways = [], rule = [];
  for (let r = 0; r < ROUNDS; r++) {
    const made = madeUp(rnd);
    await c.query("BEGIN");
    try {
      await c.query(`INSERT INTO orgs (id,name,org_slug) VALUES ('org_fix126a','Fernhollow Arts','org_fix126a'), ('org_fix126z','Larkmoor Pantry','org_fix126z')`);
      await put("donors", "id,org_id,name,email,phone,address,kind,deceased,do_not_contact,deleted_at,created_by,created_by_name", by(made.donors));
      await put("gifts", "id,org_id,donor_id,amount,date,payment_method,refunded_in_full,created_by,created_by_name", by(made.gifts));
      await put("thank_you_drafts", "id,org_id,donor_id,gift_id,also_gift_ids,body,sent_at,skipped_at,retired_reason,created_at", made.drafts.map(t => ({ body: "x", ...t })));
      await put("data_health_dismissals", "id,org_id,kind,key,created_by", by(made.answers));
      const t = new Map(made.drafts.map(x => [x.id, x])), g = new Map(made.gifts.map(x => [x.id, x]));
      for (const x of (await c.query(dollars(read), ["org_fix126a", "org_fix126a"])).rows) {
        asked++; if (x.one) held++;
        if (x.one !== x.whole) ways.push({ round: r, ...x });
        if (x.one !== heldByHand(made, t.get(x.t), g.get(x.g))) rule.push({ round: r, ...x });
      }
    } finally { await c.query("ROLLBACK"); }
  }
  console.log(`  §5 ${asked} made-up drafts and gifts, ${held} of them held`);
  ok("§5 the made-up organizations hold enough to tell (100 or more)", held >= 100, held);
  ok("§5 a whole organization's read holds exactly the drafts one person's read holds", ways.length === 0, [ways.length, ways.slice(0, 3)]);
  ok("§5 … and both are the rule: same name and email, nothing that clashes, not answered, one draft stays", rule.length === 0, [rule.length, rule.slice(0, 3)]);
}

// Data health compares gifts with gifts (the import's own duplicate check does too). The rows are saved, as an import's are.
async function dataHealthOpens(ok, { org, get }) {
  const { q } = require("../helpers");
  try {
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) SELECT 'f126h'||i,$1,'Household '||(i%1000),'h'||i||'@fix126.test','system:test','test' FROM generate_series(0,1999) i`, [org]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) SELECT 'f126h'||i,$1,'f126h'||(i%2000),25+(i%30)*5,$2,'cash','Check','system:test','test' FROM generate_series(0,9999) i`, [org, dayOffset(-400)]);
    const t = performance.now(), r = await get(), ms = Math.round(performance.now() - t);
    ok("§4 Data health opens on 10,000 gifts the database has no statistics for", r.status === 200, [r.status, ms, r.body && r.body.error]);
    console.log(`  §4 Data health right after 10,000 gifts: ${ms} ms`);
  } finally { await q(`DELETE FROM gifts WHERE org_id=$1 AND id LIKE 'f126h%'`, [org]); await q(`DELETE FROM donors WHERE org_id=$1 AND id LIKE 'f126h%'`, [org]); }
}

async function checks(ok) {
  const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false }, options: "-c jit=off" });
  await c.connect();
  try { await oldStatistics(c, ok); await sameAnswer(c, ok); } finally { await c.end(); }
}

module.exports = { checks, dataHealthOpens };
