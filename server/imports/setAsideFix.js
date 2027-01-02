// server/imports/setAsideFix.js · ATLAS-14 item 3. A SET-ASIDE ROW, FIXED AND IMPORTED.
//
// A messy file sets rows aside, each with its reason (shared/sheetRead.js). Some
// of those are a typo away from a gift: "3/14/2O26" is March 14, 2026 with a
// letter O for a zero. This file says, row by row, the fix it would make, and
// writes the fixed rows the way the import writes a gift:
//
//   fixesFor(orgId, importId)               read only: every set-aside row, with the
//                                           fix it would make or why it stays aside
//   POST /imports/:id/set-aside/fix         { rows: [{ sheet, line }] } — each row's
//                                           fix is decided again here, from what is
//                                           on file now, never from the request
//   POST /imports/:id/set-aside/unfix       { batchId } — those gifts out again, the
//                                           receipt back as it was
//
// A fixed row is a gift recorded by recordGift (the one gift path) with the
// import's own id, so it is the import's gift: the import's Undo takes it too,
// and it counts like any other gift. The receipt moves the row from "set aside"
// to "gifts" with its dollars, so the file still foots: rows = written + set
// aside + errored, dollars the same (server/imports/footing.js). The row leaves
// the set-aside list and joins `summary.fixedAside`, with the gift it became.
//
// Which rows are fixed: a date Steward couldn't read whose letters are digits
// (O for 0, l or I for 1) or whose words are noise, read again by the importer's
// own date reader (shared/importShape.js normalizeDate), not after the day the
// file came in, for a person the file names once. Every other row stays aside
// and says why, in its own words.
"use strict";
const { newId } = require("../shared/newId");
const money = require("../money/cents");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const parse = v => (typeof v === "string" ? JSON.parse(v || "{}") : (v || {}));
const { heldCents } = require("../../shared/numbers/depositMatch");   // the one sum of a set of rows' cents
const keyOf = a => `${a.sheet || ""}:${a.line}`;

// "3/14/2O26" -> "3/14/2026": a letter between or beside digits that is a digit misread.
function digitsFixed(raw) {
  return String(raw || "").trim()
    .replace(/(?<=[\d/.\-\s]|^)[Oo](?=[\d/.\-]|$)/g, "0").replace(/(?<=\d)[Oo]/g, "0").replace(/[Oo](?=\d)/g, "0")
    .replace(/(?<=[\d/.\-\s]|^)[lI|](?=[\d/.\-]|$)/g, "1").replace(/(?<=\d)[lI|]/g, "1").replace(/[lI|](?=\d)/g, "1")
    .replace(/\s+/g, " ");
}

async function looseDay(raw) {
  const { normalizeDate } = await import("../../shared/importShape.js");
  const tried = digitsFixed(raw);
  if (tried === String(raw || "").trim()) return null;   // nothing a misread letter explains
  const r = normalizeDate(tried);
  return r && DAY.test(String(r.value || "")) ? r.value : null;
}

// The people a row's name could be: the import's own first, then anyone on file.
async function personFor(query, orgId, importId, who) {
  const name = String(who || "").trim();
  if (!name) return { why: "the row has no name" };
  const rows = await query(`SELECT id, name, created_import_id FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND lower(name) = lower(?) ORDER BY id LIMIT 3`, [orgId, name]);
  const own = rows.filter(r => r.created_import_id === importId);
  const pick = own.length === 1 ? own : rows;
  if (pick.length === 1) return { donorId: pick[0].id, name: pick[0].name };
  return { why: pick.length ? `${pick.length} people are called ${name}` : `nobody called ${name} is on file` };
}

async function fixesFor({ query }, orgId, importId) {
  const [imp] = await query("SELECT * FROM imports WHERE id=? AND org_id=?", [importId, orgId]);
  if (!imp) return null;
  const s = parse(imp.summary_json);
  const ranOn = String(imp.committed_at || imp.created_at || "").slice(0, 10) || null;
  const rows = [];
  for (const a of Array.isArray(s.aside) ? s.aside : []) {
    const base = { sheet: a.sheet || "", line: a.line, who: a.who || "", cents: Number(a.cents) || 0, reason: a.reason || "" };
    if (imp.reversed_at) { rows.push({ ...base, fix: null, why: "The import was undone." }); continue; }
    if (!a.unreadableDate) { rows.push({ ...base, fix: null, why: `It stays set aside: ${String(a.reason || "no reason given").replace(/\.$/, "")}.` }); continue; }
    const day = await looseDay(a.unreadableDate);
    if (!day) { rows.push({ ...base, fix: null, why: `Steward still can't read "${a.unreadableDate}" as a date.` }); continue; }
    if (ranOn && day > ranOn) { rows.push({ ...base, fix: null, why: `"${a.unreadableDate}" reads as ${day}, after the day the file came in, so I left it.` }); continue; }
    if (!(base.cents > 0)) { rows.push({ ...base, fix: null, why: "The row has no amount to record." }); continue; }
    const p = await personFor(query, orgId, imp.id, a.who);
    if (!p.donorId) { rows.push({ ...base, fix: null, why: `I can't tell who it is: ${p.why}.` }); continue; }
    rows.push({ ...base, fix: { date: day, from: a.unreadableDate, donorId: p.donorId, name: p.name } });
  }
  // the receipt's own count of rows set aside (a total line is one, though it is listed with the file's rows)
  const setAside = require("./footing").importFooting(imp, s).rows.setAside;
  return { importId: imp.id, name: imp.name, rows, setAside: Number.isFinite(setAside) ? setAside : rows.length, fixedBefore: Array.isArray(s.fixedAside) ? s.fixedAside.length : 0 };
}

