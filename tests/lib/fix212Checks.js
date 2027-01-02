// tests/lib/fix212Checks.js · FIX-212. A GIFT WITH AN EMAIL AND NO NAME FINDS ITS DONOR, AND A GIFT SAVED A DAY LATE CAN BE PUT RIGHT.
//
// Run from tests/lib/fix112Checks.js (§F112 of tests/real-shaped.test.js; REAL_SHAPED_ONLY=F212 runs it alone).
// Its days sit two years back: a year nearer, on January 1 a gift was dated ahead of today and another was days old.
// giftBooks() is part of the truth check (surfacesAgree.js): every gift and its line in the books say one amount and one day.
// Each case is its own organization in New York; after every import and every Undo, every screen must agree.
// HOW IT GOES RED ON MAIN: the nameless rows are set aside, or become a person each; Zeffy's are given to a person named after the
// form; there is no question about late gifts; and "Update to the file's amount" leaves $250 in the books beside a $260 gift.
"use strict";
const { civilYear, dayOffset } = require("../clock");
const Y = civilYear() - 2, N = Y + 1,   // N is last year, so no day here is ahead of today or a few days old, on January 1 too
  EVE = `${N}-01-01 00:30`, NOON = `${Y}-12-30 17:00`, D30 = `${Y}-12-30`, D31 = `${Y}-12-31`, J1 = `${N}-01-01`;
const A = "ann@example.test", B = "bo@example.test";
const HD = "id,Seller Message,Created (UTC),Amount,Amount Refunded,Currency,Fee,Status,Customer ID,Customer Description,Customer Email,Card Name,PaymentIntent ID,Refunded date (UTC)";
const st = (id, at, amt, email, name = "", o = {}) => `${id},ok,${at},${amt},${o.back || 0},usd,2,${o.status || (o.back ? "Partially Refunded" : "Paid")},${o.cus || ""},${o.about || ""},${email},${name},pi_${id},${o.on || ""}`;
const BOX = "Name,Donor First Name,Donor Last Name,Donor Email,Make Donation Anonymous,Campaign,Amount,Converted Amount,Processing Fee,Platform Fee,Total Fee,Net Amount,Fee Covered,Currency,Donation Date,Donation Type,Recurring Donation,Designation,Comment,Receipt Id";
const box = (at, amt, r) => `Ann Lark,Ann,Lark,${A},no,Wells,${amt},${amt},2,1,3,${amt - 3},false,USD,${at} UTC,stripe,false,Wells,,${r}`;
const file = (...r) => [HD, ...r].join("\n") + "\n";
const KEYS = "06a8243e7174dacc,1efd7ef4d43efb38";   // read on main before this build, with "Use the email as their name"
const BO = st("ch_b", NOON, 100, B, "Bo Lark"), ADD = { emailGifts: "email" };

async function giftBooks({ orgId, q, diffs }) {
  const off = await q(`SELECT g.id, ROUND(g.amount*100)::bigint::text AS cents, ROUND(t.amount*100)::bigint::text AS line, LEFT(g.date::text,10) AS day, LEFT(t.date,10) AS line_day
      FROM fin_transactions t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
     WHERE t.org_id = $1 AND (g.amount <> t.amount OR (g.date IS NOT NULL AND LEFT(g.date::text,10) <> LEFT(t.date,10))) ORDER BY g.id`, [orgId]).catch(e => { diffs.push(`the books: could not be read (${e.message})`); return []; });
  for (const r of off.slice(0, 5)) diffs.push(`the books: gift ${r.id} is ${r.cents} cents on ${r.day}, its line is ${r.line} cents on ${r.line_day}`);
  if (off.length > 5) diffs.push(`the books: ${off.length - 5} more gifts differ from their lines`);
}

async function greetings(n) {
  const G = await import("../../shared/greeting.js"), L = await import("../../shared/ackLetter.js"), P = await import("../../shared/campaignPage.js"), who = { name: "jtm1984@example.org" };
  n("somebody named by their email is greeted like somebody with no name", G.greetingLine(who) === "Hello," && G.greetingLine({ ...who, kind: "organisation" }) === "Hello," && G.firstNames(who) === "" && G.greetingName({ ...who, salutation: "Jo" }) === "Jo", G.greetingLine(who));
  n('"Dear {{donor_name}}" opens "Hello"', G.greetMerge("Dear {{donor_name}},", G.greetingName(who)) === "Hello," && G.greetMerge("Dear {{donor_name}},", undefined) === "Dear {{donor_name}},", G.greetMerge("Dear {{donor_name}},", ""));
  const f = L.letterFields({ donor: who, gifts: [{ amount: 60, date: D30, deductibleCents: 6000 }], org: { name: "O" } }), r = L.renderLetter("Dear {{salutation}},\n{{first}}", f);
  n("a printed letter has no name to use, and says so instead of printing the email", r.missing.join() === "salutation,first" && !/@/.test(r.text), r);
  n("a public page never shows the email as a name", P.publicGiftLine({ donorName: who.name, amountCents: 100, showName: true, date: D30 }).who === P.ANONYMOUS);
  const C = require("../../server/mail/emailCompose"), body = C.subjectFor ? await C.subjectFor("Dear {{donor_name}}, {{first_name}}", { greeting: "", first_name: "" }) : "Hello";
  n("nor does an email's subject", /^Hello/.test(body) && !/@/.test(body), body);
}

