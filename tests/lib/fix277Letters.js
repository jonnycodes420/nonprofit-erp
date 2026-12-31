// tests/lib/fix277Letters.js · FIX-277, part 2. A LETTER OR RECEIPT NEVER PRINTS A FIELD NOBODY FILLED, HOWEVER IT IS SPELLED.
//
// inPrint(…)     the server's half, run by letters1-word-letters: the upload, the save, every way a letter prints, the Brand
//                kit's templates and the receipt. The words are read back out of the PDF and Word files.
// uploadPage(…)  the screen's half, run by fleet/W-1201-Thanks-01: Save is off until every place is chosen, then on.
//
// HOW IT GOES RED: on main (bef6fa66) the upload doesn't see {first name}, the save takes {child name}, and both print.
"use strict";
const d = require("docx");
const { ok, api, q } = require("../helpers");

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const BRACES = /[{}«»]|<<|>>|\*\||as_written/;
// Word splits a field wherever it likes: here "{first name}" is three pieces, the middle one bold.
async function wordFile(paragraphs) {
  const run = t => new d.TextRun(typeof t === "string" ? { text: t, size: 24 } : { size: 24, ...t });
  return (await d.Packer.toBuffer(new d.Document({ sections: [{ children: paragraphs.map(p => new d.Paragraph({ children: [].concat(p).map(run) })) }] }))).toString("base64");
}
const LETTER = [
  ["Dear {fir", { text: "st na", bold: true }, "me},"],
  "Your {{first_name}} and {first_name} and *|LNAME|* and {Donor’s Name} are one person.",
  ["Thank you for {{gift_", { text: "amount}}", italics: true }, " and what you did for {child name}."],
  "The flyer is with this letter [enclosed].",
  "{{signer}}",
];

// Braces round anything (the separate look, 2026-12-29): Word curls the quotes, and other systems put marks inside.
const ODD = ["{Gift Amount $}", "{$ Amount}", "{Amount: $}", "{Amount ($)}", "{1st Name}", "{2026 Total}", "{“First Name”}", "{*First Name*}", "{$first_name}", "${first_name}", "{first name + last name}",
  "{first\tname}", "{first\nname}", "{[x]}", "{ {first_name} }", "{Dear {{first_name}}}", "<<1st Name>>", "{" + "a".repeat(90) + "}"];
const shownAs = raw => raw.replace(/\s/g, " ");

