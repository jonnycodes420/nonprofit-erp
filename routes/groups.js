// routes/groups.js · PARITY-1 Part D. GROUPS: SAVED LISTS THAT WORK EVERYWHERE.
//
//   GET    /groups                      every group, with its member count
//   POST   /groups                      make one: static (by hand) or dynamic (by rule)
//   PATCH  /groups/:id                  rename, describe, change the rule
//   DELETE /groups/:id                  remove it (the people stay; only the list goes)
//   POST   /groups/:id/pin              keep it (TIDY-1: Atlas's lists go after 30 days unless kept)
//   GET    /groups/:id                  the group's page: its figures, its months, its people
//   POST   /groups/:id/members          add people by hand (static groups only)
//   POST   /groups/:id/members/remove   take people out by hand (static groups only)
//   GET    /donors/:id/groups           the groups this person is in, and the ones they could join
//
// A group is an audiences row with a kind (groups.js), so a campaign, the
// email-tool tags, a journey and a survey can all name it. Membership of a
// group by rule is never stored: it is the donor list's own filter, run now.
// Every number on the page is a figure with a source (figureSources.js
// group-members and group-gifts), so each one opens rows that foot to it.
const express = require("express");
const GR = require("../server/groups/groups");
const { querySetwise } = require("../db");
const DS = require("../server/donors/donorStatus");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const RS = require("../server/groups/reportSource");   // FLOWS-8: groups frozen from a report
const { ruleSavedBy } = require("../server/reports/reportPeople");   // FIX-253
const ownRules = require("../server/core/ownRules");   // FIX-181: a change to a group is asked about by whatever uses it
const told = (sentence, said) => (said ? `${sentence} ${said}` : sentence);

const routers = { r0: express.Router() };
const NAME_MAX = 60, DESC_MAX = 200;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function mount(ctx) {
const { actor, checkWriteAccess, maybeStartJourneyFromServer, orgTime, orgTz, query, requireAuth, run, uuid, wrap } = ctx;
const app = routers.r0;

function validate(b, { partial = false, kind = null } = {}) {
  const errors = [];
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = String(b.name || "").trim();
    if (!out.name) errors.push("A group needs a name. It is how you will find it again.");
    else if (out.name.length > NAME_MAX) errors.push(`Keep the name under ${NAME_MAX} characters.`);
  }
  if (!partial || b.description !== undefined) {
    out.description = String(b.description || "").trim();
    if (out.description.length > DESC_MAX) errors.push(`Keep the description under ${DESC_MAX} characters.`);
  }
  const k = kind || String(b.kind || "");
  if (!GR.KINDS.includes(k)) errors.push("A group is kept by hand (static) or by a rule (dynamic).");
  out.kind = k;
  if (k === "dynamic" && (!partial || b.rules !== undefined)) {
    const r = GR.normalizeRules(b.rules);
    errors.push(...r.errors);
    out.rules = r.rules;
  }
  return { ok: errors.length === 0, errors, value: out };
}

// FIX-21: how long the route took on the server, so a timing taken from a
// browser can be split into the network and the work (Server-Timing header).
function serverTiming(res, t0) {
  res.set("Server-Timing", `app;dur=${(performance.now() - t0).toFixed(1)}`);
}

async function orgOf(orgId) {
  const [o] = await query("SELECT timezone, vocabulary_json FROM orgs WHERE id=?", [orgId]);
  return o || {};
}

// GET /groups, the list. FIX-21: every group's count in ONE statement
// (groups.js memberCounts), not one read per group.
app.get("/groups", requireAuth, wrap(async (req, res) => {
  const t0 = performance.now();
  const orgId = req.user.orgId;
  const groups = await GR.listGroups(orgId);
  const counts = await GR.memberCounts(orgId, groups);
  serverTiming(res, t0);
  res.json({
    // DEFINE-1: a group by rule whose rule IS a registry population names it, so its card shows that name and sentence.
    groups: groups.map((g, i) => ({ ...g, count: counts[i], population: g.kind === "dynamic" ? require("../shared/numbers/populations").byRules(g.rules) : null,
      countSource: { key: "group-members", params: { group: g.id } } })),
    ruleKeys: GR.RULE_KEYS,
    countSentence: "Everyone in the group right now. For a group by rule, that is everyone the rule finds today.",
  });
}));

