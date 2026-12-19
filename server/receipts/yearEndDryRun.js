// server/receipts/yearEndDryRun.js · TRUST-3 item 5. THE HOURS A RUN'S STATEMENTS WOULD NAME.
//
// The fleet looked for "Include volunteer hours" where she'd look for it, the year-end statement screen (Settings →
// Tax receipts → Year-end giving statements), and found it only on one profile's statement. The run has the box, and its
// dry run says, for each statement, the hours it will name: the `volunteer-hours` figure source, the same rule
// statementHours.js uses for one statement.
// FIX-70: one statement adds them up for everyone. It used to fetch every shift of the year as a figure's page of rows and
// look each up in the list of everyone who gave, and read their giving a second time to show the plan's figure anyway.
"use strict";
const { hoursByPerson } = require("./statementHours");

async function dryRunHours(orgId, entries, year, { includeHours = false } = {}) {
  const hours = includeHours ? await hoursByPerson(orgId, year) : new Map();
  const n = entries.length, withHours = entries.filter(e => e.people.some(x => hours.get(x.id) > 0)).length;
  return { hours, withHours,
    hoursSentence: includeHours
      ? `${withHours.toLocaleString("en-US")} of ${n.toLocaleString("en-US")} ${n === 1 ? "statement says" : "statements say"} how many hours the person gave in ${year}. Hours are never money: they sit under the tax lines and change no total.`
      : "Volunteer hours are not on these statements. Tick Include volunteer hours to add each person's hours under the tax lines." };
}

module.exports = { dryRunHours };
