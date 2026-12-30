// server/core/fundPlaces.js · FIX-170. EVERY PLACE A FUND IS NAMED.
//
// One list, read by a fund merge and its Undo (server/finance/fundMerge.js) and by removing a fund (server/removal/removal.js), so
// a merge moves what the count said and a fund still in use is never deleted. A new column or document that keeps a fund goes here;
// tests/fix170-merged-funds.test.js searches the whole database for a merged fund's id, and is red until it does.
//   REFS     a column that holds one fund's id. `key` names the row
//   INSIDE   JSON that has funds somewhere in it. `key` names the row, `cols` hold the documents
// Not here, on purpose: history (the audit trail, a page's earlier versions, signals), which says what was true that day, and
// bookkeeping_connections.mapping, which says which QuickBooks account each fund uses and is decided on that screen.
"use strict";
const KEPT = require("./keptFund");

const REFS = [
  { table: "gifts", col: "fund_id", key: "id", words: ["gift", "gifts"] },
  { table: "gift_fund_lines", col: "fund_id", key: "id", words: ["gift line", "gift lines"] },
  { table: "fin_transactions", col: "fund_id", key: "id", words: ["ledger row", "ledger rows"] },
  { table: "giving_pages", col: "fund_id", key: "id", words: ["giving page", "giving pages"] },
  { table: "recurring_subscriptions", col: "fund_id", key: "id", words: ["recurring gift", "recurring gifts"] },
  { table: "offline_recurring_plans", col: "fund_id", key: "id", words: ["recurring gift", "recurring gifts"] },
  { table: "grants", col: "fund_id", key: "id", words: ["grant", "grants"] },
  { table: "opportunities", col: "fund_id", key: "id", words: ["ask", "asks"] },
  { table: "budgets", col: "fund_id", key: "id", words: ["budget line", "budget lines"] },
  { table: "giving_sources", col: "default_fund_id", key: "id", words: ["giving source", "giving sources"] },
  { table: "recurring_proposals", col: "proposed_fund_id", key: "id", words: ["recurring proposal", "recurring proposals"] },
  { table: "old_report_fund_maps", col: "fund_id", key: "id", words: ["report mapping", "report mappings"] },
  { table: "qbo_read_lines", col: "fund_id", key: "id", words: ["QuickBooks line", "QuickBooks lines"] },
  { table: "books_check_rows", col: "fund_id", key: "id", words: ["QuickBooks check row", "QuickBooks check rows"] },
  { table: "capture_fund_words", col: "fund_id", key: "phrase", words: ["memo word", "memo words"] },
];
const INSIDE = [
  { table: "giving_pages", key: "id", cols: ["form_config", "draft_settings", "draft", "published"], words: ["giving page", "giving pages"] },
  { table: "portal_pages", key: "org_id", cols: ["draft", "published"], words: ["portal fund card", "portal fund cards"], blocks: true },   // each card counted once
  { table: "impact_updates", key: "id", cols: ["targets"], words: ["impact update", "impact updates"] },
  { table: "cultivation_templates", key: "id", cols: ["trigger_filters"], words: ["journey", "journeys"] },
  { table: "saved_reports", key: "id", cols: ["definition"], words: ["saved report", "saved reports"] },
  { table: "saved_dashboards", key: "id", cols: ["filters", "tiles"], words: ["dashboard", "dashboards"] },
  { table: "donor_list_views", key: "id", cols: ["filters"], words: ["saved view", "saved views"] },
  { table: "audiences", key: "id", cols: ["rules"], words: ["group", "groups"] },
];
// The id in quotes, as JSON writes it. One parameter: the ids.
const names = cols => `EXISTS (SELECT 1 FROM unnest(?::text[]) f(id) WHERE ${cols.map(c => `position('"' || f.id || '"' in ${c}::text) > 0`).join(" OR ")})`;
const MISSING = new Set(["42P01", "42703"]);   // a table this database hasn't built yet
const counted = async (query, sql, args) => { try { return await query(sql, args); } catch (e) { if (MISSING.has(e.code)) return []; throw e; } };

