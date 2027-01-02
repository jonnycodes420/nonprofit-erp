// server/atlas/noEmailAsk.js · ATLAS-20 item 5. "DONORS WITH NO EMAIL" IS COMMUNICATIONS' OWN COUNT.
//
// Jarvis (6 Dec): "'List donors with no email' returned 30 vs the Communications ground truth of 15." Reproduced on
// staging (88b65ae, the walker): 30 records whose stored roles mention donor had a blank email; 15 of them have given.
// Communications → Audience splits every donor (someone who has given, shared/numbers/isDonor.js) three ways
// (shared/numbers/reach.js): email, mail (no email, a postal address) and none. No email is mail plus none.
//
// Read in code before any model: a list or a count of donors (givers, supporters) with no email or without one.
// The rows are reach.js reachRowsSql's, so the count, the list and Communications' two cards are one computation.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LEAD = "(?:(?:and|so|ok|okay)[, ]+)?(?:list|show(?: me)?|find|who are|which are|which|give me|pull up|how many|count|number of)?\\s*(?:the |our |my |all |every )?";
const WHO = "(?:donors?|givers?|supporters?)";
const NONE = "(?:with no|without(?: an| any)?|missing(?: an)?|that have no|who have no|who don't have(?: an)?|with(?: a)? blank|have no|has no|don't have(?: an)?|lacking(?: an)?)";
const ASK = new RegExp(`^${LEAD}${WHO}\\s+(?:(?:do we have|are there|have we got)\\s+)?${NONE}\\s+(?:e-?mail|email address(?:es)?|e-?mails)(?: addresses?)?(?: on file| on (?:their|the) record)?$`);

function read(text) {
  const t = norm(text);
  if (!t || t.length > 100) return null;
  const m = ASK.exec(t);
  return m ? { kind: "no_email", count: /^(?:(?:and|so|ok|okay)[, ]+)?(?:how many|count|number of)\b/.test(t), words: String(text || "").trim() } : null;
}

async function run(st, { query, orgId }) {
  const R = require("../../shared/numbers/reach");
  const [mail, none] = await Promise.all(["mail", "none"].map(p => { const q = R.reachRowsSql(orgId, p); return query(`${q.sql} ORDER BY life DESC NULLS LAST, d.id`, q.args); }));
  const rows = [...mail.map(r => ({ ...r, part: "mail" })), ...none.map(r => ({ ...r, part: "none" }))];
  const k = rows.length, n = x => Number(x).toLocaleString("en-US");
  const counted = `Counted: Communications → Audience's own split of your donors (everyone who has given), not in the trash, archived or erased, with no email address on their record: By mail (a postal address) ${n(mail.length)}, and neither ${n(none.length)}. Same as Communications: ${n(k)}.`;
  if (!k) return { line: `Every donor has an email address on their record. ${counted}`, link: { tab: "communications" } };
  const { storedCentsOr0, formatCentsPlain } = require("../money/cents");
  const top = rows.slice(0, 3).map(r => r.name).filter(Boolean);
  const line = `${k === 1 ? "One donor has" : `${n(k)} donors have`} no email address on their record${top.length ? `, ${k > 3 ? "led by " : ""}${top.length > 1 ? `${top.slice(0, -1).join(", ")} and ${top[top.length - 1]}` : top[0]}` : ""}. ${counted}`;
  return {
    line,
    link: { tab: "communications" },
    answer: { type: "list", question: st.words, count: k, unit: "people", more: 0, reason: "No email address on the record (Communications: By mail, and neither)",
      // ATLAS-20c: what matched the question first (why they are listed), Lifetime after it, once.
      people: rows.map(r => { const why = r.part === "mail" ? "No email; a postal address to write to" : r.mail_back ? "No email, and mail to their address came back" : "No email and no full postal address";
        return { donorId: r.id, name: r.name, reason: why, amount: why, lifetime: `Lifetime ${formatCentsPlain(storedCentsOr0(r.life))}` }; }) },
  };
}

module.exports = { read, run };
