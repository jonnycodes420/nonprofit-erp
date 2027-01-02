// dataHealth.js · CLEAN-1. Clean data without the dread.
//
// The pure half of Data health: nothing here touches the database, so the
// route, the nightly run, the import hook and the tests all read the SAME
// definitions. What it decides:
//
//   findDuplicatePairs   likely pairs inside ONE org's rows, each with its
//                        reasons in plain words and a confidence of high,
//                        medium or low (never a number).
//   tidyAddress          a US address standardised offline (parse-address,
//                        no outside call), or "can't read it", never a guess.
//   emailIssues          bounced, fails a syntax check, a common typo domain
//                        (with the suggested fix), a role address for a person.
//   NCOA                 the file we hand a licensed vendor, and the reader for
//                        the file they hand back (standard move codes).
//
// Steward suggests; staff apply. Nothing in this file writes anything.
"use strict";

const parseAddress = require("parse-address");
// HOTFIX-RHYTHM: only a real, personal email or phone matches two people.
const RV = require("./realValues");
const { mayBeTwo, MIDDLES } = require("./mayBeTwo");   // FIX-307

// ── Names ──────────────────────────────────────────────────────────────────
const NICKNAMES = [
  ["robert", "bob", "rob", "bobby"], ["william", "bill", "will", "billy"], ["richard", "rick", "dick", "rich"],
  ["james", "jim", "jimmy"], ["john", "jack", "johnny"], ["michael", "mike"], ["elizabeth", "liz", "beth", "betty", "eliza"],
  ["margaret", "maggie", "meg", "peggy"], ["katherine", "kate", "kathy", "katie", "catherine"], ["thomas", "tom", "tommy"],
  ["joseph", "joe"], ["daniel", "dan", "danny"], ["david", "dave"], ["christopher", "chris"], ["patricia", "pat", "patty"],
  ["jennifer", "jen", "jenny"], ["susan", "sue", "susie"], ["deborah", "deb", "debbie"], ["anthony", "tony"],
  ["edward", "ed", "eddie", "ted"], ["charles", "charlie", "chuck"], ["samuel", "sam"], ["alexander", "alex"],
  ["benjamin", "ben"], ["nicholas", "nick"], ["steven", "steve", "stephen"], ["matthew", "matt"], ["andrew", "andy", "drew"],
  ["rebecca", "becky"], ["victoria", "vicky", "tori"], ["theodore", "ted", "teddy"], ["jonathan", "jon"],
];
const NICK = new Map();
NICKNAMES.forEach((group, i) => group.forEach(n => NICK.set(n, i)));
const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "rev", "prof", "jr", "sr", "ii", "iii", "iv"]);

function normName(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
function nameTokens(s) { return normName(s).split(" ").filter(t => t && !HONORIFICS.has(t)); }

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0]; dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const t = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return dp[a.length];
}

// How two names relate, in the words a person would use. null = not similar.
//   same        identical once case, punctuation and titles are set aside
//   initial     the same first and last name, one has a middle name or initial
//   nickname    Bob and Robert, with the same last name
//   spelling    one or two letters apart
function nameRelation(a, b) {
  const ta = nameTokens(a), tb = nameTokens(b);
  if (!ta.length || !tb.length) return null;
  const ja = ta.join(" "), jb = tb.join(" ");
  if (ja === jb) return "same";
  const fa = ta[0], fb = tb[0], la = ta[ta.length - 1], lb = tb[tb.length - 1];
  if (ta.length >= 2 && tb.length >= 2 && fa === fb && la === lb) return "initial";
  if (la === lb && ta.length >= 2 && tb.length >= 2 && NICK.has(fa) && NICK.get(fa) === NICK.get(fb)) return "nickname";
  if (ja.length >= 8 && jb.length >= 8 && editDistance(ja, jb, 2) <= 2) return "spelling";
  // FIX-33: two shapes a real export plants that none of the above saw.
  // "Bar Morales" / "Barbara Morales": a first name cut short (three letters
  // or more, same last name). "Alexander Sanders-Johnson" / "Alexander
  // Sanders": the same first name, one surname a part of the other's
  // double-barrelled one. Both only ever make a PAIR for a person to judge.
  if (ta.length >= 2 && tb.length >= 2) {
    const short = fa.length < fb.length ? fa : fb, long = fa.length < fb.length ? fb : fa;
    if (la === lb && short.length >= 3 && short !== long && long.startsWith(short)) return "shortened";
    const rawLast = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().split(/\s+/).pop() || "";
    const pa = rawLast(a).split("-").filter(Boolean), pb = rawLast(b).split("-").filter(Boolean);
    if (fa === fb && (pa.length > 1 || pb.length > 1) && la !== lb
        && (pa.length > 1 ? pa.includes(rawLast(b)) : pb.includes(rawLast(a)))) return "surname";
  }
  return null;
}
const NAME_WORDS = {
  same: "same name",
  initial: "names differ by a middle initial",
  nickname: "one name is a nickname of the other",
  spelling: "names differ by a letter or two",
  shortened: "one first name is the other cut short",
  surname: "one surname is part of the other's double surname",
};

