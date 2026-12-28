// server/mail/calendarSync.js · READING A CONNECTED CALENDAR, and putting Steward's own dates on it.
// SPLIT-2: moved VERBATIM from server.js, by way of server/boot/helpers-7.js (FIX-173). Each "SPLIT-2 server.js piece N"
// block is server.js's own text; tests read the whole through readSource("server.js"). New code goes INSIDE a block.
const __boot = require("../boot/share");
const __share = __boot.share;
const SIG = require("../core/signals");   // SIGNALS-1
let APIC, CAL_FULL_EVERY_MS, CLIENT_SAFE, PUSH_AHEAD_DAYS, PUSH_TYPES, backedOff, finishSyncRun, graphDeltaGate, mailboxAccessToken, newId, noteRetryAfter, orgTime, orgToday, orgTz, providerFetch, query, run, saveGraphDelta, startSyncRun, syncErrorSentence, syncLockKey, withTryAdvisoryLock;
__boot.register(c => {
  if ("APIC" in c) APIC = c.APIC;
  if ("CAL_FULL_EVERY_MS" in c) CAL_FULL_EVERY_MS = c.CAL_FULL_EVERY_MS;
  if ("CLIENT_SAFE" in c) CLIENT_SAFE = c.CLIENT_SAFE;
  if ("PUSH_AHEAD_DAYS" in c) PUSH_AHEAD_DAYS = c.PUSH_AHEAD_DAYS;
  if ("PUSH_TYPES" in c) PUSH_TYPES = c.PUSH_TYPES;
  if ("backedOff" in c) backedOff = c.backedOff;
  if ("finishSyncRun" in c) finishSyncRun = c.finishSyncRun;
  if ("graphDeltaGate" in c) graphDeltaGate = c.graphDeltaGate;
  if ("mailboxAccessToken" in c) mailboxAccessToken = c.mailboxAccessToken;
  if ("newId" in c) newId = c.newId;
  if ("noteRetryAfter" in c) noteRetryAfter = c.noteRetryAfter;
  if ("orgTime" in c) orgTime = c.orgTime;
  if ("orgToday" in c) orgToday = c.orgToday;
  if ("orgTz" in c) orgTz = c.orgTz;
  if ("providerFetch" in c) providerFetch = c.providerFetch;
  if ("query" in c) query = c.query;
  if ("run" in c) run = c.run;
  if ("saveGraphDelta" in c) saveGraphDelta = c.saveGraphDelta;
  if ("startSyncRun" in c) startSyncRun = c.startSyncRun;
  if ("syncErrorSentence" in c) syncErrorSentence = c.syncErrorSentence;
  if ("syncLockKey" in c) syncLockKey = c.syncLockKey;
  if ("withTryAdvisoryLock" in c) withTryAdvisoryLock = c.withTryAdvisoryLock;
});

// SPLIT-2 server.js piece 636

// ── INT-BUILD-1 Part 1 · THE CALENDAR, ON THE SAME CONNECTION ──────────────
//
// Read a window of her own calendar, keep the meetings that have somebody on
// file in them, and nothing else (shared/calendarLog.js holds the decision).
// An event with nobody on file is dropped in memory: no row, no count, no log
// line, and the return value says how many were KEPT, never how many were not.
async function syncCalendar(userId, orgId, providerKey, { trigger = "tick" } = {}) {
  const [conn] = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
    [userId, orgId, providerKey]);
  if (!conn || conn.calendar_granted !== true || conn.paused === true || !conn.credentials_sealed) return { kept: 0 };
  if (backedOff(conn)) return { kept: 0, reason: "backed_off" };
  const locked = await withTryAdvisoryLock(syncLockKey("calendar", conn), () => syncCalendarLocked(conn, userId, orgId, providerKey, trigger));
  return locked && locked.skipped ? { kept: 0, reason: "running" } : locked;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 637
async function syncCalendarLocked(conn, userId, orgId, providerKey, trigger) {
  const runId = await startSyncRun(conn, "calendar", trigger);
  await run(`UPDATE mailbox_connections SET calendar_tried_at=NOW() WHERE id=?`, [conn.id]).catch(() => {});
  try {
    const out = await syncCalendarRun(conn, userId, orgId, providerKey);
    await finishSyncRun(runId, { ok: true, found: out.found ?? null, logged: out.kept || 0 });
    await run(`UPDATE mailbox_connections SET calendar_error=NULL WHERE id=?`, [conn.id]).catch(() => {});
    return out;
  } catch (e) {
    const sentence = syncErrorSentence(providerKey, "calendar", e);
    await noteRetryAfter(conn, e);
    console.error(`[calendar] ${providerKey} sync for ${conn.id} failed:`, e.message);
    await finishSyncRun(runId, { ok: false, error: sentence });
    await run(`UPDATE mailbox_connections SET calendar_error=? WHERE id=?`, [sentence, conn.id]).catch(() => {});
    return { kept: 0, error: sentence };
  }
}
// SPLIT-2 end
// SPLIT-2 server.js piece 638

