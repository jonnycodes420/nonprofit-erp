// server/reports/builderChoices.js · REPORTS-9. THE NUMBER BESIDE EACH CHOICE, AND A SENTENCE READ BY ORDINARY CODE.
//
//   GET /report-builder/choices?entity=&group=   one group of the filter panel: each list's choices and how many the
//        report would find if that choice were the only filter. ONE read per group, stored for the org until anything
//        it wrote could move it (orgSummary.js, no tables named: every watched table counts), and worked out when a
//        group is opened, never after each write (READ_ON_ASK). A single box (Gave last year, Has an email) is counted
//        by compiling the definition that box alone makes, so its number IS that report's count. A list is one GROUP BY
//        over the same rows the report reads: LOWER(value), as "is one of" compares it.
//   GET /report-builder/read?text=   her sentence as a definition (shared/reportWords.js): fixed patterns over the
//        catalogue and this org's own cities, tags, funds and ways of paying. No model is asked, so it is the same
//        with AI off. What it could not read comes back in her words.
//
// Both are GETs that write nothing but the store. Every statement is scoped to the caller's org as $1 and leaves out
// deleted, erased and sample rows because it starts from the report's own FROM and WHERE (RB.compile).
"use strict";
const express = require("express");
const OS = require("../orgs/orgSummary");
const LANE = require("../shared/reportLane");
const { peoplePerChoice } = require("../../shared/numbers/personWhen");
// WEALTH-1: who may see the Wealth Score, asked as the report routes ask it.
const mayWealth = req => require("./routes").mayWealth(req);

const routers = { r1: express.Router() };
const MOST = 500;   // choices listed for one field; past it the panel says so and takes a typed one

let RB, RP, RW;
const ready = async () => { [RB, RP, RW] = RB ? [RB, RP, RW] : await Promise.all([import("../../shared/reportBuilder.js"), import("../../shared/reportPanel.js"), import("../../shared/reportWords.js")]); };

// The catalogue's fields for one kind of report, as the client gets them.
function fieldsFor(entity, customDefs, seesWealth) {
  const E = RB.ENTITIES[entity];
  const own = E.custom ? customDefs.filter(d => d.entity === E.custom.entity && RB.CUSTOM_KEY.test(d.key)).map(d => RB.fieldFor(entity, "cf:" + d.key, customDefs)).filter(Boolean) : [];
  return [...Object.entries(E.fields).filter(([, f]) => !f.wealth || seesWealth).map(([key, f]) => ({ key, ...f })), ...own];
}

// How many each of these definitions finds, in one statement. Same compile, same count as the report's own.
async function countMany(query, orgId, kit, defs) {
  if (!defs.length) return [];
  const params = [orgId];
  const parts = defs.map((d, i) => {
    const c = kit.compile(d, params.length + 1);
    if (!c.ok) return `NULL::int AS n${i}`;
    params.push(...c.params);
    return `(SELECT ${c.countSql || "COUNT(*)"} FROM ${c.from} WHERE ${[`${c.orgCol} = $1`, ...c.where].join(" AND ")})::int AS n${i}`;
  });
  const [r] = await query(`SELECT ${parts.join(", ")}`, params);
  return defs.map((_, i) => r["n" + i]);
}

const plainDef = entity => ({ entity, columns: [RP.newReport(entity).columns[0]] });

// Every list's values with their counts, one statement: { fieldKey: [{ value, n }] }, most first.
async function listsOf(query, orgId, kit, entity, fields) {
  const out = Object.fromEntries(fields.map(f => [f.key, []]));
  if (!fields.length) return out;
  const c = kit.compile(plainDef(entity)), where = [`${c.orgCol} = $1`, ...c.where, ...(c.countWhere ? [c.countWhere] : [])].join(" AND ");
  const parts = fields.map((f, i) => (f.type === "tags" || f.type === "types"
    ? `(SELECT ${i} AS i, x.k, MODE() WITHIN GROUP (ORDER BY x.v) AS v, COUNT(*)::int AS n FROM ${c.from}
         CROSS JOIN LATERAL (SELECT LOWER(t) AS k, MIN(t) AS v FROM jsonb_array_elements_text((${f.sql})::jsonb) t GROUP BY 1) x
        WHERE ${where} AND BTRIM(x.k) <> '' GROUP BY 2 ORDER BY 4 DESC, 2 LIMIT ${MOST + 1})`
    : `(SELECT ${i} AS i, LOWER(${f.sql}) AS k, MODE() WITHIN GROUP (ORDER BY ${f.sql}) AS v, COUNT(*)::int AS n FROM ${c.from}
        WHERE ${where} AND BTRIM(COALESCE(${f.sql}, '')) <> '' GROUP BY 2 ORDER BY 4 DESC, 2 LIMIT ${MOST + 1})`));
  const internal = require("../donors/donorTags").isInternalTag;   // DATA-1: an import's own flags are not tags a person picks
  for (const r of await query(parts.join(" UNION ALL "), [orgId])) {
    const f = fields[r.i];
    if (!(f.key === "tags" && internal(r.v))) out[f.key].push({ value: r.v, n: r.n });
  }
  return out;
}

const fundsOf = (query, orgId) => query("SELECT id, name, retired_at IS NOT NULL AS retired FROM fin_funds WHERE org_id = $1 ORDER BY LOWER(name), id LIMIT 2000", [orgId]);