// GROUPS-2 · STARTER GROUPS. Before /groups/:id so "starters" is never an id.
// GET /groups/starters: each starter with its live count, the zero ones hidden.
app.get("/groups/starters", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const list = await GR.starterList(orgId, await GR.listGroups(orgId));
  res.json({ ...list,
    countSentence: "Everyone the rule finds in your records today. A starter you add keeps itself up to date.",
    leftOutSentence: "Lists for asking leave out anyone marked do not solicit, do not contact or deceased." });
}));

// GET /groups/starters/:key: see before you add. The rule in words and its
// people, read now. A GET, and it writes nothing.
app.get("/groups/starters/:key", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  // REDTEAM-2: the key picks one of the code's own starters (GR.STARTERS), in
  // plain sight here, so the rule and its SQL are the code's, never the request's.
  const st = GR.STARTERS.find(x => x.key === req.params.key);
  if (!st) return res.status(404).json({ error: "Not found" });
  const g = GR.starterGroup(st);
  const m = await GR.memberSql(orgId, g);
  const groups = await GR.listGroups(orgId);   // POLISH-14 item 1: never an await inside Promise.all's array
  const [people, [{ n }], list] = await Promise.all([
    query(`SELECT d.id, d.name, d.last_gift_date, COALESCE(d.total_giving,0) AS total_giving FROM donors d
            WHERE d.org_id = ? AND d.id IN (${m.sql}) ORDER BY COALESCE(d.total_giving,0) DESC, d.name LIMIT 12`, [orgId, ...m.args]),
    query(`SELECT COUNT(*)::int AS n FROM (${m.sql}) x`, m.args),
    GR.starterList(orgId, groups),
  ]);
  const row = [...list.starters].find(s => s.key === st.key);
  res.json({ key: st.key, name: st.name, term: st.term || null, asking: !!st.asking, count: n,
    leftOut: row ? row.leftOut : 0, addedGroupId: row ? row.addedGroupId : null,
    sentence: GR.rulesSentence(g.rules), rules: g.rules,
    people: people.map(p => ({ id: p.id, name: p.name, lastGiftDate: p.last_gift_date, lifetime: Number(p.total_giving) })) });
}));

// POST /groups/starters/:key: one click makes it a group by rule. The server
// owns the rule, so the group is exactly the starter she previewed.
app.post("/groups/starters/:key", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const st = GR.starterByKey(req.params.key);
  if (!st) return res.status(404).json({ error: "Not found" });
  const id = newId("grp");
  const a = actor(req);
  const g = GR.starterGroup(st);
  const description = st.term ? `A starter group, known in the sector as ${st.term}.` : "A starter group.";
  try {
    await run(`INSERT INTO audiences (id, org_id, name, description, segment, kind, rules, created_by, created_by_name)
               VALUES (?,?,?,?,?::jsonb,'dynamic',?::jsonb,?,?)`,
      [id, orgId, st.name, description, JSON.stringify({ mode: "group" }), JSON.stringify(g.rules), a.id, a.name]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "You already have a group or an audience called that." });
    throw err;
  }
  res.status(201).json(await GR.groupById(orgId, id));
}));

app.post("/groups", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const v = validate(req.body || {});
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  if (v.value.rules && v.value.rules.report) v.value.rules.report = ruleSavedBy(v.value.rules.report, req.user.userId);
  const id = newId("grp");
  const a = actor(req);
  // FLOWS-8 (W-1112-Volunteers-34X): a hand-kept group frozen from a list
  // report remembers which and the org's day, so its page can say how far it has drifted.
  const fromReport = v.value.kind === "static" && RS.reportOf(req.body && req.body.fromReport) ? String(req.body.fromReport) : null;
  const fromDay = fromReport ? orgTime.orgToday(await orgTz(req.user.orgId)) : null;   // ORG_TZ_SEAM_OK
  try {
    await run(`INSERT INTO audiences (id, org_id, name, description, segment, kind, rules, source_report, source_at, created_by, created_by_name)
               VALUES (?,?,?,?,?::jsonb,?,?::jsonb,?,?,?,?)`,
      [id, req.user.orgId, v.value.name, v.value.description || null, JSON.stringify({ mode: "group" }),
       v.value.kind, v.value.kind === "dynamic" ? JSON.stringify(v.value.rules) : null, fromReport, fromDay, a.id, a.name]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "You already have a group or an audience called that." });
    throw err;
  }
  res.status(201).json(await GR.groupById(req.user.orgId, id));
}));