const lowerEmail = e => String(e || "").trim().toLowerCase();
const phoneKey = p => { const d = String(p || "").replace(/\D+/g, ""); const t = d.length === 11 && d[0] === "1" ? d.slice(1) : d; return t.length === 10 ? t : null; };
function addressKey(d) {
  const line = normName(d.address).replace(/\b(street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|boulevard|blvd|place|pl)\b/g, "").replace(/\s+/g, " ").trim();
  const zip = String(d.zip || "").replace(/\D+/g, "").slice(0, 5);
  const city = normName(d.city);
  if (!line || !/\d/.test(line) || (!zip && !city)) return null;
  return line + "|" + (zip || city);
}
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// The rules, strongest first. Each returns {confidence, reason} or null.
// A pair takes the strongest rule it meets; every rule it meets is a reason.
//   high    same email + similar name · same phone + similar name ·
//           same address + same name
//   medium  same email, different names (a couple sharing one inbox) ·
//           same address + similar name · similar name in the same household
//   low     similar name + same employer · same phone, different names
//   (FIX-59, when the caller hands in `near`, shared/nearNames.js's one
//   near-duplicate reader:)
//   low     a near-duplicate by name alone (a letter apart, a nickname) with
//           nothing else in common, said as such
//   (FIX-294, when the caller hands in `says`, writtenApart.js: how the names
//   were written, which the comparison above sets aside:)
//   medium at most   Mrs. or Jr. on one side only · a namesake of either is on
//           file (Mr. and Mrs. Rex Vane, and a plain Rex Vane)
//   never   Mr. and Mrs., Sr. and Jr., whatever else they share
//   (FIX-307, when the caller hands in `oneFirst`, nearNames.js surelyOneFirst:)
//   medium at most   two first names that may be two people (Paul and Paula) · two different middle names · a couple's
//           own record beside one of them · a short name between
//           two people (Ted, beside an Edward and a Theodore)
//   never   two different full first names on one surname ("Jay Acorn" and
//           "Jami Acorn" at one address): a possible family, returned as
//           { family: true } for the Possible families line · a shared phone
//           and nothing else
const RANK = { high: 3, medium: 2, low: 1 };
// ATLAS-10 item 6: both have given, and their giving spans (first to last gift) overlap or come
// within a year of each other.
const dayNum = v => { const t = Date.parse(String(v || "").slice(0, 10) + "T00:00:00Z"); return Number.isFinite(t) ? t / 86400000 : null; };
function givingOverlaps(a, b) {
  const span = p => { const l = dayNum(p.last_gift_date); const f = dayNum(p.first_gift_date) ?? l; return Number(p.gift_count) > 0 && l != null ? [f, l] : null; };
  const x = span(a), y = span(b);
  return !!x && !!y && Math.max(x[0], y[0]) <= Math.min(x[1], y[1]) + 365;
}
const ONE_SIDE = "one was written with a title or suffix and the other without", NAMESAKE = "somebody else here has the same name", BETWEEN = "the name fits two people here";
function judgePair(a, b, opts = {}) { return asWritten(judgeNames(a, b, opts), opts.says ? opts.says(a, b) : null); }
// What the names as written make of a judged pair (FIX-294). A family (two first names) is not asked.
function asWritten(j, said) {
  if (!j || j.family || !said) return j;
  return said === "two" ? null : { ...j, confidence: RANK[j.confidence] > RANK.medium ? "medium" : j.confidence, reasons: [...j.reasons, ONE_SIDE] };
}
// The pair with the names' titles and suffixes set aside. `alike`: the two names are one name, or nearly.
function judgeNames(a, b, { near = null, shared = null, oneFirst = null, says = null } = {}) {
  let rel = nameRelation(a.name, b.name);
  // HOTFIX-RHYTHM: "Gary Clark" and "Mary Clark", "Mark White" and "Mary
  // White", are a letter apart and two people. A first name that differs in
  // its first letter, or a short one with one letter swapped for another, is
  // a different name, not a typo. A letter left out or added (Theresa and
  // Teresa, CLEAN-1's medium pair) is still a spelling.
  const twoNames = (() => {
    const ta = nameTokens(a.name), tb = nameTokens(b.name);
    const fa = ta[0] || "", fb = tb[0] || "";
    const swapped = fa.length === fb.length && fa.length <= 5 && [...fa].filter((ch, i) => ch !== fb[i]).length === 1;
    return ta.length >= 2 && tb.length >= 2 && ta[ta.length - 1] === tb[tb.length - 1] && fa !== fb && (fa[0] !== fb[0] || swapped);
  })();
  if (rel === "spelling" && twoNames) rel = null;
  const nd = near ? near(a.name, b.name) : null;
  let family = false;
  if (near) {
    const ta = nameTokens(a.name), tb = nameTokens(b.name);
    const sameLast = ta.length >= 2 && tb.length >= 2 && ta[ta.length - 1] === tb[tb.length - 1];
    // a first name cut short ("Mar"/"Maria") or a short one a letter off
    // ("Kim"/"Kym") is still one person's; two names further apart are two people
    const fa = ta[0], fb = tb[0];
    const cut = fa.length < fb.length ? fb.startsWith(fa) : fa.startsWith(fb);
    if (sameLast && fa !== fb && fa.length >= 2 && fb.length >= 2 && !cut && editDistance(fa, fb, 2) >= 2 && !nd
        && (rel === "spelling" || rel === null)) { family = true; rel = null; }
    else if (!rel && nd && (nd.why === "nickname" || (nd.why === "spelling" && !twoNames))) rel = nd.why;
  }
  // HOTFIX-RHYTHM: a blank, a placeholder ("n/a", 000-000-0000) or a value
  // many different names share (an office line) is no one's, and matches no one.
  const emailsA = RV.ownEmails(a, shared);
  const emailsB = new Set(RV.ownEmails(b, shared));
  const sameEmail = emailsA.some(e => emailsB.has(e));
  const phonesA = RV.ownPhones(a, shared);
  const phonesB = new Set(RV.ownPhones(b, shared));
  const samePhone = phonesA.some(p => phonesB.has(p));
  const ak = addressKey(a), bk = addressKey(b);
  const sameAddress = !!ak && ak === bk;
  const sameHousehold = !!a.household_id && a.household_id === b.household_id;
  const emp = s => normName(s);
  const sameEmployer = !!emp(a.employer) && emp(a.employer) === emp(b.employer);

  const reasons = [];
  let confidence = null;
  const meet = (c, words) => { reasons.push(words); if (!confidence || RANK[c] > RANK[confidence]) confidence = c; };
  const nameWords = rel ? NAME_WORDS[rel] : "different names";
  if (sameEmail && rel) meet("high", `same email, ${nameWords}`);
  if (samePhone && rel) meet("high", `same phone, ${nameWords}`);
  if (sameAddress && rel === "same") meet("high", "same address, same name");
  if (sameEmail && !rel) meet("medium", "same email, different names");
  if (sameAddress && rel && rel !== "same") meet("medium", `same address, ${nameWords}`);
  if (sameHousehold && rel) meet("medium", `same household, ${nameWords}`);
  if (sameEmployer && rel) meet("low", `same employer, ${nameWords}`);
  if (family) {
    // a family is offered as one, never as a duplicate; one already in a
    // household together has nothing to offer
    if (sameHousehold || !(sameAddress || sameEmail || samePhone)) return null;
    return { family: true, reasons: [sameAddress && "same address", sameEmail && "same email", samePhone && "same phone"].filter(Boolean).map(w => `${w}, two different first names`) };
  }
  if (samePhone && !rel && !near) meet("low", "same phone, different names");
  // ATLAS-10 item 6 (W-1124, "Osric Ravensmere appears twice in the Lapsing list with different emails"):
  // the same full name, two different emails, and both giving in the same stretch of years is one
  // person entered twice far more often than two people, so it is offered, and says why.
  // Low, and only in one state: a common name in one region is often two people (a 1,000-donor real-shaped
  // file has three William Hills), so it is said for a person to check and ranks after every stronger pair.
  const stateOf = p => String(p.state || "").trim().toUpperCase();
  const sameState = !stateOf(a) || !stateOf(b) || stateOf(a) === stateOf(b);
  if (rel === "same" && !sameEmail && sameState && givingOverlaps(a, b)) meet("low", "same name, different emails, both giving in the same years: check before merging");
  // HOTFIX-RHYTHM: a name alone is a pair only when nothing says two people:
  // "Mary Wilson" and "Mark Wilson" at two addresses, with two emails, are two.
  // HONEST-16: the same name exactly is the plainest case of that, and nearNames.js answers null for it.
  const alone = nd ? nd.sentence : near && rel === "same" ? "the names are the same" : null;
  if (!confidence && alone && rel && !RV.contradicts(a, b, { shared, addressKey })) meet("low", `name only: ${alone}; no address, phone or email in common`);
  if (!confidence) return null;
  const two = rel && oneFirst ? mayBeTwo(a, b, oneFirst, says ? says.merged : undefined) : null;
  if (two) { reasons.push(two); if (RANK[confidence] > RANK.medium) confidence = "medium"; }
  // `middles`: two people of one name who share an email, a phone or an address, which the sure read compares too
  return { confidence, reasons: joinReasons(reasons), alike: !!rel, middles: two === MIDDLES && (sameEmail || samePhone || sameAddress) };
}
// SWEEP-2: "same address, names differ by a letter or two; same household,
// names differ by a letter or two" said the name twice. Reasons that end in
// the same words are one reason: "same address and household, names differ …".
function joinReasons(reasons) {
  const order = [], by = new Map();
  for (const r of new Set(reasons)) {
    const m = /^same ([a-z]+), (.+)$/.exec(r);
    if (!m) { order.push(r); continue; }
    if (!by.has(m[2])) { by.set(m[2], []); order.push({ tail: m[2] }); }
    by.get(m[2]).push(m[1]);
  }
  return order.map(o => {
    if (typeof o === "string") return o;
    const w = by.get(o.tail);
    return `same ${w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}` : w[0]}, ${o.tail}`;
  });
}

// Likely pairs among ONE org's rows. The caller passes only that org's rows;
// a row from another org is refused here as well, so a mistake upstream can
// never pair two organisations' people.
function findDuplicatePairs(rows, opts = {}) { return findPairs(rows, opts).pairs; }
// FIX-75 item 1: `sameGift` (pair key -> { amount, date, method }) are records of one name that each hold the same gift;
// `giftDismissed` the pairs answered "Not a duplicate" with that gift in front of her (routes/dataHealth.js).
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function sameGiftWords(g) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(g.date || ""));
  const amt = require("../connections/sameGift").dollarsOf(g.cents);
  return `same name, and both hold the same ${amt}${g.method ? ` ${String(g.method).toLowerCase()}` : ""} gift${m ? ` on ${MON3[+m[2] - 1]} ${+m[3]}` : ""}`;
}
function findPairs(rows, { orgId, dismissed = new Set(), near = null, oneFirst = null, says = null, familiesDismissed = new Set(), linked = new Set(), sure = false, sameGift = new Map(), giftDismissed = new Set() } = {}) {
  const live = rows.filter(d => !d.deleted_at && !d.erased_at && (!orgId || d.org_id === orgId));
  if (orgId && live.length !== rows.filter(d => !d.deleted_at && !d.erased_at).length) {
    throw new Error("findDuplicatePairs: rows from another org");
  }
  const shared = RV.sharedValues(live);
  const candidates = new Set();
  const block = (keyFn, into = candidates, among = live) => {
    const m = new Map();
    for (const d of among) for (const k of [].concat(keyFn(d) || [])) {
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(d);
    }
    for (const list0 of m.values()) {
      // ATLAS-24 item 5 (Jarvis, 12 and 13 Dec: "Duplicate pairs are records paired with themselves"): a record whose two
      // emails or two phones are one value (a merge keeps the losing email as the second one) sits in its own bucket
      // twice; it is one record, and a record is never its own duplicate.
      const list = [...new Map(list0.map(d => [d.id, d])).values()];
      if (list.length < 2 || list.length > 50) continue;   // a shared office line is not 50 duplicates
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].id !== list[j].id) into.add(pairKey(list[i].id, list[j].id));
    }
  };
  block(d => RV.ownEmails(d, shared).map(e => "e:" + e));
  block(d => RV.ownPhones(d, shared).map(p => "p:" + p));
  block(d => { const k = addressKey(d); return k ? "a:" + k : null; });
  // ATLAS-26: every "high" pair shares an email, a phone or an address (judgePair), so a reader that only wants those
  // (sure: true) compares no one on a name, a household or an employer: 25,000 people in milliseconds, not four seconds.
  const loose = (...to) => {
  block(d => d.household_id ? "h:" + d.household_id : null, ...to);
  block(d => normName(d.employer) ? "w:" + normName(d.employer) : null, ...to);
  // Names: same last name and the same first letter puts two people in one
  // bucket, so a spelling slip is found without comparing everyone to everyone.
  block(d => { const t = nameTokens(d.name); return t.length ? "n:" + t[t.length - 1].slice(0, 4) + "|" + t[0][0] : null; }, ...to);
  // FIX-59: the same first name and a last name a letter apart early on
  // ("Hollanby"/"Holanby" fall in two buckets above)
  if (near) block(d => { const t = nameTokens(d.name); return t.length >= 2 ? "f:" + t[0] + "|" + t[t.length - 1].slice(0, 2) : null; }, ...to);
  };
  if (!sure) loose();

  const byId = new Map(live.map(d => [d.id, d]));
  for (const key of sameGift.keys()) { const [x, y] = key.split("|"); if (byId.has(x) && byId.has(y)) candidates.add(key); }
  // FIX-294 item 2: with Mr., Mrs. and a plain Rex Vane, nobody can tell whose record the plain one is. `apart`: everybody whose
  // namesake is somebody else, worked out before a dismissal is looked at: a pair she said no to is still two people, and with
  // two plain ones it is her no that says so.
  const apart = new Set(), sures = [], judged = new Map();
  const no = key => dismissed.has(key) || giftDismissed.has(key);
  const look = (key) => {
    const [x, y] = key.split("|"), a = byId.get(x), b = byId.get(y), names = judgeNames(a, b, { near, shared, oneFirst, says }), said = names && says ? says(a, b) : null;
    if (names ? names.alike && !names.family : no(key) && nameRelation(a.name, b.name) === "same") { if (said === "two" || (names && names.middles) || no(key)) apart.add(x).add(y); else if (names.confidence === "high") sures.push([x, y]); }
    judged.set(key, { names, j: asWritten(names, said) });
  };
  for (const key of candidates) look(key);
  for (const key of [...dismissed, ...giftDismissed]) if (!judged.has(key) && key.split("|").every(id => byId.has(id))) look(key);   // they may share no more than a name
  // a sure read compares nobody on a name alone, so there the few whose names say something are compared here
  if (sure && says) {
    const more = new Set();
    loose(more, live.filter(says.any || (() => true)));
    for (const key of more) if (!candidates.has(key)) {
      const [a, b] = key.split("|").map(id => byId.get(id));
      if (!(apart.has(a.id) && apart.has(b.id)) && says(a, b) === "two" && nameRelation(a.name, b.name)) look(key);
    }
  }
  const unsure = new Set(apart);
  for (const [x, y] of sures) { if (apart.has(x)) unsure.add(y); if (apart.has(y)) unsure.add(x); }
  // FIX-307: a record surely the same as two others, who may be two people, isn't surely either's
  const between = new Set(), withs = new Map();
  if (oneFirst) {
    for (const [x, y] of sures) for (const [p, o] of [[x, y], [y, x]]) withs.set(p, [...(withs.get(p) || []), byId.get(o)]);
    // fifty copies of one name are one question, not a thousand
    const asWas = d => JSON.stringify([d.kind, d.person_types, ...[d, ...(says ? says.merged(d) : [])].map(m => [m.name, m.middle_name, m.file_name_as_written])]);
    for (const [x, all] of withs) { const l = [...new Map(all.map(d => [asWas(d), d])).values()]; if (l.some((p, i) => l.slice(i + 1).some(o => mayBeTwo(p, o, oneFirst, says ? says.merged : undefined)))) between.add(x); }
  }

  const pairs = [], families = [];
  for (const key of candidates) {
    const gift = sameGift.get(key) && !giftDismissed.has(key) ? sameGift.get(key) : null;
    if (giftDismissed.has(key) || (dismissed.has(key) && !gift)) continue;
    const [x, y] = key.split("|");
    const a = byId.get(x), b = byId.get(y);
    const { names } = judged.get(key);
    let { j } = judged.get(key);
    if (j && j.confidence === "high" && (unsure.has(x) || unsure.has(y))) j = { ...j, confidence: "medium", reasons: [...j.reasons, NAMESAKE] };
    if (j && j.confidence === "high" && (between.has(x) || between.has(y))) j = { ...j, confidence: "medium", reasons: [...j.reasons, BETWEEN] };
    if (!j && names && linked.has(key)) j = names;   // Mr. and Mrs. linked as spouses are still the family they are, below
    if (gift && (!j || j.family)) j = { confidence: "medium", reasons: [] };
    if (!j) continue;
    if (gift) j = { ...j, confidence: RANK[j.confidence] >= RANK.medium ? j.confidence : "medium", reasons: [sameGiftWords(gift), ...j.reasons.filter(r => !/^name only/.test(r))] };
    // PEOPLE-1: two people linked as spouse or partner are family, never a duplicate.
    if (linked.has(key)) { if (!familiesDismissed.has(key)) families.push({ key, a: a.id, b: b.id, reasons: ["Linked as spouse or partner"] }); continue; }
    if (j.family) { if (!familiesDismissed.has(key)) families.push({ key, a: a.id, b: b.id, reasons: j.reasons }); continue; }
    const crossHousehold = !!a.household_id && !!b.household_id && a.household_id !== b.household_id;
    pairs.push({ key, a: a.id, b: b.id, confidence: j.confidence, reasons: j.reasons, crossHousehold });
  }
  pairs.sort((p, q) => RANK[q.confidence] - RANK[p.confidence] || p.key.localeCompare(q.key));
  families.sort((p, q) => p.key.localeCompare(q.key));
  return { pairs, families };
}

// ── Merge: which value wins, field by field ─────────────────────────────────
// The fields a person chooses between on the side-by-side screen. Every other
// column follows a fixed rule in the route (system ids fill blanks, flags OR,
// tags and custom fields union) and is listed in the merge report.
const MERGE_FIELDS = [
  ["name", "Name"], ["kind", "Kind"], ["salutation", "Salutation"], ["middle_name", "Middle name"], ["suffix", "Suffix"],
  ["contact_name", "Contact at the organisation"], ["spouse_name", "Spouse"],
  ["email", "Email"], ["email2", "Second email"], ["phone", "Phone"], ["mobile", "Mobile"],
  ["address", "Street address"], ["address2", "Apt, suite"], ["city", "City"], ["state", "State"], ["zip", "ZIP"], ["country", "Country"],
  ["employer", "Employer"], ["household_id", "Household"], ["stage", "Stage"],
  ["assigned_to", "Assigned to"], ["birth_month", "Birthday month"], ["birth_day", "Birthday day"], ["birth_year", "Birth year"],
  ["external_donor_id", "Id in the old system"], ["notes", "Notes"],
];
const ADDRESS_GROUP = ["address", "address2", "city", "state", "zip", "country"];
const empty = v => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
// FIX-316: two records with no spouse's name, one of them cleared by hand (""): the clearing is kept, or a later file fills it again
const cleared = (f, kept, other) => f === "spouse_name" && kept[f] == null && other[f] === "";
const stamp = d => new Date(d.updated_at || d.created_at || 0).getTime() || 0;

// Defaults: the most recent non-empty value. An address moves as one piece,
// so a street from one record never lands beside a ZIP from the other.
function defaultChoices(kept, other) {
  const newer = stamp(other) > stamp(kept) ? "other" : "kept";
  const out = {};
  for (const [f] of MERGE_FIELDS) {
    if (ADDRESS_GROUP.includes(f)) continue;
    const kv = kept[f], ov = other[f];
    out[f] = (empty(kv) && !empty(ov)) || cleared(f, kept, other) ? "other" : empty(ov) ? "kept" : (String(kv) === String(ov) ? "kept" : newer);
  }
  const hasAddr = d => !empty(d.address) || !empty(d.city) || !empty(d.zip);
  const addrSide = !hasAddr(kept) && hasAddr(other) ? "other" : !hasAddr(other) ? "kept" : newer;
  for (const f of ADDRESS_GROUP) out[f] = addrSide;
  return out;
}

// ADDRESS-1: the Compare and merge screen starts every field on the KEPT
// record's value. A field the kept record leaves blank starts on the other
// record's value, so starting the screen never throws a value away; the
// address still moves as one piece (the kept record's, if it has one).
// The bulk merge, where nobody looks, keeps defaultChoices above.
function keptFirstChoices(kept, other) {
  const out = {};
  for (const [f] of MERGE_FIELDS) {
    if (ADDRESS_GROUP.includes(f)) continue;
    out[f] = (empty(kept[f]) && !empty(other[f])) || cleared(f, kept, other) ? "other" : "kept";
  }
  const hasAddr = d => ADDRESS_GROUP.some(k => k !== "country" && !empty(d[k]));
  const addrSide = !hasAddr(kept) && hasAddr(other) ? "other" : "kept";
  for (const f of ADDRESS_GROUP) out[f] = addrSide;
  return out;
}

// Apply choices, then keep BOTH emails and BOTH phones: the losing email goes
// to the second-email slot, the losing phone to mobile, and whatever has no
// slot left is named in the merge note so nothing silently disappears.
function resolveMergedValues(kept, other, choices) {
  const vals = {};
  for (const [f] of MERGE_FIELDS) vals[f] = (choices[f] === "other" ? other : kept)[f];
  const leftovers = [];
  const emails = [kept.email, kept.email2, other.email, other.email2].filter(e => !empty(e));
  const seenE = new Set([lowerEmail(vals.email), lowerEmail(vals.email2)].filter(Boolean));
  for (const e of emails) {
    if (seenE.has(lowerEmail(e))) continue;
    if (empty(vals.email)) vals.email = e; else if (empty(vals.email2)) vals.email2 = e; else leftovers.push(`email ${e}`);
    seenE.add(lowerEmail(e));
  }
  const phones = [kept.phone, kept.mobile, other.phone, other.mobile].filter(p => !empty(p));
  const seenP = new Set([phoneKey(vals.phone) || vals.phone, phoneKey(vals.mobile) || vals.mobile].filter(Boolean));
  for (const p of phones) {
    const k = phoneKey(p) || p;
    if (seenP.has(k)) continue;
    if (empty(vals.phone)) vals.phone = p; else if (empty(vals.mobile)) vals.mobile = p; else leftovers.push(`phone ${p}`);
    seenP.add(k);
  }
  return { vals, leftovers };
}

// ── Addresses ──────────────────────────────────────────────────────────────
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP AA AE AP".split(" "));
const UNIT_WORDS = { apt: "Apt", apartment: "Apt", ste: "Ste", suite: "Ste", unit: "Unit", "#": "#", rm: "Rm", room: "Rm", fl: "Fl", floor: "Fl", bldg: "Bldg", building: "Bldg", lot: "Lot", trlr: "Trlr", spc: "Spc", dept: "Dept", ph: "Ph", penthouse: "Ph" };
function titleWord(w) {
  if (!w) return w;
  if (/[a-z]/.test(w) && /[A-Z]/.test(w.slice(1))) return w;           // McDonald, DeKalb: keep what a person typed
  if (/^\d+(st|nd|rd|th)$/i.test(w)) return w.toLowerCase();            // 3rd, 21st
  return w.split("-").map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join("-");
}
const titleCase = s => String(s || "").trim().split(/\s+/).map(titleWord).join(" ");
const cleanUnitNum = s => String(s || "").replace(/^#/, "").toUpperCase();

// ZIPs that start with 0 belong to these states; a spreadsheet that ate the
// leading zero is the only repair made without asking, and only for them.
const ZERO_ZIP_STATES = new Set(["CT", "MA", "ME", "NH", "NJ", "RI", "VT", "PR", "VI", "AE"]);
function formatZip(zip, plus4, state) {
  const d = String(zip || "").replace(/\D+/g, "");
  if (!d) return { zip: "", ok: true };
  if (d.length === 5 && !plus4) return { zip: d, ok: true };
  if (d.length === 5 && /^\d{4}$/.test(String(plus4 || ""))) return { zip: `${d}-${plus4}`, ok: true };
  if (d.length === 9) return { zip: `${d.slice(0, 5)}-${d.slice(5)}`, ok: true };
  if (d.length === 4 && /^\d{4}$/.test(String(zip).trim()) && ZERO_ZIP_STATES.has(state)) return { zip: "0" + d, ok: true };
  return { zip: String(zip || ""), ok: false };
}

// Words a standard address may shorten (Street to St, North to N). Any other
// word or number in the old address must still be in the new one, or the
// address is flagged instead of tidied: a tidy never loses part of an address.
const SHORTENABLE = new Set(("north south east west northeast northwest southeast southwest street avenue road drive lane court "
  + "boulevard place terrace circle parkway highway square trail way apartment suite unit room floor building post office box "
  + "ave av st rd dr ln ct blvd pl ter cir pkwy hwy sq trl apt ste rm fl bldg po n s e w ne nw se sw").split(" "));
function lostWords(before, after) {
  const tok = s => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  const have = new Set(tok(after));
  return tok(before).filter(t => !have.has(t) && !SHORTENABLE.has(t));
}

// One donor's address in, the standard form out, or a reason it can't be
// read. US only: an address in another country is left alone.
function tidyAddress(d) {
  const cur = { address: d.address || "", address2: d.address2 || "", city: d.city || "", state: d.state || "", zip: d.zip || "" };
  const country = String(d.country || "US").trim().toUpperCase();
  if (country && !["US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA"].includes(country)) return { status: "skip", current: cur };
  if (!cur.address.trim()) return { status: "skip", current: cur };
  const line1 = cur.address.replace(/\s+/g, " ").trim().replace(/[.,]+$/, "");
  const po = line1.match(/^p\.?\s*o\.?\s*box\s+([a-z0-9-]+)$/i) || line1.match(/^post\s+office\s+box\s+([a-z0-9-]+)$/i);
  let street, unit = cur.address2.replace(/\s+/g, " ").trim();
  let city = cur.city.trim(), state = cur.state.trim(), zip = cur.zip.trim(), plus4 = null;
  if (po) {
    street = `PO Box ${po[1].toUpperCase()}`;
  } else {
    // The street line is parsed ALONE: given a bad ZIP, the parser drops
    // the unit without a word, so city, state and ZIP are handled below.
    const p = parseAddress.parseLocation(line1);
    if (!p || !p.number || !p.street) return { status: "unreadable", current: cur, why: "no house number and street could be found" };
    const parts = [p.number, p.prefix && p.prefix.toUpperCase().replace(/\./g, ""), titleCase(p.street), p.type && titleWord(p.type), p.suffix && p.suffix.toUpperCase().replace(/\./g, "")].filter(Boolean);
    street = parts.join(" ");
    if (p.sec_unit_type || p.sec_unit_num) {
      const kind = UNIT_WORDS[String(p.sec_unit_type || "#").toLowerCase()] || titleWord(p.sec_unit_type || "#");
      const u = kind === "#" ? `# ${cleanUnitNum(p.sec_unit_num)}` : `${kind} ${cleanUnitNum(p.sec_unit_num)}`.trim();
      unit = unit ? `${u} ${unit}` : u;
    }
  }
  const zm = zip.match(/^(\d{5})-?(\d{4})$/);
  if (zm) { zip = zm[1]; plus4 = zm[2]; }
  if (unit) {
    const um = unit.match(/^(apt|apartment|ste|suite|unit|rm|room|fl|floor|bldg|building|lot|#)\.?\s*#?\s*([a-z0-9-]+)$/i);
    if (um) { const k = UNIT_WORDS[um[1].toLowerCase()] || "#"; unit = k === "#" ? `# ${cleanUnitNum(um[2])}` : `${k} ${cleanUnitNum(um[2])}`; }
    else unit = titleCase(unit);
  }
  state = state.toUpperCase().replace(/\./g, "");
  if (state.length > 2) {
    const p = parseAddress.parseLocation(`1 Main St, X, ${state} 00000`);
    state = p && p.state ? String(p.state).toUpperCase() : state;
  }
  if (state && !STATES.has(state)) return { status: "unreadable", current: cur, why: `"${cur.state}" is not a US state` };
  const z = formatZip(zip, plus4, state);
  if (!z.ok) return { status: "unreadable", current: cur, why: `"${cur.zip}" is not a ZIP code` };
  const proposed = { address: street, address2: unit, city: titleCase(city), state, zip: z.zip };
  const lost = lostWords(`${cur.address} ${cur.address2}`, `${proposed.address} ${proposed.address2}`);
  if (lost.length) return { status: "unreadable", current: cur, why: `standardising it would drop "${lost.join(" ")}"` };
  const changed = Object.keys(proposed).some(k => String(proposed[k] || "") !== String(cur[k] || ""));
  return { status: changed ? "tidy" : "clean", current: cur, proposed };
}
const oneLine = a => [a.address, a.address2, [a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");

// ── Emails ─────────────────────────────────────────────────────────────────
const TYPO_DOMAINS = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com", "gmaill.com": "gmail.com",
  "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmail.cm": "gmail.com", "gmali.com": "gmail.com", "gmal.com": "gmail.com",
  "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com", "yahoo.co": "yahoo.com", "yahoo.con": "yahoo.com", "yhoo.com": "yahoo.com", "yaoo.com": "yahoo.com",
  "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmail.co": "hotmail.com", "hotmail.con": "hotmail.com", "hotmil.com": "hotmail.com",
  "outlok.com": "outlook.com", "outllook.com": "outlook.com", "outlook.co": "outlook.com", "outlook.con": "outlook.com",
  "iclod.com": "icloud.com", "icoud.com": "icloud.com", "icloud.co": "icloud.com", "icloud.con": "icloud.com",
  "aol.co": "aol.com", "aol.con": "aol.com", "aoll.com": "aol.com",
  "comcast.ent": "comcast.net", "comcat.net": "comcast.net", "sbcglobal.ent": "sbcglobal.net", "verizon.ent": "verizon.net", "att.ent": "att.net",
  "msn.co": "msn.com", "live.co": "live.com", "me.co": "me.com",
};
const ROLE_LOCALS = new Set(["info", "office", "admin", "administrator", "contact", "hello", "support", "sales", "team", "staff", "mail", "webmaster", "billing", "accounts", "accounting", "frontdesk", "reception", "inquiries", "enquiries", "help", "donations", "giving", "noreply", "no-reply"]);
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
const isValidEmail = e => EMAIL_RE.test(String(e || "").trim()) && !/\.\./.test(String(e)) && String(e).length <= 254;

// Every problem with one person's email, each in words, with a suggested fix
// where one is obvious. `bounced` comes from the caller (the suppression list
// and the person's own unreachable mark), never guessed here.
function emailIssues(d, { bounced = null } = {}) {
  const email = String(d.email || "").trim();
  if (!email) return [];
  const out = [];
  if (bounced) out.push({ kind: "bounced", words: bounced === "complained" ? "marked our mail as spam" : "mail to it bounces" });
  if (!isValidEmail(email)) {
    const fixed = email.replace(/\s+/g, "").replace(/,/g, ".").replace(/\.\.+/g, ".").replace(/@@+/g, "@");
    out.push({ kind: "syntax", words: "not a valid email address", suggestion: fixed !== email && isValidEmail(fixed) ? fixed.toLowerCase() : null });
    return out;
  }
  const [local, domain] = email.toLowerCase().split("@");
  const fix = TYPO_DOMAINS[domain] || (/\.(con|cmo|ocm|vom)$/.test(domain) ? domain.replace(/\.(con|cmo|ocm|vom)$/, ".com") : null);
  if (fix) out.push({ kind: "typo", words: `"${domain}" looks like a typo for ${fix}`, suggestion: `${local}@${fix}` });
  const isPerson = !d.kind || d.kind === "person";
  if (isPerson && ROLE_LOCALS.has(local)) out.push({ kind: "role", words: `${local}@ is a shared office address, not a person's` });
  return out;
}

// ── NCOA: the file out, and the file back ──────────────────────────────────
// The layout every licensed NCOALink provider takes: a unique id per row we
// get back unchanged, the name, and the address in separate columns.
const NCOA_EXPORT_COLUMNS = ["Record ID", "Full Name", "First Name", "Last Name", "Address Line 1", "Address Line 2", "City", "State", "ZIP Code"];
const mailable = d => !d.deceased && !d.address_unmailable && !d.deleted_at && !!String(d.address || "").trim()
  && !!String(d.city || "").trim() && !!String(d.state || "").trim() && !!String(d.zip || "").trim()
  && ["", "US", "USA", "UNITED STATES"].includes(String(d.country || "US").trim().toUpperCase());

function csvCell(v) { return require("../shared/csvCell").csvCell(v); }   // REDTEAM-1: one guard, tab and CR too
function ncoaExportCsv(rows) {
  const lines = [NCOA_EXPORT_COLUMNS.join(",")];
  for (const d of rows) {
    const t = String(d.name || "").trim().split(/\s+/);
    const isOrg = d.kind === "organization" || d.kind === "organisation";
    lines.push([d.id, d.name, isOrg ? "" : t.slice(0, -1).join(" ") || t[0], isOrg ? "" : (t.length > 1 ? t[t.length - 1] : ""),
      d.address, d.address2 || "", d.city, d.state, d.zip].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ""));
}

// Column names vendors use for the same thing. Matched after lower-casing and
// dropping everything but letters and digits.
const NCOA_COLS = {
  id: ["recordid", "id", "uniqueid", "customerid", "key", "donorid", "constituentid", "clientid", "recordkey"],
  code: ["ncoareturncode", "returncode", "ncoamatchcode", "matchcode", "ncoaactioncode", "actioncode", "coareturncode", "ncoafootnote", "ncoaresult", "ncoacode"],
  type: ["movetype", "ncoamovetype", "coamovetype", "coatype"],
  date: ["moveeffectivedate", "movedate", "coaeffectivedate", "ncoamovedate", "effectivedate", "moveeffective"],
  addr1: ["newaddressline1", "newaddress1", "newaddress", "newstreet", "coaaddress", "coaaddressline1", "ncoaaddress", "ncoaaddressline1", "newprimaryaddress"],
  addr2: ["newaddressline2", "newaddress2", "coaaddressline2", "ncoaaddressline2", "newsecondaryaddress"],
  city: ["newcity", "coacity", "ncoacity"],
  state: ["newstate", "coastate", "ncoastate"],
  zip: ["newzip", "newzipcode", "newzip4", "newzipplus4", "coazip", "ncoazip", "newpostalcode"],
  plus4: ["newplus4", "newzip4code", "coaplus4", "ncoaplus4"],
};
const keyOf = h => String(h || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// USPS NCOALink return codes. A, 91 and 92 carry a new address; 01, 02, 03
// and 19 are moves where the person can no longer be mailed at the old one and
// there is no new address to use. Everything else is "no move found".
const MOVE_WITH_ADDRESS = new Set(["A", "91", "92"]);
const MOVE_NO_FORWARD = { "01": "moved out of the country", "02": "moved and left no forwarding address", "03": "the PO box closed with no forwarding order", "19": "moved, but the new address could not be confirmed" };
const MOVE_TYPES = { I: "person", INDIVIDUAL: "person", F: "family", FAMILY: "family", B: "business", BUSINESS: "business" };

function ncoaMoveDate(s) {
  const t = String(s || "").trim();
  let m;
  if ((m = t.match(/^(\d{4})(\d{2})$/))) return `${m[1]}-${m[2]}`;
  if ((m = t.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/))) return `${m[1]}-${m[2].padStart(2, "0")}`;
  if ((m = t.match(/^(\d{1,2})\/(\d{4})$/))) return `${m[2]}-${m[1].padStart(2, "0")}`;
  if ((m = t.match(/^(\d{1,2})\/\d{1,2}\/(\d{4})$/))) return `${m[2]}-${m[1].padStart(2, "0")}`;
  return null;
}

// The returned file → one entry per row: a move with a new address, a move
// with none (mark not mailable), or no move. Unknown layouts are refused with
// the column that is missing, never guessed.
function readNcoaReturn(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: "The file has no rows." };
  const head = rows[0].map(keyOf);
  const col = {};
  for (const [k, names] of Object.entries(NCOA_COLS)) col[k] = head.findIndex(h => names.includes(h));
  if (col.id < 0) return { error: "The file has no Record ID column, so its rows can't be matched to people. Send the file Steward prepared and ask the provider to keep that column." };
  if (col.code < 0 && col.addr1 < 0) return { error: "The file has no return code and no new address column, so it can't say who moved." };
  const at = (r, k) => (col[k] >= 0 ? String(r[col[k]] || "").trim() : "");
  const entries = [];
  for (const r of rows.slice(1)) {
    const id = at(r, "id");
    if (!id) continue;
    const code = at(r, "code").toUpperCase();
    const newAddr = { address: at(r, "addr1"), address2: at(r, "addr2"), city: at(r, "city"), state: at(r, "state").toUpperCase(), zip: at(r, "zip") };
    if (newAddr.zip && at(r, "plus4") && /^\d{5}$/.test(newAddr.zip)) newAddr.zip = `${newAddr.zip}-${at(r, "plus4")}`;
    const moveType = MOVE_TYPES[at(r, "type").toUpperCase()] || null;
    const moveDate = ncoaMoveDate(at(r, "date"));
    const hasNew = !!(newAddr.address && newAddr.city && newAddr.state);
    if (MOVE_NO_FORWARD[code]) entries.push({ recordId: id, code, kind: "no_forwarding", words: MOVE_NO_FORWARD[code], moveType, moveDate, newAddress: null });
    else if ((MOVE_WITH_ADDRESS.has(code) || (!code && col.code < 0)) && hasNew) entries.push({ recordId: id, code: code || null, kind: "move", words: "moved", moveType, moveDate, newAddress: newAddr });
    else entries.push({ recordId: id, code: code || null, kind: "none" });
  }
  return { entries };
}

// ── POLISH-4 · PEOPLE AND THEIR BUSINESSES ─────────────────────────────────
// A person and an organization that look like one giving unit: the person
// owns it, gives through it or works there. Proposed (never linked on its
// own) when
//   the organization's name holds the person's full last name AND they share
//     an address, a phone or a work email domain; or
//   the person's work email is at the organization's domain ("pat@cormanexc.com"
//     and an organization whose email is @cormanexc.com), or at a domain that
//     starts with the organization's name ("name@cmcenvironment.com" and "CMC, Inc").
// A last name alone is never enough. Free mail (gmail.com and the rest) is no
// one's work domain. `linked` and `dismissed` are pair keys to leave out.
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "comcast.net",
  "att.net", "msn.com", "live.com", "me.com", "mac.com", "verizon.net", "sbcglobal.net", "bellsouth.net", "charter.net", "cox.net",
  "protonmail.com", "proton.me", "ymail.com", "rocketmail.com", "earthlink.net", "optonline.net", "frontier.com", "windstream.net", "mail.com", "gmx.com"]);
