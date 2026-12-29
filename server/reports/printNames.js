// server/reports/printNames.js · FIX-200. NAMES FOR THE ANNUAL REPORT: ONE LINE FOR EACH HOME, AND WHAT TO ASK ABOUT.
//
// Who gave by name, and how much, is shared/numbers/givenByName.js. This file says how each home is printed, which ones a
// person has to look at first, and what somebody answered before. Paper can't be taken back, so the rule when in doubt is to
// ask: a home with a question is left out of the list, the copy and the file until it is answered.
//
// AN ANSWER (print_names) is found by person, never by household: a couple who part are two people the old answer was about,
// and both are asked. It holds only while everything it was based on is the same (`basisOf`): who is shown, their names on
// file, who has died, and the reasons for asking. Each person has one answer that speaks for them; answering again marks
// them settled on the older one. Two answers that speak for one home (a merge, a marriage) are a question too, so "Don't
// print" is never undone by anything but a person.
"use strict";
const crypto = require("crypto");
const { givenByName, firstDayByName } = require("../../shared/numbers/givenByName");
const { addresseeOf } = require("../../shared/numbers/householdGiving");
const { isOrganization } = require("../../shared/numbers/isOrganization");
const { PERSON } = require("../../shared/numbers/households");
const { newId } = require("../shared/newId");

const SUFFIX = /,?\s+(jr|sr|ii|iii|iv|v|md|phd|esq)\.?$/i;
const squeeze = s => String(s || "").replace(/\s+/g, " ").trim();

// What a line is filed under: a person's last name (a couple's is the last one printed), an organization's first word after "The".
function filedUnder(name, isOrg) {
  const s = squeeze(name), family = /^(?:the\s+)?(?:family|estate)\s+of\s+(.+)$/i.exec(s);
  if (family && !isOrg) return filedUnder(family[1], false);
  if (isOrg || /^the\s/i.test(s)) return s.replace(/^(the|a|an)\s+/i, "").toLowerCase();
  const words = s.replace(SUFFIX, "").split(" ");
  return `${words[words.length - 1]} ${s}`.toLowerCase();
}

// "Smith, John" -> "John Smith". "Harold Pike, Jr." is left alone.
function lastNameLast(name) {
  const m = /^([^,&]+),\s*([^,]+)$/.exec(name);
  return m && !SUFFIX.test(` ${m[2].trim()}`) ? `${m[2].trim()} ${m[1].trim()}` : name;
}
// Everybody who has no name to print yet: an email, a number, one word, nothing, or a word that means "nobody said".
const NOBODY = /^(an?\s+)?(anonymous|unknown|unnamed|no name|name withheld)\b/i;
function needsName(p) {
  const s = squeeze(p.name);
  if (!/\p{L}/u.test(s) || /\S@\S/.test(s) || NOBODY.test(s)) return true;
  return !isOrganization(p) && (/\d/.test(s) || !/\s/.test(s));
}

const words = {
  name: () => "This isn't a name to print yet.",
  changed: r => `Before, you chose ${r.off ? "not to print this name" : `"${r.print_as}"`}. The people here or their records have changed since.`,
  case: name => `The record says "${name}".`,
  spouse: name => `The record names a spouse, ${name}, who has no record of their own.`,
  fund: how => (how === "shared" ? "A giving fund sent this, and the credit on the gift is shared." : "A giving fund sent this, and nobody is credited on the gift."),
  client: () => "Marked as a client, and your organization keeps clients private.",
  many: (n, anon) => `${n} people share this home. These are the ones who gave${anon ? " by name" : ""}.`,
  anon: () => "Somebody else at home gave anonymously, so only one name shows.",
  died: (names, alone) => `${names.join(" and ")} ${names.length > 1 ? "have" : "has"} died.${alone ? " Some families like the name kept, some like \"In memory of\"." : ""}`,
};

