// server/atlas/bareName.js · ATLAS-23 item 4. A NAME ALONE IS "TELL ME ABOUT".
//
// Jarvis (10 Dec): "Bare 'Fenwick' now finds Fenwick Holdings but gives no totals (PARTLY)", and it was the slowest
// answer of the morning, "roughly 20 to 30 seconds". Why slow: no reader in code took a bare name, so it went to the
// model's read (up to its time budget), then to POST /ask as a question, whose person answer wrote its sentence with the
// model again, three hops for one name, each with AI on. Why no totals: /ask's reply was the "call" shape ("Start with
// Fenwick Holdings, Inc. Last gave $25 a week ago."), which says the last gift and nothing else.
//
// Here, in code and before any model: words that are only a name (a word or a few, no verb, no question) are matched
// against everyone on file by whole words: the whole name, its leading words, or a run of its words ("Fenwick",
// "Thistlewood", "Cosima Thistlewood"). One person: the "Tell me about" step, so the answer is the brief (lifetime, this
// year, the last gift, the next step). Several: each named with their lifetime, and she picks. None: null, and the
// usual read goes on.
"use strict";

const flat = s => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
// Words that make it a question or a request, never a name.
const NOT_NAME = /^(?:who|what|whats|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|would|will|show|list|find|give|tell|thank|call|email|draft|send|add|log|make|create|remind|brief|prep|open|go|help|undo|yes|no|ok|okay|hi|hello|hey|thanks|thank you|please|top|all|everyone|donors?|gifts?|lybunt|sybunt|lapsed|today|this|last|next|and|or|but|also|more|again|list them|them|they|it|that|those|these|monthly|recurring|refunds?|pledges?|campaigns?|funds?|appeals?|volunteers?|members?|memberships?|events?|retention|revenue|raised|totals?|tasks?|overdue|reports?|settings|home)\b/;
const MAX_WORDS = 5;

// The words, if they read as a name and nothing else.
function nameWords(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim().replace(/[?.!]+$/, "").trim();
  if (!t || t.length > 60 || /\d|[@#$%/:]/.test(t)) return null;
  const f = flat(t);
  if (f.length < 3 || f.split(" ").length > MAX_WORDS || NOT_NAME.test(f)) return null;
  return t;
}

// Everyone on file the words name, by whole words: [{ id, name }].
function matches(words, all) {
  const w = ` ${flat(words)} `;
  const ks = require("./orgNames").matches(words, all);
  if (ks.length) return ks;
  return (all || []).filter(p => p && p.name && ` ${flat(p.name)} `.includes(w));
}

// [{ kind: "about", ... }] for one person, { many: [{ id, name }] } for several, null otherwise. `all`: everyone on file.
function read(text, all) {
  const words = nameWords(text);
  if (!words) return null;
  const hits = matches(words, all);
  if (hits.length === 1) return [{ kind: "about", who: hits[0].name, exactId: hits[0].id, target: "", amountWords: "", whenWords: "", how: "", words: `Tell me about ${hits[0].name}`, bare: true }];
  if (hits.length > 1) return [{ kind: "bare_name", said: words, ids: hits.slice(0, 8).map(h => h.id), more: Math.max(0, hits.length - 8), words: text }];
  return null;
}

// Several people by one name: each with their lifetime (the profile's figure), and a button to brief each one.
async function runMany(st, { query, orgId }) {
  const L = require("../../shared/numbers/lifetime").LIFETIME("d");
  const rows = await query(`SELECT d.id, d.name, ROUND(${L} * 100)::bigint AS cents FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.id = ANY(?::text[]) ORDER BY ${L} DESC, d.name`, [orgId, st.ids]);
  const usd = c => "$" + (Math.round(Number(c) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const each = rows.map(r => `${r.name} (lifetime ${usd(r.cents)})`);
  const list = each.length <= 2 ? each.join(" and ") : `${each.slice(0, -1).join(", ")} and ${each[each.length - 1]}`;
  return { line: `${rows.length + st.more} people on file match "${st.said}": ${list}${st.more ? `, and ${st.more} more` : ""}. Which one do you mean?`,
    answer: { type: "choices", topic: "person", options: rows.map(r => ({ label: r.name, ask: `Tell me about ${r.name}` })), people: rows.map(r => ({ donorId: r.id, name: r.name, amount: `lifetime ${usd(r.cents)}` })) } };
}

module.exports = { read, runMany, nameWords, matches };
