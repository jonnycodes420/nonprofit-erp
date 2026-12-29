// tests/connect5/everythingItSaid.js · FIX-163. §15: "TWO GIFTS" WRITES WHAT THE IMPORT WOULD HAVE WRITTEN.
// Each file is brought in twice: into an organization with none of its gifts, and into one where somebody typed the same gifts
// first, so every row is asked about and answered "Two gifts". The gifts the two files leave are compared, fact by fact.
"use strict";
const { q } = require("../helpers");
const { undoAndWait } = require("../lib/undoWait");
module.exports = async ({ ok, api, BASE, fresh, back, assertSurfacesAgree }) => {
  const same = (what, got, want) => ok(what, JSON.stringify(got) === JSON.stringify(want), { got, want });
  // What a gift from the file holds, in words that are the same in any organization. A typed gift is left out by its note.
  const held = async o => (await q(`SELECT d.name, ROUND(g.amount*100)::int AS cents, g.type, g.tribute_type AS "tributeType", g.tribute_name AS tribute, g.anonymous, g.deposited_on IS NOT NULL AS deposited, g.custom_fields AS answers,
      g.import_id IS NOT NULL AS "ofTheImport", g.quid_pro_quo_desc AS item, g.event_id IS NOT NULL AS event,
      (SELECT jsonb_agg(jsonb_build_array(p.name, s.amount, s.role) ORDER BY p.name) FROM gift_soft_credits s JOIN donors p ON p.id=s.donor_id WHERE s.gift_id=g.id) AS credited,
      (SELECT jsonb_agg(jsonb_build_array(p.name, m.amount, m.status, m.is_match)) FROM pledges m JOIN donors p ON p.id=m.donor_id WHERE m.id=g.match_pledge_id) AS "matchExpected",
      (SELECT jsonb_build_array(m.amount, m.status, (SELECT COALESCE(SUM(x.amount),0) FROM gifts x WHERE x.pledge_id=m.id), m.next_reminder_at IS NULL, (SELECT jsonb_agg(i.paid_gift_id = g.id ORDER BY i.seq) FROM pledge_installments i WHERE i.pledge_id=m.id)) FROM pledges m WHERE m.id=g.pledge_id) AS pledge,
      (SELECT jsonb_agg(jsonb_build_array(i.title, i.fmv, i.paid_at IS NOT NULL, a.import_id IS NOT NULL, (SELECT jsonb_agg(jsonb_build_array(b.name, w.amount)) FROM auction_bids w JOIN auction_bidders b ON b.id=w.bidder_id WHERE w.item_id=i.id))) FROM auction_items i JOIN auctions a ON a.id=i.auction_id WHERE i.paid_gift_id=g.id) AS auction
    FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.notes IS DISTINCT FROM 'typed note' ORDER BY d.name, g.amount`, [o.org]));
  const names = async o => (await q("SELECT name FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY name", [o.org])).map(d => d.name).join();
  const sheet = async (o, fileName, grid, answers = {}) => {
    const b = { fileName, sheets: [{ name: "Sheet1", grid }], answers };
    const u = (await api("POST", "/sheet-import/understand", o.tok, b)).body || {};
    const c = await api("POST", "/sheet-import/commit", o.tok, { ...b, fileKey: u.fileKey, background: true });
    for (let i = 0; i < 200 && c.status === 202; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, o.tok); if (j.body.status !== "running") break; await new Promise(r => setTimeout(r, 150)); }
    if (c.status >= 300) ok(`${fileName} is read`, false, { body: JSON.stringify(c.body).slice(0, 600), questions: (u.questions || []).map(x => x.text) });
    return c.body.importId;
  };
  let runs = 0;
  const mapped = async (o, ago, first = "Lu") => {
    const id = `imp_c5said${++runs}${o.org.slice(-4)}`.replace(/[^\w]/g, "");
    const r = await api("POST", "/donors/import-combined", o.tok, { importId: id, linkToExisting: true, donors: [{ name: `${first} Recent`, email: o.mail(first) }], gifts: [{ donorIndex: 0, amount: 211, date: back(ago), type: "cash",
      softCredit: { name: "Sol Spouse" }, tribute: { type: "In memory of", name: "Ora Finch", notifyName: "The family" }, matchEmployer: "Bright Mill Co", customFields: { table_no: "7" } }] });
    if (r.status !== 200) ok("the mapped file is read", false, r.body);
    await api("POST", "/imports", o.tok, { id, name: "gifts.csv", sourceFilename: "gifts.csv", shape: "donors", rowsIn: 1, giftsCreated: 1, donorsCreated: 0 });   // the screen's own next step
    return id;
  };
  const answer = async (o, how = "keep-both") => { const out = []; for (const x of await o.asks()) out.push(await api("POST", `/giving-sources/duplicates/${x.id}/${how}`, o.tok, {})); return out; };
  const field = o => q("INSERT INTO custom_field_defs (id,org_id,entity,key,label,type) VALUES ($1,$2,'gift','table_no','Table','text')", [`cfd_${o.org}`, o.org]);

  // ── the spreadsheet reader: who else to credit, whose memory, anonymous, the pledge it pays, and deposited or not
  const list = o => [["Name", "Email", "Gift ID", "Type", "Amount", "Date", "Pledge ID", "Payment Method", "Soft Credit", "Tribute Name", "Tribute Type", "Anonymous"],
    ["Lu Recent", o.mail("Lu"), "G-1", "Cash", "211", back(50), "", "Check", "Sol Spouse", "Ora Finch", "In memory of", "Yes"],
    ["Pia Parts", o.mail("Pia"), "P-9", "Pledge", "844", back(110), "", "", "", "", "", ""],
    ["Pia Parts", o.mail("Pia"), "G-2", "Pledge Payment", "212", back(50), "P-9", "Check", "", "", "", ""],
    ["Paul Whole", o.mail("Paul"), "P-8", "Pledge", "214", back(110), "", "", "", "", "", ""],
    ["Paul Whole", o.mail("Paul"), "G-4", "Pledge Payment", "214", back(50), "P-8", "Check", "", "", "", ""],
    ["Stu Shares", o.mail("Stu"), "G-3", "Cash", "213", back(50), "", "Stock", "", "", "", ""]];
  const typedToo = async o => { for (const [id, first, last, cents] of [["lu", "Lu", "Recent", 21100], ["pia", "Pia", "Parts", 21200], ["paul", "Paul", "Whole", 21400], ["stu", "Stu", "Shares", 21300]]) await o.typed(id, first, last, cents, back(50)); };
  const plain = await fresh("said_a"), two = await fresh("said_b"), yes = { giftsDeposited: "yes" };
  await sheet(plain, "gifts.csv", list(plain), yes);
  const want = await held(plain), of = n => want.find(g => g.name === n) || {};
  ok("§15 with nothing here already, the spreadsheet's gifts hold what their rows say", want.length === 4 && of("Lu Recent").tribute === "Ora Finch" && of("Lu Recent").anonymous === true && (of("Lu Recent").credited || []).length === 1
    && (of("Pia Parts").pledge || [])[1] === "open" && (of("Paul Whole").pledge || [])[1] === "fulfilled" && of("Lu Recent").deposited === true && of("Stu Shares").deposited === false, want);
  await typedToo(two);
  const run = await sheet(two, "gifts.csv", list(two), yes);
  ok("§15 with the same gifts typed first, every row is asked about", (await two.asks()).length === 4 && (await held(two)).length === 0, await two.asks());
  const said = await answer(two);
  ok("§15 Two gifts answers each", said.every(r => r.status === 200 && r.body.duplicate === false), said.map(r => r.body));
  same("§15 the spreadsheet's gifts hold the same after Two gifts", await held(two), want);
  same("§15 and it names the same people", await names(two), await names(plain));
  const r1 = await assertSurfacesAgree(two.org, { token: two.tok, soft: true, label: "after Two gifts on a spreadsheet" });
  ok("§15 every screen agrees on the money", r1.ok, r1.diffs.slice(0, 4));
  await undoAndWait(BASE, two.tok, run);
  const left = (await q("SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int AS credits, (SELECT COUNT(*) FROM pledges WHERE org_id=$1)::int AS pledges", [two.org]))[0];
  same("§15 Undo takes the four gifts and what came with them, and leaves the four typed ones", left, { gifts: 4, credits: 0, pledges: 0 });

  // "No, not deposited yet" is kept too.
  const no = await fresh("said_no"); await no.typed("lu", "Lu", "Recent", 21100, back(50));
  await sheet(no, "gifts.csv", list(no).slice(0, 2), { giftsDeposited: "no" }); await answer(no);
  ok("§15 a file whose gifts aren't deposited yet: neither is this one", (await held(no)).length === 1 && (await held(no))[0].deposited === false, await held(no));

  // ── what an auction sheet bought, and the match a company's report says it paid
  const gala = async o => { await q("INSERT INTO events (id,org_id,name,date,event_type,created_by,created_by_name) VALUES ($1,$2,'Harvest Gala',$3,'gala','system:test','test')", [`ev_${o.org}`, o.org, back(50)]);
    return sheet(o, "gala-auction.csv", [["Bidder", "Email", "Item", "Winning bid", "FMV"], ["Wren Halloway", o.mail("Wren"), "Weekend at Lake Cabin", "500", "200"], ["Tobias Fenn", o.mail("Tobias"), "Signed Guitar", "350", "150"]], { eventName: "Harvest Gala", linkEvent: true, date: back(50) }); };
  const g1 = await fresh("said_g1"), g2 = await fresh("said_g2");
  await gala(g1); await g2.typed("wren", "Wren", "Halloway", 50000, back(50)); await g2.typed("tob", "Tobias", "Fenn", 35000, back(50)); await gala(g2);
  const sold = await held(g1), galaAsks = (await g2.asks()).length, galaSaid = await answer(g2);
  ok("§15 an auction sheet's gifts place their items, and are asked about when they were typed first", sold.length === 2 && sold.every(g => g.auction && g.auction.length === 1) && galaAsks === 2, { sold, galaAsks });
  ok("§15 …and answered", galaSaid.every(r => r.status === 200), galaSaid.map(r => r.body));
  same("§15 an auction item is in the auction, paid by its gift, after Two gifts", await held(g2), sold);
  const auctions = o => q("SELECT COUNT(*)::int AS n FROM auctions WHERE org_id=$1", [o.org]).then(r => r[0].n);
  same("§15 …in one auction", await auctions(g2), await auctions(g1));

  const report = [["Company", "Project", "Donation Date", "Donor First Name", "Donor Last Name", "Email", "Address", "City", "State/Province", "Postal Code", "Activity", "Comment", "Transaction ID", "Donation Frequency", "Currency", "Project Remote ID", "Source", "Reason", "Total Donation to be Acknowledged", "Match Amount", "Cause Support Fee", "Merchant Fee", "Fee Comment"],
    ["Quarrel Tooling", "Exp Charity", `${back(50)}T14:02:11Z`, "Ottilie", "Brandreth", "ottilie@c5.example", "", "", "", "", "", "", "EXPTX0000001", "Recurring", "USD", "", "Payroll", "User Donation", "50.00", "60.00", "1.45", "0.00", ""],
    ["Penwick Freight", "Exp Charity", `${back(50)}T11:45:00Z`, "Lowell", "Danforth", "lowell@c5.example", "", "", "", "", "Food drive", "", "EXPTX0000004", "One-Time", "USD", "", "Credit Card", "User Donation", "125.25", "0.00", "2.62", "3.63", ""]];
  const work = async (o, typed) => {
    await q("INSERT INTO donors (id,org_id,name,kind,status,stage,created_by,created_by_name) VALUES ($1,$2,'Quarrel Tooling','organisation','active','steward','system:test','test')", [`d_co_${o.org}`, o.org]);
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,status,due_date,is_match,created_by,created_by_name) VALUES ($1,$2,$3,60,'open',$4,true,'system:test','test')", [`p_co_${o.org}`, o.org, `d_co_${o.org}`, back(10)]);
    await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,amount,due_date) VALUES ($1,$2,$3,1,60,$4)", [`pi_co_${o.org}`, o.org, `p_co_${o.org}`, back(10)]);
    if (typed) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,notes,created_by,created_by_name) VALUES ($1,$2,$3,60,$4,'cash','typed note','system:test','test')`, [`g_co_${o.org}`, o.org, `d_co_${o.org}`, back(50)]);
    await sheet(o, "workplace-giving.csv", report);
  };
  const w1 = await fresh("said_w1"), w2 = await fresh("said_w2");
  await work(w1, false); await work(w2, true);
  const paid = await held(w1), co = paid.find(g => g.name === "Quarrel Tooling") || {}, workAsks = (await w2.asks()).length;
  ok("§15 a company's match pays the match Steward expected, and is asked about when it was typed first", (co.pledge || [])[1] === "fulfilled" && (co.credited || []).length === 1 && workAsks === 1, { co, workAsks });
  await answer(w2);
  same("§15 …and pays it, and credits the person, after Two gifts", await held(w2), paid);

  // ── the column-mapped door: a gift from two months ago, and one from this week, which the background job writes
  for (const [ago, when] of [[60, "two months old"], [5, "from this week"]]) {
    const a = await fresh(`said_m${ago}`), b = await fresh(`said_n${ago}`);
    for (const o of [a, b]) await field(o);
    await b.typed("lu", "Lu", "Recent", 21100, back(ago));
    await mapped(a, ago); await mapped(b, ago);
    const before = await held(a), asked = (await b.asks()).length, out = await answer(b);
    ok(`§15 a mapped row ${when} holds its credit, tribute, match and answer, and is asked about when it was typed first`, before.length === 1 && before[0].credited && before[0].tribute === "Ora Finch" && before[0].matchExpected && before[0].answers.table_no === "7" && asked === 1, { before, asked });
    ok(`§15 …and answered (${when})`, out.every(r => r.status === 200), out.map(r => r.body));
    same(`§15 a mapped row ${when} holds the same after Two gifts`, await held(b), before);
    same(`§15 …with the same people, and a note to the family waiting once (${when})`, [await names(b), await q("SELECT honouree_name, notify_name, status FROM tribute_notices WHERE org_id=$1", [b.org])], [await names(a), await q("SELECT honouree_name, notify_name, status FROM tribute_notices WHERE org_id=$1", [a.org])]);
  }

  // ── several answered at the same moment, each naming the same new people; and one answered while an import has the turn
  const t = await fresh("said_t"); await field(t); const six = [...Array(6).keys()];
  for (const i of six) await t.typed(`t${i}`, `Tam${i}`, "Giver", 21100 + i * 100, back(60));
  await api("POST", "/donors/import-combined", t.tok, { importId: "imp_c5saidtogether", linkToExisting: true, donors: six.map(i => ({ name: `Tam${i} Giver`, email: t.mail(`Tam${i}`) })),
    gifts: six.map(i => ({ donorIndex: i, amount: 211 + i, date: back(60), type: "cash", softCredit: { name: "Sol Spouse" }, matchEmployer: "Bright Mill Co" })) });
  const waits = await t.asks(), turn = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL, ssl: false });
  await turn.connect(); await turn.query("SELECT pg_advisory_lock(hashtext($1))", [`import:${t.org}`]);
  const early = await api("POST", `/giving-sources/duplicates/${waits[0].id}/keep-both`, t.tok, {}), then = [(await held(t)).length, (await t.asks()).length];
  await turn.end();
  ok("§15 while an import has the turn, a row that names people waits, then says Steward is busy, with nothing written", waits.length === 6 && early.status === 503 && /busy/.test(early.body.error || "") && then.join() === "0,6", { waits: waits.length, early: [early.status, early.body], then });
  const atOnce = await Promise.all(waits.map(x => api("POST", `/giving-sources/duplicates/${x.id}/keep-both`, t.tok, {}))), made = await q("SELECT name, COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND name IN ('Sol Spouse','Bright Mill Co') GROUP BY 1 ORDER BY 1", [t.org]);
  ok("§15 six answered at the same moment make one of each new person and company", atOnce.every(r => r.status === 200) && made.map(x => x.name + x.n).join() === "Bright Mill Co1,Sol Spouse1" && (await held(t)).every(g => (g.credited || []).some(c => c[0] === "Sol Spouse")), { atOnce: atOnce.map(r => r.status), made });

  // ── who was to be credited has been merged, or is in the Trash, or turned out to be the giver
  const m = await fresh("said_who"); await field(m);
  const gone = (id, name, sql) => q(`UPDATE donors SET ${sql} WHERE org_id=$1 AND id=$2`, [m.org, id]);
  const merge = async (kept, away) => { const r = await api("POST", "/donors/merge", m.tok, { primaryId: kept, secondaryId: away }); if (r.status > 299) ok(`${away} is merged`, false, r.body); };
  const people = { Kay: "Sol Spouse", Tess: "Tia Trashed", Gil: "Gil Twin" };
  for (const [i, [first, credit]] of Object.entries(people).entries()) {
    await m.typed(first.toLowerCase(), first, "Giver", 21100 + i * 100, back(50));
    await q("INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','steward','system:test','test')", [`d_cr_${first}`, m.org, credit, m.mail(`cr${first}`)]);
  }
  await q("INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_cr_kept',$1,'Solomon Kept',$2,'active','steward','system:test','test')", [m.org, m.mail("kept")]);
  const both = Object.entries(people).map(([first, credit], i) => ({ first, credit, amount: 211 + i }));
  await sheet(m, "who.csv", [["Name", "Email", "Amount", "Date", "Soft Credit", "Soft Credit Email"], ...both.map(x => [`${x.first} Giver`, m.mail(x.first), String(x.amount), back(50), x.credit, m.mail(`cr${x.first}`)])]);
  await api("POST", "/donors/import-combined", m.tok, { importId: "imp_c5saidwho1", linkToExisting: true, donors: both.map(x => ({ name: `${x.first} Giver`, email: m.mail(x.first) })),
    gifts: both.map((x, i) => ({ donorIndex: i, amount: x.amount, date: back(49), type: "cash", softCredit: { name: x.credit } })) });
  ok("§15 six rows wait, two for each giver", (await m.asks()).length === 6, (await m.asks()).length);
  await merge("d_cr_kept", "d_cr_Kay"); await merge("d_said_who_gil", "d_cr_Gil"); await gone("d_cr_Tess", "", "deleted_at=NOW()");
  const peopleBefore = await names(m), outs = await answer(m), got = await held(m);
  ok("§15 all six are answered, and nobody is made or brought back", outs.every(r => r.status === 200) && (await names(m)) === peopleBefore && got.length === 6, { outs: outs.map(r => r.body), names: await names(m) });
  same("§15 a merged person's credit goes to the record that was kept; one in the Trash gets none; a giver is never credited for their own gift",
    got.map(g => `${g.name}: ${(g.credited || []).map(c => c[0]).join()}`), ["Gil Giver: ", "Gil Giver: ", "Kay Giver: Solomon Kept", "Kay Giver: Solomon Kept", "Tess Giver: ", "Tess Giver: "]);

  // ── the pledge was called off, or belongs to somebody else now
  const p = await fresh("said_pl"); for (const [id, first, last, cents] of [["pia", "Pia", "Parts", 21200], ["paul", "Paul", "Whole", 21400]]) await p.typed(id, first, last, cents, back(50));
  await sheet(p, "gifts.csv", [list(p)[0], ...list(p).slice(2, 6)], yes);
  await q("UPDATE pledges SET status='cancelled' WHERE org_id=$1 AND donor_id='d_said_pl_pia'", [p.org]);
  await q("UPDATE pledges SET donor_id='d_said_pl_pia' WHERE org_id=$1 AND donor_id='d_said_pl_paul'", [p.org]);
  await answer(p);
  ok("§15 a pledge that was called off, or is somebody else's now, isn't paid by it", (await held(p)).length === 2 && (await held(p)).every(g => !g.pledge) && (await q("SELECT status FROM pledges WHERE org_id=$1 ORDER BY status", [p.org])).map(x => x.status).join() === "cancelled,open", await held(p));

  // ── one fact can't be written: the question stays open, and pressing again finishes the same gift
  const f = await fresh("said_f"); await field(f); await f.typed("lu", "Lu", "Recent", 21100, back(60)); await f.typed("ann", "Ann", "Sheet", 22200, back(60));
  await mapped(f, 60); await sheet(f, "one.csv", [["Name", "Email", "Amount", "Date", "Soft Credit"], ["Ann Sheet", f.mail("Ann"), "222", back(60), "Sol Spouse"]], yes);
  await q("CREATE OR REPLACE FUNCTION c5_refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.org_id = 'org_c5_said_f' THEN RAISE EXCEPTION 'planted: this credit is refused'; END IF; RETURN NEW; END $f$");
  await q("CREATE TRIGGER c5_refuse BEFORE INSERT ON gift_soft_credits FOR EACH ROW EXECUTE FUNCTION c5_refuse()");
  let no1; try { no1 = await answer(f); } finally { await q("DROP FUNCTION c5_refuse() CASCADE"); }
  ok("§15 a credit that can't be written leaves its question open", no1.length === 2 && no1.every(r => r.status >= 500) && (await f.asks()).length === 2, no1.map(r => [r.status, r.body]));
  const no2 = await answer(f), fin = await held(f);
  ok("§15 …and the second press finishes the same gift", no2.every(r => r.status === 200) && fin.length === 2 && fin.every(g => (g.credited || []).length === 1) && (await f.asks()).length === 0, { no2: no2.map(r => r.body), fin });

  // ── "Same gift" adds nothing, and a question asked before this build is answered as it was
  const s = await fresh("said_s"); await field(s); await s.typed("lu", "Lu", "Recent", 21100, back(60)); await s.typed("ann", "Ann", "Sheet", 21100, back(50));
  await mapped(s, 60); await sheet(s, "gifts.csv", list(s).slice(0, 2).map((r, i) => (i ? ["Ann Sheet", s.mail("Ann"), ...r.slice(2)] : r)), yes);
  const all = () => q(`SELECT to_jsonb(g) - 'also_external_ids' - 'updated_at' AS g, (SELECT COUNT(*)::int FROM gift_soft_credits WHERE org_id=$1) AS credits, (SELECT COUNT(*)::int FROM pledges WHERE org_id=$1) AS pledges FROM gifts g WHERE org_id=$1 ORDER BY id`, [s.org]);
  const was = await all(), n = (await s.asks()).length; await answer(s, "same-gift");
  ok("§15 Same gift leaves the gifts that are here as they were", n === 2 && was.length === 2 && JSON.stringify(await all()) === JSON.stringify(was), { n, was, now: await all() });
  const old = await fresh("said_o"); await field(old); await old.typed("lu", "Lu", "Recent", 21100, back(60)); await old.typed("ann", "Ann", "Sheet", 21100, back(50));
  await mapped(old, 60); await sheet(old, "gifts.csv", list(old).slice(0, 2).map((r, i) => (i ? ["Ann Sheet", old.mail("Ann"), ...r.slice(2)] : r)), yes);
  await q("UPDATE gift_duplicate_questions SET candidate = candidate - 'credit' - 'customFields' - 'facts' WHERE org_id=$1", [old.org]);
  const oldSaid = await answer(old), oldGot = await held(old);
  ok("§15 a question from before this build still brings its gift in, with its tribute", oldSaid.length === 2 && oldSaid.every(r => r.status === 200) && oldGot.length === 2 && (oldGot.find(g => g.name === "Ann Sheet") || {}).tribute === "Ora Finch" && oldGot.every(g => !g.credited), { oldSaid: oldSaid.map(r => r.body), oldGot });
};
