// server/atlas/answers.js · ATLAS-3. WHAT ATLAS ANSWERS WITH, NOT ONLY WHAT IT SAYS.
//
// Muse's walks (4 and 5 Nov) found four answers that were one line of text:
//   1. A LIST QUESTION ("who gave last December but not this year?") came back
//      as "22 people match … Sterling Nakamura first", with no names to click.
//      listAnswer keeps the people the Ask answer already carries (names, what
//      each gave, the count) and every id behind it, so "Open list" opens the
//      same set every time: one static group made on the first click and
//      reopened after that (routes/atlas.js POST /atlas/actions/:id/list).
//   2. A PERSON ANSWER ("tell me about Marlowe") had the numbers and not the
//      About note. personAnswer reads the About note, the last three
//      conversations and the next step beside the giving.
//   3. A THANK-YOU "for his $10,000 gift" was drafted for a gift that is not
//      on record. unrecordedAmount says when her words name an amount the
//      record does not have, and Atlas asks to record it first.
//   4. "Link Stephen and Margaret" was read as a merge and refused. linkKind
//      reads the relation from her words; with none, the profile's own link
//      picker opens with both people found.
// Every number here is read from the record (the donor row the profile reads,
// shared/numbers for the totals). Nothing is computed from the model's words.
"use strict";

