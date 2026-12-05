// shared/numbers/isOrganization.js · ATLAS-17 item 2. WHO IS AN ORGANIZATION: ONE RULE.
//
// Jarvis (4 to 5 Dec): "Atlas's organization filter matches only 2 records ... and excludes Fenwick and Wrenfield
// Boatworks entirely." Read on staging (SELECT only): of the walk org's records, two carry donors.kind =
// 'organisation' (British spelling, written by the import's organization column); every record added by hand
// (POST /donors, addPerson.js) leaves kind empty, so "Fenwick Holdings, Inc." is kind NULL like a person. The Ask
// query plan's filter read COALESCE(kind, 'person'), so it saw two organizations.
//
// THE RULE: a record is an organization when its kind says so, in either spelling, or, with no kind stated, when
// its name reads as an organization's (a legal or institutional word: Inc, LLC, Holdings, Foundation, Church ...,
// the words donorList.js's Sort: last name uses, legal suffixes, a few trade words, and any word ending in
// "works", as in "Wrenfield Boatworks"). A kind of 'person' is a person,
// whatever the name. Rankings never filter by this: people and organizations are ranked together.
"use strict";

const ORG_WORDS = "foundation|fund|trust|inc|incorporated|llc|ltd|limited|plc|llp|holdings|company|co|corp|corporation|association|society|council|bank|group|partners|university|school|college|ministries|institute|club|church|ymca|ywca|enterprises|industries|associates|agency|shipping|logistics|capital|services|studios|\\w+works";   // "Wrenfield Boatworks"
const KINDS = ["organization", "organisation", "org"];

// SQL: person `d` is an organization.
const IS_ORGANIZATION = (d = "d") => `(lower(COALESCE(${d}.kind, '')) IN ('organization','organisation','org')
  OR (COALESCE(${d}.kind, '') = '' AND lower(COALESCE(${d}.name, '')) ~ '\\m(${ORG_WORDS})\\M'))`;

// The same rule for a row already read ({ kind, name }).
const ORG_RE = new RegExp(`\\b(?:${ORG_WORDS})\\b`, "i");
function isOrganization(d) {
  const k = String((d && d.kind) || "").toLowerCase();
  if (k) return KINDS.includes(k);
  return ORG_RE.test(String((d && d.name) || ""));
}

module.exports = { IS_ORGANIZATION, isOrganization, ORG_WORDS };
