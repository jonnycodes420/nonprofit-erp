// server/give/sources.js — Connections, the register (POS) and giving sources: connect, test, sync, the duplicates questions and recurring found in a source.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, classifySourceError, ingestPosSale, orgTime, orgToday, orgTz,
  processGivingSources, query, recordGift, requireAdmin, requireAuth, run, sourceAdapters, sourceConfig,
  sourceErrorSentence, sweepMissedRecurring, sweepQuietConnections, syncSource, testMode, wrap,
  previewSource, publicAppUrl,
} = ctx;
const DK = require("./demoKeys"), MC = require("../orgs/mayConnect");   // FIX-254: a demo connects no outside company
const FIRST_READ = require("../connections/firstRead");   // SQUARE-1

// BUILD-95 §5A — the answers an organisation gave a source, as a plain object.
// Never null: an adapter reads `config.locationIds` without guarding, and a
// null here would be the difference between "import nothing" and a crash.
// What a client may put in a source's config, and nothing else. An unknown
// key is DROPPED rather than stored: this object is read by an adapter that
// decides whether somebody's money becomes a gift, and it is not a place for
// a request body to put whatever it likes.
function normalizeSourceConfig(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const out = {};
  if (Array.isArray(c.locationIds)) {
    out.locationIds = c.locationIds.map(x => String(x).trim()).filter(Boolean).slice(0, 50);
  }
  if (c.onlyNoteContains !== undefined) {
    out.onlyNoteContains = String(c.onlyNoteContains || "").trim().slice(0, 120);
  }
  return out;
}
let app = routers.r1;

// The history. Newest first, read only.

// ---- BUILD-89S 89a - GIVING SOURCE ROUTES --------------------------------
//
// Every one of these is a READ or a local write. Nothing here can send money,
// and nothing here can write to a provider: the adapters only ever receive the
// read-only http handle, and that handle refuses a non-GET.
//
// Route ORDER matters (CLAUDE.md): the literal paths are declared before any
// "/giving-sources/:id" so Express never resolves "providers" as an id.

// What an org CAN connect, and what Steward would need from them. Read-only,
// no credentials involved, so plain requireAuth.
app.get("/giving-sources/providers", requireAuth, wrap(async (req, res) => {
  const { PROVIDERS } = await import("../../shared/givingSources.js");
  const { credentialsConfigured, credentialKeyProblem } = await import("../../shared/secretBox.js");
  const { isLive } = await import("../../shared/connectionsLive.js");   // BOOKS-1 item 4
  const demoSays = await DK.demoSentences(query, req.user.orgId, Object.values(PROVIDERS));   // FIX-254
  res.json({
    // A provider is offered only when an adapter for it actually exists and
    // loads. An advertised connection that does not work is worse than an
    // absent one - the whole build is an answer to "do we have to switch".
    providers: Object.values(PROVIDERS).map(p => ({
      key: p.key, label: p.label, mode: p.mode, recurring: p.recurring,
      credentialFields: p.credentialFields, help: p.help, delay: p.delay || null,
      // BUILD-92 B2 — the numbered steps and the "this can take a day" note
      // come from the registry so the panel quotes ONE description of another
      // company's screens. Both are optional; a provider without them falls
      // back to `help`.
      steps: p.steps || null, waitNote: p.waitNote || null,
      demoSentence: demoSays[p.key] || null,   // FIX-254: said before a key is asked for
      available: p.mode === "file" ? true : isLive(p.key) && sourceAdapters.adapterAvailable(p.key),
    })),
    // The one honest reason a connect button can be unavailable for every
    // provider at once. 89f turns this into a sentence for an administrator.
    credentialsReady: credentialsConfigured(),
    credentialsProblem: credentialKeyProblem(),
  });
}));

// "Where giving comes in." One row per source, with the sentence 89f renders.
// ═══════════════════════════════════════════════════════════════════════════
//  INT-POS · THE REGISTER
// ═══════════════════════════════════════════════════════════════════════════
//
// Steward never takes the payment. The point of sale keeps the money; Steward
// reads it, and the only question it has to get right is what each line WAS.
// shared/posItems.js holds that judgement and server.js's ingestPosSale is the
// one way a sale reaches the database. These routes are the screen over both.

// The item mapping: what the organisation says each thing on the till is.
// Unmapped items are counted rather than hidden, because "twelve items nobody
// has classified" is the sentence that gets somebody to spend four minutes on
// this screen, and an empty list is the sentence that does not.
app.get("/pos/mapping", requireAuth, wrap(async (req, res) => {
  const POS = await import("../../shared/posItems.js");
  const orgId = req.user.orgId;
  const rows = await query(
    `SELECT id, source_id, item_key, item_name, item_class, event_id FROM pos_item_mappings
      WHERE org_id=? ORDER BY item_name`, [orgId]);
  // Every item the register has actually sold, from the sales themselves — so
  // the screen lists what this organisation really sells rather than a
  // catalogue somebody has to type.
  const seen = await query(
    `SELECT DISTINCT lower(btrim(l->>'name')) AS item_key, (l->>'name') AS item_name,
            COUNT(*)::int AS times, SUM((l->>'amountCents')::bigint)::bigint AS cents
       FROM pos_sales s, jsonb_array_elements(s.lines) l
      WHERE s.org_id=? AND btrim(coalesce(l->>'name','')) <> ''
      GROUP BY 1,2 ORDER BY cents DESC LIMIT 200`, [orgId]);
  const mapped = new Map(rows.map(r => [r.item_key, r]));
  const items = seen.map(x => ({
    itemKey: x.item_key, itemName: x.item_name,
    times: Number(x.times), cents: Number(x.cents),
    class: mapped.get(x.item_key)?.item_class || POS.DEFAULT_CLASS,
    eventId: mapped.get(x.item_key)?.event_id || null,
    mapped: mapped.has(x.item_key),
  }));
  const events = await query(
    `SELECT id, name, date::text AS date FROM events WHERE org_id=? AND status <> 'cancelled' AND archived_at IS NULL
      ORDER BY date DESC NULLS LAST LIMIT 50`, [orgId]);
  res.json({
    items, events, classes: POS.CLASS_META, unmapped: items.filter(i => !i.mapped).length,
    definition: "Everything the register has sold, and what your organization says each one is. Anything nobody has said about is counted as revenue and never as a gift.",
  });
}));

app.put("/pos/mapping", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const POS = await import("../../shared/posItems.js");
  const orgId = req.user.orgId;
  const list = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!list.length) return res.status(400).json({ error: "nothing_to_save" });
  let saved = 0;
  for (const it of list.slice(0, 500)) {
    const key = POS.itemKey(it.itemName || it.itemKey);
    if (!key || !POS.isValidClass(it.class)) continue;
    // An event id is honoured only if it is THIS org's event. An id off a
    // request body is never trusted to be one.
    let eventId = null;
    if (it.class === POS.CLASS_EVENT && it.eventId) {
      const [e] = await query("SELECT id FROM events WHERE id=? AND org_id=?", [it.eventId, orgId]);
      eventId = e ? e.id : null;
    }
    await run(
      `INSERT INTO pos_item_mappings (id,org_id,source_id,item_key,item_name,item_class,event_id,created_by,created_by_name)
       VALUES (?,?,NULL,?,?,?,?,?,?)
       ON CONFLICT (org_id, COALESCE(source_id,''), item_key)
       DO UPDATE SET item_class=EXCLUDED.item_class, event_id=EXCLUDED.event_id,
                     item_name=EXCLUDED.item_name, updated_at=NOW()`,
      [newId("pim"), orgId, key, String(it.itemName || key).slice(0, 200),
       it.class, eventId, actor(req).id, actor(req).name]);
    saved++;
  }
  res.json({ ok: true, saved,
    sentence: "Saved. It applies from the next time Steward reads the register; sales already read keep what they were counted as until they are read again." });
}));

