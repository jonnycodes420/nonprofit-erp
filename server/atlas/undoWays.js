// server/atlas/undoWays.js · FIX-240. THE WAY BACK FOR EACH THING STEWARD CAN DO.
//
// Undo used to know one thing about an action: the row it wrote. So it took somebody out of a group and left them in the
// journey the group had started, and the next morning's email went. Here every action in AGENT_EXECUTORS (routes/agent.js) has
// its way back by name, and server/atlas/undo.js picks it for all three doors.
//
//   · What a screen can undo is undone by that screen's own route, as the person who pressed Undo, so what they may do holds.
//   · A journey the action started comes off first. If it can't, nothing does, and the line says so.
//   · A row is taken back only while it is still what Steward wrote. What somebody changed since stays, and Undo says so.
//   · Whatever is gone already is done: a press that was cut off is finished by the next one.
// Nothing here sends anything. It can only stop an email that had not gone.
"use strict";
const T = require("../core/takeBack");
const { whoNow } = require("../core/whoNow");
const { together } = require("../core/signals");
const { query, run } = require("../db/query");

const CHANGED = "Somebody changed this since, so it stays as it is now.";
// Why it stays, in a sentence of its own. It is thrown so that nothing after it is taken back.
class Stays extends Error { constructor(reason, part = false) { super(reason); this.reason = reason; this.part = part; } }
const stay = reason => { throw new Stays(reason); };
const refusedWhy = r => {
  const b = (r && r.body) || {}, said = b.sentence || b.message || (typeof b.error === "string" && /\s/.test(b.error) ? b.error : "");
  return said ? (/[.!?]$/.test(said) ? said : `${said}.`) : r && r.status === 403 ? "You don't have permission to change this." : null;
};
const must = r => { if (r.status >= 300) { const why = refusedWhy(r); if (why) stay(why); throw new Error(`refused (${r.status})`); } return r; };
const after = (at, seconds) => new Date(new Date(at).getTime() + seconds * 1000).toISOString();
const list = v => (Array.isArray(v) ? v : typeof v === "string" ? (() => { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } })() : []);
const NUDGE = 10;   // seconds: Steward's own look at a change comes just after it (server/outreach/autoSend.js nudgeJourneys)

// ── ROWS ── a row Steward made goes, columns it set go back, all of the step or none of it.
async function rows(c) {
  const doing = [];
  for (const w of c.writes) {
    const now = await T.rowOf(w.entity_table, c.orgId, w.entity_id);
    const whose = (now && (now.donor_id || now.person_id)) || (w.entity_table === "donors" ? w.entity_id : null);
    if (whose) c.people.add(whose);
    if (!now) continue;   // gone already: nothing left to take back
    if (w.before_row) {
      const cols = Object.keys(w.before_row);
      if (cols.every(k => T.same(now[k], w.before_row[k]))) continue;
      if (now.closed_at || cols.some(k => w.after_row && k in w.after_row && !T.same(now[k], w.after_row[k]))) stay(CHANGED);
      doing.push(() => T.putBack(w.entity_table, c.orgId, w.entity_id, w.before_row));
    } else {
      const wrote = w.after_row || {};
      if (await T.touched(w.entity_table, c.orgId, now) || (wrote.title && w.entity_table === "tasks" && !T.same(now.title, String(wrote.title).slice(0, 300)))) stay(CHANGED);
      if (w.entity_table === "agent_drafts" && (now.status !== "pending" || (wrote.words && wrote.words !== wordsOf(now)))) stay(CHANGED);
      doing.push(() => T.remove(w.entity_table, c.orgId, w.entity_id));
    }
  }
  await together(async () => { for (const f of doing) await f(); });
}
const wordsOf = d => require("crypto").createHash("sha256").update(JSON.stringify([d.subject || "", d.body || ""])).digest("base64url").slice(0, 16);

// ── THE PERSON ── one on the record they were merged into is not put back to what the old record said.
async function person(c, id) {
  c.people.add(id);
  const now = (await whoNow(query, c.orgId, [id])).get(id);
  if (now && now !== id) stay("Their record has been merged into another one since, so this stays as it is now.");
  return T.rowOf("donors", c.orgId, id);
}
// Their columns, only while each still says what Steward wrote. → false when they are back already.
async function columns(c, w) {
  const now = await person(c, w.entity_id), cols = Object.keys(w.before_row || {});
  if (!now || cols.every(k => T.same(now[k], w.before_row[k]))) return false;
  if (cols.some(k => w.after_row && k in w.after_row && !T.same(now[k], w.after_row[k]))) stay(CHANGED);
  return now;
}