const MAX_IDS = 5000;          // a group of more than this is a filter, not a list
const SHOWN = 10;              // names in the dialog; Open list has all of them
const usd = cents => require("../money/cents").formatCentsPlain(cents || 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => { const s = String(d || "").slice(0, 10); const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : ""; };
const { toCents: moneyCents } = require("../money/cents");
const { endOnName } = require("../../shared/endOnName.js");   // POLISH-12
const toCents = v => moneyCents(v) || 0;

// ── 1. A LIST ──────────────────────────────────────────────────────────────
// The people an Ask answer carries, whatever its shape: the query layer's
// `people`, Show me's `rows`, a why answer's `people`.
function answerPeople(ask) {
  if (!ask || ask.answered === false) return [];
  const list = Array.isArray(ask.people) && ask.people.length ? ask.people : Array.isArray(ask.rows) ? ask.rows : [];
  return list.filter(p => p && p.donorId && p.name);
}
const answerSource = ask => (ask && (ask.peopleSource || ask.countSource)) || null;
// What every one of them has in common, in Steward's own words for the filter.
function sharedReason(ask) {
  if (!ask) return "";
  // MONEY-3's plain words ("gave last December, nothing since Jan 1"), the one Ask shows.
  if (ask.reasonWords) return String(ask.reasonWords);
  if (ask.planWords) return String(ask.planWords).split(" · ").slice(1).join(" · ") || String(ask.planWords);
  if (Array.isArray(ask.words) && ask.words.length) return ask.words.join(" · ");
  return "";
}

// ATLAS-4 · WHAT EACH PERSON GAVE THAT MATCHED. Asked "who gave last
// December", the figure that answers is what they gave last December ("$2,144
// in Dec 2025"). TRUTH-5: the window and the amounts are shared/numbers/
// periodAmounts.js's, the rule the Ask answer's people read too, and Lifetime is
// labeled "Lifetime" (the profile's figure, never the stored rollup).
const PA = require("../../shared/numbers/periodAmounts");
const matchWindow = PA.windowOf;

async function listAnswer({ ask, query, orgId, asHer, req, today = null }) {
  const people = answerPeople(ask);
  if (!people.length) return null;
  // FLOWS-15 item 3 (W-1116-Atlas-01X): the count is a count of PEOPLE, from the answer's own
  // unit (shared/numbers/answerUnit.js), never its money or date. A money or date answer about
  // one person is that figure, said in the sentence, and not a list of one.
  const AU = require("../../shared/numbers/answerUnit");
  const count = AU.answerPeopleCount(ask, people.length) || people.length;
  if (!AU.isPeopleList(ask, count)) return null;
  // Every id behind the answer, read once now, so the list she opens later is
  // this answer's list and not a fresh reading of the question.
  let ids = people.map(p => p.donorId);
  const src = answerSource(ask);
  if (src && src.key && count > ids.length) {
    const qs = new URLSearchParams(Object.entries(src.params || {}).map(([k, v]) => [k, String(v)])).toString();
    const r = await asHer(req, "GET", `/figures/${encodeURIComponent(src.key)}/people${qs ? "?" + qs : ""}`);
    if (r.status < 300 && r.body && Array.isArray(r.body.donorIds) && r.body.donorIds.length) ids = r.body.donorIds;
  }
  ids = [...new Set(ids)].slice(0, MAX_IDS);
  // ATLAS-26 item 2: one row per person (onePerson.js). The records one person is filed as are one row, with their money
  // and their gifts added up; the count is of the rows, and the ids are each person once.
  const once = await require("./onePerson").listOnce({ people, ids, count, groups: ask.peopleGroups }, { query, orgId });
  ids = once.ids;
  const shown = once.people.slice(0, SHOWN), every = shown.flatMap(p => p.recordIds);
  const rows = shown.length ? await query(
    `SELECT id, city, email, last_gift_amount, last_gift_date FROM donors WHERE org_id=? AND id = ANY(?::text[])`, [orgId, every]) : [];
  const life = await PA.lifetimeCents(query, orgId, every);
  const sum = (m, p) => p.recordIds.reduce((n, id) => n + ((m && m.get(id)) || 0), 0);
  // The last gift is the latest of their records'.
  const byId = new Map(shown.map(p => [p.donorId, rows.filter(r => p.recordIds.includes(r.id)).sort((a, b) => String(b.last_gift_date || "").localeCompare(String(a.last_gift_date || "")))[0]]));
  const tells = require("./onePerson").apart(shown, id => rows.find(r => r.id === id));
  const why = sharedReason(ask);
  const day0 = today || new Date().toISOString().slice(0, 10);
  // ATLAS-24 item 3: Show me's filters carry their own window (server/atlas/showMePeople.js).
  const w = matchWindow(ask.qplan || ask.plan, day0) || (ask.window && ask.window.from && ask.window.to && ask.window.words ? ask.window : null);
  const matched = w ? await PA.periodCents(query, orgId, every, w, day0).catch(e => { console.error("[atlas] matched:", e.message); return null; }) : null;
  const counts = w ? await PA.periodGifts(query, orgId, every, w, day0).catch(e => { console.error("[atlas] gifts:", e.message); return null; }) : null;
  // ATLAS-9 item 4 (Jarvis, 23 Nov: "a $19,049 donor reads as an $80 donor"): a ranking by what each
  // gave in a period ("top donors this year") carries each person's own period total, the figure its
  // sentence adds up and Reports > Top donors shows. Never their last gift in its place.
  const pw = !w ? periodTotalWords(ask) : null;
  return {
    count: once.count, unit: "people", ids, reason: why, more: Math.max(0, once.count - shown.length), ...(once.groups.length ? { groups: once.groups } : {}),
    people: shown.map(p => {
      const r = byId.get(p.donorId) || {};
      const last = toCents(r.last_gift_amount) > 0 && r.last_gift_date ? `last gift ${usd(toCents(r.last_gift_amount))} on ${day(r.last_gift_date)}` : "no gift on record";
      const who = tells.has(p.donorId) ? ` (${tells.get(p.donorId)})` : "";
      const filed = p.records > 1 ? `, ${require("./sameName").filedAs(p)}` : "";
      const lifetime = `Lifetime ${usd(sum(life, p))}${filed}${who}`;
      const m = matched && sum(matched, p), k = matched ? sum(counts, p) : Number(p.gifts) || 0;
      const inGifts = k > 0 ? `, ${require("./onePerson").giftsWords(k)}` : "";
      if (pw && Number.isFinite(Number(p.cents))) { const a4 = `${usd(Math.round(Number(p.cents)))} ${pw}${inGifts}`; return { donorId: p.donorId, name: p.name, amount: a4, lifetime, reason: `${a4}; ${lifetime}` }; }
      // The matched amount first; with no window to read, what they last gave.
      if (m > 0) return { donorId: p.donorId, name: p.name, amount: `${usd(m)} ${w.words}${inGifts}`, lifetime, reason: `${usd(m)} ${w.words}${inGifts}; ${lifetime}` };
      return { donorId: p.donorId, name: p.name, amount: last, lifetime, reason: `${last}; ${lifetime}` };
    }),
    countSentence: `${once.count.toLocaleString("en-US")} ${once.count === 1 ? "person matches" : "people match"}${why ? ` (${why})` : ""}.`,
  };
}

// The words for a period-total ranking's figure ("this year"), or null when the answer is not one:
// Ask's plan ranks people by money raised over a period and each person carries their own cents.
function periodTotalWords(ask) {
  const plan = ask && (ask.plan || ask.qplan);
  const people = answerPeople(ask);
  // ATLAS-13 item 6 (W-1128-Atlas-02): any "who" list over a period (who gave in January 2026), not only a ranking by
  // money, shows each person's own money in that period from Ask's rows, never a last gift dated outside it.
  if (!plan || plan.kind !== "who" || !plan.period || plan.period.kind === "all_time" || !people.length || !people.every(p => Number.isFinite(Number(p.cents)))) return null;
  const label = String((ask.figures && ask.figures.value && ask.figures.value.label) || "");
  const said = label.includes(" · ") ? label.split(" · ").slice(1).join(" · ").replace(/\s*\([^)]*\)\s*$/, "").trim() : "";
  if (said) return /^(?:\d|fy\b|q[1-4]\b|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(said) ? `in ${said}` : said;
  const K = { this_year: "this year", last_year: "last year", all_time: "in all", this_month: "this month", last_month: "last month" };
  return K[plan.period.kind] || "in the period asked";
}

// The group "Open list" opens: named for her question, kept by hand, so it is
// the same people every time it opens.
function groupName(text, today) {
  const q = String(text || "Atlas list").replace(/[?.!]+$/, "").replace(/\s+/g, " ").trim();
  const base = q.length > 52 ? q.slice(0, 52).replace(/\s+\S*$/, "") + "…" : q;
  return `${base} (${day(today).replace(/, \d{4}$/, "")})`;
}

// ── 2. ONE PERSON ──────────────────────────────────────────────────────────
// "Tell me about Marlowe": what is open (ATLAS-9: asks, gifts not yet thanked, the
// next meeting, the next step), then giving, conversations and About, each a line with where it lives.
async function personAnswer({ query, orgId, donorId, today, more = false, viewer = null }) {   // ATLAS-10: `more` is "Tell me more": every open item, more conversations
  // TRUTH-3: lifetime, the gift count and the last gift by the profile's rules (shared/numbers), never the stored rollup.
  const [d] = await query(`SELECT d.id, d.name, d.about_them, ROUND(${require("../../shared/numbers/lifetime").LIFETIME("d")}, 2) AS total_giving, ${require("../../shared/numbers/giftCount").GIFT_COUNT("d")} AS gift_count,
                                    (SELECT lg.amount FROM gifts lg WHERE lg.org_id = d.org_id AND lg.donor_id = d.id AND ${require("../../shared/numbers/money").GIFT("lg")} AND lg.date IS NOT NULL ORDER BY ${require("../../shared/numbers/lastGift").LAST_GIFT_ORDER.replace(/\bg\./g, "lg.")} LIMIT 1) AS last_gift_amount,
                                    (SELECT LEFT(lg.date, 10) FROM gifts lg WHERE lg.org_id = d.org_id AND lg.donor_id = d.id AND ${require("../../shared/numbers/money").GIFT("lg")} AND lg.date IS NOT NULL ORDER BY ${require("../../shared/numbers/lastGift").LAST_GIFT_ORDER.replace(/\bg\./g, "lg.")} LIMIT 1) AS last_gift_date, ${require("../../shared/numbers/firstGift").FIRST_DATE("d")} AS donor_since, d.stage, d.deceased, d.do_not_contact, d.kind
                             FROM donors d WHERE d.id=? AND d.org_id=? AND d.deleted_at IS NULL`, [donorId, orgId]);
  if (!d) return null;
  const first = String(d.name).split(/\s+/)[0];
  // ATLAS-8 item 5: the last conversation of any kind (the profile's rule, and a volunteer shift), and the About facts.
  const BR = require("./briefReads");
  const [convs, aboutLines] = await Promise.all([BR.lastConversations(query, orgId, donorId, more ? 10 : 3, today), BR.aboutFacts(query, orgId, donorId)]);
  const n = Number(d.gift_count) || 0;
  // ATLAS-23 items 3 and 4: what they gave this year, the org's year (thisYear.js) by the Donors list's net (periodAmounts).
  const yr = n ? await require("./thisYear").yearSpan(query, orgId) : null;
  const yrCents = yr ? (await require("../../shared/numbers/periodAmounts").periodCents(query, orgId, [donorId], yr, yr.today)).get(donorId) || 0 : 0;
  const yrLabel = yr ? String(yr.label).replace(/^this year\b/, "this fiscal year") : "";   // ATLAS-27 item 2: the period says which
  const yrWords = yr ? (yrCents > 0 ? `and ${usd(yrCents)} of it ${yrLabel}` : `and nothing yet ${yrLabel}`) : "";
  const giving = n
    ? `${first} has given ${usd(toCents(d.total_giving))} across ${n} ${n === 1 ? "gift" : "gifts"}, most recently ${usd(toCents(d.last_gift_amount))} on ${day(d.last_gift_date)}, ${yrWords}. Includes each of their own gifts on file, refunds taken off; soft credits are not in it.${d.donor_since ? ` Donor since ${day(String(d.donor_since).slice(0, 10))}.` : ""}`
    : `${first} has no gifts on record yet.`;
  const about = String(d.about_them || "").trim();
  const TYPE = BR.TYPE;
  // ATLAS-9 item 1: what is open leads (asks, gifts not yet thanked, the next meeting, the next step), then what happened.
  const open = await require("./briefOpen").openItems(query, orgId, donorId, { today, first, viewer, ...(more ? { show: 1000 } : {}) });
  // ATLAS-10 item 2: the profile's Next move, from the one function its panel reads (server/insights/nextMoveOf.js).
  // ATLAS-13 item 3: and the rail's Next step from the same function (withStep), never a second rule read here.
  const nm = await require("../insights/nextMoveOf").nextMoveOf(query, orgId, donorId, today || require("../../shared/numbers/orgTime").civilOf(new Date()).slice(0, 10), { withStep: true, viewer })
    .catch(e => { console.error("[atlas] next move:", e.message); return {}; });
  const MS = nm.move ? await import("../../shared/moveSentence.js") : null;
  const moveLine = nm.move ? { kind: "next_move", line: `Next move: ${MS.moveSentence(nm.move.item && nm.move.item.how, first, nm.move.title).replace(/\.$/, "")} (${nm.move.title}).`, link: { tab: "donor", donorId } }
    : nm.after && nm.after.thank ? { kind: "next_move", line: nm.after.household ? nm.after.household.line : `Next: thank ${first} for the ${nm.after.amount} gift on ${nm.after.day}.`, link: { tab: "donor", donorId, section: "giving" } }   // the profile's own words
    : null;
  // FIX-66 item 4: one Next line, as on the profile: while a gift waits for thanks the thank-you is the Next, and the
  // rail's open step comes after it (shared/numbers/nextMove.js).
  const stepWord = !nm.move && nm.after && nm.after.thank ? "After you thank them" : "Next step";
  const step = nm.step ? { kind: "next", line: `${stepWord}: ${String(nm.step.label).replace(/[.\s]+$/, "")}${nm.step.due ? `, ${nm.step.overdue ? "was due" : "due"} ${day(String(nm.step.due).slice(0, 10))}` : ""}.`, link: { tab: "donor", donorId, section: "thread" } } : null;
  const nexts = [moveLine, step].filter(Boolean);
  if (!nexts.length) nexts.push({ kind: "next", line: nm.preparing ? `There is no next step planned for ${first} yet, and Steward is still working out the next moves.` : `There is no next step planned for ${first}.`, link: { tab: "donor", donorId, section: "thread" } });
  // ATLAS-13 item 2: a conversation line is a sentence: its note whole up to 160 characters, else cut at a word with "…",
  // the quote closed and a full stop after it; its template ("A call on Nov 3, 2026, with a note on their timeline.") stands by.
  const W = require("../donors/briefWhole");
  // A cut never ends on a word that leads into more ("on the…"): those are taken off too.
  const LEADS = /\s+(?:as|by|of|to|for|with|from|in|on|at|about|into|than|via|and|or|but|nor|so|because|if|that|which|while|the|a|an|her|his|their|our|my|your)$/i;
  const quoteOf = n => { const t = String(n || "").replace(/\s+/g, " ").trim(); if (t.length <= 160) return t.replace(/[.\s]+$/, "");
    let c = t.slice(0, 160).replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, ""); for (let i = 0; i < 4 && LEADS.test(c); i++) c = c.replace(LEADS, "").replace(/[,;:\s]+$/, ""); return c + "…"; };
  const convLines = convs.filter((c, i) => convs.findIndex(x => x.id === c.id) === i).map(c => ({ kind: "conversation", id: c.id,
    line: `${TYPE[c.type] || "Conversation"}, ${day(c.date)}${String(c.note || "").trim() ? `: “${quoteOf(c.note)}”.` : "."}`,
    fallback: `${TYPE[c.type] || "A conversation"} on ${day(c.date)}${String(c.note || "").trim() ? ", with a note on their timeline" : ""}.`, link: { tab: "donor", donorId, section: c.section || "timeline" } }));
  const facts = [
    ...open,
    ...nexts,
    { kind: "giving", line: giving, link: { tab: "donor", donorId, section: "giving" } },
    ...(convLines.length ? convLines : [{ kind: "conversation", line: "No conversation logged yet.", link: { tab: "donor", donorId, section: "timeline" } }]),
    about ? { kind: "about", line: `About ${first}: ${about.replace(/\s+/g, " ")}${/[.!?]["”’)]*$/.test(about) ? "" : "."}`, fallback: `${first} has an About note on their record.`, link: { tab: "donor", donorId } }
      : { kind: "about", line: `Nobody has written an About note for ${first} yet.`, link: { tab: "donor", donorId } },
    // ATLAS-5 (W-1108-Atlas-02X): each note once, by its id.
    ...aboutLines.map(l => ({ kind: "about", line: `${l}.`, link: { tab: "donor", donorId } })),
  ];
  if (more) facts.push(...await moreFacts(query, orgId, donorId, first));   // ATLAS-11 item 3: what the brief doesn't say
  if (d.deceased) facts.unshift({ kind: "care", line: `${d.name} is marked as deceased.`, link: { tab: "donor", donorId } });
  else if (d.do_not_contact) facts.unshift({ kind: "care", line: `${d.name} is marked do not contact.`, link: { tab: "donor", donorId } });
  // ATLAS-12 item 6: a brief opens as a brief: who they are and their giving shape, the last conversation, the next move.
  const opening = more ? null : require("./briefAsk").summary({ name: d.name, first, isOrg: d.kind === "organisation", giftCount: n,
    lifetime: usd(toCents(d.total_giving)), lastAmount: usd(toCents(d.last_gift_amount)), lastDay: d.last_gift_date, yearWords: yrWords, since: d.donor_since ? String(d.donor_since).slice(0, 10) : null,
    rhythm: n >= 3 ? await rhythmWords(query, orgId, donorId, today).catch(() => "") : "", convs, next: moveLine || step ? nexts[0].line : null, day });
  // ATLAS-13 item 2: every line a whole sentence, or its template sentence, never a fragment (briefWhole.js).
  const whole = W.wholeFacts(facts);
  const opened = more ? null : W.wholeText(opening, `${d.name} is on file. ${giving}`);
  return { donorId, name: d.name, about, spoke: more ? `Here's everything Steward holds on ${endOnName(d.name)}` : opened, facts: whole.facts, today, more, ...(whole.replaced.length ? { replaced: whole.replaced } : {}) };
}

