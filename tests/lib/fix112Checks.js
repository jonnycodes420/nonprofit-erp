// tests/lib/fix112Checks.js · FIX-112. A REPORT FROM A GIVING COMPANY, A FUND OR STRIPE COMES IN AS THE RIGHT GIFTS.
//
// Run from tests/real-shaped.test.js (§F112; REAL_SHAPED_ONLY=F112 runs it alone). Five made-up files with the true
// layouts (tests/fixtures/import/reports/), each into its own fresh org through the background import the screen uses:
//   · a workplace giving report: its top lines never become people, a person's gift and the company's match are two
//     gifts, a hidden name is nobody's name, and what was read is held against the report's own total;
//   · a fund's grant list: the gift is the sponsor's, the person who recommended it has the soft credit, once;
//   · a Stripe payments file: $20 given back of $80 is an $80 gift with a $20 refund on it;
//   · a bank statement: one sentence, and nothing is written;
//   · a Donorbox file: the gift, with its receipt number kept.
// For each: money in = written + set aside to the cent, every screen agrees (tests/lib/surfacesAgree.js), the same file
// again adds nothing, Undo takes back exactly what came in, and nothing is sent or drafted to anyone.
// HOW IT GOES RED ON MAIN: 12 people named "Charity ID", "Currency" and the like and no gifts; both grant lists and the
// bank statement unread; the $80 charge set aside; no receipt number.
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.join(__dirname, "..", "fixtures", "import", "reports");
const BANK = "This is a bank statement. It shows money arriving, not who gave it, so Steward doesn't add gifts from it. Upload the report from the company that sent the money.";