// ── JOURNEYS ──
// The plans this step started: the ones written down when it happened, and any its keys name. They are written on the step
// before they come out, so a second press still knows whose emails had gone.
async function startedBy(c, donorId, keys) {
  const w = c.writes[0], known = list((w.after_row || {}).plans), who = [...new Set([donorId, (await whoNow(query, c.orgId, [donorId])).get(donorId)].filter(Boolean))];
  who.forEach(x => c.people.add(x));
  const found = await T.part("startedPlans")(c.orgId, who, keys.map(k => ({ from: c.from, to: null, ...k })));
  const ids = [...new Set([...known, ...found.map(p => p.id)])];
  if (ids.length > known.length) {
    w.after_row = { ...(w.after_row || {}), plans: ids };
    await run("UPDATE agent_writes SET after_row=? WHERE id=? AND org_id=?", [JSON.stringify(w.after_row), w.id, c.orgId]);
  }
  c.plans.push(...ids.filter(id => !c.plans.includes(id)));
  return ids;
}
// Out the way the journey's own page takes them out: the open step, its task, its drafts and its lines go, a journey it
// replaced runs again, and a step somebody did stays done (POST /journeys/:id/apply/undo, server/outreach/journeys.js).
async function takeOut(c, ids) {
  const live = async () => (await T.part("plansById")(c.orgId, ids)).filter(p => { c.people.add(p.donor_id); return p.status === "active" || p.replaced; });   // one replaced since would run again when that one is undone
  const by = new Map();
  for (const p of await live()) by.set(p.template_id, [...(by.get(p.template_id) || []), p.id]);
  for (const [journey, planIds] of by) {
    const r = await c.press("POST", `/journeys/${encodeURIComponent(journey)}/apply/undo`, { planIds });
    if (r.status >= 300 && r.status !== 404) must(r);   // not there: the look below says whether they are out
  }
  const [left] = await live();
  if (left) stay(`They couldn't be taken out of ${left.template_name || "the journey"}, so nothing was undone.`);
}
// Journeys first, then `fn`. Then once more: Steward's own look at the change may have started one in between.
async function withJourneys(c, donorId, keys, fn) {
  await takeOut(c, await startedBy(c, donorId, keys));
  await fn();
  await takeOut(c, await startedBy(c, donorId, keys));
}
// ── GROUPS BY RULE ── A tag, a stage, a city or the Volunteer role can put somebody in a group that fills itself, and the hourly look
// starts that group's journey later, when the action is long written down. So whatever the action was: the `group:` journeys of theirs
// since then whose rule holds them now, and doesn't once it is taken back, come off too. Held by the rule for another reason, they stay.
// That reason can be a later change of Steward's own, so one that an undone change wrote down is looked for again, whenever it started.
async function peopleOf(c) {
  const ids = [];
  for (const w of c.writes) {
    const a = w.after_row || {};
    if (w.entity_table === "donors") ids.push(w.entity_id);
    else if (w.entity_table === "group_members") ids.push(String(w.entity_id).split(":")[1]);
    else { const r = a.donor_id || a.person_id ? a : (await T.rowOf(w.entity_table, c.orgId, w.entity_id)) || {}; ids.push(r.donor_id || r.person_id); }
  }
  const them = [...new Set(ids.filter(Boolean))], now = await whoNow(query, c.orgId, them);
  return [...new Set([...them, ...them.map(id => now.get(id)).filter(Boolean)])];
}
async function withRules(c, back) {
  const w = c.writes[0], known = list((w.after_row || {}).ruled), holds = p => T.part("ruleHolds")(c.orgId, String(p.trigger_event).split(":")[1], p.donor_id), held = [];
  const who = await peopleOf(c), since = from => T.part("startedPlans")(c.orgId, who, [{ starts: "group:", from, to: null }]), mine = await since(c.from);
  const before = (await since(new Date(0).toISOString())).filter(p => !mine.some(m => m.id === p.id));
  const left = !before.length ? [] : (await query(`SELECT DISTINCT r.id FROM agent_writes w CROSS JOIN LATERAL jsonb_array_elements_text(w.after_row->'ruled') r(id)
      WHERE w.org_id=? AND w.undone_at IS NOT NULL AND jsonb_typeof(w.after_row->'ruled')='array' AND r.id = ANY(?::text[])`, [c.orgId, before.map(p => p.id)])).map(r => r.id);
  for (const p of [...mine, ...before.filter(p => known.includes(p.id) || left.includes(p.id))]) if (known.includes(p.id) || await holds(p)) held.push(p);
  if (held.some(p => !known.includes(p.id))) {   // written down first, so a press that was cut off after the change is finished by the next
    w.after_row = { ...(w.after_row || {}), ruled: held.map(p => p.id) };
    await run("UPDATE agent_writes SET after_row=? WHERE id=? AND org_id=?", [JSON.stringify(w.after_row), w.id, c.orgId]);
  }
  await back(c);
  const out = [];
  for (const p of held) if (await holds(p) === false) out.push(p);
  if (!out.length) return;
  c.plans.push(...out.map(p => p.id).filter(id => !c.plans.includes(id)));
  try { await takeOut(c, out.map(p => p.id)); } catch (e) {
    if (!(e instanceof Stays)) console.error("[atlas] undo: a journey by rule stayed:", e.message);
    throw new Stays(`They are still in ${out[0].template_name || "the journey"}. Undo this again, or take them out on the journey's page.`, true);
  }
}
const near = (key, w, more = {}) => ({ [more.starts ? "starts" : "key"]: key, to: after(w.created_at, NUDGE) });

