// server/mail/emailEditorExtras.js · DONOR-3. WHAT THE EMAIL EDITOR READS BESIDE ITS PREVIEW.
//
//   receiptFacts(org, RR)             the receipt line's facts: legal name, a real EIN, the
//                                     receipt address, and why it can't be true when it can't
//                                     (shared/receiptsReady.js statementFieldsMissing, the
//                                     YEAREND-2 rule). buildEmailContext hands it to the
//                                     renderer as brand.receipt, so every render reads one rule.
//   pageLookOf(pageId, pages)         the look of the giving page that took a person's last
//                                     gift (giving_pages.design.look, DONOR-1's), for a thank-you
//                                     that has no look of its own. Null when there is none.
//   editorFacts(...)                  the right panel's "Before it sends" list and the starter
//                                     words banner, for one preview.
//   mount(app, ctx)                   POST /email-headlines: Ask Steward for three shorter
//                                     headlines. It drafts only: nothing is saved or changed;
//                                     she picks one, or none.
//
// No SQL of its own and no other product's module: what it reads comes from the render
// context and Core, and the receipts rule and the AI's why-not are handed over by the
// wiring. The AI call goes through the AI switch (aiGate) like every narrow task.
// Nothing here sends.
"use strict";

// org: the orgs row buildEmailContext reads (legal_name, ein, receipt_address); RR: the
// receipts rule (shared/receiptsReady.js), handed over by the wiring (server/boot/steps-4.js).
function receiptFacts(org, RR) {
  if (!org || !RR || typeof RR.statementFieldsMissing !== "function") return null;
  const missing = RR.statementFieldsMissing(org).map(m => m.why);
  return { legalName: String(org.legal_name || "").trim(), ein: String(org.ein || "").trim(), address: String(org.receipt_address || "").trim(), missing };
}

// The look of the giving page that took a person's last gift (Core's one last gift,
// shared/numbers/lastGift.js, carries its page), from the pages the render context read.
async function pageLookOf(pageId, pages) {
  if (!pageId) return null;
  const L = await import("../../shared/emailLooks.js");
  const p = (pages || []).find(x => x.id === pageId);
  return p && L.isLook(p.look) ? p.look : null;
}

// The thank-yous wear the look of the page that took the gift.
const THANK_YOU = /^(thanks_|volunteer_thanks$)/;
const isThankYou = personKind => !!personKind && THANK_YOU.test(personKind);

async function editorFacts({ blocks, subject, brand, fields, defs, shownAs, sample, starterBlocks, defaultLook }) {
  const PS = await import("../../shared/emailPreSend.js");
  const L = await import("../../shared/emailLooks.js");
  const who = shownAs && shownAs.name ? String(shownAs.name).trim().split(/\s+/)[0] : "";
  const checks = PS.preSendChecks({ blocks, subject, receipt: (brand && brand.receipt) || null, fields, defs, who, sample });
  const starterLeft = starterBlocks ? PS.starterWordsLeft(blocks, starterBlocks) : [];
  return {
    checks,
    starterLeft, starterBanner: PS.starterBannerSentence(starterLeft),
    look: L.lookOf(blocks, defaultLook), lookFrom: L.lookSource(blocks, defaultLook),
  };
}

// ── ASK STEWARD FOR THREE SHORTER HEADLINES ──────────────────────────────────
// With AI off (or unreachable) the same answer comes from rules: the headline cut at
// its first comma or dash, and shorter runs of its opening words. Each is
// shorter than the one she has, or it isn't offered.
function shorterByRule(h) {
  const s = String(h || "").replace(/\s+/g, " ").trim();
  const words = s.split(" ");
  const out = [];
  const add = t => { const x = String(t || "").replace(/[,;:\-–]+$/, "").trim(); if (x && x.length < s.length && !out.includes(x)) out.push(x); };
  add(s.split(/[,;:–]| - /)[0]);
  if (words.length > 4) add(words.slice(0, Math.ceil(words.length * 0.6)).join(" "));
  if (words.length > 6) add(words.slice(0, Math.ceil(words.length * 0.4)).join(" "));
  if (words.length > 2) add(words.slice(0, Math.min(4, words.length - 1)).join(" "));
  return out.slice(0, 3);
}