// One sale, through the one path. This is what the register's sync calls, and
// what the demo seed and the suite call: there is no second way in.
app.post("/pos/sales", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const out = await ingestPosSale(req.user.orgId, req.body?.sale || {}, {
    sourceId: req.body?.sourceId || null, actorId: actor(req).id, actorName: actor(req).name,
    today: req.body?.today || null });
  if (!out.ok) return res.status(400).json(out);
  res.json(out);
}));

// ── THE SIGNAL THIS BUILD EXISTS FOR ───────────────────────────────────────
// "Buys or attends, has never given." A person who spends $200 a year at the
// gala and has never made a donation is invisible to a CRM that stores only
// gifts, and they are the most askable person in the file.
app.get("/pos/buys-never-given", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT d.id, d.name, d.email, d.person_types,
            COUNT(s.id)::int AS visits,
            SUM(s.total_cents)::bigint AS spent_cents,
            MIN(s.occurred_on) AS first_seen, MAX(s.occurred_on) AS last_seen
       FROM pos_sales s JOIN donors d ON d.id = s.person_id AND d.org_id = s.org_id
      WHERE s.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
        AND COALESCE(d.total_giving,0) = 0
      GROUP BY d.id, d.name, d.email, d.person_types
      ORDER BY spent_cents DESC LIMIT 200`, [req.user.orgId]);
  const totalCents = rows.reduce((t, r) => t + Number(r.spent_cents || 0), 0);
  res.json({
    rows: rows.map(r => ({ id: r.id, name: r.name, email: r.email || null,
      visits: Number(r.visits), spentCents: Number(r.spent_cents || 0),
      firstSeen: r.first_seen, lastSeen: r.last_seen })),
    count: rows.length, totalCents,
    definition: "People who have bought something or come to something and have never given. Their spending is not giving and is not counted as any part of it; this is a list of people worth asking.",
  });
}));

// Attendance drift: somebody who came regularly and stopped. Same engine and
// the same wording as giving drift, LABELLED as attendance, and it never feeds
// giving drift, LYBUNT or SYBUNT — a person who stopped buying coffee has not
// stopped giving, and letting one stand for the other is how a retention
// figure quietly becomes fiction.
app.get("/pos/attendance-drift", requireAuth, wrap(async (req, res) => {
  const POS = await import("../../shared/posItems.js");
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                       // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT s.person_id, d.name, array_agg(s.occurred_on ORDER BY s.occurred_on) AS visits
       FROM pos_sales s JOIN donors d ON d.id = s.person_id AND d.org_id = s.org_id
      WHERE s.org_id=? AND d.deleted_at IS NULL AND d.deceased IS NOT TRUE
      GROUP BY s.person_id, d.name`, [orgId]);
  const drifting = [];
  for (const r of rows) {
    const a = POS.attendanceDrift(r.visits, today);
    if (a.state === "drifting") drifting.push({ donorId: r.person_id, donorName: r.name, ...a });
  }
  drifting.sort((a, b) => b.visits - a.visits);
  res.json({ rows: drifting, count: drifting.length, today,
    definition: "People who came on a rhythm of their own and have stopped. This is attendance, not giving: it never changes a drift badge, a LYBUNT list or a retention figure." });
}));

// Register sales on an event's own report, footing to the POS rows.
app.get("/pos/event/:id/revenue", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [e] = await query("SELECT id, name FROM events WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!e) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT id, occurred_on, buyer_name, location_name, event_cents, other_cents, gift_cents, lines
       FROM pos_sales WHERE org_id=? AND event_id=? ORDER BY occurred_on, id`, [orgId, e.id]);
  const eventCents = rows.reduce((t, r) => t + Number(r.event_cents || 0), 0);
  const giftCents = rows.reduce((t, r) => t + Number(r.gift_cents || 0), 0);
  res.json({
    eventId: e.id, eventName: e.name, sales: rows.length,
    eventRevenueCents: eventCents, giftsAtRegisterCents: giftCents,
    rows: rows.map(r => ({ id: r.id, on: r.occurred_on, who: r.buyer_name, where: r.location_name,
      eventCents: Number(r.event_cents || 0), giftCents: Number(r.gift_cents || 0),
      lines: (typeof r.lines === "string" ? JSON.parse(r.lines || "[]") : r.lines) || [] })),
    definition: "What the register took at this event. Tickets, raffle, auction, the bar and merchandise are EVENT REVENUE and are never gifts; anything mapped as a donation is a gift on the giver's own record and is shown separately here.",
  });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  INT-1 · CONNECTIONS — ONE PLACE THAT SAYS WHETHER THE MONEY IS ARRIVING
// ═══════════════════════════════════════════════════════════════════════════
//
// The org's own Stripe, every API source it has connected, and the statements
// somebody drops in, on ONE screen, each with the same four things: is it
// healthy, when did it last work, what came through it in thirty days, and
// does the money match. The judgement is shared/connections.js; this route
// only fetches rows and hands them over, so the sentence on the screen and the
// sentence in an email are the same computation.
//
// EVERY NUMBER OPENS. `gifts30` and `dollars30` are counted from the gift rows
// themselves, and `/connections/:id/gifts` returns exactly those rows, which is
// what makes the figure checkable rather than asserted.
app.get("/connections", requireAuth, wrap(async (req, res) => {
  res.json(await require("../connections/honest").connectionsFor({ query, orgTz, orgToday, orgTime }, req.user.orgId));
}));
// HONEST-1 item 4: "Not available yet. Tell us you need it." records the ask for /ops.
require("../connections/asks").mount(app, { query, run, wrap, requireAuth, checkWriteAccess, actor });
require("../connections/checkNow").mount(app, { query, run, wrap, requireAuth, requireAdmin, checkWriteAccess, orgTz, orgToday, orgTime });   // HONEST-9 item 3
require("../connections/firstConnection").mount(app, { query, wrap, requireAuth, actor, stripeChargesEnabled: (...a) => ctx.stripeChargesEnabled(...a) });   // FIX-74 item 5

// The rows behind one card's figure. EVERY NUMBER OPENS: this is what makes
// "14 gifts, $2,300" a figure somebody can check rather than one they have to
// believe.
app.get("/connections/:id/gifts", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                       // ORG_TZ_SEAM_OK
  const since = orgTime.addDays(today, -30);
  const CG = require("../../shared/numbers/connectionGifts");   // MONEY-5 item 1: the one rule the card counts by
  if (req.params.id !== CG.OWN) {
    const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
    if (!s) return res.status(404).json({ error: "Not found" });
  }
  res.json(await CG.connectionGiftRows(query, orgId, req.params.id, since));
}));

// FIX-93 item 4: and the ones the card leaves out, for people deleted since. Stripe's card is two halves, so its line is both.
app.get("/connections/:id/removed-gifts", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId, CG = require("../../shared/numbers/connectionGifts"), ids = CG.cardSources(await query("SELECT id, provider FROM giving_sources WHERE org_id=?", [orgId]), req.params.id);
  if (!ids.length) return res.status(404).json({ error: "Not found" });
  res.json(await CG.removedGiftRows(query, orgId, ids));
}));

// FIX-113: and the payments a card says it is waiting for, with the ones that never came in.
app.get("/connections/:id/waiting", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId, W = require("../connections/waiting");
  const all = await query("SELECT id, provider, status, config FROM giving_sources WHERE org_id=?", [orgId]);
  const mine = req.params.id === "own_stripe" ? all.filter(s => s.provider === "stripe" && s.status !== "disconnected") : all.filter(s => s.id === req.params.id);
  if (!mine.length) return res.status(404).json({ error: "Not found" });
  res.json(await W.listOf(query, orgId, mine));
}));

// FIX-9 Part A.5 — the SALES behind a register's figure. Every number opens,
// and a POS card's number is its takings, so this is what opens.
app.get("/connections/:id/sales", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                       // ORG_TZ_SEAM_OK
  const since = orgTime.addDays(today, -30);
  const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT id, occurred_on, buyer_name, location_name, total_cents, gift_cents, event_cents, other_cents
       FROM pos_sales WHERE org_id=? AND source_id=? AND occurred_on >= ?
      ORDER BY occurred_on DESC, id DESC LIMIT 500`, [orgId, req.params.id, since]);
  const sum = k => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  res.json({
    rows: rows.map(r => ({ id: r.id, on: r.occurred_on, who: r.buyer_name, where: r.location_name,
      totalCents: Number(r.total_cents) || 0, giftCents: Number(r.gift_cents) || 0,
      eventCents: Number(r.event_cents) || 0, otherCents: Number(r.other_cents) || 0 })),
    count: rows.length, totalCents: sum("total_cents"), giftCents: sum("gift_cents"),
    eventCents: sum("event_cents"), otherCents: sum("other_cents"),
    definition: "Every sale the register took through this connection in the last thirty days. Only the lines your organization classified as a donation became gifts; the rest is revenue and is never on a giving receipt.",
  });
}));