// The receipt moves `n` rows and `cents` from set aside to gifts (or back, with negatives).
async function moveOnReceipt(s, rowsMoved, sign) {
  const n = rowsMoved.length * sign, c = heldCents(rowsMoved) * sign;
  const RK = require("./footing").reasonKey;
  s.dollarsSetAside = Math.round((Number(s.dollarsSetAside) || 0) * 100 - c) / 100;
  if (s.asideByReason && typeof s.asideByReason === "object") for (const r of rowsMoved) { const k = RK(r.reason); s.asideByReason[k] = (Number(s.asideByReason[k]) || 0) - r.cents * sign; }
  if (s.counts && typeof s.counts === "object") { s.counts.giftsCreated = (Number(s.counts.giftsCreated) || 0) + n; s.counts.giftCents = (Number(s.counts.giftCents) || 0) + c; }
  if (s.giftsCreated != null) s.giftsCreated = Number(s.giftsCreated) + n;
  if (s.rowsSetAside != null) s.rowsSetAside = Number(s.rowsSetAside) - n;
  if (s.dollarsCreated != null) s.dollarsCreated = Math.round(Number(s.dollarsCreated) * 100 + c) / 100;
  if (s.givenCents != null) s.givenCents = Number(s.givenCents) + c;
  if (s.receipt && s.receipt.parts) {
    const R = await import("../../shared/importReceipt.js");
    s.receipt.parts.aside -= n; s.receipt.parts.gift += n; s.receipt.cents.aside -= c; s.receipt.cents.gift += c; s.receipt.written += n;
    s.receipt.sentence = R.receiptSentence(s.receipt.file, s.receipt.parts, s.receipt.balanced, s.receipt.two || 0);
  }
  if (s.headline && s.headline.sentence) {
    const H = await import("../../shared/importHeadline.js");
    s.headline = H.importHeadline({ ...s.headline, done: true, gifts: s.headline.gifts + n, giftCents: s.headline.giftCents + c, aside: s.headline.aside - n, asideCents: s.headline.asideCents - c }) || s.headline;
  }
}

