// server/dataHealth/suggestions.js · DATA-1 item 1. DATA HEALTH IS A QUEUE OF SUGGESTIONS.
//
// The pure half: what each kind of suggestion finds on a person, and the fix
// it proposes. Nothing here reads or writes the database, so the page, the
// import receipt's count and the tests read the SAME rows. One row is one
// suggestion; the count at the top of the page is the length of the list.
//
//   duplicate         two people who look like one (dataHealth.js findPairs)
//   name_case         a person's name typed in all capitals or all lower case
//   email_bounced     the main email bounced
//   address_no_zip    a street address with no ZIP
//   gifts_no_address  someone who has given, with no street address
//
// A dismissal is remembered by (kind, key), and each key carries the value it
// was about, so a dismissed suggestion never comes back for the same reason.
// A duplicate's dismissal is the pair dismissal the duplicates line already
// keeps ("pair"), so the two never disagree.
"use strict";

const DH = require("./dataHealth"), DG = require("./groups"), { held } = require("../donors/addressMark");
const { written, shownName } = require("./inYourFile");   // FIX-294: two people of one name, as their file wrote them

const KINDS = ["duplicate", "name_case", "email_bounced", "address_no_zip", "gifts_no_address"];
// The dismissal table's kind for each, and the words for the page's filter.
const DISMISS_KIND = { duplicate: "pair", name_case: "name_case", email_bounced: "email_bounced", address_no_zip: "address_no_zip", gifts_no_address: "gifts_no_address" };
const KIND_WORDS = {
  duplicate: { one: "likely duplicate", many: "likely duplicates" },
  name_case: { one: "name in all capitals or all lower case", many: "names in all capitals or all lower case" },
  email_bounced: { one: "email that bounced", many: "emails that bounced" },
  address_no_zip: { one: "address missing a ZIP", many: "addresses missing a ZIP" },
  gifts_no_address: { one: "giver with no address", many: "givers with no address" },
};
const isKind = k => KINDS.includes(k);
const blank = v => v == null || String(v).trim() === "";
const sameName = (a, b) => DH.normName(a.name) === DH.normName(b.name);
const plural = (n, w) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? w.one : w.many}`;

// ── Names ──────────────────────────────────────────────────────────────────
// "MARY O'NEILL" → "Mary O'Neill", "mcdonald" → "McDonald", "anne-marie" → "Anne-Marie".
function nameWord(w) {
  if (!w) return w;
  const low = w.toLowerCase();
  if (/^(ii|iii|iv|vi|vii)$/.test(low)) return low.toUpperCase();
  if (/^(jr|sr)\.?$/.test(low)) return low[0].toUpperCase() + low.slice(1);
  if (/^phd,?$/.test(low)) return low.replace("phd", "PhD");
  // FIX-271: a capital starts the word and each part after a hyphen, a period, a slash, a bracket or a quotation mark.
  return low.replace(/[^-./("“]+/g, part => part.split(/(['’])/).map((p, i, all) => {
    if (!p || i % 2) return p;   // the odd ones are the apostrophes
    // O'Neill, D'Angelo: the letter after an apostrophe is a capital when the part before it is one letter
    if (i > 0 && all[i - 2].length !== 1) return p;
    if (/^mc[a-z]{2,}/.test(p)) return "Mc" + p[2].toUpperCase() + p.slice(3);
    return p[0].toUpperCase() + p.slice(1);
  }).join(""));
}
const nameCase = s => String(s || "").trim().split(/\s+/).map(nameWord).join(" ");
// A name typed all in capitals or all in lower case, with three letters or more.
// An organization's name is its own ("YMCA", "ACME Fund") and is left alone.
function nameCaseOf(d) {
  if (d.kind === "organization" || d.kind === "organisation") return null;
  const name = String(d.name || "").trim();
  const letters = name.replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return null;
  const upper = name === name.toUpperCase(), lower = name === name.toLowerCase();
  if (!upper && !lower) return null;
  const after = nameCase(name);
  if (after === name) return null;
  return { found: upper ? "Name typed in capitals" : "Name typed in lower case", after };
}

// ── Emails ─────────────────────────────────────────────────────────────────
// The bounced address comes off the main line. A second email that has not
// bounced takes its place; otherwise the record keeps no main email. Either
// way the old address is written into Notes, so nothing is lost.
function bouncedFix(d, bounced) {
  const email = String(d.email || "").trim();
  const other = String(d.email2 || "").trim();
  const otherOk = other && DH.isValidEmail(other) && other.toLowerCase() !== email.toLowerCase() && !bounced.has(other.toLowerCase());
  return otherOk
    ? { proposal: { email: other, email2: null }, fix: `Make ${other} the main email. ${email} moves to Notes.` }
    : { proposal: { email: null }, fix: `Take ${email} off the record. It moves to Notes, so nothing is sent to it.` };
}

// ── Addresses ──────────────────────────────────────────────────────────────
const lineKey = d => DH.normName(d.address).replace(/\s+/g, " ").trim();
const placeKey = d => `${lineKey(d)}|${DH.normName(d.city)}|${String(d.state || "").trim().toUpperCase()}`;
const US = d => blank(d.country) || /^(us|usa|united states( of america)?)$/i.test(String(d.country).trim());
const addressLine = a => [a.address, a.address2, [a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(x => !blank(x)).join(", ");
// A ZIP the record already holds somewhere else: typed at the end of the street
// line or the city, or on another person at the same street, city and state.
// FIX-271: five digits after "PO Box", "Unit", "County Road" and the like number the box, the unit or the road. "FL 33101" is
// Florida, never a floor, and "18 Weir Road 04915" ends in its ZIP: a plain Road numbers nothing, a County Road does. Nobody
// can list every word for a box, so a street line with no number, comma or state before the digits ("Casilla 11842") is not
// believed either: typing a ZIP costs a moment, and a wrong one saved by "Accept all" has no Undo.
const NUMBERED = new RegExp("(?:" + [
  String.raw`#`,
  String.raw`(?:box|\bbx)\.?`,                              // PO Box, POBOX, Mailbox, Lockbox
  String.raw`\bp\.?\s?o\.?(?:\s?b)?\.?`,                    // PO, P.O., POB, P.O.B., P O B
  String.raw`\b(bag|drawer|caller|pmb|psc|cmr|msc|mail\s?stop)\.?`,
  String.raw`\b(unit|suite|ste|apt|apto|apartment|room|rm|floor|lot|space|spc|trailer|trlr|building|bldg|dept|no|num|number)\.?`,
  String.raw`\b(office|ofc|slip|berth|studio|hangar|hngr|cabin|stall|locker|parcel|tract)\.?`,
  String.raw`(?:^|,|\b(?:st|street|ave|avenue|rd|road|dr|drive|blvd|ln|lane|way|ct|court|pl|place|pkwy|hwy)\.?)\s?bay`,   // never Green Bay
  String.raw`\b(route|rte|rt|highway|hwy|interstate|i|u\.?\s?s|rr|hc|cr|sr|fm|rm)\.?`,
  String.raw`\b(county|co|state|rural|township|twp|forest|ranch|farm|(farm|ranch)[\s-]to[\s-]market|private|service|business)\.?\s(road|rd|loop|spur)\.?`,
  String.raw`(?:^|,)\s?(?:\d+[a-z]?\s)?(road|rd|loop|spur)\.?`,
].join("|") + ")[\\s#.:-]*$", "i");
const LONGEST = 120;   // only the end of a line is read, so a very long one costs nothing
const tidy = s => String(s || "").replace(/\s+/g, " ").trim().slice(-LONGEST);
const PLACED = s => /[\d,]/.test(s) || /\bgeneral delivery$/i.test(s) || DH.STATES.has((/(?:^|[\s.])([A-Za-z]{2})\.?$/.exec(s) || ["", ""])[1].toUpperCase());
const IN_CITY = "1 City";   // what zipIn is told comes before a ZIP typed in the city's own box
function zipIn(line, before) {
  const m = tidy(line).match(/^(.*?)(\d{5}(?:-\d{4})?)$/), above = tidy(before);
  if (!m || /[^\s,.-]$/.test(m[1]) || /\d-$/.test(m[1])) return null;   // "#10450", "A10450", "12-10450": part of something else
  const own = m[1].replace(/[\s.-]+$/, ""), words = own.replace(/[\s,.-]+$/, "") || above;   // the digits alone on their line: what the line above ends in
  return !words || NUMBERED.test(words) || !(PLACED(own) || PLACED(above) || PLACED(words)) ? null : m[2];
}
function zipFor(d, zipsByPlace) {
  const zip = zipIn(d.address2, d.address) || zipIn(d.city, IN_CITY) || zipIn(d.address, "");
  if (zip) return { zip, from: "typed into the address" };
  const z = zipsByPlace.get(placeKey(d));
  return z ? { zip: z.zip, from: `on ${z.name}, at the same address` } : null;
}