async function inPrint({ tok, ORG, EV, gifts, download, pdfPages, docxText }) {
  const upload = async paras => (await api("POST", "/acknowledgments/templates/docx", tok, { file: await wordFile(paras) })).body || {};
  const save = (layout, fields, x = {}) => api("POST", "/acknowledgments/templates", tok, { name: "Camp letter", layout, fields, ...x });
  const said = r => String((r.body || {}).error || "");

  // ── the upload finds every field ──
  const up = await upload(LETTER), found = (up.candidates || []).filter(c => !c.token);
  const by = Object.fromEntries(found.map(c => [c.raw, c]));
  ok("FIX-277 the upload finds every field, one Word split in three pieces too, with the ones it knows already chosen",
    same(found.map(c => [c.raw, c.suggest]), [["{first name}", "first_name"], ["{first_name}", "first_name"], ["*|LNAME|*", "last_name"], ["{Donor’s Name}", "name"], ["{child name}", null], ["[enclosed]", null]]), up.candidates);
  ok("FIX-277 only square brackets can be printed as written", (by["[enclosed]"] || {}).asWritten === true && found.filter(c => c.asWritten).length === 1, found);
  const other = ((await upload(["{!Contact.FirstName} {{contact.last_name}} {{first_name|friend}} <<Donor First Name>> %%Donor Last Name%% {FNAME} {{gift2}} {organization.name}"])).candidates || []).map(c => [c.raw, c.token, c.suggest]);
  ok("FIX-277 the way other systems write a field is read too", same(other, [["{!Contact.FirstName}", false, "first_name"], ["{{contact.last_name}}", false, "last_name"], ["{{first_name|friend}}", false, "first_name"],
    ["<<Donor First Name>>", false, "first_name"], ["%%Donor Last Name%%", false, "last_name"], ["{FNAME}", false, "first_name"], ["{{gift2}}", false, null], ["{organization.name}", false, "org_name"]]), other);

  // ── the save waits ──
  const known = Object.fromEntries(found.filter(c => c.suggest).map(c => [c.raw, c.suggest]));
  const r1 = await save(up.layout, { ...known, "[enclosed]": "as_written" });
  ok("FIX-277 {child name} can't be saved with nothing chosen", r1.status === 400 && said(r1) === "Choose what goes in {child name} before you save.", r1);
  const r2 = await save(up.layout, undefined);
  ok("FIX-277 an older page that sends no choices is refused, and every place is named", r2.status === 400 && said(r2) === "Choose what goes in {first name}, {first_name}, *|LNAME|*, {Donor’s Name}, {child name} and [enclosed] before you save.", r2);
  const r3 = await save(up.layout, { ...known, "[enclosed]": "as_written", "{child name}": "as_written" });
  const r4 = await save({ ...up.layout, asWritten: ["{child name}", "[enclosed]"] }, known);
  ok("FIX-277 braces are never printed as written, and a layout can't say so for itself", r3.status === 400 && r4.status === 400 && said(r4) === "Choose what goes in {child name} and [enclosed] before you save.", { r3, r4 });
  const pv = await download("/acknowledgments/templates/docx/preview", tok, { layout: up.layout, fields: known });
  ok("FIX-277 the preview still shows while a place is undecided", pv.status === 200 && /\{child name\}/.test((await pdfPages(pv.buf))[0].text), pv.status);

  // ── and prints ──
  const r5 = await save(up.layout, { ...known, "{child name}": "event_name", "[enclosed]": "as_written" });
  const id = (r5.body || {}).id, outs = async (t, eventId = EV) => ({
    ackPdf: await download("/acknowledgments/letters/pdf", tok, { giftIds: gifts, templateId: t }), givePdf: await download("/letters/giving/pdf", tok, { eventId, templateId: t }),
    giveWord: await download("/letters/giving/docx", tok, { eventId, templateId: t }) });
  const words = async o => ({ ackPdf: (await pdfPages(o.ackPdf.buf)).map(p => p.text).join(" "), givePdf: (await pdfPages(o.givePdf.buf)).map(p => p.text).join(" "), giveWord: (await docxText(o.giveWord.buf)).text });
  const o1 = r5.status === 201 ? await outs(id) : {}, w1 = r5.status === 201 ? await words(o1) : {};
  ok("FIX-277 once each is chosen it saves, and the PDFs and the Word file print her name and [enclosed], with no field left",
    r5.status === 201 && Object.values(w1).every(t => /Dear\s+Ada\s*,/.test(t) && /Your Ada and Ada and Quillfeather and Ada Quillfeather are one person/.test(t.replace(/\s+/g, " ")) && /\[enclosed\]/.test(t) && /June Riverbend Gala/.test(t) && !BRACES.test(t)), { r5, w1 });
  const one = { ...up.layout, header: [], footer: [] }, para = text => ({ ...one, body: [{ type: "paragraph", runs: [{ text }] }] });
  const missed = [];
  for (const raw of ODD) {
    const [a, b] = raw.split("\n"), seen = ((await upload([b ? ["Dear " + a, { text: b + ", thank you.", break: 1 }] : `Dear ${raw}, thank you.`])).candidates || []).filter(c => !c.token);
    const r = await save(para(`Dear ${raw}, thank you.`), { "[x]": "as_written", [shownAs(raw)]: "as_written" });
    if (seen.length !== 1 || seen[0].raw !== shownAs(raw) || seen[0].asWritten || r.status !== 400 || said(r) !== `Choose what goes in ${shownAs(raw)} before you save.`) missed.push([raw, seen, r.status, said(r)]);
  }
  ok("FIX-277 braces round anything are one field to choose for, and can't be kept as written", !missed.length, missed);
  const odd = await save(para("Dear {“First Name”}, thank you for {Gift Amount $}. [{first name}] {}"), { "{“First Name”}": "first_name", "{Gift Amount $}": "name", "{first name}": "last_name" });
  const tOdd = odd.status === 201 ? (await words(await outs(odd.body.id))).ackPdf : "";
  ok("FIX-277 and once chosen they print filled", /Dear Ada\s*, thank you for Ada Quillfeather\s*\. \[Quillfeather\]/.test(tOdd.replace(/\s+/g, " ")), { odd, tOdd });
  // Two fields side by side: one replaced after the other would turn {{first_name}} into {{{first_name}}}.
  const both = await upload(["{first_name}{{first_name}} {last_name} [first_name] and enough words here."]);
  const r6 = await save(both.layout, { "{first_name}": "last_name", "{last_name}": "first_name", "[first_name]": "as_written" });
  const t6 = r6.status === 201 ? (await words(await outs(r6.body.id))).ackPdf : "";
  ok("FIX-277 every field is replaced in one pass", /QuillfeatherAda Ada \[first_name\] and enough/.test(t6), { r6, t6 });
  const long = await upload([["Dear {the first name of the person who ", { text: "gave this ", bold: true }, "wonderful gift},"], "Thank you for all of it."]);
  const rawLong = "{the first name of the person who gave this wonderful gift}", r7 = await save(long.layout, { [rawLong]: "first_name" });
  ok("FIX-277 a long field Word split is one field", r7.status === 201 && /Dear Ada\s*,/.test((await words(await outs(r7.body.id))).ackPdf), { found: long.candidates, r7 });

  // ── a letter saved before this ──
  const put = (key, body, layout) => q(`INSERT INTO ack_letter_templates (id,org_id,name,body,layout,created_by,created_by_name) VALUES ($1,$2,'Saved in November',$3,$4,'system:test/fix277','FIX-277 test')`, [key, ORG, body, layout && JSON.stringify(layout)]);
  const OLD = "Dear {first name},\n\nThank you for your gift, from all of us.\n\n{{signer}}";
  const lay = { page: { top: 72, bottom: 72, left: 72, right: 72, header: 36, footer: 36 }, header: [], footer: [], body: OLD.split("\n\n").map(text => ({ type: "paragraph", runs: [{ text }] })) };
  await put("alt_f277_typed", OLD, null); await put("alt_f277_word", OLD, lay);
  await put("alt_f277_sic", "Dear {{salutation}}, the flyer is with this letter [enclosed].", { ...lay, body: [{ type: "paragraph", runs: [{ text: "Dear {{salutation}}, the flyer is with this letter [enclosed]." }] }] });
  const still = raw => `This letter still has ${raw} in it, which would print as it is written. Upload the Word file again and choose what goes there.`;
  const marks = async () => (await q(`SELECT id, acknowledgement_sent_at, thanked_at, tax_letter_at FROM gifts WHERE org_id=$1 ORDER BY id`, [ORG]));
  await q(`UPDATE gifts SET acknowledgement_sent=false, acknowledgement_sent_at=NULL, thanked_at=NULL, tax_letter_at=NULL WHERE org_id=$1`, [ORG]);
  const m0 = await marks();
  for (const [t, raw] of [["alt_f277_typed", "{first name}"], ["alt_f277_word", "{first name}"], ["alt_f277_sic", "[enclosed]"]]) {
    const o = await outs(t), err = f => f.status === 400 ? JSON.parse(f.buf.toString()).error : `answered ${f.status}`;
    const all = [err(o.ackPdf), err(o.givePdf), err(o.giveWord), said(await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: gifts, templateId: t })),
      said(await api("POST", "/letters/giving/preview", tok, { eventId: EV, templateId: t })), said(await api("POST", "/letters/giving/mark", tok, { eventId: EV, templateId: t, thankYou: true }))];
    ok(`FIX-277 a letter saved with ${raw} (${t.slice(9)}) is refused by the previews, the PDFs, the Word file and Mark as sent`, all.every(x => x === still(raw)), all);
  }
  ok("FIX-277 and nothing was marked", same(m0, await marks()));
  await api("PUT", "/acknowledgments/templates/alt_f277_word", tok, { isDefault: true });
  const lab = await download("/acknowledgments/labels/pdf", tok, { giftIds: gifts }), std = await outs("standard");
  ok("FIX-277 labels still print, and so does Steward's own letter, while the usual one waits", lab.status === 200 && Object.values(std).every(f => f.status === 200), [lab.status, ...Object.values(std).map(f => f.status)]);
  const typed = await api("PUT", "/acknowledgments/templates/alt_f277_typed", tok, { name: "Saved in November", body: OLD });
  ok("FIX-277 a letter's words can't be saved again with {first name} in them", typed.status === 400 && said(typed) === "Choose what goes in {first name} before you save.", typed);
  await q(`DELETE FROM ack_letter_templates WHERE org_id=$1`, [ORG]);

  await templates({ tok, ORG, download, pdfPages });
  await receipts({ tok, ORG, download, pdfPages });
}