async function syncCalendarRun(conn, userId, orgId, providerKey) {
  const CL = await import("../../shared/calendarLog.js");
  const ME = require("../donors/meetingEffects");
  const token = await mailboxAccessToken(conn, orgId, providerKey);
  if (!token) throw Object.assign(new Error("token refused"), { code: "token_refused" });
  const readStartedAt = new Date();
  // PUSH-1 · Google's sync token first; the FIX-34 "updated since" question
  // when there is none yet.
  const gGate = providerKey === "google" ? await googleCalendarGate(conn, token) : null;
  let gatedChange = !!(gGate && gGate.gated && gGate.changed);
  if (gGate && gGate.unchanged) {
    await run(`UPDATE mailbox_connections SET calendar_synced_at=NOW(), gcal_sync_token=COALESCE(?, gcal_sync_token) WHERE id=?`, [gGate.syncToken || null, conn.id]);
    return { kept: 0, found: 0, unchanged: true };
  }
  // FIX-34 · OUTLOOK CALENDAR THROUGH calendarView/delta, the same way.
  let calLinks = null;
  if (providerKey === "microsoft") {
    const g = await graphDeltaGate(conn, "calendar", token);
    calLinks = { calendar: g };
    gatedChange = !!(g.gated && !g.unchanged);
    if (g.unchanged) {
      await saveGraphDelta(conn, calLinks);
      await run(`UPDATE mailbox_connections SET calendar_synced_at=NOW() WHERE id=?`, [conn.id]);
      return { kept: 0, found: 0, unchanged: true };
    }
  }

  const people = await query(
    `SELECT id, name, email FROM donors WHERE org_id=? AND deleted_at IS NULL`, [orgId]);
  const donorsByEmail = new Map(people.filter(d => d.email && String(d.email).trim())
    .map(d => [String(d.email).trim().toLowerCase(), d.id]));
  const staffRows = await query(`SELECT email, name FROM users WHERE org_id=?`, [orgId]);
  const staffEmails = staffRows.map(r => String(r.email || "").trim().toLowerCase()).filter(Boolean);
  const staffNames = staffRows.map(r => r.name).filter(Boolean);
  // CLIENT-SAFE-1: a meeting with somebody marked as a client is not logged.
  const neverLog = [...(await query(`SELECT pattern FROM mailbox_never_log WHERE user_id=?`, [userId])).map(r => r.pattern),
    ...(await CLIENT_SAFE.privacyFor(orgId)).clientEmails];
  const excludedIds = (await query(
    `SELECT message_id FROM mailbox_exclusions WHERE org_id=? AND provider=?`, [orgId, providerKey + ":calendar"]))
    .map(r => r.message_id);

  const from = new Date(Date.now() - CL.WINDOW_PAST_DAYS * 864e5).toISOString();
  const to = new Date(Date.now() + CL.WINDOW_AHEAD_DAYS * 864e5).toISOString();
  // The provider refused: fetchCalendarEvents throws, what is stored is left alone, and the run says why.
  const events = await fetchCalendarEvents(providerKey, token, from, to);

  const actorId = `system:calendar/${providerKey}/${userId}`;
  const ctx = { paused: false, neverLog, excludedIds, mailboxAddress: conn.address, staffEmails, donorsByEmail, ownerUserId: userId,
                people: people.map(p => ({ id: p.id, name: p.name })), staffNames };
  const seen = new Set();
  let kept = 0;
  for (const ev of events) {
    const d = CL.classifyCalendarEvent(ev, ctx);
    if (d.action !== "store") continue;
    const r = d.row;
    seen.add(String(ev.id));
    // A person a human linked (or a visit booked in Steward) stays linked:
    // the sync never overwrites who a meeting is with once somebody said.
    const [row] = await SIG.together(async () => { const ins = await query(
      `INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,location,person_ids,
                                    candidate_ids,matched_by,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (org_id, owner_user_id, provider, provider_event_id)
       DO UPDATE SET title=EXCLUDED.title, starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at, location=EXCLUDED.location,
                     person_ids = CASE WHEN calendar_events.booked_in_steward OR calendar_events.matched_by = 'person'
                                       THEN calendar_events.person_ids ELSE EXCLUDED.person_ids END,
                     candidate_ids = CASE WHEN calendar_events.booked_in_steward OR calendar_events.matched_by = 'person'
                                       THEN calendar_events.candidate_ids ELSE EXCLUDED.candidate_ids END,
                     matched_by = CASE WHEN calendar_events.booked_in_steward OR calendar_events.matched_by = 'person'
                                       THEN calendar_events.matched_by ELSE EXCLUDED.matched_by END,
                     updated_at=NOW()
       RETURNING id`,
      [newId("cal"), orgId, userId, providerKey, String(ev.id), r.title, r.startsAt, r.endsAt,
       r.location, r.personIds, r.candidateIds || [], r.matchedBy || null, actorId, "Calendar sync"]);
      await SIG.tell(orgId, "mail.synced", ins.map(x => x.id), { id: actorId, name: "Calendar sync" }); return ins; });   // SIGNALS-1
    kept++;
    // FIX-33 Part 3: a meeting with somebody on file changes their record,
    // and a moved one moves what it changed.
    if (row) await ME.applyMeeting(row.id, { actorId, actorName: "Calendar sync" })
      .catch(e => console.error("[calendar] meeting effects:", e.message));
  }
  // A meeting that left her calendar (cancelled, moved out of the window, the
  // donor taken off it) leaves Steward too, UNLESS she already wrote down how
  // it went: her note is hers and outlives the invite. What it changed on the
  // record comes off first, so the step and the tasks follow the calendar.
  const gone = await query(
    `SELECT id FROM calendar_events WHERE org_id=? AND owner_user_id=? AND provider=? AND logged_at IS NULL
        AND starts_at BETWEEN ? AND ? AND NOT (provider_event_id = ANY(?))`,
    [orgId, userId, providerKey, from, to, [...seen]]);
  for (const g of gone) await ME.revertMeeting(g.id, { actorId, actorName: "Calendar sync" })
    .catch(e => console.error("[calendar] meeting revert:", e.message));
  if (gone.length) await run(`DELETE FROM calendar_events WHERE id = ANY(?)`, [gone.map(g => g.id)]);
  await run(`UPDATE mailbox_connections SET calendar_synced_at=NOW(), calendar_read_from=?, retry_after=NULL,
                    gcal_sync_token=CASE WHEN ? THEN ? ELSE gcal_sync_token END WHERE id=?`,
    [readStartedAt.toISOString(), !!gGate, gGate ? gGate.syncToken || null : null, conn.id]);
  if (calLinks) await saveGraphDelta(conn, calLinks);
  // KEPT only: how many events she has that are not meetings is not Steward's to know.
  return { kept, found: kept, gatedChange };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 641
async function pushStewardDates(userId, orgId, providerKey, { trigger = "tick" } = {}) {
  const [conn] = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
    [userId, orgId, providerKey]);
  if (!conn || conn.calendar_granted !== true || conn.paused === true || !conn.credentials_sealed) return { pushed: 0 };
  if (conn.push_dates !== true && !(await query(`SELECT 1 FROM calendar_pushes WHERE user_id=? AND provider=? LIMIT 1`, [userId, providerKey])).length)
    return { pushed: 0 };
  const runId = await startSyncRun(conn, "push", trigger);
  try {
    const out = await pushStewardDatesRun(conn, userId, orgId, providerKey);
    await finishSyncRun(runId, { ok: true, logged: out.pushed || 0 });
    return out;
  } catch (e) {
    const sentence = syncErrorSentence(providerKey, "calendar", e);
    await finishSyncRun(runId, { ok: false, error: sentence });
    return { pushed: 0, error: sentence };
  }
}
// SPLIT-2 end
// SPLIT-2 server.js piece 642
async function pushStewardDatesRun(conn, userId, orgId, providerKey) {
  // Turned off: whatever Steward put there comes off, and nothing goes on.
  const on = conn.push_dates === true;
  const stored = await query(`SELECT * FROM calendar_pushes WHERE org_id=? AND user_id=? AND provider=?`, [orgId, userId, providerKey]);
  if (!on && !stored.length) return { pushed: 0 };
  const token = await mailboxAccessToken(conn, orgId, providerKey);
  if (!token) throw Object.assign(new Error("token refused"), { code: "token_refused" });
  const CALR = require("../tasks/calendar");
  const tzRow = await orgTz(orgId);
  const tz = tzRow.timezone || orgTime.DEFAULT_TZ;
  const from = orgToday(tzRow), to = orgTime.addDays(from, PUSH_AHEAD_DAYS);   // ORG_TZ_SEAM_OK
  // A meeting step is the meeting, already on her calendar: never a second entry.
  const items = on ? (await CALR.calendarItems(orgId, { from, to, tz, userId, scope: "mine", types: PUSH_TYPES }))
    .filter(i => i.ownerId === userId && i.stepType !== "meeting" && !i.done) : [];   // FIX-31: a done deadline stays on Steward's calendar, not hers
  const byKey = new Map(stored.map(r => [r.item_key, r]));
  const google = providerKey === "google";
  const base = google ? `${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events`
    : `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me/events`;
  const call = (method, url, body) => fetch(url, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  const entry = (it, day) => {
    const next = orgTime.addDays(day, 1);
    const note = `From Steward: ${it.detail || "a dated item"}. Change it in Steward and it changes here.`;
    return google
      ? { summary: it.title, description: note, start: { date: day }, end: { date: next }, transparency: "transparent",
          extendedProperties: { private: { steward_item: it.id } } }
      : { subject: it.title, body: { contentType: "text", content: note }, isAllDay: true, showAs: "free",
          start: { dateTime: `${day}T00:00:00`, timeZone: tz }, end: { dateTime: `${next}T00:00:00`, timeZone: tz } };
  };
  let pushed = 0;
  const live = new Set();
  for (const it of items) {
    const day = String(it.start).slice(0, 10);
    live.add(it.id);
    const had = byKey.get(it.id);
    if (had && had.day === day && had.title === it.title) continue;
    if (had) {
      const r = await call("PATCH", `${base}/${encodeURIComponent(had.provider_event_id)}`, entry(it, day));
      if (r && r.ok) { await run(`UPDATE calendar_pushes SET day=?, title=?, updated_at=NOW() WHERE id=?`, [day, it.title, had.id]); pushed++; }
      continue;
    }
    const r = await call("POST", base, entry(it, day));
    const made = r && r.ok ? await r.json().catch(() => null) : null;
    if (!made || !made.id) continue;
    await run(`INSERT INTO calendar_pushes (id,org_id,user_id,provider,item_key,provider_event_id,day,title,created_by,created_by_name)
               VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, provider, item_key) DO NOTHING`,
      [newId("cpush"), orgId, userId, providerKey, it.id, String(made.id), day, it.title,
       `system:calendar-push/${providerKey}/${userId}`, "Calendar sync"]);
    pushed++;
  }
  // Done, removed, reassigned or moved past the window: off her calendar.
  for (const r of stored) {
    if (live.has(r.item_key)) continue;
    const del = await call("DELETE", `${base}/${encodeURIComponent(r.provider_event_id)}`);
    if (del && (del.ok || del.status === 404 || del.status === 410)) await run(`DELETE FROM calendar_pushes WHERE id=?`, [r.id]);
  }
  return { pushed };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 643

// The provider is asked for the window, with the description masked out.
// Returns null when the provider refuses, so a revoked calendar never reads
// as "she has no meetings" and wipes what is stored.
async function fetchCalendarEvents(providerKey, token, from, to) {
  const CL = await import("../../shared/calendarLog.js");
  const out = [];
  try {
    if (providerKey === "google") {
      let pageToken = "";
      for (let i = 0; i < 5; i++) {
        const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime",
          maxResults: "250", fields: CL.GOOGLE_EVENT_FIELDS, ...(pageToken ? { pageToken } : {}) });
        const r = await providerFetch(`${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events?${q}`,
          { headers: { Authorization: "Bearer " + token } });
        if (!r.ok) { console.error(`[calendar] google answered ${r.status}`); throw await calRefusal(r, "google"); }
        const body = await r.json();
        for (const it of body.items || []) out.push(CL.fromGoogle(it));
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
      }
    } else {
      let url = `${process.env.GRAPH_API_BASE || "https://graph.microsoft.com"}/v1.0/me/calendarView?` + new URLSearchParams({
        startDateTime: from, endDateTime: to, $select: CL.GRAPH_EVENT_SELECT, $top: "250" });
      for (let i = 0; i < 5 && url; i++) {
        const r = await providerFetch(url, { headers: { Authorization: "Bearer " + token, Prefer: 'outlook.timezone="UTC"' } });
        if (!r.ok) { console.error(`[calendar] microsoft answered ${r.status}`); throw await calRefusal(r, "microsoft"); }
        const body = await r.json();
        for (const it of body.value || []) out.push(CL.fromGraph(it));
        url = body["@odata.nextLink"] || null;
      }
    }
  } catch (e) {
    if (e && e.reason) throw e;
    console.error(`[calendar] ${providerKey} fetch:`, e.message);
    throw APIC.providerError(providerKey, "calendar", null, null);   // a timeout: the only "did not answer"
  }
  return out;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 644
async function calRefusal(r, providerKey) {
  const body = await r.json().catch(() => null);
  return APIC.providerError(providerKey, "calendar", r.status, body, r.status === 429 ? APIC.retryAfterDate(r.headers.get("retry-after")) || new Date(Date.now() + 5 * 60e3) : null);
}
// SPLIT-2 end
// SPLIT-2 server.js piece 651

async function calendarUnchanged(conn, providerKey, token) {
  if (providerKey !== "google" || !conn.calendar_read_from) return false;
  if (Date.now() - new Date(conn.calendar_read_from).getTime() > CAL_FULL_EVERY_MS) return false;
  const q = new URLSearchParams({ updatedMin: new Date(conn.calendar_read_from).toISOString(), showDeleted: "true",
    singleEvents: "true", maxResults: "1", fields: "kind,items(id)" });
  const r = await providerFetch(`${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events?${q}`,
    { headers: { Authorization: "Bearer " + token } }).catch(() => null);
  if (!r) return false;
  if (!r.ok) { if (r.status === 429) throw await calRefusal(r, "google"); return false; }
  const body = await r.json().catch(() => null);
  // Only a real events list (kind calendar#events) can say "nothing changed".
  return !!body && body.kind === "calendar#events" && Array.isArray(body.items) && body.items.length === 0;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 652
// PUSH-1 · GOOGLE CALENDAR'S INCREMENTAL SYNC TOKEN. Asked with the stored
// token, Google lists only what changed since (deletions included), and hands
// back the next token. Recurring events are asked for as series
// (singleEvents=false), so making the first token never expands a weekly
// meeting into years of copies, and only event ids are returned: what is
// read and stored is still decided by the window read below. An expired
// token (410) is made again. The token is saved only after a read finishes,
// and is taken BEFORE it, so nothing that lands during the read is skipped.
async function gcalTokenWalk(params, token, pages) {
  const base = `${process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com"}/calendar/v3/calendars/primary/events?`;
  let pageToken = "", changed = 0;
  for (let i = 0; i < pages; i++) {
    const q = new URLSearchParams({ ...params, singleEvents: "false", maxResults: "2500",
      fields: "kind,nextPageToken,nextSyncToken,items(id)", ...(pageToken ? { pageToken } : {}) });
    const r = await providerFetch(base + q, { headers: { Authorization: "Bearer " + token } }).catch(() => null);
    if (!r) return null;
    if (!r.ok) { if (r.status === 429) throw await calRefusal(r, "google"); return null; }
    const b = await r.json().catch(() => null);
    if (!b || b.kind !== "calendar#events") return null;
    changed += (b.items || []).length;
    if (b.nextSyncToken) return { changed, syncToken: String(b.nextSyncToken) };
    if (!b.nextPageToken) return null;
    pageToken = b.nextPageToken;
  }
  return null;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 653
async function googleCalendarGate(conn, token) {
  const recent = conn.calendar_read_from && Date.now() - new Date(conn.calendar_read_from).getTime() <= CAL_FULL_EVERY_MS;
  if (conn.gcal_sync_token) {
    const w = await gcalTokenWalk({ syncToken: conn.gcal_sync_token }, token, 10);
    if (w) return { unchanged: !!recent && w.changed === 0, gated: true, changed: w.changed > 0, syncToken: w.syncToken };
  }
  if (await calendarUnchanged(conn, "google", token)) return { unchanged: true, gated: false };
  const made = await gcalTokenWalk({}, token, 20);
  return { unchanged: false, gated: false, syncToken: made ? made.syncToken : null };
}
// SPLIT-2 end

__share({ syncCalendar, syncCalendarLocked, syncCalendarRun, pushStewardDates, pushStewardDatesRun, fetchCalendarEvents, calRefusal, calendarUnchanged, gcalTokenWalk, googleCalendarGate });
