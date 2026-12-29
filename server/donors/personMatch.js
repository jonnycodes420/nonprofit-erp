// server/donors/personMatch.js · LIST-2. WHO A SEARCH FOR A PERSON FINDS.
//
// One rule for the top bar (routes/search.js) and the Donors list's search
// box (groups.js buildDonorFilter): a person is found by their first, last or
// full name, their email, their phone, an organization's contact person, the
// name of their household, or the name of an organization they are linked
// to (a relationship on file, or their employer). Case and accents don't
// matter: "zoe angstrom" finds "Zoë Ångström".
//
// Accents are folded with translate(), plain SQL, so no database extension is
// needed. The words typed are folded the same way here before they are used.
"use strict";

const PAIRS = { a: "áàâäãåāăą", c: "çćč", d: "ďð", e: "éèêëēėęě", i: "íìîïīį", n: "ñńň", o: "óòôöõøōő", r: "ř", s: "śšşß", t: "ťþ",
  u: "úùûüūůűų", y: "ýÿ", z: "žźż" };
// Capitals too: under a C collation the database's lower() leaves "Å" as it is.
const UPPER = ch => { const u = ch.toUpperCase(); return u.length === 1 && u !== ch ? u : ""; };
const FROM = Object.values(PAIRS).map(f => [...f].map(ch => ch + UPPER(ch)).join("")).join("");
const TO = Object.entries(PAIRS).map(([to, f]) => [...f].map(ch => to + (UPPER(ch) ? to : "")).join("")).join("");
if (FROM.length !== TO.length) throw new Error("personMatch: the fold table is uneven");

// SQL: the column, lower-cased with its accents taken off.
const FOLD = col => `translate(lower(COALESCE(${col}, '')), '${FROM}', '${TO}')`;