// Settings, Brand kit: the letters and one-person emails kept in message_templates.
async function templates({ tok, ORG, download, pdfPages }) {
  const WOULD = raw => `${raw} would reach people as it is written. Pick the field from the list.`;
  const put = (body, subject = "Thank you") => api("PUT", "/templates/thanks_first", tok, { subject, body });
  const said = r => (r.body || {}).sentence || "";
  const bad = [["Dear {first name},\n\nThank you.", "{first name}"], ["Dear {{First Name}},\n\nThank you.", "{{First Name}}"], ["Dear {{gift2}},\n\nThank you.", "{{gift2}}"], ["Dear [First Name],\n\nThank you.", "[First Name]"],
    ...["[Donor Name]", "[Name]", ...ODD].map(raw => [`Dear ${raw},\n\nThank you.`, shownAs(raw)])];
  for (const [body, raw] of bad) { const r = await put(body); ok(`FIX-277 a Brand kit letter can't be saved with ${raw}`, r.status === 400 && said(r) === WOULD(raw), r); }
  const subj = await put("Dear {{first_name}},\n\nThank you.", "For {first name}");
  ok("FIX-277 nor with one in its subject", subj.status === 400 && said(subj) === WOULD("{first name}"), subj);
  const fine = await put("Dear {{full_name}},\n\nThank you [sic] for {{ gift_amount }}, see [our site] and the flyer [enclosed]. [Add a line of your own]\n\n{{signature}}");
  ok("FIX-277 an honest one is saved", fine.status === 200, fine);
  const K = (await import("../../shared/brandKit.js")).TEMPLATE_KINDS, L = require("../../server/shared/templateLeft").leftInTemplate, own = [];
  for (const [kind, k] of Object.entries(K)) own.push(...(await L(k.subject, k.body)).map(x => [kind, x]));
  ok(`FIX-277 none of Steward's own ${Object.keys(K).length} are held`, Object.keys(K).length > 5 && Object.values(K).every(k => k.body) && !own.length, own);
  const print = () => download("/templates/thanks_first/letter.pdf", tok, { donorId: "d_lt1_ada" });
  const p0 = await print();
  await q(`UPDATE message_templates SET body=$2 WHERE org_id=$1 AND kind='thanks_first'`, [ORG, "Dear {first name},\n\nThank you."]);
  const p1 = await print(), dr = await api("POST", "/templates/thanks_first/draft", tok, { donorId: "d_lt1_ada" });
  const STILL = "This template still has {first name} in it. Open it, pick the field from the list, and save it.";
  ok("FIX-277 one saved earlier is used for neither a letter nor a draft", p0.status === 200 && p1.status === 409 && JSON.parse(p1.buf.toString()).sentence === STILL && dr.status === 409 && said(dr) === STILL, { p0: p0.status, p1: p1.status, dr });
  // The email editor saves the same words.
  const t = ((await api("POST", "/email-templates", tok, { starterKey: "person_thanks_monthly" })).body || {}).template || {};
  const blocks = JSON.parse(JSON.stringify(t.blocks || []).replace(/\{\{first_name\}\}/, "{first name}"));
  const e = await api("PUT", `/email-templates/${t.id}`, tok, { name: t.name, subject: t.subject, preheader: t.preheader, blocks });
  ok("FIX-277 nor can the same words be saved in the email editor", JSON.stringify(blocks).includes("{first name}") && e.status === 400 && said(e) === WOULD("{first name}"), { e, blocks });
}

