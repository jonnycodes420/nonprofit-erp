// server/atlas/householdAsk.js · FIX-211 item 5. A QUESTION ABOUT A HOUSEHOLD IS ANSWERED FOR THE HOUSEHOLD.
//
// "How much did the Lark household give in 2026?" was answered for one of its people. When her words name exactly one
// household on file, the answer is every member she may see, added up here from the figures each person's own answer reads
// (givingTotal.js, grounded.js), so it is the household's figure on Top donors and on its own page. "The Larks" is that
// household only when everybody of the name is in it; with two households, or none, she is asked which person, as before.
"use strict";
const SN = require("./shortName");
const GT = require("./givingTotal");
const DM = require("../donors/donorMatch");

const cap = s => String(s).replace(/(^|[\s'-])([a-z])/g, (x, a, b) => a + b.toUpperCase());
const bare = s => String(s || "").toLowerCase().replace(/[’]/g, "'").replace(/^the\s+/, "").replace(/\s+(?:family|household)$/, "").trim();

// Her words for one family → { id, name, primaryId, memberIds, hidden } or null. `all` is who she may see (routes/atlas.js
// people) and `everyone` reads the same list with nobody left out, or is null when she sees them all. The names were split
// from her sentence without their "the", so it is read back from `words`.
async function householdOf(who, words, all, everyone = null) {
  const said = String(who || "").replace(/[’]/g, "'").trim(), heard = String(words || "").replace(/[’]/g, "'").toLowerCase();
  const fam = SN.familyOf(said) || (heard.includes(`the ${said.toLowerCase()}`) ? SN.familyOf(`the ${said}`) : null);
  if (!fam) return null;
  const named = p => { const l = (DM.parseName(p.name) || {}).last; return l === fam || l === `${fam}s`; };
  const kin = all.filter(named), called = all.filter(p => p.household_id && [fam, `${fam}s`].includes(bare(p.household)));
  const homes = new Set(kin.concat(called).map(p => p.household_id).filter(Boolean));
  if (homes.size !== 1 || (!/\s(?:household|family)$/i.test(said) && kin.some(p => !p.household_id))) return null;
  const [id] = homes;
  // A record of that very name outside the household ("The Smith Family", beside Joe and Ann Smith's) could be who she means.
  if (all.some(p => p.household_id !== id && (String(p.name).toLowerCase() === said.toLowerCase() || SN.familyOf(p.name) === fam))) return null;
  const seen = all.filter(p => p.household_id === id);
  const whole = everyone ? (await everyone()).filter(p => p.household_id === id) : seen;
  const primary = seen.find(p => p.id === seen[0].primary_donor_id) || seen[0];
  return { id, name: String(seen[0].household || "").trim() || `The ${cap(fam)} household`, primaryId: primary.id, memberIds: seen.map(p => p.id), hidden: whole.length > seen.length };
}

// Is this one question, whole, about one household's giving? Then code answers it, with AI on or off: a model that looks up
// people one at a time could give one member's figure for all of them. Anything more in her words is left to it.
const WHEN = /\b(?:so far|in total|altogether|together|to us|us|lifetime|overall|(?:in|during|for) \d{4}|(?:(?:in|during|for) )?(?:this|last) (?:(?:calendar|fiscal) )?year|(?:this|last) (?:month|quarter))\b/gi;
const nothingMore = rest => /^[\s,?.!]*$/.test(rest.replace(WHEN, " "));   // each phrase taken out once: a pattern that repeats them could hang on a long message
async function asked(text, all) {
  const gq = GT.parseGivingQuestion(text), m = /\b(?:give|given|gave|donated?|contributed?)\b(.*)$/i.exec(String(text || "").trim());
  return !!(gq && gq.names.length === 1 && !gq.count && m && nothingMore(m[1]) && await householdOf(gq.names[0], text, all));
}

const list = xs => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const mostFirst = (a, b) => b.cents - a.cents || a.name.localeCompare(b.name);
const ONLY_SEEN = " This covers only the people you can see.";
// `people` as grounded.js periodFigures makes them. Somebody with no gift in the days and money taken off had an earlier
// gift refunded: that is said as what went back, never as their giving.
function periodLine(home, people, words, { predict = false } = {}) {
  const total = GT.answerFor(people).totalCents, sent = p => p.cents < 0 && !p.giftCount;
  const gave = people.filter(p => p.cents && !sent(p)).sort(mostFirst), back = people.filter(sent).sort((a, b) => a.cents - b.cents || a.name.localeCompare(b.name));
  const went = back.length ? `${list(back.map((p, i) => `${GT.usd(-p.cents)}${i ? "" : " went back"} to ${p.name}`))} for ${back.length > 1 ? "earlier gifts" : "an earlier gift"}` : "";
  const end = home.hidden ? ONLY_SEEN : "";
  if (predict) return `I can't predict next year's giving, but ${home.name} ${total > 0 ? `gave ${GT.usd(total)}` : "hasn't given anything"} ${words}.${end}`;
  if (!gave.length) return `${home.name} gave nothing ${words}${went ? `, and ${went}` : ""}.${end}`;
  return `${home.name} ${total > 0 ? "gave" : "comes to"} ${GT.usd(total)} ${words}: ${gave.map(p => `${p.name} ${GT.usd(p.cents)}`).join(", ")}${went ? `, and ${went}` : ""}.${end}`;
}
function lifetimeLine(home, people) {
  const some = people.filter(p => p.cents || p.giftCount).sort(mostFirst), end = home.hidden ? ONLY_SEEN : "";
  if (!some.length) return `${home.name} has no gifts on record yet.${end}`;
  const whole = GT.answerFor(some), n = whole.giftCount;
  return `${home.name} has given ${GT.usd(whole.totalCents)} across ${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}: ${some.map(p => `${p.name} ${GT.usd(p.cents)}${p.beforeCents > 0 ? ` (including ${GT.usd(p.beforeCents)} given before Steward)` : ""}`).join(", ")}.${end}`;
}
module.exports = { householdOf, asked, periodLine, lifetimeLine, ONLY_SEEN };