function mount({ app, query, run, wrap, requireAuth, checkWriteAccess, actor, recordGift, orgToday, orgTz, recalcPledgePayment }) {
  app.post("/imports/:id/set-aside/fix", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req);
    const want = new Set((Array.isArray(req.body && req.body.rows) ? req.body.rows : []).slice(0, 500).map(r => keyOf(r || {})));
    if (!want.size) return res.status(400).json({ error: "no_rows", sentence: "Choose the set-aside rows to fix." });
    const plan = await fixesFor({ query }, orgId, String(req.params.id));
    if (!plan) return res.status(404).json({ error: "not_found", sentence: "That import isn't one of this organization's." });
    const rows = plan.rows.filter(r => want.has(keyOf(r)));
    const cant = rows.filter(r => !r.fix);
    if (rows.length !== want.size || cant.length) return res.status(409).json({ error: "not_fixable",
      sentence: rows.length !== want.size ? "One of those rows isn't set aside any more, so nothing was written." : `${cant.length === 1 ? "One of those rows" : `${cant.length} of those rows`} can't be fixed now, so nothing was written.`,
      rows: cant.map(r => ({ sheet: r.sheet, line: r.line, why: r.why })) });
    const batchId = newId("saf"), today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    const out = await require("../../db").withAmbientTransaction(async () => {
      const [imp] = await query("SELECT summary_json, reversed_at, keeps_people FROM imports WHERE id=? AND org_id=? FOR UPDATE", [plan.importId, orgId]);
      const s = parse(imp.summary_json);
      const still = new Set((s.aside || []).map(keyOf));
      if (imp.reversed_at || rows.some(r => !still.has(keyOf(r)))) return null;   // a second press, or the import undone meanwhile
      const made = [], PEOPLE = require("../core/importPeople"), keeps = imp.keeps_people != null;   // FIX-95: an import from before it keeps its older way whole
      if (keeps) await PEOPLE.snapshot(query, orgId, plan.importId, rows.map(r => r.fix.donorId));   // the stage and roles these gifts may change
      for (const r of rows) {
        const g = await recordGift({ orgId, donorId: r.fix.donorId, amount: r.cents / 100, date: r.fix.date, type: "cash", importId: plan.importId,
          history: true, today, applyInstallment: s.countsPledges, actorId: who.id, actorName: who.name, door: "import_fix",
          notes: `From line ${r.line}${r.sheet ? ` of ${r.sheet}` : ""}; the file's date "${r.fix.from}" read as ${r.fix.date}.` });
        if (!g || !g.gift) throw new Error("set-aside fix: the gift was not written");
        made.push({ sheet: r.sheet, line: r.line, who: r.who, cents: r.cents, reason: r.reason, from: r.fix.from, date: r.fix.date, donorId: r.fix.donorId, giftId: g.gift.id, batchId, by: who.name });
      }
      if (keeps) await PEOPLE.gaveDonorRole(run, orgId, plan.importId);
      const fixedKeys = new Set(made.map(keyOf));
      s.fixedAside = [...(s.fixedAside || []), ...made.map(m => ({ ...m, aside: (s.aside || []).find(a => keyOf(a) === keyOf(m)) }))];
      s.aside = (s.aside || []).filter(a => !fixedKeys.has(keyOf(a)));
      await moveOnReceipt(s, made, 1);
      const c = heldCents(made);
      await run(`UPDATE imports SET gifts_created = gifts_created + ?, rows_set_aside = rows_set_aside - ?, dollars_created = dollars_created + ?, summary_json = ?
                  WHERE id=? AND org_id=?`, [made.length, made.length, c / 100, JSON.stringify(s), plan.importId, orgId]);
      return { made, cents: c };
    });
    if (!out) return res.status(409).json({ error: "already", sentence: "Those rows were already fixed, so nothing was written again." });
    const donors = [...new Set(out.made.map(m => m.donorId))];
    await require("../effects/afterChange").afterChange(orgId, donors, { door: "sheet_import", history: true }).catch(e => console.error("[set-aside fix] after change:", e.message));
    if (req.audit) req.audit.summary(`Fixed ${out.made.length} set-aside ${out.made.length === 1 ? "row" : "rows"} of an import`, { count: out.made.length });
    res.status(201).json({ batchId, fixed: out.made.length, cents: out.cents, gifts: out.made.map(m => ({ giftId: m.giftId, line: m.line, date: m.date })),
      sentence: `${out.made.length} set-aside ${out.made.length === 1 ? "row is" : "rows are"} now ${out.made.length === 1 ? "a gift" : "gifts"} (${money.formatCents(out.cents)}), and the import's receipt says so.` });
  }));

  app.post("/imports/:id/set-aside/unfix", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, batchId = String((req.body && req.body.batchId) || "");
    // FIX-272: what these gifts started is out first, as if they never came in (server/outreach/giftStarts.js); and again once they
    // are gone, for one that began in between.
    const [sum] = await query("SELECT summary_json FROM imports WHERE id=? AND org_id=?", [String(req.params.id), orgId]);
    const its = (sum && (parse(sum.summary_json).fixedAside || []).filter(m => m.batchId === batchId).map(m => m.giftId)) || [];
    const STARTS = require("../core/giftStarts"), takeOut = async () => { if (its.length) await STARTS.takeOut({ query, run }, orgId, its, actor(req)); };
    await takeOut();
    const out = await require("../../db").withTransaction(async (client) => {
      const [imp] = await query("SELECT id, summary_json FROM imports WHERE id=? AND org_id=? FOR UPDATE", [String(req.params.id), orgId]);
      if (!imp) return null;
      const s = parse(imp.summary_json);
      const back = (s.fixedAside || []).filter(m => m.batchId === batchId);
      if (!back.length) return { none: true };
      const ids = back.map(m => m.giftId);
      const x = (sql, args) => client.query(sql, args);
      // the import's own Undo's deletes (server/imports/undo.js), for these gifts only
      const GONE = require("../core/giftsGone"), pledges = await GONE.paidFor(query, orgId, ids);
      await GONE.letGo(x, orgId, ids);   // FIX-269: a pledge one of them finished points at it
      await x("UPDATE pledge_installments SET paid_gift_id=NULL, paid_at=NULL WHERE org_id=$1 AND paid_gift_id = ANY($2::text[])", [orgId, ids]);
      await x("DELETE FROM thank_you_drafts WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, ids]);
      await x("DELETE FROM fin_transactions WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, ids]);
      await x("DELETE FROM interactions WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, ids]);
      await x("UPDATE receipts SET gift_id=NULL WHERE org_id=$1 AND gift_id = ANY($2::text[]) AND voided_at IS NOT NULL", [orgId, ids]);
      const gone = (await x("DELETE FROM gifts WHERE org_id=$1 AND import_id=$2 AND id = ANY($3::text[]) RETURNING id", [orgId, imp.id, ids])).rows.length;
      s.fixedAside = (s.fixedAside || []).filter(m => m.batchId !== batchId);
      s.aside = [...(s.aside || []), ...back.map(m => m.aside || { sheet: m.sheet, line: m.line, who: m.who, cents: m.cents, reason: m.reason, unreadableDate: m.from })];
      await moveOnReceipt(s, back, -1);
      const c = heldCents(back);
      await x(`UPDATE imports SET gifts_created = gifts_created - $1, rows_set_aside = rows_set_aside + $1, dollars_created = dollars_created - $2, summary_json = $3
                WHERE id=$4 AND org_id=$5`, [back.length, c / 100, JSON.stringify(s), imp.id, orgId]);
      return { back, gone, cents: c, pledges };
    });
    if (!out) return res.status(404).json({ error: "not_found", sentence: "That import isn't one of this organization's." });
    if (out.none) return res.status(404).json({ error: "nothing_to_undo", sentence: "Nothing to undo." });
    await takeOut();
    if (out.pledges.length) {   // FIX-269: what they paid is owed again, and no reminder goes for 7 days
      await require("../core/giftsGone").afterGone({ query, run, recalcPledgePayment }, orgId, { pledges: out.pledges });
      await require("../core/pledgePaid").rule().waitAWeek(run, orgId, { ids: out.pledges });
    }
    const donors = [...new Set(out.back.map(m => m.donorId))];
    await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, donors);
    await require("../effects/afterChange").afterChange(orgId, donors, { door: "sheet_import", history: true }).catch(e => console.error("[set-aside unfix] after change:", e.message));
    res.json({ undone: out.back.length, sentence: `Undone. ${out.back.length} ${out.back.length === 1 ? "row is" : "rows are"} set aside again (${money.formatCents(out.cents)}).` });
  }));
}