// ── THE VOLUNTEER ROLE ── goes when this gave it and nothing else on file needs it.
async function roleOff(c, donorId, before, { notRecord = null, or = null } = {}) {
  const p = await T.rowOf("donors", c.orgId, donorId), now = list(p && p.person_types);
  if (!p || !now.includes("volunteer")) return;
  if (await T.part("volunteerStill")(c.orgId, donorId, { notRecord })) {
    if (or) stay(or);
    // Another of Steward's own actions still needs it: the role goes with the last of them, whichever is undone last.
    await run("UPDATE agent_writes SET after_row = COALESCE(after_row, '{}'::jsonb) || ?::jsonb WHERE org_id=? AND undone_at IS NULL AND entity_id = ANY(?::text[]) AND NOT (id = ANY(?::text[]))",
      [JSON.stringify({ gaveRole: true, typesBefore: before }), c.orgId, await T.part("volunteerRows")(c.orgId, donorId), c.writes.map(w => w.id)]);
    return;
  }
  const was = before === null ? null : list(before), next = now.filter(t => t !== "volunteer");
  if (was && was.includes("other") && !next.includes("other") && !next.includes("donor")) next.push("other");
  await T.putBack("donors", c.orgId, donorId, { person_types: was === null && T.same(next, ["donor"]) ? null : JSON.stringify(was && T.same([...next].sort(), [...was].sort()) ? was : next) });
}
const roleGiven = w => !!(w.after_row && w.after_row.gaveRole);