// How one person's name would print, and how the record has it (an "&" between two people prints as "and", which is no question).
function namesOf(DN, p) {
  const isOrg = isOrganization(p), onFile = squeeze(p.name), plain = isOrg ? onFile : onFile.replace(/ & /g, " and ");
  let name = DN.displayName(isOrg ? onFile : lastNameLast(plain), { isOrg });
  if (!isOrg && name === name.toLowerCase()) name = name.replace(/(^|[\s'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  return { name, plain, onFile, isOrg };
}

const basisOf = (shown, why) => crypto.createHash("sha256").update(JSON.stringify([
  shown.map(p => [p.id, p.said.plain, p.deceased === true]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  why.map(w => [w.kind, w.about || ""]),
])).digest("hex").slice(0, 32);

// Every home that gave by name between two days, in the order they print.
// -> { rows, levels, anonymousOnly: [person ids], refunded: [person ids], given }
async function printNames(query, orgId, { from, to }) {
  const DN = await import("../../shared/displayName.js"), { ASK_GROUPS } = await import("../../shared/printNames.js");
  const given = await givenByName(query, orgId, { from, to });
  const { homes, gave, hidden } = given;
  const givers = [...gave.keys()].filter(id => gave.get(id).gifts > 0 && given.homeCents(id) > 0);
  const listed = new Map();
  for (const id of givers) { const h = homes.of(id); listed.set(h, [...(listed.get(h) || []), id]); }
  const everybody = [...new Set([...listed.keys()].flatMap(h => homes.people(h)))];
  const [[org], people, answers] = await Promise.all([
    query("SELECT addressee_pattern, name_levels, client_privacy FROM orgs WHERE id = ?", [orgId]),
    query(`SELECT d.id, d.name, d.kind, d.deceased, d.spouse_name, d.is_client, h.primary_donor_id FROM donors d
             LEFT JOIN households h ON h.id = d.household_id AND h.org_id = d.org_id
            WHERE d.org_id = ? AND ${PERSON("d")} AND d.id = ANY(?::text[])`, [orgId, everybody]),
    query("SELECT id, person_ids, settled_person_ids, print_as, off, based_on FROM print_names WHERE org_id = ? ORDER BY created_at DESC, id DESC", [orgId]),
  ]);
  const P = new Map(people.map(p => [p.id, { ...p, said: namesOf(DN, p) }]));
  const speaksFor = new Map();   // person -> the answers that still speak for them, newest first
  for (const a of answers) for (const id of a.person_ids) if (!a.settled_person_ids.includes(id)) speaksFor.set(id, [...(speaksFor.get(id) || []), a]);

  const rows = [];
  for (const [home, gaveHere] of listed) {
    const ids = gaveHere.filter(id => P.has(id));
    if (!ids.length) continue;
    // Who shares the home. A business filed with a family is printed only when it gave.
    const all = homes.people(home).map(id => P.get(id)).filter(p => p && (ids.includes(p.id) || !/^(org|anonymous)/i.test(p.kind || "")));
    const quiet = p => !ids.includes(p.id) && hidden.has(p.id);   // gave this year, and only anonymously
    const shown = (all.length <= 2 ? all.filter(p => !quiet(p)) : all.filter(p => ids.includes(p.id)))
      .sort((a, b) => (b.id === b.primary_donor_id) - (a.id === a.primary_donor_id) || a.said.name.localeCompare(b.said.name) || (a.id < b.id ? -1 : 1));
    const living = shown.filter(p => p.deceased !== true), dead = shown.filter(p => p.deceased === true);
    const names = (living.length ? living : shown).map(p => p.said.name), why = [];
    const say = (kind, text, about) => why.push({ kind, words: text, ...(about ? { about } : {}) });

    if (shown.some(needsName)) say("name", words.name());
    if (dead.length) say("died", words.died(dead.map(p => p.said.name), !living.length));
    const recased = shown.filter(p => !needsName(p) && p.said.name !== p.said.plain);
    if (recased.length) say("case", recased.map(p => words.case(p.said.onFile)).join(" "));
    // "June and Tom Farrow" already names the spouse on the record.
    const alone = all.length === 1 ? shown[0] : null, both = alone && alone.said.name.toLowerCase().split(" ");
    const spouse = alone && !alone.said.isOrg && alone.deceased !== true ? squeeze(alone.spouse_name) : "";
    if (spouse && !(both.includes("and") && both.includes(spouse.split(" ")[0].toLowerCase()))) {
      say("spouse", words.spouse(spouse), spouse);
      names.push(/\s/.test(spouse) ? spouse : `${spouse} ${names[0].replace(SUFFIX, "").split(" ").pop()}`);
    }
    for (const how of new Set(ids.map(id => gave.get(id).fund).filter(Boolean))) say("fund", words.fund(how), how);
    if (org.client_privacy === true && shown.some(p => p.is_client === true)) say("client", words.client());
    if (all.length > 2) say("many", words.many(all.length, all.some(quiet)), String(all.length));
    if (all.some(quiet) && shown.length === 1) say("anon", words.anon());
    why.sort((a, b) => ASK_GROUPS.findIndex(g => g.kind === a.kind) - ASK_GROUPS.findIndex(g => g.kind === b.kind));

    const suggested = shown.some(needsName) ? "" : addresseeOf(names, org.addressee_pattern);
    const basis = basisOf(shown, why);
    const said = [...new Set(shown.flatMap(p => speaksFor.get(p.id) || []))];
    const holds = said.length === 1 && said[0].based_on === basis ? said[0] : null;
    if (said.length && !holds) why.unshift({ kind: "changed", words: words.changed(said.find(a => a.off) || answers.find(a => said.includes(a))) });
    const name = holds && !holds.off ? holds.print_as : suggested;
    rows.push({ id: shown[0].id, name, cents: given.homeCents(ids[0]), gifts: new Set(ids.flatMap(id => gave.get(id).rows.filter(r => !r.refund).map(r => r.id))).size,
      people: shown.map(p => ({ id: p.id, name: p.name })), basis, ask: why.length > 0 && !holds, off: !!(holds && holds.off), why: holds ? [] : why.map(({ kind, words: w }) => ({ kind, words: w })),
      via: [...new Set(ids.flatMap(id => [...gave.get(id).via]))], anonToo: ids.some(id => gave.get(id).anonToo),
      filed: filedUnder(name || shown[0].name, shown.every(p => p.said.isOrg)) });
  }
  const order = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  rows.sort((a, b) => order.compare(a.filed, b.filed) || order.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
  const onList = new Set(rows.flatMap(r => r.people.map(p => p.id)));
  return { rows: rows.map(({ filed, ...r }) => r), levels: Array.isArray(org.name_levels) ? org.name_levels : [], given,
    anonymousOnly: given.anonymousOnly, refunded: given.refunded.filter(id => !onList.has(id)) };
}

// ── What somebody answers ───────────────────────────────────────────────────
const REFUSE = (status, sentence) => Object.assign(new Error(sentence), { status, sentence });
const ANSWERS_MAX = 500;
const oneAtATime = (client, D, orgId) => D.queryTx(client, "SELECT pg_advisory_xact_lock(hashtext(?))", [`print-names:${orgId}`]);

// answers: [{ people: [ids], basis, printAs } | { people, basis, off: true }]. Each is what she saw: the people and the basis
// come back as the list gave them, so an answer to something that changed meanwhile is asked again, never applied to it.
async function answer(D, orgId, who, answers) {
  const { nameProblem } = await import("../../shared/printNames.js");
  if (!Array.isArray(answers) || !answers.length || answers.length > ANSWERS_MAX) throw REFUSE(400, `Send 1 to ${ANSWERS_MAX} names at a time.`);
  const clean = answers.map(a => {
    const people = [...new Set(Array.isArray(a && a.people) ? a.people.map(String) : [])].sort(), off = !!a && a.off === true, printAs = off ? null : squeeze(a && a.printAs);
    if (!people.length || people.length > 100 || !/^[0-9a-f]{32}$/.test(String(a.basis || ""))) throw REFUSE(400, "Steward couldn't tell whose name this is. Reload the page and try again.");
    if (!off && nameProblem(printAs)) throw REFUSE(400, nameProblem(printAs));
    return { people, off, printAs, basis: a.basis };
  });
  const all = [...new Set(clean.flatMap(a => a.people))];
  return D.withTransaction(async client => {
    await oneAtATime(client, D, orgId);
    const known = await D.queryTx(client, `SELECT d.id FROM donors d WHERE d.org_id = ? AND ${PERSON("d")} AND d.id = ANY(?::text[]) FOR SHARE`, [orgId, all]);
    if (known.length !== all.length) throw REFUSE(409, "Somebody here is no longer in your records. Reload the page and look again.");
    const ids = [];
    for (const a of clean) {
      const older = await D.queryTx(client, `UPDATE print_names SET settled_person_ids = ARRAY(SELECT DISTINCT x FROM unnest(settled_person_ids || ARRAY(SELECT p FROM unnest(person_ids) p WHERE p = ANY(?::text[]))) x)
          WHERE org_id = ? AND EXISTS (SELECT 1 FROM unnest(person_ids) p WHERE p = ANY(?::text[]) AND p <> ALL(settled_person_ids)) RETURNING id`, [a.people, orgId, a.people]);
      const id = newId("pn");
      await D.runTx(client, `INSERT INTO print_names (id, org_id, person_ids, print_as, off, based_on, settled_rows, created_by, created_by_name) VALUES (?, ?, ?::text[], ?, ?, ?, ?::text[], ?, ?)`,
        [id, orgId, a.people, a.printAs, a.off, a.basis, older.map(r => r.id), who.id, who.name]);
      ids.push(id);
    }
    return ids;
  });
}

// Undo: the answers just given go, and whoever they were about is spoken for by what was there before.
async function undoAnswers(D, orgId, ids) {
  const asked = [...new Set(Array.isArray(ids) ? ids.map(String) : [])];
  if (!asked.length || asked.length > ANSWERS_MAX) throw REFUSE(400, `Send 1 to ${ANSWERS_MAX} answers at a time.`);
  return D.withTransaction(async client => {
    await oneAtATime(client, D, orgId);
    const rows = await D.queryTx(client, "SELECT id, person_ids, settled_person_ids, settled_rows FROM print_names WHERE org_id = ? AND id = ANY(?::text[])", [orgId, asked]);
    if (rows.length !== asked.length || rows.some(r => r.settled_person_ids.length)) throw REFUSE(409, "That name has been answered again since. Reload the page to see it.");
    for (const r of rows) {
      await D.runTx(client, "UPDATE print_names SET settled_person_ids = ARRAY(SELECT x FROM unnest(settled_person_ids) x WHERE x <> ALL(?::text[])) WHERE org_id = ? AND id = ANY(?::text[])", [r.person_ids, orgId, r.settled_rows]);
      await D.runTx(client, "DELETE FROM print_names WHERE org_id = ? AND id = ?", [orgId, r.id]);
    }
    return rows.length;
  });
}

// ── Somebody erased, or deleted for good ────────────────────────────────────
// A printed name holds everybody's, so that row goes. "Don't print" holds nobody's: it stays for the people who are left, based
// on nothing, so they are asked again and never simply printed.
const FORGET = [
  "DELETE FROM print_names WHERE org_id = $1 AND person_ids && $2::text[] AND (NOT off OR person_ids <@ $2::text[])",
  `UPDATE print_names SET person_ids = ARRAY(SELECT p FROM unnest(person_ids) p WHERE p <> ALL($2::text[])),
          settled_person_ids = ARRAY(SELECT p FROM unnest(settled_person_ids) p WHERE p <> ALL($2::text[])), based_on = '' WHERE org_id = $1 AND person_ids && $2::text[]`,
];
async function forget(step, orgId, ids) { for (const sql of FORGET) await step(sql, [orgId, ids]); }
// And a name somebody typed for another person's line that has theirs in it.
require("../erasure/alsoErase").on("print-names", async ({ step, orgId, donorId, name }) => {
  await forget(step, orgId, [donorId]);
  if (squeeze(name).length > 3) await step("DELETE FROM print_names WHERE org_id = $1 AND position(lower($2) IN lower(print_as)) > 0", [orgId, squeeze(name)]);
});

// The answers that still speak for somebody, for the organization's own export. Nobody in the Trash.
const printedNames = (query, orgId) => query(`SELECT p.print_as, p.off, p.created_by_name, p.created_at,
         (SELECT string_agg(d.name, ' and ' ORDER BY d.name) FROM donors d WHERE d.org_id = p.org_id AND d.id = ANY(p.person_ids)) AS names
    FROM print_names p WHERE p.org_id = ? AND NOT (p.person_ids <@ p.settled_person_ids)
     AND NOT EXISTS (SELECT 1 FROM unnest(p.person_ids) x WHERE NOT EXISTS (SELECT 1 FROM donors d WHERE d.org_id = p.org_id AND d.id = x AND d.deleted_at IS NULL AND d.erased_at IS NULL))
   ORDER BY names, p.id`, [orgId]);

module.exports = { printNames, printedNames, firstDayByName, answer, undoAnswers, forget, filedUnder };