// How many rows of each table name one of these funds, a row once however many times it does: { giving_pages: 5, … }.
async function countNamed(query, orgId, ids) {
  const counts = {};
  for (const t of [...new Set([...REFS, ...INSIDE].map(r => r.table))]) {
    const ref = REFS.find(r => r.table === t), doc = INSIDE.find(r => r.table === t);
    if (doc && doc.blocks) {
      const away = new Map(ids.map(id => [id, "-"])), blocks = new Set();
      for (const row of await counted(query, `SELECT ${doc.cols.join(", ")} FROM ${t} WHERE org_id = ? AND ${names(doc.cols)}`, [orgId, ids]))
        for (const c of doc.cols) for (const [i, w] of (Array.isArray(row[c]) ? row[c] : []).entries()) if (KEPT.remap(away, [w]).changes.length) blocks.add((w && w.id) || `${c} ${i}`);
      counts[t] = blocks.size;
      continue;
    }
    const where = [ref && `${ref.col} = ANY(?::text[])`, doc && names(doc.cols)].filter(Boolean);
    const [n] = await counted(query, `SELECT COUNT(*)::int AS n FROM ${t} WHERE org_id = ? AND (${where.join(" OR ")})`, [orgId, ...where.map(() => ids)]);
    counts[t] = Number(n && n.n) || 0;
  }
  return counts;
}
// What still sends money to a fund, and what else names it, for the box that asks before it is removed. A page sends gifts to it when its
// fund or its form names it and it isn't archived; a page with it only in changes that wait, or archived, is named with `also`.
const PAGES = "giving_pages", CARD_PLANS = "recurring_subscriptions", HAND_PLANS = "offline_recurring_plans", NOT_ALSO = ["gifts", "gift_fund_lines", PAGES, CARD_PLANS, HAND_PLANS];
async function usedBy(query, orgId, id) {
  const counts = await countNamed(query, orgId, [id]);
  const pages = !counts[PAGES] ? [] : await query(`SELECT title FROM ${PAGES} WHERE org_id = ? AND status <> 'archived' AND (fund_id = ? OR ${names(["form_config"])}) ORDER BY created_at, id`, [orgId, id, [id]]);
  const plans = !(counts[CARD_PLANS] || counts[HAND_PLANS]) ? [] : await query(`SELECT interval IN ('month', 'monthly') AS monthly FROM ${CARD_PLANS} WHERE org_id = ? AND fund_id = ? AND status <> 'canceled'
      UNION ALL SELECT frequency = 'monthly' FROM ${HAND_PLANS} WHERE org_id = ? AND fund_id = ? AND status <> 'canceled'`, [orgId, id, orgId, id]);
  const also = Object.fromEntries(Object.entries(counts).filter(([t]) => !NOT_ALSO.includes(t)));
  also[PAGES] = counts[PAGES] - pages.length;
  also[CARD_PLANS] = (counts[CARD_PLANS] || 0) + (counts[HAND_PLANS] || 0) - plans.length;
  return { pages: pages.map(p => String(p.title || "").trim() || "a page with no title"), plans: plans.length, monthly: plans.every(p => p.monthly), also: inWords(also), alsoOne: Object.values(also).reduce((a, b) => a + b, 0) === 1,
    any: Object.values(counts).some(Boolean) };
}
const inUse = async (query, orgId, id) => Object.values(await countNamed(query, orgId, [id])).some(Boolean);
const plural = (n, [one, many]) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const list = parts => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
// "1 gift, 1 ledger row, 5 giving pages and 2 recurring gifts": two tables that are one thing to her are one count.
function inWords(counts, extra = []) {
  const by = new Map();
  for (const { table, words } of [...REFS, ...INSIDE]) if (counts[table]) {
    const had = by.get(words[1]) || { words, tables: new Set(), n: 0 };
    if (!had.tables.has(table)) { had.tables.add(table); had.n += counts[table]; }
    by.set(words[1], had);
  }
  return list([...by.values()].map(b => plural(b.n, b.words)).concat(extra));
}