// THE SYNC LOG — every check, in sentences. One row per check, read from the
// import rows the sync already writes (shape 'source'), so there is no second
// record of the same event to disagree with the first.
app.get("/connections/:id/log", requireAuth, wrap(async (req, res) => {
  const C = await import("../../shared/connections.js");
  const orgId = req.user.orgId;
  const [s] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "Not found" });
  const runs = await query(
    `SELECT id, committed_at, summary_json FROM imports
      WHERE org_id=? AND shape='source' AND summary_json->>'sourceId' = ?
      ORDER BY committed_at DESC LIMIT 50`, [orgId, s.id]);
  const lines = runs.map(r => {
    const x = typeof r.summary_json === "string" ? JSON.parse(r.summary_json || "{}") : (r.summary_json || {});
    return { id: r.id, atInstant: r.committed_at, ...C.syncLogLine({ at: r.committed_at, ok: true, rowsRead: x.rowsRead,
      giftsCreated: x.giftsCreated, centsCreated: x.centsCreated, duplicates: x.duplicates,
      dropped: x.dropped, duplicateQuestions: x.duplicateQuestions, reason: x.reason }),
      skipped: Object.entries(x.dropped || {}).map(([k, n]) => `${n} ${C.dropWords(k)}`),
      // CONNECT-2: and each row skipped for a problem with the row, by id.
      skippedRows: Array.isArray(x.skipped) ? x.skipped : [],
      notices: x.notices || [] };
  });
  // HONEST-1 item 5: THE HISTORY READS THE STATUS'S OWN TIMESTAMP. The card and the "Connects
  // directly" tile say "last successful check" from giving_sources.last_synced_at; this list read
  // only the runs in imports, so a check with no run row (a source synced before runs were kept,
  // or one seeded) showed "checked Nov 23" above "Steward has not checked this one yet".
  await require("../connections/history").withHistory(query, lines, s, C);   // HONEST-3: and the daily checks, with counts
  // The failure that is STILL standing goes at the top, because it is the one
  // thing on this screen somebody has to do something about.
  if (s.last_error) {
    lines.unshift({ id: "current", ...C.syncLogLine({ at: s.last_error_at || s.last_tried_at, ok: false, error: s.last_error }),
      skipped: [], notices: [] });
  }
  res.json({ lines, count: lines.length,
    definition: "Every time Steward checked this connection, newest first, in plain sentences. What came in, what was skipped and why, and what failed." });
}));

// FIX-34 Y · THE ONE OBVIOUS FUND. An org with exactly one unrestricted,
// non-sample fund (General Operating, as a rule) has one obvious place for a
// source's gifts; with two or more it is the person's choice, never a guess.
async function soleGeneralFundId(orgId) {
  const rows = await query(
    `SELECT id FROM fin_funds WHERE org_id=? AND COALESCE(restricted,false)=false AND COALESCE(is_sample,false)=false`, [orgId]);
  return rows.length === 1 ? rows[0].id : null;
}
// FIX-34 Y · ONE CONNECTION, ONE STATUS. A giving source is connected when its
// row is not disconnected. The Connections card and the "Connects directly"
// tile both read THIS, so the two can never disagree about one row.
const { sourceIsConnected } = require("../connections/cards");   // HONEST-1: moved with the cards

