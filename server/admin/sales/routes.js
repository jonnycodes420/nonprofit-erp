// server/admin/sales/routes.js · SALES-1. /ops → Sales: STEWARD'S OWN SALES CRM.
//
// Every route here sits behind GET /ops's door (opsOnly): 404 to anyone who is
// not a live super-admin, read from the users row on every request. No customer
// ever reaches these, and no org route reads a sales_ table.
//
//   GET    /ops/sales/meta                    owners, custom properties, pipelines, saved views, settings
//   GET    /ops/sales/home                    Today and the forecast card
//   GET    /ops/sales/search?q=               one box across organizations, contacts and deals
//   GET    /ops/sales/list/:type?view=        a list: { filters, sort, q } as JSON in `view`
//   GET    /ops/sales/export/:type?view=&columns=   that list as CSV
//   POST   /ops/sales/rec/:type               create (409 duplicate unless force)
//   GET    /ops/sales/rec/:type/:id           the record page: properties, timeline, linked records
//   PATCH  /ops/sales/rec/:type/:id           edit inline
//   DELETE /ops/sales/rec/:type/:id           delete that record only
//   POST   /ops/sales/bulk/:type              { ids, action: set|owner|stage|delete, field?, value? }
//   POST   /ops/sales/link | /ops/sales/unlink | PATCH /ops/sales/link
//   POST   /ops/sales/deals/:id/stage         { stage_id, lost_reason? } (the board's drag)
//   POST   /ops/sales/merge/:type             { keep, merge }
//   POST|PATCH|DELETE /ops/sales/activities[/:id]   GET /ops/sales/tasks?state=
//   POST   /ops/sales/import/preview | /ops/sales/import/commit | /ops/sales/import/:id/undo   GET /ops/sales/imports
//   POST|PATCH|DELETE /ops/sales/properties[/:id]
//   POST   /ops/sales/pipelines   PATCH /ops/sales/pipelines/:id   PUT /ops/sales/pipelines/:id/stages
//   POST|DELETE /ops/sales/views[/:id]   PUT /ops/sales/settings
//   POST   /ops/sales/orgs/:id/steward        { stewardOrgId | null }   GET /ops/sales/steward-orgs?q=
//   POST   /ops/sales/deals/:id/steward-org   ORDER-4: make their Steward org (routesI.js), and /undo
"use strict";
const { newId } = require("../../shared/newId");
const { rateLimit } = require("../../auth/rateLimitStore");
const M = require("./model");
const REC = require("./records");
const LINKS = require("./links");
const ACT = require("./activities");
const LISTS = require("./lists");
const PIPES = require("./pipelines");
const MERGE = require("./merge");
const IMP = require("./importCsv");
const LINK = require("./stewardLink");
const FORECAST = require("./forecast");

// A working CRM makes many small calls; per IP, behind nothing but the door.
const salesLimiter = rateLimit("salesLimiter", {
  windowMs: 15 * 60 * 1000, limit: 3000, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1",
});
const TZ = "America/New_York";
const PLANT4 = process.env.TEST_MODE === "1" ? process.env.SALES4_PLANT || "" : "";   // SALES-4 planted defects (tests only)
const SETTING_KEYS = ["goal", "fit", "call_rules", "templates"];

const parseJson = (s, dflt) => { try { return s ? JSON.parse(String(s)) : dflt; } catch { return dflt; } };
const whoOf = req => ({ id: req.user.userId, name: String(req.user.name || req.user.email || "super-admin").slice(0, 120) });
const isType = t => M.OBJECT_IDS.includes(t);
function send(res, r, okStatus = 200) {
  if (!r || r.ok) return res.status(okStatus).json(r || { ok: true });
  const code = r.error === "not_found" ? 404 : r.error === "duplicate" ? 409 : 400;
  return res.status(code).json(r);
}

async function dealPrice(query, id) {
  return (await require("./customerPrice").forDealIds(query, [id])).get(id) || null;
}
// The Steward link panel's MRR and ARR rows: the deal's one price, with its sentence.
function priceOnFacts(facts, p) {
  const P = require("./customerPrice");
  Object.assign(facts, { mrrRow: P.mrrRow(p), arrCents: p.arrCents, yearlyCents: p.yearlyCents || null, priceSays: p.says, priceSentence: `${p.says}. ${P.SENTENCE}` });
}