// The pages a merge or its Undo may write, held before any is read, by id: an autosave under way is waited for, and the next waits.
async function holdPages(client, orgId, { queryTx }) {
  for (const t of ["giving_pages", "portal_pages"]) await queryTx(client, `SELECT 1 FROM ${t} WHERE org_id = ? ORDER BY ${t === "giving_pages" ? "id" : "org_id"} FOR NO KEY UPDATE`, [orgId]);
}
// L = { orgId, keeperId, mergeIds }. Answers what it changed, for the merge's own row: [{ table, key, col, changes }].
async function moveInside(client, L, { queryTx, runTx }) {
  const away = new Map(L.mergeIds.map(id => [id, L.keeperId])), out = [];
  for (const { table, key, cols } of INSIDE) {
    const rows = await queryTx(client, `SELECT ${key}::text AS key, ${cols.join(", ")} FROM ${table} WHERE org_id = ? AND ${names(cols)} ORDER BY ${key} FOR NO KEY UPDATE`, [L.orgId, L.mergeIds]);
    for (const row of rows) for (const col of cols) {
      const { doc, changes } = KEPT.remap(away, row[col]);
      if (!changes.length) continue;
      await runTx(client, `UPDATE ${table} SET ${col} = ?::jsonb WHERE org_id = ? AND ${key} = ?`, [JSON.stringify(doc), L.orgId, row.key]);
      out.push({ table, key: row.key, col, changes });
    }
  }
  return out;
}
// Undo: each place goes back where it still says what the merge wrote. Answers, per table, the rows with a place she changed since
// ({ left }) and the rows something went back on ({ back }). A draft that was published or thrown away is no place any more: its row is
// counted only when nothing else on it went back.
async function moveBack(client, orgId, inside, { queryTx, runTx }) {
  const left = new Map(), back = new Map(), gone = new Map();
  const add = (m, t, k) => (m.get(t) || m.set(t, new Set()).get(t)).add(k);
  for (const { table, key, col, changes } of inside || []) {
    const spec = INSIDE.find(i => i.table === table);
    if (!spec || !spec.cols.includes(col)) continue;
    const [row] = await queryTx(client, `SELECT ${col} AS doc FROM ${table} WHERE org_id = ? AND ${spec.key} = ? FOR NO KEY UPDATE`, [orgId, key]);
    if (!row) continue;   // deleted since
    if (row.doc === null) { add(gone, table, key); continue; }
    const r = KEPT.unmap(row.doc, changes);
    if (r.left) add(left, table, key);
    if (!r.back) continue;
    add(back, table, key);
    await runTx(client, `UPDATE ${table} SET ${col} = ?::jsonb WHERE org_id = ? AND ${spec.key} = ?`, [JSON.stringify(r.doc), orgId, key]);
  }
  return { left, back, gone };
}
// A draft a merge rewrote is published. What it said is live now, so its places in the merge's list go live with it, and Undo finds them there.
// Two steps, because the merge is held before the page, as its Undo holds them: draftsOf first, wentLive once the page is published.
// `settings`, `blocks`: the drafts as they were published. `on`: the page's id, or the organization's for its donor portal.
async function draftsOf(query, orgId, table, on) {
  const rows = await query("SELECT id, funds FROM fund_merges WHERE org_id = ? AND undone_at IS NULL AND funds->'inside' @> ?::jsonb ORDER BY id FOR UPDATE", [orgId, JSON.stringify([{ table, key: on }])]);
  return rows.map(r => ({ id: r.id, funds: r.funds, table, on }));
}
async function wentLive(run, held, { settings, blocks }) {
  for (const { id, funds, table, on } of held) {
    const mine = col => (funds.inside || []).filter(x => x.table === table && x.key === on && x.col === col).flatMap(x => x.changes);
    const live = (col, changes) => {   // the draft's word replaces what was live at the same place
      if (!changes.length) return;
      const at = new Set(changes.map(c => JSON.stringify(c.path))), kept = mine(col).filter(c => !at.has(JSON.stringify(c.path)));
      funds.inside = [...funds.inside.filter(x => !(x.table === table && x.key === on && x.col === col)), { table, key: on, col, changes: [...kept, ...changes] }];
    };
    const said = (doc, col) => (doc ? mine(col).filter(c => KEPT.unmap(doc, [c]).back) : []);   // what she changed in the draft since is hers
    const waited = said(settings, "draft_settings"), shown = said(blocks, "draft");
    if (!waited.length && !shown.length) continue;
    live("published", shown);
    live("form_config", waited.filter(c => c.path[0] === "form").map(c => ({ ...c, path: c.path.slice(1) })));
    const own = waited.find(c => c.path.length === 1 && c.path[0] === "fundId");
    if (own) {
      const pages = Object.fromEntries(Object.entries((funds.split || {}).giving_pages || {}).map(([f, keys]) => [f, keys.filter(k => k !== on)]));
      funds.split = { ...funds.split, giving_pages: { ...pages, [own.was]: [...(pages[own.was] || []), on] } };
    }
    if (waited.length) funds.inside = funds.inside.map(x => (x.table === table && x.key === on && x.col === "draft_settings" ? { ...x, changes: x.changes.filter(c => !waited.includes(c)) } : x)).filter(x => x.changes.length);
    await run("UPDATE fund_merges SET funds = ?::jsonb WHERE id = ?", [JSON.stringify(funds), id]);
  }
}
// The draft is thrown away instead: its places are nobody's any more, so a draft started later isn't taken for it.
async function thrownAway(run, held) {
  for (const { id, funds, table, on } of held)
    await run("UPDATE fund_merges SET funds = ?::jsonb WHERE id = ?", [JSON.stringify({ ...funds, inside: funds.inside.filter(x => !(x.table === table && x.key === on && x.col === "draft_settings")) }), id]);
}
const wordsFor = table => [...REFS, ...INSIDE].find(r => r.table === table).words;

