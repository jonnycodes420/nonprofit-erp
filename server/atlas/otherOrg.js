// server/atlas/otherOrg.js · ATLAS-17 item 1. ATLAS ANSWERS ONLY FOR THE ORG YOU'RE IN, AND SAYS SO.
//
// Jarvis (4 to 5 Dec), in the walk org: "How much did Harborlight raise this year?" answered "You raised
// $56,990.70 this year (Jul 2026 to Jun 2027)" with a green check, and Harborlight was never mentioned. The
// figure was the walk org's own, said as if it were the other organization's.
//
// Read in code before any model (routes/atlas.js POST /atlas, the early readers): a question that names an
// organization on Steward other than the one she is signed in to (its whole name, its slug, or its first word
// when that word is a name, never a common one) is answered about her own org only, and the line says so:
//   a money question   "I can only answer for <your org>. <Your org> raised $X in fiscal year 2026–27 …"
//   anything else      refused: "I can only answer for <your org> …", with no figure at all
// Either way the line is not a done answer (no green check): it is marked refused. No other org's row is
// read past its name, and no figure of another org is ever stated (no cross-org read is added).
"use strict";
const ON = require("./orgNames");

// Words that start an org's name but are ordinary words in a question, so a first word alone never matches them.
const COMMON = new Set(("atlas steward staging walk test demo sample the our your my this that first new old north south east west "
  + "central city county state national american united community youth family families friends children kids home house hope "
  + "grace faith life light care help center centre fund foundation trust church school college university society club team "
  + "project alliance network council group partners services service global local green blue red gold golden silver bright "
  + "little big great good open free fresh river lake bay harbor harbour hill valley mountain park garden food water arts art "
  + "music health animal animals rescue shelter mission ministries institute association coalition collective made people "
  + "riverbend summit pioneer heritage legacy unity").split(/\s+/));
const QUESTION = /^(?:how|what|who|which|whose|did|does|do|is|are|was|were|has|have|show|list|give me|tell me|can you|could you)\b|\?\s*$/i;
const MONEY = /\b(?:raise[ds]?|raising|brought in|bring in|take in|took in|taken in|revenue|income|given|gave|donations?|money|fundrais\w*|how much)\b/i;

// Every org on Steward by name and slug (names only: no figure of theirs is ever read here).
async function orgList(query) {
  // The orgs on Steward, and the organizations in Steward's own sales list (sales_orgs: by whole name only, and
  // never the one that is her own org).
  const [orgs, sales] = await Promise.all([query("SELECT id, name, org_slug FROM orgs WHERE name IS NOT NULL").catch(() => []),
    query("SELECT id, name, steward_org_id FROM sales_orgs WHERE deleted_at IS NULL AND name IS NOT NULL").catch(() => [])]);
  const rows = [...orgs, ...sales.map(x => ({ id: `sales:${x.id}`, name: x.name, org_slug: null, sales: true, ownedBy: x.steward_org_id }))];
  return rows;
}
// The names a question can call an org by: its whole name, its name before any "(…)", its slug, and its first
// word when that word is distinctive (five letters or more, capitalised in her words, not a common word).
function formsOf(o) {
  const whole = ON.key(o.name);
  const bare = ON.key(String(o.name).replace(/\([^)]*\)/g, " "));
  const slug = ON.key(String(o.org_slug || "").replace(/-/g, " "));
  const first = bare.split(" ")[0] || "";
  return { whole, bare, slug, first: first.length >= 5 && !COMMON.has(first) ? first : "" };
}
const has = (hay, needle) => !!needle && (` ${hay} `).includes(` ${needle} `);

// { kind: "other_org", named, money, words } when her question names another org; else null.
// `all`: the people in her org (a person named like an org's first word is her donor, not another org).
async function read(text, { query, orgId, all = [] }) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 300 || !QUESTION.test(t)) return null;
  const k = ON.key(t);
  const rows = await orgList(query);
  const own = rows.find(o => o.id === orgId);
  const ownKey = own ? ON.key(own.name) : "";
  const people = new Set();
  for (const p of all || []) for (const w of ON.key(p && p.name).split(" ")) if (w.length >= 5) people.add(w);
  // A capitalised word in her words, past the first (the first word of a sentence is capitalised anyway).
  const proper = new Set((t.match(/(?<=\S\s+)[A-Z][a-zA-Z'’-]{4,}/g) || []).map(w => ON.key(w)));
  let hit = null;
  for (const o of rows) {
    if (o.id === orgId || (o.sales && o.ownedBy === orgId)) continue;
    const f = formsOf(o);
    if (o.sales) f.first = "";   // a prospect's name is matched whole, never by its first word
    const wholeHit = [f.whole, f.bare, f.slug].some(x => x && x.split(" ").length >= 2 && has(k, x) && !has(ownKey, x));
    const firstHit = f.first && proper.has(f.first) && has(k, f.first) && !has(ownKey, f.first) && !people.has(f.first);
    if (wholeHit || firstHit) { const said = wholeHit ? [f.whole, f.bare, f.slug].find(x => x && has(k, x)) : f.first; if (!hit || said.length > hit.said.length) hit = { said }; }
  }
  if (!hit) return null;
  // Her own words for the org, as she typed them.
  const named = (t.match(new RegExp(`\\b${hit.said.split(" ").map(w => w.replace(/[^a-z0-9]/g, "")).join("[^a-z0-9]+")}\\b`, "i")) || [hit.said])[0];
  return { kind: "other_org", named, money: MONEY.test(t), words: t };
}

// { line, state: "refused", link? }. `orgTotal`: orgTotal.js run, for her own org's fiscal year so far.
async function run(st, { query, orgId }) {
  const [o] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const mine = (o && o.name) || "your organization";
  const lead = `I can only answer for ${mine}, the organization you're signed in to; I can't see ${st.named}'s records.`;
  if (!st.money) return { state: "refused", line: `${lead} Ask it about ${mine} and I'll answer with ${mine}'s own figures.` };
  const ot = await require("./orgTotal").run({ kind: "period_total", period: { kind: "fiscal", said: "this fiscal year", arg: "this" } }, { query, orgId });
  const part = ot && ot.answer && ot.answer.parts && ot.answer.parts[0];
  if (!part) return { state: "refused", line: `${lead} ${ot && ot.line ? ot.line.replace(/^You\b/, mine) : ""}`.trim() };
  const usd = c => require("../money/money").formatCentsPlain(Math.round(c));
  return { state: "refused", line: `${lead} ${mine} raised ${usd(part.cents)} ${ot.answer.period.words}. That figure is ${mine}'s, not ${st.named}'s.`,
    link: ot.link, answer: ot.answer };
}

module.exports = { read, run, formsOf, COMMON };