// The profile's Giving rhythm phrase ("about every month", "every December"): drift.js over their gifts, as the rail reads it.
async function rhythmWords(query, orgId, donorId, today) {
  const DR = require("../../shared/numbers/drift");
  const day0 = today || new Date().toISOString().slice(0, 10);
  const gs = await query(`SELECT LEFT(g.date,10) AS date, g.amount::text AS amount FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ${require("../../shared/numbers/giftCount").KEPT("g")} AND LEFT(g.date,10) <= ? AND ${require("../../shared/numbers/money").MONEY("g")}`, [orgId, donorId, day0]);
  const a = DR.assessDrift(gs.map(g => ({ date: g.date, amount: Number(g.amount) })), day0);
  return a && a.basis && DR.rhythmOf(a) !== "none" ? DR.rhythmPhrase(a) : "";
}

// ATLAS-11 item 3 (Jarvis: "Tell me more adds nothing"): Tell me more on a person adds what the
// brief never says: how to reach them (contactDetails.js, the profile's Contact section) and their
// gift history, newest first, each gift by the one rule (money.js GIFT) with where it went.
const HISTORY = 12;
async function moreFacts(query, orgId, donorId, first) {
  const [[c], gifts, [n]] = await Promise.all([
    query(`SELECT email, email2, phone, mobile, address, address2, city, state, zip, country FROM donors WHERE id=? AND org_id=?`, [donorId, orgId]).catch(() => [null]),
    query(`SELECT g.id, LEFT(g.date, 10) AS date, ROUND(g.amount * 100)::bigint AS cents, COALESCE(c.name, f.name) AS place
             FROM gifts g LEFT JOIN campaigns c ON c.id = g.campaign_id AND c.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
            WHERE g.org_id=? AND g.donor_id=? AND ${require("../../shared/numbers/money").GIFT("g")} AND g.date IS NOT NULL
            ORDER BY ${require("../../shared/numbers/lastGift").LAST_GIFT_ORDER} LIMIT ${HISTORY}`, [orgId, donorId]).catch(() => []),
    query(`SELECT COUNT(*)::int AS n FROM gifts g WHERE g.org_id=? AND g.donor_id=? AND ${require("../../shared/numbers/money").GIFT("g")} AND g.date IS NOT NULL`, [orgId, donorId]).catch(() => [{ n: 0 }]),
  ]);
  const CD = await import("../../shared/contactDetails.js");
  const ways = CD.contactLines(c || null);
  const reach = [ways.email && `email ${ways.email}`, ways.email2 && `also ${ways.email2}`, ways.phone && `phone ${ways.phone}`, ways.mobile && `mobile ${ways.mobile}`, ways.address && `address ${ways.address}`].filter(Boolean);
  const out = [{ kind: "contact", line: reach.length ? `To reach ${first}: ${reach.join("; ")}.` : `Steward has no email, phone or address for ${first}.`, link: { tab: "donor", donorId, section: "contact" } }];
  gifts.forEach((g, i) => out.push({ kind: "gift", id: g.id, line: `${i === 0 ? "Gift history: " : ""}${usd(Number(g.cents))} on ${day(g.date)}${g.place ? `, ${g.place}` : ""}.`, link: { tab: "donor", donorId, section: "giving" } }));
  const total = Number(n && n.n) || 0;
  if (total > gifts.length) out.push({ kind: "gift", line: `And ${total - gifts.length} earlier ${total - gifts.length === 1 ? "gift" : "gifts"} on their Giving tab.`, link: { tab: "donor", donorId, section: "giving" } });
  return out;
}