// "Gave to a fund" and "How they gave": each choice with its count in each window, and every fund by name.
async function givenChoices(query, orgId, kit, kind) {
  const c = kit.compile(plainDef("people")), where = [`${c.orgCol} = $1`, ...c.where].join(" AND ");
  const windows = { ...kit.periods, ever: null };
  const [rows, funds] = await Promise.all([query(peoplePerChoice(kind, { from: c.from, where }, windows), [orgId]), kind === "fund" ? fundsOf(query, orgId) : []]);
  const nOf = r => Object.fromEntries(Object.keys(windows).map(k => [k, r ? r[k] : 0]));
  const list = kind === "fund" ? funds.map(f => ({ value: f.id, label: f.name, retired: f.retired, n: nOf(rows.find(r => r.k === f.id)) }))
    .filter(f => !f.retired || f.n.ever > 0).map(({ retired, ...f }) => f) : rows.map(r => ({ value: r.v, n: nOf(r) }));
  return list.sort((a, b) => b.n.ever - a.n.ever || String(a.label || a.value).localeCompare(String(b.label || b.value)));
}

// With nothing found: the one filter whose removal brings back the most. { i, count } by index into the top-level rules.
async function nearest(query, orgId, compilerFor, def) {
  await ready();
  const rules = RP.rulesOf(def);
  if (rules.length < 2 || RP.matchOf(def) === "or") return null;
  const defs = rules.map((_, i) => RP.dropRules({ ...plainDef(def.entity), filter: def.filter }, [i]));
  const kit = await compilerFor(orgId, defs), counts = await countMany(query, orgId, kit, defs);
  const i = counts.reduce((best, n, k) => (n > (counts[best] || 0) ? k : best), 0);
  return counts[i] > 0 ? { i, count: counts[i] } : null;
}

function mount(ctx) {
  const { query, rbCompiler, requireAuth, wrap } = ctx;
  const app = routers.r1;

  app.get("/report-builder/choices", LANE.middleware, requireAuth, OS.cached("report-choices", { perUser: false }), wrap(async (req, res) => {
    await ready();
    const orgId = req.user.orgId, entity = String(req.query.entity || "");
    if (!RB.ENTITY_KEYS.includes(entity)) return res.status(400).json({ error: "Steward has no report about that." });
    const asks = [{ entity, filter: { op: "and", rules: [{ field: "gives_monthly" }] } }];
    // The Wealth Score has no choices and no number here, whoever asks: this answer is the org's, not one person's.
    const kit = await rbCompiler(orgId, entity === "people" && req.query.group === "giving" ? asks : []);
    const group = RP.groupsFor(entity, fieldsFor(entity, kit.customDefs, false)).find(g => g.key === req.query.group);
    if (!group) return res.json({ lists: {}, checks: {} });
    const by = kind => group.fields.filter(f => RP.controlOf(entity, f) === kind);
    const boxes = [...by("check").flatMap(f => RP.checksOf(f).map(c => ({ id: `${f.key}:${c.cmp}`, rule: { field: f.key, cmp: c.cmp } }))),
      ...by("yesno").flatMap(f => [true, false].map(v => ({ id: `${f.key}:${v}`, rule: { field: f.key, cmp: "eq", value: v } })))];
    const [lists, counts, funds, methods] = await Promise.all([
      listsOf(query, orgId, kit, entity, by("list")),
      countMany(query, orgId, kit, boxes.map(b => ({ ...plainDef(entity), filter: { op: "and", rules: [b.rule] } }))),
      by("funds").length ? givenChoices(query, orgId, kit, "fund") : null,
      by("methods").length ? givenChoices(query, orgId, kit, "method") : null,
    ]);
    const more = Object.keys(lists).filter(k => lists[k].length > MOST);
    for (const k of more) lists[k].length = MOST;
    res.json({ lists: { ...lists, ...(funds ? { [by("funds")[0].key]: funds } : {}), ...(methods ? { [by("methods")[0].key]: methods } : {}) },
      checks: Object.fromEntries(boxes.map((b, i) => [b.id, counts[i]])), more });
  }));

  // Her sentence, read. A GET: it changes nothing, and nothing outside this process is asked.
  app.get("/report-builder/read", LANE.middleware, requireAuth, wrap(async (req, res) => {
    await ready();
    const orgId = req.user.orgId, text = String(req.query.text || "").slice(0, 300);
    const entity = RW.aboutWhat(text), kit = await rbCompiler(orgId, []);
    const fields = fieldsFor(entity, kit.customDefs, await mayWealth(req));
    const wanted = fields.filter(f => !f.custom && RP.controlOf(entity, f) === "list" && f.type !== "types");
    const lists = await listsOf(query, orgId, kit, entity, wanted);
    for (const k of Object.keys(lists)) lists[k] = lists[k].map(x => ({ value: x.value, label: x.value }));
    if (entity === "people") {
      const [funds, methods] = await Promise.all([fundsOf(query, orgId), givenChoices(query, orgId, kit, "method")]);
      lists.gave_to_fund = funds.map(f => ({ value: f.id, label: f.name }));
      lists.gave_by_method = methods.map(m => ({ value: m.value, label: m.value }));
    }
    const out = RW.readPhrase(text, { lists: { [entity]: lists }, fields: { [entity]: fields }, today: kit.tokens.today, starters: RB.STARTERS });
    // Whatever was read must run: a definition that would not is said to be unread, never sent on.
    const ok = kit.compile(out.definition).ok;
    res.json(ok ? { ...out, note: RW.unreadWords(out) } : { definition: RP.newReport(entity), read: 0, none: true, unread: [text], note: RW.unreadWords({ none: true, unread: [text] }) });
  }));
}

module.exports = { routers, mount, nearest, fieldsFor };
