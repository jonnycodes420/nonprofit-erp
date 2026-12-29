// tests/lib/fix97Checks.js · FIX-97 item 4. THE LIST OF GIFTS THAT WERE NEVER FINISHED (scripts/ops/fix97-unfinished-gifts-readonly.js).
//
// Run by tests/script-guards.test.js. One made-up organization holds one gift of every kind the list names, and beside each a
// look-alike that must stay off it: finished, or owing nothing. The list is a thing a person acts on, so a gift named by mistake
// is as wrong as one left out.
//
// RED before the script existed. What turns it red now: a group that stops finding its gift, a look-alike that gets in, a name
// or a note in the output, a total that is off by a cent, or a session Postgres would let write.
"use strict";
const { execFileSync } = require("child_process");
const { dayOffset } = require("../clock");

const HEAD = /^ {2}(\d)\. .*?: (\d+)(?: \S+)?(?:, (-?\$[\d,]+\.\d\d))?$/;
// The org's block of the output -> { group: { n, money, lines: { id: rest } } }
function read(out, org) {
  const groups = {}; let on = false, at = null;
  for (const line of out.split("\n")) {
    if (/^org_/.test(line)) { on = line.split(" ")[0] === org; at = null; continue; }
    if (/^\S/.test(line)) on = false;
    if (!on) continue;
    const h = HEAD.exec(line), row = /^ {5}(\S+)(.*)$/.exec(line);
    if (h) at = groups[h[1]] = { n: Number(h[2]), money: h[3] || null, lines: {} };
    else if (row && at) at.lines[row[1]] = row[2];
  }
  return groups;
}

