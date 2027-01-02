// shared/calendarMoves.js · CAL-1. A DRAG IS A REQUEST TO THE ITEM'S OWN ROUTE.
//
// The calendar never writes on its own account. Dragging a block (or its
// bottom edge) becomes the request that item's own screen already makes:
//   meeting  POST  /calendar/events/:id/move   { date, time, zone, minutes }  (the
//            route moves it on Google or Outlook first, or says it can't)
//   step     PUT   /threads/:id                { due, time }
//   shift    PATCH /volunteer-hub/slots/:id    { date, startTime, endTime }
//   event    PATCH /events/:id/schedule        { date, startTime, endTime }
//   deadline PUT   /grants/milestones/:id      { dueDate }  (its follow-up moves too)
// so each move is that route's one audit write. Undo is the same route with
// the values the item had before: exactly back, and audited like any write.
// FIX-315: each carries `was`, what the screen showed; a row that moved since is refused (server/core/calendarSaw.js).
//
// A move is a DELTA (whole days and minutes) applied to what the item holds,
// on the clock the calendar shows: 9 AM dragged a week on is 9 AM, over a clock
// change too (FIX-222: a day was counted as 1,440 minutes, and it was 10).
// Pure: no fetch, no clock. The page and the test both build requests here.

const pad = n => String(n).padStart(2, "0");
export function addDaysCivil(ymd, n) {
  const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
// "HH:MM" + minutes, with the days it rolled over.
export function addMinutes(hhmm, mins) {
  const [h, m] = String(hhmm).split(":").map(Number);
  const t = h * 60 + m + mins;
  const day = Math.floor(t / 1440), r = ((t % 1440) + 1440) % 1440;
  return { time: `${pad(Math.floor(r / 60))}:${pad(r % 60)}`, days: day };
}

// What a move would change, or { refused } in plain words.
//   item: the calendar's item (type, ref, start, end, allDay, editable)
//   d:    { days, minutes, endMinutes } — start moves by days+minutes; the end
//         moves by the same plus endMinutes (a resize is days 0, minutes 0).
//   zone: the clock the calendar is showing, sent with a meeting's new time.
export function moveRequest(item, d, zone) {
  const days = d.days || 0, mins = d.minutes || 0, endMins = d.endMinutes || 0;
  const resize = !days && !mins && !!endMins;
  if (resize ? !(item.editable && item.editable.resize) : !(item.editable && item.editable.move))
    return { refused: resize ? "That item's length is set where it lives, not here." : "That item is moved where it lives, not here." };
  const dayOf = s => String(s).slice(0, 10), timeOf = s => (String(s).length > 10 ? String(s).slice(11, 16) : null);
  if (item.type === "meeting") {
    const r = item.ref || {};
    if (!r.startsAt || !r.endsAt) return { refused: "This meeting has no times to move." };
    const minutes = (Date.parse(r.endsAt) - Date.parse(r.startsAt)) / 60000 + endMins;
    if (minutes <= 0) return { refused: "A meeting has to end after it starts." };
    // A start that doesn't move goes back as the moment it is; Undo sends both moments, so it is exactly back.
    const t = addMinutes(timeOf(item.start), mins);
    const start = days || mins ? { date: addDaysCivil(dayOf(item.start), days + t.days), time: t.time, zone } : { startsAt: r.startsAt };
    const path = `/calendar/events/${encodeURIComponent(r.calendarEventId)}/move`;
    return { method: "POST", path, body: { ...start, minutes, was: { startsAt: r.startsAt, endsAt: r.endsAt } },
      undo: { method: "POST", path, body: { startsAt: r.startsAt, endsAt: r.endsAt, was: { ...start, minutes } } } };
  }
  if (item.type === "step") {
    if (item.ref && item.ref.taskId && !item.ref.threadId) {
      // FIX-31: a task moves by its day, through PATCH /tasks/:id/due.
      const path = `/tasks/${encodeURIComponent(item.ref.taskId)}/due`, was = dayOf(item.start);
      const due = addDaysCivil(was, days);
      return { method: "PATCH", path, body: { due, was: { due: was } }, undo: { method: "PATCH", path, body: { due: was, was: { due } } } };
    }
    if (!item.ref || !item.ref.threadId) return { refused: "A task is moved from Tasks." };
    const was = { due: dayOf(item.start), time: timeOf(item.start) || "" };
    let due = addDaysCivil(was.due, days), time = was.time;
    if (time && mins) { const t = addMinutes(time, mins); time = t.time; due = addDaysCivil(due, t.days); }
    const path = `/threads/${encodeURIComponent(item.ref.threadId)}`;
    return { method: "PUT", path, body: { due, time, was }, undo: { method: "PUT", path, body: { ...was, was: { due, time } } } };
  }
  if (item.type === "shift" || item.type === "event") {
    const was = { date: dayOf(item.start), startTime: timeOf(item.start), endTime: timeOf(item.end) };
    let date = addDaysCivil(was.date, days), startTime = was.startTime, endTime = was.endTime;
    if (startTime) {
      const s = addMinutes(startTime, mins), e = addMinutes(endTime || startTime, mins + endMins);
      if (s.days || e.days || e.time <= s.time) return { refused: "It has to start and end on the same day, end after start." };
      startTime = s.time; endTime = e.time;
    }
    const path = item.type === "shift" ? `/volunteer-hub/slots/${encodeURIComponent(item.ref.slotId)}` : `/events/${encodeURIComponent(item.ref.eventId)}/schedule`;
    // FIX-315: a drag of the day alone sends no time, so it can never change one.
    const times = (s, e) => (s && (mins || endMins) ? { startTime: s, endTime: e } : {});
    return { method: "PATCH", path, body: { date, ...times(startTime, endTime), was },
      undo: { method: "PATCH", path, body: { date: was.date, ...times(was.startTime, was.endTime), was: { date, startTime, endTime } } } };
  }
  if (item.type === "deadline") {
    if (!item.ref || !item.ref.milestoneId) return { refused: "That deadline is moved from its grant." };
    const path = `/grants/milestones/${encodeURIComponent(item.ref.milestoneId)}`;
    const was = dayOf(item.start);
    const dueDate = addDaysCivil(was, days);
    return { method: "PUT", path, body: { dueDate, was: { dueDate: was } }, undo: { method: "PUT", path, body: { dueDate: was, was: { dueDate } } } };
  }
  return { refused: "That item is moved where it lives, not here." };
}

// The words on the Undo toast: "Moved Coffee with Margaret to Tue Oct 6, 10:30."
export function movedWords(item, req) {
  const b = req.body || {};
  const when = b.startsAt ? null : b.date || b.due || b.dueDate;
  const t = b.startTime || (b.date && b.was && b.was.startTime) || b.time || null;
  const day = w => { const [y, m, d] = w.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }); };
  const clock = hhmm => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + pad(m) : ""}${h >= 12 ? "pm" : "am"}`; };
  return `Moved ${item.title}${when ? ` to ${day(when)}${t ? `, ${clock(t)}` : ""}` : ""}.`;
}
