// calendarSaw.js · FIX-315. A DRAG SAYS WHAT IT SAW.
//
// A calendar left open holds old times, and a drag sent them back over a
// colleague's change. Every drag and Undo now sends `was`, what its screen
// showed; the item's own route compares it with the row and saves only if the
// row still says that, with the same values repeated in the UPDATE, so two
// drags at once cannot both pass. A request with no `was` (a tab opened before
// this) is taken as before.
const pad = n => String(n).padStart(2, "0");
const hm = v => (v ? String(v).slice(0, 5) : null);
const addMin = (hhmm, m) => { const [h, mm] = String(hhmm).split(":").map(Number); const t = Math.min(23 * 60 + 59, h * 60 + mm + m); return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };

// How the calendar draws them (server/tasks/calendar.js reads these too).
const eventTimes = r => { const st = hm(r.start_time); return { startTime: st, endTime: st ? hm(r.end_time) || addMin(st, 120) : null }; };
const shiftTimes = r => ({ startTime: hm(r.start_time) || "09:00", endTime: hm(r.end_time) || "12:00" });

// Each key `was` carries must match what the row says now; empty is empty.
const moved = (was, now) => !!was && Object.keys(now).some(k => (was[k] || null) !== (now[k] || null));
const changed = word => ({ error: "changed_since", sentence: `Somebody changed this ${word} since your calendar opened. It shows the new time now. Nothing moved.` });

module.exports = { hm, addMin, eventTimes, shiftTimes, moved, changed };