// ── The queue ──────────────────────────────────────────────────────────────
// people: live people (routes/dataHealth.js PERSON_COLS, with notes not needed).
// pairs: findPairs' pairs. bounced: Map of lower-case email → reason.
// givers: Set of person ids with a gift above zero on file (shared/numbers/money.js GIFT).
// dismissed: { kind: Set(key) }. onlyIds: a Set of person ids (an import's people), or null.
function buildSuggestions({ people, pairs, bounced, givers, dismissed = {}, onlyIds = null }) {
  const byId = new Map(people.map(d => [d.id, d]));
  const gone = (kind, key) => !!(dismissed[DISMISS_KIND[kind]] && dismissed[DISMISS_KIND[kind]].has(key));
  const inScope = id => !onlyIds || onlyIds.has(id);
  const rows = [];
  const brief = d => ({ id: d.id, name: d.name, place: [d.city, d.state].filter(Boolean).join(", ") || null,
    email: d.email || null, giftCount: Number(d.gift_count || 0), lifetimeCents: Math.round(Number(d.total_giving || 0) * 100) });

  // 1 · likely duplicates, strongest first (findPairs' order). The one kept is
  // the one with more gifts, else the one on file longer (the bulk merge's rule).
  // HONEST-16: records of one name that are all pairs of each other are one row (groups.js).
  const groups = DG.groupsOf(pairs.filter(p => byId.has(p.a) && byId.has(p.b) && !gone("duplicate", p.key || DH.pairKey(p.a, p.b))), byId);
  const pairRows = groups.filter(g => g.ids.length === 2).map(g => g.pairs[0]);
  for (const g of groups.filter(x => x.ids.length > 2 && x.ids.some(inScope))) {
    const [K, ...rest] = DG.keepFirst(g.ids.map(id => byId.get(id))), filed = new Set([K, ...rest].map(written).filter(Boolean));
    rows.push({ kind: "duplicate", key: g.key, donorId: K.id, name: K.name,
      found: `${g.ids.length} records named ${K.name}${filed.size ? ` (in your file: ${[...filed].join(", ")})` : ""} may be one person: ${g.reasons.join("; ") || "similar records"}.`,
      fix: `Merge the ${g.ids.length} into one, keeping the ${Number(K.gift_count || 0) > Number(rest[0].gift_count || 0) ? "record with the most gifts" : "record added first"}. Undo stays open for 30 days.`,
      confidence: g.confidence, crossHousehold: g.crossHousehold, records: g.ids.length, keptId: K.id, mergedId: rest[0].id, mergedIds: rest.map(d => d.id),
      kept: brief(K), merged: brief(rest[0]), canAccept: true });
  }
  for (const p of pairRows) {
    if (!inScope(p.a) && !inScope(p.b)) continue;
    const A = byId.get(p.a), B = byId.get(p.b);
    if (!A || !B || gone("duplicate", p.key || DH.pairKey(p.a, p.b))) continue;
    const ga = Number(A.gift_count || 0), gb = Number(B.gift_count || 0);
    const keepA = ga !== gb ? ga > gb : new Date(A.created_at) <= new Date(B.created_at);
    const K = keepA ? A : B, M = keepA ? B : A;
    rows.push({ kind: "duplicate", key: DH.pairKey(p.a, p.b), donorId: K.id, name: K.name,
      found: `May be the same person as ${shownName(M)}: ${(p.reasons || []).join("; ") || "similar records"}.`,
      fix: `${sameName(K, M) ? `Merge the two into one, keeping the ${ga !== gb ? `record with ${Math.max(ga, gb) === 1 ? "the gift" : "the gifts"}` : "record added first"}` : `Merge ${shownName(M)} into ${shownName(K)}`}. Undo stays open for 30 days.`,
      confidence: p.confidence, crossHousehold: !!p.crossHousehold,
      keptId: K.id, mergedId: M.id, kept: brief(K), merged: brief(M), canAccept: true });
  }

  // the street addresses with a ZIP, for a missing one to borrow
  const zipsByPlace = new Map();
  for (const d of people) {
    if (blank(d.address) || blank(d.zip) || blank(d.city)) continue;
    const k = placeKey(d);
    if (!zipsByPlace.has(k)) zipsByPlace.set(k, { zip: String(d.zip).trim(), name: d.name });
  }
  // a household's address, for a giver who has none: never one mail came back from (FIX-183)
  const homeOf = new Map();
  for (const d of people) {
    if (!d.household_id || blank(d.address) || held(d) || homeOf.has(d.household_id)) continue;
    homeOf.set(d.household_id, { address: d.address, address2: d.address2 || null, city: d.city || null, state: d.state || null, zip: d.zip || null, name: d.name });
  }

  const sorted = people.filter(d => inScope(d.id)).sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  for (const d of sorted) {
    // 2 · a name in capitals or lower case
    const nc = nameCaseOf(d);
    if (nc && !gone("name_case", `${d.id}:${d.name}`)) {
      rows.push({ kind: "name_case", key: `${d.id}:${d.name}`, donorId: d.id, name: d.name,
        found: `${nc.found}: "${d.name}".`, fix: `Write it "${nc.after}".`, proposal: { name: nc.after }, edit: { field: "name", value: nc.after }, canAccept: true });
    }
    // 3 · the main email bounced
    const e = String(d.email || "").trim().toLowerCase();
    const didBounce = e && ((d.email_unreachable && d.email_unreachable_reason !== "complained") || bounced.get(e) === "bounced");
    if (didBounce && !gone("email_bounced", `${d.id}:${e}`)) {
      const f = bouncedFix(d, bounced);
      rows.push({ kind: "email_bounced", key: `${d.id}:${e}`, donorId: d.id, name: d.name,
        found: `${d.email} bounced.`, fix: f.fix, proposal: f.proposal, edit: { field: "email", value: "" }, canAccept: true });
    }
    // 4 · a street address with no ZIP (a US address: a ZIP is how the post office reads it)
    if (!blank(d.address) && blank(d.zip) && US(d)) {
      const key = `${d.id}:${DH.oneLine({ address: d.address, address2: d.address2, city: d.city, state: d.state, zip: "" })}`;
      if (!gone("address_no_zip", key)) {
        const z = zipFor(d, zipsByPlace);
        rows.push({ kind: "address_no_zip", key, donorId: d.id, name: d.name,
          found: `${addressLine(d)} has no ZIP.`,
          fix: z ? `Add the ZIP ${z.zip}, ${z.from}.` : "Type the ZIP: Steward has no ZIP for this street on file.",
          proposal: z ? { zip: z.zip } : null, edit: { field: "zip", value: z ? z.zip : "" }, canAccept: !!z });
      }
    }
    // 5 · has given, and no street address to thank them at
    if (givers.has(d.id) && blank(d.address) && !d.deceased && !gone("gifts_no_address", d.id)) {
      const home = d.household_id ? homeOf.get(d.household_id) : null;
      rows.push({ kind: "gifts_no_address", key: d.id, donorId: d.id, name: d.name,
        found: "Has given, and has no street address on file.",
        fix: home ? `Use the household's address, on ${home.name}: ${addressLine(home)}.` : "Type the address: no one in their household has one on file.",
        proposal: home ? { address: home.address, address2: home.address2, city: home.city, state: home.state, zip: home.zip } : null,
        edit: { field: "address", value: home ? { address: home.address, address2: home.address2 || "", city: home.city || "", state: home.state || "", zip: home.zip || "" } : { address: "", address2: "", city: "", state: "", zip: "" } },
        canAccept: !!home });
    }
  }
  // `shown` is what the row is headed with; `name` stays the record's own. A row about the name itself shows that name.
  for (const r of rows) r.shown = r.kind === "name_case" ? r.name : shownName(byId.get(r.donorId));
  return rows;
}