// The merge that put away the fund an older merge kept, and still stands: { was, now }, the two funds' names. Undone in the wrong order,
// the older one's rows would be looked for on a fund nothing is on any more.
async function mergedOn(client, orgId, m, { queryTx }) {
  const [on] = await queryTx(client, `SELECT a.name AS was, b.name AS now FROM fund_merges l JOIN fin_funds a ON a.id = ? JOIN fin_funds b ON b.id = l.keeper_id
     WHERE l.org_id = ? AND l.undone_at IS NULL AND l.id <> ? AND l.merged_ids @> to_jsonb(a.id) AND a.retired_at IS NOT NULL ORDER BY l.created_at DESC LIMIT 1`, [m.keeper_id, orgId, m.id]);
  return on || null;
}

// An Undo: the other names this merge gave the kept fund come off, and no more. One it had before, one she added since, and one another
// merge that still stands gave it too, all stay.
async function dropNames(client, orgId, m, funds, { queryTx, runTx }) {
  const others = await queryTx(client, "SELECT funds FROM fund_merges WHERE org_id = ? AND keeper_id = ? AND undone_at IS NULL AND id <> ?", [orgId, m.keeper_id, m.id]);
  const had = new Set([...((funds.keeper || {}).aliases || []), ...others.flatMap(o => ((o.funds || {}).merged || []).map(f => f.name))]);
  const off = new Set((funds.merged || []).map(f => f.name).filter(n => !had.has(n)));
  const [now] = await queryTx(client, "SELECT aliases FROM fin_funds WHERE id = ? AND org_id = ?", [m.keeper_id, orgId]);
  const keep = (Array.isArray(now && now.aliases) ? now.aliases : []).filter(n => !off.has(n));
  await runTx(client, "UPDATE fin_funds SET aliases = ?::jsonb WHERE id = ? AND org_id = ?", [keep.length ? JSON.stringify(keep) : null, m.keeper_id, orgId]);
}

module.exports = { REFS, INSIDE, mergedOn, dropNames, MISSING, countNamed, usedBy, inUse, inWords, list, plural, holdPages, moveInside, moveBack, draftsOf, wentLive, thrownAway, wordsFor };
