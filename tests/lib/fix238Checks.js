// tests/lib/fix238Checks.js · FIX-238. THE LETTER NAMED IN THE BOX IS THE LETTER THAT PRINTS.
//
// letterThatPrints(…)  the server's half, run by letters1-word-letters: for each state an organization can be in, the letter
//                      the list says a box starts on (`startId`) is the one in the preview, the PDF and the Word file, on
//                      Acknowledgments' routes and on Letters' routes. The words are read out of the files.
// letterBox(…)         the screens' half, run by fleet/W-1201-Thanks-01: what the box shows, what is sent, what Preview says.
//                      The fault lived between the two, so the server's half alone stays green on it.
"use strict";
const { ok, api, q } = require("../helpers");

const TAX = { name: "Year-end tax letter", body: "OUR OWN TAX LETTER\n\nDear {{salutation}},\n\nThe tax-deductible amount is {{deductible_amount}}.\n\n{{signer}}" };
const SPRING = { name: "Spring note", body: "OUR SPRING NOTE\n\nDear {{salutation}},\n\nYour {{gift_amount}} meant a lot.\n\n{{signer}}" };
const STANDARD = "Standard thank-you";
const which = t => /OUR OWN TAX LETTER/.test(t) ? TAX.name : /OUR SPRING NOTE/.test(t) ? SPRING.name : /hear that from us directly/.test(t) ? STANDARD : `something else: ${String(t).slice(0, 80)}`;