// ── 3. A GIFT SHE NAMED THAT IS NOT ON RECORD ──────────────────────────────
// "Thank him for his $10,000 gift": the cents she said, when no gift or
// pledge of that amount from this person is on record. null when there is
// no amount in her words, or the record has it.
async function unrecordedAmount({ query, orgId, donorId, words, amountFromWords }) {
  const cents = amountFromWords(String(words || ""));
  if (!cents) return null;
  const dollars = cents / 100;
  const [g] = await query(`SELECT 1 AS x FROM gifts WHERE org_id=? AND donor_id=? AND ABS(amount - ?) < 0.005 LIMIT 1`, [orgId, donorId, dollars]).catch(() => []);
  if (g) return null;
  const [p] = await query(`SELECT 1 AS x FROM pledges WHERE org_id=? AND donor_id=? AND ABS(amount - ?) < 0.005 LIMIT 1`, [orgId, donorId, dollars]).catch(() => []);
  return p ? null : cents;
}

// ── 4. LINKING TWO PEOPLE ──────────────────────────────────────────────────
// The relation, when her words say it. None: the picker asks her.
function linkKind(words) {
  const t = String(words || "").toLowerCase();
  if (/\b(spouse|spouses|married|wife|husband)\b/.test(t)) return "spouse";
  if (/\b(partner|partners)\b/.test(t)) return "partner";
  if (/\b(works at|works for|employee of|employer)\b/.test(t)) return "works_at";
  if (/\b(owns|owner of)\b/.test(t)) return "owner";
  if (/\b(household|live together|lives with)\b/.test(t)) return "household";
  if (/\b(sister|brother|sibling|mother|father|son|daughter|cousin|aunt|uncle|family|related)\b/.test(t)) return "family";
  return null;
}
const LINK_WORD = { spouse: "spouses", partner: "partners", works_at: "works at", owner: "owner", household: "one household", family: "family" };