const HEADLINE_MODEL = "claude-opus-5";
function mount(app, { requireAuth, checkWriteAccess, wrap, aiGate, anthropicFor, recordAiFallback, whyNot: W }) {
  app.post("/email-headlines", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const heading = String((req.body && req.body.heading) || "").replace(/\s+/g, " ").trim().slice(0, req.body && req.body.kind === "lede" ? 400 : 200);
    const accent = String((req.body && req.body.accent) || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const whole = `${heading}${accent ? " " + accent : ""}`.trim();
    // DONOR-2: the page editor asks the same question of a page's headline and the sentences under it.
    const what = req.body && req.body.kind === "page" ? "giving page headline" : req.body && req.body.kind === "lede" ? "pair of sentences under a giving page's headline" : "email headline";
    if (!whole) return res.status(400).json({ error: "no_heading", sentence: "Write a headline first, and Steward can offer shorter ones." });
    const byRule = (why, whyNot = null) => res.json({ source: "template", options: shorterByRule(whole), ...(whyNot ? { whyNot } : {}),
      sentence: `${why} These are your own words, cut shorter. Pick one to use it, or keep yours.` });
    const gate = await aiGate(orgId);
    if (!gate.ok) { const wn = W.whyNot(gate.reason, { isAdmin: W.isAdminReq(req) }); return byRule(wn.sentence, wn); }
    try {
      const msg = await anthropicFor(orgId).messages.create({
        model: HEADLINE_MODEL, max_tokens: 400, thinking: { type: "disabled" },
        system: `You offer three shorter versions of one ${what} for a small nonprofit.`
          + " Each is shorter than the original, warm and plain, an invitation and never pressure. "
          + "No exclamation marks, no em dashes, no quotation marks, no markdown. Never add a fact, a number, an amount, a date or a name that is not in the headline. "
          + "Reply with ONLY a JSON object: {\"options\":[\"…\",\"…\",\"…\"]}.",
        messages: [{ role: "user", content: `Headline: ${whole}` }],
      });
      if (msg.stop_reason !== "end_turn") { recordAiFallback(orgId, "email.headlines", "The suggestions did not finish."); return byRule("The suggestions did not finish, so Steward did not show them."); }
      const raw = (msg.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim();
      let parsed = null;
      try { parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { parsed = null; }
      const digits = new Set((whole.match(/\d[\d,.]*/g) || []));
      const options = (parsed && Array.isArray(parsed.options) ? parsed.options : []).map(x => String(x || "").replace(/\s+/g, " ").trim())
        .filter(x => x && x.length < whole.length && !/[—!"]/.test(x) && (x.match(/\d[\d,.]*/g) || []).every(n => digits.has(n))).slice(0, 3);
      if (options.length < 3) { recordAiFallback(orgId, "email.headlines", "set aside"); return byRule("Steward set the written suggestions aside because one was longer or added something new."); }
      return res.json({ source: "ai", options, sentence: "Three shorter headlines, drafted from yours. Pick one to use it; nothing changes until you do, and nothing is saved until you press Save." });
    } catch (e) {
      if (e && e.code === "ai_off") { const wn = W.whyNot(e.reason, { isAdmin: W.isAdminReq(req), said: e.message }); return byRule(wn.sentence, wn); }
      recordAiFallback(orgId, "email.headlines", "Drafting could not be reached just now.");
      return byRule("Drafting could not be reached just now.");
    }
  }));
}

module.exports = { receiptFacts, pageLookOf, isThankYou, editorFacts, shorterByRule, mount };