async function letterThatPrints({ tok, ORG, EV, gifts, download, pdfPages, docxText }) {
  const wipe = () => q(`DELETE FROM ack_letter_templates WHERE org_id=$1`, [ORG]);
  const make = async (t, isDefault) => (await api("POST", "/acknowledgments/templates", tok, { ...t, isDefault })).body.id;
  const list = async () => (await api("GET", "/acknowledgments/templates", tok)).body || {};
  const usualRows = async () => (await q(`SELECT name FROM ack_letter_templates WHERE org_id=$1 AND is_default ORDER BY name`, [ORG])).map(r => r.name);
  const words = async (path, body) => { const f = await download(path, tok, body); if (f.status !== 200) return `answered ${f.status}`; return which(/docx$/.test(path) ? (await docxText(f.buf)).text : (await pdfPages(f.buf)).map(p => p.text).join(" ")); };
  // What each way out gives for one choice. `undefined` is an older page that sends nothing.
  const outs = async templateId => {
    const pv = (await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: gifts, templateId })).body || {};
    const gv = (await api("POST", "/letters/giving/preview", tok, { eventId: EV, templateId })).body || {};
    return [which(((pv.letters || [])[0] || {}).text), (pv.template || {}).name, which(((gv.letters || [])[0] || {}).text), (gv.template || {}).name,
      await words("/acknowledgments/letters/pdf", { giftIds: gifts, templateId }), await words("/letters/giving/pdf", { eventId: EV, templateId }), await words("/letters/giving/docx", { eventId: EV, templateId })];
  };
  const starts = async (label, expected) => {
    const l = await list(), t = (l.templates || []).find(x => x.id && x.id === l.startId) || {};
    const named = await outs(l.startId), unnamed = await outs(undefined);
    ok(`FIX-238 ${label}: the box starts on "${expected}", and that is the preview, the PDF and the Word file`, t.name === expected && named.every(x => x === expected), { starts: t.name || null, named });
    ok(`FIX-238 ${label}: an older page that sends no choice gets the letter it shows first`, unnamed.every(x => x === expected) && ((l.templates || [])[0] || {}).name === expected, { first: ((l.templates || [])[0] || {}).name, unnamed });
    return l;
  };

  await wipe();
  await starts("no letter of its own", STANDARD);
  const tax = await make(TAX, false);
  const l1 = await starts("one letter of its own, not the usual one", STANDARD);
  ok("FIX-238 her only letter is in the list and can be chosen", (l1.templates || []).length === 2 && (await outs(tax)).every(x => x === TAX.name), (l1.templates || []).map(t => t.name));
  const spring = await make(SPRING, false);
  await starts("two letters, neither the usual one", STANDARD);

  const put = await api("PUT", `/acknowledgments/templates/${tax}`, tok, { isDefault: true });
  const kept = (await q(`SELECT name, body FROM ack_letter_templates WHERE id=$1`, [tax]))[0] || {};
  ok("FIX-238 choosing the usual letter changes which one it is, and no word of it", put.status === 200 && kept.name === TAX.name && kept.body === TAX.body && (await usualRows()).join() === TAX.name, { put, kept });
  await starts("a usual letter", TAX.name);
  ok("FIX-238 Steward's letter can still be chosen when there is a usual one", (await outs("standard")).every(x => x === STANDARD), await outs("standard"));
  await api("PUT", `/acknowledgments/templates/${spring}`, tok, { isDefault: true });
  await starts("the usual letter changed by somebody else", SPRING.name);
  ok("FIX-238 and a page that still names the old one gets the old one", (await outs(tax)).every(x => x === TAX.name));

  // Everybody presses at once: one usual letter, never two and never none. Making a new one counts too.
  const seen = [];
  for (let i = 0; i < 8; i++) {
    const a = await Promise.all([[tax, TAX], [spring, SPRING], [tax, TAX], [spring, SPRING]].map(([id, t]) => api("PUT", `/acknowledgments/templates/${id}`, tok, { ...t, isDefault: true })).concat(api("POST", "/acknowledgments/templates", tok, { name: `Extra ${i}`, body: SPRING.body, isDefault: true })));
    seen.push(`${a.filter(r => r.status < 300).length} saved, ${(await usualRows()).length} usual`);
  }
  ok("FIX-238 five people choosing at the same moment leave exactly one usual letter, every time", seen.every(s => s === "5 saved, 1 usual"), seen);
  await q(`DELETE FROM ack_letter_templates WHERE org_id=$1 AND name LIKE 'Extra %'`, [ORG]);

  // Deleting it, and what the answer says.
  await api("PUT", `/acknowledgments/templates/${tax}`, tok, { isDefault: true });
  await q(`UPDATE orgs SET subscription_status='trial_expired' WHERE id=$1`, [ORG]);
  const ro = await api("DELETE", `/acknowledgments/templates/${tax}`, tok);
  await q(`UPDATE orgs SET subscription_status='active' WHERE id=$1`, [ORG]);
  ok("FIX-238 a read-only account can't delete a letter", ro.status === 402 && (await usualRows()).join() === TAX.name, ro);
  const del = await api("DELETE", `/acknowledgments/templates/${tax}`, tok);
  ok("FIX-238 deleting the usual letter says Steward's is the usual one now", del.status === 200 && del.body.wasUsual === true && del.body.usual.id === "standard", del.body);
  ok("FIX-238 a page that still names the deleted letter is refused, and nothing prints in its place", (await outs(tax)).slice(4).every(x => x === "answered 404"), await outs(tax));
  await starts("the usual letter deleted", STANDARD);

  const OTHER = `${ORG}_other`;
  await q(`INSERT INTO orgs (id,name,org_slug) VALUES ($1,'Another Made-up Group',$1) ON CONFLICT (id) DO NOTHING`, [OTHER]);
  await q(`INSERT INTO ack_letter_templates (id,org_id,name,body,is_default,created_by,created_by_name) VALUES ('alt_f238_other',$1,$2,$3,true,'system:test/fix238','FIX-238 test') ON CONFLICT (id) DO NOTHING`, [OTHER, TAX.name, TAX.body]);
  const theirs = [await outs("alt_f238_other"), (await api("PUT", "/acknowledgments/templates/alt_f238_other", tok, { isDefault: true })).status, (await api("DELETE", "/acknowledgments/templates/alt_f238_other", tok)).status];
  ok("FIX-238 another organization's letter is never printed, chosen or deleted", theirs[0].slice(4).every(x => x === "answered 404") && theirs[1] === 404 && theirs[2] === 404 && !((await list()).templates || []).some(t => t.id === "alt_f238_other"), theirs);
  await q(`DELETE FROM ack_letter_templates WHERE org_id=$1`, [OTHER]);
  await q(`DELETE FROM orgs WHERE id=$1`, [OTHER]).catch(() => {});

  // The change log says which letter each download was.
  await q(`DELETE FROM ack_letter_templates WHERE org_id=$1 AND name <> $2`, [ORG, SPRING.name]);
  await download("/acknowledgments/letters/pdf", tok, { giftIds: gifts, templateId: spring });
  let log = {};
  for (let i = 0; i < 20 && log.entity_label !== SPRING.name; i++) { log = (await q(`SELECT entity_label, summary, record_count FROM fin_audit_log WHERE org_id=$1 AND request_path='/acknowledgments/letters/pdf' ORDER BY created_at DESC, id LIMIT 1`, [ORG]))[0] || {}; await new Promise(r => setTimeout(r, 100)); }
  ok("FIX-238 the change log names the letter, the file and how many", log.entity_label === SPRING.name && /thank-you-letters-.*\.pdf/.test(log.summary || "") && Number(log.record_count) === 2, log);
}

