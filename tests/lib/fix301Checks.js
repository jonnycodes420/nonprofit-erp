// tests/lib/fix301Checks.js · FIX-301. A LETTER AND A THANK-YOU DRAFT NAME A GIFT OF STOCK OR GOODS AND NEVER ITS VALUE.
// Run by tests/numbers9-agree.test.js §7, on its own people. What was given is described as the receipt describes it
// (server/receipts/receiptParts.js); the figure staff typed for it is on no letter, no draft and no letters total.
//
// PROVEN ABLE TO FAIL, against main (c7ac52ac): "your 2 gifts ... deductible amount of these 2 gifts is $5,050.00", the shares
// alone "your gift of $5,000.00", the campaign's letters "3 gifts of $5,850.00", the drafts "$5,000" and "$800". And by plants:
//   · `given` left out in letterSet.js (the type is read and not used)   (the letters)
//   · `given` left out in helpers-2.js                                   (the stored drafts)
//   · `given` left out of factsFor in templates.js                       (the Brand kit letter)
//   · `given` left out of giftNow in thanks.js                           (a draft written before this build)
// The money letters are the control: word for word what main prints.
"use strict";
const EMPTY = "a gift of property here has no description; add one on the gift first";
const NOFIG = "a gift of property has no deductible amount to state; choose a letter without one";
const NO_VALUE = "Steward does not state a value for donated property. The donor determines its fair market value.";