async function fix112({ ok, api, q, freshOrg, importJob, surfaces, snapshot, snapDiff }) {
  console.log("\n§F112 FIX-112: reports from a giving company, a fund, Stripe and a bank");
  const R = await import("../../shared/sheetRead.js");
  const read = f => fs.readFileSync(path.join(DIR, f), "utf8");
  const bodyOf = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: R.gridFromText(text) }], answers });
  const understand = async (tok, body) => (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  const giftsOf = org => q(`SELECT g.id, ROUND(g.amount*100)::int AS cents, LEFT(g.date::text,10) AS date, g.external_id, g.refund_of, g.notes, g.anonymous, g.refunded_in_full AS full,
                                   d.name, d.kind, d.email FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 ORDER BY g.date, g.amount DESC, d.name`, [org]);
  const softOf = org => q(`SELECT d.name, ROUND(s.amount*100)::int AS cents, s.role, g.external_id FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id JOIN gifts g ON g.id=s.gift_id WHERE s.org_id=$1 ORDER BY g.date, d.name`, [org]);
  const peopleOf = async org => (await q("SELECT name FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY name", [org])).map(r => r.name);
  const sum = l => l.reduce((n, g) => n + g.cents, 0);
  const list = l => l.map(g => `${g.name} ${g.cents}`).join(" | ");

  // One file, the whole way round.
  async function round(tag, file, answers, { rows, fileCents }) {
    const org = `org_f112_${tag}`, tok = await freshOrg(org, `Reports ${tag} (test)`), n = (s, ...a) => ok(`§F112 ${tag}: ${s}`, ...a);
    const body = bodyOf(file, read(file), answers), empty = await snapshot(org);
    const u = await understand(tok, body);
    const j = await importJob(tok, body);
    n("it imports", j.end && j.end.status === "done", j.end || (j.start && j.start.body));
    const gifts = await giftsOf(org), soft = await softOf(org), people = await peopleOf(org);
    const [imp] = await q("SELECT id, rows_in, ROUND(dollars_in*100)::int AS cents, summary_json->'receipt' AS receipt FROM imports WHERE org_id=$1", [org]);
    const foot = imp ? ((await api("GET", `/imports/${imp.id}`, tok)).body.import || {}).footing || {} : {};
    n(`${rows} rows and ${fileCents} cents in = written + set aside`, !!imp && imp.rows_in === rows && imp.cents === fileCents && foot.balanced === true, { imp, foot: [foot.rowsSentence, foot.dollarsSentence] });
    await surfaces(org, { step: `FIX-112 ${tag} imported` });
    const [sent] = await q("SELECT (SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1)::int AS drafts, (SELECT COUNT(*) FROM receipts WHERE org_id=$1)::int AS receipts", [org]);
    n("nothing is drafted or receipted to anyone", sent.drafts === 0 && sent.receipts === 0, sent);
    // sent again, Steward says so first; she says import it anyway
    const again = await importJob(tok, { ...body, answers: { ...answers, importAgain: imp && imp.id } });
    n("the same file again adds nothing", again.end && again.end.status === "done" && (await giftsOf(org)).length === gifts.length && (await softOf(org)).length === soft.length
      && (await peopleOf(org)).join() === people.join(), { end: again.end && again.end.status, gifts: list(await giftsOf(org)), people: await peopleOf(org) });
    for (const r of await q("SELECT id FROM imports WHERE org_id=$1 ORDER BY committed_at DESC", [org])) {
      const un = await api("POST", `/imports/${r.id}/reverse`, tok, {});
      n("Undo answers", un.status < 300, un.body);
    }
    const left = snapDiff(empty, await snapshot(org)).filter(x => !/^import_gift_ids:/.test(x));   // HONOR-1: a gift ID is remembered past an undo
    n("Undo takes back exactly what came in", left.length === 0, left);
    await surfaces(org, { step: `FIX-112 ${tag} undone` });
    return { u, gifts, soft, people, imp, foot, n };
  }

  // ── a workplace giving report
  {
    const { u, gifts, soft, people, n } = await round("work", "workplace-giving.csv", {}, { rows: 9, fileCents: 38525 });
    n("no person is made from its top or bottom lines", people.join() === "Anonymous at Quarrel Tooling,Lowell Danforth,Maribel Osgood,Ottilie Brandreth,Penwick Freight,Quarrel Tooling", people);
    n("the person's gift and the company's match are two gifts, each on its own giver",
      list(gifts) === "Ottilie Brandreth 5000 | Quarrel Tooling 5000 | Ottilie Brandreth 5000 | Quarrel Tooling 5000 | Anonymous at Quarrel Tooling 2000 | Quarrel Tooling 1000 | Lowell Danforth 12525 | Penwick Freight 3000", list(gifts));
    n("the match is on the company as an organization", gifts.filter(g => /Quarrel Tooling$|Penwick/.test(g.name) && !/^Anon/.test(g.name)).every(g => g.kind === "organisation"), gifts);
    n("the employee has a soft credit for each match, never on a hidden name or the company's own gift",
      soft.map(x => `${x.name} ${x.cents} ${x.external_id}`).join(" | ") === "Ottilie Brandreth 5000 benevity:EXPTX0000001:match | Ottilie Brandreth 5000 benevity:EXPTX0000002:match | Maribel Osgood 3000 benevity:EXPTX0000005:match", soft);
    n("a hidden name is an anonymous gift", gifts.filter(g => g.anonymous).map(g => g.name).join() === "Anonymous at Quarrel Tooling" && (gifts.find(g => g.anonymous) || {}).kind === "anonymous", gifts);
    n("each keeps its transaction ID, and the match has its own", new Set(gifts.map(g => g.external_id)).size === 8
      && gifts.some(g => g.external_id === "benevity:EXPTX0000001" && g.name === "Ottilie Brandreth") && gifts.some(g => g.external_id === "benevity:EXPTX0000001:match" && g.name === "Quarrel Tooling"), gifts.map(g => g.external_id));
    n("the preview names gifts, not people", u.fileKind === "gifts" && u.counts.gifts === 8 && u.counts.giftCents === 38525 && u.ready === true, u.counts);
    const says = (u.totalsSentence || []).join(" ");
    n("the preview holds what it read against the report's own total", /The report says \$385\.25, and Steward read \$385\.25/.test(says), says);
    n("the fees are said, and that they aren't kept", /\$11\.05 in fees/.test(says) && /whole amount/.test(says), says);
    const short = await freshOrg("org_f112_short", "Reports short (test)");
    const v = await understand(short, bodyOf("workplace-giving.csv", read("workplace-giving.csv").replace("Total Donations (Gross),385.25", "Total Donations (Gross),400.00")));
    n("a total that differs is said before Import", (v.totalsSentence || []).some(x => /The report says \$400, but Steward read \$385\.25/.test(x)), v.totalsSentence);
    await importJob(short, bodyOf("workplace-giving.csv", read("workplace-giving.csv")));
    const ins = JSON.stringify((await api("GET", "/insights", short)).body || {});
    n("a company and the people who work there are not called a family", ins.length > 500 && !/memo names/.test(ins), (ins.match(/[^"]*memo names[^"]*/g) || [ins.slice(0, 300)]).slice(0, 4));
    n("a line with a gift and its match is one row in every sentence", !/no gift sheet/.test(JSON.stringify(u)), u.peopleSheetGifts);
    // The match was already expected, as Steward keeps one: a promise on the company. The money pays it, and Undo opens it.
    const exp = "org_f112_expect", et = await freshOrg(exp, "Reports expected match (test)");
    await q(`INSERT INTO donors (id,org_id,name,kind,status,stage,created_by,created_by_name) VALUES ('d_f112_co',$1,'Quarrel Tooling','organisation','active','steward','system:test','test')`, [exp]);
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,status,due_date,is_match,created_by,created_by_name) VALUES ('p_f112_co',$1,'d_f112_co',50,'open','2026-09-01',true,'system:test','test')`, [exp]);
    await q(`INSERT INTO pledge_installments (id,org_id,pledge_id,seq,amount,due_date) VALUES ('pi_f112_co',$1,'p_f112_co',1,50,'2026-09-01')`, [exp]);
    await importJob(et, bodyOf("workplace-giving.csv", read("workplace-giving.csv")));
    const promise = async () => (await q(`SELECT p.status, i.paid_gift_id IS NOT NULL AS paid, (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id=p.org_id AND g.pledge_id=p.id) AS gifts FROM pledges p JOIN pledge_installments i ON i.pledge_id=p.id WHERE p.id='p_f112_co'`))[0];
    const met = await promise();
    n("an expected match on the company is paid by the match, once", met.status === "fulfilled" && met.paid && met.gifts === 1 && (await giftsOf(exp)).length === 8, met);
    await surfaces(exp, { step: "FIX-112 expected match paid" });
    const [ei] = await q("SELECT id FROM imports WHERE org_id=$1", [exp]);
    await api("POST", `/imports/${ei.id}/reverse`, et, {});
    const open = await promise();
    n("...and Undo opens it again", open.status === "open" && !open.paid && open.gifts === 0, open);
    // the newer names, and no top lines
    const newer = ["Company Name,Donation Date,Donor First Name,Donor Last Name,Donor Email,Donation Amount,Match Amount,Donation Currency,Cause Support Fee,Merchant Fee,Transaction ID",
      "Quarrel Tooling,2026-09-02,Ottilie,Brandreth,ottilie.brandreth@example.test,25.00,25.00,USD,0.70,0.00,EXPTX0000009"].join("\n");
    const w = await understand(short, bodyOf("newer.csv", newer));
    n("the newer column names read the same way", (w.gifts || []).map(g => `${g.who} ${g.cents}`).join(" | ") === "Ottilie Brandreth 2500 | Quarrel Tooling 2500", (w.gifts || []).map(g => g.who));
  }

  // ── the money review of this build: what each of these files did before
  {
    const top = "Company,Donation Date,Donor First Name,Donor Last Name,Email,Transaction ID,Currency,Source,Total Donation to be Acknowledged,Match Amount,Cause Support Fee\n";
    const row = (id, date, first, last, gave, match, o = {}) => `${o.company ?? "Quarrel Tooling"},${date},${first},${last},${o.email ?? `${first}@example.test`.toLowerCase()},${id},USD,${o.source ?? "Payroll"},${gave},${match},0\n`;
    const grants = "Grant ID,Grant Date,Grant Amount,Sponsor,Fund Name,Recommended By\n";
    const pay = "id,Seller Message,Created (UTC),Amount,Amount Refunded,Currency,Fee,Status,Customer Email,Card Name,PaymentIntent ID\n";
    const paid = (amt, back, status) => `ch_exp0000000077,ok,2026-08-05 13:20,${amt},${back},usd,2,${status},sable@example.test,Sable Winterbourne,pi_exp77\n`;
    let k = 0;
    const org = async tag => { const id = `org_f112_r_${tag}`, tok = await freshOrg(id, `Review ${tag} (test)`); return { id, tok,
      put: async (text, answers = {}) => { const j = await importJob(tok, bodyOf(`r${++k}.csv`, text, answers));
        const im = ((await api("GET", `/imports/${j.importId}`, tok)).body.import) || {}, s = ((await q("SELECT summary_json AS s FROM imports WHERE id=$1", [j.importId]))[0] || {}).s || {};
        await surfaces(id, { step: `FIX-112 review ${tag}` });
        return { id: j.importId, end: j.end, foot: im.footing || {}, receipt: s.receipt || {}, aside: s.aside || [], total: (s.fileTotal || {}).sentence || "" }; },
      see: text => understand(tok, bodyOf("see.csv", text)), gifts: async () => list(await giftsOf(id)) }; };
    const say = (s, ...a) => ok(`§F112 review: ${s}`, ...a);

    const vol = await org("vol"), volFile = top + row("EXPTX01", "2026-08-03", "Ann", "Lee", 0, 50, { source: "Volunteer" });
    await vol.put(volFile); await vol.put(volFile + row("EXPTX02", "2026-08-04", "Bo", "Reed", 5, 0));
    say("the company's gift for volunteer time credits the employee, once", (await softOf(vol.id)).map(x => `${x.name} ${x.cents}`).join() === "Ann Lee 5000", await softOf(vol.id));

    const two = await org("two");
    await two.put("Company Name,Donation Date,Donor First Name,Donor Last Name,Donor Email,Original Amount,Donation Amount,Match Amount,Transaction ID\nQuarrel Tooling,2026-08-03,Ann,Lee,ann@example.test,55.00,60.00,30.00,EXPTX11\n");
    say("with two amount columns the match keeps its own amount", (await two.gifts()) === "Ann Lee 6000 | Quarrel Tooling 3000", await two.gifts());

    const bare = await org("bare"), b1 = await bare.put(top + row("EXPTX21", "2026-08-03", "Ann", "Lee", 60, 50) + row("", "", "Bo", "Reed", 40, 0) + row("EXPTX22", "2026-08-03", "Cy", "Poe", 0, 60, { company: "" }) + "Totals,,,,,,,,100,110,0\n");
    say("a named gift with no ID and no date is set aside with its money, and so is a match with no company", (await bare.gifts()) === "Ann Lee 6000 | Quarrel Tooling 5000" && /File \$210 = imported \$110 \+ set aside \$100/.test(b1.foot.dollarsSentence) && b1.foot.balanced, [await bare.gifts(), b1.foot.dollarsSentence]);
    const bu = await bare.see(top + row("EXPTX22", "2026-08-03", "Cy", "Poe", 0, 60, { company: "" }));
    say("...and says the company is missing", bu.aside.length === 1 && bu.aside[0].cents === 6000 && /company/.test(bu.aside[0].reason) && !/total/.test(bu.aside[0].reason), bu.aside);

    const foot = await (await org("foot")).see("Name,Email,Date,Amount\nAnn Lee,ann@example.test,2026-08-01,50\nBo Reed,bo@example.test,2026-08-02,60\nGrant,,,250\n");
    say("the last line of an ordinary list is still a gift", (foot.gifts || []).map(g => `${g.who} ${g.cents}`).join() === "Ann Lee 5000,Bo Reed 6000,Grant 25000", { g: foot.gifts, a: foot.aside });

    const self = await org("self"); await self.put(grants + "1,2026-08-01,500,Alpha Gift Fund,F1,Alpha Gift Fund\n2,2026-08-02,50,Alpha Gift Fund,F1,\"Ann Lee, Bo Reed\"\n3,2026-08-03,40,Alpha Gift Fund,F1,\"Poe, Cy\"\n");
    say("a grant the sponsor recommended itself is still its gift", (await self.gifts()) === "Alpha Gift Fund 50000 | Alpha Gift Fund 5000 | Alpha Gift Fund 4000", await self.gifts());
    say("two full names with a comma are two people, and a last name first is one", (await softOf(self.id)).map(x => `${x.name} ${x.cents}`).join() === "Ann Lee 5000,Bo Reed 5000,Cy Poe 4000", await softOf(self.id));

    const named = await (await org("three")).see(grants + "1,2026-08-01,500,Alpha Gift Fund,F1,\"Ann Lee, Bo Reed and Cy Poe\"\n2,2026-08-02,50,Alpha Gift Fund,F1,\"Dee Fox, Eli Gray, and Flo Hart\"\n");
    say("three recommenders in one cell are three people", (named.people || []).map(p => p.name).sort().join() === "Alpha Gift Fund,Ann Lee,Bo Reed,Cy Poe,Dee Fox,Eli Gray,Flo Hart", (named.people || []).map(p => p.name));
    const tot = await org("total"), t1 = { company: "Total Wares" };
    const tf = await tot.put(top + row("EXPTX41", "2026-08-03", "Ann", "Lee", 60, 60, t1) + row("EXPTX42", "2026-08-04", "Bo", "Reed", 25, 10, t1) + row("EXPTX43", "2026-08-05", "Cy", "Poe", 0, 95, t1) + "Totals,,,,,,,,85,165,0\nTotal Donations (Gross),250.00\n");
    say("a company whose name starts with Total keeps its matches, and the report's own total line is still not a gift", (await tot.gifts()) === "Ann Lee 6000 | Total Wares 6000 | Bo Reed 2500 | Total Wares 1000 | Total Wares 9500" && /File \$250 = imported \$250 \+ set aside \$0/.test(tf.foot.dollarsSentence), [await tot.gifts(), tf.foot.dollarsSentence]);
    const tg = await (await org("totalfund")).see(grants + "1,2026-08-01,50,Total Giving Fund,F1,Ann Lee\n2,2026-08-02,50,Total Giving Fund,F1,Bo Reed\nTotal,,100,,,\n");
    say("...and so does a sponsor", (tg.gifts || []).map(g => `${g.who} ${g.cents}`).join() === "Total Giving Fund 5000,Total Giving Fund 5000" && tg.counts.giftCents === 10000, { g: tg.gifts, a: tg.aside });

    // Refunds on rows of their own, on a gift already here: each is its own amount, and what is here is used once.
    const H = "Gift ID,Name,Email,Amount,Date,Type\nG-1,Ann Lee,ann@example.test,100,2026-08-01,Gift\n", back = (n, amt, d) => `G-${n},Ann Lee,ann@example.test,-${amt},2026-08-${d},Refund\n`;
    const money = async o => (await giftsOf(o.id)).map(g => g.cents).sort((a, b) => b - a).join() + ((await giftsOf(o.id)).some(g => g.cents > 0 && g.full) ? " full" : "");
    const later = await org("later"); await later.put(H + back(2, 40, 10));
    const l2 = await later.put(H + back(3, 60, 20) + back(2, 40, 10));
    say("a second refund on a gift already here comes in whole, and the gift is refunded in full", (await money(later)) === "10000,-4000,-6000 full", await money(later));
    await later.put(H + back(3, 60, 20) + back(2, 40, 10) + "\n");
    say("...the same rows a third time add nothing", (await money(later)) === "10000,-4000,-6000 full", await money(later));
    await api("POST", `/imports/${l2.id}/reverse`, later.tok, {});
    say("...and Undo of the second file takes the mark off", (await money(later)) === "10000,-4000", await money(later));
    const both = await org("both"); await both.put(H); await both.put(H + back(2, 40, 10) + back(3, 60, 20));
    say("two refunds in one file on a gift already here mark it refunded in full", (await money(both)) === "10000,-4000,-6000 full", await money(both));
    const again2 = await both.put(H + back(2, 40, 10) + back(3, 60, 20) + "\n"), page = (await api("GET", `/imports/${again2.id}/verify`, both.tok)).body || {};
    say("...and the check page of the same file sent again agrees with Steward, that gift given back", (page.spot || []).length === 1 && page.spot.every(d => d.matches), page.spot || page);
    const same = await org("same"); await same.put(H + back(2, 30, 10)); await same.put(H + back(2, 30, 10) + back(3, 30, 20)); await same.put(H + back(3, 30, 20) + back(2, 30, 10) + back(4, 30, 25));
    say("two equal refunds with one already here add one, then the third adds one", (await money(same)) === "10000,-3000,-3000,-3000", await money(same));
    const hand = await org("hand"); await hand.put(H); const [hg] = await giftsOf(hand.id);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) SELECT 'g_f112_hand',org_id,donor_id,-40,'2026-08-11','refund',id,'system:test','test' FROM gifts WHERE id=$1`, [hg.id]);
    await hand.put(H + back(3, 60, 20) + back(2, 40, 10));
    say("a refund typed by hand is not added again from the file, and the new one is", (await money(hand)) === "10000,-4000,-6000 full", await money(hand));

    // A file of what is new since last time: its refund isn't the whole history, so it comes in whole or not at all.
    const since = async (tag, second, answers) => { const o = await org(tag); await o.put(H + back(2, 40, 10)); const r = await o.put(H + second, answers); return { had: await money(o), foot: r.foot.dollarsSentence, aside: r.aside }; };
    const d60 = await since("since60", back(3, 60, 20)), d30 = await since("since30", back(3, 30, 20)), over = await since("over", back(3, 100, 20));
    say("a new refund beside an earlier one the file doesn't repeat comes in whole", d60.had === "10000,-4000,-6000 full" && d30.had === "10000,-3000,-4000", [d60, d30]);
    say("...and one that is more than is left is set aside with its money and the reason, never written in part", over.had === "10000,-4000" && /money paid out -\$100\) ✓/.test(over.foot) && over.aside.some(a => a.cents === -10000 && /only \$60\.00 of the \$100\.00 gift is left/.test(a.reason)), over);
    const conn = await org("conn"); await conn.put(H); await q(`UPDATE gifts SET source_refunds='{"recorded":4000}'::jsonb WHERE org_id=$1`, [conn.id]);
    const c1 = await conn.put(H + back(3, 30, 20)), had1 = await money(conn); await conn.put(H + back(2, 40, 20));
    say("money a connection took back with no refund row: another amount waits, the same amount is already here", had1 === "10000" && c1.aside.some(a => a.cents === -3000 && /already taken back/.test(a.reason)) && (await money(conn)) === "10000", [had1, c1.aside, await money(conn)]);

    const spon = await org("sponsor"), sf = "Grant ID,Grant Date,Grant Amount,Fund Name,Recommended By\nGR-1,2026-08-04,1500,Lark,Ann Lee\n";
    await spon.put(sf, { grantSponsor: "Exp Gift Fund" }); await spon.put(sf + "GR-3,2026-10-04,20,Lark,Ann Lee\n", { grantSponsor: "Exp Gift Fund, Inc." });
    say("the same grant under the sponsor's name typed another way is already here", (await spon.gifts()) === "Exp Gift Fund 150000 | Exp Gift Fund 2000" && (await peopleOf(spon.id)).join() === "Ann Lee,Exp Gift Fund", [await spon.gifts(), await peopleOf(spon.id)]);
    const s3 = await spon.put(sf + "GR-2,2026-09-04,100,Lark,Ann Lee\n", { grantSponsor: "Northmoor Trust" });
    say("...and under another name altogether it is set aside, with its money", (await spon.gifts()) === `Exp Gift Fund 150000 | Northmoor Trust 10000 | ${(await giftsOf(spon.id)).at(-1).name} 2000` && /imported \$100 \+ set aside \$1,500/.test(s3.foot.dollarsSentence), [await spon.gifts(), s3.foot.dollarsSentence]);

    const gone = await org("gone"); await gone.put("Organization,Email,Amount,Date\nQuarrel Tooling,q@example.test,5,2026-01-01\n");
    const [co] = await q("SELECT id FROM donors WHERE org_id=$1", [gone.id]); await api("DELETE", `/donors/${co.id}`, gone.tok);
    const g1 = await gone.put(top + row("EXPTX31", "2026-08-03", "Ann", "Lee", 60, 40));
    say("a match held back for a company in the Trash leaves the person's gift on the receipt", g1.receipt.parts && g1.receipt.parts.gift === 1 && g1.receipt.balanced && /imported \$60 \+ set aside \$40/.test(g1.foot.dollarsSentence) && g1.foot.balanced, [g1.receipt, g1.foot.dollarsSentence]);

    const newer = await org("newer"), i1 = await newer.put(pay + paid(80, 20, "Partially Refunded")), i2 = await newer.put(pay + paid(80, 50, "Partially Refunded"));
    say("a file that only adds a refund schedules nothing", /imported -\$30/.test(i2.foot.dollarsSentence) && !/scheduled/.test(i2.foot.dollarsSentence), i2.foot.dollarsSentence);
    await api("POST", `/imports/${i2.id}/reverse`, newer.tok, {}); await api("POST", `/imports/${i1.id}/reverse`, newer.tok, {});
    const i3 = await newer.put(pay + paid(85, 20, "Partially Refunded"));
    say("a gift held back takes its refund with it, in the file's total too", !/given back|not counted/.test(i3.total), i3.total);

    const pair = await org("pair"), a1 = "1001,2026-08-01,500,Alpha Gift Fund,F1,Ann Lee\n", b2 = "1001,2026-08-01,700,Beta Trust,F2,Bo Reed\n";
    await pair.put(grants + a1 + b2);
    say("two sponsors with one grant number each keep their ID", (await giftsOf(pair.id)).map(g => g.external_id).sort().join() === "grant:alpha-gift-fund:1001,grant:beta-trust:1001", (await giftsOf(pair.id)).map(g => g.external_id));
  }

  // ── a file whose column line isn't sure
  {
    const tok = await freshOrg("org_f112_ask", "Reports ask (test)");
    const text = "Name,Reference\nCurrency,USD\nPeriod,August\nPayment Method,EFT\nTotal Fee,none\nRosalind Quayle,Cash,40.00,2026-08-02\n";
    const u = await understand(tok, bodyOf("unsure.csv", text)), h = (u.questions || []).find(x => x.id === "headerLine");
    ok("§F112 a list whose names are mostly column words is not ready, and asks which line has the column names", u.ready === false && !!h && !h.optional && h.options.length > 1 && /Which line has the column names\?/.test(h.text), { ready: u.ready, h });
    const good = "Name,Reference\nCurrency,USD\nPeriod,August\nPayment Method,EFT\nDonor,Amount,Date\nRosalind Quayle,40.00,2026-08-02\n";
    const b = await understand(tok, bodyOf("unsure2.csv", good, { headerLine: "Sheet1|5" }));
    ok("§F112 her answer is the line Steward reads from", (b.gifts || []).length === 1 && b.gifts[0].cents === 4000 && b.ready === true, { gifts: b.gifts, q: b.questions });
  }

  // ── a fund's grant list
  {
    const tok = await freshOrg("org_f112_ask2", "Reports sponsor (test)");
    const u0 = await understand(tok, bodyOf("fund-grants.csv", read("fund-grants.csv"))), qs = (u0.questions || []).filter(x => x.id === "grantSponsor");
    ok("§F112 grants: with no sponsor column it asks once who sent them, and waits", qs.length === 1 && qs[0].text === "Which organization sent these grants?" && u0.ready === false, u0.questions);
    const held = await api("POST", "/sheet-import/commit", tok, bodyOf("fund-grants.csv", read("fund-grants.csv")));
    ok("§F112 grants: unanswered, nothing is written", held.status === 409 && (await giftsOf("org_f112_ask2")).length === 0, held.status);
    const { gifts, soft, people, n } = await round("grants", "fund-grants.csv", { grantSponsor: "Exp Gift Fund" }, { rows: 3, fileCents: 250000 });
    n("each gift is the sponsor's, and the total counts once", list(gifts) === "Exp Gift Fund 150000 | Exp Gift Fund 75000 | Exp Gift Fund 25000" && sum(gifts) === 250000 && gifts.every(g => g.kind === "organisation"), list(gifts));
    n("the person who recommended it has the soft credit, a couple by the couple rule, and Anonymous has none",
      soft.map(x => `${x.name} ${x.cents} ${x.role}`).join(" | ") === "Imogen Tarrant 150000 recommender | Dunstan Harrow 75000 recommender" && people.includes("Mabel Harrow") && !people.some(p => /anonymous/i.test(p)), { soft, people });
    // The receipt rule: the sponsor is the giver, so a person with only the credit gets no tax statement of it.
    await importJob(tok, bodyOf("fund-grants.csv", read("fund-grants.csv"), { grantSponsor: "Exp Gift Fund" }));
    const [im] = await q("SELECT id FROM donors WHERE org_id='org_f112_ask2' AND name='Imogen Tarrant'");
    const st = await api("GET", `/receipts/year-end/preview?year=2026&donorId=${im && im.id}`, tok);
    n("the person who recommended it gets no tax statement for the grant", !!im && st.status === 409 && ["no_gifts", "credits_only"].includes(st.body.reason), { s: st.status, b: st.body });
    // A short number is anybody's: a gift 1001 from another list is not the sponsor's grant 1001.
    const num = "org_f112_num", nt = await freshOrg(num, "Reports numbers (test)");
    await importJob(nt, bodyOf("old.csv", "Gift ID,Name,Email,Amount,Date\n1001,Hollis Crane,hollis.crane@example.test,40,2026-01-05\n"));
    await importJob(nt, bodyOf("grants.csv", "Grant ID,Grant Date,Grant Amount,Sponsor,Recommended By\n1001,08/14/2026,900.00,Exp Gift Fund,Imogen Tarrant\n1002,08/15/2026,100.00,Exp Gift Fund,Imogen Tarrant\n"));
    n("a grant number another list also used is still its own gift", list(await giftsOf(num)) === "Hollis Crane 4000 | Exp Gift Fund 90000 | Exp Gift Fund 10000", list(await giftsOf(num)));
    n("the fund's name is on the note", gifts.every(g => /Fund Name: /.test(g.notes)) && /The Quiet Fund/.test((gifts[2] || {}).notes), gifts.map(g => g.notes));
    const s = await round("sponsor", "fund-grants-sponsor.csv", {}, { rows: 2, fileCents: 225000 });
    s.n("a sponsor column says who gave", list(s.gifts) === "Exp Gift Fund 150000 | Exp Community Trust 75000", list(s.gifts));
  }

  // ── Stripe's payments file
  {
    const { u, gifts, n } = await round("stripe", "stripe-payments.csv", {}, { rows: 4, fileCents: 19550 });
    const sable = gifts.filter(g => g.name === "Sable Winterbourne");
    n("$20 given back of $80 is the $80 gift with a $20 refund on it", sable.map(g => g.cents).sort((a, b) => b - a).join() === "8000,-2000" && (sable.find(g => g.cents < 0) || {}).refund_of === (sable.find(g => g.cents > 0) || {}).id && !sable.some(g => g.full), sable);
    n("a paid one comes in whole, a refunded and a failed one stay out", list(gifts.filter(g => g !== sable[0] && g !== sable[1])) === "Corwin Ashdown 4550" && u.aside.length === 2, { gifts: list(gifts), aside: u.aside });
    const said = (((await q("SELECT summary_json AS s FROM imports WHERE org_id=$1 ORDER BY created_at LIMIT 1", ["org_f112_stripe"]))[0] || {}).s) || {};
    n("the receipt's file total names the part that went back", /File total \$215\.50 · \$20 of it given back/.test(JSON.stringify(said)) && !/not counted/.test(JSON.stringify(said.fileTotal || said)), said.fileTotal);
    n("the preview says what went back, so its two totals agree", (u.totalsSentence || []).some(x => /\$80 given, less \$20 back, leaves \$60/.test(x)), u.totalsSentence);
    n("facts about the payment are not kept on the person", (u.columns || []).length > 10 && !u.columns.some(c => c.disposition === "kept"), (u.columns || []).filter(c => c.disposition === "kept").map(c => c.header));
    const { externalKey } = await import("../../shared/givingSources.js");
    n("each keeps the payment's ID the way the live connection writes it", (gifts.find(g => g.cents === 8000) || {}).external_id === externalKey("stripe", "ch_exp0000000001"), gifts.map(g => g.external_id));
    const tok = await freshOrg("org_f112_noback", "Reports no back (test)");
    const v = await understand(tok, bodyOf("noback.csv", "Name,Email,Amount,Date,Status\nSable Winterbourne,sable@example.test,80,2026-08-05,Partially Refunded\n"));
    n("with no amount given back it is set aside, and says why", (v.gifts || []).length === 0 && v.aside.length === 1 && /doesn't say how much was given back/.test(v.aside[0].reason), v.aside);
    // The live connection was first: the file adds neither the gift nor a second refund.
    const live = "org_f112_live", lt = await freshOrg(live, "Reports live first (test)");
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_f112_live',$1,'Sable Winterbourne','sable.winterbourne@example.test','active','steward','system:test','test')`, [live]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,created_by,created_by_name) VALUES ('g_f112_live',$1,'d_f112_live',80,'2026-08-05','cash','stripe:ch_exp0000000001','system:test','test')`, [live]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,refund_of,created_by,created_by_name) VALUES ('g_f112_back',$1,'d_f112_live',-20,'2026-08-06','refund','stripe:refund:x','g_f112_live','system:test','test')`, [live]);
    await importJob(lt, bodyOf("stripe-payments.csv", read("stripe-payments.csv")));
    n("live first, then the file: no second gift and no second refund", (await giftsOf(live)).filter(g => g.name === "Sable Winterbourne").length === 2, list(await giftsOf(live)));
    // The same payment held another way: given on Steward's own page (kept by its payment, at what was left after the
    // refund), and joined to a gift typed by hand ("Same gift"). The day differs, as a time zone makes it.
    for (const [how, cols, vals] of [["a gift from Steward's own page", "amount,stripe_payment_id", "60,'pi_exp0000000001'"], ["a typed gift answered Same gift", "amount,also_external_ids", `80,'["stripe:ch_exp0000000001"]'::jsonb`]]) {
      const org = how.includes("page") ? "org_f112_page" : "org_f112_same", t = await freshOrg(org, "Reports held (test)");
      await q(`INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_' || $1,$1,'Sable Winterbourne','sable.winterbourne@example.test','active','steward','system:test','test')`, [org]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,date,type,created_by,created_by_name,${cols}) VALUES ('g_' || $1,$1,'d_' || $1,'2026-08-04','online','system:test','test',${vals})`, [org]);
      if (how.includes("typed")) await q(`UPDATE gifts SET source_refunds='{"recorded":2000}'::jsonb WHERE org_id=$1`, [org]);
      await importJob(t, bodyOf("stripe-payments.csv", read("stripe-payments.csv")));
      n(`${how} is the same payment: nothing is added to it`, (await giftsOf(org)).filter(g => g.name === "Sable Winterbourne").length === 1 && (await giftsOf(org)).length === 2, list(await giftsOf(org)));
    }
    // The held gift reads differently (another amount): it waits for her, and its refund waits with it.
    const diff = "org_f112_diff", dt = await freshOrg(diff, "Reports differ (test)");
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_f112_diff',$1,'Sable Winterbourne','sable.winterbourne@example.test','active','steward','system:test','test')`, [diff]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,created_by,created_by_name) VALUES ('g_f112_diff',$1,'d_f112_diff',75,'2026-08-05','cash','stripe:ch_exp0000000001','system:test','test')`, [diff]);
    await importJob(dt, bodyOf("stripe-payments.csv", read("stripe-payments.csv")));
    n("a gift that reads differently is set aside, and no refund is written on it", (await giftsOf(diff)).filter(g => g.name === "Sable Winterbourne").map(g => g.cents).join() === "7500", list(await giftsOf(diff)));
  }

  // ── a bank statement
  {
    const org = "org_f112_bank", tok = await freshOrg(org, "Reports bank (test)");
    for (const [what, text] of [["debit, credit and balance", read("bank-statement.csv")], ["one amount and a running balance", "Account Name,Exp Charity\nPeriod,August 2026\nPosted Date,Description,Amount,Running Balance\n08/03/2026,DEPOSIT ACH,374.20,5374.20\n08/05/2026,CHECK 1042,-120.00,5254.20\n"]]) {
      const u = await understand(tok, bodyOf("bank.csv", text));
      ok(`§F112 bank (${what}): the one sentence`, u.refused && u.refused.sentence === BANK && u.ready === false, { refused: u.refused, ready: u.ready });
      const c = await api("POST", "/sheet-import/commit", tok, bodyOf("bank.csv", text));
      ok(`§F112 bank (${what}): nothing is written`, c.status >= 400 && (await giftsOf(org)).length === 0 && (await peopleOf(org)).length === 0, c.status);
      const pick = { ...bodyOf("bank.csv", text), overrides: { "Sheet1#1|1": "name" } };
      const p = await understand(tok, pick);
      ok(`§F112 bank (${what}): calling the description a name doesn't make it one`, p.refused && p.refused.sentence === BANK, p.refused);
    }
    ok("§F112 bank: the file goes to the reader that says so", (await import("../../shared/sheetReadRoute.js")).wantsAdaptiveReading([{ name: "Sheet1", grid: R.gridFromText(read("bank-statement.csv")) }]) === true);
    const card = ((await api("GET", "/connections", tok)).body.cards || []).map(c => `${c.subtitle} ${c.sentence}`).join("\n");
    ok("§F112 the card no longer says it takes a bank statement", card.includes("Files somebody drops in: a spreadsheet, or a report from a company Steward doesn't connect to.") && !/bank statement/i.test(card), card.slice(0, 600));
  }

  // ── Donorbox: the receipt number
  {
    const { gifts, u, n } = await round("donorbox", "donorbox-export.csv", {}, { rows: 1, fileCents: 6000 });
    n("the gift keeps its receipt number", gifts.length === 1 && /Receipt Id: EXP-R-20931/.test(gifts[0].notes), gifts);
    n("the fee is said, and that it isn't kept", (u.totalsSentence || []).some(x => /\$3\.09 in fees/.test(x)), u.totalsSentence);
  }

  // ── which screen reads each of them
  const { wantsAdaptiveReading } = await import("../../shared/sheetReadRoute.js");
  for (const f of ["workplace-giving.csv", "fund-grants.csv", "fund-grants-sponsor.csv", "stripe-payments.csv", "donorbox-export.csv"])
    ok(`§F112 ${f} goes to the reader that knows it`, wantsAdaptiveReading([{ name: "Sheet1", grid: R.gridFromText(read(f)) }]) === true);

  await require("./fix210Checks").fix210({ ok, api, q, freshOrg, importJob, surfaces, R });   // FIX-210: the day of a time in UTC
  await require("./fix212Checks").fix212({ ok, api, q, freshOrg, importJob, surfaces, R });   // FIX-212: an email and no name, and gifts a day late
}

module.exports = { fix112 };