app.get("/giving-sources", requireAuth, wrap(async (req, res) => {
  const { sourceLabel } = await import("../../shared/givingSources.js");
  const C = await import("../../shared/connections.js");
  const orgRow = await query(`SELECT other_giving_sources FROM orgs WHERE id = ?`, [req.user.orgId]);
  // CONNECT-2 · WHAT THE LAST CHECK FOUND, one sentence from the same run row
  // the sync log reads, plus the rows it skipped and why.
  const lastRuns = new Map((await query(
    `SELECT i.id, i.committed_at, i.summary_json FROM imports i
       JOIN giving_sources s ON s.last_run_id = i.id AND s.org_id = i.org_id
      WHERE i.org_id = ?`, [req.user.orgId])).map(r => [r.id, r]));
  const lastRunOf = id => {
    const r = id && lastRuns.get(id);
    if (!r) return null;
    const x = typeof r.summary_json === "string" ? JSON.parse(r.summary_json || "{}") : (r.summary_json || {});
    return { at: r.committed_at, giftsCreated: Number(x.giftsCreated) || 0, centsCreated: Number(x.centsCreated) || 0,
      feeCents: Number(x.feeCents) || 0, duplicates: Number(x.duplicates) || 0,
      duplicateQuestions: Number(x.duplicateQuestions) || 0,
      sentence: C.syncLogLine({ at: r.committed_at, ok: true, rowsRead: x.rowsRead, giftsCreated: x.giftsCreated,
        centsCreated: x.centsCreated, duplicates: x.duplicates, dropped: x.dropped,
        duplicateQuestions: x.duplicateQuestions, reason: x.reason }).sentence,
      skipped: Array.isArray(x.skipped) ? x.skipped.slice(0, 25) : [] };
  };
  // CONNECT-2 · "ASK ME EACH TIME" IS A REAL CHOICE. A source set to ask
  // leaves each gift without a fund, and this is the list that asks: every
  // gift from it still without one, newest first, to choose on the card.
  const askRows = await query(
    `SELECT g.id, g.giving_source_id, g.external_id, g.date::text AS date, ROUND(g.amount::numeric*100)::bigint AS cents,
            ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gifts g JOIN giving_sources s ON s.id = g.giving_source_id AND s.org_id = g.org_id
       LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND s.default_fund_id IS NULL AND s.status <> 'disconnected'
        AND g.fund_id IS NULL AND g.amount > 0
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 200`, [req.user.orgId]);
  const askBySource = new Map();
  for (const g of askRows) {
    if (!askBySource.has(g.giving_source_id)) askBySource.set(g.giving_source_id, []);
    const list = askBySource.get(g.giving_source_id);
    if (list.length < 25) list.push({ giftId: g.id, externalId: String(g.external_id || "").replace(/^[a-z]+(-[a-f0-9]+)?:/, ""),
      date: String(g.date).slice(0, 10), cents: Number(g.cents) || 0, donorName: g.donor_name || null });
  }
  const rows = await query(
    `SELECT s.*, f.name AS fund_name,
            (SELECT COUNT(*) FROM gifts g
              WHERE g.org_id = s.org_id AND g.giving_source_id = s.id
                AND g.date >= TO_CHAR(NOW() - INTERVAL '7 days', 'YYYY-MM-DD')) AS gifts_this_week,
            (SELECT COUNT(*) FROM gifts g
              WHERE g.org_id = s.org_id AND g.giving_source_id = s.id) AS gifts_total
       FROM giving_sources s
       LEFT JOIN fin_funds f ON f.id = s.default_fund_id AND f.org_id = s.org_id
      WHERE s.org_id = ? ORDER BY s.created_at ASC`, [req.user.orgId]);
  const WAITING = require("../connections/waiting"), waiting = await WAITING.rowsOf(query, req.user.orgId, rows);
  const waits = r => (w => (w.found ? { count: w.found, cents: w.foundCents, sentence: w.foundWords } : null))(WAITING.waitWords(waiting.filter(x => x.sourceId === r.id), r.display_name));
  const weekWhy = await require("../connections/weekWhy").weekWhys(query, req.user.orgId, rows);   // HONEST-3 item 3
  res.json({
    sources: rows.map(r => ({
      id: r.id, provider: r.provider, providerLabel: sourceLabel(r), weekWhy: weekWhy[r.id] || null,
      displayName: r.display_name, status: r.status, connected: sourceIsConnected(r),
      defaultFundId: r.default_fund_id, defaultFundName: r.fund_name || null,
      sitsOnTopOf: r.sits_on_top_of || null,
      lastSyncedAt: r.last_synced_at, lastError: r.last_error, lastErrorAt: r.last_error_at,
      // BUILD-92 A2 — ONE error per source (the sentence), with the provider's
      // own facts beside it, and the moment Steward last TRIED. `last_tried_at`
      // is stamped on every attempt, so a source that failed on its first
      // check can no longer read "never checked" next to an error - which is
      // the screen telling a person two contradictory things at once.
      lastErrorStatus: r.last_error_status === null || r.last_error_status === undefined ? null : Number(r.last_error_status),
      lastErrorProviderCode: r.last_error_provider_code || null,
      lastTriedAt: r.last_tried_at || r.last_error_at || r.last_synced_at || null,
      lastRunId: r.last_run_id,
      giftsThisWeek: Number(r.gifts_this_week) || 0, giftsTotal: Number(r.gifts_total) || 0,
      // Never "live", never "real time": Steward checks every six hours and a
      // provider can publish hours late. The screen says when it last looked.
      everChecked: !!(r.last_tried_at || r.last_error_at || r.last_synced_at),
      // Deliberately never the credential, and never a prefix of it.
      hasCredentials: !!r.credentials_sealed,
      lastRun: lastRunOf(r.last_run_id),
      // SQUARE-1: some of its history has not been read, and whether somebody already pressed Import.
      firstRead: (f => ({ needed: f.needed, importing: f.approved }))(FIRST_READ.firstReadOf(r)),
      found: waits(r),   // FIX-113: payments a look back found, waiting for Import
      needsFund: r.default_fund_id ? [] : (askBySource.get(r.id) || []),
    })),
    // BUILD-92 B2 — what this organisation told us it also uses. No adapter,
    // no credential, no claim: a name, so the page can say it back and the
    // product knows what it keeps being asked for.
    otherSources: readOtherSources(orgRow[0] && orgRow[0].other_giving_sources),
    // FIX-34 Y · THE FUNDS THE "GIFTS GO TO" PICKER OFFERS, from the same
    // answer as the sources. The picker read `r.funds` off /finance/funds,
    // which answers with a bare array, so it offered no fund at all.
    funds: (await query(`SELECT id, name, restricted, retired_at FROM fin_funds f WHERE org_id=? AND COALESCE(is_sample,false)=false
                            AND (retired_at IS NULL OR EXISTS (SELECT 1 FROM giving_sources s WHERE s.org_id = f.org_id AND s.default_fund_id = f.id))
                          ORDER BY restricted ASC, name ASC`, [req.user.orgId]))
      .map(f => ({ id: f.id, name: f.name, restricted: f.restricted === true, retired_at: f.retired_at })),   // FIX-170: a source's own fund stays on its list
    obviousFundId: await soleGeneralFundId(req.user.orgId),
  });
}));