async function settings(query) {
  const rows = await query(`SELECT key, value FROM sales_settings WHERE key = ANY(?)`, [SETTING_KEYS]);
  const m = Object.fromEntries(rows.map(r => [r.key, r.value]));
  // SALES-2: the fit rule, call mode's outcome rules and the email templates, each with its defaults.
  return { goal: m.goal || M.DEFAULT_GOAL, tz: TZ, fit: m.fit ? require("./fit").cleanRule(m.fit) : require("./fit").DEFAULT_FIT,
    callRules: require("./callMode").cleanRules(m.call_rules || null), templates: require("./templates").cleanTemplates(m.templates || null) };
}

function mount(app, { query, run, wrap, opsOnly, billing }) {
  const ctx = { query, run };
  // THE PLANTED DEFECT (SALES1_PLANT=door, tests only): any signed-in person passes. §0 goes red.
  const door = REC.PLANT === "door" ? (req, res, next) => require("../../auth/auth").requireAuth404(req, res, next) : opsOnly;
  // Each route names its gates on its own line, so the route inventory (tenant-matrix) can read them.

  app.get("/ops/sales/meta", salesLimiter, door, wrap(async (req, res) => {
    const [owners, properties, pipelines, views, s] = await Promise.all([
      REC.owners(query), REC.properties(query), PIPES.readAll(query),
      query(`SELECT id, object, name, config FROM sales_views ORDER BY object, name`), settings(query)]);
    res.json({ ok: true, owners, properties, pipelines, views, settings: s, objects: M.OBJECTS, assocFields: LISTS.ASSOC_FIELDS, ops: LISTS.OPS,
      propTypes: M.PROP_TYPES, roles: M.ROLES, activityKinds: M.ACTIVITY_KINDS, me: req.user.userId,
      lists: await require("./prospectLists").all(query), outcomes: require("./callMode").OUTCOMES, afterMeeting: require("./meetings").AFTER,
      fitFlags: require("./fit").FLAGS, mergeFields: require("./templates").FIELDS });
  }));

  app.get("/ops/sales/home", salesLimiter, door, wrap(async (req, res) => {
    const now = Date.now();
    const [deals, pipelines, s, history] = await Promise.all([LISTS.rowsFor(query, "deal"), PIPES.readAll(query), settings(query),
      query(`SELECT deal_id, to_stage_id, to_name, at FROM sales_stage_history WHERE at > ?`, [new Date(now - 400 * 86400000).toISOString()])]);
    const stages = PIPES.stageIndex(pipelines);
    // SALES-4: Today's lines have one reader, shared with Now (routesE.todayFor).
    const { today } = await require("./routesE").todayFor(query, deals, now, s.tz);
    const accepted = await require("./quotes").acceptedByDeal(query);
    // MRR now is ONBOARD-2's own figure, computed once, there.
    let mrrNowCents = 0, mrrError = null;
    try { mrrNowCents = (await require("../../onboard/board").board(query, now)).summary.mrrNowCents; }
    catch (e) { mrrError = "MRR now could not be read from the onboarding board."; }
    const fc = FORECAST.forecast({ deals, history, stages, mrrNowCents, goal: s.goal, accepted }, now, s.tz);
    res.json({ ok: true, today, forecast: { ...fc, mrrError } });
  }));

  app.get("/ops/sales/search", salesLimiter, door, wrap(async (req, res) => res.json({ ok: true, results: await LISTS.search(query, req.query.q) })));

  app.get("/ops/sales/list/:type", salesLimiter, door, wrap(async (req, res) => {
    const type = req.params.type;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const view = parseJson(req.query.view, {});
    const rows = LISTS.applyView(await LISTS.rowsFor(query, type), view);
    res.json({ ok: true, total: rows.length, rows });
  }));

  app.get("/ops/sales/export/:type", salesLimiter, door, wrap(async (req, res) => {
    const type = req.params.type;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const view = parseJson(req.query.view, {});
    const columns = parseJson(req.query.columns, null);
    const [all, props, owners, pipelines] = await Promise.all([LISTS.rowsFor(query, type), REC.properties(query, type), REC.owners(query), PIPES.readAll(query)]);
    // SALES-2 item 4: Do not contact leaves every list export (a contact also when its organization is marked).
    const rows = LISTS.applyView(all, view).filter(r => !r.dnc);
    const csv = IMP.toCsv(type, rows, Array.isArray(columns) ? columns : null, { props, owners, stages: PIPES.stageIndex(pipelines) });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="steward-sales-${M.OBJECTS[type].plural.toLowerCase()}.csv"`);
    res.send(csv);
  }));

  app.post("/ops/sales/rec/:type", salesLimiter, door, wrap(async (req, res) => {
    const type = req.params.type;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const b = req.body || {};
    const r = await REC.create(ctx, type, b, whoOf(req), { force: b.force === true });
    if (r.ok && Array.isArray(b.links)) for (const l of b.links) if (l && isType(l.type)) await LINKS.associate(ctx, type, r.id, l.type, String(l.id), { label: l.label, primary: l.primary }, whoOf(req));
    if (r.ok && req.audit) req.audit.entity(`sales ${type}`, r.id, M.nameOf(type, { name: b.name, first_name: b.first_name, last_name: b.last_name }));
    send(res, r, 201);
  }));

  app.get("/ops/sales/rec/:type/:id", salesLimiter, door, wrap(async (req, res) => {
    const { type, id } = req.params;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const row = await REC.readRow(query, type, id);
    if (!row) return res.status(404).json({ error: "not_found" });
    const [linked, timeline, merges] = await Promise.all([LINKS.linkedOf(query, type, id), ACT.forRecord(query, type, id),
      type === "deal" ? [] : MERGE.mergesOf(query, type, id)]);
    const out = { ok: true, type, record: { ...row, displayName: M.nameOf(type, row), value_cents: row.value_cents != null ? Number(row.value_cents) : undefined }, linked, timeline, merges };
    // Part B: captured email on this record, and "last emailed" / "no reply in N days".
    const MAIL = require("./email");
    const days = await MAIL.noReplyDays(query);
    out.emails = await MAIL.forRecord(query, type, id);
    out.reply = type === "org" ? null : ((await MAIL.replyFacts(query, Date.now(), days))[`${type}:${id}`] || { lastEmailedAt: null, noReplyDays: null });
    out.noReplyAfterDays = days;
    if (type === "deal") {
      const P = require("./partners");
      const { rows: led } = await require("./routesB").ledgerFor(query, { dealId: id });
      out.partners = (await P.lines(query, { dealId: id })).map(l => ({ id: l.id, partnerId: l.partner_id, partner: l.partner_name, term: `${P.termName(l)} · ${P.termWords(l)}`,
        override: { percent: l.override_percent, flat_cents: l.override_flat_cents, months: l.override_months, cap_cents: l.override_cap_cents },
        owedCents: (led.find(x => x.lineId === l.id) || { months: [] }).months.reduce((n, m) => n + m.owedCents, 0) }));
      out.history = await query(`SELECT id, from_name, to_name, at, created_by_name FROM sales_stage_history WHERE deal_id = ? ORDER BY at DESC`, [id]);
      const [st] = await query(`SELECT onboarding FROM sales_stages WHERE id = ?`, [row.stage_id]);
      const primary = linked.org.find(o => o.primary) || linked.org[0];
      if (primary) {
        const [o] = await query(`SELECT steward_org_id FROM sales_orgs WHERE id = ?`, [primary.id]);
        if (o && o.steward_org_id) {
          out.steward = (await LINK.facts(query, [o.steward_org_id]))[o.steward_org_id] || null;
          if (st && st.onboarding) out.onboarding = await LINK.gates(query, o.steward_org_id);
        }
      }
      out.makeOrg = await require("./makeOrg").stateFor(query, id);   // ORDER-4: "Make their Steward org", or its Undo
      // SALES-5: the deal's one price (customerPrice.js); the MRR row reads it.
      out.price = await dealPrice(query, id);
      if (out.steward && out.price) priceOnFacts(out.steward, out.price);
    }
    if (type === "org") {   // SALES-2: the fit line, read the same way the list reads it
      const row2 = (await LISTS.rowsFor(query, "org")).find(x => x.id === id);
      out.fit = row2 ? { line: row2.fit_line, met: row2.fit_met, total: row2.fit_total, misses: row2.fit_misses } : null;
      // SALES-4 item 5: where the row came from, and "Find contact" (a Google search link; nothing is fetched).
      const [src] = await query(`SELECT source_url, zip FROM sales_orgs WHERE id = ?`, [id]);
      const ed = linked.contact.find(c => c.role === "ED") || null;
      out.sourceUrl = src ? src.source_url : null;
      out.zip = src ? src.zip : null;
      out.findContact = require("./prospectAdd").findContactUrl(row, ed);
    }
    if (type === "contact") out.dncViaOrg = (await query(`SELECT o.name, o.dnc_reason FROM sales_links l JOIN sales_orgs o ON o.id = l.b_id AND o.deleted_at IS NULL AND o.dnc_at IS NOT NULL
                                                          WHERE l.a_type = 'contact' AND l.a_id = ? AND l.b_type = 'org' LIMIT 1`, [id]))[0] || null;
    if (type === "org" && row.steward_org_id) out.steward = (await LINK.facts(query, [row.steward_org_id]))[row.steward_org_id] || { stewardOrgId: row.steward_org_id, missing: true };
    if (type === "org" && out.steward && !out.steward.missing) {
      // SALES-5: the organization's MRR row is its deal's one price (the deal the order follows, ORDER-1).
      const d = await require("./orderDeal").dealForOrg(query, row.steward_org_id);
      const p = d ? await dealPrice(query, d.id) : null;
      if (p) { out.price = p; priceOnFacts(out.steward, p); }
    }
    res.json(out);
  }));

  app.patch("/ops/sales/rec/:type/:id", salesLimiter, door, wrap(async (req, res) => {
    const { type, id } = req.params;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const b = req.body || {};
    // SALES-5 item 1: the deal's value on a deal whose price is a signed order, a quote or live billing
    // never silently diverges: the first save asks, and only { valueOnly: true } saves the value alone.
    if (type === "deal" && "value_cents" in b && b.valueOnly !== true) {
      const P = require("./customerPrice");
      const warn = P.editWarning(await dealPrice(query, id), b.value_cents);
      if (warn) return res.status(409).json({ ok: false, error: "price_differs", message: warn.says, ...warn });
    }
    const r = await REC.update(ctx, type, id, b, whoOf(req), { force: b.force === true });
    if (r.ok && req.audit) req.audit.entity(`sales ${type}`, id);
    send(res, r);
  }));

  app.delete("/ops/sales/rec/:type/:id", salesLimiter, door, wrap(async (req, res) => {
    const { type, id } = req.params;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const r = await REC.remove(ctx, type, id, whoOf(req));
    if (r.ok && req.audit) req.audit.entity(`sales ${type}`, id);
    send(res, r);
  }));

  app.post("/ops/sales/bulk/:type", salesLimiter, door, wrap(async (req, res) => {
    const type = req.params.type;
    if (!isType(type)) return res.status(404).json({ error: "not_found" });
    const b = req.body || {};
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))].slice(0, 2000);
    if (!ids.length) return res.status(400).json({ error: "invalid", message: "Select at least one record." });
    const who = whoOf(req);
    let done = 0; const problems = [];
    for (const id of ids) {
      let r;
      if (b.action === "delete") r = await REC.remove(ctx, type, id, who);
      else if (b.action === "owner") r = await REC.update(ctx, type, id, { owner_id: b.value || null }, who, { force: true });
      else if (b.action === "stage" && type === "deal") r = await REC.setStage(ctx, id, String(b.value || ""), who, { lostReason: b.lost_reason, revisitOn: b.revisit_on });
      else if (b.action === "set" && b.field) r = await REC.update(ctx, type, id, String(b.field).startsWith("props.") ? { props: { [String(b.field).slice(6)]: b.value } } : { [b.field]: b.value }, who, { force: true });
      else return res.status(400).json({ error: "invalid", message: "Edit a property, change the owner, change the stage, or delete." });
      if (r.ok) done++; else problems.push({ id, says: r.message || r.error });
    }
    if (req.audit) req.audit.label(`sales ${type}: ${b.action} on ${done} record${done === 1 ? "" : "s"}`);
    res.json({ ok: true, done, problems });
  }));

  app.post("/ops/sales/link", salesLimiter, door, wrap(async (req, res) => {
    const { from, to, label, primary } = req.body || {};
    if (!from || !to || !isType(from.type) || !isType(to.type)) return res.status(400).json({ error: "invalid" });
    send(res, await LINKS.associate(ctx, from.type, String(from.id), to.type, String(to.id), { label, primary: primary === undefined ? null : !!primary }, whoOf(req)));
  }));
  app.patch("/ops/sales/link", salesLimiter, door, wrap(async (req, res) => {
    const { from, to, label, primary } = req.body || {};
    if (!from || !to || !isType(from.type) || !isType(to.type)) return res.status(400).json({ error: "invalid" });
    send(res, await LINKS.relabel(ctx, from.type, String(from.id), to.type, String(to.id), { label, primary }));
  }));
  app.post("/ops/sales/unlink", salesLimiter, door, wrap(async (req, res) => {
    const { from, to } = req.body || {};
    if (!from || !to || !isType(from.type) || !isType(to.type)) return res.status(400).json({ error: "invalid" });
    send(res, await LINKS.unassociate(ctx, from.type, String(from.id), to.type, String(to.id)));
  }));

  app.post("/ops/sales/deals/:id/stage", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {};
    const r = await REC.setStage(ctx, req.params.id, String(b.stage_id || ""), whoOf(req), { lostReason: b.lost_reason, revisitOn: b.revisit_on });
    // SALES-4 item 3: every move carries its Undo (the stage it came from). SALES4_PLANT=noundo drops it (tests only).
    if (r.ok && !r.unchanged && r.from_stage_id && PLANT4 !== "noundo") r.undo = { stage_id: r.from_stage_id, name: r.from_name };
    send(res, r);
  }));

  app.post("/ops/sales/merge/:type", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {};
    const r = await MERGE.merge(ctx, req.params.type, String(b.keep || ""), String(b.merge || ""), whoOf(req));
    if (r.ok && req.audit) req.audit.entity(`sales ${req.params.type}`, r.id);
    send(res, r);
  }));

  app.post("/ops/sales/activities", salesLimiter, door, wrap(async (req, res) => send(res, await ACT.create(ctx, req.body || {}, whoOf(req)), 201)));
  app.patch("/ops/sales/activities/:id", salesLimiter, door, wrap(async (req, res) => send(res, await ACT.update(ctx, req.params.id, req.body || {}, whoOf(req)))));
  app.delete("/ops/sales/activities/:id", salesLimiter, door, wrap(async (req, res) => send(res, await ACT.remove(ctx, req.params.id, whoOf(req)))));
  app.get("/ops/sales/tasks", salesLimiter, door, wrap(async (req, res) => res.json({ ok: true, tasks: await ACT.tasks(query, { state: String(req.query.state || "open"), owner: req.query.owner || null }) })));

  app.post("/ops/sales/import/preview", salesLimiter, door, wrap(async (req, res) => send(res, await IMP.preview(ctx, req.body || {}, whoOf(req)))));
  app.post("/ops/sales/import/commit", salesLimiter, door, wrap(async (req, res) => {
    const r = await IMP.commit(ctx, req.body || {}, whoOf(req));
    if (r.ok && req.audit) req.audit.label(`sales import: ${r.counts.created} created, ${r.counts.updated} updated, ${r.counts.skipped} skipped`);
    send(res, r);
  }));
  app.post("/ops/sales/import/:id/undo", salesLimiter, door, wrap(async (req, res) => send(res, await IMP.undo(ctx, req.params.id, whoOf(req)))));
  app.get("/ops/sales/imports", salesLimiter, door, wrap(async (req, res) => res.json({ ok: true, imports: await IMP.recent(query) })));

  app.post("/ops/sales/properties", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {}, who = whoOf(req);
    if (!isType(b.object)) return res.status(400).json({ error: "invalid", message: "A property belongs to organizations, contacts or deals." });
    if (!M.PROP_TYPES.includes(b.type)) return res.status(400).json({ error: "invalid", message: `A property is one of: ${M.PROP_TYPES.join(", ")}.` });
    const label = M.clean(b.label);
    if (!label) return res.status(400).json({ error: "invalid", message: "Name the property." });
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "prop";
    if (M.OBJECTS[b.object].fields.some(f => f.key === key)) return res.status(400).json({ error: "invalid", message: `"${label}" is already a field.` });
    const options = (b.type === "picklist" || b.type === "multiselect") ? M.listOf(b.options).slice(0, 100) : [];
    const [{ p }] = await query(`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM sales_properties WHERE object = ?`, [b.object]);
    const id = newId("spr");
    try {
      await run(`INSERT INTO sales_properties (id, object, key, label, type, options, position, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?)`,
        [id, b.object, key, label, b.type, JSON.stringify(options), p, who.id, who.name]);
    } catch (e) { if (e && e.code === "23505") return res.status(400).json({ error: "invalid", message: `There is already a property "${label}".` }); throw e; }
    res.status(201).json({ ok: true, id, key });
  }));
  app.patch("/ops/sales/properties/:id", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {};
    const sets = [], vals = [];
    if ("label" in b) { const l = M.clean(b.label); if (!l) return res.status(400).json({ error: "invalid", message: "Name the property." }); sets.push("label = ?"); vals.push(l); }
    if ("options" in b) { sets.push("options = ?::jsonb"); vals.push(JSON.stringify(M.listOf(b.options).slice(0, 100))); }
    if ("position" in b) { sets.push("position = ?"); vals.push(Number(b.position) || 0); }
    if (!sets.length) return res.status(400).json({ error: "invalid" });
    send(res, (await run(`UPDATE sales_properties SET ${sets.join(", ")} WHERE id = ?`, [...vals, req.params.id])).changes ? { ok: true } : { error: "not_found" });
  }));
  app.delete("/ops/sales/properties/:id", salesLimiter, door, wrap(async (req, res) => {
    // The definition goes; values stay in each record's props, hidden, and come back if it is made again.
    send(res, (await run(`DELETE FROM sales_properties WHERE id = ?`, [req.params.id])).changes ? { ok: true } : { error: "not_found" });
  }));

  app.post("/ops/sales/pipelines", salesLimiter, door, wrap(async (req, res) => {
    const name = M.clean((req.body || {}).name);
    if (!name) return res.status(400).json({ error: "invalid", message: "Name the pipeline." });
    res.status(201).json({ ok: true, id: await PIPES.createPipeline(ctx, name, whoOf(req)) });
  }));
  app.patch("/ops/sales/pipelines/:id", salesLimiter, door, wrap(async (req, res) => {
    const name = M.clean((req.body || {}).name);
    if (!name) return res.status(400).json({ error: "invalid", message: "Name the pipeline." });
    send(res, await PIPES.renamePipeline(ctx, req.params.id, name, whoOf(req)));
  }));
  app.put("/ops/sales/pipelines/:id/stages", salesLimiter, door, wrap(async (req, res) => {
    const stages = (req.body || {}).stages;
    if (!Array.isArray(stages) || !stages.length) return res.status(400).json({ error: "invalid", message: "A pipeline has at least one stage." });
    send(res, await PIPES.saveStages(ctx, req.params.id, stages, whoOf(req)));
  }));

  app.post("/ops/sales/views", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {}, who = whoOf(req);
    const name = M.clean(b.name);
    if (!isType(b.object) || !name) return res.status(400).json({ error: "invalid", message: "Name the view." });
    const id = newId("svw");
    await run(`INSERT INTO sales_views (id, object, name, config, created_by, created_by_name) VALUES (?, ?, ?, ?::jsonb, ?, ?)`,
      [id, b.object, name, JSON.stringify(b.config || {}), who.id, who.name]);
    res.status(201).json({ ok: true, id });
  }));
  app.delete("/ops/sales/views/:id", salesLimiter, door, wrap(async (req, res) => send(res, (await run(`DELETE FROM sales_views WHERE id = ?`, [req.params.id])).changes ? { ok: true } : { error: "not_found" })));

  app.put("/ops/sales/settings", salesLimiter, door, wrap(async (req, res) => {
    const b = req.body || {}, who = whoOf(req);
    if (b.goal) {
      const cents = Math.round(Number(b.goal.cents));
      const by = String(b.goal.by || "");
      if (!Number.isFinite(cents) || cents <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(by)) return res.status(400).json({ error: "invalid", message: "A goal is a monthly amount and a day, like 2027-06-30." });
      const [y, m, d] = by.split("-").map(Number);
      const says = `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })} MRR by ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${d} ${y}`;
      await run(`INSERT INTO sales_settings (key, value, created_by, created_by_name, updated_by, updated_by_name) VALUES ('goal', ?::jsonb, ?, ?, ?, ?)
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name`,
        [JSON.stringify({ cents, by, says }), who.id, who.name, who.id, who.name]);
    }
    // SALES-2: the fit rule, the call outcome rules and the templates, each saved whole.
    const save = async (key, value) => run(`INSERT INTO sales_settings (key, value, created_by, created_by_name, updated_by, updated_by_name) VALUES (?, ?::jsonb, ?, ?, ?, ?)
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name`,
      [key, JSON.stringify(value), who.id, who.name, who.id, who.name]);
    if (b.fit) await save("fit", require("./fit").cleanRule(b.fit));
    if (b.callRules) await save("call_rules", require("./callMode").cleanRules(b.callRules));
    if (b.templates) await save("templates", require("./templates").cleanTemplates(b.templates));
    res.json({ ok: true, settings: await settings(query) });
  }));

  app.post("/ops/sales/orgs/:id/steward", salesLimiter, door, wrap(async (req, res) => {
    const sid = (req.body || {}).stewardOrgId ? String(req.body.stewardOrgId) : null;
    if (sid) { const [o] = await query(`SELECT id FROM orgs WHERE id = ?`, [sid]); if (!o) return res.status(400).json({ error: "invalid", message: "There is no such Steward org." }); }
    const who = whoOf(req);
    const r = await run(`UPDATE sales_orgs SET steward_org_id = ?, updated_at = NOW(), updated_by = ?, updated_by_name = ? WHERE id = ? AND deleted_at IS NULL`, [sid, who.id, who.name, req.params.id]);
    send(res, r.changes ? { ok: true } : { error: "not_found" });
  }));
  app.get("/ops/sales/steward-orgs", salesLimiter, door, wrap(async (req, res) => res.json({ ok: true, orgs: await LINK.candidates(query, req.query.q) })));

  // SALES-1 Part B: the mailbox, partners and payouts, behind this same door.
  require("./routesB").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // SALES-2 Part A: prospect lists, call mode, meetings, email drafts, Do not contact.
  require("./routesA2").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // SALES-2 Part B: cadences, partner referral links (and their public page), customer referrals, the scoreboard.
  require("./routesB2").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // SALES-3: quotes on a deal, the private quote page, Today's billing lines.
  require("./routesC").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send, billing: billing || (() => ({})) });
  // SALES-3 Part B: the Customers board, nurture, proof.
  require("./routesD").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // SALES-4: Now, one-click next steps, Undo of a calendar move, the deal header.
  require("./routesE").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // SALES-4 Part B: Add prospects from ProPublica (or a CSV of its results).
  require("./routesF").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  // ONBOARD-4: the booking page (public) and partner codes.
  require("./routesG").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });
  require("./routesH").mount(app, { query, wrap, door, salesLimiter });   // ORDER-1: the deal's orders
  require("./routesI").mount(app, { query, run, wrap, door, salesLimiter, whoOf, send });   // ORDER-4: make their Steward org, and its Undo
}

module.exports = { mount, settings };