// The counts by kind, and the one sentence for the top of the page.
function countsOf(rows) {
  const byKind = Object.fromEntries(KINDS.map(k => [k, 0]));
  for (const r of rows) byKind[r.kind]++;
  return { total: rows.length, byKind };
}
// SCOPE-1 item 6 (wave 199: Data Health's headline 97 beside its "Every check" list's 261): what each counts.
const MEASURE = "A suggestion is one fix Steward can propose for you to accept: merge a likely duplicate, write a name in the usual case, take off an email that bounced, add a ZIP, or find an address for someone who gives. The checks under Every check count every record each check finds, fixable or not, and one record can be in more than one check, so those counts are not added into this one.";
function sentenceOf(rows, { forImport = false } = {}) {
  const n = rows.length;
  if (!n) return forImport ? "No suggestions for the people this file brought in." : "No suggestions: nothing Steward checks for needs a fix.";
  const parts = KINDS.filter(k => rows.some(r => r.kind === k)).map(k => plural(rows.filter(r => r.kind === k).length, KIND_WORDS[k]));
  return `${n.toLocaleString("en-US")} ${n === 1 ? "suggestion" : "suggestions"}${forImport ? " for the people this file brought in" : ""}: ${parts.join(", ")}.`;
}
// The import receipt's line (item 2): "12 suggestions for the people this file brought in".
const importLine = n => `${Number(n).toLocaleString("en-US")} ${n === 1 ? "suggestion" : "suggestions"} for the people this file brought in`;

