// server/outreach/whoIsGreeted.js · FIX-132. WHO A CAMPAIGN'S EMAIL GREETS.
//
// Two people who share an address get one copy (shared/numbers/audienceReasons.js), so a couple is greeted as a couple.
// The names are still shared/greeting.js's: it is given the other person as the spouse, and there is no second rule.
// The send, the held copy, every preview and the page that shows an email as it was sent all come here.
"use strict";
const { emailKey } = require("../../shared/numbers/onePerson");
const PEOPLE = require("../core/atAddress");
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

// The spouse typed on the record has a record of their own, in the household or at the address, marked deceased.
async function typedSpouseDied(orgId, person) {
  const spouse = firstOf(person.spouse_name);
  if (!spouse) return false;
  const them = (await PEOPLE.closeTo(orgId, person)).filter(p => String(p.name || "").toLowerCase().split(/\s+/).slice(0, 2).includes(spouse));   // "Cal Webb", "Dr. Cal Webb"
  return them.some(p => p.deceased === true) && !them.some(p => p.deceased !== true);
}

// The person as the email greets them, and what the recipient's row keeps of it: { person, greeted: { donorId, spouse } }.
async function greetedAs(orgId, person, other = null) {
  const G = await import("../../shared/greeting.js");
  const first = other ? G.firstNames({ name: S().displayNameCase(other.name || ""), kind: other.kind }) : "";
  // "Dr. Lane" or "Ann and Bo" is not one first name to put after another.
  if (first && !/[\s.]/.test(first)) return { person: { ...person, spouse_name: first }, greeted: { donorId: other.id, spouse: null } };
  if (await typedSpouseDied(orgId, person)) return { person: { ...person, spouse_name: null }, greeted: { donorId: null, spouse: false } };
  return { person, greeted: { donorId: null, spouse: !!firstOf(person.spouse_name) } };
}

const otherOf = async (person, at, able) => otherOfCouple(await import("../../shared/greeting.js"), person, at, able);
// For one of the people an audience reaches: who their email greets with them.
async function otherIn(aud, person) {
  const key = emailKey(person.email);
  return otherOf(person, (aud.at && aud.at.get(key)) || [], (aud.sharing && aud.sharing.get(key)) || []);
}

// A preview: the email this person would read. For either one of a couple that is the one email their address gets.
// `campaign` holds the segment and the words as they are now. Reads only the people at the address.
async function previewedAs(orgId, person, campaign, opts = {}) {
  const key = emailKey(person && person.email);
  if (!person || !person.id) return person;
  const near = key && campaign && campaign.segment ? await PEOPLE.peopleAt(orgId, key) : [];
  if (near.length > 1) {
    const aud = await S().campaignAudience(campaign, orgId, { ...opts, among: near });
    const goesTo = (aud.sharing.get(key) || [])[0], other = goesTo && await otherIn(aud, goesTo);
    if (other && [goesTo.id, other.id].includes(person.id)) return (await greetedAs(orgId, goesTo, other)).person;
  }
  return (await greetedAs(orgId, person)).person;
}

// The person as an email that has gone greeted them, from what its row kept. A row from before FIX-132 kept nothing.
async function greetedThen(orgId, person, row) {
  if (row && row.greeted_donor_id) {
    const other = await PEOPLE.namedOn(orgId, row.greeted_donor_id);
    return other && other.id !== person.id ? (await greetedAs(orgId, person, other)).person : { ...person, spouse_name: null };
  }
  return row && row.greeted_spouse === false ? { ...person, spouse_name: null } : person;
}

module.exports = { otherOf, otherIn, greetedAs, previewedAs, greetedThen };