// BUILD-92 A2 — ONE credential-cleaning rule, at the door, for every provider.
// A key copied out of a browser or a password manager arrives with a trailing
// newline or a leading space more often than not, and a secret with a newline
// on the end is a secret the provider refuses - which then reads as a wrong
// key and sends a person back to re-copy something that was already correct.
// Trimmed BEFORE it is tested and BEFORE it is sealed, so what Steward stores
// is exactly what it proved works. Only the outer whitespace goes; nothing
// inside a credential is touched.
function trimCredentials(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

// The ONE provider-test path. `/giving-sources/test` (the Test button) and
// `POST /giving-sources` (connect) both run THIS - a second implementation is
// a second set of rules about what "it works" means.
// Returns { ok, count, totalCents, message } or { ok:false, kind, status,
// providerCode, message } - never throws for a provider-side failure.
async function runSourceCredentialTest(provider, credentials, orgId, config) {
  const { PROVIDERS } = await import("../../shared/givingSources.js");
  const spec = PROVIDERS[provider];
  const adapter = sourceAdapters.getAdapter(provider);
  if (!adapter) return { ok: false, kind: "NO_ADAPTER", status: null, providerCode: null,
                         message: `Steward does not read ${spec?.label || provider} automatically yet.` };
  const org = await orgTz(orgId);
  const today = orgToday(org);                          // ORG_TZ_SEAM_OK
  const http = sourceAdapters.readOnlyHttp(provider);
  try {
    // BUILD-95 §5A — the Test button has to tell Square's truth in BOTH
    // directions: the token works, AND nothing is being imported yet because
    // nobody has said which locations are giving.
    const out = await adapter.testCredentials({ credentials, http, today, timezone: org.timezone, config: config || {} });
    return { ok: !!out?.ok, kind: "ok", status: null, providerCode: null,
             count: out?.count || 0, totalCents: out?.totalCents || 0,
             message: out?.message || null, requests: http.requests.length };
  } catch (e) {
    const { kind, status, providerCode } = classifySourceError(e);
    return { ok: false, kind, status, providerCode,
             message: sourceErrorSentence(e, { provider, display_name: spec?.label || provider }),
             requests: http.requests.length };
  }
}

// Whether connect should TALK to the provider before it saves.
//
// In production this is always true: refusing a credential the provider has
// already rejected is the whole point of item 3. The one carve-out is a TEST
// boot that has not been handed a local seam for this provider - there the
// only thing on the other end of the wire is the real provider, and a suite
// must never reach for one. A test boot that DOES set the provider's base
// (tests/build92-source-errors.test.js boots a child server that way) verifies
// exactly as production does, which is how the refusal is proven at all.
const PROVIDER_BASE_ENV = {
  paypal: ["PAYPAL_API_BASE"],
  zeffy: ["ZEFFY_API_BASE"],
  stripe: ["STRIPE_SOURCE_API_BASE", "STRIPE_API_BASE"],
  givebutter: ["GIVEBUTTER_API_BASE"],
  square: ["SQUARE_API_BASE"],
};
function verifyBeforeSaving(provider) {
  if (!process.env.TEST_MODE) return true;
  return (PROVIDER_BASE_ENV[provider] || []).some(k => !!process.env[k]);
}

// ── BUILD-92 A3 — THE QUESTIONS, AND THEIR TWO ANSWERS ─────────────────────
// Declared above "/giving-sources/:id" so Express never resolves "duplicates"
// as a source id - the same rule "providers" already lives by.
//
// A question is ONE LINE. It exists because Steward refused to guess, and it
// stays until a human answers it. Nothing here writes money by itself.
// CONNECT-5: asked by a source, a file or the giving pages; the list and both answers are server/connections/sameGiftAnswers.js.
const SAME_GIFT = require("../connections/sameGiftAnswers");
app.get("/giving-sources/duplicates", requireAuth, wrap(async (req, res) => {
  res.json({ questions: await SAME_GIFT.listQuestions(query, req.user.orgId,
    await query("SELECT id, display_name, provider FROM giving_sources WHERE org_id=?", [req.user.orgId])) });
}));
const answerQuestion = how => wrap(async (req, res) => {
  const out = await SAME_GIFT.answer(ctx, { orgId: req.user.orgId, id: req.params.id, how, who: actor(req) });
  res.status(out.status).json(out.body);
});
// "Match them all" on the list a card shows: the same answer, for every one that is listed.
const matchOf = (s, m) => {
  const keys = v => (Array.isArray(v) ? v : []).slice(0, 5000).map(k => String(k).slice(0, 300)).filter(k => k.startsWith(`${s.provider}:`));
  return m && keys(m.keys).length ? { keys: keys(m.keys), two: keys(m.two) } : null;
};
// FIX-111: a company people connect themselves. Here, above every "/giving-sources/:id".
require("./customRoutes").mount(app, { query, run, wrap, requireAuth, requireAdmin, checkWriteAccess, actor, orgTz, orgToday, publicAppUrl, soleGeneralFundId });
app.post("/giving-sources/:id/match-all", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT id, provider FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const m = matchOf(s, { keys: req.body?.keys });
  if (!m) return res.status(400).json({ error: "nothing_chosen" });
  res.json({ ok: true, ...(await SAME_GIFT.matchAll(ctx, { orgId, sourceId: s.id, ...m, who: actor(req) })) });
}));
app.post("/giving-sources/duplicates/:id/same-gift", requireAuth, requireAdmin, checkWriteAccess, answerQuestion("same"));
app.post("/giving-sources/duplicates/:id/keep-both", requireAuth, requireAdmin, checkWriteAccess, answerQuestion("two"));

// The JSONB column answers as an array, a JSON string, or null depending on
// the driver and the row's age. One reader, so no caller has to know that.
function readOtherSources(raw) {
  if (Array.isArray(raw)) return raw.filter(v => typeof v === "string");
  if (typeof raw === "string") {
    try { const p = JSON.parse(raw); return Array.isArray(p) ? p.filter(v => typeof v === "string") : []; }
    catch { return []; }
  }
  return [];
}

// POST /giving-sources/other — record a source Steward cannot connect to.
// ADDITIVE AND DELIBERATELY SMALL: it stores a name and nothing else. The
// gifts themselves arrive through the ordinary statement import, which is why
// this route neither creates a giving_sources row nor promises a sync.
app.post("/giving-sources/other", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const name = String((req.body || {}).name || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) return res.status(400).json({ error: "name_required", message: "Type the name of the place gifts come in." });
  const orgRow = await query(`SELECT other_giving_sources FROM orgs WHERE id = ?`, [req.user.orgId]);
  const have = readOtherSources(orgRow[0] && orgRow[0].other_giving_sources);
  // Case-folded dedupe: "Donorbox" and "donorbox" are one answer, and the
  // list is capped so a stuck client cannot grow a column without bound.
  const next = have.some(v => v.toLowerCase() === name.toLowerCase()) ? have : [...have, name].slice(-25);
  await run(`UPDATE orgs SET other_giving_sources = ? WHERE id = ?`, [JSON.stringify(next), req.user.orgId]);
  console.log(`[giving-sources] org ${req.user.orgId} named another source: ${name}`);
  res.json({ ok: true, otherSources: next });
}));

// Test a key WITHOUT storing it: the last seven days, a count and a total.
// She sees her own numbers before anything is written, which is the only way
// to know a key works. Nothing is persisted on this path at all.
app.post("/giving-sources/test", requireAuth, requireAdmin, wrap(async (req, res) => {
  const { PROVIDERS } = await import("../../shared/givingSources.js");
  const provider = String(req.body?.provider || "");
  const spec = PROVIDERS[provider];
  if (!spec || spec.mode !== "api") return res.status(400).json({ error: "unknown_provider" });
  const adapter = sourceAdapters.getAdapter(provider);
  if (!adapter) return res.status(400).json({ error: "adapter_unavailable", message: `Steward does not read ${spec.label} automatically yet.` });
  const credentials = trimCredentials(req.body?.credentials || {});
  const missing = spec.credentialFields.filter(f => !String(credentials[f.name] || "").trim()).map(f => f.label);
  if (missing.length) return res.status(400).json({ error: "missing_credentials", message: `Still needed: ${missing.join(", ")}.` });
  if (!await DK.sameConnection(query, req.user.orgId, spec, credentials) && await MC.refuseDemo(query, req, res, spec.label)) return;   // FIX-254: before the key is tried
  const out = await runSourceCredentialTest(provider, credentials, req.user.orgId, normalizeSourceConfig(req.body?.config));
  res.json({ ok: !!out.ok, count: out.count || 0, totalCents: out.totalCents || 0,
             message: out.message || null, requests: out.requests || 0,
             // The same two facts the source row carries, so the Test button
             // and the saved row can never disagree about what happened.
             errorStatus: out.ok ? null : (out.status ?? null),
             errorProviderCode: out.ok ? null : (out.providerCode || null) });
}));

