// server/volunteers/pagesCard.js · DONOR-2 item 6 (F10). WHAT THE VOLUNTEERS SCREEN SAYS ABOUT ITS TWO PAGES.
//
// Programs' half of the Volunteers screen's page cards and its decision
// (server/give/volunteerEntry.js is Money's half, which reads the page rows).
// Handed to Money through ctx.publicPagesReaders (server/boot/steps-4.js), so
// Money names no volunteer table and this module names no page or person table.
//
//   facts(orgId)   the upcoming shifts the sign-up page offers, as the page
//                  shows them (volunteerPage.js pageData: the next 90 days of
//                  published public shifts, filled of needed), the open places
//                  on them, and the one shift the decision names: the soonest
//                  with open places, and the people who served its opportunity
//                  before and hold no place on it (ids only; names come from Core)
//
// Two figure sources, each opening the rows its number counts:
//   volunteer-open-places      one row per open place on an upcoming shift (or one shift)
//   volunteer-asked-before     the people who served a shift's opportunity before and
//                              hold no place on it, with the day they last served
"use strict";
const { query } = require("../../db");
const VP = require("./volunteerPage");

const OPEN_SENTENCE = "Each place still open on a published shift in the next 90 days, as your volunteer page shows it: the places a shift needs, less those confirmed. A shift with no limit has no open places to count.";
const BEFORE_SENTENCE = "People who served a shift for this opportunity before today, by a sign-up or hours logged, and hold no place on this one. Anyone marked deceased, do not contact or do not call is left out.";

// The page's shifts, with their open places. A shift with no limit has none to count.
async function upcoming(orgId) {
  const d = await VP.pageData(orgId, []);
  const shifts = d.shifts.map(s => ({ ...s, open: s.needed == null ? 0 : Math.max(0, s.needed - s.filled) }));
  return { today: d.today, shifts, hours: d.impact };
}

// Who served this shift's opportunity before today and holds no place on this shift.
async function askedBefore(orgId, slot, today) {
  return query(
    `SELECT x.person_id, MAX(x.day) AS last_day FROM (
        SELECT g.person_id, s.date AS day FROM volunteer_signups g JOIN volunteer_slots s ON s.id = g.slot_id AND s.org_id = g.org_id
         WHERE g.org_id = ? AND s.opportunity_id = ? AND s.date < ? AND g.status IN ('confirmed','completed') AND g.person_id IS NOT NULL
        UNION ALL
        SELECT v.person_id, v.date::text AS day FROM volunteer_shifts v
         WHERE v.org_id = ? AND v.opportunity_id = ? AND v.date < ? AND v.person_id IS NOT NULL) x
      WHERE NOT EXISTS (SELECT 1 FROM volunteer_signups h WHERE h.org_id = ? AND h.slot_id = ? AND h.person_id = x.person_id
                          AND h.status IN ('confirmed','completed','waitlisted'))
      GROUP BY x.person_id ORDER BY MAX(x.day) DESC, x.person_id LIMIT 200`,
    [orgId, slot.opportunityId, today, orgId, slot.opportunityId, today, orgId, slot.slotId]);
}

// keep(ids) -> the ids that may be asked (Core's marks); handed in so this module names no person table.
async function facts(orgId, { keep } = {}) {
  const u = await upcoming(orgId);
  const open = u.shifts.filter(s => s.open > 0);
  let pick = null;
  for (const s of open.slice(0, 8)) {   // the soonest shifts first; the first with someone to ask is named
    const rows = await askedBefore(orgId, s, u.today);
    const ids = keep ? await keep(rows.map(r => r.person_id)) : rows.map(r => r.person_id);
    if (ids.length) { pick = { shift: s, people: ids }; break; }
  }
  return {
    today: u.today, hours: u.hours,
    shifts: u.shifts.length, openPlaces: open.reduce((a, s) => a + s.open, 0), openShifts: open.length,
    soonestOpen: open[0] || null, pick,
  };
}

// Rows worked out in JavaScript, handed to SQL as one JSON parameter so the drawer pages and foots them.
const fromJson = rows => ({
  sql: `SELECT x.id, x.type, x.donor_id, x.name, x.date, NULL::numeric AS amount, x.detail
          FROM jsonb_to_recordset(?::jsonb) AS x(id text, type text, donor_id text, name text, date text, detail text)`,
  args: [JSON.stringify(rows)],
  order: "date, name, id",
});

function sources() {
  return {
    "volunteer-open-places": {
      label: "Open places on upcoming shifts",
      measure: () => "count",
      params: { slot: "id" },
      sentence: () => OPEN_SENTENCE,
      sql: async (orgId, p) => {
        const u = await upcoming(orgId);
        const rows = [];
        for (const s of u.shifts.filter(x => !p.slot || x.slotId === p.slot)) {
          for (let i = 1; i <= s.open; i++) rows.push({ id: `${s.slotId}:${i}`, type: "shift", donor_id: null, name: s.oppName || "A shift",
            date: s.date, detail: `${s.label} · place ${s.filled + i} of ${s.needed}, still open` });
        }
        return fromJson(rows);
      },
    },
    "volunteer-asked-before": {
      label: "Served this before, not signed up",
      measure: () => "count",
      params: { slot: "id:required" },
      sentence: () => BEFORE_SENTENCE,
      sql: async (orgId, p, deps) => {
        const u = await upcoming(orgId);
        const s = u.shifts.find(x => x.slotId === p.slot);
        const P = require("../donors/peopleByIds");
        const rows = s ? await askedBefore(orgId, s, u.today) : [];
        const marks = await P.marksByIds(query, orgId, rows.map(r => r.person_id), null);
        const ok = rows.filter(r => marks.has(r.person_id) && !marks.get(r.person_id).some(m => ["deceased", "do not contact", "do not call"].includes(m)));
        const names = new Map((await P.namesByIds(query, orgId, ok.map(r => r.person_id), null)).map(n => [n.id, n.name]));
        return fromJson(ok.map(r => ({ id: r.person_id, type: "person", donor_id: r.person_id, name: names.get(r.person_id) || "Someone",
          date: String(r.last_day).slice(0, 10), detail: "Last served" })));
      },
    },
  };
}

module.exports = { facts, sources, OPEN_SENTENCE, BEFORE_SENTENCE };
