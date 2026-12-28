// tests/fix103-saved-gift.test.js: FIX-103's one new suite. SAVING A GIFT SAYS SO, AND NEVER OFFERS A LETTER IT MUST NOT.
//
// Guards donor data: the message a saved gift shows offers "Read the thank-you" only when the server says a letter she may
// send is ready, so never for someone marked do not contact or deceased.
//
//   §1 WHAT THE SERVER SAYS (GET /thank-yous/for-gifts), each case, and the exact words made from it.
//   §2 ONLY HER OWN ORGANIZATION'S GIFTS, and the read writes nothing.
//   §3 THE SCREEN. Donors: the message, the letter over the same page, closed again, only the "opened" mark written; then I
//      sent it and its Undo, one message at a time. The draft's job held back: "is being written" becomes the button.
//      Do not contact: no letter, Open the gift. Save and add another, left with Escape: the count.
//   §4 THE OTHER THREE PLACES (an event's page, a grant payment, the Giving tab) each say it once.
//   §5 No mail reached the sink at any step.
//
// RED ON MAIN: §1's read is a 404 and §3 finds no message. HOW IT GOES RED (the planted defect: "ready" for someone marked do
// not contact): take the mark out of `letter` in lettersFor, of UNSENT and of draftStates (shared/numbers/thankBacklog.js): "§1 a letter
// written before the mark is not offered either" goes red. (No letter is written after it, so the other case stays honest.)
// FIX103_SHOTS=<folder> keeps a picture of each step.
"use strict";
const fs = require("fs"), path = require("path"), http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilToday, civilPlusDays, browserLegOrSkip, SINK_PORT } = require("./helpers");
const { DIST } = require("./lib/dist");
const ORG = "org_fix103", OTHER = "org_fix103b", PASSWORD = "fixonehundredthree1", EMAIL = "fix103@test.local";
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const HOLD = "fix103_hold_draft";