const LINK_CHOICES = [["spouse", "Spouses", "Married; one household"], ["partner", "Partners", "One household"], ["family", "Family", "Related, separate households"],
  ["household", "Same household", "Live together"], ["works_at", "Works at", "A person and the organization they work for"]];
const recordFirstLine = (amount, name) => `I don't see a ${amount} gift from ${name} on record, so I didn't write a thank-you for it. Record it first: tap to record, then ask me for the thank-you.`;

// ── WHAT THE BROWSER GETS ──────────────────────────────────────────────────
// The list's every id stays on the server (Open list reads them); the dialog
// gets the names it shows.
function publicAnswer(a) {
  if (!a || typeof a !== "object") return null;
  if (a.type === "list") return { type: "list", question: a.question, count: a.count, unit: a.unit || null, reason: a.reason, more: a.more, people: a.people, countSentence: a.countSentence, groupId: a.groupId || null };
  if (a.type === "agent") return { type: "agent", question: a.question, count: a.count, ...(a.head ? { head: a.head } : {}), more: a.more, people: a.people, figures: a.figures || [], choices: a.choices || [], leftOut: a.leftOut || null, basis: a.basis || null, groupId: a.groupId || null };   // AGENT-6
  if (a.type === "person") return { type: "person", donorId: a.donorId, name: a.name, about: a.about, facts: a.facts };
  // ATLAS-8: a why answer's people, each with their reason and what is at stake, and the total of what is drawn.
  if (a.type === "why") return { type: "why", count: a.count, more: a.more, total: a.total, totalCents: a.totalCents, definition: a.definition, stakeWord: a.stakeWord || null,   // ATLAS-9: "lifetime" on a population's call list
    people: (a.people || []).map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason, atStake: p.atStake, cents: p.cents })) };
  // ATLAS-8: a Home figure, each part named. ATLAS-20b: a figure with no parts is no figure (the line still says it); the
  // browser draws `parts`, and a saved answer without them broke the panel on every open of the conversation it was kept in.
  if (a.type === "figure") return Array.isArray(a.parts) && a.parts.length ? { type: "figure", parts: a.parts } : null;
  // ATLAS-11 item 1: "Did you mean Annual Fund 2026 or Annual Fund 2025?", each a question she can send with one press.
  if (a.type === "choices") return { type: "choices", options: (a.options || []).map(o => ({ label: o.label, ask: o.ask })) };
  return null;
}