// JS: the same fold, for what somebody typed.
function fold(s) {
  const lower = String(s || "").toLowerCase();
  let out = "";
  for (const ch of lower) { const i = FROM.indexOf(ch); out += i >= 0 ? TO[i] : ch; }
  return out.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// FIX-87 item 3 (fleet: "O'Brien" found nobody, "OBrien" and "O Brien" did). An apostrophe, a hyphen or a period is how a name
// is written, not who it is: "O'Brien", "O’Brien", "OBrien", "Smith-Jones", "J.R." The bare form takes them out of both
// sides, straight and curly, after the accents.
const MARKS = "'’‘ʼʻ`´′‐‑‒–.-";
const bareSql = col => `translate(lower(COALESCE(${col}, '')), '${FROM}${MARKS.replace(/'/g, "''")}', '${TO}')`;
const unmark = s => [...String(s)].filter(ch => !MARKS.includes(ch)).join("");
// What was typed, bare. Marks alone ("-") are left as typed: an empty pattern would match everyone.
const bare = s => unmark(fold(s)).trim() || fold(s);
const escaped = s => s.replace(/[\\%_]/g, ch => "\\" + ch);
const barePattern = q => "%" + escaped(bare(String(q || "").trim())) + "%";
// The marks as they stand on nearly every row, plain ones: a line with no accent needs no letter-by-letter fold.
const plainBare = expr => `translate(lower(${expr}), '''-.', '')`;
// "This name holds what was typed", for a kind that hangs off a person (a gift, a plan, a household). Takes nameHoldsArgs(q).
const NAME_HOLDS = col => `(${plainBare(`COALESCE(${col}, '')`)} LIKE ? ESCAPE '\\' OR (octet_length(${col}) <> char_length(${col}) AND ${bareSql(col)} LIKE ? ESCAPE '\\'))`;
const nameHoldsArgs = q => [barePattern(q), barePattern(q)];

// A LIKE pattern from what somebody typed, folded, its own wildcards escaped.
function foldedPattern(q) {
  return "%" + fold(String(q).trim()).replace(/[\\%_]/g, ch => "\\" + ch) + "%";
}

// POLISH-15 item 1 (prod check, 27 Nov: "Fenwick Ravensmere did not surface
// by full name or surname"). The whole phrase was matched as one string, so
// "ravensmere f" or "Ravensmere Fenwick" found nobody. Now a name also matches
// when EVERY word typed starts a word of the name, in any order. The name's
// words are its folded letters and digits, split on anything else, so
// "Smith-Jones" has the words "smith" and "jones".
// FIX-87: and the words of its bare form after them, so "O'Brien" has "o", "brien" and "obrien".
const NAME_WORDS = col => `(' ' || regexp_replace(${FOLD(col)} || ' ' || ${bareSql(col)}, '[^a-z0-9]+', ' ', 'g'))`;
// One argument: the typed words as a text[] (LIKE wildcards escaped). An empty
// list matches nothing (bool_and over no rows is NULL).
const WORDS_MATCH = `COALESCE((SELECT bool_and(${NAME_WORDS("donors.name")} LIKE '% ' || pmw.w || '%' ESCAPE '\\')
       FROM unnest(?::text[]) pmw(w)), false)`;
// FIX-87: the words as typed, or the same words bare ("Mary-Ann Lee" finds "MaryAnn Q. Lee"). Takes nameWordArgs(p).
const NAME_WORDS_MATCH = `(${WORDS_MATCH} OR ${WORDS_MATCH})`;
// The typed words, folded and escaped, from what somebody typed.
function nameWordsOf(q) {
  return fold(String(q || "")).split(/[^a-z0-9]+/).filter(Boolean).map(w => w.replace(/[\\%_]/g, ch => "\\" + ch));
}
// The same words from a foldedPattern(...) (what every caller already holds).
function wordsOfPattern(p) {
  return nameWordsOf(typedOf(p));
}
const typedOf = p => String(p || "").replace(/^%|%$/g, "").replace(/\\(.)/g, "$1");
const nameWordArgs = p => [wordsOfPattern(p), nameWordsOf(unmark(fold(typedOf(p))))];

// FIX-71 item 1 · EVERYTHING ON THE RECORD THAT NAMES OR REACHES THEM, IN ONE LINE. The rule folded eight columns a person
// and, for everyone who did not match, read two more tables: 900 ms for 30,000 people, and on a busy database the search ran
// out of time and the box said "No matches" for a donor who was there (the fleet: her exact email found nobody). Now a person
// is looked at closely only when every word typed is somewhere on this line, and households and organizations are looked up
// once for the whole search. The line also carries the second email and the mobile, which no search read.
const ON_RECORD = ["name", "email", "email2", "contact_name", "employer", "phone", "mobile"];
const RECORD_LINE = `concat_ws(' ', ${ON_RECORD.map(c => `donors.${c}`).join(", ")})`;
// Every word typed is somewhere on the line. The words are folded, so a line with no accent in it only needs lower(); one
// with an accent goes on to the full rule (translate() compares each letter with 160 others, 20 times what lower() costs).
// FIX-87: the line without its marks, so every piece of "O'Brien" and of "OBrien" is on it.
const ON_LINE = `(${plainBare(RECORD_LINE)} LIKE ALL (?::text[]) OR octet_length(${RECORD_LINE}) <> char_length(${RECORD_LINE}))`;

// The condition over an unaliased `donors` row. `p` is foldedPattern(...).
// Phone digits are matched by the callers, which already do it their way.
// REDTEAM-2: the text is a constant (it never depends on what was typed);
// only the arguments do. A caller composing SQL uses PERSON_MATCH_SQL.
// FIX-232: for a portfolio user a household or an organization finds somebody only when it is theirs too: `home` and `org`
// are that condition (server/auth/portfolio.js), and nothing for everyone else.
const matchSql = (home, org) => {
  const E = "ESCAPE '\\'";
  return `((${ON_LINE} AND (${bareSql("donors.name")} LIKE ? ${E} OR ${NAME_WORDS_MATCH}
       OR ${["email", "email2"].map(c => `${FOLD(`donors.${c}`)} LIKE ? ${E}`).join(" OR ")}
       OR ${["contact_name", "employer"].map(c => `${bareSql(`donors.${c}`)} LIKE ? ${E}`).join(" OR ")}
       OR lower(COALESCE(donors.phone,'')) LIKE ? ${E} OR lower(COALESCE(donors.mobile,'')) LIKE ? ${E}))
     OR donors.household_id IN (SELECT pmh.id FROM households pmh WHERE pmh.org_id = ? AND ${bareSql("pmh.name")} LIKE ? ${E}${home})
     OR donors.id IN (SELECT unnest(ARRAY[pmr.donor_id_a, pmr.donor_id_b]) FROM donor_relationships pmr
                  JOIN donors pmo ON pmo.org_id = pmr.org_id AND pmo.deleted_at IS NULL AND pmo.id IN (pmr.donor_id_a, pmr.donor_id_b)
                 WHERE pmr.org_id = ? AND lower(COALESCE(pmo.kind,'')) IN ('organization','organisation') AND ${bareSql("pmo.name")} LIKE ? ${E}${org}))`;
};
const PERSON_MATCH_SQL = matchSql("", "");
const PF = require("../auth/portfolio"), HOME_THEIRS = ` AND ${PF.HOUSEHOLD_THEIRS("pmh.id")}`, ORG_THEIRS = ` AND ${PF.THEIRS("pmo")}`;
const PERSON_MATCH_THEIRS_SQL = matchSql(HOME_THEIRS, ORG_THEIRS);   // the same, for who sees only their own people: a constant too
// What those two conditions take, for whoever is looking: `vis` is portfolio.visibleSql(req). An organization is read as `pmo`.
function seenBy(vis) {
  return vis && vis.scoped ? { homeArgs: vis.household("pmh.id").args, orgArgs: vis.of("pmo").args } : null;
}
function personMatchSql(p, orgId, vis = null) {
  if (!orgId) throw new Error("personMatchSql: whose people?");   // households and organizations are read for this org only
  const b = barePattern(typedOf(p)), s = seenBy(vis);
  return { sql: s ? PERSON_MATCH_THEIRS_SQL : PERSON_MATCH_SQL,
    args: [wordsOfPattern(p).map(w => `%${w}%`), b, ...nameWordArgs(p), p, p, b, b, p, p, orgId, b, ...(s ? s.homeArgs : []), orgId, b, ...(s ? s.orgArgs : [])] };
}

// WALKB-1 · A RESULT SAYS WHY IT MATCHED. A search for "Marlowe" found seven
// people, two with no "Marlowe" anywhere a person could see: they matched on
// a household or a linked organization. Each row now carries the first thing
// that matched, in the same order the rule above reads, as "field\tvalue"
// ("name", "email\tmarlowe@…", "household\tThe Marlowe Hart household").
// `donors` is unaliased, as above. Arguments: p, repeated per branch.
const reasonSql = (home, org) => {
  const E = "ESCAPE '\\'";
  return `(CASE
      WHEN ${bareSql("donors.name")} LIKE ? ${E} OR ${NAME_WORDS_MATCH} THEN 'name'
      WHEN ${FOLD("donors.email")} LIKE ? ${E} THEN 'email' || chr(9) || donors.email
      WHEN ${FOLD("donors.email2")} LIKE ? ${E} THEN 'email' || chr(9) || donors.email2
      WHEN ${bareSql("donors.contact_name")} LIKE ? ${E} THEN 'contact' || chr(9) || donors.contact_name
      WHEN ${bareSql("donors.employer")} LIKE ? ${E} THEN 'employer' || chr(9) || donors.employer
      WHEN lower(COALESCE(donors.phone,'')) LIKE ? ${E} THEN 'phone' || chr(9) || donors.phone
      WHEN lower(COALESCE(donors.mobile,'')) LIKE ? ${E} THEN 'phone' || chr(9) || donors.mobile
      ELSE COALESCE(
        (SELECT 'household' || chr(9) || pmh.name FROM households pmh
          WHERE pmh.org_id = donors.org_id AND pmh.id = donors.household_id AND ${bareSql("pmh.name")} LIKE ? ${E}${home} LIMIT 1),
        (SELECT 'organization' || chr(9) || pmo.name FROM donor_relationships pmr
           JOIN donors pmo ON pmo.org_id = pmr.org_id AND pmo.deleted_at IS NULL
            AND pmo.id = CASE WHEN pmr.donor_id_a = donors.id THEN pmr.donor_id_b ELSE pmr.donor_id_a END
          WHERE pmr.org_id = donors.org_id AND (pmr.donor_id_a = donors.id OR pmr.donor_id_b = donors.id)
            AND lower(COALESCE(pmo.kind,'')) IN ('organization','organisation') AND ${bareSql("pmo.name")} LIKE ? ${E}${org} LIMIT 1),
        'phone')
    END)`;
};
const PERSON_MATCH_REASON_SQL = reasonSql("", ""), PERSON_MATCH_REASON_THEIRS_SQL = reasonSql(HOME_THEIRS, ORG_THEIRS);   // REDTEAM-2: constants, as PERSON_MATCH_SQL
function personMatchReasonSql(p, vis = null) {
  const b = barePattern(typedOf(p)), s = seenBy(vis);
  return { sql: s ? PERSON_MATCH_REASON_THEIRS_SQL : PERSON_MATCH_REASON_SQL,
    args: [b, ...nameWordArgs(p), p, p, b, b, p, p, b, ...(s ? s.homeArgs : []), b, ...(s ? s.orgArgs : [])] };
}

// FLOWS-4 (W-1109-Volunteers-27) · THE ORDER A PERSON SEARCH ANSWERS IN.
// "Jonathan A" and Enter opened Jonathan Atkinson: every name containing the
// words ranked together and the larger giver won, so the exact match came
// third. POLISH-15 item 1 added the word tiers (2 and 4). On the whole query,
// folded:
//   0  the full name is exactly what was typed ("Jonathan A")
//   1  the name starts with it as whole words ("Jonathan A. Reyes")
//   2  every word typed is a whole word of the name ("Ravensmere" finds every
//      Ravensmere; "Ravensmere Fenwick" finds Fenwick Ravensmere)
//   3  the name starts with it ("Jonathan Atkinson")
//   4  the words typed are whole words of the name but the last, which
//      starts one: a name still being typed ("ravensmere f")
//   5  every word typed starts a word of the name ("raven fen")
//   6  the name contains it ("Mary Jonathan Abel")
//   7  something else matched (email, household, ...)
// Ties: the most recent activity first (last gift, then the last change to
// the record), then the id. Over an unaliased `donors`; args are rankArgs(q).
// NAME_RANK_SQL is the tier alone (args rankArgs(q)); a search row carries it
// so the top bar shows every whole-word match (WHOLE_WORD_TIER and below).
const NAME_RANK_SQL = `(CASE WHEN ${bareSql("donors.name")} = ? THEN 0
      WHEN ${bareSql("donors.name")} LIKE ? ESCAPE '\\' THEN 1
      WHEN COALESCE((SELECT bool_and(${NAME_WORDS("donors.name")} || ' ' LIKE '% ' || pmw.w || ' %' ESCAPE '\\')
             FROM unnest(?::text[]) pmw(w)), false) THEN 2
      WHEN ${bareSql("donors.name")} LIKE ? ESCAPE '\\' THEN 3
      WHEN COALESCE((SELECT bool_and(${NAME_WORDS("donors.name")} || ' ' LIKE '% ' || pmw.w || CASE WHEN pmw.n < cardinality(pmw.all_w) THEN ' %' ELSE '%' END ESCAPE '\\')
             FROM (SELECT x.w, x.n, ?::text[] AS all_w FROM unnest(?::text[]) WITH ORDINALITY x(w, n)) pmw), false) THEN 4
      WHEN ${NAME_WORDS_MATCH} THEN 5
      WHEN ${bareSql("donors.name")} LIKE ? ESCAPE '\\' THEN 6 ELSE 7 END)`;
const WHOLE_WORD_TIER = 2;
const RANK_ORDER_SQL = `${NAME_RANK_SQL},
    NULLIF(donors.last_gift_date, '') DESC NULLS LAST, donors.updated_at DESC NULLS LAST, donors.id`;
function rankArgs(q) {
  const f = bare(String(q || "").trim().replace(/\s+/g, " "));
  const esc = escaped(f);
  const words = nameWordsOf(q);
  return [f, esc + " %", words, esc + "%", words, words, ...nameWordArgs(foldedPattern(q)), "%" + esc + "%"];
}

// The words a person reads for a reason: "email: marlowe@harbor.org".
const REASON_LABEL = { close: "a close spelling", email: "email", contact: "contact person", employer: "employer", phone: "phone", household: "household", organization: "organization" };
function matchReasonWords(reason) {
  const [field, ...rest] = String(reason || "").split("\t");
  if (!field || field === "name") return field === "name" ? "name" : "";
  const value = rest.join("\t").trim();
  const label = REASON_LABEL[field] || field;
  return value ? `${label}: ${value}` : label;
}

// SCOPE-1 item 5 (waves 143 to 162: two of Home's five "are not findable in Donors search"). A screen that lists two
// records of one name tells them apart in brackets after the name ("Ledger Recheck One (record 2 of 3)", or a city:
// server/insights/insights.js sameNamesApart). Searched as shown, those words matched nobody. A search's trailing
// bracket is the screen's tag, not the name: it is set aside, so the name as any screen prints it finds its person.
function withoutNameTag(q) {
  const s = String(q || "").trim();
  const m = s.match(/^(.*\S)\s*\([^()]*\)$/);
  return m ? m[1].trim() : s;
}

module.exports = { MARKS, NAME_HOLDS, nameHoldsArgs, withoutNameTag, FOLD, fold, foldedPattern, nameWordsOf, NAME_RANK_SQL, WHOLE_WORD_TIER, personMatchSql, personMatchReasonSql, PERSON_MATCH_SQL, PERSON_MATCH_THEIRS_SQL, PERSON_MATCH_REASON_SQL, PERSON_MATCH_REASON_THEIRS_SQL, matchReasonWords, RANK_ORDER_SQL, rankArgs };