app.patch("/groups/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const g = await GR.groupById(req.user.orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  const v = validate(req.body || {}, { partial: true, kind: g.kind });
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  const name = v.value.name !== undefined ? v.value.name : g.name;
  const description = v.value.description !== undefined ? v.value.description : g.description;
  const rules = g.kind === "dynamic" ? (v.value.rules !== undefined ? v.value.rules : g.rules) : null;
  if (v.value.rules && v.value.rules.report) v.value.rules.report = ruleSavedBy(v.value.rules.report, req.user.userId, g.rules && g.rules.report);
  let said = null;
  try {
    // TIDY-1: a new name is somebody keeping it, so a group Atlas made stays past 30 days.
    const renamed = name !== g.name;
    ({ said } = await ownRules.around("audiences", req, g.id, () => run(`UPDATE audiences SET name=?, description=?, rules=?::jsonb, updated_at=NOW()${renamed ? ", renamed_at=NOW()" : ""} WHERE id=? AND org_id=?`,
      [name, description || null, rules ? JSON.stringify(rules) : null, g.id, req.user.orgId])));
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "You already have a group or an audience called that." });
    throw err;
  }
  res.json({ ...await GR.groupById(req.user.orgId, g.id), ...(said ? { waits: said } : {}) });
}));

app.delete("/groups/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const g = await GR.groupById(req.user.orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  // The people are not touched. A draft campaign that named this group now
  // resolves to nobody (resolveSegmentSpec), never to everybody.
  // TRASH-1 item 3: through the one remove (removal.js, kind "group"), into the trash.
  return require("./removal").removeThrough(req, res, "group", g.id, { deleted: true });
}));

// TIDY-1 · POST /groups/:id/pin { pinned }: keep a group (one Atlas made
// goes after 30 days unless kept), or let it go again.
app.post("/groups/:id/pin", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const g = await GR.groupById(req.user.orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  const pinned = !(req.body && req.body.pinned === false);
  await run(`UPDATE audiences SET pinned_at=${pinned ? "NOW()" : "NULL"}, updated_at=NOW() WHERE id=? AND org_id=?`, [g.id, req.user.orgId]);
  res.json(await GR.groupById(req.user.orgId, g.id));
}));

