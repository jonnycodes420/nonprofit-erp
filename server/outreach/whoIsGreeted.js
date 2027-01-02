// server/outreach/whoIsGreeted.js · FIX-132. WHO A CAMPAIGN'S EMAIL GREETS.
//
// Two people who share an address get one copy (shared/numbers/audienceReasons.js), so a couple is greeted as a couple.
// The names are still shared/greeting.js's: it is given the other person as the spouse, and there is no second rule.
// The send, the held copy, every preview and the page that shows an email as it was sent all come here.
"use strict";
const { emailKey } = require("../../shared/numbers/onePerson");
const { neverGave } = require("../../shared/numbers/neverGave");
const PEOPLE = require("../core/atAddress");
const LIVING = require("../core/livingSpouse");
const S = () => require("../boot/share").ctx;

// THE RULE. The other person the email to `person` greets, or null for one name. Both are greeted only when they are
// one household and either could have had this email alone. `at` is everybody in the audience at the address (a third
// one means one name), `able` the ones who could each get it.
function otherOfCouple(G, person, at, able) {
  if (at.length !== 2 || able.length !== 2 || at.some(G.isOrg)) return null;
  if (!at[0].household_id || at[0].household_id !== at[1].household_id) return null;
  return able.find(p => p.id !== person.id) || null;
}

const firstOf = s => String(s || "").trim().split(/\s+/)[0].toLowerCase();

// The spouse typed on the record has a record of their own, in the household or at the address, and it says not to name
// them here: they have died, they were left out of this email themselves, or it thanks people for giving (`thanks`) and
// they never have. With no record of their own, nothing says so and they are named, as always.
async function typedSpouseIsOut(orgId, person, { at = [], able = [], thanks = false, asSent = false } = {}) {
  if (!firstOf(person.spouse_name)) return false;
  if (!asSent && (await LIVING.oneGreetable(orgId, person)).spouse_name == null) return true;   // FIX-302: they have died
  const leftOut = new Set(at.filter(p => !able.some(a => a.id === p.id)).map(p => p.id));
  const them = await PEOPLE.typedSpouse(orgId, person);
  return them.length > 0 && them.every(p => p.deceased === true || leftOut.has(p.id) || (thanks && neverGave(p)));
}

// The person as the email greets them, and what the recipient's row keeps of it: { person, greeted: { donorId, spouse } }.
// `here`: { at, able, thanks }, who is at the address, who could each get this email, and whether it thanks givers.
// `here.asSent`: an email that has gone is shown as it went, whoever has died since.
async function greetedAs(orgId, asked, other = null, here = {}) {
  // FIX-302: a saved greeting that names somebody who has died is not used.
  const saved = here.asSent ? asked.salutation : (await LIVING.oneGreetable(orgId, asked)).salutation, person = saved === asked.salutation ? asked : { ...asked, salutation: saved };
  const G = await import("../../shared/greeting.js");
  const first = other ? G.firstNames({ name: S().displayNameCase(other.name || ""), kind: other.kind }) : "";
  // "Dr. Lane" or "Ann and Bo" is not one first name to put after another.
  if (first && !/[\s.]/.test(first)) return { person: { ...person, spouse_name: first }, greeted: { donorId: other.id, spouse: null } };
  if (await typedSpouseIsOut(orgId, person, here)) return { person: { ...person, spouse_name: null }, greeted: { donorId: null, spouse: false } };
  return { person, greeted: { donorId: null, spouse: !!firstOf(person.spouse_name) } };
}

const otherOf = async (person, at, able) => otherOfCouple(await import("../../shared/greeting.js"), person, at, able);
const thanksGivers = aud => aud.neverGiverOutcome === "left_out";
// One of the people an audience reaches, as their email greets them.
async function greetedIn(orgId, aud, person) {
  const key = emailKey(person.email), here = { at: aud.at.get(key) || [], able: aud.sharing.get(key) || [], thanks: thanksGivers(aud) };
  return greetedAs(orgId, person, await otherOf(person, here.at, here.able), here);
}

// A preview: the email this person would read. For either one of a couple that is the one email their address gets.
// `campaign` holds the segment and the words as they are now. Reads only the people at the address.
async function previewedAs(orgId, person, campaign, opts = {}) {
  const key = emailKey(person && person.email);
  if (!person || !person.id) return person;
  const near = key && campaign && campaign.segment ? await PEOPLE.peopleAt(orgId, key) : [];
  if (near.length > 1) {
    const aud = await S().campaignAudience(campaign, orgId, { ...opts, among: near });
    const goesTo = (aud.sharing.get(key) || [])[0], as = goesTo && await greetedIn(orgId, aud, goesTo);
    if (as && [goesTo.id, as.greeted.donorId].includes(person.id)) return as.person;
  }
  const thanks = !!campaign && await require("./firstGiftRule").outcomeFor(campaign, opts) === "left_out";
  return (await greetedAs(orgId, person, null, { thanks })).person;
}

// The person as an email that has gone greeted them, from what its row kept. A row from before FIX-132 kept nothing.
async function greetedThen(orgId, person, row) {
  if (row && row.greeted_donor_id) {
    const other = await PEOPLE.namedOn(orgId, row.greeted_donor_id);
    return other && other.id !== person.id ? (await greetedAs(orgId, person, other, { asSent: true })).person : { ...person, spouse_name: null };
  }
  return row && row.greeted_spouse === false ? { ...person, spouse_name: null } : person;
}

// The words of a held copy, tags and escapes aside.
const copyWords = p => String((p && (p.html || p.text)) || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/\s+/g, " ").toLowerCase();
const holds = (words, said) => new RegExp(`(^|[^\\p{L}])${said.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(words);

// FIX-302: does this copy itself greet somebody who has died since? The names her record would greet with, less the ones
// it may still use, looked for in the copy. A copy written after the death already greets her alone and goes.
async function copyNamesTheDead(orgId, to, payload) {
  const live = await LIVING.oneGreetable(orgId, to);
  if (live.salutation === to.salutation && live.spouse_name === to.spouse_name) return false;
  const G = await import("../../shared/greeting.js");
  const said = p => { const q = { name: S().displayNameCase(p.name), kind: p.kind, salutation: p.salutation, spouseName: p.spouse_name }; return [G.greetingName(q), G.firstNames(q)]; };
  const may = said(live), words = copyWords(payload);
  return said(to).some(n => n && !may.includes(n) && holds(words, n));
}

// A copy that was held, let go now: the sentence when it names somebody who has died since, or was erased. Else null.
async function heldNamesTheDead(orgId, row, payload) {
  if (!row) return null;
  const to = await PEOPLE.namedOn(orgId, row.donor_id), again = `Nothing was sent. Write a new one to ${to ? S().displayNameCase(to.name) : "the other person"} alone.`;
  if (row.greeted_donor_id) {
    const other = await PEOPLE.namedOn(orgId, row.greeted_donor_id);
    if (!other) return `This email also greets somebody whose record was erased. ${again}`;
    return other.deceased === true ? `This email also greets ${S().displayNameCase(other.name)}, who is marked deceased. ${again}` : null;
  }
  if (!to || !await copyNamesTheDead(orgId, to, payload)) return null;
  const who = to.spouse_name && await typedSpouseIsOut(orgId, to) ? `${S().displayNameCase(to.spouse_name)}, who is marked deceased` : "somebody who is marked deceased";
  return `This email also greets ${who}. ${again}`;
}

module.exports = { otherOf, greetedAs, greetedIn, thanksGivers, previewedAs, greetedThen, heldNamesTheDead };