// Connect. THE ONE PLACE A PROVIDER CREDENTIAL ENTERS THE DATABASE.
//
// There is no plaintext path: seal() throws when no credential key is
// configured, and that throw becomes a 503 here with nothing written. A
// missing key means the feature is unavailable, never that it is available
// and insecure.
app.post("/giving-sources", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { PROVIDERS, providerLabel } = await import("../../shared/givingSources.js");
  const { sealBag, CredentialKeyMissing, CREDENTIAL_KEY_ENV } = await import("../../shared/secretBox.js");
  const orgId = req.user.orgId;
  const provider = String(req.body?.provider || "");
  const spec = PROVIDERS[provider];
  if (!spec) return res.status(400).json({ error: "unknown_provider" });

  const credentials = trimCredentials(req.body?.credentials || {});
  const missing = spec.credentialFields.filter(f => !String(credentials[f.name] || "").trim()).map(f => f.label);
  if (missing.length) return res.status(400).json({ error: "missing_credentials", message: `Still needed: ${missing.join(", ")}.` });

  // FIX-254: a demo starts no connection, and no key is tried first. A file is not a connection.
  const newKeyFor = spec.mode === "api" && await MC.isDemo(query, orgId) ? await DK.sameConnection(query, orgId, spec, credentials) : null;
  if (spec.mode === "api" && !newKeyFor && await MC.refuseDemo(query, req, res, spec.label)) return;

  // BUILD-92 A2 item 3 — ASK THE PROVIDER BEFORE STORING THE KEY.
  // A credential the provider has already refused must not be saved: it
  // becomes a source that sits on the Settings screen failing every six hours
  // while the person who pasted it believes they are connected.
  //   The refusal is narrow ON PURPOSE. Only an AUTHENTICATION verdict stops
  // the save, because only that one is certain and only that one is fixed by
  // pasting a different key. A PERMISSIONS-PENDING result SAVES - PayPal's
  // Transaction Search switch genuinely takes up to a day, and refusing there
  // would make the product impossible to set up. Unreachable, rate-limited and
  // unknown also save: a network blip is not a fact about the key.
  //   It runs through runSourceCredentialTest, the same path the Test button
  // uses. There is no second notion of "it works".
  if (spec.credentialFields.length && verifyBeforeSaving(provider)) {
    const check = await runSourceCredentialTest(provider, credentials, orgId, normalizeSourceConfig(req.body?.config));
    if (!check.ok && (check.kind === "auth" || check.kind === "PROVIDER_WRITE_REFUSED")) {
      return res.status(400).json({
        error: "credentials_refused",
        message: check.message,
        errorStatus: check.status ?? null,
        errorProviderCode: check.providerCode || null,
      });
    }
  }

  // A fund is honoured only if it is this org's. A refused fund never
  // silently becomes a different fund (recordGift's rule, applied at the door).
  let fundId = await require("../core/keptFund").keptFund(query, orgId, req.body?.defaultFundId || null);   // FIX-170
  if (fundId) {
    const [f] = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, orgId]);
    if (!f) return res.status(400).json({ error: "unknown_fund" });
  }
  // FIX-34 Y: with one obvious choice (the org's only unrestricted fund),
  // gifts from a new source go there instead of being a question each time.
  if (!fundId) fundId = await soleGeneralFundId(orgId);

  let sealed = null;
  if (spec.credentialFields.length) {
    try {
      sealed = sealBag(credentials, { aad: orgId });   // bound to this tenant
    } catch (e) {
      if (e instanceof CredentialKeyMissing || e.code === "CREDENTIAL_KEY_MISSING") {
        console.error(`[giving-source] ${CREDENTIAL_KEY_ENV} is not set, so no credential could be sealed`);
        return res.status(503).json({
          error: "credentials_unavailable",
          // FIX-10 D — the variable name is in the server log, not on her screen.
          message: "Steward cannot store a provider key safely on this server yet, so nothing was saved. We'll let you know when it can.",
        });
      }
      throw e;
    }
  }

  // FIX-254: a new key for the account a demo already reads. The row keeps its id, its name and everything it brought in.
  if (newKeyFor) {
    const kept = await query("UPDATE giving_sources SET credentials_sealed=?, last_error=NULL, last_error_at=NULL, updated_at=NOW() WHERE id=? AND org_id=? AND status <> 'disconnected' AND credentials_sealed=? RETURNING id",
      [sealed, newKeyFor.id, orgId, newKeyFor.credentials_sealed]);
    if (!kept.length) return res.status(409).json({ error: "changed", message: "That connection changed while this was being saved. Reload the page and look again." });
    return res.json({ id: newKeyFor.id, provider, displayName: newKeyFor.display_name, status: newKeyFor.status, reconnected: true, moment: null });
  }

  const displayName = String(req.body?.displayName || "").trim().slice(0, 60) || providerLabel(provider);

  // RECONNECTING RESUMES; IT DOES NOT START OVER. A provider this org has
  // disconnected before still owns the gifts Steward read through it, and the
  // recurring commitments those gifts taught it. Minting a SECOND row would
  // strand both under the old id: the gifts would stay on the donor records
  // (they are keyed to the donor, not the source) but the new row would show
  // zero, and Steward would have to watch three more months go by before it
  // could say "monthly" again about a donor it already knew. So the existing
  // row is ADOPTED - new credentials, active again, same id - and the next
  // sync re-reads history it already has, dedupes it, and restores the
  // commitments through the ordinary path.
  const [dormant] = await query(
    `SELECT id FROM giving_sources WHERE org_id=? AND provider=? AND status='disconnected'
      ORDER BY updated_at DESC LIMIT 1`, [orgId, provider]);
  if (dormant) {
    const revived = await query(
      `UPDATE giving_sources
          SET status='active', credentials_sealed=?, display_name=?, default_fund_id=COALESCE(?, default_fund_id),
              last_error=NULL, last_error_at=NULL, updated_at=NOW()
        WHERE id=? AND org_id=? AND status='disconnected'
        RETURNING id`, [sealed, displayName, fundId, dormant.id, orgId]);
    if (revived.length) {
      const [kept] = await query("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=? AND giving_source_id=?", [orgId, dormant.id]);
      return res.json({ id: dormant.id, provider, displayName, status: "active", reconnected: true, giftsKept: kept?.n || 0,
        moment: await sourceMoment(orgId, provider, actor(req)) });
    }
  }

  const id = newId("gs");
  const inserted = await query(
    `INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,default_fund_id,created_by,created_by_name,config)
     VALUES (?,?,?,?,'active',?,?,?,?,?::jsonb)
     ON CONFLICT (org_id, provider) WHERE status <> 'disconnected' DO NOTHING
     RETURNING id`,
    [id, orgId, provider, displayName, sealed, fundId, actor(req).id, actor(req).name,
     JSON.stringify(normalizeSourceConfig(req.body?.config))]);
  if (!inserted.length) return res.status(409).json({ error: "already_connected", message: `${providerLabel(provider)} is already connected.` });
  res.json({ id, provider, displayName, status: "active", reconnected: false, moment: await sourceMoment(orgId, provider, actor(req)) });
}));

// FIX-74 item 5: PayPal or Square connected by key. The screen that pressed Connect shows the moment.
async function sourceMoment(orgId, provider, who) {
  const FC = require("../connections/firstConnection");
  const { toolOf } = await import("../../shared/firstConnection.js");
  const tool = toolOf(provider);
  if (!tool) return null;
  return FC.momentFor(tool, await FC.markFirst(query, orgId, tool, who, { shown: true }));
}