// `page` is signed in to an organization with a gift waiting, from a person with an address, on event EV, and no letter of its own.
async function letterBox({ page, APP, tok, EV }) {
  const T = id => `[data-testid="${id}"]`;
  const make = async t => (await api("POST", "/acknowledgments/templates", tok, { ...t, isDefault: false })).body.id;
  const text = s => page.locator(s).innerText({ timeout: 8000 }).catch(() => "");
  const shown = id => page.locator(T(id)).evaluate(e => e.options[e.selectedIndex] ? e.options[e.selectedIndex].text : "").catch(() => "");
  const sentBy = async (re, press) => { const [r] = await Promise.all([page.waitForRequest(x => re.test(x.url()) && x.method() === "POST", { timeout: 10000 }), press()]); await r.response(); return JSON.parse(r.postData()).templateId; };
  const ackPage = async () => { await page.goto(`${APP}/app/fundraising?fr=acknowledgments`, { waitUntil: "domcontentloaded" }); await page.waitForFunction(s => { const e = document.querySelector(s); return e && e.options.length > 0 && !e.nextElementSibling.disabled; }, T("ack-template"), { timeout: 20000 }).catch(() => {}); };
  const preview = async () => { const id = await sentBy(/\/acknowledgments\/letters\/preview/, () => page.click(T("ack-preview"))); const says = await text(T("ack-written-with")); return { id, says, words: which(await text(T("ack-preview-list"))) }; };
  const print = () => sentBy(/\/acknowledgments\/letters\/pdf/, () => page.click(T("ack-print")));

  const tax = await make(TAX);
  await ackPage();
  const box0 = await shown("ack-template"), p0 = await preview(), sent0 = await print();
  ok("FIX-238 Acknowledgments, her only letter not the usual one: the box, the preview, its line and what is sent are one letter",
    /^Standard thank-you \(Steward's letter\)$/.test(box0) && p0.words === STANDARD && p0.says === `Written with ${STANDARD}` && p0.id === "standard" && sent0 === "standard", { box0, p0, sent0 });
  ok("FIX-238 and a line says why it starts there", /None of your letters is set as the usual one, so this starts on Steward's\. Set yours in Communications, under Letters\./.test(await text(T("letters-none-usual"))), await text(T("ack-view")));
  await page.selectOption(T("ack-template"), { label: TAX.name }, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(150);
  ok("FIX-238 choosing another letter takes the old preview away", await page.locator(T("ack-preview-list")).count() === 0);
  const p1 = await preview(), sent1 = await print();
  ok("FIX-238 her letter chosen: the box, the preview, its line and what is sent are hers", (await shown("ack-template")) === TAX.name && p1.words === TAX.name && p1.says === `Written with ${TAX.name}` && p1.id === tax && sent1 === tax, { p1, sent1 });
  ok("FIX-238 the line after a download names the letter", /ready to print, written with Year-end tax letter\./.test(await text(T("ack-view"))), (await text(T("ack-view"))).match(/Downloaded[^\n]*/));

  // An answer that lands after she has moved on is dropped.
  let letGo = null; const held = new Promise(r => { letGo = r; });
  await page.route(/\/acknowledgments\/letters\/preview/, async route => { const r = await route.fetch(); await held; await route.fulfill({ response: r }).catch(() => {}); });
  await page.selectOption(T("ack-template"), "standard").catch(() => {});
  await page.click(T("ack-preview"));
  await page.selectOption(T("ack-template"), tax).catch(() => {});
  letGo(); await page.waitForTimeout(700);
  ok("FIX-238 a preview that arrives after she changed the box is not shown", await page.locator(T("ack-preview-list")).count() === 0);
  await page.unroute(/\/acknowledgments\/letters\/preview/);

  // Deleted by somebody else while the page is open, and she presses before the page has heard. It listens, so on a slow machine it
  // can hear first and turn Print off by itself (the other tab, below, covers that): its re-read of the list is held until she has pressed.
  let hear = null; const unheard = new Promise(r => { hear = r; });
  await page.route(/\/acknowledgments\/templates$/, async r => { await unheard; await r.continue().catch(() => {}); });
  await api("DELETE", `/acknowledgments/templates/${tax}`, tok);
  await page.click(T("ack-print"), { timeout: 10000 });
  await page.getByText("That letter was deleted. Choose another.").first().waitFor({ timeout: 10000 }).catch(() => {});
  hear(); await page.waitForTimeout(900);
  await page.unroute(/\/acknowledgments\/templates$/);
  const off = [await page.locator(T("ack-print")).isDisabled(), await page.locator(T("ack-preview")).isDisabled(), await page.locator(T("ack-labels")).isDisabled()];
  ok("FIX-238 a letter deleted meanwhile: it says so, nothing prints until she chooses, and labels still work", /That letter was deleted\. Choose another\./.test(await text(T("ack-view"))) && off.join() === "true,true,false" && (await shown("ack-template")) === "Choose a letter", { off, box: await shown("ack-template") });

  // Changed in another tab while this one stays open: the list follows, and the choice doesn't move by itself.
  const mine = await make(TAX), hers = await make(SPRING); await ackPage(); await page.selectOption(T("ack-template"), mine).catch(() => {});
  const other = await page.context().newPage();
  await other.goto(`${APP}/app/communications?subtab=letters`, { waitUntil: "domcontentloaded" });
  const row = name => other.locator(T("letters-templates")).getByRole("button", { name });
  await row(`Delete ${SPRING.name}`).click({ timeout: 20000 }).catch(() => {});
  const gone = id => page.waitForFunction(([s, v]) => ![...document.querySelector(s).options].some(o => o.value === v), [T("ack-template"), id], { timeout: 8000 }).then(() => true, () => false);
  const followed = await gone(hers), kept = await shown("ack-template");
  await row(`Delete ${TAX.name}`).click({ timeout: 8000 }).catch(() => {});
  const followed2 = await gone(mine);
  ok("FIX-238 letters deleted in another tab leave the box here, and it asks again only when hers is the one deleted", followed && followed2 && kept === TAX.name && (await shown("ack-template")) === "Choose a letter" && await page.locator(T("ack-print")).isDisabled(), { followed, followed2, kept, box: await shown("ack-template") });
  await other.close();

  // The letters can't be loaded, and an older server's answer.
  for (const [what, reply] of [["fail to load", { status: 500, body: "{}" }], ["come from an older server", { status: 200, contentType: "application/json", body: JSON.stringify({ templates: [{ id: "alt_x", name: TAX.name }] }) }]]) {
    await page.route(/\/acknowledgments\/templates$/, r => r.fulfill({ ...reply, headers: { "access-control-allow-origin": APP, "access-control-allow-credentials": "true" } }));
    await ackPage(); await page.locator(T("letters-not-loaded")).waitFor({ timeout: 15000 }).catch(() => {});
    ok(`FIX-238 when the letters ${what}, it says nothing can be printed yet and Print is off`, /Your letters couldn't be loaded, so nothing can be printed yet\. Reload the page\./.test(await text(T("letters-not-loaded"))) && await page.locator(T("ack-print")).isDisabled() && !(await page.locator(T("ack-mark")).isDisabled()));
    await page.unroute(/\/acknowledgments\/templates$/);
  }

  // Communications, Letters.
  const again = await make(TAX);
  await page.goto(`${APP}/app/communications?subtab=letters`, { waitUntil: "domcontentloaded" });
  await page.locator(`${T("letters-source")} option[value="${EV}"]`).waitFor({ state: "attached", timeout: 20000 });
  const pv0 = await sentBy(/\/letters\/giving\/preview/, () => page.selectOption(T("letters-source"), EV));
  const box2 = await shown("letters-template"), says2 = await text(T("letters-written-with"));
  const pdf0 = await sentBy(/\/letters\/giving\/pdf/, () => page.click(T("letters-pdf"))); await page.waitForTimeout(300);
  const word0 = await sentBy(/\/letters\/giving\/docx/, () => page.click(T("letters-docx")));
  ok("FIX-238 Letters: the box, the preview's line, the PDF and the Word file are one letter", /^Standard thank-you \(Steward's letter\)$/.test(box2) && says2 === `Written with ${STANDARD}` && [pv0, pdf0, word0].every(x => x === "standard"), { box2, says2, pv0, pdf0, word0 });
  await page.locator(T("letters-make-usual")).click({ timeout: 8000 }).catch(() => {});
  await page.waitForFunction(([s, n]) => (document.querySelector(s) || {}).innerText === `Written with ${n}`, [T("letters-written-with"), TAX.name], { timeout: 10000 }).catch(() => {});
  const pdf1 = await sentBy(/\/letters\/giving\/pdf/, () => page.click(T("letters-pdf")));
  ok("FIX-238 Make it the usual letter: it says so, and the box, the preview and the PDF move to it", /Year-end tax letter is your usual letter now\. It prints unless you choose another\./.test(await text(T("letters-templates"))) && (await shown("letters-template")) === TAX.name && pdf1 === again, { pdf1, box: await shown("letters-template") });
  await ackPage();
  ok("FIX-238 and Acknowledgments starts on it too", (await shown("ack-template")) === TAX.name && (await print()) === again, await shown("ack-template"));
  await page.goto(`${APP}/app/communications?subtab=letters`, { waitUntil: "domcontentloaded" });
  await page.locator(`button[aria-label="Delete ${TAX.name}"]`).waitFor({ timeout: 15000 });
  // The list answers as slowly as it does over a real network: her own delete's re-read is overtaken by the live one.
  await page.route(/\/acknowledgments\/templates$/, async r => { await new Promise(z => setTimeout(z, 300)); await r.continue().catch(() => {}); });
  await page.locator(`button[aria-label="Delete ${TAX.name}"]`).click();
  await page.waitForTimeout(1400);
  await page.unroute(/\/acknowledgments\/templates$/);
  ok("FIX-238 deleting the usual letter says Steward's is the usual one now, and the box shows it", /Deleted Year-end tax letter\. Steward's letter is the usual one now, until you choose another\./.test(await text(T("letters-templates"))) && /Steward's letter/.test(await shown("letters-template")), await text(T("letters-templates")));
}

module.exports = { letterThatPrints, letterBox };