let mails = 0;
const sink = http.createServer((req, res) => { if (/\/emails/.test(req.url || "") && req.method === "POST") mails++; req.resume(); req.on("end", () => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"id":"re_sink"}'); }); });

async function wipe(org) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}
async function freshOrg(org, name, email) {
  await wipe(org);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,onboarded_at,created_at) VALUES ($1,$2,$1,1,'active','team','America/New_York',NOW() - INTERVAL '400 days',NOW() - INTERVAL '400 days')`, [org, name]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Tester','admin')`, ["u_" + org, org, email, bcrypt.hashSync(PASSWORD, 4)]);
  await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ($1,$2,'General Operating')`, ["f_" + org, org]);
  await q(`UPDATE orgs SET default_fund_id=$1 WHERE id=$2`, ["f_" + org, org]);
  await q(`UPDATE orgs SET receipt_signature_name='Dana Reyes', receipt_signature_title='Director' WHERE id=$1`, [org]);   // the Brand kit's signer, or I sent it waits
  // the first person on file sets the day the org started (stewardStart.js)
  await q(`INSERT INTO donors (id,org_id,name,kind,created_at) VALUES ($1,$2,'Ada Firstly','person',NOW() - INTERVAL '390 days')`, ["d_" + org, org]);
  return login(email, PASSWORD);
}
// The draft's job waits an hour while this is on, for this organization only: "is being written" held in place.
async function holdDrafts(on) {
  await q(`DROP TRIGGER IF EXISTS ${HOLD} ON job_queue`);
  if (!on) return q(`DROP FUNCTION IF EXISTS ${HOLD}()`);
  await q(`CREATE OR REPLACE FUNCTION ${HOLD}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN NEW.run_after := NOW() + INTERVAL '1 hour'; RETURN NEW; END $f$`);
  await q(`CREATE TRIGGER ${HOLD} BEFORE INSERT ON job_queue FOR EACH ROW WHEN (NEW.org_id = '${ORG}' AND NEW.name = 'handler:thankYouDraft') EXECUTE FUNCTION ${HOLD}()`);
}

(async () => {
  const deadline = setTimeout(() => { console.error("fix103: past its 200 s deadline"); process.exit(1); }, 200000);
  await new Promise(r => { sink.once("error", () => r()); sink.listen(SINK_PORT, r); });
  await holdDrafts(false);
  const tok = await freshOrg(ORG, "Saved Gift Fixture", EMAIL), today = civilToday();
  const { savedGiftWords, dayName } = await import("../shared/savedGiftWords.js");
  const daysTo = d => Math.round((Date.parse(today) - Date.parse(d)) / 86400000);
  const how = { daysAgo: daysTo, usd: n => "$" + Number(n).toLocaleString("en-US") };
  const person = async (name, extra = {}) => { const r = await api("POST", "/donors", tok, { name, forceCreate: true, ...extra }); return r.body.id || (r.body.donor || {}).id; };
  const gift = async (id, amount, extra = {}) => { const r = await api("POST", `/donors/${id}/gifts`, tok, { amount, date: today, type: "cash", payment_method: "Check", fund_id: "f_" + ORG, ...extra }); return r.body.gift || (console.log("  gift refused", r.status, r.body), {}); };
  const ask = async (ids, t = tok) => api("GET", `/thank-yous/for-gifts?ids=${ids.join(",")}`, t);
  const says = async list => { const r = await ask(list.flatMap(s => s.giftIds)); return { ...savedGiftWords(list, new Map(((r.body && r.body.gifts) || []).map(g => [g.giftId, g])), how), status: r.status, got: r.body && r.body.gifts }; };
  const one = async (name, id, g) => says([{ giftIds: [g.id], name, cents: Math.round(g.amount * 100) }]);

  // ── §1 EACH CASE, IN ITS EXACT WORDS ────────────────────────────────────
  const ansel = await person("Ansel Pendlebury", { email: "ansel@fix103.test" });
  const g1 = await gift(ansel, 250);
  let s = await one("Ansel Pendlebury", ansel, g1);
  ok("§1 ready: \"Saved $250 from Ansel Pendlebury.\" and Read the thank-you", s.text === "Saved $250 from Ansel Pendlebury." && s.button === "letter" && !!s.draftId, s);
  s = await one("Ansel Pendlebury", ansel, await gift(ansel, 25));
  ok("§1 a second gift that day: one thank-you covers both of today's gifts", s.text === "Saved $25 from Ansel Pendlebury. One thank-you covers both of today's gifts." && s.button === "letter", s);
  s = await one("Ansel Pendlebury", ansel, await gift(ansel, 30));
  ok("§1 a third: all 3 of today's gifts", s.text === "Saved $30 from Ansel Pendlebury. One thank-you covers all 3 of today's gifts.", s);
  const back = civilPlusDays(-7), past = await person("Bertrand Lisle");
  await gift(past, 40, { date: back }); s = await one("Bertrand Lisle", past, await gift(past, 60, { date: back }));
  ok("§1 two on another day: both gifts from that day", s.text === `Saved $60 from Bertrand Lisle. One thank-you covers both gifts from ${dayName(back)}.`, s);

  const dnc = await person("Dorotea Wexford", { doNotContact: true });
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [dnc]);
  s = await one("Dorotea Wexford", dnc, await gift(dnc, 250));
  ok("§1 do not contact: no thank-you, and why; Open the gift", s.text === "Saved $250 from Dorotea Wexford. Marked do not contact, so no thank-you was written." && s.button === "gift" && !s.draftId, s);
  const late = await person("Odell Nightjar"), g2 = await gift(late, 60);
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [late]);
  s = await one("Odell Nightjar", late, g2);
  ok("§1 a letter written before the mark is not offered either", (await q(`SELECT 1 FROM thank_you_drafts WHERE gift_id=$1`, [g2.id])).length === 1 && s.button === "gift" && !s.draftId && /do not contact/.test(s.text), s);
  await q(`UPDATE donors SET do_not_contact=false, deceased=true WHERE id=$1`, [late]);
  s = await one("Odell Nightjar", late, g2);
  ok("§1 deceased: not offered, though a letter had been written", s.text === "Saved $60 from Odell Nightjar. Marked deceased, so no thank-you was written." && s.button === "gift" && !s.draftId, s);

  const soon = civilPlusDays(7);
  s = await one("Ansel Pendlebury", ansel, await gift(ansel, 250, { date: soon }));
  ok("§1 dated after today: written that day", s.text === `Saved $250 from Ansel Pendlebury, dated ${dayName(soon)}. The thank-you will be written that day.` && s.button === "gift", s);
  const anon = await person("Anonymous friend"); await q(`UPDATE donors SET kind='anonymous' WHERE id=$1`, [anon]);
  s = await one("Anonymous friend", anon, await gift(anon, 50));
  ok("§1 any other reason: only that it is saved, and Open the gift", s.text === "Saved $50 from Anonymous friend." && s.button === "gift", s);
  s = await one("Anonymous friend", anon, await gift(anon, 50, { date: soon }));
  ok("§1 … nor is a letter promised for the day of a gift nobody will be thanked for", s.text === "Saved $50 from Anonymous friend." && s.button === "gift", s);
  const pl = await person("Imogen Tarrant"), pledge = await api("POST", `/donors/${pl}/pledges`, tok, { amount: "240", dueDate: civilPlusDays(5), frequency: "monthly", installmentCount: 12 });
  s = await one("Imogen Tarrant", pl, await gift(pl, 20, { pledgeId: pledge.body.id || (pledge.body.pledge || {}).id }));
  ok("§1 a pledge payment under $100 gets no letter, and none is promised", s.text === "Saved $20 from Imogen Tarrant." && s.button === "gift", s);
  s = await one("Bertrand Lisle", past, await gift(past, 15, { date: civilPlusDays(-600) }));
  ok("§1 a gift from before she started with Steward: no letter offered", s.text === "Saved $15 from Bertrand Lisle." && s.button === "gift", s);

  const six = [];
  for (const [i, n] of ["Clio Marsh", "Dov Ferrant", "Edda Quist", "Fitz Orrin"].entries()) { const id = await person(n); six.push({ giftIds: [(await gift(id, 100 * (i + 1))).id], name: n, cents: 10000 * (i + 1) }); }
  s = await says(six);
  ok("§1 several: \"Saved 4 gifts, $1,000. Their thank-yous are ready.\"", s.text === "Saved 4 gifts, $1,000. Their thank-yous are ready." && s.button === "letters", s);
  const quiet = { giftIds: [(await gift(dnc, 75)).id], name: "Dorotea Wexford", cents: 7500 };
  s = await says([...six, quiet]);
  ok("§1 … some with no letter: how many are ready", s.text === "Saved 5 gifts, $1,075. 4 thank-yous are ready.", s);
  s = await says([six[0], quiet]);
  ok("§1 … one of them: \"1 thank-you is ready.\"", s.text === "Saved 2 gifts, $175. 1 thank-you is ready.", s);
  s = await says([quiet, { ...quiet, giftIds: [(await gift(dnc, 76)).id], cents: 7600 }]);
  ok("§1 … none: only what was saved, and no button", s.text === "Saved 2 gifts, $151." && s.button === null, s);

  // ── §2 HER OWN ORGANIZATION ONLY ────────────────────────────────────────
  const tok2 = await freshOrg(OTHER, "Another Fixture", "fix103b@test.local");
  const stranger = await ask([g1.id], tok2), mixed = await ask([six[0].giftIds[0], "g_not_here"]);
  const [dr] = await q(`SELECT id FROM thank_you_drafts WHERE gift_id=$1`, [g1.id]);
  const letter2 = await api("GET", `/thank-yous?draft=${dr && dr.id}`, tok2), letter1 = await api("GET", `/thank-yous?draft=${dr && dr.id}`, tok);
  ok("§2 another organization asking for the gift, or for its letter, is told nothing", stranger.status === 200 && stranger.body.gifts.length === 0 && (letter2.body.drafts || []).length === 0 && letter1.body.drafts.length === 1 && mixed.body.gifts.length === 1, [stranger, letter2.body, mixed.body]);
  const listed = ((await api("GET", "/thank-yous", tok)).body.drafts || []).find(d => d.id === dr.id);
  ok("§2 the letter read alone is the list's own row", JSON.stringify(listed) === JSON.stringify(letter1.body.drafts[0]), [listed, letter1.body.drafts[0]]);

  // ── §3 THE SCREEN ───────────────────────────────────────────────────────
  const { body: ev } = await api("POST", "/events", tok, { name: "Lantern Supper", date: civilPlusDays(3), eventType: "gala" });
  const EV = ev.id || (ev.event || {}).id; await api("POST", `/events/${EV}/attendees`, tok, { donorIds: [six[0] && ansel] });
  const funder = await person("Harrow Brook Foundation"); await q(`UPDATE donors SET kind='organization' WHERE id=$1`, [funder]);
  const { body: gr } = await api("POST", "/grants", tok, { funder: "Harrow Brook Foundation", program: "Reading Rooms", amount: 6000, status: "submitted" });
  const GR = gr.id || (gr.grant || {}).id;
  await api("POST", `/grants/${GR}/funder-link`, tok, { donorId: funder });
  await api("PUT", `/grants/${GR}/award`, tok, { amountAwarded: "6000.00", installmentCount: 2, frequency: "semiannual", firstDue: today });
  const walker = await person("Lavinia Jewkes", { email: "lavinia@fix103.test" }), slow = await person("Mercy Holloway"), tab = await person("Nils Garrick"), pair = [await person("Orla Pim"), await person("Perrin Vale")];

  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "no client dist" : (() => { try { require(PW); return null; } catch { return "playwright not installed"; } })();
  if (!browserLegOrSkip(why, "(browser leg)")) {
    const lg = (await api("POST", "/auth/login", null, { email: EMAIL, password: PASSWORD })).body;
    const browser = await require(PW).chromium.launch();
    try {
      const pg = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [], writes = [];
      await pg.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
        // every message ever drawn, so one that shows twice is counted
        window.__said = []; new MutationObserver(() => { const el = document.querySelector('[data-testid="gift-saved"]'); if (el && !el.__seen) { el.__seen = true; window.__said.push(el.textContent); } }).observe(document, { childList: true, subtree: true });
      }, [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);
      pg.on("pageerror", e => errors.push(String((e && e.message) || e)));
      pg.on("request", r => { if (!["GET", "HEAD", "OPTIONS"].includes(r.method()) && !/\/(track|usage|events\/client|analytics)/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
      const tid = id => pg.locator(`[data-testid="${id}"]`), open = u => pg.goto(APP + u, { waitUntil: "networkidle", timeout: 60000 });
      const shot = n => process.env.FIX103_SHOTS ? pg.screenshot({ path: path.join(process.env.FIX103_SHOTS, n + ".png") }) : null;
      const words = async (re, ms = 15000) => { let t = ""; for (let left = ms; left > 0; left -= 100) { t = (await tid("gift-saved").count()) ? ((await tid("gift-saved").innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim() : ""; if (re.test(t)) return t; await pg.waitForTimeout(100); } return t; };
      const said = () => pg.evaluate(() => window.__said.length);
      const fill = async (who, amount, id = "record-gift") => { await tid(id + "-who").fill(who); await tid(id + "-match").first().click({ timeout: 15000 }); await tid(id + "-amount").fill(String(amount)); };

      await open("/donors");
      await tid("donors-record-gift").click({ timeout: 20000 });
      await fill("Lavinia Jewkes", 250); await tid("record-gift-save").click();
      let t = await words(/Read the thank-you/); await shot("1-saved");
      ok("§3 Donors: the page says it is saved and offers the thank-you", t === "Saved $250 from Lavinia Jewkes. Read the thank-you ×" && (await said()) === 1, t);
      ok("§3 … without taking the focus", await pg.evaluate(() => !document.activeElement.closest('[data-testid="gift-saved"]')));
      const url = pg.url(); writes.length = 0;
      await tid("gift-saved-go").click(); await tid("ty-window").waitFor({ timeout: 20000 }); await pg.waitForTimeout(400); await shot("2-letter");
      const win = pg.locator('[role="dialog"]', { has: tid("ty-window") }), body = await tid("ty-draft-body").inputValue();
      const head = (await win.innerText()).replace(/\s+/g, " ");
      ok("§3 the letter opens over the same page, for the right person, amount and fund", /Thank-you to Lavinia Jewkes/.test(head) && /For \$250 given today, to General Operating/.test(head) && /\$250/.test(body) && /Lavinia/.test(body) && /Steward does not send it\. It goes from your own email, then you mark it sent\./.test(head) && pg.url() === url, { head, body });
      await win.getByRole("button", { name: "Close" }).click(); await win.waitFor({ state: "detached", timeout: 5000 });
      ok("§3 closed, she is where she was, and only the \"opened\" mark was written", pg.url() === url && writes.length === 1 && /^POST \/thank-yous\/[^/]+\/opened$/.test(writes[0]), writes);

      // a second gift, then I sent it and Undo
      await tid("donors-record-gift").click(); await fill("Lavinia Jewkes", 25); await tid("record-gift-save").click();
      t = await words(/both of today's gifts/); await tid("gift-saved-go").click(); await tid("ty-window").waitFor({ timeout: 20000 });
      const for2 = await tid("ty-window-for").innerText(), body2 = await tid("ty-draft-body").inputValue();
      ok("§3 a second gift that day: the message and the letter name both", /^Saved \$25 from Lavinia Jewkes\. One thank-you covers both of today's gifts\. Read the thank-you/.test(t) && /\$250 and \$25 given today|\$25 and \$250 given today/.test(for2) && /\$250/.test(body2) && /\$25\b/.test(body2), { t, for2, body2 });
      await tid("ty-draft-sent").click(); await tid("undo-toast").waitFor({ timeout: 15000 }); await shot("3-undo");
      const undoWords = await tid("undo-toast").innerText(), sentN = (await q(`SELECT sent_at FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, walker])).filter(r => r.sent_at).length;
      ok("§3 I sent it closes the letter and shows the one Undo message", !(await tid("ty-window").count()) && /Marked sent: the thank-you to Lavinia Jewkes\. Steward sent nothing\./.test(undoWords) && sentN === 1 && (await tid("undo-toast").count()) === 1 && !(await tid("gift-saved").count()), { undoWords, sentN });
      await tid("undo-toast-undo").click(); await tid("undo-toast").waitFor({ state: "detached", timeout: 15000 });
      ok("§3 … and Undo puts the letter back", (await q(`SELECT sent_at FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, walker])).every(r => !r.sent_at));

      // the draft's job held back
      await holdDrafts(true);
      await tid("donors-record-gift").click(); await fill("Mercy Holloway", 80); await tid("record-gift-save").click();
      t = await words(/being written/); await shot("4-writing");
      const noButton = !(await tid("gift-saved-go").count());
      await holdDrafts(false);
      await q(`UPDATE job_queue SET run_after=NOW() WHERE org_id=$1 AND status='waiting'`, [ORG]);
      const t2 = await words(/Read the thank-you/, 20000);
      ok("§3 while it is being written there is no button; written, the sentence goes and the button comes", t === "Saved $80 from Mercy Holloway. The thank-you is being written. ×" && noButton && t2 === "Saved $80 from Mercy Holloway. Read the thank-you ×", [t, noButton, t2]);

      // do not contact
      await tid("donors-record-gift").click(); await fill("Dorotea Wexford", 90); await tid("record-gift-save").click();
      t = await words(/Dorotea.*Open the gift/); await shot("5-dnc");
      ok("§3 do not contact: no letter is offered, and she is told why", t === "Saved $90 from Dorotea Wexford. Marked do not contact, so no thank-you was written. Open the gift ×", t);
      await tid("gift-saved-go").click(); await pg.waitForURL(u => u.pathname.includes(dnc), { timeout: 15000 }).catch(() => {});
      ok("§3 … Open the gift goes to that person's gift", pg.url().includes(dnc) && !(await tid("gift-saved").count()), pg.url());

      // several, left with Escape
      await open("/donors"); await tid("donors-record-gift").click({ timeout: 20000 });
      for (const [i, n] of ["Orla Pim", "Perrin Vale"].entries()) { await fill(n, 20 + i * 15); await tid("record-gift-save-another").click(); await tid("record-gift-saved").getByText(n).waitFor({ timeout: 15000 }); }
      const early = await said();
      await tid("record-gift-amount").focus(); await pg.keyboard.press("Escape");
      if (await tid("confirm-yes").count()) await tid("confirm-yes").click();
      t = await words(/Read the thank-yous/); await shot("6-several");
      ok("§3 Save and add another, left with Escape: the count, once, only when the window is gone", early === 0 && t === "Saved 2 gifts, $55. Their thank-yous are ready. Read the thank-yous ×" && (await said()) === 1, { early, t });
      await tid("gift-saved-go").click(); await tid("ack-ty-drafts").waitFor({ timeout: 20000 }).catch(() => {});
      ok("§3 Read the thank-yous opens Acknowledgments", (await tid("ack-ty-drafts").count()) === 1, pg.url());

      // ── §4 THE OTHER THREE PLACES ─────────────────────────────────────────
      await open(`/app/events?event=${EV}`); await pg.getByRole("button", { name: "⋯" }).first().click({ timeout: 20000 });
      await pg.getByText("Record a gift", { exact: true }).last().click({ timeout: 10000 }); await tid("ev-gift-amount").fill("35"); await tid("ev-gift-save").click();
      t = await words(/Saved \$35/); await words(/Read the thank-you/); await shot("7-event");
      ok("§4 an event's page says it, once", /^Saved \$35 from Ansel Pendlebury\./.test(t) && (await said()) === 1, t);
      await open(`/app/grants?grant=${GR}`); await tid("grant-record-payment").first().click({ timeout: 20000 }); await tid("grant-payment-amount").fill("3000"); await tid("grant-payment-save").click();
      t = await words(/Harrow.*(Read|Open)/); await shot("8-grant");
      ok("§4 a grant payment says it, once", /^Saved \$3,000 from Harrow Brook Foundation\./.test(t) && (await said()) === 1, t);
      await open(`/donors/${tab}?tab=giving`); await pg.locator('[data-testid="dp-giving-by-year-add"], button:has-text("Record a gift"), button:has-text("Add gift")').first().click({ timeout: 15000 });
      await pg.locator('[data-testid="dp-add-gift-form"] input[placeholder="Amount ($)"]').first().fill("45"); await tid("dp-add-gift-save").click();
      t = await words(/Read the thank-you/); await shot("9-profile");
      ok("§4 the Giving tab says it, once", t === "Saved $45 from Nils Garrick. Read the thank-you ×" && (await said()) === 1, t);
      ok("§3 no page errors", !errors.length, errors);
    } catch (e) { ok("the browser leg ran to its end", false, String((e && e.stack) || e).slice(0, 900)); }
    await browser.close();
  }
  await holdDrafts(false);
  ok("§5 no mail reached the sink", mails === 0, mails);
  clearTimeout(deadline); await wipe(ORG); await wipe(OTHER); sink.close(); await closeDb(); summary();
})().catch(async e => { console.error(e); ok("suite ran", false, String((e && e.message) || e)); await holdDrafts(false).catch(() => {}); await closeDb().catch(() => {}); summary(); });
