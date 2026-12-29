// tests/lib/fix236Names.js · FIX-236. A DONOR READS A FUND'S PUBLIC NAME, OR NO FUND NAME AT ALL.
//
// Funds whose own names nobody could miss ("4010 Zebra Restr") and what a donor reads about a gift to each, read as text:
// inWords(…)   run by letters1-word-letters: printed letters (typed and from Word), thank-you drafts new and saved, emails that use
//              {{fund}}, the receipt and the year-end statement.
// onPages(…)   run by members2-isolation: Your page, the donor portal, the monthly gift invitation.
// unprintedUnticked(…)  run by fleet/W-1201-Thanks-01, in a browser: a gift whose letter wasn't printed is unticked.
"use strict";
const crypto = require("crypto");
const { ok, api, q, BASE } = require("../helpers");
const { testNow } = require("../clock");
const ACT = ["system:test/fix236", "FIX-236 test"];
const INSIDE = /Zebra|Yak|Quokka|Ibex|St\. Wombat/, inside = t => (String(t).match(new RegExp(INSIDE, "g")) || []).join();
const WHY = "the fund has no name for donors; add it under Finance, Funds";

async function funds(ORG) {
  const F = {};
  for (const [k, name, pub, restricted] of [["gen", "1000 Quokka Gen", null, false], ["none", "4010 Zebra Restr", null, true], ["blank", "4015 St. Wombat Rsv.", "  ", true],
    ["camp", "4020 Yak Restr", " Summer Camp ", true], ["same", "4030 Ibex Restr", "Summer Camp", true]]) {
    F[k] = `ff236_${k}_${ORG}`;
    await q(`INSERT INTO fin_funds (id,org_id,name,public_name,restricted) VALUES ($1,$2,$3,$4,$5)`, [F[k], ORG, name, pub, restricted]);
  }
  await q(`UPDATE orgs SET default_fund_id=$1 WHERE id=$2`, [F.gen, ORG]);
  return F;
}
const until = async (read, done) => { let r; for (let i = 0; i < 40; i++) { r = await read(); if (done(r)) break; await new Promise(z => setTimeout(z, 100)); } return r; };
const thanks = body => (/Thank you[^\n]*/.exec(String(body)) || [""])[0];