// ── TELL ME MORE: THE CONVERSATION GOES ON ─────────────────────────────────
// The request before this one, read for who it was about, so "what did she
// give last year?" after "tell me about Marlowe" is about Marlowe.
// FIX-232: as she may read it now (whose.js keptFor). About somebody, and nobody is left: nothing came before.
async function priorContext({ query, orgId, userId, followsId, parse, viewer }) {
  if (!followsId) return null;
  const [m] = await query("SELECT id, read, donor_ids FROM voice_memos WHERE id=? AND org_id=? AND created_by=? AND source LIKE 'atlas%'", [String(followsId), orgId, userId]);
  if (!m) return null;
  const read = parse(m.read) || {};
  const WH = require("./whose"), kept = await WH.keptFor(viewer, orgId, m, parse);
  if (kept.gone) return null;
  const answers = kept.answers;
  const person = answers.reverse().find(a => a && a.type === "person");
  const list = answers.find(a => a && Array.isArray(a.people) && (a.type === "list" || a.type === "why" || a.type === "agent"));   // ATLAS-8: a why answer's people are its list
  const ids = kept.ids;
  let last = person ? { id: person.donorId, name: person.name } : null;
  if (!last && ids.length) { const [d] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=?", [ids[ids.length - 1], orgId]); if (d) last = { id: d.id, name: d.name }; }
  const people = list ? list.people.map(p => ({ id: p.donorId, name: p.name })) : last ? [last] : [];
  const topic = answers.some(a => a && a.topic === "campaign") ? "campaign" : null;   // ATLAS-12 item 3: "and the Gala?" stays on campaigns
  // ATLAS-22 item 4: "how much of that was refunded?" keeps the answer's days; "the third one" after a brief resolves
  // against the newest list in the conversation (listBack.js walks the chain back), not only the answer just above.
  const withPeriod = answers.find(a => a && a.period && a.period.from && a.period.to);
  const period = withPeriod ? { from: withPeriod.period.from, to: withPeriod.period.to, words: withPeriod.period.words || null } : null;
  let lastList = null, lastCount = null;
  if (!list) {
    const found = await require("./listBack").latestWithPeople(query, orgId, (read.atlas || {}).follows, parse, viewer).catch(() => null);
    if (found && Array.isArray(found.answer.people)) { lastList = found.answer.people.map(p => ({ donorId: p.donorId, name: p.name })); lastCount = Number(found.answer.count) || null; }
  }
  return { id: m.id, took: await WH.tookBack(orgId, m.id), onPage: last, topic, ...(period ? { period } : {}), context: { ...(last ? { lastPerson: last } : {}), people, ...(list ? { list: list.people.map(p => ({ donorId: p.donorId, name: p.name })), listCount: Number(list.count) || null } : {}), ...(lastList ? { lastList, listCount: lastCount } : {}) } };
}

module.exports = { periodTotalWords, matchWindow, LINK_CHOICES, recordFirstLine, publicAnswer, priorContext, listAnswer, answerPeople, groupName, personAnswer, unrecordedAmount, linkKind, LINK_WORD, MAX_IDS, SHOWN };
