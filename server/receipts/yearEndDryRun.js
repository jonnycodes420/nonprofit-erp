// server/receipts/yearEndDryRun.js · TRUST-3 item 5. THE YEAR-END RUN'S DRY RUN, PERSON BY PERSON.
//
// The fleet looked for "Include volunteer hours" where she'd look for it, the year-end statement screen (Settings →
// Tax receipts → Year-end giving statements), and found it only on one profile's statement. The run now has the box,
// and its dry run lists each person the run would write to: what they gave in the year (the ledger's own sum,
// shared/numbers/givingBetween.js) and, with the box ticked, the hours their statement will name (the
// `volunteer-hours` figure source, the same rule statementHours.js uses for one statement), all read in two
// statements for the whole list, never one per person.
"use strict";

async function dryRunRows(query, orgId, donorRows, year, { includeHours = false, today } = {}) {
  const ids = donorRows.map(d => d.id);
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const giving = await require("../../shared/numbers/givingBetween").givingBetweenOf(query, orgId, { from, to, today, donorIds: ids });
  const hours = new Map();
  if (includeHours && ids.length) {
    const FS = require("../figures");
    const f = await FS.figure(orgId, { key: "volunteer-hours", params: { from, to } }, {}, { page: 1, pageSize: 100000 });
    for (const r of (f && f.rows) || []) { const id = r.donorId || r.donor_id; if (ids.includes(id)) hours.set(id, (hours.get(id) || 0) + Math.round(Number(r.amount || 0) * 100)); }   // a figure's rows are shaped (donorId)
  }
  const rows = donorRows.map(d => ({
    donorId: d.id, name: d.name, email: d.email || null,
    givenCents: (giving.get(d.id) || {}).cents || 0,
    hours: includeHours ? (hours.get(d.id) || 0) / 100 : null,
  })).sort((a, b) => b.givenCents - a.givenCents || String(a.name).localeCompare(String(b.name)));
  const withHours = rows.filter(r => r.hours > 0).length;
  return { rows, includeHours, withHours,
    hoursSentence: includeHours
      ? `${withHours.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "statement says" : "statements say"} how many hours the person gave in ${year}. Hours are never money: they sit under the tax lines and change no total.`
      : "Volunteer hours are not on these statements. Tick Include volunteer hours to add each person's hours under the tax lines." };
}

module.exports = { dryRunRows };