// The words alone: every sentence stays, every mention of a fund is restated, and no draft can keep the server busy.
function draftSentences() {
  const file = require.resolve("../../shared/numbers/giftText"), src = require("fs").readFileSync(file, "utf8");
  const say = (t, g, ms = 1000) => { try { return require("vm").runInNewContext(`${src}\n;module.exports.restateGift(module.exports.restateFirst(t, n), g)`, { module: { exports: {} }, t, g, n: g.earlier || 0 }, { timeout: ms }); } catch (e) { return `(${e.message})`; } };
  const none = { known: ["Spring Drive"], names: ["4010 Zebra Restr", "4015 St. Wombat Rsv.", "Summer Camp"], cents: [150000], date: "2026-12-20", fund: null, general: false }, camp = { ...none, fund: "Summer Camp" };
  const N = 1000, many = { ...none, cents: Array(N).fill(500) }, list = `${Array(N - 1).fill("$5").join(", ")} and $5`;
  ok("FIX-236 a draft that lists 1,000 gifts, before a sentence Steward never wrote, is read at once", say(`Thank you for your gifts of ${list} to 4010 Zebra Restr. It fed forty people.`, many) === `Thank you for your gifts of ${list}. It fed forty people.`
    && say(`Your gifts of ${list}`, many) === `Your gifts of ${list}`, say(`Thank you for your gifts of ${list} to 4010 Zebra Restr. It fed forty people.`, many).slice(-60));
  const START = " Starting here means a great deal, and we would like you to see what it does.", SEVEN = " That is 7 now, and giving again and again is its own kind of message.", REAL = " It is a real help, and we are grateful you thought of us.";
  const cases = [
    ["the sixth gift, as written in October", `Thank you for your gift of $1,500 to 4010 Zebra Restr.${SEVEN}`, `Thank you for your gift of $1,500.${SEVEN}`, `Thank you for your gift of $1,500 to Summer Camp.${SEVEN}`],
    ["a name with full stops, before it", `Thank you for your gift of $1,500 to 4015 St. Wombat Rsv..${SEVEN}`, `Thank you for your gift of $1,500.${SEVEN}`, `Thank you for your gift of $1,500 to Summer Camp.${SEVEN}`],
    ["a name nobody has now, with a full stop", `Thank you for your gift of $1,500 to St. Quokka Hall. It fed forty people.`, `Thank you for your gift of $1,500. It fed forty people.`, `Thank you for your gift of $1,500 to Summer Camp. It fed forty people.`],
    ["a large first gift, as written in October", `Thank you for your first gift to 4010 Zebra Restr, and for making it $1,500.${START}`, `Thank you for your first gift, and for making it $1,500.${START}`, `Thank you for your first gift to Summer Camp, and for making it $1,500.${START}`],
    ["her own words, then the gift", `Thank you for your gift of $1,500 to 4010 Zebra Restr. It fed forty people.\n\nThank you for your gift of $1,500 on December 20, 2026 to 4010 Zebra Restr.${REAL}`, `Thank you for your gift of $1,500. It fed forty people.\n\nThank you for your gift of $1,500 on December 20, 2026.${REAL}`,
      `Thank you for your gift of $1,500 to Summer Camp. It fed forty people.\n\nThank you for your gift of $1,500 on December 20, 2026 to Summer Camp.${REAL}`],
    ["her own words that only look like a fund", "Your gifts of $1,500 to date have done so much. Thank you.", "Your gifts of $1,500 to date have done so much. Thank you.".replace("gifts of", "gift of"), "Your gift of $1,500 to date have done so much. Thank you."],
    ["short sentences of hers in capitals", "Thank you for your gift of $1,500 to 4010 Zebra Kitchen. Merry Christmas. God Bless. We love you.", "Thank you for your gift of $1,500. Merry Christmas. God Bless. We love you.", "Thank you for your gift of $1,500 to Summer Camp. Merry Christmas. God Bless. We love you."],
    ["an older name with a full stop inside it", `Thank you for your gift of $1,500 to 3999 Old Rsv. Boats and Docks.${REAL}`, `Thank you for your gift of $1,500.${REAL}`, `Thank you for your gift of $1,500 to Summer Camp.${REAL}`],
    ["her own words after a name", "Your gift of $1,500 to 4010 Zebra Restr, and your kindness, moved me. Come by on Friday.", "Your gift of $1,500, and your kindness, moved me. Come by on Friday.", "Your gift of $1,500 to Summer Camp, and your kindness, moved me. Come by on Friday."],
  ];
  for (const [label, was, without, named] of cases) { const a = say(was, none), b = say(was, camp); ok(`FIX-236 ${label}: no sentence is lost and every mention is restated`, a === without && b === named, [a, b]); }
  const later = say(`Thank you for your first gift to 4010 Zebra Restr, and for making it $1,500.${START}`, { ...none, earlier: 2 });
  ok("FIX-236 a large first gift that is no longer the first: no fund's own name", !inside(later) && /for making it \$1,500\./.test(later), later);
}

