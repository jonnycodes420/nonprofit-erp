// server/atlas/reachAsk.js · ATLAS-24 item 1. "WHO CAN I EMAIL" IS COMMUNICATIONS → AUDIENCE'S OWN SPLIT.
//
// Jarvis (13 to 14 Dec, the walk org): "Atlas and Ask both answer 119 emailable people against Audiences 84 email
// donors and 15 no-reach out of 99 donors; 119 is above the total donor count." Reproduced on staging (e97d16e, the
// walker): "How many people can I email?" answered 130 and "How many donors have an email address?" 120, from Ask's
// query layer: every record with an email that isn't marked do-not-email (people who never gave, archived people and
// each copy of a person filed twice all counted), or "roles mention donor" instead of having given.
//
// Read in code before any model (and reached from Ask's plan by planBridge.js): a count or a list of the people or
// donors who have an email address, or whom she can email. The answer is shared/numbers/reach.js reachCounts, the
// function Communications → Audience draws its bar with (Email, By mail, Neither, of every donor), so the two never
// differ. Records with one name and one email (sameName.identical) are said: they are one person filed twice, and
// the line says how many people the count is once they are merged.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LEAD = "(?:(?:and|so|ok|okay)[, ]+)?(?:(how many|count|number of)|list|show(?: me)?|who(?: are)?|which|find|give me)?\\s*(?:of\\s+)?(?:the |our |my |all |every )?";
const WHO = "(people|donors?|givers?|supporters?|contacts?|folks)";
const EMAIL = "(?:e-?mail(?: address(?:es)?)?|e-?mails)";
const ASKS = [
  // "how many people can I email", "who can we email", "how many donors could I send an email to"
  new RegExp(`^${LEAD}${WHO}?\\s*(?:can|could) (?:i|we) (?:e-?mail|reach by e-?mail|send (?:an )?e-?mails? to)(?: right now| today| now)?$`),
  // "how many donors have an email address", "people with email addresses on file"
  new RegExp(`^${LEAD}${WHO}\\s+(?:(?:do we have|are there|have we got)\\s+)?(?:with|who have|that have|have|has|having)\\s+(?:an |a |a valid |valid )?${EMAIL}(?: on file| on (?:their|the) records?)?$`),
  // "emailable people", "how many emailable donors"
  new RegExp(`^${LEAD}e-?mailable ${WHO}(?: (?:do we have|are there|have we got))?$`),
];

function read(text) {
  const t = norm(text);
  if (!t || t.length > 100 || /\b(?:no|without|missing|blank|lacking|don't|doesn't|never)\b/.test(t)) return null;
  for (const re of ASKS) {
    const m = re.exec(t);
    if (!m) continue;
    const count = !!m[1] || !/^(?:(?:and|so|ok|okay)[, ]+)?(?:list|show|who|which|find|give me)\b/.test(t);
    const who = m[2] || "people";
    return { kind: "reach_email", count, donorsWord: /donor|giver|supporter/.test(who), words: String(text || "").trim() };
  }
  return null;
}

async function run(st, { query, orgId }) {
  const R = require("../../shared/numbers/reach");
  const SAME = require("./sameName");
  const c = await R.reachCounts(query, orgId);
  const n = x => Number(x).toLocaleString("en-US");
  const e = c.parts.email.count, mail = c.parts.mail.count, none = c.parts.none.count;
  const q = R.reachRowsSql(orgId, "email");
  const rows = e ? await query(`${q.sql} ORDER BY life DESC NULLS LAST, d.id`, q.args) : [];
  const twice = await SAME.identical(rows.map(r => r.id), { query, orgId }).catch(() => []);
  const extra = twice.reduce((k, g) => k + g.length - 1, 0);
  const counted = `Counted: Communications → Audience's own split of your donors (everyone who has given), not in the trash, archived or erased: Email ${n(e)}, By mail ${n(mail)}, Neither ${n(none)}. Same as Communications: ${n(c.total)} donors. Some with an email may still be unsubscribed or bounced; a campaign says who before it sends.`;
  const who = st.donorsWord ? "" : " Audience counts donors: people who only volunteer or work here aren't in it.";
  const dup = extra ? ` ${n(extra + twice.length)} of the ${n(e)} are ${n(twice.length)} ${twice.length === 1 ? "person" : "people"} filed more than once (one name, one email): possible duplicates, merge? Merged in Data Health, the count is ${n(e - extra)} people.` : "";
  const line = !c.total ? `No one has given yet, so Communications → Audience has no donors to reach. ${counted}`
    : `${e === c.total ? `All ${n(e)}` : `${n(e)} of your ${n(c.total)}`} donors ${e === 1 ? "has" : "have"} an email address on their record${none || mail ? `; ${[mail ? `${n(mail)} can be reached only by mail` : "", none ? `${n(none)} ${none === 1 ? "has" : "have"} neither an email nor a postal address mail can reach` : ""].filter(Boolean).join(" and ")}` : ""}.${who}${dup} ${counted}`;
  const { storedCentsOr0, formatCentsPlain } = require("../money/cents");
  const dupOf = new Map(twice.flatMap(g => g.map(id => [id, g.length])));
  return {
    line,
    link: { tab: "communications" },
    answer: { type: "list", question: st.words, count: e - extra, unit: "people", more: 0, reason: "An email address on the record (Communications → Audience: Email)",
      people: (() => { const seen = new Set(), out = []; for (const r of rows) { const g = twice.find(x => x.includes(r.id)); if (g && seen.has(g[0])) continue; if (g) seen.add(g[0]);
        const k = dupOf.get(r.id); out.push({ donorId: r.id, name: r.name, reason: k ? `Email on file · filed as ${k} records, possible duplicate, merge? (Data Health)` : "Email on file", amount: "Email on file", lifetime: `Lifetime ${formatCentsPlain(storedCentsOr0(r.life))}` }); } return out; })() },
  };
}

module.exports = { read, run };
