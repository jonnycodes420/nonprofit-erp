// server/shared/emailLeft.js · FIX-277. WHAT AN EMAIL STILL HAS IN IT THAT NOBODY FILLED, READ AS THE PERSON WHO GETS IT READS IT.
// The send gate asks it about every email to a donor, and a plain campaign asks it before the first person.
//   · a field in braces and the like, {{first_name}} too: by now everything Steward fills is filled (shared/numbers/unfilled.js)
//   · one of Steward's fields by name in square brackets: "[Donor Name]", "[first_name]". "[sic]" and "[enclosed]" are words.
//     « » are quotation marks in French and Spanish, so there it takes a name of two words or more: «First Name».
//   · Steward's own blanks, "[add the date of your visit]", and a greeting with no name, "Dear ," (shared/brandKit.js)
"use strict";
const U = require("../../shared/numbers/unfilled");
const NAMES = require("./fieldNames");
const { namesOnFile } = require("../core/namesOnFile");
const KIT = import("../../shared/brandKit.js");

const NO_NAME = /,$/;   // "Dear ,": a greeting, not a field
const squash = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
let KEYS = new Set(); KIT.then(B => { KEYS = new Set(B.MERGE_KEYS.map(squash)); });
// Steward's fields by name, in [ ] and « ».
const namedIn = html => U.unfilledIn(U.wordsOfHtml(html), { square: true }).filter(raw => U.isSquare(raw) && (NAMES.suggestFor(raw) || KEYS.has(squash(U.nameOf(raw)))) && (raw[0] === "[" || /\S[\s_]+\S/.test(U.nameOf(raw))));
async function leftInEmail(...texts) {
  const B = await KIT;
  const found = texts.filter(Boolean).flatMap(t => {
    return [...U.unfilledIn(U.wordsOfHtml(t), { raw: true }), ...namedIn(t), ...B.placeholdersIn(t).map(p => p.replace(/\s+/g, " "))];
  });
  return [...new Set(found)];
}

// A NAME ON FILE IS A NAME. "Dear The {Blue} Fund," and "Thank you for Gala [Event]" were filled, from the records. Asked only once
// something was found: what is left with those names taken out. A name that is nothing but a field ("{first name}", from a file
// nobody filled) is no name, and in a person's own name a field of Steward's never is.
const anyIn = t => [...U.unfilledIn(t, { paper: true, raw: true }), ...U.unfilledIn(t, { square: true, raw: true })];
// People name a campaign after its subject, "{first name}, we miss you" and all, and that makes the field no name. "Gala [Event]" is one.
const aField = (raw, kind) => { const f = NAMES.suggestFor(raw);
  return kind === "person" ? !!f : !!(f && !U.isSquare(raw)) || ["name", "first_name", "last_name", "salutation"].includes(f) || /name\b/i.test(raw); };
async function leftBesideNames(query, orgId, donorId, texts) {
  const found = await leftInEmail(...texts);
  if (!found.length || !orgId) return found;
  const names = [];
  for (const r of await namesOnFile(query, orgId, donorId)) for (const n of [r.name, r.other]) {
    const raws = n ? anyIn(n) : [], own = raws.reduce((s, x) => s.split(x).join(" "), n || "");
    if (!raws.length || !/[\p{L}\p{N}]/u.test(own) || n.includes("{{") || raws.some(x => aField(x, r.kind))) continue;
    names.push(n, ...(r.kind === "person" ? n.split(/\s+/).filter(w => anyIn(w).length) : []));   // and the first or last name alone
  }
  if (!names.length) return found;
  // The longest first, whatever its letters' case: a heading is in capitals.
  const any = new RegExp(names.sort((a, b) => b.length - a.length).map(n => n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|"), "gi");
  const still = new Set(await leftInEmail(...texts.filter(Boolean).map(t => U.asHtml(U.wordsOfHtml(t).replace(any, "x")))));
  return found.filter(f => NO_NAME.test(f) || still.has(f));
}

// "This email still has {first name} in it. Fill it in or take it out, then send it."
function stillHas(left) {
  const fields = left.filter(l => !NO_NAME.test(l)), them = fields.length > 1 ? "them" : "it";
  return fields.length ? `This email still has ${U.andList(fields)} in it. Fill ${them} in or take ${them} out, then send it.`
    : `This email still has “${left[0]}” with no name in it. Fill it in, then send it.`;
}

module.exports = { leftInEmail, leftBesideNames, namedIn, stillHas, NO_NAME };