async function receipts({ tok, ORG, download, pdfPages }) {
  const said = r => (r.body || {}).error || (r.body || {}).sentence || "";
  const patch = b => api("PATCH", `/orgs/${ORG}`, tok, b);
  const HAS = raw => `Your message has ${raw} in it, which would print as it is written. The fields it can use are {{donor_name}} and {{org_name}}.`;
  const saved = async () => (await q(`SELECT receipt_custom_message AS m, receipt_signature_title AS t FROM orgs WHERE id=$1`, [ORG]))[0];
  await q(`UPDATE orgs SET receipt_custom_message=NULL WHERE id=$1`, [ORG]);   // FIX-312's checks, run before, leave theirs
  for (const raw of ["{first name}", "{{first_name}}", "{{gift2}}", "[First Name]", "[Donor Name]", "[Name]", ...ODD]) {
    const r = await patch({ receiptCustomMessage: `Dear ${raw}, you make this work.` });
    ok(`FIX-277 a receipt's message can't be saved with ${raw}`, r.status === 400 && said(r) === HAS(shownAs(raw)) && (await saved()).m === null, r);
  }
  const GOOD = "Dear {{donor_name}}, {{org_name}} thanks you [really], see [our site].";
  const g = await patch({ receiptCustomMessage: GOOD });
  ok("FIX-277 an honest one is saved", g.status === 200 && (await saved()).m === GOOD && !((g.body || {}).receipt_message_left || []).length, g.status);

  let n = 0;
  const pdf = async path => { const r = await fetch(require("../helpers").BASE + path, { headers: { Authorization: "Bearer " + tok } }); return (await pdfPages(Buffer.from(await r.arrayBuffer()))).map(p => p.text).join(" "); };
  const issue = async () => {
    const id = `g_f277_${++n}`;
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,'d_lt1_ada',$3,$4,'cash','check','system:test/fix277','FIX-277 test')`, [id, ORG, 120 + n, require("../clock").dayOffset(-3)]);
    const r = await api("POST", `/gifts/${id}/receipt`, tok, { send: false });
    return { status: r.status, text: r.status === 201 ? await pdf(`/receipts/${r.body.id}/pdf`) : "", row: r.body };
  };
  const year = require("../clock").dayOffset(-3).slice(0, 4);
  const statement = async () => { const r = await api("POST", "/donors/d_lt1_ada/year-end-statement", tok, { year }); return { status: r.status, amount: (r.body || {}).amount, deductible: (r.body || {}).deductible_amount, text: r.status === 201 ? await pdf(`/receipts/${r.body.id}/pdf`) : JSON.stringify(r.body) }; };
  const r0 = await issue(), s0 = await statement();
  ok("FIX-277 its fields print", /Dear Ada Quillfeather, Riverbend Literacy Circle thanks you \[really\], see \[our site\]\.|Dear Ada, Riverbend Literacy Circle thanks you \[really\], see \[our site\]\./.test(r0.text) && /\$121\.00/.test(r0.text), r0);
  const BAD = "Dear {first name}, you make this work.";
  await q(`UPDATE orgs SET receipt_custom_message=$2, tax_language='No goods or services were provided.' WHERE id=$1`, [ORG, BAD]);
  const r1 = await issue(), s1 = await statement(), p1 = await pdf("/receipts/preview");
  ok("FIX-277 with a message saved earlier the receipt still goes, with its amount and tax words, and the message is left off", r1.status === 201 && /\$122\.00/.test(r1.text) && /No goods or services were provided\./.test(r1.text) && !/you make this work/.test(r1.text) && !BRACES.test(r1.text), r1);
  ok("FIX-277 the year-end statement too, and only the message differs", s1.status === 201 && Number(s1.amount) === Number(s0.amount) + 122 && !/you make this work/.test(s1.text) && !BRACES.test(s1.text) && /No goods or services were provided\./.test(s1.text), { s0, s1 });
  ok("FIX-277 the preview leaves it off as well", /\$250\.00/.test(p1) && !/you make this work/.test(p1), p1);
  const o = (await api("GET", "/org", tok)).body || {};
  ok("FIX-277 the settings page is told which words to fix", same(o.receipt_message_left, ["{first name}"]) && o.receipt_custom_message === BAD, o.receipt_message_left);
  const same1 = await patch({ receiptCustomMessage: BAD, receiptSignatureTitle: "Director" }), now = await saved();
  ok("FIX-277 an old message doesn't stop her saving something else on that page", same1.status === 200 && now.t === "Director" && now.m === BAD && same((same1.body || {}).receipt_message_left, ["{first name}"]), { same1: same1.status, now });

  const tax = await api("PUT", "/brand-kit", tok, { taxLanguage: "{org name} is tax exempt." });
  const kept = (await q(`SELECT tax_language AS t FROM orgs WHERE id=$1`, [ORG]))[0].t;
  ok("FIX-277 the Brand kit's tax sentence can't be saved with {org name}", tax.status === 400 && said(tax) === "Your tax sentence has {org name} in it, which would print as it is written. Write the words out." && kept === "No goods or services were provided.", tax);
  await q(`UPDATE orgs SET tax_language='{org name} is tax exempt.' WHERE id=$1`, [ORG]);
  const col = await api("PUT", "/brand-kit", tok, { statementYourYear: true, taxLanguage: "{org name} is tax exempt." }), r2 = await issue();
  ok("FIX-277 a tax sentence is never left off by itself", col.status === 200 && r2.status === 201 && /is tax exempt\./.test(r2.text), { col: col.status, r2 });
  await q(`UPDATE orgs SET tax_language=NULL, receipt_custom_message=NULL WHERE id=$1`, [ORG]);
}

// `page` is signed in, on an organization with a gift waiting from a person with an address.
async function uploadPage({ page, APP, tok, ORG }) {
  const T = id => `[data-testid="${id}"]`, text = s => page.locator(s).innerText({ timeout: 8000 }).catch(() => "");
  await page.goto(`${APP}/app/communications?subtab=letters`, { waitUntil: "domcontentloaded" });
  await page.click(T("letters-upload-open"), { timeout: 20000 });
  await page.setInputFiles(T("letters-upload-file"), { name: "camp-letter.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(await wordFile(["Dear {first name},", "Thank you for {child name}.", "The flyer is here [enclosed].", "{{signer}}"]), "base64") });
  await page.locator(T("letters-fields")).waitFor({ timeout: 20000 }).catch(() => {});
  const box = raw => page.getByLabel(`What goes in ${raw}`, { exact: true });
  const shown = raw => box(raw).evaluate(e => e.options[e.selectedIndex].text).catch(() => null), last = raw => box(raw).evaluate(e => e.options[e.options.length - 1].text).catch(() => null);
  const off = () => page.locator(T("letters-upload-save")).isDisabled(), waits = async () => (await page.locator(T("letters-undecided")).count()) ? text(T("letters-undecided")) : null;
  const a = { first: await shown("{first name}"), child: await shown("{child name}"), sq: await shown("[enclosed]"), childLast: await last("{child name}"), sqLast: await last("[enclosed]"), off: await off(), waits: await waits(), says: await text(T("letters-fields")) };
  ok("FIX-277 the upload page: the field it knows is chosen, the others ask, and only [enclosed] can print as written", /^First name/.test(a.first || "") && a.child === "Choose what goes here" && a.sq === "Choose what goes here" && a.sqLast === "Print it as I wrote it" && a.childLast !== a.sqLast
    && /Steward has no field by this name\. Choose one, or change it in Word and upload again\./.test(a.says) && /Steward could not tell what this is\. Choose a field, or print it as you wrote it\./.test(a.says) && !/Leave it as I wrote it/.test(a.says), a);
  ok("FIX-277 Save is off, and says what it waits for", a.off === true && a.waits === "Choose what goes in {child name} and [enclosed] before you save. They would print to donors as they are written.", a);
  await box("[enclosed]").selectOption({ label: "Print it as I wrote it" }).catch(() => {});
  const b = { off: await off(), waits: await waits() };
  ok("FIX-277 with one left it is still off", b.off === true && b.waits === "Choose what goes in {child name} before you save. It would print to donors as it is written.", b);
  await box("{child name}").selectOption("event_name").catch(() => {});
  await page.waitForFunction(s => !document.querySelector(s).disabled, T("letters-upload-save"), { timeout: 15000 }).catch(() => {});
  const c = { off: await off(), waits: await waits() };
  await page.click(T("letters-upload-save"), { timeout: 5000 }).catch(() => {});
  await page.locator(T("letters-upload")).waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  const [row] = await q(`SELECT body FROM ack_letter_templates WHERE org_id=$1 AND name='camp-letter'`, [ORG]);
  ok("FIX-277 once each is chosen Save is on, and the letter is saved", c.off === false && c.waits === null && !!row && row.body === "Dear {{first_name}},\nThank you for {{event_name}}.\nThe flyer is here [enclosed].\n{{signer}}", { c, row });

  // One saved before this: Print says why, and what to do.
  await q(`INSERT INTO ack_letter_templates (id,org_id,name,body,is_default,created_by,created_by_name) VALUES ('alt_f277_page',$1,'Saved in November','Dear {first name}, thank you for all of it.',false,'system:test/fix277','FIX-277 test')`, [ORG]);
  await page.goto(`${APP}/app/fundraising?fr=acknowledgments`, { waitUntil: "domcontentloaded" });
  await page.locator(`${T("ack-template")} option[value="alt_f277_page"]`).waitFor({ state: "attached", timeout: 20000 }).catch(() => {});
  await page.selectOption(T("ack-template"), "alt_f277_page").catch(() => {});
  const STILL = "This letter still has {first name} in it, which would print as it is written. Upload the Word file again and choose what goes there.";
  for (const press of ["ack-print", "ack-preview"]) {
    await page.click(T(press), { timeout: 8000 }).catch(() => {});
    await page.locator(T("ack-view")).getByText(STILL).waitFor({ timeout: 8000 }).catch(() => {});
    ok(`FIX-277 Acknowledgments, ${press.slice(4)}: it says why the letter doesn't print`, (await text(T("ack-view"))).includes(STILL), (await text(T("ack-view"))).slice(0, 400));
  }
  await page.goto(`${APP}/app/settings?section=receipts`, { waitUntil: "domcontentloaded" });
  await q(`UPDATE orgs SET receipt_custom_message='Dear {first name}, thank you.' WHERE id=$1`, [ORG]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(T("receipt-message-left")).waitFor({ timeout: 15000 }).catch(() => {});
  ok("FIX-277 the receipt settings say the message is left off", (await text(T("receipt-message-left"))) === "This message is left off your receipts until you fix {first name}.", await text(T("receipt-message-left")));
  await q(`UPDATE orgs SET receipt_custom_message=NULL WHERE id=$1`, [ORG]);
  await q(`DELETE FROM ack_letter_templates WHERE org_id=$1`, [ORG]);
}

module.exports = { inPrint, uploadPage, wordFile, LETTER };