// Rename, or set the default fund. Credentials are NOT editable here - a new
// key is a disconnect and a connect, so there is never a half-updated bag.
app.patch("/giving-sources/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  let fundId = s.default_fund_id;
  if (req.body?.defaultFundId !== undefined) {
    fundId = await require("../core/keptFund").keptFund(query, orgId, req.body.defaultFundId || null);   // FIX-170
    if (fundId) {
      const [f] = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, orgId]);
      if (!f) return res.status(400).json({ error: "unknown_fund" });
    }
  }
  const displayName = req.body?.displayName !== undefined
    ? String(req.body.displayName || "").trim().slice(0, 60) || s.display_name : s.display_name;

  // BUILD-92 A3 — THE ONE SHORTCUT. "Donorbox sits on top of Stripe" is a fact
  // about the org's own stack that only a human can state; once stated, every
  // cross-source match between the two resolves as one gift without asking.
  // It must be THIS org's other source, and never itself - a source riding on
  // itself would make every match self-resolving and silently swallow real
  // gifts, which is the exact failure this whole part exists to prevent.
  let sitsOnTopOf = s.sits_on_top_of;
  if (req.body?.sitsOnTopOf !== undefined) {
    sitsOnTopOf = req.body.sitsOnTopOf || null;
    if (sitsOnTopOf) {
      if (sitsOnTopOf === req.params.id) return res.status(400).json({ error: "self_reference", message: "A source cannot sit on top of itself." });
      const [other] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [sitsOnTopOf, orgId]);
      if (!other) return res.status(404).json({ error: "unknown_source" });
    }
  }
  // BUILD-95 §5A — the config is MERGED, not replaced: a PATCH that only
  // renames the source must not silently wipe the answer about which Square
  // locations are giving, which would stop every import with no error.
  // SQUARE-1: merged by the database, so an import finishing at the same moment keeps what it wrote, and a
  // location added here is one whose history is still to be read.
  const configPatch = req.body?.config !== undefined ? FIRST_READ.withHistory(s, normalizeSourceConfig(req.body.config)) : {};
  await run("UPDATE giving_sources SET display_name=?, default_fund_id=?, sits_on_top_of=?, config=COALESCE(config, '{}'::jsonb) || ?::jsonb, updated_at=NOW() WHERE id=? AND org_id=?",
            [displayName, fundId, sitsOnTopOf, JSON.stringify(configPatch), req.params.id, orgId]);
  res.json({ ok: true, displayName, defaultFundId: fundId, sitsOnTopOf,
    firstRead: FIRST_READ.firstReadOf({ ...s, config: { ...sourceConfig(s), ...configPatch } }).needed });
}));

// CONNECT-2 · ANSWERING "ASK ME EACH TIME". One gift from THIS source, one
// of THIS org's funds. The gift row and its ledger stamp move together, the
// same pair PUT /gifts/:id keeps in step. A gift that already has a fund, or
// came from anywhere else, is not this card's to change.
app.post("/giving-sources/:id/fund", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const giftId = String(req.body?.giftId || ""), fundId = await require("../core/keptFund").keptFund(query, orgId, String(req.body?.fundId || ""));   // FIX-170
  const [f] = await query("SELECT id, name FROM fin_funds WHERE id=? AND org_id=?", [fundId, orgId]);
  if (!f) return res.status(400).json({ error: "unknown_fund", sentence: "Choose one of your funds." });
  const changed = await require("../db/query").inOneStep(async () => {
    const rows = await query(
      `UPDATE gifts SET fund_id=? WHERE id=? AND org_id=? AND giving_source_id=? AND fund_id IS NULL RETURNING id`,
      [f.id, giftId, orgId, s.id]);
    if (!rows.length) return rows;
    await run("UPDATE fin_transactions SET fund_id=? WHERE gift_id=? AND org_id=?", [f.id, giftId, orgId]);
    await require("../core/splitFunds").refundsFollow(query, run, orgId, [giftId]);   // FIX-227
    return rows;
  });
  if (!changed.length) return res.status(404).json({ error: "not_waiting",
    sentence: "That gift is not waiting for a fund on this connection." });
  res.json({ ok: true, giftId, fundId: f.id, sentence: `That gift is now in ${f.name}.` });
}));

// CONNECT-2 · WHICH SQUARE LOCATIONS TAKE GIFTS. Square cannot tell a
// donation from a lesson fee, so nothing is imported until the organisation
// names its giving locations; this reads Square's own list of them for the
// card to choose from. Reads only. A POST because asking may renew the token,
// and a GET never changes state.
app.post("/giving-sources/:id/square-locations", requireAuth, requireAdmin, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=? AND provider='square' AND status <> 'disconnected'",
    [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const http = sourceAdapters.readOnlyHttp("square");
  try {
    let credentials = {};
    if (s.credentials_sealed) {
      const { openBag } = await import("../../shared/secretBox.js");
      credentials = openBag(s.credentials_sealed, { aad: orgId });
    }
    if (s.token_expires_at && credentials.refreshToken) {
      const tok = await require("../../routes/finance").accessTokenFor(orgId, s, "square");
      if (!tok.ok) return res.status(tok.status).json(tok.body);
      credentials = { ...credentials, accessToken: tok.accessToken };
    }
    const locations = await sourceAdapters.getAdapter("square").listLocations({ credentials, http });
    const chosen = sourceConfig(s).locationIds || [];
    res.json({ locations: locations.map(l => ({ ...l, chosen: chosen.includes(l.id) })),
      sentence: chosen.length
        ? `Steward imports payments from ${chosen.length} of your ${locations.length} Square location${locations.length === 1 ? "" : "s"}.`
        : "Steward imports nothing from Square until you choose which locations take donations." });
  } catch (e) {
    res.status(502).json({ error: "square_unreachable", sentence: sourceErrorSentence(e, s) });
  }
}));

// SQUARE-1 · SEE IT BEFORE IT COMES IN, THEN IMPORT. The preview writes nothing (a POST because asking may
// renew the provider's token). Import says yes to the history on screen: the locations it was shown come back
// with it, so a choice changed in another tab is looked at again first.
app.post("/giving-sources/:id/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await previewSource(req.user.orgId, req.params.id, { today: testMode() ? req.body?.today || null : null });
  if (out.error === "source_not_found") return res.status(404).json({ error: "source not found" });
  res.json(out);
}));
// How long a person waits for an import before the screen says it is carrying on by itself.
const IMPORT_WAIT_MS = 20000;
app.post("/giving-sources/:id/import", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=? AND status <> 'disconnected' AND provider NOT LIKE 'custom-%'", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const state = FIRST_READ.firstReadOf(s);
  if (!state.configured) return res.status(400).json({ error: "not_set_up", message: (require("../connections/setup").setupStep(s) || {}).sentence });
  const seen = Array.isArray(req.body?.locationIds) ? req.body.locationIds.map(String) : null;
  if (state.needed && seen && [...seen].sort().join() !== [...(state.pending || [])].sort().join())
    return res.status(409).json({ error: "choice_changed", message: "The locations changed since you looked. Look again before you import." });
  const who = actor(req);
  const match = matchOf(s, req.body?.match);
  if (state.needed) await run(`UPDATE giving_sources SET config = COALESCE(config, '{}'::jsonb) || ?::jsonb, updated_at=NOW() WHERE id=? AND org_id=?`,
    [JSON.stringify({ importApproved: { locations: state.pending, by: who.id, byName: who.name, at: new Date().toISOString(), ...(match ? { match } : {}) } }), s.id, orgId]);
  const opts = { reason: "manual", actor: who, today: testMode() ? req.body?.today || null : null };
  // FIX-113: nothing left of the first read, but a look back found payments that never came in: those, and only those.
  if (!state.needed && (await require("../connections/waiting").rowsOf(query, orgId, [s])).some(r => r.state === "found")) Object.assign(opts, { found: true, match });
  const work = (async () => {
    const first = await syncSource(orgId, s.id, opts);
    // A location read on its own: now the ordinary check, for the ones that were already being read.
    if (first.ok && !opts.found && state.read && state.read.length) await syncSource(orgId, s.id, opts);
    // CONNECT-5: a source somebody just watched come in is checked now, not tonight. Until then its card said Moving
    // while the header counted it as needing someone ("not checked yet").
    if (first.ok) await require("../connections/checks").checkOrg({ query, run, orgTz, orgToday, orgTime }, orgId).catch(e => console.error("[connection-checks]", orgId, e.message));
    return first;
  })();
  work.catch(e => console.error(`[giving-source] import org=${orgId}:`, e.message));
  let timer;
  const out = await Promise.race([work, new Promise(r => { timer = setTimeout(() => r({ ok: true, running: true }), IMPORT_WAIT_MS); })]);
  clearTimeout(timer);
  res.json(out);
}));