async function inWords({ tok, ORG, person, gift, download, pdfPages, docxText, day }) {
  const F = await funds(ORG), D = `${require("../../shared/numbers/giftText").longDay(day)}`;
  await q(`UPDATE donors SET created_at = created_at - interval '1 year' WHERE org_id=$1`, [ORG]);   // it began a year ago, so these gifts are owed a thank-you
  const EV = `ev236_${ORG}`;
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Lantern Walk','other',$3)`, [EV, ORG, day]);
  await q(`INSERT INTO campaigns (id,org_id,name,type,subject,body,status,segment) VALUES ($1,$2,'Spring Drive','appeal','','','draft','{}')`, [`cmp236_${ORG}`, ORG]);
  // One person a fund, and four whose two gifts test "every gift went to it".
  const who = {}, G = {};
  for (const [k, name, gifts] of [["gen", "Gil Marsh", [["gen", 81]]], ["none", "Nell Marsh", [["none", 82]]], ["blank", "Bo Marsh", [["blank", 83]]], ["camp", "Cam Marsh", [["camp", 84]]],
    ["campNone", "Dee Marsh", [["camp", 10], ["none", 11]]], ["campNoFund", "Eve Marsh", [["camp", 12], [null, 13]]], ["twoCamp", "Fay Marsh", [["camp", 14], ["same", 15]]]]) {
    who[k] = await person(`d236_${k}`, name);
    G[k] = [];
    for (const [f, amount] of gifts) { const id = await gift(tok, who[k], { amount, date: day, eventId: EV, fund_id: f ? F[f] : undefined }); await q(`UPDATE gifts SET fund_id=$1 WHERE id=$2`, [f ? F[f] : null, id]); G[k].push(id); }
  }
  const all = Object.values(G).flat();

  // ── printed letters ──
  const make = async b => (await api("POST", "/acknowledgments/templates", tok, b)).body.id;
  const typed = await make({ name: "Fund letter", body: "Dear {{salutation}},\n\nThank you for {{gift_amount}} to {{fund}}.\n\n{{signer}}" });
  const list = await make({ name: "Gift list letter", body: "Dear {{salutation}},\n\n{{gift_list}}\n\n{{signer}}" });
  const up = await api("POST", "/acknowledgments/templates/docx", tok, { file: (await require("./letterDocx").letterDocx()).toString("base64") });
  const word = await make({ name: "Fund letter from Word", layout: up.body.layout, sourceName: "fund.docx", notCarried: [], fields: { "[First Name]": "first_name", "<<Gift Amount>>": "gift_amount", "«EventName»": "fund" } });
  for (const [label, tpl] of [["typed", typed], ["from Word", word]]) {
    const pv = (await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: all, templateId: tpl })).body || {};
    const gv = (await api("POST", "/letters/giving/preview", tok, { eventId: EV, templateId: tpl })).body || {};
    const said = p => (p.letters || []).map(l => l.name).sort().join(), why = p => Object.fromEntries((p.skipped || []).map(s => [s.name, s.why]));
    const out = [await download("/acknowledgments/letters/pdf", tok, { giftIds: all, templateId: tpl }), await download("/letters/giving/pdf", tok, { eventId: EV, templateId: tpl })];
    const files = [...await Promise.all(out.map(async f => (await pdfPages(f.buf)).map(p => p.text).join(" "))), (await docxText((await download("/letters/giving/docx", tok, { eventId: EV, templateId: tpl })).buf)).text];
    ok(`FIX-236 a letter ${label} that names the fund: printed only where every gift went to one name donors know`, [pv, gv].every(p => said(p) === "Cam Marsh,Fay Marsh"), [said(pv), said(gv)]);
    ok(`FIX-236 and it reads that name, never the fund's own, on the screen, in both PDFs and in Word`, (pv.letters || []).every(l => /Summer Camp/.test(l.text)) && files.every(t => (t.match(/Summer Camp/g) || []).length === 2 && !inside(t)), files.map(t => t.slice(0, 200)));
    ok(`FIX-236 the others are listed with where to add the name, and two different funds aren't called one`, [pv, gv].every(p => { const w = why(p); return ["Gil Marsh", "Nell Marsh", "Bo Marsh", "Dee Marsh"].every(n => w[n] === WHY) && w["Eve Marsh"] === "nothing to put in {{fund}}"; }) && !inside(JSON.stringify([pv, gv])), [why(pv), why(gv)]);
  }
  const gl = (await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: all, templateId: list })).body || {}, lines = Object.fromEntries((gl.letters || []).map(l => [l.name, l.text]));
  ok("FIX-236 a list of gifts prints for everybody: the name in brackets, or no brackets", (gl.letters || []).length === 7 && new RegExp(`${D}  \\$82\\.00\\n`).test(lines["Nell Marsh"]) && lines["Cam Marsh"].includes(`${D}  $84.00  (Summer Camp)`) && !inside(JSON.stringify(gl)), lines);
  const notPrinted = await download("/acknowledgments/letters/pdf", tok, { giftIds: G.none, templateId: typed });
  ok("FIX-236 nothing prints when nobody's letter can, and the answer says which gifts", notPrinted.status === 409 && JSON.parse(notPrinted.buf).skipped[0].giftIds.join() === G.none.join(), notPrinted.status);

  // ── a gift split between funds went to no one of them ──
  draftSentences();
  await q(`INSERT INTO fin_funds (id,org_id,name,public_name,restricted) VALUES ($1,$2,'4040 Ibex Two','The New Boat',true)`, [F.boat = `ff236_boat_${ORG}`, ORG]);
  // Its parts are saved half a second late here, as on a busy machine: the draft waits for them.
  await q(`CREATE OR REPLACE FUNCTION fix236_late() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(0.25); RETURN NEW; END $f$`);
  await q(`CREATE OR REPLACE TRIGGER fix236_late BEFORE INSERT ON gift_fund_lines FOR EACH ROW WHEN (NEW.org_id = '${ORG}') EXECUTE FUNCTION fix236_late()`);
  const half = {};
  for (const [k, name, a, b] of [["boats", "Ida Split", "camp", "boat"], ["nameless", "Jo Split", "camp", "none"], ["alike", "Kay Split", "camp", "same"], ["general", "Lou Split", "gen", "none"]]) {
    const d = await person(`d236_s${k}`, name), id = await gift(tok, d, { amount: 500, date: day, fundLines: [{ fundId: F[a], amount: 300 }, { fundId: F[b], amount: 200 }] });
    const [w] = await until(() => q(`SELECT id, body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, d]), r => r.length) || [];
    const see = async t => { const p = (await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: [id], templateId: t })).body || {}; return ((p.letters || [])[0] || {}).text || ((p.skipped || [])[0] || {}).why; };
    // saved as it was before: all of it to the larger part
    await q(`UPDATE thank_you_drafts SET body=$1 WHERE id=$2`, [`Dear Tess,\n\nThank you for your gift of $500 on ${D} to Summer Camp. It is a real help, and we are grateful you thought of us.`, w.id]);
    const old = (((await api("GET", `/thank-yous?draft=${w.id}`, tok)).body.drafts || [])[0] || {}).body, wait = (((await api("GET", "/agent/waiting", tok)).body.items || []).find(x => x.id === w.id) || {}).body;
    const m = (await api("POST", "/templates/thanks_first/preview", tok, { donorId: d, subject: "T", body: "To {{fund}}." })).body || {};
    half[k] = { fund: await see(typed), list: await see(list), draft: w.body, old, wait, mail: m.body, missing: (m.missing || []).join() };
  }
  await q(`DROP TRIGGER fix236_late ON gift_fund_lines`); await q(`DROP FUNCTION fix236_late()`);
  for (const [k, why] of [["boats", "nothing to put in {{fund}}"], ["nameless", WHY], ["general", WHY]]) { const h = half[k];
    ok(`FIX-236 a gift split between two funds (${k}): a letter, a list, a draft new and saved, and an email name neither`, h.fund === why && /\$500\.00\n/.test(h.list) && [h.draft, h.old, h.wait].every(b => thanks(b).includes(`$500 on ${D}. `)) && h.missing === "fund"
      && !inside(JSON.stringify(h)) && !/Summer Camp|New Boat|needed most/.test(JSON.stringify(h)), h); }
  ok("FIX-236 split between two funds donors know by one name, it reads that name", /to Summer Camp\./.test(half.alike.fund) && /\(Summer Camp\)/.test(half.alike.list) && [half.alike.draft, half.alike.old, half.alike.wait].every(b => thanks(b).includes(` on ${D} to Summer Camp. `) || b === half.alike.draft) && half.alike.mail === "To Summer Camp.", half.alike);

  // ── thank-you drafts, as written and as saved before this ──
  const draftsOf = id => q(`SELECT id, body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL ORDER BY created_at`, [ORG, id]);
  const P = {}, made = {};
  for (const [k, f, extra] of [["gen", "gen"], ["none", "none"], ["blank", "blank"], ["camp", "camp"], ["drive", "none", { campaignId: `cmp236_${ORG}` }]]) {
    P[k] = await person(`d236_t${k}`, `Tess ${k[0].toUpperCase()}${k.slice(1)}`);
    await gift(tok, P[k], { amount: 86, date: day, fund_id: F[f], ...(extra || {}) });
    made[k] = (await until(() => draftsOf(P[k]), r => r.length))[0] || {};
  }
  const ends = { gen: ", which will go where it's needed most.", none: ".", blank: ".", camp: " to Summer Camp.", drive: " to Spring Drive." };
  for (const k of Object.keys(ends)) ok(`FIX-236 a new thank-you (${k}) ends its first sentence "${ends[k]}"`, thanks(made[k].body).includes(`gift of $86 on ${D}${ends[k]} `) && !inside(made[k].body), thanks(made[k].body));
  // Every sentence a draft can open with, saved with the fund's own name, a name it had then, or the name donors saw before it was cleared.
  const OPEN = [["Thank you for your gift of $86", " It is a real help, and we are grateful you thought of us."], ["Thank you for your first gift, $86", " Starting here, and this generously, means a great deal, and we would like you to see what it does."],
    ["Thank you for your monthly gift of $86", " Giving every month is the steadiest kind of help there is, and we notice it."], ["Thank you for finishing your pledge of $86", " It has been a while since we last heard from you, and it is good to have you back."],
    ["Thank you for your gift of $86", " We are honored that you chose to remember St. Anselm's rector this way."]];
  const waiting = async () => (await api("GET", "/agent/waiting", tok)).body.items || [];
  for (const [k, was] of [["none", ["4010 Zebra Restr", "4015 St. Wombat Rsv.", "Old Summer Camp"]], ["blank", ["4015 St. Wombat Rsv."]], ["gen", ["1000 Quokka Gen"]], ["camp", ["4020 Yak Restr", "St. Wombat Hall"]], ["drive", ["4010 Zebra Restr"]]]) {
    const bad = [];
    for (const old of was) for (const [open, after] of OPEN) {
      await q(`UPDATE thank_you_drafts SET body=$1 WHERE id=$2`, [`Dear Tess,\n\n${open} on ${D} to ${old}.${after}\n\nWith thanks,\nX`, made[k].id]);
      const want = `${open} on ${D}${k === "drive" ? "." : ends[k]}${after}`;
      const one = ((await api("GET", `/thank-yous?draft=${made[k].id}`, tok)).body.drafts || [])[0] || {}, many = ((await api("GET", "/thank-yous", tok)).body.drafts || []).find(x => x.id === made[k].id) || {};
      const queue = (await waiting()).find(x => x.id === made[k].id) || {};
      for (const [where, b] of [["one", one.body], ["list", many.body], ["queue", queue.body]]) if (thanks(b) !== want) bad.push([where, old, thanks(b)]);
    }
    ok(`FIX-236 a saved draft (${k}): alone, in the list and in Waiting for you, it reads as one written today`, !bad.length, bad.slice(0, 4));
  }
  for (const [label, body] of [["a campaign's", " to Spring Drive."], ["an event's", " to Lantern Walk."]]) {
    if (label === "an event's") await q(`UPDATE gifts SET event_id=$1, campaign_id=NULL WHERE org_id=$2 AND donor_id=$3`, [EV, ORG, P.drive]);
    await q(`UPDATE thank_you_drafts SET body=$1 WHERE id=$2`, [`Dear Tess,\n\nThank you for your gift of $86 on ${D}${body} It is a real help, and we are grateful you thought of us.`, made.drive.id]);
    const b = (((await api("GET", `/thank-yous?draft=${made.drive.id}`, tok)).body.drafts || [])[0] || {}).body;
    ok(`FIX-236 ${label} name in the same place stays`, thanks(b).includes(body), thanks(b));
  }
  // Two gifts on one day, and a merge, write the draft again.
  await gift(tok, P.none, { amount: 14, date: day, fund_id: F.none });
  const folded = await until(() => draftsOf(P.none), r => /\$14/.test((r[0] || {}).body));
  ok("FIX-236 two gifts to it on one day: one draft, no fund", folded.length === 1 && thanks(folded[0].body).includes(`and $14 on ${D}. Each one`), thanks((folded[0] || {}).body));
  const twin = await person("d236_twin", "Tess None");
  await gift(tok, twin, { amount: 20, date: day, fund_id: F.none }); await until(() => draftsOf(twin), r => r.length);
  const mg = await api("POST", "/data-health/merge", tok, { keptId: P.none, mergedId: twin });
  const joined = await until(() => draftsOf(P.none), r => r.length === 1 && /\$20/.test(r[0].body));
  ok("FIX-236 and after a merge: one draft for all three, no fund", mg.status < 300 && joined.length === 1 && /\$20/.test(joined[0].body) && !inside(joined[0].body), [mg.status, joined.map(x => thanks(x.body))]);

  // ── an email that uses {{fund}}, the receipt, the year-end statement ──
  const mail = async d => (await api("POST", "/templates/thanks_first/preview", tok, { donorId: d, subject: "Thank you", body: "Your gift to {{fund}}." })).body || {};
  const [mc, mn, mg2] = [await mail(P.camp), await mail(P.blank), await mail(P.gen)];
  ok("FIX-236 an email's {{fund}} is the name donors know", mc.body === "Your gift to Summer Camp." && !mc.missing.length, mc.body);
  ok("FIX-236 with no such name it stops and says fund is missing", [mn, mg2].every(m => m.missing.join() === "fund" && !inside(m.body)), [mn.body, mn.missing, mg2.body]);
  await api("PUT", "/templates/thanks_first", tok, { subject: "Thank you", body: "Your gift to {{fund}}." });
  const held = await api("POST", "/templates/thanks_first/draft", tok, { donorId: P.blank });
  ok("FIX-236 and no draft is made of it", held.status === 409 && held.body.error === "missing_fields" && held.body.missing.join() === "fund", held.body);
  const papers = [];
  for (const k of ["none", "camp"]) {
    await api("POST", `/gifts/${G[k][0]}/receipt`, tok, { send: false });
    await api("POST", `/donors/${who[k]}/year-end-statement`, tok, { year: Number(String(day).slice(0, 4)), send: false });
    for (const r of await q(`SELECT type, pdf_data, snapshot::text AS s FROM receipts WHERE org_id=$1 AND donor_id=$2 AND pdf_data IS NOT NULL`, [ORG, who[k]])) papers.push(`${r.type} ${(await pdfPages(Buffer.from(r.pdf_data, "base64"))).map(p => p.text).join(" ")} ${r.s}`);
  }
  ok("FIX-236 a receipt and a year-end statement name no fund", papers.length === 4 && papers.every(t => !inside(t)), papers.map(t => [t.slice(0, 60), inside(t)]));
  const { fundChangedWords } = require("../../server/give/fundChanged");
  const words = pub => fundChangedWords({ amount: 15, interval: "month", org: "Harbor Youth Example", fundId: "f", fundPublic: pub });
  ok("FIX-236 the email about a monthly gift's new fund names it, or says only that it supports a different part", words("Summer Camp") === "Your $15/month recurring gift to Harbor Youth Example now supports Summer Camp. Future charges will be designated there."
    && words("") === "Your $15/month recurring gift to Harbor Youth Example now supports a different part of its work. The amount and the day haven't changed.", [words("Summer Camp"), words("")]);
}

async function onPages({ ORG, slug, tok, insert, person, page, portal, day }) {
  const F = await funds(ORG);
  for (const [k, says] of [["camp", "Summer Camp"], ["none", ""], ["blank", ""], ["gen", ""]]) {
    const d = await person("fund" + k);
    await insert("gifts", { id: `g236_${k}`, org_id: ORG, donor_id: d, amount: 25, date: day, type: "cash", fund_id: F[k], created_by: ACT[0], created_by_name: ACT[1] });
    const p = await page(d), words = (p.rows[0] || {}).words || "", me = JSON.stringify(await portal(d));
    ok(`FIX-236 Your page, a gift to a fund ${says ? "donors know by name" : `with no name for donors (${k})`}: ${says || "the day and nothing after it"}`, p.rows.length === 1 && (says ? words.endsWith(` · ${says}`) : /\d{4}$/.test(words)) && !inside(p.text), words);
    ok("FIX-236 and the portal agrees", !inside(me) && /Summer Camp/.test(me) === !!says, inside(me));
    const token = crypto.randomBytes(12).toString("hex");
    await insert("recurring_proposals", { id: `rp236_${k}`, org_id: ORG, donor_id: d, kind: "create", proposed_amount: 25, proposed_interval: "month", proposed_fund_id: F[k], token_hash: crypto.createHash("sha256").update(token).digest("hex"),
      expires_at: new Date(testNow() + 864e5), created_by: ACT[0], created_by_name: ACT[1] });
    const h = await (await fetch(`${BASE}/recurring/proposal?token=${token}`)).text(), said = (/start a recurring gift of[\s\S]*?<\/p>/.exec(h) || [""])[0].split("<").map(x => x.slice(x.indexOf(">") + 1)).join("").replace(/\s+/g, " ");
    ok(`FIX-236 the invitation to give monthly${says ? " names it" : " names no fund"}`, said === `start a recurring gift of $25/month${says ? `, supporting ${says}` : ""}.` && !inside(h), said);
  }
  // split between two: the day and nothing after it, here and in the portal
  const s = await person("fundsplit");
  await insert("gifts", { id: "g236_split", org_id: ORG, donor_id: s, amount: 25, date: day, type: "cash", fund_id: F.camp, created_by: ACT[0], created_by_name: ACT[1] });
  for (const [f, amount] of [["camp", 15], ["none", 10]]) await insert("gift_fund_lines", { id: `l236_${f}`, org_id: ORG, gift_id: "g236_split", fund_id: F[f], amount, created_by: ACT[0], created_by_name: ACT[1] });
  const sp = await page(s), sw = (sp.rows[0] || {}).words || "", sme = JSON.stringify(await portal(s));
  ok("FIX-236 a gift split between two funds is put in neither, on Your page or in the portal", sp.rows.length === 1 && /\d{4}$/.test(sw) && !/Summer Camp/.test(sme) && !inside(sp.text + sme), sw);
  await q(`DELETE FROM gift_fund_lines WHERE org_id=$1`, [ORG]);
  await q(`DELETE FROM recurring_proposals WHERE org_id=$1`, [ORG]);
  await q(`DELETE FROM gifts WHERE org_id=$1 AND fund_id IS NOT NULL`, [ORG]);
  await q(`UPDATE orgs SET default_fund_id=NULL WHERE id=$1`, [ORG]);
  await q(`DELETE FROM fin_funds WHERE org_id=$1`, [ORG]);
}

// Acknowledgments marks what is ticked, so a gift whose letter wasn't printed is unticked. Run by fleet/W-1201-Thanks-01, whose
// organization has gifts waiting from more than one person, each with an address.
async function unprintedUnticked({ page, APP, tok, ORG }) {
  const T = id => `[data-testid="${id}"]`;
  await q(`UPDATE donors SET address='7 Fixture Row', city='Lexington', state='KY', zip='40508' WHERE org_id=$1`, [ORG]);
  const waiting = ((await api("GET", "/acknowledgments/backlog", tok)).body || {}).gifts || [], people = [...new Set(waiting.map(g => g.donorId))];
  for (const [i, pub] of ["Summer Camp", null].entries()) await q(`INSERT INTO fin_funds (id,org_id,name,public_name,restricted) VALUES ($1,$2,$3,$4,true)`, [`ff236_${i}_${ORG}`, ORG, `40${i}0 Zebra Restr`, pub]);
  await q(`UPDATE gifts SET fund_id = CASE WHEN donor_id=$2 THEN $3 ELSE $4 END WHERE org_id=$1`, [ORG, people[0], `ff236_1_${ORG}`, `ff236_0_${ORG}`]);
  const off = waiting.filter(g => g.donorId === people[0]).length, all = waiting.length;
  const tpl = (await api("POST", "/acknowledgments/templates", tok, { name: "Fund letter", body: "Dear {{salutation}},\n\nYour gift to {{fund}}.\n\n{{signer}}" })).body.id;
  const state = async () => ({ ticked: await page.locator(`${T("ack-view")} label input[type=checkbox]:checked`).count(), line: await page.locator(T("ack-unticked")).innerText({ timeout: 5000 }).catch(() => ""), says: await page.locator(T("ack-preview-list")).innerText({ timeout: 5000 }).catch(() => "") });
  const LINE = "1 letter wasn't printed, so its gifts aren't ticked.";
  for (const press of ["ack-preview", "ack-print"]) {
    await page.goto(`${APP}/app/fundraising?fr=acknowledgments`, { waitUntil: "domcontentloaded" });
    await page.locator(`${T("ack-template")} option[value="${tpl}"]`).waitFor({ state: "attached", timeout: 20000 });
    await page.selectOption(T("ack-template"), tpl);
    const before = await state0();
    await page.click(T(press)); await page.locator(T("ack-unticked")).waitFor({ timeout: 10000 }).catch(() => {}); await page.waitForTimeout(600);   // past the live re-read
    const s = await state();
    ok(`FIX-236 ${press === "ack-print" ? "Print letters" : "Preview"}: the gifts whose letter wasn't printed are unticked, and it says so`, people.length > 1 && before === all && s.ticked === all - off && s.line === LINE && s.says.includes(`(${WHY})`), { all, off, before, s });
  }
  // The look at which letters can be printed is lost: nothing is left ticked that wasn't printed, and it says so.
  const fresh = async () => { await page.goto(`${APP}/app/fundraising?fr=acknowledgments`, { waitUntil: "domcontentloaded" }); await page.locator(`${T("ack-template")} option[value="${tpl}"]`).waitFor({ state: "attached", timeout: 20000 }); await page.selectOption(T("ack-template"), tpl); };
  const LOOK = "**/acknowledgments/letters/preview", printed = [];
  await page.route("**/acknowledgments/letters/pdf", r => { printed.push(JSON.parse(r.request().postData()).giftIds); return r.continue(); });
  await fresh(); await page.route(LOOK, r => r.abort()); await page.click(T("ack-print")); await page.waitForTimeout(2500);
  const lost = { ticked: await state0(), says: await page.locator(`${T("ack-view")} [role=status]`).first().innerText({ timeout: 2000 }).catch(() => ""), printed: printed.length };
  ok("FIX-236 Print, and the look at which can be printed is lost: nothing is printed, and it says so", lost.printed === 0 && /[Nn]othing was printed/.test(lost.says), lost);
  await page.unroute(LOOK);
  // A colleague's gift arrives while it looks.
  await fresh(); await page.route(LOOK, async r => { const x = await r.fetch(); await new Promise(z => setTimeout(z, 3000)); await r.fulfill({ response: x }); });
  await page.click(T("ack-print")); await page.waitForTimeout(700);
  const made = await api("POST", `/donors/${people[1]}/gifts`, tok, { amount: 15, date: String(waiting[0].date).slice(0, 10), type: "cash", payment_method: "check", idempotencyKey: crypto.randomUUID() });
  const late = (made.body.gift || made.body).id;
  await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [`${T("ack-view")} label input[type=checkbox]`, all + 1], { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(4000);
  const busy = { ...(await state()), rows: await page.locator(`${T("ack-view")} label input[type=checkbox]`).count(), printed: printed.map(p => p.length), hasLate: printed.some(p => p.includes(late)) };
  ok("FIX-236 a gift typed by a colleague while it looks comes in unticked, and the ones not printed are unticked all the same", busy.rows === all + 1 && busy.ticked === all - off && busy.line === LINE && !busy.hasLate && busy.printed.join() === `${all - off}`, busy);
  await page.unroute(LOOK); await page.unroute("**/acknowledgments/letters/pdf");
  await api("DELETE", `/gifts/${late}`, tok); await fresh(); await page.click(T("ack-preview")); await page.locator(T("ack-unticked")).waitFor({ timeout: 10000 }).catch(() => {}); await page.waitForTimeout(600);
  const box = page.locator(`${T("ack-view")} label input[type=checkbox]:not(:checked)`).first();
  await box.click(); await page.waitForTimeout(200);
  ok("FIX-236 she can tick one again", await state0() === all - off + 1);
  await page.locator(`${T("ack-view")} label input[type=checkbox]:checked`).last().waitFor(); await page.click(T("ack-preview")); await page.locator(T("ack-unticked")).waitFor({ timeout: 10000 }).catch(() => {});
  await page.click(T("ack-mark")); await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [`${T("ack-view")} label input[type=checkbox]`, off], { timeout: 10000 }).catch(() => {}); await page.waitForTimeout(600);
  const left = ((await api("GET", "/acknowledgments/backlog", tok)).body || {}).gifts || [];
  ok("FIX-236 Mark as sent marks only the printed ones, and what is left stays unticked", left.length === off && left.every(g => g.donorId === people[0]) && await state0() === 0, { left: left.length, ticked: await state0() });
  async function state0() { return page.locator(`${T("ack-view")} label input[type=checkbox]:checked`).count(); }
}

module.exports = { inWords, onPages, unprintedUnticked };
