// routes/removal.js · FIX-41. THE ONE REMOVE, for every list that takes an add.
//
//   GET  /removals/:kind/:id          what removing it would do: the plan and
//                                     the confirm, in words (a GET; writes nothing)
//   POST /removals/:kind/plan         the same for several ids at once
//   POST /removals/:kind/:id          do it (retire, archive, delete or unassign)
//   POST /removals/:kind              several at once, ONE Undo
//   POST /removals/undo               put back exactly what was there
//
// The volunteer kinds answer under /volunteer-hub/removals too, because a
// volunteer coordinator reaches only the volunteer surfaces (auth.js).
//
// Every write goes through the one audit write like any route; this file only
// improves the row (req.audit.*). Every change is recorded in deleted_records,
// the trash Undo already reads: a delete keeps the whole row there, a retire,
// archive or unassign keeps what the columns were, so Undo is exact either way.
// No route here refunds, emails, charges or touches a payment.
const express = require("express");
const R = require("../server/removal/removal");
const ownRules = require("../server/core/ownRules"), { isAdminHere } = require("../server/auth/access");   // FIX-135
// REDTEAM-2: the tables a removal may touch are its kinds' own (server/db/sql.js).
const { sql } = require("../server/db/sql");
const KIND_TABLES = new Set(Object.values(R.KINDS).map(k => k.table));
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { nameForKind } = require("../server/shared/auditNames");   // FIX-121
const { GRANT_CHILDREN } = require("../server/removal/moneyKinds");
// TRASH-1 item 3: the old DELETE routes (grants, ledger rows, asks, programs,
// journeys, groups, auction items, volunteer hours) answer through the one
// remove: removeThrough(req, res, kind, id). Set when mount() runs.
let REMOVE_ONE = null;
const removeThrough = (...a) => REMOVE_ONE(...a);

const routers = { r0: express.Router() };
const VOLUNTEER_KINDS = new Set(["volunteer_role", "shift", "volunteer_signup", "volunteer_hours"]);
// FIX-45: the toast offers Undo for a minute (the walk lost three Undos to ten
// seconds); Recent changes keeps it for as long as the row sits in the trash.
const UNDO_SECONDS = 60;
const BULK_MAX = 200;

// What a retire / archive / unassign writes, and the columns Undo restores.
const SOFT = {
  retire: K => K.table === "membership_levels"
    ? { cols: ["retired_at", "retired_by", "retired_by_name", "active"], set: who => ["NOW()", who.id, who.name, false] }
    : K.table === "volunteer_opportunities"
      ? { cols: ["archived_at", "retired_by", "retired_by_name"], set: who => ["NOW()", who.id, who.name] }
      // A shift is retired by the column every volunteer read already
      // honours. Unlike the old bulk Delete, its sign-ups are kept.
      : K.table === "volunteer_slots"
        ? { cols: ["cancelled_at", "retired_by", "retired_by_name"], set: who => ["NOW()", who.id, who.name] }
      : { cols: ["retired_at", "retired_by", "retired_by_name"], set: who => ["NOW()", who.id, who.name] },
  archive: K => K.table === "volunteer_opportunities"
    ? { cols: ["archived_at"], set: () => ["NOW()"] }
    // TRASH-1: a journey is archived AND turned off; Undo restores only the
    // archive, so bringing it back can never quietly re-arm it (FIX-5).
    : K.table === "cultivation_templates"
      ? { cols: ["archived_at"], set: () => ["NOW()"], also: "journey_enabled = false, updated_at = NOW()" }
    : { cols: ["status"], set: () => ["archived"] },
  unassign: () => ({ cols: ["unassigned_at", "updated_at"], set: () => ["clock_timestamp()", "NOW()"],
    // FIX-231: a payment that was taken away belonged to that winner, so restoring it never pays for the next one's item
    also: `paid_gift_id = CASE WHEN EXISTS (SELECT 1 FROM gifts pg WHERE pg.id = auction_items.paid_gift_id AND pg.org_id = auction_items.org_id) THEN paid_gift_id WHEN paid_payment_id IS NOT NULL THEN 'removed' END` }),
};