// "Check now". Same function the schedule calls - there is no second path.
app.post("/giving-sources/:id/sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=? AND provider NOT LIKE 'custom-%'", [req.params.id, req.user.orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const out = await syncSource(req.user.orgId, req.params.id, {
    reason: "manual", actor: actor(req),
    today: req.body?.today || null,
  });
  res.json(out);
}));

// TEST-ONLY. The suites drive the REAL runner with a fake adapter, because a
// fixture that runs through a parallel implementation proves nothing about the
// implementation that ships. Armed by TEST_MODE=1 and by nothing else; in
// production this answers exactly as an unknown route does, which is what
// makes its absence provable rather than promised.
app.post("/giving-sources/:id/sync-fixture", requireAuth, requireAdmin, wrap(async (req, res) => {
  if (!testMode()) return res.status(404).json({ error: "Not found" });
  const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const pages = Array.isArray(req.body?.pages) ? req.body.pages : [req.body?.rows || []];
  const out = await syncSource(req.user.orgId, req.params.id, {
    reason: "fixture", today: req.body?.today || null, firstRead: true,
    adapter: sourceAdapters.fakeAdapter(pages),
  });
  res.json(out);
}));

// Disconnect. Stops syncing and KEEPS EVERY GIFT - the money did come in this
// way, and a product that erases that on disconnect is lying about history.
// The row survives as 'disconnected' so the gifts keep their source, and the
// partial unique index lets the same provider be connected again tomorrow.
app.delete("/giving-sources/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [s] = await query("SELECT id FROM giving_sources WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!s) return res.status(404).json({ error: "source not found" });
  const [kept] = await query("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=? AND giving_source_id=?", [orgId, req.params.id]);
  await require("../connections/custom/store").closeAddress(run, orgId, req.params.id);   // FIX-111: its address stops first
  await run(`UPDATE giving_sources SET status='disconnected', credentials_sealed=NULL, config=config - 'importApproved',
                                       last_error=NULL, last_error_at=NULL, updated_at=NOW()
              WHERE id=? AND org_id=?`, [req.params.id, orgId]);
  // A disconnected source raises no more work.
  await run("UPDATE giving_recurring SET status='ended', updated_at=NOW() WHERE org_id=? AND source_id=? AND status<>'ended'",
            [orgId, req.params.id]);
  res.json({ ok: true, giftsKept: kept?.n || 0 });
}));

// The recurring dashboard, provider-neutral: every source, one list, with the
// definition on the surface rather than in somebody's head.
app.get("/giving-recurring", requireAuth, wrap(async (req, res) => {
  const { sourceLabel, recurringPhrase, RECURRING_MIN_RUN, MONTH_MIN_DAYS, MONTH_MAX_DAYS, MISSED_GRACE_DAYS } =
    await import("../../shared/givingSources.js");
  const rows = await query(
    `SELECT r.*, d.name AS donor_name, d.email AS donor_email, s.display_name
       FROM giving_recurring r
       JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
       JOIN giving_sources s ON s.id = r.source_id AND s.org_id = r.org_id
      WHERE r.org_id=? AND r.status <> 'ended' AND d.deleted_at IS NULL
      ORDER BY r.expected_next ASC NULLS LAST, r.amount_cents DESC`, [req.user.orgId]);
  const out = rows.map(r => ({
    id: r.id, donorId: r.donor_id, donorName: r.donor_name, donorEmail: r.donor_email,
    sourceId: r.source_id, provider: r.provider, providerLabel: sourceLabel(r),
    sourceName: r.display_name,
    amountCents: Number(r.amount_cents), interval: r.interval,
    confidence: r.confidence, confirmed: !!r.confirmed_at,
    giftCount: Number(r.gift_count) || 0,
    firstGiftOn: r.first_gift_on, lastGiftOn: r.last_gift_on,
    expectedNext: r.expected_next, status: r.status,
    // The sentence, built in the shared module so the dashboard, the donor
    // header and the Thread label cannot drift apart.
    phrase: recurringPhrase({ amountCents: Number(r.amount_cents), interval: r.interval,
                              confidence: r.confidence }, { provider: r.provider, sourceName: r.display_name }),
  }));
  res.json({
    recurring: out,
    totalMonthlyCents: out.filter(r => r.interval === "month" && r.status === "active")
                          .reduce((s, r) => s + r.amountCents, 0),
    // NO NUMBER WITHOUT A DEFINITION.
    definition: {
      what: "Donors giving on a schedule through any connected source.",
      looksMonthly: `"Looks monthly" means Steward saw the pattern and nobody has confirmed it: ${RECURRING_MIN_RUN} or more gifts of the same amount, each ${MONTH_MIN_DAYS} to ${MONTH_MAX_DAYS} days after the last.`,
      confirmed: "A confirmed one was either named by the provider or confirmed here by a person.",
      missed: `Steward raises a follow-up when an expected payment is ${MISSED_GRACE_DAYS} days late, once per missed payment.`,
    },
  });
}));

// ONE TAP turns "looks monthly" into a fact. Only a human can do this, which
// is the entire difference between the two words on the screen.
app.post("/giving-recurring/:id/confirm", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [r] = await query("SELECT * FROM giving_recurring WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!r) return res.status(404).json({ error: "not found" });
  await run(`UPDATE giving_recurring SET confirmed_at=NOW(), confirmed_by=?, confirmed_by_name=?, updated_at=NOW()
              WHERE id=? AND org_id=?`,
            [actor(req).id, actor(req).name, req.params.id, orgId]);
  res.json({ ok: true, confirmed: true });
}));

// She can say it is not a recurring gift. 'ended' stops the expectation and
// therefore the follow-up - a wrong guess has to be one tap to switch off, or
// the next wrong guess is ignored along with the right ones.
app.post("/giving-recurring/:id/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [r] = await query("SELECT id FROM giving_recurring WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!r) return res.status(404).json({ error: "not found" });
  await run("UPDATE giving_recurring SET status='ended', updated_at=NOW() WHERE id=? AND org_id=?", [req.params.id, orgId]);
  res.json({ ok: true });
}));

// Ops/test hook, same bar as /recurring/check-cards: drives the schedule for
// THIS org only, so the sweep is testable without waiting six hours.
app.post("/giving-sources/run-schedule", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await processGivingSources({ orgId: req.user.orgId });
  res.json(out);
}));

// The sweep alone, with a pinned date, so a missed payment is testable without
// waiting for a calendar. Pinning is the BUILD-84 rule for clock-dependent
// behaviour: pin the clock, never synchronise the assertion to it.
app.post("/giving-recurring/sweep", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await sweepMissedRecurring(req.user.orgId, { today: req.body?.today || null });
  res.json(out);
}));

// INT-1 · the watching sweep, drivable with a pinned date for the same reason
// the recurring sweep is: a connection going quiet is a fact about the
// calendar, and a suite must be able to state the day rather than wait for it.
// Same bar as every other scheduled path: admin only.
app.post("/connections/sweep", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await sweepQuietConnections({ orgId: req.user.orgId, today: req.body?.today || null,
                                            notify: req.body?.notify !== false });
  res.json({ ...out,
    definition: "Steward looked at every connection against its own rhythm. A connection that has gone quiet or stopped working gets one task and one email, once per incident." });
}));
}

module.exports = { routers, mount };
