// server/atlas/agent/lend.js · AGENT-6. WHAT routes/atlas.js LENDS THE AGENT, as one object, so the route keeps one line.
"use strict";
const { conversationIds } = require("../conversation");
const IS = require("../inContext/screen"), RR = require("../../auth/roleRules");

function lend(req, { today, prior, onPage }, d) {
  const orgId = req.user.orgId;
  if (prior && prior.took.length) RR.took(req, ...prior.took);   // FIX-232: it reads the conversation, so it takes what that took
  return {
    query: d.query, run: d.run, newId: d.newId, actor: d.actor, parse: d.parse, today, onPage, figureDeps: d.figureDeps, gate: req.atlasCtx.gate, client: d.anthropicFor,
    follows: prior ? prior.id : null, screen: IS.clean(req.body && req.body.screen),
    get: path => d.asHer(req, "GET", path),
    // Only a conversation she is still in: the request says which one it follows.
    conversation: async () => (prior ? conversationIds(d.query, orgId, req.user.userId, d.parse, req.user) : []),
    say: line => d.PG.set(req, line),
    log: a => d.logAction(req, a), saveAnswer: d.saveAnswer, storeProposal: d.PROP.storeProposal, proposalLine: d.PROP.proposalLine,
    finish: (org, id, timings) => d.finishRequest(org, id, [], timings),
    // One email, in the org's voice, for a person the reply named: the draft path Atlas already has.
    draft: async (p, about) => {
      const x = await require("../../donors/peopleByIds").personAbout(d.query, orgId, p.donorId);
      if (!x) return null;
      const CS = await import("../../../shared/clientSafe.js");
      const said = about || "a short note to check in", firstName = require("../../../shared/spokenName.cjs").spokenFirst(x.name);
      const G = require("../draftGift"), { amountFromWords } = await import("../../../shared/atlas.js");
      // FIX-84 item 1: a thank-you is about their newest gift still to thank; with none, a plain note.
      const { gift } = await G.forDraft({ query: d.query, orgId, donorId: x.id, words: said, amountFromWords, name: x.name });
      const plain = !!(gift && gift.plain), words = plain ? G.PLAIN_WORDS : said, thanks = !plain && /\bthank/i.test(said);
      const [e, signature] = await Promise.all([
        d.writeDraft(orgId, { fullName: x.name, firstName, opening: "", words, month: "", thanks, meet: false, aboutThem: CS.holdHealth(String(x.about_them || "")).text, ctx: req.atlasCtx, ...(gift ? { gift, facts: [gift.line].filter(Boolean), fact: gift.fact } : {}) }),
        d.PROP.signatureFor(orgId, req.user.userId).catch(() => "")]);
      // FIX-159: it asks, and they are marked do not ask for money (or somebody at their address is): no draft, and the reply says who.
      const noAsk = await require("../../shared/draftAsks").asksMarked(d.query, orgId, [...new Set([x.id, p.donorId, ...(p.recordIds || [])])], e);
      if (noAsk) return { noAsk };
      return { pid: d.newId("pi"), kind: "draft", donorId: x.id, name: x.name, subject: e.subject, body: d.PROP.withSignature(e.body, signature), thanks, meet: false, month: "",
        remindMe: false, remindDue: require("./words").addDays(today, 7), remindTitle: `Follow up with ${x.name} about the email` };
    },
  };
}
module.exports = { lend };