// tool → what it takes, in which order its rows were written, and its way back.
//   step   the tables one step writes, in order, so two of the same action in one request are two steps
const WAYS = {
  draft_note: { step: ["threads", "agent_drafts", "interactions"], back: rows },
  create_task: { step: ["threads", "tasks", "interactions"], back: rows },
  open_thread: { back: rows },
  log_note: { back: rows },
  log_conversation: { back: rows },
  set_next_step: { back: rows },
  note_volunteer: { back: async c => { const [w] = c.writes, [who] = await peopleOf(c); await rows(c); if (who && roleGiven(w)) await roleOff(c, who, w.after_row.typesBefore ?? null); } },

  propose_merge: { back: async c => {
    const [w] = c.writes, { a, b } = w.after_row || {};
    if (!await T.rowOf("merge_proposals", c.orgId, w.entity_id) && a && b) {
      const now = await whoNow(query, c.orgId, [a, b]);
      if (now.get(a) && now.get(a) === now.get(b)) stay("These two have been merged since. Undo the merge in Data health instead.");
    }
    await rows(c);
  } },

  set_stage: { back: async c => {
    const [w] = c.writes, id = w.entity_id, to = (w.after_row || {}).stage, moved = await columns(c, w);
    await withJourneys(c, id, [near(`stage:${to}:`, w, { starts: true })], async () => {
      if (!moved) return;   // somebody put the stage back already
      const lines = await T.linesOf(c.orgId, id, { type: "stage_change", is: { stageChange: { to } }, from: c.from, to: after(w.created_at, 1) });
      await together(async () => { await T.putBack("donors", c.orgId, id, w.before_row); await T.dropLines(c.orgId, lines); });
    });
  } },

  update_contact: { back: async c => { const [w] = c.writes; if (await columns(c, w)) await T.putBack("donors", c.orgId, w.entity_id, w.before_row); } },

  // Only the tag it added: a tag somebody put on since stays.
  add_tag: { back: async c => {
    const [w] = c.writes, p = await person(c, w.entity_id); if (!p) return;
    const mine = list((w.after_row || {}).tags).filter(t => !list((w.before_row || {}).tags).includes(t)), now = list(p.tags);
    if (now.some(t => mine.includes(t))) await T.putBack("donors", c.orgId, w.entity_id, { tags: JSON.stringify(now.filter(t => !mine.includes(t))) });
  } },

  // The profile's own Assign, so only somebody who may change an owner can, and the colleague must still be here.
  set_owner: { back: async c => {
    const [w] = c.writes, was = w.before_row || {}, now = await person(c, w.entity_id);
    if (!now || T.same(now.assigned_to, was.assigned_to)) return;
    if (!T.same(now.assigned_to, (w.after_row || {}).assigned_to)) stay(CHANGED);
    const from = await T.now();
    must(await c.press("PATCH", `/donors/${encodeURIComponent(w.entity_id)}/assign`, { assignedTo: was.assigned_to || null }));
    const lines = await T.linesOf(c.orgId, w.entity_id, { is: { via: "assign", to: was.assigned_to || null }, from, to: await T.now() });
    await together(async () => { await T.putBack("donors", c.orgId, w.entity_id, was); await T.dropLines(c.orgId, lines); });
  } },

  add_to_household: { back: async c => {
    const [w] = c.writes, id = w.entity_id, now = await person(c, id), home = (w.after_row || {}).household_id;
    if (!now || T.same(now.household_id, (w.before_row || {}).household_id)) return;
    if (!T.same(now.household_id, home)) stay(CHANGED);
    const h = await T.household(c.orgId, home);
    if (h && h.primary_donor_id === id) stay("They are the household's main person now, so they stay in it.");
    const from = await T.now();
    must(await c.press("PUT", `/households/${encodeURIComponent(home)}`, { memberIds: h.members.filter(m => m !== id), primaryDonorId: h.primary_donor_id }));
    await T.dropLines(c.orgId, [...await T.linesOf(c.orgId, id, { is: { via: "household", household_id: home, change: "joined" }, from: c.from, to: after(w.created_at, 1) }),
      ...await T.linesOf(c.orgId, id, { is: { via: "household", household_id: home, change: "left" }, from, to: await T.now() })]);
  } },

  add_to_group: { back: async c => {
    const [w] = c.writes, [gid, then] = String(w.entity_id).split(":"), id = (await whoNow(query, c.orgId, [then])).get(then) || then;
    const m = await T.memberOf(c.orgId, gid, id);
    if (m && m.added_at && new Date(m.added_at) > new Date(w.created_at)) stay(CHANGED);   // taken off and put back on by somebody
    const theirs = id !== then && m && m.added_at && new Date(m.added_at) < new Date(c.from);   // merged into a record that was in the group already
    if (m && !theirs && await T.part("groupKind")(c.orgId, gid) === "dynamic") stay("This group is worked out by its rule now, so nobody can be taken out of it by hand.");
    await withJourneys(c, then, [near(`group:${gid}:`, w, { starts: true })], async () => {
      if (m && !theirs) { const r = must(await c.press("POST", `/groups/${encodeURIComponent(gid)}/members/remove`, { donorIds: [id] })); if (r.body && r.body.waits) c.notes.push(r.body.waits); }   // FIX-181
      if (m && !theirs && await T.memberOf(c.orgId, gid, id)) throw new Error("they are still in the group");
    });
  } },

  remove_from_group: { back: async c => {
    const [w] = c.writes, [gid, then] = String(w.entity_id).split(":"), id = (await whoNow(query, c.orgId, [then])).get(then) || then;
    if (await T.memberOf(c.orgId, gid, id)) return;   // somebody put them back already
    const kind = await T.part("groupKind")(c.orgId, gid);
    if (!kind) stay("This group has been deleted since, so they can't go back in it.");
    if (kind !== "static") stay("This group is worked out by its rule now, so nobody can be put in it by hand.");
    const { said } = await require("../core/ownRules").around("audiences", c.req, gid, () => T.memberBack(c.orgId, gid, id, w.before_row || {}));
    if (said) c.notes.push(said);   // FIX-181: an approved email that waits again because of it
  } },

  mark_volunteer: { back: async c => {
    const [w] = c.writes; if (!await person(c, w.entity_id)) return;
    await roleOff(c, w.entity_id, (w.before_row || {}).person_types ?? null, { or: "They have hours, a shift or a record as a volunteer since, so they stay a volunteer." });
  } },

  make_volunteer: { step: ["donors", "volunteer_records"], back: async c => {
    const role = c.writes.find(w => w.entity_table === "donors"), rec = c.writes.find(w => w.entity_table === "volunteer_records"), id = role ? role.entity_id : null;
    const now = rec && await T.rowOf("volunteer_records", c.orgId, rec.entity_id), wrote = (rec && rec.after_row) || {};
    if (id) await person(c, id);
    if (now && ["hours_per_week", "availability", "roles", "status"].some(k => k in wrote && !T.same(now[k], wrote[k]))
      && !(rec.before_row && Object.keys(rec.before_row).every(k => T.same(now[k], rec.before_row[k])))) stay(CHANGED);
    const back = () => together(async () => {
      if (now && rec.before_row) await T.putBack("volunteer_records", c.orgId, rec.entity_id, rec.before_row);
      else if (now) await T.remove("volunteer_records", c.orgId, rec.entity_id);
      const given = rec && roleGiven(rec);
      if (role && (given || !list((role.before_row || {}).person_types).includes("volunteer"))) await roleOff(c, id, (given ? rec.after_row.typesBefore : (role.before_row || {}).person_types) ?? null);
    });
    if (id) await withJourneys(c, id, [near("new_volunteer", role)], back); else await back();
  } },

  sign_up_shift: { back: async c => {
    const [w] = c.writes, s = await T.rowOf("volunteer_signups", c.orgId, w.entity_id);
    if (s && new Date(s.created_at) < new Date(c.from)) return;   // on the shift before Steward was asked
    if (s && (s.checked_in_at || s.hours_shift_id || s.status === "completed")) stay("They have been checked in since, so they stay on this shift.");
    if (s && s.status === "no_show") stay("They have been marked as not coming since, so they stay on this shift.");
    const wrote = w.after_row || {};
    if (s && (!T.same(s.note, wrote.note) || ("role_id" in wrote && !T.same(s.role_id, wrote.role_id)))) stay(CHANGED);
    if (s && s.status !== "cancelled") {
      const r = must(await c.press("POST", `/volunteer-hub/signups/${encodeURIComponent(s.id)}/cancel`, {}));
      if (r.body.promoted && r.body.promoted.name) c.notes.push(`${r.body.promoted.name} came off the waiting list into the place.`);
      await T.remove("volunteer_signups", c.orgId, s.id);
    }
    if (roleGiven(w)) await roleOff(c, s ? s.person_id : w.after_row.person_id, w.after_row.typesBefore ?? null);
  } },

  log_hours: { back: async c => {
    const [w] = c.writes, s = await T.rowOf("volunteer_shifts", c.orgId, w.entity_id), who = s ? s.person_id : (w.after_row || {}).person_id;
    if (s && ((s.updated_at && new Date(s.updated_at) > new Date(w.created_at)) || !T.same(s.hours, w.after_row.hours) || !T.same(s.date, w.after_row.date))) stay(CHANGED);
    if (!who) return;
    // The journeys at 10, 25, 50 and 100 hours that these hours reached, and the rest of theirs do not.
    const rest = await T.part("hoursBut")(c.orgId, who, w.entity_id), reached = await T.part("hourKeys")(rest);
    await withJourneys(c, who, reached, async () => {
      if (s) must(await c.press("DELETE", `/volunteer-shifts/${encodeURIComponent(s.id)}`));
      if (roleGiven(w)) await roleOff(c, who, w.after_row.typesBefore ?? null);
    });
  } },

  start_journey: { back: async c => {
    const id = c.writes[0].entity_id, [p] = await T.part("plansById")(c.orgId, [id]);
    if (p && new Date(p.created_at) < new Date(c.from)) return;   // in it before Steward was asked
    c.plans.push(id);
    await takeOut(c, [id]);
  } },

  // The profile's own Undo of a stop, and its own 10 minutes (server/majorGifts/planStop.js).
  stop_journey: { back: async c => {
    const id = c.writes[0].entity_id, [p] = await T.part("plansById")(c.orgId, [id]);
    if (!p || p.status === "active") return;
    must(await c.press("POST", `/plans/${encodeURIComponent(id)}/stop/undo`, {}));
  } },

  register_event: { back: async c => {
    const [w] = c.writes, g = await T.part("guest")(c.orgId, w.entity_id), { event_id: ev, donor_id: id } = w.after_row || {};
    if (g && new Date(g.created_at) < new Date(c.from)) return;   // on the list before Steward was asked
    if (g) await guestOff(c, g, ev, id, [{ key: `event_registered:${ev}` }]);
    else if (id) await takeOut(c, await startedBy(c, id, [{ key: `event_registered:${ev}` }]));
  } },

  // On the list already: their old status comes back, and with it the "Missed you" note this had put away. Put on it by this: off.
  mark_attended: { step: ["event_attendees", "interactions"], back: async c => {
    const w = c.writes.find(x => x.entity_table === "event_attendees"); if (!w) return rows(c);
    const g = await T.part("guest")(c.orgId, w.entity_id), was = w.before_row, wrote = w.after_row || {}, id = g ? g.donor_id : wrote.donor_id, ev = g ? g.event_id : wrote.event_id;
    if (g && was && T.same(g.status, was.status)) return takeOut(c, await startedBy(c, id, cameKeys(ev, w)));
    if (g && (g.status !== "attended" || (wrote.attendance_logged_at && !T.same(g.attendance_logged_at, wrote.attendance_logged_at)))) stay(CHANGED);
    if (g && !was) return guestOff(c, g, ev, id, [...cameKeys(ev, w), { key: `event_registered:${ev}` }]);
    if (g && g.checked_in_at) stay("They have been checked in since, so they stay as they are on the guest list.");
    const back = async () => {
      if (!g) return;
      must(await c.press("PATCH", `/events/${encodeURIComponent(ev)}/attendees/${encodeURIComponent(g.id)}`, { status: was.status }));
      // Nothing was on their timeline about this event before, so nothing is now; and no amount where none was typed.
      const lines = was.attendance_logged_at ? [] : await T.linesOf(c.orgId, id, { is: { via: "event_attendance", attendee_id: g.id }, from: c.from, to: await T.now() });
      await together(async () => { await T.dropLines(c.orgId, lines); await T.putBack("event_attendees", c.orgId, g.id, { attendance_logged_at: was.attendance_logged_at || null, gift_amount: g.gift_amount }); });
    };
    if (id) await withJourneys(c, id, cameKeys(ev, w), back);
  } },

  // The gift's own "Mark not thanked": a receipt or a tax letter made since stays (server/outreach/giftNotThanked.js).
  mark_gift_thanked: { back: async c => {
    const [w] = c.writes, g = await T.rowOf("gifts", c.orgId, w.entity_id);
    if (!g || !g.thanked_at) return;   // gone, or marked not thanked already
    const theirs = "Somebody recorded a different thank-you since, so the gift stays thanked.";
    if (new Date(g.thanked_at) < new Date(c.from) || new Date(g.thanked_at) > new Date(w.created_at) || await T.part("thankedByDraft")(c.orgId, g.id, w.created_at)) stay(theirs);
    must(await c.press("POST", `/gifts/${encodeURIComponent(g.id)}/not-thanked`, {}));
  } },
};
const cameKeys = (ev, w = null) => [{ key: `event:${ev}` }, w ? near("first_event", w) : { key: "first_event" }];
async function guestOff(c, g, ev, id, keys) {
  const why = await T.part("workedWith")(c.orgId, g); if (why) stay(why);
  await withJourneys(c, id || g.donor_id, keys, async () => {
    const r = await c.press("DELETE", `/events/${encodeURIComponent(ev || g.event_id)}/attendees/${encodeURIComponent(g.id)}`);
    if (r.status !== 404) must(r);
  });
}

// A row another part of Steward wrote on the same ledger (setting an organization up): its columns go back or the row goes.
const OTHER = { back: rows };

module.exports = { WAYS, OTHER, Stays, withRules, CHANGED, wordsOf, cameKeys };