async function fix212({ ok, api, q, freshOrg, importJob, surfaces, R }) {
  const n = (s, ...a) => ok(`§F112 FIX-212: ${s}`, ...a);
  await greetings(n);
  let k = 0;
  const org = async (tag, people = []) => {
    const id = `org_f212_${tag}`, tok = await freshOrg(id, `No names ${tag} (test)`), did = who => `d_${id}_${who.replace(/\W/g, "")}`;
    await q("UPDATE orgs SET timezone='America/New_York' WHERE id=$1", [id]);
    for (const [name, email, o = {}] of people) await q("INSERT INTO donors (id,org_id,name,email,email2,deleted_at,status,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'active','steward','system:test','test')", [did(name), id, name, email, o.email2 || null, o.trash ? `${D30}T12:00:00Z` : null]);
    let last = null;
    const body = (text, answers) => ({ fileName: `n${++k}.csv`, sheets: [{ name: "Sheet1", grid: R.gridFromText(text) }], answers: { ...(last ? { importAgain: last } : {}), ...answers } });
    const ask = (u, key) => (u.questions || []).find(x => x.id === key);
    const x = { id, tok, did, ask,
      see: async (text, answers = {}) => (await api("POST", "/sheet-import/understand", tok, body(text, answers))).body || {},
      put: async (text, answers = {}) => { const j = await importJob(tok, body(text, answers)); last = j.importId || last; await surfaces(id, { step: `FIX-212 ${tag}` }); return { id: j.importId, done: !!j.end && j.end.status === "done", out: (j.end || {}).result || {}, end: j.end || (j.start && j.start.body) }; },
      undo: async (imp = last) => { const r = await api("POST", `/imports/${imp}/reverse`, tok, {}); await surfaces(id, { step: `FIX-212 ${tag} undone` }); return r; },
      gifts: async () => (await q(`SELECT d.name, ROUND(g.amount*100)::int AS cents, LEFT(g.date::text,10) AS date FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 ORDER BY g.date, g.amount DESC, d.name COLLATE "C"`, [id])).map(g => `${g.name.split(" ")[0]} ${g.cents / 100} ${g.date}`).join(" | "),
      people: async () => (await q("SELECT name, tags::text AS t FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY name COLLATE \"C\"", [id])).map(p => p.name + (/needs-name/.test(p.t || "") ? "*" : "")).join(", "),
      books: async () => (await q("SELECT ROUND(amount*100)::int AS c, LEFT(date,10) AS d FROM fin_transactions WHERE org_id=$1 AND gift_id IS NOT NULL ORDER BY 2, 1", [id])).map(r => `${r.c / 100} ${r.d}`).join(" | "),
      // every gift on `was` back on the day an import before FIX-210 gave it, in the books too, from an import that says nothing about days
      late: async (day = J1, was = D31, only = null) => { const w = only ? " AND ROUND(amount*100) = " + Number(only) : ""; await q("UPDATE imports SET summary_json = summary_json - 'giftDays' WHERE org_id=$1", [id]);
        await q(`UPDATE gifts SET date=$2 WHERE org_id=$1 AND LEFT(date::text,10)=$3${w}`, [id, day, was]); await q(`UPDATE fin_transactions SET date=$2 WHERE org_id=$1 AND LEFT(date,10)=$3${w}`, [id, day, was]);
        await q("UPDATE donors d SET first_gift_date=g.a, last_gift_date=g.b FROM (SELECT donor_id, MIN(LEFT(date::text,10)) a, MAX(LEFT(date::text,10)) b FROM gifts WHERE org_id=$1 AND refund_of IS NULL GROUP BY 1) g WHERE d.org_id=$1 AND d.id=g.donor_id", [id]); },
      // a gift a connected company brought, holding the company's own ID; typed, so it is in the books
      connected: async (who, amount, date, ch) => { const r = await api("POST", `/donors/${did(who)}/gifts`, tok, { amount, date, type: "cash" }); if (r.status !== 201) throw new Error(JSON.stringify(r.body));
        await q("INSERT INTO giving_sources (id,org_id,provider,display_name,status) VALUES ($1,$2,'stripe','Stripe','active') ON CONFLICT DO NOTHING", ["gs_" + id, id]); await q("UPDATE gifts SET external_id=$2, giving_source_id=$3 WHERE org_id=$1 AND external_id IS NULL", [id, "stripe:" + ch, "gs_" + id]); } };
    return x;
  };
  const line = u => (u.emailRows || {}).sentence || "", asides = u => (u.aside || []).map(a => a.reason).join(" / ");
  const papers = async o => (await q("SELECT (SELECT COUNT(*) FROM receipts WHERE org_id=$1)::int + (SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1)::int AS n", [o.id]))[0].n;

  // `second` is asked for while `first` is in the middle of writing that table, then both answers
  // row: only for this row. said: before any row is held, for the statement that reads like this, so nothing else may run beside it
  const slowly = async (o, tab, on, first, second, { row = `NEW.org_id = '${o.id}'`, said = null } = {}) => {
    const t = `f212_${o.id}_${tab}`; await q(`CREATE OR REPLACE FUNCTION ${t}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN ${said ? `IF current_query() NOT LIKE '${said}' THEN RETURN NULL; END IF;` : ""} PERFORM set_config('application_name', '${t}', true); PERFORM pg_sleep(2); RETURN NULL; END $f$`);
    await q(`CREATE TRIGGER zz_${t} ${said ? `BEFORE ${on} ON ${tab} FOR EACH STATEMENT` : `AFTER ${on} ON ${tab} FOR EACH ROW WHEN (${row})`} EXECUTE FUNCTION ${t}()`);
    try {
      let met = false; const a = first(); for (let i = 0; i < 400 && !met; i++) { if ((await q(`SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'PgSleep'`, [t])).length) met = true; else await new Promise(r => setTimeout(r, 25)); }
      if (!met) n(`${tab} was being written when the second came`, false);
      const b = second(); return [await a, await b];
    } finally { await q(`DROP TRIGGER zz_${t} ON ${tab}`); await q(`DROP FUNCTION ${t}()`); }
  };
  // a $100 pledge of Ann's, paid $40 by Ann and $40 by Bo, whose gift is the later one
  const shared100 = async tag => {
    const o = await org(tag, [["Ann Lark", A], ["Bo Lark", B]]), p = `pl_${o.id}`, ids = [];
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,status,due_date,created_by,created_by_name) VALUES ($1,$2,$3,100,'open',$4,'system:test','t')", [p, o.id, o.did("Ann Lark"), J1]);
    for (const [w, date] of [["Ann Lark", D30], ["Bo Lark", D31]]) ids.push((await api("POST", `/donors/${o.did(w)}/gifts`, o.tok, { amount: 40, date, type: "cash", confirmDuplicate: true, saveAnyway: true })).body.gift.id);
    await q("UPDATE gifts SET pledge_id=$1 WHERE id=ANY($2)", [p, ids]);
    return { o, p, ids, save: (id, b) => () => api("PUT", `/gifts/${id}`, o.tok, b), status: async () => (await q("SELECT status FROM pledges WHERE id=$1", [p]))[0].status };
  };
  // run by itself, after the others
  const alone = {
    pledgeForm: async () => {
      const { o, p, ids, save, status } = await shared100("pledgeform"); await save(ids[0], { amount: 60 })(); const was = await status();
      const rs = await slowly(o, "pledges", "UPDATE", () => api("PUT", `/pledges/${p}`, o.tok, { notes: "a note" }), save(ids[0], { amount: 50 }), { said: "%fulfilled_at=COALESCE%" });
      n("a pledge's own form saved while a gift on it gets smaller: it is open again", was === "fulfilled" && rs.every(r => r.status === 200) && (await status()) === "open", [was, rs.map(r => r.status), await status()]);
    },
    undoMeanwhile: async () => {
      const { o, p, ids, save, status } = await shared100("undomean"), r = await o.put(file(st("ch_u", `${Y}-12-31 17:00`, 10, A, "Ann Lark"))); await save(ids[1], { date: D30 })();
      await q("UPDATE gifts SET pledge_id=$1 WHERE org_id=$2 AND import_id=$3", [p, o.id, r.id]);
      const rs = await slowly(o, "interactions", "DELETE", () => api("POST", `/imports/${r.id}/reverse`, o.tok, {}), save(ids[0], { amount: 55 }), { said: "%gift_id = ANY%" });
      n("an import undone while another gift on the same pledge is saved: both are done, and the pledge counts what is left", rs.every(x => x.status === 200) && (await status()) === "open" && (await o.gifts()) === `Ann 55 ${D30} | Bo 40 ${D30}`, [rs.map(x => x.status), await status(), await o.gifts()]);
    },
  };
  const cases = {
    // ── item 1: whose gift it is, in order
    known: async () => {
      const o = await org("known", [["Ann Lark", A], ["Di Lark", "di@example.test", { email2: "di.two@example.test" }]]), f = file(st("ch_a", NOON, 250, A, "", { back: 50, on: `${Y}-12-31 17:00` }), st("ch_d", NOON, 30, "DI.two@example.test"), BO), before = JSON.stringify(await q("SELECT name, email, email2, phone, tags FROM donors WHERE org_id=$1 ORDER BY id", [o.id]));
      const u = await o.see(f), r = await o.put(f), want = `2 gifts, $280.00, had an email and no name. 2 people in Steward have those emails, so the gifts go to them.`;
      n("one person has the email, first or second: the gift and its refund are theirs, and nothing is asked", (await o.gifts()) === `Ann 250 ${D30} | Bo 100 ${D30} | Di 30 ${D30} | Ann -50 ${D31}` && !o.ask(u, "emailGifts") && (await o.people()) === "Ann Lark, Bo Lark, Di Lark", [await o.gifts(), u.questions]);
      n("...the page says whose, with each row, and so does the receipt", line(u) === want && u.emailRows.rows.map(x => `${x.who} ${x.line} ${x.donorId}`).join() === `Ann Lark 2 ${o.did("Ann Lark")},Di Lark 3 ${o.did("Di Lark")}` && (r.out.emailRows || {}).sentence === want, [line(u), r.out.emailRows]);
      n("...and nothing on either record changed", JSON.stringify(await q("SELECT name, email, email2, phone, tags FROM donors WHERE org_id=$1 AND name <> 'Bo Lark' ORDER BY id", [o.id])) === before);
      await o.put(f.replace("Seller Message", "Message")); n("the file again adds nothing", (await o.gifts()).split(" | ").length === 4, await o.gifts());
      await o.undo(r.id); n("Undo takes back exactly what came in", (await o.gifts()) === "" && (await o.people()) === "Ann Lark, Di Lark", [await o.gifts(), await o.people()]);
    },
    inFile: async () => {
      const o = await org("infile"), f = file(st("ch_a", NOON, 250, A, "", { cus: "cus_9" }), st("ch_c", NOON, 40, A, "Ann Lark"), st("ch_e", NOON, 15, "old@example.test", "", { cus: "cus_7" }), st("ch_f", NOON, 16, "cy@example.test", "Cy Moss", { cus: "cus_7" }), BO), u = await o.see(f);
      await o.put(f);
      n("a named row in the same file gives the person, below it or by the Stripe customer number", (await o.gifts()) === `Ann 250 ${D30} | Bo 100 ${D30} | Ann 40 ${D30} | Cy 16 ${D30} | Cy 15 ${D30}` && (await o.people()) === "Ann Lark, Bo Lark, Cy Moss" && /in this file/.test(line(u)), [await o.gifts(), await o.people(), line(u)]);
    },
    shared: async () => {
      const o = await org("shared", [["Ann Lark", A], ["Cy Moss", A], ["Di Lark", B]]), f = file(st("ch_a", NOON, 250, A), st("ch_c", NOON, 40, B), st("ch_g", NOON, 41, B, "Bo Lark"), st("ch_h", NOON, 5, "zed@example.test", "Zed Lark")), u = await o.see(f);
      await o.put(f, { ...ADD, people: {} });
      n("two people have the email: set aside, both named, the file's and Steward's counted together", asides(u).includes("only an email, and 2 people in Steward share it: Ann Lark and Cy Moss") && asides(u).includes("only an email, and 2 people share it: Bo Lark and Di Lark"), asides(u));
      n("...and the gift is on nobody", !/ (250|40) /.test(await o.gifts()), await o.gifts());
    },
    here: async () => {
      const o = await org("here", [["Ann Lark", "ann.other@example.test"], ["Cy Moss", A], ["Ghost Lark", "ghost@example.test", { trash: true }]]); await o.connected("Ann Lark", 250, D30, "ch_a");
      const f = file(st("ch_a", NOON, 250, A), st("ch_f", NOON, 9, "new@example.test", "", { status: "Failed" }), st("ch_t", NOON, 8, "ghost@example.test"), BO), u = await o.see(f); await o.put(f);
      n("a payment already in Steward stays on its donor, whoever has the email", (await o.gifts()) === `Ann 250 ${D30} | Bo 100 ${D30}` && !o.ask(u, "emailGifts"), [await o.gifts(), u.questions]);
      n("...a failed payment is not a gift, and somebody in the Trash stays there", /Failed/.test(asides(u)) && /deleted/.test(asides(u)) && (await o.people()) === "Ann Lark, Bo Lark, Cy Moss", [asides(u), await o.people()]);
    },
    // ── item 2: nobody has it
    nobody: async () => {
      const o = await org("nobody"), f = file(st("ch_a", NOON, 60, "jtm1984@example.org", "", { about: "J Moss gift" }), st("ch_c", NOON, 25, "river@example.org"), BO), u = await o.see(f), a = o.ask(u, "emailGifts") || {};
      n("it is asked, nothing is suggested, and Import waits", a.text === "2 gifts, $85.00, have an email and no name, and nobody in Steward has those emails. Add these 2 people under their emails, or leave the gifts out?" && (a.options || []).map(x => x.label).join() === "Add under their emails,Leave the gifts out" && !a.default && u.ready === false, [a, u.ready]);
      n("...what Stripe says about them is beside the email, never a name", ((a.rows || [])[0] || {}).said === "J Moss gift", a.rows);
      const refused = await importJob(o.tok, { fileName: "w.csv", sheets: [{ name: "Sheet1", grid: R.gridFromText(f) }], answers: {} });
      n("...and nothing can be saved before the answer", !(refused.end && refused.end.status === "done") && (await o.gifts()) === "", refused.end || (refused.start && refused.start.body));
      const l = await o.see(f, { emailGifts: "aside" }); n("left out, each says so", asides(l).includes("an email and no name (jtm1984@example.org), left out as you chose") && l.ready === true, asides(l));
      await o.put(f, ADD); n("added, each is named by the email and marked", (await o.people()) === "Bo Lark, jtm1984@example.org*, river@example.org*", await o.people());
      const named = await o.put(file(st("ch_a", NOON, 60, "jtm1984@example.org", "Jo Moss"), st("ch_n", NOON, 7, "jtm1984@example.org", "Jo Moss")));
      n("a later file with the name fills it in and drops the mark, and adds nobody", (await o.people()) === "Bo Lark, Jo Moss, river@example.org*" && (await o.gifts()).split(" | ").length === 4, [await o.people(), await o.gifts()]);
      await o.undo(named.id); n("...and its Undo puts both back", (await o.people()) === "Bo Lark, jtm1984@example.org*, river@example.org*", await o.people());
      await q("UPDATE donors SET name='Jordan M' WHERE org_id=$1 AND name='jtm1984@example.org'", [o.id]); await o.put(file(st("ch_n", NOON, 7, "jtm1984@example.org", "Jo Moss")));
      n("a name a person typed is never replaced", /Jordan M/.test(await o.people()), await o.people());
    },
    // ── item 3: no name column at all, and Zeffy's form
    columns: async () => {
      const o = await org("columns", [["Ann Lark", A]]), f = ["id,Created (UTC),Amount,Amount Refunded,Currency,Fee,Status,Customer Email", `ch_a,${NOON},250,0,usd,2,Paid,${A}`, `ch_b,${NOON},100,0,usd,2,Paid,${B}`].join("\n") + "\n", r = await o.put(f, ADD);
      n("a Stripe file with no name column comes in", r.done && (await o.gifts()) === `Ann 250 ${D30} | ${B} 100 ${D30}`, [r.end, await o.gifts()]);
      const z = await org("zeffy"); await z.put(["Date,First Name,Last Name,Email,Form Name,Total Amount,Status", `${D30},,,${A},Annual Fund Form,250,Succeeded`, `${D30},Bo,Lark,${B},Annual Fund Form,100,Succeeded`].join("\n") + "\n", ADD);
      const kept = await q("SELECT custom_fields::text AS c FROM donors WHERE org_id=$1", [z.id]);
      n("in Zeffy's file the form is never a person, and is kept as the file's other extra columns are", (await z.people()) === `Bo Lark, ${A}*` && kept.every(x => /Annual Fund Form/.test(x.c)), [await z.people(), kept]);
    },
    // no gift ID: the row is known again by its key alone, which uses the email as the name whoever turns out to have it
    key: async () => {
      const o = await org("key", [["Ann Lark", A]]), f = ["Date,Name,Email,Amount", "2025-12-30,,ann@example.test,250", "2025-12-30,Bo Lark,bo@example.test,100"].join("\n") + "\n";
      const keys = R.understand({ sheets: [{ name: "Sheet1", grid: R.gridFromText(f) }], today: `${N}-01-05`, holdNameless: true }).gifts.map(g => g.rowId).join();
      n("a nameless row's key is the one an older import saved, so the gift isn't doubled", keys === KEYS, keys);
      await o.put(f); await q("UPDATE donors SET name='Ann L. Lark' WHERE org_id=$1 AND name='Ann Lark'", [o.id]); await o.put(f.replace("Amount", "Amount ")); await o.put(f.replace("250", "250.00"));
      n("...and with no gift ID the file again adds nothing", (await o.gifts()) === "Ann 250 2025-12-30 | Bo 100 2025-12-30", await o.gifts());
    },
    // ── items 4 and 5: gifts already here a day late
    late: async () => {
      const o = await org("late"), f = file(st("ch_a", EVE, 250, A, "Ann Lark"), st("ch_c", EVE, 75, B, "Bo Lark", { back: 20, on: `${N}-01-01 01:10` }), st("ch_h", NOON, 5, "zed@example.test", "Zed Lark")); await o.put(f); await o.late();
      await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,sent_at,sent_to,amount,deductible_amount,snapshot) SELECT 'r1_'||$1, org_id, donor_id, id, 'gift', NULL, $2||'-00001', $3::timestamptz, 'x', 250, 250, '{}'::jsonb FROM gifts WHERE org_id=$1 AND amount=250
        UNION ALL SELECT 'r2_'||$1, org_id, donor_id, NULL, 'year_end', $4::int, $2||'-00002', $5::timestamptz, 'x', 250, 250, '{}'::jsonb FROM gifts WHERE org_id=$1 AND amount=250`, [o.id, String(N), `${N}-01-02T17:00:00Z`, Y, `${N}-01-15T17:00:00Z`]);
      const had = await papers(o), was = await o.gifts(), u = await o.see(f), a = o.ask(u, "lateDays") || {};
      n("the same file lists them, the ones a paper went out for first, and Import doesn't wait", a.text === "3 gifts already in Steward are dated a day late." && a.sent === 1 && a.rows[0].who === "Ann Lark" && a.rows[0].papers.map(p => p.text).join("; ") === `Receipt ${N}-00001 sent January 2, ${N}; ${Y} statement sent January 15, ${N}` && a.rows.some(x => x.refund) && !a.default && u.ready === true, [a, u.ready]);
      await o.put(f.replace("Seller Message", "Message")); n("...nothing moves unless she says so", (await o.gifts()) === was, await o.gifts());
      await o.put(f.replace("Seller Message", "Words"), { lateDays: "leave" }); n("...or when she leaves them", (await o.gifts()) === was, await o.gifts());
      const w = await o.see(f.replace("Seller Message", "Note"), { lateDays: "fix", lateGifts: a.giftIds }), r = await o.put(f.replace("Seller Message", "Note"), { lateDays: "fix", lateGifts: a.giftIds });
      n("pressed, the button says so and all three move, the refund too", /3 gifts put on the right day/.test((w.button || {}).text) && (await o.gifts()) === `Zed 5 ${D30} | Ann 250 ${D31} | Bo 75 ${D31} | Bo -20 ${D31}`, [(w.button || {}).text, await o.gifts()]);
      n("...the end says so, and nothing is sent, made or voided", (r.out.movedDays || {}).sentence === "3 gifts are now on the right day." && !/Nothing new/.test(r.out.sentence || "") && (await papers(o)) === had && (await q("SELECT 1 FROM receipts WHERE org_id=$1 AND voided_at IS NOT NULL", [o.id])).length === 0, r.out);
      const next = await o.see(f.replace("Seller Message", "Later")); n("...and the next file has nothing to say about them", !o.ask(next, "lateDays"), o.ask(next, "lateDays"));
      await api("PUT", `/gifts/${a.rows.find(x => x.cents === 7500).giftId}`, o.tok, { date: `${N}-01-05` });
      const z = await o.undo(r.id);
      n("Undo puts back the ones nobody changed since, and names the one that stays", (await o.gifts()) === `Zed 5 ${D30} | Ann 250 ${J1} | Bo -20 ${J1} | Bo 75 ${N}-01-05` && /1 gift was changed since, so it stays as it is: Bo Lark's \$75\.00 gift/.test(JSON.stringify(z.body)), [await o.gifts(), z.body]);
    },
    lateMeanwhile: async () => {
      const o = await org("meanwhile"), f = file(st("ch_a", EVE, 250, A, "Ann Lark"), st("ch_c", EVE, 75, B, "Bo Lark")); await o.put(f); await o.late();
      const a = o.ask(await o.see(f), "lateDays"); await api("PUT", `/gifts/${a.rows.find(x => x.cents === 25000).giftId}`, o.tok, { date: `${N}-01-03` });
      const r = await o.put(f.replace("Seller Message", "Note"), { lateDays: "fix", lateGifts: a.giftIds });
      n("one changed while she was here is left, and said", (await o.gifts()) === `Bo 75 ${D31} | Ann 250 ${N}-01-03` && (r.out.movedDays || {}).notMoved.join() === "Ann Lark's $250.00 gift was changed while you were here, so it wasn't moved.", [await o.gifts(), r.out.movedDays]);
    },
    lateConnected: async () => {
      const o = await org("lateconn", [["Ann Lark", A]]); await o.connected("Ann Lark", 250, J1, "ch_a"); const f = file(st("ch_a", EVE, 250, A)), r = await o.put(f, { lateDays: "fix" });
      n("a connected company's gift moves, its row nameless", (await o.gifts()) === `Ann 250 ${D31}`, await o.gifts()); await o.undo(r.id); n("...and back", (await o.gifts()) === `Ann 250 ${J1}`, await o.gifts());
    },
    // no gift ID: two alike, one row
    twins: async () => {
      const o = await org("twins"); await o.put([BOX, box(`${EVE}:12`, 20, "E1"), box(`${EVE}:40`, 20, "E2")].join("\n") + "\n"); await o.late();
      const u = await o.see([BOX, box(`${EVE}:12`, 20, "E1")].join("\n") + "\n");
      n("when either of two saved gifts could be it, it is left off and said", !o.ask(u, "lateDays") && (u.lateUnsure || {}).sentence === "1 gift may be a day late, and Steward can't tell which gift it is. Check it by hand." && u.lateUnsure.rows.length === 1, [o.ask(u, "lateDays"), u.lateUnsure]);
      const both = [BOX, box(`${EVE}:12`, 20, "E1"), box(`${EVE}:40`, 20, "E2")].join("\n") + "\n"; await o.put(both, { lateDays: "fix" });
      n("...both rows, both gifts: both move", (await o.gifts()) === `Ann 20 ${D31} | Ann 20 ${D31}`, await o.gifts());
      await o.put(both.replace("Comment", "Words")); n("...and the file again adds nothing, on the day they moved to", (await o.gifts()) === `Ann 20 ${D31} | Ann 20 ${D31}`, await o.gifts());
    },
    // ── the money review, round 1. Each was red before its fix
    // a day that goes back to the file's, typed or by her form saved while the import moves the gift: its file finds it there
    typedBack: async () => {
      const o = await org("typedback"), f = w => [BOX.replace("Comment", w), box(`${EVE}:12`, 20, "E1")].join("\n") + "\n", one = async () => (await q("SELECT id FROM gifts WHERE org_id=$1", [o.id]))[0].id, day = async d => (await api("PUT", `/gifts/${await one()}`, o.tok, { date: d })).status;
      await o.put(f("Comment")); await o.late(); await day(`${N}-01-02`); await day(J1); await o.put(f("Words"));
      n("a day typed wrong and typed back, then the file again: one gift", (await o.gifts()) === `Ann 20 ${J1}`, await o.gifts());
      await day(D31); await o.put(f("Say")); n("...typed right by hand, then the file: one gift", (await o.gifts()) === `Ann 20 ${D31}`, await o.gifts());
      await day(J1); const r = await o.put(f("Note"), { lateDays: "fix" }), moved = await o.gifts(); await day(J1); await o.put(f("Text"));
      n("...moved with the button and typed back, then the file: one gift", moved === `Ann 20 ${D31}` && r.done && (await o.gifts()) === `Ann 20 ${J1}`, [moved, await o.gifts()]);
      await o.put(f("Line"), { lateDays: "fix" }); await o.undo(); await o.put(f("Last")); n("...moved and undone, then the file: one gift", (await o.gifts()) === `Ann 20 ${J1}`, await o.gifts());
    },
    formMeanwhile: async () => {
      const o = await org("formmean"), f = w => [BOX.replace("Comment", w), box(`${EVE}:12`, 20, "E1")].join("\n") + "\n"; await o.put(f("Comment")); await o.late(); const [g] = await q("SELECT id FROM gifts WHERE org_id=$1", [o.id]);
      const [r, ed] = await slowly(o, "gifts", "UPDATE", () => o.put(f("Words"), { lateDays: "fix" }), () => api("PUT", `/gifts/${g.id}`, o.tok, { amount: 20, date: J1, notes: "a note" }));
      n("her form saved while the import moves the gift: she is told, and the gift is where the receipt says", ed.status === 409 && ed.body.error === "gift_changed" && (r.out.movedDays || {}).sentence === "1 gift is now on the right day." && (await o.gifts()) === `Ann 20 ${D31}`, [ed.status, ed.body, r.out.movedDays, await o.gifts()]);
      await o.put(f("Note")); n("...and the file again adds nothing", (await o.gifts()) === `Ann 20 ${D31}`, await o.gifts());
    },
    onePledge: async () => {
      const { o, p, ids, save, status } = await shared100("onepledge");
      const rs = await slowly(o, "interactions", "INSERT", save(ids[0], { amount: 50 }), save(ids[1], { amount: 50 }));
      n("two people's gifts on one pledge, corrected at the same moment: the pledge is paid", rs.every(r => r.status === 200) && (await status(p)) === "fulfilled", [rs.map(r => r.status), await status(p)]);
    },
    // round 2: the pledge names the gift that finished it, so whoever writes the pledge needs that gift, and must not hold it from somebody waiting for the pledge
    pledgeAndNote: async () => {
      const { o, p, ids, save, status } = await shared100("pledgenote"), rs = await slowly(o, "gifts", "UPDATE", save(ids[1], { notes: "a note" }), save(ids[0], { amount: 60 }), { row: `NEW.id = '${ids[1]}'` });
      n("a note saved on one gift while another finishes their pledge: both are saved", rs.every(r => r.status === 200) && (await status(p)) === "fulfilled", [rs.map(r => r.status), await status(p)]);
      const del = await slowly(o, "gifts", "UPDATE", save(ids[1], { notes: "again" }), () => api("DELETE", `/gifts/${ids[0]}`, o.tok), { row: `NEW.id = '${ids[1]}'` });
      n("...and one deleted meanwhile: the pledge is open again", del.every(r => r.status < 300) && (await status(p)) === "open", [del.map(r => r.status), await status(p)]);
    },
    // round 3: merging two campaigns moves their gifts and their pledges, so it takes the pledges first as well, and so does its Undo
    campaignMerge: async () => {
      const { o, p, ids, save, status } = await shared100("campmerge"), C = w => `${w}_${o.id}`, on = async () => (await q("SELECT campaign_id FROM gifts WHERE org_id=$1 UNION SELECT campaign_id FROM pledges WHERE org_id=$1", [o.id])).map(r => r.campaign_id).join();
      for (const w of ["keep", "spare"]) await q("INSERT INTO campaigns (id,org_id,name,goal_amount) VALUES ($1,$2,$3,100)", [C(w), o.id, `Spring ${w}`]);
      for (const t of ["gifts", "pledges"]) await q(`UPDATE ${t} SET campaign_id=$1 WHERE org_id=$2`, [C("spare"), o.id]);
      const row = { row: `NEW.id = '${ids[0]}'` }, rs = await slowly(o, "gifts", "UPDATE", () => api("POST", "/campaign-tidy/merge", o.tok, { keepId: C("keep"), mergeIds: [C("spare")] }), save(ids[0], { amount: 60 }), row);
      n("two campaigns merged while a gift in one finishes its pledge: both are saved", rs.every(r => r.status === 200) && (await status()) === "fulfilled" && (await on()) === C("keep"), [rs.map(r => r.status), await status(), await on()]);
      const back = await slowly(o, "gifts", "UPDATE", () => api("POST", `/campaign-tidy/merge/${(rs[0].body || {}).mergeId}/undo`, o.tok, {}), save(ids[0], { amount: 50 }), row);
      n("...and undone while it gets smaller: the pledge is open again, on its own campaign", back.every(r => r.status === 200) && (await status()) === "open" && (await on()) === C("spare"), [back.map(r => r.status), await status(), await on()]);
    },
    // round 5: the gift's donor is merged into somebody else while it is being deleted
    giverMeanwhile: async () => {
      const { o, ids } = await shared100("givermean"), ann = o.did("Ann Lark"), bo = ids[1], total = async () => (await q("SELECT ROUND(total_giving)::int AS t, (SELECT ROUND(SUM(amount))::int FROM gifts WHERE org_id=$2) AS g FROM donors WHERE id=$1", [ann, o.id]))[0];
      // the delete has read its gift and waits its turn on it (the gift's own lock, held here) until the merge is done
      const { Client } = require("pg"), turn = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" }), key = `gift:${bo}`; await turn.connect(); let rs, t;
      try {
        await turn.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
        const del = api("DELETE", `/gifts/${bo}`, o.tok); let waits = false;
        for (let i = 0; i < 400 && !waits; i++) { waits = (await q("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid::bigint = (hashtext($1)::bigint & 4294967295)", [key])).length > 0; await new Promise(r => setTimeout(r, 15)); }
        const m = await api("POST", "/donors/merge", o.tok, { primaryId: ann, secondaryId: o.did("Bo Lark") }); await turn.query("SELECT pg_advisory_unlock_all()"); rs = [m, await del, { status: waits ? 200 : "the delete never waited" }]; t = await total();
      } finally { await turn.end(); }
      n("two people merged while a gift of the second is deleted: the one kept has the right total", rs.every(r => r.status === 200) && t.t === 40 && t.g === 40, [rs.map(r => r.status), t]);
    },
    // with FIX-255's deposits: a slip puts Bo's gift on file on its deposit, and its new check pays the pledge Bo's gift pays too
    slipMeanwhile: async () => {
      const { o, p, ids, status } = await shared100("slipmean"), D = "Dee Moss", d = o.did(D); await q("INSERT INTO donors (id,org_id,name,status,stage,created_by,created_by_name) VALUES ($1,$2,$3,'active','steward','system:test','test')", [d, o.id, D]);
      const dee = (await api("POST", `/donors/${d}/gifts`, o.tok, { amount: 25, date: D30, type: "cash" })).body.gift.id; await q("UPDATE gifts SET pledge_id=$1, payment_method='Check' WHERE org_id=$2", [p, o.id]);
      await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,20)", [`pi_${o.id}`, o.id, p, J1]); await q("UPDATE pledges SET amount=130, status='open', fulfilled_gift_id=NULL WHERE id=$1", [p]);
      const slip = { paste: "Bo Lark\t40\tGeneral Operating\nAnn Lark\t20\tGeneral Operating", depositDate: D31, slipTotal: "60.00", confirmFarOutsideLines: [1, 2] };
      const rs = await slowly(o, "gifts", "UPDATE", () => api("POST", "/deposits/commit", o.tok, slip), () => api("PUT", `/gifts/${dee}`, o.tok, { amount: 55 }), { row: `NEW.id = '${ids[1]}'` });
      n("a deposit recorded while another gift on its pledge is corrected: both are saved, and the pledge is paid", rs[0].status === 201 && rs[0].body.gifts === 1 && rs[1].status === 200 && (await status()) === "fulfilled" && (await q("SELECT 1 FROM gifts WHERE id=$1 AND deposited_on IS NOT NULL", [ids[1]])).length === 1, [rs.map(r => [r.status, r.body.error || r.body.gifts]), await status()]);
    },
    // with FIX-285: Thanked un-ticked (typed thanked, so no step to reopen) while a meeting with the same person is logged, either one first
    untickMeanwhile: async () => {
      for (const first of ["the box", "the meeting"]) {
        const o = await org(first === "the box" ? "untick" : "untickm", [["Ann Lark", A]]), d = o.did("Ann Lark"), ev = `cal_${o.id}`;
        const g = (await api("POST", `/donors/${d}/gifts`, o.tok, { amount: 40, date: dayOffset(-3), type: "cash", thanked: true, saveAnyway: true })).body.gift.id;
        await q("INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name) VALUES ($1,$2,(SELECT id FROM users WHERE org_id=$2 LIMIT 1),'google',$1,'Coffee',NOW()-INTERVAL '10 minutes',NOW()-INTERVAL '5 minutes',$3,'system:test','test')", [ev, o.id, [d]]);
        const box = () => api("PUT", `/gifts/${g}`, o.tok, { amount: 45, thanked: false }), met = () => api("POST", `/calendar/events/${ev}/log`, o.tok, { note: "Good talk." });
        const rs = first === "the box" ? await slowly(o, "gifts", "UPDATE", box, met) : await slowly(o, "interactions", "INSERT", met, box);
        const waits = async () => (await q(`SELECT (SELECT COUNT(*) FROM threads WHERE org_id=$1 AND closed_at IS NULL AND opening_gift_id=$2)::int AS steps, (SELECT COUNT(*) FROM tasks WHERE org_id=$1 AND COALESCE(done,0)=0 AND voided_at IS NULL AND thread_id IS NULL AND COALESCE(thanks_gift_id, source_gift_id)=$2)::int AS tasks, (SELECT amount::float FROM gifts WHERE id=$2) AS amount`, [o.id, g]))[0];
        await new Promise(r => setTimeout(r, 1500)); const w = await waits();
        n(`Thanked un-ticked while a meeting is logged, ${first} first: both are saved and the gift keeps one open thank-you`, rs.every(r => r.status < 300) && w.amount === 45 && w.steps + w.tasks === 1, [rs.map(r => [r.status, r.body && r.body.error]), w]);
      }
    },
    nameMeanwhile: async () => {
      const o = await org("namemean"); await o.put(file(st("ch_a", NOON, 60, "jo@example.org")), ADD); const [d] = await q("SELECT id FROM donors WHERE org_id=$1", [o.id]);
      const [r, ed] = await slowly(o, "import_person_changes", "INSERT", () => o.put(file(st("ch_b", NOON, 61, "jo@example.org", "Jo Moss"))), () => api("PUT", `/donors/${d.id}`, o.tok, { name: "Jordan M" }));
      n("a name typed while the file is being written stays", r.done && ed.status === 200 && /^Jordan M\*?$/.test(await o.people()), [ed.status, r.done, await o.people()]);
      await o.undo(r.id); n("...and after that file's Undo", /^Jordan M\*?$/.test(await o.people()), await o.people());
    },
    // the line says how each was found: a customer number is not an email
    number: async () => {
      const o = await org("number", [["Ann Lark", A], ["Di Lark", "di@example.test"]]); await q("UPDATE donors SET external_donor_id='cus_7' WHERE org_id=$1 AND name='Di Lark'", [o.id]);
      const u = await o.see(file(st("ch_a", NOON, 250, A), st("ch_b", NOON, 60, "other@example.test", "", { cus: "cus_7" }), st("ch_c", NOON, 15, "old@example.test", "", { cus: "cus_9" }), st("ch_d", NOON, 16, "cy@example.test", "Cy Moss", { cus: "cus_9" })));
      n("somebody found by the Stripe customer number is said to be", line(u) === "1 gift, $250.00, had an email and no name. 1 person in Steward has that email, so the gift goes to them. 2 gifts, $75.00, had an email and no name. 2 people have the same Stripe customer numbers, so the gifts go to them.", [line(u), (u.questions || []).map(x => x.id)]);
    },
    // ── item 6: the gift and its line in the books
    books: async () => {
      const o = await org("books", [["Ann Lark", A]]); await o.connected("Ann Lark", 250, `${N}-01-02`, "ch_a");
      const had = await o.books(), f = file(st("ch_a", `${N}-01-02 17:00`, 260, A, "Ann Lark")), r = await o.put(f, { changedGifts: "update" });
      n("the file's new amount is on the gift and in the books", had === `250 ${N}-01-02` && (await o.gifts()) === `Ann 260 ${N}-01-02` && (await o.books()) === `260 ${N}-01-02`, [had, await o.gifts(), await o.books()]);
      await o.undo(r.id); n("...and back in both", (await o.books()) === had && (await o.gifts()) === `Ann 250 ${N}-01-02`, [await o.books(), await o.gifts()]);
    },
  };
  // each case is its own organization, so three run at once
  const wanted = l => Object.entries(l).filter(([c]) => !process.env.F212_CASE || process.env.F212_CASE.split(",").includes(c)), one = ([name, run]) => run().catch(e => n(`${name} runs`, false, String(e.stack).slice(0, 900)));
  const todo = wanted(cases);
  await Promise.all([1, 2, 3].map(async () => { while (todo.length) await one(todo.shift()); }));
  for (const c of wanted(alone)) await one(c);
}
module.exports = { fix212, giftBooks };