async function unfinishedGifts({ ok, root, q }) {
  const T = "f97" + require("crypto").randomBytes(4).toString("hex"), ORG = `org_${T}`, OFF = `org_${T}off`, id = k => `${k}_${T}`;
  const NAME = "Zebedee Quillfeather", day = dayOffset(-40), SECRET = "only for the office";
  for (const o of [ORG, OFF]) await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,receipts_enabled,ledger_posting_enabled,org_kind)
    VALUES ($1,$2,$1,1,'active','team','UTC',$3,$3,'customer')`, [o, `Unfinished ${T}`, o === ORG]);
  const person = async (k, org = ORG, more = {}) => { await q(`INSERT INTO donors (id,org_id,name,email,deleted_at) VALUES ($1,$2,$3,$4,CASE WHEN $5 THEN NOW() END)`, [id(k), org, NAME, `${k}@${T}.example`, !!more.deleted]); return id(k); };
  const P = await person("d"), OP = await person("do", OFF), GONE = await person("dgone", ORG, { deleted: true });
  const gift = async (k, amount, o = {}) => {
    const g = { id: id(k), org_id: ORG, donor_id: P, amount, date: day, type: "cash", notes: SECRET, created_by: "system:test", ...o.row };
    const c = Object.keys(g);
    await q(`INSERT INTO gifts (${c},created_at) VALUES (${c.map((_, i) => "$" + (i + 1))},NOW() - '${o.ago || "40 days"}'::interval)`, Object.values(g));   // the database's clock, as the list reads it
    if (o.ledger) await q(`INSERT INTO fin_transactions (id,org_id,date,description,amount,type,gift_id,donor_id) VALUES ($1,$2,$3,'Gift',$4,'income',$5,$6)`, [id("t" + k), g.org_id, day, amount, g.id, g.donor_id]);
    if (o.line) await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,gift_id) VALUES ($1,$2,$3,'gift','',$4,$5)`, [id("i" + k), g.org_id, g.donor_id, day, g.id]);
    if (o.receipt) await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,receipt_number,amount,deductible_amount,snapshot,created_by,created_at,sent_at,mailed_at,voided_at)
      VALUES ($1,$2,$3,$4,'gift',$1,$5,$5,'{}',$6,NOW() - INTERVAL '40 days',CASE WHEN $7 THEN NOW() END,CASE WHEN $8 THEN NOW() END,CASE WHEN $9 THEN NOW() END)`,
      [id("r" + k + (o.receipt.n || "")), g.org_id, g.donor_id, g.id, amount, o.receipt.by || "system:stripe-webhook", !!o.receipt.sent, !!o.receipt.mailed, !!o.receipt.voided]);
    return g.id;
  };
  const DONE = { ledger: true, line: true }, sent = { sent: true };
  const stripe = (k, more = {}) => ({ stripe_payment_id: id("pi" + k), ...more });

  // 1 and 2, with everything that owes no line beside them.
  await gift("neither", 75.1); await gift("neither2", 20.05);
  await gift("noledger", 60, { line: true });
  await gift("whole", 10, DONE);
  await gift("imported", 11, { row: { import_id: id("imp") } });
  await gift("sample", 12, { row: { is_sample: true } });
  await gift("trashed", 13, { row: { donor_id: GONE } });
  await gift("longago", 14, { ago: "1000 days" });
  await gift("justnow", 15, { ago: "1 minute" });
  await gift("undated", 16, { line: true, row: { date: null } });
  await gift("future", 17, { row: { date: dayOffset(40) } });
  await gift("offline", 18, { line: true, row: { org_id: OFF, donor_id: OP } });   // this org's books are kept somewhere else
  await gift("offstuck", 19, { row: { org_id: OFF, donor_id: OP } });
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,backfilled_at) VALUES ($1,$2,'square','Square',NOW() - INTERVAL '10 days')`, [id("src"), ORG]);
  await gift("firstread", 21, { line: true, row: { giving_source_id: id("src"), external_id: "square:a" } });
  await gift("laterread", 22, { line: true, ago: "5 days", row: { giving_source_id: id("src"), external_id: "square:b" } });
  await gift("lookedback", 23, { line: true, ago: "5 days", row: { giving_source_id: id("src"), external_id: "square:c" } });
  await q(`INSERT INTO source_waiting (id,org_id,source_id,external_id,reason,look_from,first_seen,last_seen,created_by,state,outcome) VALUES ($1,$2,$3,'c','found',$4,$4,$4,'system:test','closed','came_in')`, [id("sw"), ORG, id("src"), day]);
  await q(`INSERT INTO imports (id,org_id,name,shape,committed_at,summary_json) VALUES ($1,$2,'Square','source',NOW() - INTERVAL '4 days',$3)`, [id("run"), ORG, JSON.stringify({ isBackfill: true, sourceId: id("src") })]);
  await gift("secondplace", 24, { line: true, ago: "4 days 1 minute", row: { giving_source_id: id("src"), external_id: "square:d" } });   // a location added later has a first read of its own
  await q(`INSERT INTO gift_duplicate_questions (id,org_id,external_key,amount_cents,occurred_at,sentence,candidate,status) VALUES ($1,$2,'square:e',3600,$3,'Two gifts?','{"firstRead":true}','kept_both')`, [id("dq"), ORG, day]);
  await gift("answered", 36, { line: true, ago: "2 days", row: { giving_source_id: id("src"), external_id: "square:e" } });
  await gift("refundofposted", -5, { line: true, row: { refund_of: id("whole"), type: "refund" } });
  await gift("refundofunposted", -6, { line: true, row: { refund_of: id("firstread"), type: "refund" } });
  // 3
  await gift("noline", 30, { ledger: true });
  // 4: covered and still open; part paid; and one a stuck gift would have paid, which can still be reminded.
  const pledge = async (k, amount, status = "open", more = {}) => {
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_at,is_match,next_reminder_at) VALUES ($1,$2,$3,$4,$5,$6,NOW() - INTERVAL '60 days',$7,$8)`, [id(k), ORG, more.donor || P, amount, day, status, !!more.match, more.next || null]);
    await q(`INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,$5)`, [id("in" + k), ORG, id(k), day, amount]);
  };
  await pledge("plcovered", 100); await gift("pays", 100, { ...DONE, row: { pledge_id: id("plcovered") } });
  await pledge("plpart", 100); await gift("payspart", 40, { ...DONE, row: { pledge_id: id("plpart") } });
  await pledge("plclosed", 50, "fulfilled"); await gift("paysclosed", 50, { ...DONE, row: { pledge_id: id("plclosed") } });
  await pledge("plmatch", 45, "open", { match: true }); await gift("paysmatch", 45, { ...DONE, row: { pledge_id: id("plmatch") } });
  await pledge("plunnamed", 75.1);                                                  // `neither` is this pledge's payment
  await pledge("plother", 20.05, "open", { donor: await person("d2") });              // the same amount as `neither2`, promised by somebody else
  // 5 and 6
  await gift("noreceipt", 25, { ...DONE, row: stripe("a") });
  await gift("receipted", 26, { ...DONE, row: stripe("b"), receipt: sent });
  await gift("voided", 27, { ...DONE, row: stripe("c"), receipt: { voided: true } });
  await gift("refunded", 28, { ...DONE, row: stripe("d", { refunded_in_full: true }) });
  await gift("check", 29, DONE);
  await gift("unsent", 31, { ...DONE, row: stripe("e"), receipt: {} });
  await gift("mailed", 32, { ...DONE, row: stripe("f"), receipt: { mailed: true } });
  await gift("byhand", 34, { ...DONE, row: stripe("g"), receipt: { by: "u_someone" } });
  const again = await gift("reissued", 35, { ...DONE, row: stripe("h"), receipt: { voided: true } });
  await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,receipt_number,amount,deductible_amount,snapshot,created_by) VALUES ($1,$2,$3,$4,'gift',$1,30,30,'{}','system:stripe-webhook')`, [id("rreissued2"), ORG, P, again]);
  // 7 and 8
  const bought = (k, notes, qpq) => ({ ...DONE, receipt: sent, row: stripe(k, { notes, quid_pro_quo_desc: qpq }) });
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Supper','gala',$3)`, [id("ev"), ORG, day]);
  await gift("ticketlost", 50, bought("i", "2 × Table seat, Supper", null));
  await gift("ticketedited", 51, bought("j", SECRET, "one Table seat ticket to Supper"));
  await gift("ticketok", 52, bought("k", "1 × Table seat, Supper", null));
  await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,registration_gift_id) VALUES ($1,$2,$3,$4,$5,$6)`, [id("at"), id("ev"), ORG, P, NAME, id("ticketok")]);
  await gift("ticketbefore", 53, bought("l", "1 × Table seat, Supper", null));       // the same guest bought again: one row, the later gift on it
  await q(`INSERT INTO write_effects (id,org_id,parent_kind,parent_id,kind,created_by) VALUES ($1,$2,'registration',$3,'created','system:test')`, [id("we"), ORG, id("ticketbefore")]);
  await gift("memberlost", 54, bought("m", "Friend membership", null));
  await gift("memberok", 55, bought("n", "Friend membership", "Friend membership benefits (a mug)"));
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ($1,$2,'Friend',55,'12_months')`, [id("ml"), ORG]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,gift_id) VALUES ($1,$2,$3,$4,$5,$5,$6)`, [id("mb"), ORG, P, id("ml"), day, id("memberok")]);

  const SCRIPT = "scripts/ops/fix97-unfinished-gifts-readonly.js";
  const run = org => { try { return { code: 0, out: execFileSync("node", [SCRIPT, "--org", org], { cwd: root, env: process.env, encoding: "utf8", stdio: "pipe" }) }; } catch (e) { return { code: e.status || 1, out: String(e.stdout || "") + String(e.stderr || "") }; } };
  const TABLES = ["gifts", "fin_transactions", "interactions", "pledges", "pledge_installments", "receipts", "event_attendees", "memberships", "write_effects", "orgs"];
  const print = async () => { const o = {}; for (const t of TABLES) o[t] = (await q(`SELECT md5(COALESCE(string_agg(x::text, '|' ORDER BY x.id), '')) AS h FROM ${t} x WHERE x.${t === "orgs" ? "id" : "org_id"} = ANY($1)`, [[ORG, OFF]]))[0].h; return JSON.stringify(o); };
  const before = await print(), r = run(ORG), off = run(OFF), got = read(r.out, ORG), gotOff = read(off.out, OFF);
  const want = {
    1: [["neither", "neither2"], "$95.15"], 2: [["noledger", "laterread", "refundofposted"], "$77.00"], 3: [["noline"], "$30.00"], 4: [["plcovered", "plunnamed"], "$175.10"],
    5: [["noreceipt"], "$25.00"], 6: [["unsent"], "$31.00"], 7: [["ticketlost", "ticketedited"], "$101.00"], 8: [["memberlost"], "$54.00"],
  };
  ok(r.code === 0 && off.code === 0, "the unfinished-gifts list runs" + (r.code ? `:\n${r.out.slice(-1200)}` : ""));
  for (const [n, [keys, money]] of Object.entries(want)) {
    const g = got[n] || { n: 0, lines: {} }, ids = Object.keys(g.lines).sort(), need = keys.map(id).sort();
    ok(JSON.stringify(ids) === JSON.stringify(need) && g.n === need.length && g.money === money, `unfinished gifts, group ${n}: exactly ${keys.join(", ")}, ${money}` + (JSON.stringify(ids) === JSON.stringify(need) && g.money === money ? "" : `; got ${ids.join(", ") || "nothing"} ${g.money || ""}`));
  }
  const four = (got[4] || { lines: {} }).lines;
  ok(/reminder is due/.test(four[id("plunnamed")] || "") && !/reminder is due/.test(four[id("plcovered")] || "x reminder is due"), "...only the pledge a stuck gift would have paid says a reminder is due, and it names the gift" + ` (${JSON.stringify(four)})`);
  ok((four[id("plunnamed")] || "").includes(id("neither")), "...and that pledge names the gift that would have paid it");
  ok(JSON.stringify(Object.keys((gotOff[1] || { lines: {} }).lines)) === JSON.stringify([id("offstuck")]) && !gotOff[2], "an org whose books are kept elsewhere is owed no ledger line, and still shows a gift with no timeline line");
  ok(r.code === 0 && ![NAME, SECRET, `${T}.example`, `Unfinished ${T}`, "Supper", "Friend"].some(w => (r.out + off.out).includes(w)), "the list prints no name, no note and no address");
  ok(/can miss some/.test(r.out) && /Nothing was changed\./.test(r.out), "the list says what it can miss, and that nothing was changed");
  ok(before === await print(), "nothing it read is any different afterwards");
  // Postgres refuses a write inside the script's own transaction: its opening line, from the file, then a write.
  const src = require("fs").readFileSync(`${root}/${SCRIPT}`, "utf8"), begin = (/"(BEGIN[^"]*)"/.exec(src) || [])[1] || "BEGIN";
  const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL }); await c.connect();
  let refused = ""; try { await c.query(begin); await c.query("UPDATE gifts SET notes = notes WHERE id = $1", [id("whole")]); } catch (e) { refused = e.message; } finally { await c.query("ROLLBACK"); await c.end(); }
  ok(/read-only transaction/.test(refused), "Postgres itself refuses a write in the transaction the list opens" + (refused ? "" : ": it was allowed"));
}
module.exports = { unfinishedGifts };