// FIX-269: "Two gifts" on a row this import set aside: the import's receipt moves it from set aside to gifts, as a fixed row does.
// A spreadsheet import lists its rows. A workbook or a mapped file keeps counts, by reason. `late`: a recent gift, asked about after the
// file was saved, was counted as a gift then, so nothing moves.
async function answered({ query, run }, { orgId, importId, existingGiftId, cents, giftId, late }) {
  const [imp] = await query("SELECT summary_json, reversed_at, shape, rows_set_aside FROM imports WHERE id=? AND org_id=? FOR UPDATE", [importId, orgId]);
  if (late || !imp || imp.reversed_at || !(Number(imp.rows_set_aside) > 0)) return;
  const s = parse(imp.summary_json);
  if ((s.answeredTwo || []).includes(giftId)) return;
  if (imp.shape === "sheet") {
    const at = (s.aside || []).findIndex(a => a.sameGift && a.sameGift.giftId === existingGiftId && a.cents === cents);
    if (at < 0 && (s.aside || []).length < 500) return;   // its list stops at 500 rows; its counts don't
    await moveOnReceipt(s, at < 0 ? [{ cents, reason: "Looks like the same gift" }] : s.aside.splice(at, 1), 1);
  } else {
    const add = (o, k, by) => { if (o && o[k] != null) o[k] = Math.round((Number(o[k]) + by) * 100) / 100; }, d = cents / 100;
    const R = s.reconciliation, why = R && R.skippedReasons && R.skippedReasons.same_gift_asked;
    if (R) {
      if (!why || !(Number(why.rows) > 0)) return;
      add(why, "rows", -1); add(why, "dollars", -d); if (!why.rows) delete R.skippedReasons.same_gift_asked;
      add(R.rows, "skipped", -1); add(R.rows, "created", 1); add(R.dollars, "skipped", -d); add(R.dollars, "created", d);
    }
    add(s, "rowsSetAside", -1); add(s, "giftsCreated", 1); add(s, "dollarsSetAside", -d); add(s, "dollarsCreated", d);
    add(s.written, "gifts", 1); add(s.written, "cash", d);
  }
  s.answeredTwo = [...(s.answeredTwo || []), giftId];
  await run("UPDATE imports SET gifts_created = gifts_created + 1, rows_set_aside = rows_set_aside - 1, dollars_created = dollars_created + ?, summary_json = ? WHERE id=? AND org_id=?", [cents / 100, JSON.stringify(s), importId, orgId]);
}

module.exports = { answered, mount, fixesFor, looseDay, digitsFixed };