// An edit she typed, checked before it is written. Returns { value } or { error }.
function cleanEdit(kind, raw) {
  if (kind === "name_case") {
    const v = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
    if (!v) return { error: "Type the name." };
    if (v.length > 200) return { error: "A name is 200 characters or fewer." };
    return { value: { name: v } };
  }
  if (kind === "email_bounced") {
    const v = String(raw == null ? "" : raw).trim();
    if (!v) return { value: { email: null } };
    if (!DH.isValidEmail(v)) return { error: "That isn't a valid email address." };
    return { value: { email: v } };
  }
  if (kind === "address_no_zip") {
    const v = String(raw == null ? "" : raw).trim();
    if (!/^\d{5}(-\d{4})?$/.test(v)) return { error: "A ZIP is five digits, like 04101, or nine, like 04101-1234." };
    return { value: { zip: v } };
  }
  if (kind === "gifts_no_address") {
    const a = raw && typeof raw === "object" ? raw : {};
    const t = k => String(a[k] == null ? "" : a[k]).trim().slice(0, 200) || null;
    const v = { address: t("address"), address2: t("address2"), city: t("city"), state: t("state"), zip: t("zip") };
    if (!v.address) return { error: "Type the street address." };
    if (!v.city && !v.zip) return { error: "Type the city or the ZIP as well." };
    if (v.zip && !/^\d{5}(-\d{4})?$/.test(v.zip)) return { error: "A ZIP is five digits, like 04101, or nine, like 04101-1234." };
    return { value: v };
  }
  return { error: "That suggestion can't be edited here." };
}

module.exports = { MEASURE, KINDS, KIND_WORDS, DISMISS_KIND, isKind, nameCase, nameCaseOf, buildSuggestions, countsOf, sentenceOf, importLine, cleanEdit, zipIn };