const ORG_WORDS = new Set(["inc", "incorporated", "llc", "llp", "ltd", "co", "corp", "corporation", "company", "the", "pc", "pllc", "lp", "group", "and"]);
const isOrgPerson = d => !!d && (["organisation", "organization"].includes(String(d.kind || "").toLowerCase())
  || (Array.isArray(d.person_types) && d.person_types.includes("organization")));
const workDomain = e => { const m = /@([^@\s]+)$/.exec(lowerEmail(e)); return m && !FREE_MAIL.has(m[1]) ? m[1] : null; };
const orgCore = name => normName(name).split(" ").filter(t => t && !ORG_WORDS.has(t)).join("");
function businessLinks(rows, { linked = new Set(), dismissed = new Set() } = {}) {
  const orgs = rows.filter(isOrgPerson), people = rows.filter(d => !isOrgPerson(d));
  const byWord = new Map(), byDomain = new Map(), byCore = new Map();
  const add = (m, k, v) => { if (k) (m.get(k) || m.set(k, []).get(k)).push(v); };
  // LIST-2: a domain two or more organizations share (a placeholder, a shared
  // office's or a provider's) is no one organization's own, so it proposes
  // nobody. On one shared domain every person was proposed with every
  // organization: 184,688 "people" on a file of 1,008.
  const orgsAt = new Map();
  for (const o of orgs) for (const d of new Set([o.email, o.email2].map(workDomain).filter(Boolean))) orgsAt.set(d, (orgsAt.get(d) || 0) + 1);
  const ownDomain = e => { const d = workDomain(e); return d && orgsAt.get(d) === 1 ? d : null; };
  for (const o of orgs) {
    for (const t of new Set(normName(o.name).split(" ").filter(Boolean))) add(byWord, t, o);
    for (const e of [o.email, o.email2]) add(byDomain, ownDomain(e), o);
    const core = orgCore(o.name);
    if (core.length >= 3) add(byCore, core, o);
  }
  const out = new Map();
  const propose = (p, o, reason) => {
    const key = pairKey(p.id, o.id);
    if (linked.has(key) || dismissed.has(key)) return;
    const f = out.get(key) || out.set(key, { key, a: p.id, b: o.id, reasons: [] }).get(key);
    if (!f.reasons.includes(reason)) f.reasons.push(reason);
  };
  for (const p of people) {
    const domains = [...new Set([p.email, p.email2].map(workDomain).filter(Boolean))];
    // 1. A work email at the organization's own domain, or at its name.
    for (const dom of domains) {
      for (const o of byDomain.get(dom) || []) propose(p, o, `${p.name}'s email is at ${dom}, ${o.name}'s domain`);
      const label = dom.split(".")[0].replace(/[^a-z0-9]/g, "");
      for (let n = 3; n <= label.length; n++) for (const o of byCore.get(label.slice(0, n)) || []) propose(p, o, `${p.name}'s email is at ${dom}, which starts with ${o.name}'s name`);
    }
    // 2. Their full last name in the organization's name, and something shared.
    const toks = nameTokens(p.name);
    if (toks.length < 2) continue;
    const last = toks[toks.length - 1];
    if (last.length < 2) continue;
    const pAddr = addressKey(p), pPhones = new Set([p.phone, p.mobile].map(phoneKey).filter(Boolean));
    for (const o of byWord.get(last) || []) {
      const shared = [];
      if (pAddr && pAddr === addressKey(o)) shared.push("an address");
      if ([o.phone, o.mobile].map(phoneKey).some(k => k && pPhones.has(k))) shared.push("a phone number");
      const oDomains = [o.email, o.email2].map(ownDomain).filter(Boolean);
      if (domains.some(d => oDomains.includes(d))) shared.push("an email domain");
      if (shared.length) propose(p, o, `${o.name} carries the name ${p.name.trim().split(/\s+/).pop()}, and they share ${joinReasons(shared)}`);
    }
  }
  return [...out.values()];
}

module.exports = {
  businessLinks, isOrgPerson, FREE_MAIL,
  NICKNAMES, normName, nameTokens, nameRelation, judgePair, findDuplicatePairs, findPairs, pairKey, phoneKey, addressKey,
  MERGE_FIELDS, ADDRESS_GROUP, defaultChoices, keptFirstChoices, resolveMergedValues,
  tidyAddress, oneLine, titleCase, STATES,
  TYPO_DOMAINS, ROLE_LOCALS, isValidEmail, emailIssues,
  NCOA_EXPORT_COLUMNS, mailable, ncoaExportCsv, parseCsv, readNcoaReturn, MOVE_NO_FORWARD,
};