// GET /groups/:id — the page. A GET, and it writes nothing.
app.get("/groups/:id", requireAuth, wrap(async (req, res) => {
  const t0 = performance.now();
  const orgId = req.user.orgId;
  const g = await GR.groupById(orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  // FIX-21 · ONE READ FOR THE NUMBERS, ONE FOR THE PEOPLE. The group is read
  // once and its rule run once; the five figures and the twelve months are
  // one statement (figureSources groupFigureValues), the people another, and
  // the two go to the database side by side. Asked one figure at a time this
  // page was 22 aggregates and up to 100 round trips: six seconds on prod.
  const [org, cuts, m] = await Promise.all([orgOf(orgId), DS.cutsFor(orgId), GR.memberSql(orgId, g)]);
  const today = orgTime.orgToday(org);   // ORG_TZ_SEAM_OK
  const fy = orgTime.orgPeriodBounds(org, "fiscal_year", 0);
  const FS = require("../server/figures");
  const gp = { group: g.id };
  const figures = [
    { label: "People", kind: "count", source: { key: "group-members", params: gp } },
    { label: "Average gift", kind: "money", source: { key: "group-gifts", params: { ...gp, kind: "average" } } },
    { label: "This fiscal year", kind: "money", source: { key: "group-gifts", params: { ...gp, kind: "total", from: fy.start, to: fy.end } } },
    { label: "Lifetime", kind: "money", source: { key: "group-gifts", params: { ...gp, kind: "total" } } },
    { label: "Gifts", kind: "count", source: { key: "group-gifts", params: { ...gp, kind: "count" } } },
  ];
  // PARITY-3 Part 5 — on a group of volunteers, the ones who have never
  // given, opening the list: the people to think about asking.
  if (g.rules && g.rules.volunteer === "1") {
    figures.push({ label: "Volunteers who have never given", kind: "count", source: { key: "group-never-gave", params: gp } });
  }

  // The last twelve months, one figure per month, each opening its gifts.
  const t = orgTime.parseCivil(today);
  const months = [];
  for (let i = 11; i >= 0; i--) {
    let y = t.y, mo = t.m - i;
    while (mo <= 0) { mo += 12; y -= 1; }
    const from = `${y}-${String(mo).padStart(2, "0")}-01`;
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const to = `${y}-${String(mo).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
    months.push({ month: from.slice(0, 7), label: `${MONTHS[mo - 1]} ${String(y).slice(2)}`,
      source: { key: "group-gifts", params: { ...gp, kind: "total", from, to } } });
  }

  // The people, with their giving level so the page can show Mid and Major.
  const st = DS.statusSql(orgId, today, cuts);
  const [values, people, sentences] = await Promise.all([
    FS.groupFigureValues(orgId, m, [...figures, ...months].map(x => x.source)),
    querySetwise(
      `SELECT d.id, d.name, d.email, d.total_giving, d.last_gift_date, s.level, s.last12
         FROM donors d LEFT JOIN (${st.sql}) s ON s.donor_id = d.id
        WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.id IN (${m.sql})
        ORDER BY lower(d.name), d.id LIMIT 1000`,
      [...st.args, orgId, ...m.args]),
    Promise.all(figures.map(f => FS.figureSentence(f.source))),
  ]);
  figures.forEach((f, i) => Object.assign(f, values[i], { sentence: sentences[i] }));
  months.forEach((mo, i) => { mo.value = values[figures.length + i].value; });
  const drift = g.sourceReport ? await RS.driftFor(orgId, g, await GR.memberIds(orgId, g)) : null;   // FLOWS-8
  serverTiming(res, t0);
  res.json({
    group: g, figures, months, drift,
    monthsSentence: "What the people in this group gave each month, refunds taken off. Each month opens its gifts.",
    members: people.map(p => ({ id: p.id, name: p.name, email: p.email || "", totalGiving: Number(p.total_giving) || 0,
      lastGiftDate: p.last_gift_date || null, level: p.level || null, last12: p.last12 == null ? 0 : Number(p.last12) })),
    levelSentence: DS.levelSentence(cuts),
  });
}));

// The people a request names, kept to this org's own. Anybody else is not
// found, never confirmed.
async function ownDonorIds(orgId, raw) {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(String).filter(Boolean))].slice(0, 2000);
  if (!ids.length) return { ids: [], missing: 0 };
  const rows = await query(`SELECT id FROM donors WHERE org_id=? AND deleted_at IS NULL AND id = ANY(?::text[])`, [orgId, ids]);
  return { ids: rows.map(r => r.id), missing: ids.length - rows.length };
}

// Into a hand-kept group: the ones who weren't in it already.
const join = async (orgId, groupId, ids, a) => (await query(
  `INSERT INTO group_members (org_id, group_id, donor_id, added_by, added_by_name) SELECT ?, ?, x, ?, ? FROM unnest(?::text[]) AS x
   ON CONFLICT (group_id, donor_id) DO NOTHING RETURNING donor_id`, [orgId, groupId, a.id, a.name, ids])).map(r => r.donor_id);

app.post("/groups/:id/members", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const g = await GR.groupById(orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  if (g.kind !== "static") return res.status(409).json({ error: "not_static",
    sentence: "This group is worked out by its rule, so people cannot be added by hand. Change the rule instead." });
  const { ids, missing } = await ownDonorIds(orgId, (req.body || {}).donorIds);
  if (missing) return res.status(404).json({ error: "Donor not found" });
  const a = actor(req);
  const org = await orgTz(orgId);
  const today = orgTime.orgToday(org);   // ORG_TZ_SEAM_OK
  let joined, said;
  try { ({ result: joined, said } = await ownRules.around("audiences", req, g.id, () => join(orgId, g.id, ids, a))); }
  catch (e) { if (e.constraint !== "group_members_group_id_fkey") throw e; return res.status(404).json({ error: "Not found" }); }   // removed while this waited its turn
  // Joining a group can start a journey. Only a real join fires it, once it is saved.
  for (const id of joined) await maybeStartJourneyFromServer(orgId, id, "joined_group", { groupId: g.id, today });
  const added = joined.length;
  // FIX-283: a line that wasn't added is somebody already in it, or somebody erased since.
  const gone = added === ids.length ? 0 : (await require("../server/erasure/erased").erasedAmong(ids, orgId)).size;
  res.json({ added, already: Math.max(0, ids.length - added - gone), ...(said ? { waits: said } : {}),
    sentence: told(`${added} ${added === 1 ? "person" : "people"} added to ${g.name}.`, said) });
}));

app.post("/groups/:id/members/remove", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const g = await GR.groupById(orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  if (g.kind !== "static") return res.status(409).json({ error: "not_static",
    sentence: "This group is worked out by its rule, so people cannot be taken out by hand. Change the rule instead." });
  const { ids } = await ownDonorIds(orgId, (req.body || {}).donorIds);
  const { result, said } = await ownRules.around("audiences", req, g.id, () =>
    run(`DELETE FROM group_members WHERE org_id=? AND group_id=? AND donor_id = ANY(?::text[])`, [orgId, g.id, ids]));
  const removed = result.changes || 0;
  res.json({ removed, ...(said ? { waits: said } : {}), sentence: told(`${removed} ${removed === 1 ? "person" : "people"} taken out of ${g.name}.`, said) });
}));

// FLOWS-8 (W-1112-Volunteers-34X): a group frozen from a report becomes the
// report's list as it reads today. Those who joined the report are added (a
// real join, so a journey on joining can start), those who left it are taken
// out, and the day moves to today. Her press only: a POST from the group page.
app.post("/groups/:id/refresh-from-report", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const g = await GR.groupById(orgId, req.params.id);
  if (!g) return res.status(404).json({ error: "Not found" });
  const rep = RS.reportOf(g.sourceReport);
  if (g.kind !== "static" || !rep) return res.status(409).json({ error: "not_from_report", sentence: "This group was not saved from a report, so there is nothing to refresh it from." });
  const d = RS.driftOf(await GR.memberIds(orgId, g), await RS.currentIds(orgId, g.sourceReport));
  const a = actor(req);
  const today = orgTime.orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const { result: joined, said } = await ownRules.around("audiences", req, g.id, async () => {
    if (d.left.length) await run(`DELETE FROM group_members WHERE org_id=? AND group_id=? AND donor_id = ANY(?::text[])`, [orgId, g.id, d.left]);
    const came = await join(orgId, g.id, d.joined, a);
    await run(`UPDATE audiences SET source_at=? WHERE id=? AND org_id=?`, [today, g.id, orgId]);
    return came;
  });
  for (const id of joined) await maybeStartJourneyFromServer(orgId, id, "joined_group", { groupId: g.id, today });
  res.json({ added: joined.length, removed: d.left.length, ...(said ? { waits: said } : {}),
    sentence: told(`${g.name} is ${rep.label} as it reads today: ${joined.length} added, ${d.left.length} taken out.`, said) });
}));

// GET /donors/:id/groups — for the small Groups control on the profile.
app.get("/donors/:id/groups", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const d = await require("../server/core/personHas").live(orgId, req.params.id);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const all = await GR.listGroups(orgId);
  const inIds = new Set((await GR.groupsFor(orgId, d.id, all)).map(g => g.id));
  res.json({
    groups: all.filter(g => inIds.has(g.id)),
    canJoin: all.filter(g => g.kind === "static" && !inIds.has(g.id)).map(g => ({ id: g.id, name: g.name })),
  });
}));
}

module.exports = { routers, mount };