async function check({ tok, ORG, run, today, api, q, ok, person, give, pdfText, base }) {
  console.log("\n§7 a gift of stock or goods is named on letters and drafts, and never valued (FIX-301)");
  const addDays = require("../../shared/numbers/orgTime").addDays, ACK = await import("../../shared/ackLetter.js");
  const home = { address: "4 Elm St", city: "Bath", state: "ME", zip: "04530" }, on = n => ACK.formatLetterDate(addDays(today, n));
  const who = name => person(name, home);
  const add = (id, n, body) => give(id, { date: addDays(today, n), confirmFarOutside: true, ...body });
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '60 days' WHERE org_id=$1`, [ORG]);   // on Steward for two months, so these gifts wait for a thank-you
  await q(`UPDATE orgs SET created_at = NOW() - INTERVAL '60 days', onboarded_at = NOW() - INTERVAL '60 days' WHERE id=$1`, [ORG]);
  const STOCK = { type: "stock", amount: 5000, property_description: "40 shares of ACME", stock_shares: 40, stock_ticker: "ACME", paymentMethod: "Stock" };
  const CANOE = { type: "in_kind", amount: 800, property_description: "A used canoe", paymentMethod: "In-kind" };
  const tpl = async body => { const r = await api("POST", "/acknowledgments/templates", tok, { name: `T ${Math.random()}`, body }); return r.body.id || r.body.template.id; };
  const TAX = await tpl("Dear {{salutation}},\n\nYour {{gift_word}} of {{gift_amount}}:\n{{gift_list}}\n\nDeductible: {{deductible_amount}}.");
  const PLAIN = await tpl("Dear {{salutation}},\n\nThank you for your {{gift_word}} of {{gift_amount}}.");
  const letter = async (giftIds, templateId) => { const r = await api("POST", "/acknowledgments/letters/preview", tok, { giftIds, templateId }); return { text: ((r.body.letters || [])[0] || {}).text || "", why: (r.body.skipped || []).map(s => s.why).join("|") }; };
  const is = (name, got, want) => ok(`§7 ${name}`, got === want, { got, want });

  const ada = await who("Ada Lanternwick"), a1 = await add(ada, -9, { amount: 50 }), a2 = await add(ada, -3, STOCK);
  is("$50 and stock in one letter: the shares by name, money totals only", (await letter([a1, a2], PLAIN)).text,
    `Dear Ada,\n\nThank you for your gifts of $50.00 and 40 shares of ACME.\n\nThis letter covers your 2 gifts:\n${on(-9)}: your gift of $50.00, all of it deductible: $50.00.\n${on(-3)}: your gift of 40 shares of ACME.\nIn money you gave $50.00, and the deductible amount of that is $50.00.\n${NO_VALUE}`);
  const t2 = (await letter([a1, a2], TAX)).text;
  ok("§7 a letter that lists each gift and the deductible amount: the shares on their line, $50.00 deductible", t2.includes(`${on(-3)}  40 shares of ACME`) && t2.includes("Deductible: $50.00.") && !/5,0[05]0/.test(t2), t2);

  const ben = await who("Ben Ortizal"), b1 = await add(ben, -3, STOCK);
  is("stock alone: nothing under it, no figure", (await letter([b1], PLAIN)).text, "Dear Ben,\n\nThank you for your gift of 40 shares of ACME.");
  const b = await letter([b1], TAX);
  ok("§7 a letter that states a deductible amount isn't printed for stock alone, and says why", b.text === "" && b.why === NOFIG, b);

  const cy = await who("Cy Dunnock"), c1 = await add(cy, -3, CANOE);
  is("goods, by their description", (await letter([c1], PLAIN)).text, "Dear Cy,\n\nThank you for your gift of property (A used canoe).");
  const c2 = await add(cy, -2, STOCK), two = (await letter([c1, c2], PLAIN)).text;
  is("two gifts of property and no money: no money line", two, `Dear Cy,\n\nThank you for your gifts of property (A used canoe) and 40 shares of ACME.\n\nThis letter covers your 2 gifts:\n${on(-3)}: your gift of property (A used canoe).\n${on(-2)}: your gift of 40 shares of ACME.\n${NO_VALUE}`);

  const dot = await who("Dot Emberly"), d1 = await add(dot, -3, { ...CANOE });
  await q(`UPDATE gifts SET property_description=NULL, notes=NULL WHERE id=$1`, [d1]);
  const d = await letter([d1], PLAIN);
  ok("§7 goods nobody described: not printed, and the reason says what to do", d.text === "" && d.why === EMPTY, d);

  const eve = await who("Eve Farrowdale"), e1 = await add(eve, -3, STOCK);
  await q(`UPDATE gifts SET quid_pro_quo_value=60, quid_pro_quo_desc='Dinner' WHERE id=$1`, [e1]);
  is("stock with a dinner: the dinner's value, no deductible figure", (await letter([e1], PLAIN)).text, `Dear Eve,\n\nThank you for your gift of 40 shares of ACME.\n\nYou received goods or services valued at $60.00.\n${NO_VALUE}`);

  // The rule the statement keeps: property that went back is not on it, and a part that did says so.
  const fay = await who("Fay Gullcrest"), f1 = await add(fay, -5, { amount: 25 }), f2 = await add(fay, -3, STOCK);
  await api("POST", `/gifts/${f2}/refund`, tok, { amount: 1000, reason: "Some shares went back" });
  const part = (await letter([f2], PLAIN)).text;
  ok("§7 stock partly returned: says so, with no figure", part.endsWith("40 shares of ACME.\n\nPart of it was returned.") && !/\$/.test(part), part);
  await api("POST", `/gifts/${f2}/refund`, tok, { amount: 4000, reason: "The rest went back" });
  const gone = await letter([f1, f2], PLAIN);
  ok("§7 stock all returned: the letter is the money's, and the list says it was left out", gone.text === "Dear Fay,\n\nThank you for your gift of $25.00." && /was returned/.test(gone.why), gone);

  // The control: money, an IRA gift and a gala seat print word for word what main printed.
  const gil = await who("Gil Harrowby"), g1 = await add(gil, -4, { amount: 200 }), g2 = await add(gil, -3, { amount: 500, paymentMethod: "IRA distribution" }), g3 = await add(gil, -2, { amount: 150 });
  await q(`UPDATE gifts SET quid_pro_quo_value=40, quid_pro_quo_desc='Dinner' WHERE id=$1`, [g3]);
  is("control: one money gift", (await letter([g1], TAX)).text, `Dear Gil,\n\nYour gift of $200.00:\n${on(-4)}  $200.00\n\nDeductible: $200.00.`);
  is("control: a gala seat", (await letter([g3], PLAIN)).text, "Dear Gil,\n\nThank you for your gift of $150.00.\n\nYou received goods or services valued at $40.00; the deductible amount is $110.00.");
  is("control: a money gift, one from an IRA and a seat together", (await letter([g1, g2, g3], PLAIN)).text, CONTROL(on));

  // Settings' own letters (Brand kit, "Thank you: first gift" and the rest) name the gift too.
  const brand = async (kind, donorId) => (await api("POST", `/templates/${kind}/preview`, tok, { donorId, subject: "Thank you", body: "For {{gift_amount}} on {{gift_date}}." })).body;
  const bk = await brand("thanks_first", ben), bm = await brand("thanks_first", gil), bd = await brand("thanks_first", dot);
  ok("§7 a Brand kit letter: the shares by name, money as before, and goods nobody described count as nothing on file",
    bk.body === `For 40 shares of ACME on ${on(-3)}.` && /^For \$200(\.00)? on /.test(bm.body) && (bd.missing || []).includes("gift_amount") && !/800/.test(bd.body), { bk: bk.body, bm: bm.body, bd });

  // A campaign's letters: the figures are money, the property is counted.
  const camp = (await api("POST", "/campaigns", tok, { name: `Boats ${run}` })).body, cid = camp.id || (camp.campaign || {}).id;
  await q(`UPDATE gifts SET campaign_id=$1 WHERE id = ANY($2)`, [cid, [a1, b1, c1]]);
  const pv = (await api("POST", "/letters/giving/preview", tok, { campaignId: cid, templateId: PLAIN })).body;
  ok("§7 a campaign's letters: $50.00 in money and 2 gifts of property, and $50.00 deductible", String(pv.sentence).includes("covering 3 gifts: $50.00 in money and 2 gifts of property. Gifts of property have no amount here.")
    && pv.total === 50 && pv.deductible === 50 && /\$50\.00 in all\./.test(pv.deductibleSentence), pv);
  const file = async kind => Buffer.from(await (await fetch(`${base}/letters/giving/${kind}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: JSON.stringify({ campaignId: cid, templateId: PLAIN }) })).arrayBuffer());
  const pdf = await pdfText(await file("pdf")), xml = await (await require("jszip").loadAsync(await file("docx"))).file("word/document.xml").async("string"), word = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)].map(m => m[1]).join("");
  for (const [what, t] of [["PDF", pdf], ["Word file", word]])
    ok(`§7 the ${what} names both gifts of property and prints no value for either`, t.includes("40 shares of ACME") && t.includes("property (A used canoe)") && t.includes("$50.00") && !/5,000|800/.test(t), t.slice(0, 500));

  // THE JOIN WITH FIX-312: a description in letters the PDF can't print is still a description. No PDF, the reason names the gift's
  // description, and the Word file and the email draft say it. Red when givenWords reads nonCash's printable words: "has no description".
  const TABLE = "שולחן עץ", oz = await who("Oz Quillfeather"), z1 = await add(oz, -3, { amount: 800, type: "in_kind", paymentMethod: "In-Kind", payment_method: "In-Kind", property_description: TABLE, propertyDescription: TABLE });
  const camp2 = (await api("POST", "/campaigns", tok, { name: `Chairs ${run}` })).body; await q(`UPDATE gifts SET campaign_id=$1 WHERE id=$2`, [camp2.id || (camp2.campaign || {}).id, z1]);
  const ask = JSON.stringify({ campaignId: camp2.id || (camp2.campaign || {}).id, templateId: PLAIN }), send = kind => fetch(`${base}/letters/giving/${kind}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: ask });
  const pz = (await api("POST", "/letters/giving/preview", tok, JSON.parse(ask))).body, zdoc = await send("docx").then(r => r.arrayBuffer()).then(b => require("jszip").loadAsync(Buffer.from(b))).then(z => z.file("word/document.xml").async("string")).catch(e => `no Word file: ${e.message}`), zpdf = await send("pdf");
  ok("§7 goods described in letters the PDF can't print: left out of it with that reason, and named in the Word file", !(pz.letters || []).length && /can't print the letters in a gift's description yet/.test(((pz.skipped || [])[0] || {}).why || "")
    && /Their letter is in the Word file/.test(pz.skipped[0].why) && zpdf.status >= 400 && zdoc.includes(`property (${TABLE})`) && !/800/.test(zdoc), { pz, s: zpdf.status, z: zdoc.slice(-900) });

  // The drafts, as she reads them and as they are stored.
  const drafts = async () => { const r = (await api("GET", "/thank-yous", tok)).body; return [...(r.drafts || []), ...((r.before || {}).drafts || [])]; };
  const waitFor = async (id, n = 80) => { for (let i = 0; i < n; i++) { const x = (await drafts()).find(t => t.donorId === id); if (x) return x; await new Promise(r => setTimeout(r, 250)); } return { body: "" }; };
  const body = async id => (await waitFor(id)).body, stored = async id => ((await q(`SELECT body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0] || {}).body || "";
  const says = async (what, id, words) => { const shown = await body(id), kept = await stored(id); ok(`§7 the draft for ${what}: "${words}", and no figure`, shown.includes(words) && kept.includes(words) && !/\$/.test(shown + kept), { shown, kept }); };
  const hal = await who("Hal Inkwell"); const h1 = await add(hal, -3, STOCK);
  await says("a first gift of stock", hal, `your first gift, 40 shares of ACME on ${on(-3)}`);
  await q(`UPDATE thank_you_drafts SET body=$2 WHERE gift_id=$1`, [h1, `Dear Hal,\n\nThank you for your first gift, $5,000 on ${on(-3)}. Starting here, and this generously, means a great deal, and we would like you to see what it does.`]);
  const old = await body(hal);
  ok("§7 a draft written before this build is read with the shares in place of the figure", old.includes(`your first gift, 40 shares of ACME on ${on(-3)}.`) && !/\$/.test(old), old);
  const ivy = await who("Ivy Jessop"); await add(ivy, -3, CANOE);
  await says("goods", ivy, `your first gift of property (A used canoe) on ${on(-3)}`);
  await says("goods described in letters the PDF can't print", oz, `your first gift of property (${TABLE}) on ${on(-3)}`);
  const jon = await who("Jon Kettlewell"), j1 = await add(jon, -3, CANOE); await waitFor(jon);
  await q(`UPDATE gifts SET property_description=NULL, notes=NULL WHERE id=$1`, [j1]);
  const bare = await body(jon);
  ok("§7 the draft for goods nobody described: the gift and its day, nothing else", bare.includes(`Thank you for your first gift on ${on(-3)}`) && !/\$|property|canoe/.test(bare), bare);
  const kit = await who("Kit Larkspur"); await add(kit, -3, { amount: 75 }); await waitFor(kit); await add(kit, -3, STOCK);
  let both = ""; for (let i = 0; i < 60 && !/ACME/.test(both); i++) { await new Promise(r => setTimeout(r, 250)); both = await body(kit); }
  ok("§7 the draft for money and stock on one day: both, and the money's amount alone", both.includes(`your gifts of $75 and 40 shares of ACME on ${on(-3)}`) && !/5,0/.test(both) && !/5,0/.test(await stored(kit)), both);
  for (const [name, last] of [["Lou Mapleton", STOCK], ["Moe Nettlefold", { amount: 1000 }]]) {
    const p = await who(name), pl = (await api("POST", `/donors/${p}/pledges`, tok, { amount: "6000", dueDate: addDays(today, 5) })).body, pledgeId = pl.id || (pl.pledge || {}).id;
    await add(p, -4, { ...(last === STOCK ? { amount: 1000 } : STOCK), pledgeId }); await add(p, -3, { ...last, pledgeId });
    let paid = ""; for (let i = 0; i < 60 && !/finishing/.test(paid); i++) { await new Promise(r => setTimeout(r, 250)); paid = ((await drafts()).find(t => t.donorId === p && /finishing/.test(t.body)) || {}).body || ""; }
    const words = last === STOCK ? "40 shares of ACME" : "$1,000";
    ok(`§7 the draft for a pledge paid partly in stock and finished with ${words}: that payment, never the pledge's figure`, paid.includes(`finishing your pledge with your gift of ${words} on ${on(-3)}`) && !/[56],000/.test(paid), paid);
  }
  // Every other place that shows or writes one: the list that waits for her, a returned part, a merge, an event's sponsors.
  await q(`UPDATE thank_you_drafts SET body=$2 WHERE gift_id=$1`, [h1, `Dear Hal,\n\nThank you for your gift of $5,000 on ${on(-3)}. It is a real help, and we are grateful you thought of us.`]);
  const waits = ((await api("GET", "/agent/waiting", tok)).body.items || []).find(i => i.kind === "thank_you" && i.donorId === hal) || {};
  ok("§7 what waits for her names the shares too", /your gift of 40 shares of ACME on /.test(waits.body || "") && !/\$/.test(waits.body), waits);
  const back = (await api("POST", `/gifts/${h1}/refund`, tok, { amount: 1000, reason: "Some shares went back" })).body, h = await waitFor(hal);
  ok("§7 part of the stock returned: the draft still names it, and the note beside it gives no figure", /40 shares of ACME/.test(h.body) && /^Part of this gift of property was returned on /.test(h.amountNote || "") && !/\$/.test(h.body + h.amountNote), { h, back });
  const m1 = await who("Nan Oakhurst"), m2 = await person("Nan Oakhurst", { ...home, email: `nan2-${run}@numbers9.invalid` });
  await add(m1, -5, STOCK); await add(m2, -4, { amount: 40 }); await waitFor(m1); await waitFor(m2);
  const mg = await api("POST", "/data-health/merge", tok, { keptId: m1, mergedId: m2 }), one = (await drafts()).filter(t => [m1, m2].includes(t.donorId));
  ok("§7 two records merged: one draft naming the $40 and the shares", mg.status < 300 && one.length === 1 && /your gifts of \$40 and 40 shares of ACME/.test(one[0].body) && /40 shares of ACME/.test(await stored(m1)) && !/5,0/.test(one[0].body + await stored(m1)), { s: mg.status, one: one.map(t => t.body) });
  const spon = await who("Oz Pemberly"), ev = `ev_f301_${run}`;
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Quay Supper','gala',$3)`, [ev, ORG, addDays(today, -3)]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,name,kind,price) VALUES ($1,$2,$3,'Harbor sponsor','sponsor',5000)`, [`lv_${run}`, ORG, ev]);
  await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,level_id,status) VALUES ($1,$2,$3,$4,'Oz Pemberly',$5,'attending')`, [`at_${run}`, ORG, ev, spon, `lv_${run}`]);
  await add(spon, -3, { ...STOCK, eventId: ev }); await waitFor(spon); await q(`DELETE FROM thank_you_drafts WHERE donor_id=$1`, [spon]);
  const st = await api("POST", `/events/${ev}/sponsor-thanks`, tok, {}), sb = await stored(spon);
  ok("§7 an event's sponsor who paid in stock: the shares, no figure", st.body.drafted === 1 && /your gift of 40 shares of ACME on /.test(sb) && !/\$/.test(sb), { st: st.body, sb });
  // THE WORDS TO SAY, THE WEEK'S NOTES, AND THE TOTALS (money review, round 1). Red on 43bbce8d: "your gift of $5,000 on ...",
  // "Your gift of $5,000 for", "$5,000 in all", "you have now given $5,000", "finishing your pledge of $6,000".
  const year = String(today).slice(0, 4), D = require("../../server/insights/insightsData"), pia = await who("Pia Quillfeather");
  await add(pia, -3, { amount: 20 }); await add(pia, -3, STOCK);
  const una = await who("Una Rushbrook");
  for (const [n, b] of [[-500, { amount: 200 }], [-450, { amount: 200 }], [-300, { amount: 300 }], [-60, STOCK]]) await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1`, [await add(una, n, b)]);
  const cards = (await D.computeFor(ORG, today)).cards, sayOf = (kind, id) => (((cards.find(c => c.kind === kind) || { items: [] }).items.find(i => i.ids.includes(id)) || {}).how || {}).say || "";
  ok("§7 Insights' thank-you, said to the donor: the shares alone, and $20 beside them", /thank you for your gift of 40 shares of ACME on /.test(sayOf("thank", ben)) && !/\$/.test(sayOf("thank", ben))
    && /your gifts of (?:\$20 and 40 shares of ACME|40 shares of ACME and \$20) on /.test(sayOf("thank", pia)) && !/5,0/.test(sayOf("thank", pia)), [sayOf("thank", ben), sayOf("thank", pia)]);
  ok("§7 Insights' thank-you for goods nobody described, and for money as before", /thank you for your gift on /.test(sayOf("thank", dot)) && !/\$|property/.test(sayOf("thank", dot)) && /your gift of \$150 on /.test(sayOf("thank", gil)), [sayOf("thank", dot), sayOf("thank", gil)]);
  ok("§7 a donor who gives more now, whose newest gift is stock: the shares", /^[^.]*thank you\. Your gift of 40 shares of ACME /.test(sayOf("upgraded", una)) && !/\$/.test(sayOf("upgraded", una)), sayOf("upgraded", una));
  const { owedFor } = require("../../shared/numbers/mayAsk"), { query } = require("../../db"), owed = await owedFor(query, ORG, [ben]);
  const now = require("../../server/insights/thankFirst").thankWords({ gifts: owed.get(ben).gifts, greet: "Hi Ben" });
  ok("§7 Home's own thank-you, made from the gifts that wait now: the shares; what staff read keeps the amount", /your gift of 40 shares of ACME on /.test(now.say) && !/\$/.test(now.say) && /\$5,000/.test(now.what), now);

  for (const [id, title] of [[ben, "Send thank-you note"], [una, "Write a card"], [gil, "Send thank-you note"]]) await api("POST", "/tasks", tok, { title, due: today, donorId: id });
  const notes = ((await api("GET", "/notes/this-week", tok)).body.people || []), line = id => (notes.find(p => p.id === id) || {}).firstLine || "";
  ok("§7 this week's notes: both first lines name the shares, and money reads as before", /thank you for your gift of 40 shares of ACME on /.test(line(ben)) && /your gift of 40 shares of ACME on .* is still making a difference here/.test(line(una))
    && !/\$/.test(line(ben) + line(una)) && /thank you for your gift of \$150 on /.test(line(gil)), [ben, una, gil].map(line));

  const totals = async (kind, id) => { const b = (await api("POST", `/templates/${kind}/preview`, tok, { donorId: id, subject: "T", body: "{{lifetime_total}} | {{year_total}}" })).body; return b.body; };
  await q(`UPDATE gifts SET date=$2 WHERE donor_id = ANY($1)`, [[pia, gil, hal, fay], `${year}-01-01`]);   // all in this year, whatever today is
  // The year-end letter speaks of the year its statement is for: until November, last year.
  await q(`UPDATE gifts SET date=$2 WHERE donor_id=$1`, [ben, `${require("../../shared/numbers/statementYear").defaultYear(today)}-01-01`]);
  is("totals for $20 and stock", await totals("thanks_renewal", pia), "$20 in money and 1 gift of property | $20 in money and 1 gift of property");
  is("totals for stock alone", await totals("year_end", ben), "1 gift of property | 1 gift of property");
  is("totals for money alone, as before", await totals("lapsed", gil), "$850 | $850");
  is("totals after part of the stock went back", await totals("lapsed", hal), "1 gift of property | 1 gift of property");
  is("totals after all of the stock went back: the money's", await totals("lapsed", fay), "$25 | $25");
  // A total from the old system that may count the shares: which part was money can't be told, so no letter says one.
  await q(`UPDATE donors SET imported_total=9000, imported_through=$2, imported_import_id='imp_f301' WHERE id=$1`, [pia, today]);
  const old9 = (await api("POST", "/templates/lapsed/preview", tok, { donorId: pia, subject: "T", body: "{{lifetime_total}}" })).body;
  ok("§7 a total from before Steward that may count the shares is not said", (old9.missing || []).includes("lifetime_total") && !/\d/.test(old9.body), old9);
  const T = (await api("GET", "/templates", tok)).body.templates.filter(t => ["year_end", "lapsed"].includes(t.kind));
  for (const t of T) await api("PUT", `/templates/${t.kind}`, tok, { subject: t.subject, body: t.body });
  const no = await api("POST", "/templates/lapsed/letter.pdf", tok, { donorId: pia });
  ok("§7 …and the letter's refusal says why", no.status === 409 && /may count a gift of property/.test((no.body || {}).sentence || ""), { s: no.status, b: no.body });
  await q(`UPDATE orgs SET receipt_address='12 Quay Street, Bath, ME 04530' WHERE id=$1`, [ORG]);
  const made = await api("POST", "/templates/year_end/draft", tok, { donorId: ben }), ml = (await api("GET", "/milestone-drafts", tok)).body, mail = ((Array.isArray(ml) ? ml : ml.drafts || []).find(x => x.id === made.body.draftId) || {}).body || "";
  ok("§7 the year-end email waiting for her: 1 gift of property in all, and no figure", made.status === 201 && /is attached: 1 gift of property in all\./.test(mail) && !/\$/.test(mail), { made, mail });

  // A letter printed from a Settings template: words the PDF can't print make no letter, and the reason says which words.
  const paper = async id => { const r = await fetch(`${base}/templates/thanks_first/letter.pdf`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: JSON.stringify({ donorId: id }) }); return { s: r.status, why: r.status === 200 ? "" : (await r.json().catch(() => ({}))).sentence || "" }; };
  const tf = (await api("GET", "/templates", tok)).body.templates.find(t => t.kind === "thanks_first"); await api("PUT", "/templates/thanks_first", tok, { subject: tf.subject, body: tf.body });
  const odd = await who("Sora Cohenfeld"); await add(odd, -3, { amount: 60 }); await q(`UPDATE donors SET name='שרה כהן' WHERE id=$1`, [odd]);
  const paid = await paper(ivy), table = await paper(oz), spelled = await paper(odd);
  ok("§7 a letter printed from a Settings template: refused for goods, or a name, in letters the PDF can't print, with the reason; made for a used canoe", paid.s === 200 && table.s === 409 && /letters in a gift's description yet\. Change the Description of property on the gift/.test(table.why)
    && spelled.s === 409 && /letters in this name yet/.test(spelled.why), { paid, table, spelled });

  // A waiting draft from an older version, for a pledge finished in stock, and for one finished in money after stock.
  for (const name of ["Lou Mapleton", "Moe Nettlefold"]) {
    const [t] = await q(`SELECT t.id, t.gift_id FROM thank_you_drafts t JOIN donors d ON d.id=t.donor_id WHERE d.org_id=$1 AND d.name=$2 AND t.body LIKE '%finishing%'`, [ORG, name]);
    await q(`UPDATE thank_you_drafts SET body=$2 WHERE id=$1`, [t.id, `Dear friend,\n\nThank you for finishing your pledge of $6,000 on ${on(-3)}. It is a real help, and we are grateful you thought of us.`]);
    const shown = ((await drafts()).find(x => x.id === t.id) || {}).body || "", waiting = ((await api("GET", "/agent/waiting", tok)).body.items || []).filter(i => i.kind === "thank_you").map(i => i.body).find(b => /finishing/.test(b || "") && (b.includes("ACME") === (name === "Lou Mapleton"))) || "";
    const want = `finishing your pledge with your gift of ${name === "Lou Mapleton" ? "40 shares of ACME" : "$1,000"} on ${on(-3)}`;
    ok(`§7 an older draft for a finished pledge paid partly in stock (${name}): its last payment, in both lists`, shown.includes(want) && waiting.includes(want) && !/6,000/.test(shown + waiting), { shown, waiting });
  }
  // THE JOIN WITH FIX-279: an email draft keeps keys for its gift and its totals. Red on the plain merge: "Your gift of $5,000 means
  // you have now given $5,020".
  await joined();
  // The dates and old totals above were set in SQL, so the stored totals are made again: the after-battery check reads every person's.
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(q, ORG, (await q(`SELECT id FROM donors WHERE org_id=$1`, [ORG])).map(d => d.id));
  async function joined() {
  const tr = (await api("GET", "/templates", tok)).body.templates.find(t => t.kind === "thanks_renewal");
  await api("PUT", "/templates/thanks_renewal", tok, { subject: tr.subject, body: tr.body });
  const mails = async () => { const r = (await api("GET", "/milestone-drafts", tok)).body; return Array.isArray(r) ? r : r.drafts || []; };
  const read = async id => ((await mails()).find(x => x.id === id) || {}).body || "", kept = async id => (await q(`SELECT body FROM milestone_drafts WHERE id=$1`, [id]))[0].body;
  const put = (id, body) => api("PUT", `/gifts/${id}`, tok, { amount: 5000, date: addDays(today, -3), ...body });
  const ren = await who("Ren Saltway"); await add(ren, -5, { amount: 20 }); const r1 = await add(ren, -3, STOCK);
  const rd = (await api("POST", "/templates/thanks_renewal/draft", tok, { donorId: ren })).body.draftId, STOCKED = "Your gift of 40 shares of ACME means you have now given $20 in money and 1 gift of property to ", CASHED = "Your gift of $5,000 means you have now given $5,020 to ";
  let seen = await read(rd);
  ok("§7 an email draft from Settings: the shares, and the total in money and property", seen.includes(STOCKED) && !/5,0/.test(seen + await kept(rd)), seen);
  await put(r1, { type: "check", paymentMethod: "Check", payment_method: "Check" }); seen = await read(rd);
  ok("§7 …the gift corrected to a check while it waits: the amounts", seen.includes(CASHED), seen);
  await put(r1, { type: "stock", paymentMethod: "Stock", payment_method: "Stock" }); seen = await read(rd);
  ok("§7 …and back to stock: the shares again", seen.includes(STOCKED) && !/5,0/.test(seen), seen);
  // Her edit: her own sentence stays as typed, whatever the gift becomes; the ones she left alone still follow it.
  const HERS = "Your broker told us $5,000 in total.", ed = await api("PUT", `/milestone-drafts/${rd}`, tok, { subject: "Thank you", body: `${seen}\n\n${HERS}`, opened: { subject: "Thank you", body: seen } });
  const e1 = await read(rd); await put(r1, { type: "check", paymentMethod: "Check", payment_method: "Check" }); const e2 = await read(rd); await put(r1, { type: "stock", paymentMethod: "Stock", payment_method: "Stock" }); const e3 = await read(rd);
  ok("§7 …after her edit: her sentence is never read again, and Steward's still follow the gift both ways", ed.status < 300 && [e1, e2, e3].every(w => w.includes(HERS)) && e1.includes(STOCKED) && e2.includes(CASHED) && e3.includes(STOCKED), { s: ed.status, e1, e2, e3 });
  // Opened while the gift was a check, and saved after it was corrected to stock: the words she left alone read as the gift is now.
  await put(r1, { type: "check", paymentMethod: "Check", payment_method: "Check" }); const open1 = await read(rd); await put(r1, { type: "stock", paymentMethod: "Stock", payment_method: "Stock" });
  await api("PUT", `/milestone-drafts/${rd}`, tok, { subject: "Thank you", body: `${open1} Warmly.`, opened: { subject: "Thank you", body: open1 } }); seen = await read(rd);
  ok("§7 …an edit saved after the gift was corrected under it", seen.includes(STOCKED) && seen.includes("Warmly."), seen);
  await q(`UPDATE gifts SET property_description=NULL, notes=NULL, stock_shares=NULL, stock_ticker=NULL, type='in_kind' WHERE id=$1`, [r1]); seen = await read(rd);
  const refused = await api("POST", `/milestone-drafts/${rd}/send`, tok, {});
  ok("§7 …goods nobody described: a blank she must fill, and Send refuses it", /Your gift of \[gift amount\] means you have now given \$20 in money and 1 gift of property/.test(seen) && refused.status === 409 && /\[gift amount\]/.test((refused.body || {}).error || ""), { seen, r: refused.body });
  await q(`UPDATE gifts SET property_description='A used canoe' WHERE id=$1`, [r1]);
  await q(`UPDATE donors SET imported_total=9000, imported_through=$2, imported_import_id='imp_f301' WHERE id=$1`, [ren, today]); seen = await read(rd);
  const refused2 = await api("POST", `/milestone-drafts/${rd}/send`, tok, {});
  ok("§7 …a total that may count the property from before Steward: a blank, and Send refuses it", /gift of property \(A used canoe\) means you have now given \[gift amount\] to /.test(seen) && refused2.status === 409, { seen, r: refused2.body });
  // Steward's own milestone, with its key and as an older version stored it.
  const sol = await who("Sol Tidewell"); await add(sol, -5, { amount: 20 }); await add(sol, -4, { amount: 55 }); await add(sol, -3, STOCK);
  const FC = require("../../server/drafts/figureCheck");
  for (const [k, words, rule] of [["key", "{{total_giving}}", 1], ["old", "$5,075", null]]) {
    const id = `md_f301${k}_${run}`;
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,words_rule) VALUES ($1,$2,$3,$4,'Thank you',$5,'pending_review',$6)`, [id, ORG, sol, `total_${k}`, `Dear Sol,\n\nYou have now given ${words}.`, rule]);
    const w = await read(id);
    ok(`§7 Steward's own milestone (${k}): the total in money and property, and the check at Send agrees`, w.includes("You have now given $75 in money and 1 gift of property.") && !(await FC.staleFigures(ORG, { donor_id: sol, subject: "", body: w })).length
      && (await FC.staleFigures(ORG, { donor_id: sol, subject: "", body: "You have now given $4,000." })).length === 1, w);
  }
  }
}
const CONTROL = on => `Dear Gil,\n\nThank you for your gifts of $850.00.\n\nThis letter covers your 3 gifts:\n${on(-4)}: your gift of $200.00, all of it deductible: $200.00.\n${on(-3)}: your gift of $500.00, which came straight from an IRA, so we haven't counted it as tax-deductible.\n${on(-2)}: your gift of $150.00. You received goods or services valued at $40.00; the deductible amount is $110.00.\nIn all you gave $850.00, and the deductible amount of these 3 gifts is $310.00.`;
module.exports = { check };