// What goes with a deleted row, and how it comes back (the TRASH_WITH idea
// in routes/crm.js, for the tables this file deletes from).
const WITH = {
  // STALE-2: a removed guest takes their "Registered for" / "Came to" lines;
  // Undo puts them back (server/events/attendanceLines.js).
  event_attendees: {
    take: (tx, ctx, row, orgId) => require("../server/events/attendanceLines").takeLines(tx, row.id, orgId),
    give: (tx, ctx, w) => require("../server/events/attendanceLines").giveLines(tx, w),
  },
  event_tables: {
    take: async (tx, ctx, row, orgId) => {
      const moved = await ctx.queryTx(tx, `UPDATE event_attendees SET table_id=NULL, table_label=NULL, seat_no=NULL
                                            WHERE table_id=? AND org_id=? RETURNING id, seat_no`, [row.id, orgId]);
      return { seated: moved.map(m => m.id) };
    },
    give: async (tx, ctx, w, row, orgId) => {
      if (w && Array.isArray(w.seated) && w.seated.length)
        await ctx.runTx(tx, `UPDATE event_attendees SET table_id=?, table_label=? WHERE id = ANY(?) AND org_id=? AND table_id IS NULL`,
          [row.id, row.label, w.seated, orgId]);
    },
  },
  volunteer_opportunities: {
    take: async (tx, ctx, row, orgId) => ({
      slots: await ctx.queryTx(tx, `SELECT * FROM volunteer_slots WHERE opportunity_id=? AND org_id=?`, [row.id, orgId]),
      roles: await ctx.queryTx(tx, `SELECT r.* FROM volunteer_slot_roles r JOIN volunteer_slots s ON s.id=r.slot_id WHERE s.opportunity_id=? AND r.org_id=?`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w) => {
      if (w?.slots?.length) await ctx.runTx(tx, `INSERT INTO volunteer_slots SELECT * FROM jsonb_populate_recordset(NULL::volunteer_slots, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.slots)]);
      if (w?.roles?.length) await ctx.runTx(tx, `INSERT INTO volunteer_slot_roles SELECT * FROM jsonb_populate_recordset(NULL::volunteer_slot_roles, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.roles)]);
    },
  },
  volunteer_slots: {
    take: async (tx, ctx, row, orgId) => ({
      roles: await ctx.queryTx(tx, `SELECT * FROM volunteer_slot_roles WHERE slot_id=? AND org_id=?`, [row.id, orgId]),
      // EVENTS-4: a cancelled sign-up cascades with the slot; it is kept here and comes back with it.
      signups: await ctx.queryTx(tx, `SELECT * FROM volunteer_signups WHERE slot_id=? AND org_id=?`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w) => {
      if (w?.roles?.length) await ctx.runTx(tx, `INSERT INTO volunteer_slot_roles SELECT * FROM jsonb_populate_recordset(NULL::volunteer_slot_roles, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.roles)]);
      if (w?.signups?.length) await ctx.runTx(tx, `INSERT INTO volunteer_signups SELECT * FROM jsonb_populate_recordset(NULL::volunteer_signups, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.signups)]);
    },
  },
  // TRASH-1: a grant's deadlines, documents, notes, reports, spending and
  // program links (ON DELETE CASCADE) go into its trash row and come back with it.
  grants: {
    take: async (tx, ctx, row, orgId, who) => {
      const out = {};
      for (const t of GRANT_CHILDREN) out[t] = await ctx.queryTx(tx, `SELECT * FROM ${t} WHERE grant_id=? AND org_id=?`, [row.id, orgId]);
      // POLISH-13 item 1: the funder organization this grant made, nobody's since, goes with it.
      const made = await require("../server/grants/funderMade").funderMadeBy((s, a) => ctx.queryTx(tx, s, a), orgId, row);
      if (made) {
        await require("../server/donors/personTrash").trashPeople(orgId, [made.id], who, { client: tx, why: { kind: "grant_delete", grantId: row.id } });
        out.__funderMade = made.id;
      }
      return out;
    },
    give: async (tx, ctx, w, row, orgId) => {
      for (const t of GRANT_CHILDREN) {
        if (w && Array.isArray(w[t]) && w[t].length)
          await ctx.runTx(tx, `INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w[t])]);
      }
      if (w && w.__funderMade) await require("../server/donors/personTrash").bringPeopleBack(orgId, [w.__funderMade], { client: tx });
    },
  },
  // SAFE-5 item 5: a saved report's schedules stop with it (kept, deleted_at) and its sends go into the trash row.
  saved_reports: {
    take: async (tx, ctx, row, orgId) => ({
      schedules: (await ctx.queryTx(tx, `UPDATE report_schedules SET deleted_at=NOW(), updated_at=NOW()
                                          WHERE org_id=? AND target=? AND deleted_at IS NULL RETURNING id`, [orgId, "report:" + row.id])).map(r => r.id),
      sends: await ctx.queryTx(tx, `SELECT * FROM saved_report_sends WHERE report_id=? AND org_id=?`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w, row, orgId) => {
      if (w?.sends?.length) await ctx.runTx(tx, `INSERT INTO saved_report_sends SELECT * FROM jsonb_populate_recordset(NULL::saved_report_sends, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.sends)]);
      if (w?.schedules?.length) await ctx.runTx(tx, `UPDATE report_schedules SET deleted_at=NULL, updated_at=NOW() WHERE id = ANY(?) AND org_id=?`, [w.schedules, orgId]);
    },
  },
  programs: {
    take: async (tx, ctx, row, orgId) => ({
      links: await ctx.queryTx(tx, `SELECT * FROM program_grants WHERE program_id=? AND org_id=?`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w) => {
      if (w?.links?.length) await ctx.runTx(tx, `INSERT INTO program_grants SELECT * FROM jsonb_populate_recordset(NULL::program_grants, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.links)]);
    },
  },
  // FIX-181: a hand-kept group's people, with who added them and when.
  audiences: require("../server/groups/groupTrash"),
  campaigns: {
    take: async (tx, ctx, row, orgId) => ({
      gone: await nobodyGave(tx, ctx, row, orgId),
      recipients: await ctx.queryTx(tx, `SELECT * FROM campaign_recipients WHERE campaign_id=? AND org_id=?`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w) => {
      if (w?.recipients?.length) await ctx.runTx(tx, `INSERT INTO campaign_recipients SELECT * FROM jsonb_populate_recordset(NULL::campaign_recipients, ?::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(w.recipients)]);
    },
  },
};

// FIX-124: a gift that came in after she was asked. Answered as a row something still points at, which is retired instead (removeOne).
async function nobodyGave(tx, ctx, row, orgId) {
  if (await require("../server/money/campaignByName").hasGifts((s, a) => ctx.queryTx(tx, s, a), orgId, row.id)) throw Object.assign(new Error("a gift counts toward this campaign"), { code: "23503" });
  return undefined;
}

// EVENTS-4 item 4: what a soft removal does to the rows under it, and how Undo
// puts them back. A shift retired with people on it cancels their sign-ups
// (the confirm named them); each one's status and cancelled_at before is kept
// on the trash row, and Undo sets them back exactly, only where still cancelled.
const SOFT_WITH = {
  // FIX-124: the gifts that only say its name are given its ID first, so they stay counted to it whatever it is called next. They
  // keep it after an Undo: it is the same campaign.
  campaigns: {
    take: async (tx, ctx, row, orgId) => { await require("../server/money/campaignByName").tie({ query: (s, a) => ctx.queryTx(tx, s, a), run: (s, a) => ctx.runTx(tx, s, a) }, orgId, row.id, row.name); return null; },
  },
  volunteer_slots: {
    take: async (tx, ctx, row, orgId) => ({
      signups: await ctx.queryTx(tx, `WITH was AS (SELECT id, status, cancelled_at FROM volunteer_signups
                                                     WHERE slot_id=? AND org_id=? AND status IN ('confirmed','waitlisted') FOR UPDATE)
                                       UPDATE volunteer_signups su SET status='cancelled', cancelled_at=NOW()
                                         FROM was WHERE su.id = was.id RETURNING was.id, was.status, was.cancelled_at`, [row.id, orgId]),
    }),
    give: async (tx, ctx, w, orgId) => {
      for (const su of (w && w.signups) || [])
        await ctx.runTx(tx, `UPDATE volunteer_signups SET status=?, cancelled_at=? WHERE id=? AND org_id=? AND status='cancelled'`,
          [su.status, su.cancelled_at || null, su.id, orgId]);
    },
  },
};

// FIX-45: a removed row's photos come back with it. While the row sat in the
// trash nothing pointed at its pictures, so a prune of their kind may have put
// them into the 90-day retention window (deleted_at set, bytes kept). Undo
// clears that mark for every asset the restored row names, in this org only.
const ASSET_IDS = /pa_[a-f0-9]{24}/g;
async function bringBackAssets(tx, runTx, orgId, data) {
  const ids = [...new Set(JSON.stringify(data || {}).match(ASSET_IDS) || [])];
  if (!ids.length) return 0;
  return runTx(tx, `UPDATE portal_assets SET deleted_at = NULL WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NOT NULL`, [orgId, ids]);
}
function mount(ctx) {
  const { actor, checkWriteAccess, query, queryTx, requireAuth, run, runTx, uuid, withTransaction, wrap, itemStates } = ctx;
  const app = routers.r0;

  // A coordinator removes only what they can edit: the volunteer kinds, and
  // only under their own surface. An admin-only kind needs an admin, the same
  // as its edit route.
  async function mayRemove(req, K, kind) {
    if (req.user.role === "volunteer_coordinator" && !VOLUNTEER_KINDS.has(kind)) return false;
    return !K.admin || await isAdminHere(req);   // FIX-172: the role here, never the home organization's
  }

  // The winner's name, for "Remove the winner of …": read through the same
  // ordering every auction screen uses.
  async function extraFor(kind, orgId, id) {
    if (kind !== "auction_winner") return {};
    const [it] = await query("SELECT auction_id FROM auction_items WHERE id=? AND org_id=?", [id, orgId]);
    if (!it) return {};
    const st = (await itemStates(query, orgId, it.auction_id)).find(s => s.id === id);
    return { winner: st && st.bid_id ? st.bidder_name : null, hasWinner: !!(st && st.bid_id) };
  }

  // FIX-322: an admin, or whoever the table's own rule says (a campaign's: may this person send one?).
  const sayYes = async (req, table) => (await ownRules.ask(table, "mayYes", req)) ?? await isAdminHere(req);

  async function planFor(req, kind, id) {
    const K = R.kindOf(kind);
    if (!K) return { status: 404, body: { error: "unknown_kind" } };
    if (!(await mayRemove(req, K, kind))) return { status: 403, body: { error: "not_allowed", message: `You can see this ${K.noun}, but removing it is for someone who can edit it.` } };
    const extra = await extraFor(kind, req.user.orgId, id);
    const p = await R.plan(query, kind, req.user.orgId, String(id), extra);
    if (p.error === "not_found") return { status: 404, body: { error: "not_found" } };
    // SECURE-1 (gifts, pledges, grants): whoever entered it, or an admin.
    const adminHere = await isAdminHere(req);
    if (K.ownerOrAdmin && p.row.created_by !== req.user.userId && !adminHere)
      return { status: 403, body: { error: "not_yours", message: `Only whoever entered this ${K.noun}, or an admin, can remove it.` } };
    const no = await ownRules.ask(K.table, "mayMove", p.row, await sayYes(req, K.table));   // FIX-135: a campaign past its draft is an admin's
    if (no && no.refuse) return { status: 409, body: { error: "refused", message: no.refuse } };
    if (no) return { status: 403, body: { error: "admin_only", message: no } };
    if (kind === "auction_winner" && !extra.hasWinner && p.mode !== "refuse")
      return { status: 409, body: { error: "no_winner", message: "This item has no winner to remove." } };
    return { status: 200, plan: p, K };
  }
  const shape = p => ({ kind: p.kind, id: p.id, mode: p.mode, name: p.name, attached: p.attached, title: p.title, body: p.body, yes: p.yes, choice: p.choice || null });

  // ONE ROW OUT. Inside the caller's transaction. Returns the trash id. FIX-181: what a product adds is on `p.said` and `p.left`.
  async function applyOne(tx, req, p, K) {
    const q = (s, a) => queryTx(tx, s, a);
    if (K.hold && p.mode === "delete") await K.hold(q, req.user.orgId);
    const left = await ownRules.ask(K.table, "leaving", q, { orgId: req.user.orgId, row: p.row, mode: p.mode, admin: await sayYes(req, K.table) });
    if (left && left.refuse) { const e = new Error(left.refuse); e.refuse = left.refuse; throw e; }
    const after = await ownRules.ask(K.table, "changing", q, req, p.id);
    const trashId = await takeOut(tx, req, p, K);
    p.left = left && left.said; p.said = [p.left, after && await after()].filter(Boolean).join(" ");
    return trashId;
  }
  async function takeOut(tx, req, p, K) {
    const orgId = req.user.orgId, who = actor(req);
    const trashId = newId("del");
    const [row] = await queryTx(tx, `SELECT * FROM ${K.table} WHERE id=? AND org_id=? FOR UPDATE`, [p.id, orgId]);
    if (!row) return null;
    if (p.mode === "delete") {
      const w = WITH[K.table] ? await WITH[K.table].take(tx, ctx, row, orgId, who) : null;
      await runTx(tx, `INSERT INTO deleted_records (id, org_id, table_name, record_id, row_data, created_by, created_by_name)
                       SELECT ?, ?, ?, ?, to_jsonb(t) || ?::jsonb, ?, ? FROM ${K.table} t WHERE t.id=? AND t.org_id=?`,
        [trashId, orgId, K.table, p.id, JSON.stringify({ __with: w, __removal: p.kind }), who.id, who.name, p.id, orgId]);
      await runTx(tx, `DELETE FROM ${K.table} WHERE id=? AND org_id=?`, [p.id, orgId]);
      return trashId;
    }
    const soft = SOFT[p.mode](K);
    const prev = {};
    for (const c of soft.cols) prev[c] = row[c] === undefined ? null : row[c];
    const vals = soft.set(who);
    const sets = soft.cols.map((c, i) => `${c} = ${vals[i] === "NOW()" || vals[i] === "clock_timestamp()" ? vals[i] : "?"}`);
    const args = vals.filter(v => v !== "NOW()" && v !== "clock_timestamp()");
    if (soft.also) sets.push(soft.also);
    await runTx(tx, `UPDATE ${K.table} SET ${sets.join(", ")} WHERE id=? AND org_id=?`, [...args, p.id, orgId]);
    const under = p.mode === "retire" && SOFT_WITH[K.table] ? await SOFT_WITH[K.table].take(tx, ctx, row, orgId) : null;
    await runTx(tx, `INSERT INTO deleted_records (id, org_id, table_name, record_id, row_data, created_by, created_by_name)
                     VALUES (?,?,?,?,?::jsonb,?,?)`,
      [trashId, orgId, "removal:" + p.mode, p.id, JSON.stringify({ table: K.table, kind: p.kind, prev, name: p.name, ...(under ? { under } : {}) }), who.id, who.name]);
    return trashId;
  }

  const DONE = { delete: "Deleted", retire: "Retired", archive: "Archived", unassign: "Removed the winner of" };
  const refused = (e, res) => { if (!e.refuse) throw e; return res.status(409).json({ error: "refused", message: e.refuse }); };
  const doneSentence = (p, K) => doneWords(p, K) + (p.said ? ` ${p.said}` : "");
  const doneWords = (p, K) => K.done && p.row ? K.done(p.row)   // SAFE-4: a kind may say it in its own words
    : p.mode === "unassign" ? `Removed the winner of ${p.name}. The item is unassigned.`
    : K.people ? `Removed ${p.name}.` : `${DONE[p.mode]} the ${p.name} ${K.noun}.`;


  // FIX-45 · RECENT CHANGES. This person's last 50 changes that can still be
  // undone, newest first, each with the request that undoes it. Read from the
  // seams that already undo things (nothing new is recorded to make the list):
  //   · the trash (deleted_records): every Remove and every Delete that offered
  //     Undo, for as long as the row is still in the trash (30 days listed)
  //   · a card skipped in To confirm, until it is brought back (30 days)
  //   · a person added by hand in the last day who has no gift yet (an admin
  //     only, because taking a person out is an admin's delete)
  // A GET: it writes nothing.
  const LIST_DAYS = 30;
  const TABLE_NOUN = { interactions: "entry", threads: "next step", tasks: "task", pledges: "pledge", opportunities: "ask",
    households: "household", donor_relationships: "relationship", planned_gifts: "planned gift", donor_materials: "file",
    proposals: "ask", impact_metrics: "impact metric", gifts: "gift" };
  const rowName = d => {
    const v = d && (d.name || d.title || d.label || d.subject || d.next_step_label || d.note || "");
    return String(v || "").replace(/\s+/g, " ").trim().slice(0, 80);
  };
  app.get("/recent-changes", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId, userId = req.user.userId;
    const isAdmin = await isAdminHere(req);
    const [trash, skipped, added] = await Promise.all([
      query(`SELECT t.id, t.table_name, t.record_id, t.row_data, t.created_at, d.name AS donor_name
               FROM deleted_records t
               LEFT JOIN donors d ON t.table_name = 'donors' AND d.id = t.record_id AND d.org_id = t.org_id
              WHERE t.org_id=? AND t.created_by=? AND t.restored_at IS NULL AND t.created_at > NOW() - INTERVAL '${LIST_DAYS} days'
              ORDER BY t.created_at DESC LIMIT 50`, [orgId, userId]),
      query(`SELECT id, kind, headline, proposal, skip_reason, decided_at FROM capture_items
              WHERE org_id=? AND decided_by=? AND status='skipped' AND decided_at > NOW() - INTERVAL '${LIST_DAYS} days'
              ORDER BY decided_at DESC LIMIT 50`, [orgId, userId]),
      isAdmin ? query(`SELECT d.id, d.name, a.created_at FROM fin_audit_log a
                         JOIN donors d ON d.id = a.entity_id AND d.org_id = a.org_id
                        WHERE a.org_id=? AND a.user_id=? AND a.entity_type='donor' AND a.action='created'
                          AND a.created_at > NOW() - INTERVAL '1 day' AND d.deleted_at IS NULL AND COALESCE(d.gift_count,0) = 0
                          AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id)
                        ORDER BY a.created_at DESC LIMIT 50`, [orgId, userId]) : [],
    ]);
    const plus = (at, days) => new Date(new Date(at).getTime() + days * 864e5).toISOString();
    const rows = [];
    for (const t of trash) {
      const data = typeof t.row_data === "string" ? JSON.parse(t.row_data) : (t.row_data || {});
      const soft = String(t.table_name).startsWith("removal:");
      const kind = soft ? data.kind : data.__removal;
      const K = kind ? R.kindOf(kind) : null;
      const noun = K ? K.noun : t.table_name === "donors" ? "person" : (TABLE_NOUN[t.table_name] || "record");
      const name = t.table_name === "donors" ? (t.donor_name || "") : soft ? String(data.name || "") : rowName(data);
      const mode = soft ? t.table_name.slice("removal:".length) : "delete";
      const verb = t.table_name === "donors" ? "Moved to trash" : mode === "retire" ? "Retired" : mode === "archive" ? "Archived"
        : mode === "unassign" ? "Removed the winner of" : K && K.people ? "Removed" : "Deleted";
      const sentence = mode === "unassign" ? `${verb} ${name || "an auction item"}.`
        : t.table_name === "donors" ? `${verb}: ${name || "a person"}.`
        : `${verb} the ${noun}${name ? `: ${name}` : ""}.`;
      rows.push({ id: t.id, kind: soft || data.__removal ? "removal" : "trash", sentence, at: t.created_at, until: plus(t.created_at, LIST_DAYS),
        undo: soft || data.__removal ? { method: "POST", path: "/removals/undo", body: { undoIds: [t.id] } }
                                     : { method: "POST", path: `/deleted-records/${encodeURIComponent(t.id)}/restore` } });
    }
    const CARD_WORD = { check: "check", daf_grant: "DAF grant", stock_gift: "stock gift", matching_gift: "matching gift", pledge: "pledge", other: "item" };
    for (const c of skipped) {
      const p = c.proposal || {};
      const who = p.donor ? ((p.donor.choices || []).find(x => x.id === p.donor.selectedId) || p.donor.prefill || {}).name : null;
      const cents = p.amount && Number.isFinite(Number(p.amount.cents)) ? Number(p.amount.cents) : null;
      const amt = cents != null ? "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " : "";
      const sentence = who || amt
        ? `Skipped the ${amt}${CARD_WORD[c.kind] || "item"}${who ? ` from ${who}` : ""} in To confirm.`
        : `Skipped in To confirm: ${String(c.headline || CARD_WORD[c.kind] || "an item").replace(/[?.]+$/, "")}.`;
      rows.push({ id: "skip:" + c.id, kind: "capture_skip", sentence, at: c.decided_at,
        until: plus(c.decided_at, LIST_DAYS), undoLabel: "Bring back",
        undo: { method: "POST", path: `/capture/${encodeURIComponent(c.id)}/unskip` } });
    }
    // FLOWS-20: a touch logged to many people, one line, undone with the toast's own call.
    rows.push(...await require("../server/donors/touchBatchChanges").recentBatchRows(query, orgId, userId));
    rows.push(...await require("../server/outreach/thankYouBatch").recentRows(query, orgId, userId));   // SAFE-3 item 5: Mark sent, with Undo
    rows.push(...await require("../server/outreach/skippedThanks").recentRows(query, orgId, userId));   // SAFE-4 item 1: a skipped thank-you, with Undo
    // UNDO-1: a refund, a tick, a Done, a touch that closed a step: each write with side effects, and its Undo.
    rows.push(...await require("../server/effects/writeEffects").recentRows(query, orgId, userId));
    // MONEY-2 item 1: her postings to the books, with Finance's one undo state (server/finance/postingState.js).
    rows.push(...await require("../server/finance/postingState").recentChangeRows(query, orgId, userId, LIST_DAYS));
    // POLISH-11: a volunteer marked former (or paused, or active again), undone for a day.
    rows.push(...await require("../server/volunteers/statusChanges").recentRows(query, orgId, userId));
    rows.push(...await require("../server/dataHealth/recentFixes").recentRows(query, orgId, userId));   // FIX-291: Data health's own fixes
    for (const d of added) {
      rows.push({ id: "add:" + d.id, kind: "person_added", sentence: `Added ${d.name || "a person"}.`, at: d.created_at,
        until: plus(d.created_at, 1), undoLabel: "Take back out",
        undo: { method: "DELETE", path: `/donors/${encodeURIComponent(d.id)}` } });
    }
    rows.sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ rows: rows.slice(0, 50), now: new Date().toISOString() });
  }));
  // ONE REMOVE, for the route above and every old DELETE route (removeThrough).
  // `legacy` adds the fields an old route's screen still reads.
  async function removeOne(req, res, kind, id, legacy = {}) {
      const r = await planFor(req, kind, id);
      if (!r.plan) return res.status(r.status).json(r.body);
      const p = r.plan, K = r.K;
      if (p.mode === "refuse") return res.status(409).json({ error: "refused", message: p.body });
      let undoId;
      try {
        undoId = await withTransaction(tx => applyOne(tx, req, p, K));
      } catch (e) {
        // A row something else still points at (a fund named by a page, say)
        // is retired instead of failing: the rule is "never lose a record".
        if (e.code === "23503" && K.retires) {
          const again = { ...p, mode: "retire" };
          undoId = await withTransaction(tx => applyOne(tx, req, again, K));
          Object.assign(p, again);
        } else return refused(e, res);
      }
      if (!undoId) return res.status(404).json({ error: "not_found" });
      if (req.audit) {
        req.audit.entity(nameForKind(kind), p.id,   // FIX-121: the name every other route logs, never the table's
          `${K.noun[0].toUpperCase() + K.noun.slice(1)}: ${p.name}`);
        req.audit.action(p.mode === "delete" ? "deleted" : p.mode === "unassign" ? "updated" : p.mode + "d");
        req.audit.summary(doneSentence(p, K), { count: 1, entityType: nameForKind(kind) });
      }
      res.json({ ...legacy, ok: true, mode: p.mode, undoIds: [undoId], undoSeconds: UNDO_SECONDS, sentence: doneSentence(p, K) });
  }
  REMOVE_ONE = removeOne;

  const PREFIXES = ["/removals", "/volunteer-hub/removals"];
  const kindOk = (req, kind) => !req.path.startsWith("/volunteer-hub/") || VOLUNTEER_KINDS.has(kind);

  for (const base of PREFIXES) {
    // Undo first, so "undo" is never read as a kind.
    app.post(`${base}/undo`, requireAuth, checkWriteAccess, wrap(async (req, res) => {
      const ids = (Array.isArray(req.body?.undoIds) ? req.body.undoIds : [req.body?.undoId]).filter(Boolean).map(String).slice(0, BULK_MAX);
      if (!ids.length) return res.status(400).json({ error: "nothing_to_undo" });
      const orgId = req.user.orgId;
      const back = [], late = {};
      const adminHere = await isAdminHere(req);
      const mayMove = async (table, row) => { const no = await ownRules.ask(table, "mayMove", row, await sayYes(req, table), { back: true }); if (no) { const e = new Error(no); e.status = 403; e.own = no; throw e; } };
      try {
        await withTransaction(async tx => {
          for (const id of ids) {
            const [t] = await queryTx(tx, `SELECT * FROM deleted_records WHERE id=? AND org_id=? FOR UPDATE`, [id, orgId]);
            if (!t) { const e = new Error("not_found"); e.status = 404; throw e; }
            if (t.restored_at) { const e = new Error("already"); e.status = 409; throw e; }
            if (t.created_by !== req.user.userId && !adminHere) { const e = new Error("not_yours"); e.status = 403; throw e; }
            const data = typeof t.row_data === "string" ? JSON.parse(t.row_data) : t.row_data;
            if (String(t.table_name).startsWith("removal:")) {
              const K = R.kindOf(data.kind);
              if (!K || K.table !== data.table) { const e = new Error("bad"); e.status = 400; throw e; }
              const [now] = await queryTx(tx, sql`SELECT * FROM ${sql.id(K.table, KIND_TABLES)} WHERE id=${t.record_id} AND org_id=${orgId}`);
              await mayMove(K.table, now);
              const cols = Object.keys(data.prev || {}).filter(c => /^[a-z_]+$/.test(c));
              // REDTEAM-2: the table from the kinds, each column a quoted name, each value bound.
              await runTx(tx, sql`UPDATE ${sql.id(K.table, KIND_TABLES)} SET ${sql.join(cols.map(c => sql`${sql.ident(c)} = ${data.prev[c]}`))}
                WHERE id=${t.record_id} AND org_id=${orgId}`);
              if (data.under && SOFT_WITH[K.table]) await SOFT_WITH[K.table].give(tx, ctx, data.under, orgId);
              back.push({ kind: data.kind, id: t.record_id });
            } else {
              const K = R.kindOf(data && data.__removal);
              if (!K || K.table !== t.table_name) { const e = new Error("bad"); e.status = 400; throw e; }
              await mayMove(K.table, data);
              const tbl = sql.id(K.table, KIND_TABLES);   // REDTEAM-2: one of the kinds' tables, or it throws
              const row = await require("../server/core/fundPlaces").rowBack((s, p) => queryTx(tx, s, p), orgId, K.table, data);   // FIX-170: its fund may have been merged since
              await runTx(tx, sql`INSERT INTO ${tbl} SELECT * FROM jsonb_populate_record(NULL::${tbl}, ${JSON.stringify(row)}::jsonb)`);
              if (WITH[K.table]) await WITH[K.table].give(tx, ctx, data.__with, data, orgId);
              const said = await ownRules.ask(K.table, "back", runTx, tx, t.record_id, orgId);
              if (said) (late[K.table] = late[K.table] || []).push(said);
              back.push({ kind: data.__removal, id: t.record_id });
            }
            await bringBackAssets(tx, runTx, orgId, data);
            await runTx(tx, `UPDATE deleted_records SET restored_at = NOW() WHERE id=?`, [t.id]);
          }
        });
      } catch (e) {
        if (e.status === 404) return res.status(404).json({ error: "not_found" });
        if (e.status === 409) return res.status(409).json({ error: "already_restored", sentence: "That is already back." });
        if (e.status === 403) return res.status(403).json({ error: "not_yours", sentence: e.own || "Only whoever removed it, or an admin, can put it back." });
        if (e.status === 400) return res.status(400).json({ error: "cannot_restore" });
        if (e.code === "23505") return res.status(409).json({ error: "conflict", sentence: "It could not come back, because something now stands in its place." });
        throw e;
      }
      if (req.audit) req.audit.summary(back.length === 1 ? `Put back a removed ${R.kindOf(back[0].kind).noun}` : `Put back ${back.length} removed records`,
        { count: back.length, entityType: back[0] && nameForKind(back[0].kind) });
      const differently = back.length === 1 ? Object.values(late).flat() : await Promise.all(Object.entries(late).map(([t, l]) => ownRules.ask(t, "backMany", l.length)));
      res.json({ restored: back.length, records: back, sentence: back.length === 1 ? differently[0] || "It is back." : [`All ${back.length} are back.`, ...differently].join(" ") });
    }));

    // The plan for several, so a bulk confirm reads from the same sentences.
    app.post(`${base}/:kind/plan`, requireAuth, wrap(async (req, res) => {
      const kind = req.params.kind;
      if (!kindOk(req, kind)) return res.status(404).json({ error: "unknown_kind" });
      const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(String).slice(0, BULK_MAX);
      if (!ids.length) return res.status(400).json({ error: "no_ids" });
      if (req.audit) req.audit.skip("a plan writes nothing");
      const plans = [];
      for (const id of ids) {
        const r = await planFor(req, kind, id);
        if (r.status === 403) return res.status(403).json(r.body);
        if (r.plan) plans.push(r.plan);
      }
      if (!plans.length) return res.status(404).json({ error: "not_found" });
      res.json({ kind, count: plans.length, plans: plans.map(shape), ...R.bulkSentence(kind, plans) });
    }));

    app.get(`${base}/:kind/:id`, requireAuth, wrap(async (req, res) => {
      if (!kindOk(req, req.params.kind)) return res.status(404).json({ error: "unknown_kind" });
      const r = await planFor(req, req.params.kind, req.params.id);
      if (!r.plan) return res.status(r.status).json(r.body);
      res.json(shape(r.plan));
    }));

    app.post(`${base}/:kind/:id`, requireAuth, checkWriteAccess, wrap(async (req, res) => {
      const kind = req.params.kind;
      if (!kindOk(req, kind)) return res.status(404).json({ error: "unknown_kind" });
      return removeOne(req, res, kind, req.params.id);
    }));

    // SEVERAL AT ONCE. One transaction, one audit line, one Undo.
    app.post(`${base}/:kind`, requireAuth, checkWriteAccess, wrap(async (req, res) => {
      const kind = req.params.kind;
      if (!kindOk(req, kind)) return res.status(404).json({ error: "unknown_kind" });
      const K = R.kindOf(kind);
      if (!K) return res.status(404).json({ error: "unknown_kind" });
      const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].slice(0, BULK_MAX);
      if (!ids.length) return res.status(400).json({ error: "no_ids" });
      const plans = [];
      for (const id of ids) {
        const r = await planFor(req, kind, id);
        if (r.status === 403) return res.status(403).json(r.body);
        if (r.plan && r.plan.mode !== "refuse") plans.push(r.plan);
      }
      if (!plans.length) return res.status(409).json({ error: "nothing_removable", message: "None of those can be removed." });
      const undoIds = await withTransaction(async tx => {
        const out = [];
        for (const p of plans) { const t = await applyOne(tx, req, p, K); if (t) out.push(t); }
        return out;
      }).catch(e => refused(e, res));
      if (res.headersSent) return;
      const left = plans.filter(p => p.left).length, more = left ? ownRules.say(K.table, "leftMany", left) : [...new Set(plans.map(p => p.said).filter(Boolean))].join(" ");
      const sentence = `Removed ${undoIds.length} ${undoIds.length === 1 ? K.noun : K.noun + "s"}.${more ? ` ${more}` : ""}`;
      if (req.audit) req.audit.summary(sentence, { count: undoIds.length, entityType: nameForKind(kind), ids: plans.map(p => p.id) });
      res.json({ ok: true, removed: undoIds.length, undoIds, undoSeconds: UNDO_SECONDS, sentence });
    }));
  }
}

module.exports = { mount, routers, VOLUNTEER_KINDS, removeThrough };
