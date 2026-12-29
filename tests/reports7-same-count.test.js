// tests/reports7-same-count.test.js · REPORTS-7. THE SAME COUNT IN EVERY PLACE.
// guards: INV-1 (docs/INVARIANTS.md)
//
// The one new test of the build, and it guards donor data: "gave last year, not this year" is the list
// a director works from, and the report builder can now say it as a sentence. So for that sentence:
//   §1 the sentence's answer (GET /report-builder/run countOnly), the row on the Reports page (GET /reports/answers), the builder's table (the same run with
//      rows), the report itself (GET /reports/lybunt) and its ready-made twin (std:lybunt) name the same
//      people, and as many as a count by hand from the gifts planted, in an org whose fiscal year starts in
//      July AND one whose year starts in January. People are planted on every month of 30, more of them on
//      some months than others, so a window shifted by any number of months counts a different number,
//      plus the edges: the first and last day of each year, a soft credit, a deleted person, a sample one.
//   §2 a saved report over "this year" ({{fyStart}}) uses the org's own year, not July's.
//   §3 the new words are org-scoped (another org's fund finds nobody here) and a viewer counts no more.
//   §4 every saved report shape opens in the sentence and saves back unchanged (lib/reportSentence.js).
// Planted and seen red (docs/history/REPORTS-7.md): the sentence's windows as calendar years (the July org
// goes red); rbTokens back on July for every org (the January org goes red); a word that drops the rule
// it does not understand on save (§4 red).
//
// REPORTS-9 (§5 to §10): the filters she checks, the number beside each and the words she writes are three ways to one count.
// Planted and seen red (docs/history/REPORTS-9.md): $500 left out of "$500 or more" (§5); a second city replacing the first
// (§6); the choices read without the org (§6 and §8); a nested rule dropped when a box is checked (§7); "not" read as its
// opposite (§9); a moved column put back where it was, and a cell of tags left as code (§10).
//
// REPORTS-9 part 2 (§11 to §13): what the box offers is read whole by ordinary code; an amount or a date stays with the words
// it belongs to; and nothing AI answers is on the report unless her words, the catalogue and this org's own lists hold it.
// Planted and seen red (docs/history/REPORTS-9.md): an amount taken without the words before it (§12); a number AI made up
// kept; a "not" AI turned round kept; half a clause kept as if it were the whole; a tag this org does not have kept (§13).
// the calendar-year organization has too few gifts this year to count on January 1
const PIN = require("./lib/pinnedStack");
if (!PIN.runPinnedOrContinue(__filename, { at: () => PIN.nextCalendarNoon("11-17") })) return;
const bcrypt = require("bcryptjs");
const { testNow, RealDate } = require("./clock");
const orgTime = require("../shared/numbers/orgTime");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { settled } = require("./lib/settledAnswer");   // FIX-90: a stored report is read once it says it is current

const check = (cond, name, extra) => ok(name, cond, extra);
const PW = "loadtest1234";
const ORGS = [{ id: "org_rp7_jul", month: 7, slug: "rp7-jul" }, { id: "org_rp7_jan", month: 1, slug: "rp7-jan" }];
const TABLES = ["custom_field_defs", "saved_reports", "gift_fund_lines", "gifts", "fin_funds", "donors", "users"];
async function reset() {
  for (const o of ORGS) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o.id]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o.id]).catch(() => {});
  }
}
// jsonb keeps no key order, so two definitions are compared with their keys sorted.
const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
const START = { entity: "people", columns: ["name", "largest_gift", "last_gift_date", "lifetime", "email"],
  filter: { op: "and", rules: [{ field: "gave_last_year", cmp: "yes" }, { field: "gave_this_year", cmp: "no" }] }, sort: { field: "largest_gift", dir: "desc" } };

// Plant one org's people and return the ids a hand count puts on the list.
async function plant(o) {
  const org = { timezone: "America/New_York", vocabulary_json: JSON.stringify({ fiscal_year_start_month: o.month }) };
  const cy = orgTime.orgPeriodBounds(org, "fiscal_year", 0), ly = orgTime.orgPeriodBounds(org, "fiscal_year", -1);
  const today = orgTime.orgToday(org);
  let n = 0;
  const gifts = [];   // [personId, date, amount, type]
  const person = async (opts = {}) => {
    const id = `d_${o.slug}_${++n}`;
    await q(`INSERT INTO donors (id,org_id,name,email,is_sample,deleted_at,created_at) VALUES ($1,$2,$3,$4,$5,$6,NOW() - INTERVAL '1200 days')`,
      [id, o.id, `Person ${n}`, `p${n}@${o.slug}.example.org`, !!opts.sample, opts.deleted ? new RealDate(testNow()).toISOString() : null]);
    return id;
  };
  const gift = (pid, date, amount = 100, type = "cash") => gifts.push([pid, date, amount, type]);
  // Every month of the last 30, on the 10th, 1 to 4 people each (month index mod 4, plus one).
  const [ty, tm] = today.split("-").map(Number);
  for (let k = 0; k < 30; k++) {
    const idx = ty * 12 + (tm - 1) - k, y = Math.floor(idx / 12), m = idx % 12 + 1;
    const day = `${y}-${String(m).padStart(2, "0")}-10`;
    if (day > today) continue;
    for (let j = 0; j < (k % 4) + 1; j++) gift(await person(), day, 50 + k);
  }
  // The edges.
  gift(await person(), ly.start, 300);                                  // the first day of last year: on
  gift(await person(), ly.end, 310);                                    // the last day of last year: on
  gift(await person(), orgTime.addDays(ly.start, -1), 320);             // the day before last year: off
  gift(await person(), cy.start, 330);                                  // the first day of this year only: off
  { const p = await person(); gift(p, ly.start, 340); gift(p, cy.start, 20); }               // both years: off
  { const p = await person(); gift(p, ly.end, 350); gift(p, cy.start, 400, "soft credit"); } // a soft credit this year is not giving: on
  gift(await person(), ly.start, 360, "soft credit");                   // only a soft credit last year: off
  gift(await person({ deleted: true }), ly.start, 370);                 // deleted: off
  gift(await person({ sample: true }), ly.start, 380);                  // sample: off
  let gi = 0;
  for (const [pid, date, amount, type] of gifts)
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_at) VALUES ($1,$2,$3,$4,$5,$6,NOW())`, [`g_${o.slug}_${++gi}`, o.id, pid, amount, date, type]);
  // The stored first-gift day each person's rollup would hold (§2 reads it, as First-time donors this year does).
  await q(`UPDATE donors d SET first_gift_date = (SELECT MIN(g.date) FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.type <> 'soft credit') WHERE d.org_id = $1`, [o.id]);
  // By hand: alive, not sample, a gift (not a soft credit) in last year, none in this year.
  const live = new Set((await q(`SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND is_sample IS NOT TRUE`, [o.id])).map(r => r.id));
  const gave = (pid, w) => gifts.some(g => g[0] === pid && g[3] !== "soft credit" && g[1] >= w.start && g[1] <= w.end);
  const want = [...live].filter(pid => gave(pid, ly) && !gave(pid, cy));
  return { want, cy, ly, today };
}

(async () => {
  console.log("reports7-same-count");
  await reset();
  const hash = bcrypt.hashSync(PW, 4);
  const toks = {};
  for (const o of ORGS) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json,created_at,onboarded_at)
             VALUES ($1,$2,$3,1,'active','growth','America/New_York',$4,NOW() - INTERVAL '1200 days',NOW())`,
      [o.id, `Count Check ${o.month === 7 ? "July" : "January"}`, o.slug, JSON.stringify({ fiscal_year_start_month: o.month })]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Count Admin','admin')`, ["u_" + o.slug, o.id, `admin@${o.slug}.example.org`, hash]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Count Viewer','viewer')`, ["uv_" + o.slug, o.id, `viewer@${o.slug}.example.org`, hash]);
    o.fix = await plant(o);
    toks[o.id] = await login(`admin@${o.slug}.example.org`);
  }

  // §1 — the sentence, the builder's table, the report and its twin agree, with the hand count.
  for (const o of ORGS) {
    const tag = o.month === 7 ? "July year" : "January year";
    const tok = toks[o.id], want = o.fix.want;
    // The box and the builder's table ask with a GET (a POST is a write to the app); the POST stays for old callers.
    const count = await api("GET", `/report-builder/run?definition=${encodeURIComponent(JSON.stringify(START))}&countOnly=1`, tok);
    const table = await api("GET", `/report-builder/run?definition=${encodeURIComponent(JSON.stringify(START))}`, tok);
    const posted = await api("POST", "/report-builder/run", tok, { definition: START, countOnly: true });
    const report = await api("GET", "/reports/lybunt?yearMode=fiscal", tok);
    const twin = await api("GET", "/saved-reports/std:lybunt/run", tok);
    const tableIds = (table.body.rows || []).map(r => r._pid);
    const reportIds = (report.body.rows || []).map(r => r.id);
    const twinIds = (twin.body.rows || []).map(r => r._pid);
    check(want.length > 10, `§1 ${tag}: the plant puts people on the list (${want.length})`);
    check(count.status === 200 && count.body.totals && count.body.totals.count === want.length && !count.body.rows,
      `§1 ${tag}: the sentence counts ${want.length}, as by hand`, JSON.stringify(count.body).slice(0, 300));
    check(posted.status === 200 && posted.body.totals && posted.body.totals.count === want.length, `§1 ${tag}: the same run sent as a POST counts the same`, JSON.stringify(posted.body).slice(0, 200));
    check(table.status === 200 && table.body.totals.count === want.length && sameSet(tableIds, want), `§1 ${tag}: the builder's table lists the same people`, `${table.body.totals && table.body.totals.count} vs ${want.length}`);
    check(report.status === 200 && sameSet(reportIds, want), `§1 ${tag}: the report itself lists the same people`, `${reportIds.length} vs ${want.length}`);
    check(report.body.figures && report.body.figures.people && report.body.figures.people.value === want.length, `§1 ${tag}: the report's own count figure says the same`, JSON.stringify(report.body.figures && report.body.figures.people && report.body.figures.people.value));
    // REPORTS-7 item 5: the row on the Reports page, read from the stored answers (the worker works it out; a
    // read before then says nothing, never another number).
    let row = null, firstRead = null;
    for (let k = 0; k < 60 && !row; k++) {
      const r = await api("GET", "/reports/answers", tok);
      if (firstRead == null) firstRead = r.body;
      if (r.status === 200 && r.body.answers && r.body.answers.lybunt) row = r.body.answers.lybunt;
      else await new Promise(res => setTimeout(res, 500));
    }
    check(firstRead && (!firstRead.answers.lybunt || firstRead.answers.lybunt.value === want.length), `§1 ${tag}: the row's first read says ${want.length} or nothing, never another number`, JSON.stringify(firstRead && firstRead.answers.lybunt));
    check(row && row.kind === "count" && row.value === want.length, `§1 ${tag}: the row on the Reports page says ${want.length}`, JSON.stringify(row));
    check(twin.status === 200 && sameSet(twinIds, want), `§1 ${tag}: the ready-made report lists the same people`, `${twinIds.length} vs ${want.length}`);
    check(report.body.currentPeriod && report.body.currentPeriod.from === o.fix.cy.start && report.body.priorPeriod.from === o.fix.ly.start,
      `§1 ${tag}: the report's years are the org's (${o.fix.ly.start} and ${o.fix.cy.start})`, JSON.stringify([report.body.currentPeriod, report.body.priorPeriod]));
  }

  // §2 — a saved "this year" is the org's year: First-time donors this year from {{fyStart}}.
  for (const o of ORGS) {
    const tag = o.month === 7 ? "July year" : "January year";
    const def = { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "first_gift_date", cmp: "on_or_after", value: "{{fyStart}}" }, { field: "first_gift_date", cmp: "before", value: "{{fyNext}}" }] } };
    const first = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND is_sample IS NOT TRUE AND erased_at IS NULL
                             AND NULLIF(first_gift_date,'') >= $2 AND NULLIF(first_gift_date,'') <= $3`, [o.id, o.fix.cy.start, o.fix.cy.end]);
    const r = await api("POST", "/report-builder/run", toks[o.id], { definition: def, countOnly: true });
    check(r.status === 200 && first[0].n > 5 && r.body.totals.count === first[0].n, `§2 ${tag}: "this year" in a saved report runs from ${o.fix.cy.start}`, `${r.body.totals && r.body.totals.count} vs ${first[0].n}`);
  }

  // §3 — org-scoped words, and a viewer sees no more.
  const [jul, jan] = ORGS;
  await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ('f_rp7_jul','org_rp7_jul','Library Roof'),('f_rp7_jan','org_rp7_jan','Library Roof')`);
  await q(`UPDATE gifts SET fund_id = CASE WHEN org_id = 'org_rp7_jul' THEN 'f_rp7_jul' ELSE 'f_rp7_jan' END WHERE org_id = ANY($1)`, [[jul.id, jan.id]]);
  const fundDef = id => ({ entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "gave_to_fund", cmp: "yes", value: id, period: "ever" }] } });
  const mine = await api("POST", "/report-builder/run", toks[jul.id], { definition: fundDef("f_rp7_jul"), countOnly: true });
  const theirs = await api("POST", "/report-builder/run", toks[jul.id], { definition: fundDef("f_rp7_jan"), countOnly: true });
  check(mine.status === 200 && mine.body.totals.count > 0, `§3 gave to a fund finds this org's givers (${mine.body.totals && mine.body.totals.count})`);
  check(theirs.status === 200 && theirs.body.totals.count === 0, "§3 another org's fund finds nobody here", JSON.stringify(theirs.body.totals));
  for (const field of ["gave_last_year", "gave_this_year", "gives_on_schedule"]) {
    const r = await api("POST", "/report-builder/run", toks[jan.id], { definition: { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field, cmp: "yes" }] } } });
    check(r.status === 200 && (r.body.rows || []).every(x => String(x._pid || "").startsWith("d_rp7-jan_")), `§3 ${field} lists only this org's people`);
  }
  const viewer = await login(`viewer@${jul.slug}.example.org`);
  const vCount = await api("POST", "/report-builder/run", viewer, { definition: START, countOnly: true });
  check(vCount.status === 200 && vCount.body.totals.count === jul.fix.want.length, "§3 a viewer counts the same people, no more", JSON.stringify(vCount.body).slice(0, 200));
  // REPORTS-7 item 5: the row answers are this org's, and only what this person could open.
  await q(`INSERT INTO saved_reports (id, org_id, name, definition, shared, owner_id, created_by, created_by_name)
           SELECT 'rpt_rp7_private', 'org_rp7_jul', 'Admin only', $1, false, id, id, 'test' FROM users WHERE email = $2`, [JSON.stringify(START), `admin@${jul.slug}.example.org`]);
  const answersOf = async (tok, want) => { let b = {}; for (let k = 0; k < 60; k++) { b = (await api("GET", "/reports/answers", tok)).body || {}; if (!want || (b.answers || {})[want]) break; await new Promise(r => setTimeout(r, 500)); } return b.answers || {}; };
  const adminAns = await answersOf(toks[jul.id], "rpt_rp7_private");
  check(adminAns.rpt_rp7_private && adminAns.rpt_rp7_private.totals.count === jul.fix.want.length, "§3 her own private saved report has its answer on her Reports page", JSON.stringify(adminAns.rpt_rp7_private));
  const viewerAns = await answersOf(viewer), janAns = await answersOf(toks[jan.id]);
  check(!("rpt_rp7_private" in viewerAns), "§3 a viewer's Reports page has no answer for someone else's private report", Object.keys(viewerAns).join());
  check(!("rpt_rp7_private" in janAns), "§3 another org's Reports page never has this org's saved report", Object.keys(janAns).join());
  const vMayWealth = (await api("POST", "/report-builder/run", viewer, { definition: { entity: "people", columns: ["name", "wealth_score"] }, countOnly: true })).status !== 403;
  check(vMayWealth || !("std:donors-by-wealth" in viewerAns), "§3 the Wealth Score report's answer follows the same rule as opening it", `${vMayWealth} ${Object.keys(viewerAns).join()}`);
  const vSave = await api("POST", "/saved-reports", viewer, { name: "Viewer try", definition: START });
  check(vSave.status === 403, "§3 a viewer still cannot save a report", vSave.status);
  const asColumn = await api("POST", "/report-builder/run", toks[jul.id], { definition: { entity: "people", columns: ["gave_last_year"] } });
  check(asColumn.status === 400, "§3 a word is a rule, never a column (no SQL comes from the client)", asColumn.status);

  // §4 — every saved report shape opens in the sentence and saves back unchanged.
  const S = await import("../client/src/lib/reportSentence.js");
  const cat = (await api("GET", "/report-builder/catalogue", toks[jul.id])).body;
  const shapes = [START, ...cat.starters.map(s => s.def), cat.start,
    { entity: "people", columns: ["name"] },
    { entity: "people", columns: ["name", "city"], filter: { op: "or", rules: [{ field: "city", cmp: "eq", value: "Salem" }, { field: "tags", cmp: "contains", value: "board" }] } },
    { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "gave_last_year", cmp: "yes" }, { op: "or", rules: [{ field: "city", cmp: "eq", value: "Salem" }, { op: "and", rules: [{ field: "lifetime", cmp: "gt", value: 500 }] }] }] }, sort: { field: "wealth_score", dir: "desc", then: { field: "lifetime", dir: "desc" } }, limit: 25 },
    { entity: "gifts", columns: [], groupBy: "fund", filter: { op: "and", rules: [{ field: "date", cmp: "between", value: ["{{fyStart}}", "{{fyEnd}}"] }] } },
    { entity: "grants", columns: ["funder", "status"], filter: { op: "and", rules: [{ field: "status", cmp: "in", value: ["awarded", "closed"] }] }, sort: { field: "deadline", dir: "asc" } },
    { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "cf:shirt_size", cmp: "eq", value: "L" }, { field: "gave_total", cmp: "no", value: 250, period: "last_12_months" }] } }];
  for (const def of shapes) {
    const frozen = JSON.stringify(def);
    const s = S.sentenceOf(cat, def, {});
    const plain = S.plainPart(def);
    const back = S.toSaved(S.fromSaved(def));
    // A word changed and changed back (the first plain rule) is the definition it was.
    const i = plain.idx[0];
    const round = i == null ? def : S.setRule(S.setRule(def, i, { ...def.filter.rules[i], cmp: "zz" }), i, def.filter.rules[i]);
    check(JSON.stringify(back) === frozen && JSON.stringify(round) === frozen && JSON.stringify(def) === frozen,
      `§4 opens as "${S.sentenceText(cat, def, {}).slice(0, 70)}" and saves back unchanged`, `${s.rules.length} plain, ${s.more} more`);
  }
  // The deep one says its plain part and how many more.
  const deep = S.sentenceOf(cat, shapes.find(d => d.limit === 25), {});
  check(deep.rules.length === 1 && deep.more === 2, "§4 a deep definition shows its plain part, then \"and 2 more rules\"", JSON.stringify(deep));
  check(S.sentenceText(cat, START, {}) === "Show me people who gave last year but not this year, largest gift first", "§4 the starting sentence reads as the mockup's", S.sentenceText(cat, START, {}));

  // ── REPORTS-9 · THE SAME COUNT BY BOX, BY SENTENCE AND BY READY-MADE REPORT ─────────────────────────────────
  // §5 checking boxes, writing the same thing and the ready-made report count the same people in both orgs, and
  //    $500 means $500 is in. §6 two cities in one list are either, and the number beside every choice is the count
  //    the report gives for that choice alone. §7 a saved report with nested rules opens and saves with nothing lost.
  //    §8 an org's choices and what a sentence can read are its own. §9 the plain phrases work with AI off.
  //    §10 columns picked and reordered come back in order, saved and in the file.
  const P = await import("../shared/reportPanel.js"), RB9 = await import("../shared/reportBuilder.js");
  const run9 = async (o, def, more = "") => (await api("GET", `/report-builder/run?definition=${encodeURIComponent(JSON.stringify(def))}${more}`, toks[o.id])).body;
  const read9 = async (o, text) => (await api("GET", `/report-builder/read?text=${encodeURIComponent(text)}`, toks[o.id])).body;
  const field = (entity, key) => cat.entities.find(e => e.key === entity).fields.find(f => f.key === key);
  const idsOf = b => (b.rows || []).map(r => r._pid);
  // FIX-90 item 5 (fleet, 24 Dec): a workbook's pledges were in the report all along. Its chip said "Pledges still owed", the
  // report says "Pledges outstanding", and typing "pledges" answered "I couldn't read that". One name, and the plain words open it.
  {
    const o = ORGS[0], chip = RB9.STARTERS.find(s => s.def && s.def.entity === "pledges"), std = (await api("GET", "/saved-reports/std:pledges-outstanding/run", toks[o.id])).body;
    check(!!chip && chip.label === "Pledges outstanding", "§5 FIX-90: the chip carries the report's own name", chip && chip.label);
    const chipRun = await run9(o, chip.def), heard = [];
    for (const t of ["Pledges outstanding", "pledges", "Pledges still owed", "show me pledges due"]) { const r = await read9(o, t); if (r.none || JSON.stringify(r.definition) !== JSON.stringify(chip.def)) heard.push([t, r]); }
    check(heard.length === 0, "§5 FIX-90: typing pledges, in any of the plain ways, opens that report", JSON.stringify(heard).slice(0, 400));
    const n = b => (b.totals && b.totals.count) ?? b.totalRows ?? (b.rows || []).length;
    check(std.rows && n(chipRun) === n(std), "§5 FIX-90: the chip and the report list the same pledges", JSON.stringify([n(chipRun), n(std)]));
  }
  let nine = 0;
  for (const o of ORGS) {
    await q(`UPDATE orgs SET ai_enabled = false WHERE id = $1`, [o.id]);
    const town = o.month === 7 ? "Julyton" : "Januaryville", tag = o.month === 7 ? "July gala" : "January gala";
    await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ($1,$2,$3)`, [`f9_${o.slug}`, o.id, `${town} Garden`]);
    const add = async ({ city, tags = [], email = null, gifts = [] }) => {
      const id = `d_${o.slug}_nine${++nine}`;
      await q(`INSERT INTO donors (id,org_id,name,email,city,tags,created_at) VALUES ($1,$2,$3,$4,$5,$6,NOW() - INTERVAL '900 days')`, [id, o.id, `Nine ${nine}`, email, city || null, JSON.stringify(tags)]);
      let g = 0;
      for (const [date, amount, type = "cash", method = null, fund = null] of gifts)
        await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`, [`g_${id}_${++g}`, o.id, id, amount, date, type, method, fund]);
      return id;
    };
    const { ly, cy } = o.fix;
    // The org's own fields: one called "Tags" too, an amount (stored in cents) and a pick-several.
    for (const [key, label, type, options] of [["own_tags", "Tags", "select", ["Red", "Blue"]], ["pledge_goal", "Goal", "money", []], ["likes", "Likes", "multi_select", ["Art", "Music"]]])
      await q(`INSERT INTO custom_field_defs (id,org_id,entity,key,label,type,options) VALUES ($1,$2,'donor',$3,$4,$5,$6)`, [`cfd_${o.slug}_${key}`, o.id, key, label, type, JSON.stringify(options)]);
    o.nine = {
      town, tag,
      exact: await add({ city: town, tags: [tag], email: "x@nine.example.org", gifts: [[ly.start, 250, "cash", "Check"], [ly.end, 250, "cash", "check", `f9_${o.slug}`]] }),   // exactly $500 last year, in two gifts
      under: await add({ city: town, gifts: [[ly.start, 499.99, "cash", "card"]] }),
      soft: await add({ city: "Salem", gifts: [[ly.start, 400], [ly.end, 100, "soft credit"]] }),       // $400 of money: not $500
      over: await add({ city: "salem", tags: [tag, "Board"], gifts: [[ly.start, 900, "cash", "ach", `f9_${o.slug}`]] }),
      both: await add({ city: "Dayton", tags: [tag], gifts: [[ly.start, 900], [cy.start, 5]] }),        // gave this year too
      never: await add({ city: "Dayton" }),
    };
  }
  for (const o of ORGS) {
    await q(`UPDATE donors SET custom_fields = '{"own_tags":"Red","pledge_goal":50000,"likes":["Art","Music"]}'::jsonb WHERE id = $1`, [o.nine.exact]);
    await q(`UPDATE donors SET custom_fields = '{"own_tags":"Blue","pledge_goal":49999,"likes":["Music"]}'::jsonb WHERE id = $1`, [o.nine.over]);
  }
  Object.assign(cat, (await api("GET", "/report-builder/catalogue", toks[jul.id])).body);
  const boxesDef = () => { let d = P.newReport("people"); d = P.toggleCheck(d, { field: "gave_last_year", cmp: "yes" }); return P.toggleCheck(d, { field: "gave_this_year", cmp: "no" }); };
  for (const o of ORGS) {
    const tag = o.month === 7 ? "July year" : "January year", N = o.nine;
    const hand = o.fix.want.length + 4;   // the four just planted who gave last year and not this year
    const boxes = await run9(o, boxesDef()), wrote = await read9(o, "People who gave last year but not this year"), said = await run9(o, wrote.definition), made = await run9(o, RB9.STARTERS.find(s => s.label === "Gave last year, not this year").def);
    const report = (await settled(() => api("GET", "/reports/lybunt?yearMode=fiscal", toks[o.id]))).body;   // four people were just planted: read once it no longer says it is being updated
    check(boxes.totals && boxes.totals.count === hand && sameSet(idsOf(boxes), idsOf(said)) && sameSet(idsOf(boxes), idsOf(made)) && sameSet(idsOf(boxes), (report.rows || []).map(r => r.id)),
      `§5 ${tag}: boxes, the sentence, the starter and the report itself name the same ${hand} people`, JSON.stringify([boxes.totals, said.totals, made.totals, (report.rows || []).length]));
    check(P.hasCheck(wrote.definition, { field: "gave_last_year", cmp: "yes" }) && P.hasCheck(wrote.definition, { field: "gave_this_year", cmp: "no" }) && !wrote.unread.length, `§5 ${tag}: the sentence shows as the same two boxes, checked`, JSON.stringify(wrote));
    // The dollars beside the count: what these people gave last year, from the gifts by hand.
    const [byHand] = await q(`SELECT ROUND(SUM(amount) * 100)::bigint AS c FROM gifts WHERE org_id = $1 AND donor_id = ANY($2) AND date >= $3 AND date <= $4 AND type <> 'soft credit'`, [o.id, idsOf(boxes), o.fix.ly.start, o.fix.ly.end]);
    check(boxes.totals.money && boxes.totals.money.window === "last_year" && boxes.totals.money.cents === Number(byHand.c), `§5 ${tag}: the dollars are what they gave last year, to the cent`, JSON.stringify([boxes.totals.money, byHand]));
    let five = P.setRange(boxesDef(), "people", field("people", "gave_between"), 500, "");
    five = P.setPeriod(five, "people", field("people", "gave_between"), "last_year");
    const byBox = await run9(o, five), bySentence = await run9(o, (await read9(o, "people who gave over $500 last year but not this year")).definition);
    check(sameSet(idsOf(byBox), [N.exact, N.over]) && sameSet(idsOf(bySentence), idsOf(byBox)), `§5 ${tag}: $500 or more last year has exactly $500 in it, not $499.99 and not a soft credit`, JSON.stringify([idsOf(byBox), idsOf(bySentence)]));
    const more = await run9(o, { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "gave_total", cmp: "yes", value: 500, period: "last_year" }] } });
    check(sameSet(idsOf(more), [N.over, N.both]), `§5 ${tag}: "gave over $500" in a saved report still leaves out exactly $500`, JSON.stringify(idsOf(more)));

    // §6
    const city = field("people", "city"), tags = field("people", "tags");
    const one = P.toggleValue(P.newReport("people"), "people", city, N.town), two = P.toggleValue(one, "people", city, "Salem"), tagged = P.toggleValue(two, "people", tags, N.tag);
    const [r1, r2, r3] = [await run9(o, one), await run9(o, two), await run9(o, tagged)];
    check(sameSet(idsOf(r1), [N.exact, N.under]) && sameSet(idsOf(r2), [N.exact, N.under, N.soft, N.over]) && sameSet(idsOf(r3), [N.exact, N.over]), `§6 ${tag}: two cities are either one, and a tag then narrows them`, JSON.stringify([r1.totals, r2.totals, r3.totals]));
    const goal = field("people", "cf:pledge_goal"), likes = field("people", "cf:likes");
    check(sameSet(idsOf(await run9(o, P.setRange(P.newReport("people"), "people", goal, 500, ""))), [N.exact]) && sameSet(idsOf(await run9(o, P.toggleValue(P.newReport("people"), "people", likes, "Music"))), [N.exact, N.over])
      && P.labelsOf(cat.entities[0].fields)["cf:own_tags"] === "Tags (your field)", `§6 ${tag}: her own fields: an amount from $500 is dollars, a pick-several field matches one of its picks, and a second "Tags" says whose it is`);
    check(sameSet(idsOf(await run9(o, P.toggleValue(tagged, "people", tags, N.tag))), idsOf(r2)), `§6 ${tag}: taking the tag off puts them back`);
    let tried = 0; const wrong = [];
    for (const entity of ["people", "gifts"]) {
      const fields = cat.entities.find(e => e.key === entity).fields;
      for (const g of P.groupsFor(entity, fields)) {
        const c = (await api("GET", `/report-builder/choices?entity=${entity}&group=${g.key}`, toks[o.id])).body;
        const asks = [];
        for (const f of g.fields) {
          for (const k of P.checksOf(f)) if (entity === "people") asks.push([`${f.key}:${k.cmp}`, c.checks[`${f.key}:${k.cmp}`], P.toggleCheck(P.newReport(entity), k)]);
          for (const x of ((c.lists || {})[f.key] || []).slice(0, 4)) {
            const d = P.toggleValue(P.newReport(entity), entity, f, x.value);
            if (typeof x.n === "number") asks.push([`${f.key}=${x.value}`, x.n, d]);
            else for (const w of Object.keys(x.n)) asks.push([`${f.key}=${x.value} ${w}`, x.n[w], P.setPeriod(d, entity, f, w)]);
          }
        }
        for (const [name, n, d] of asks) { tried++; const t = (await run9(o, d, "&countOnly=1")).totals; const got = t && (t.counted ?? t.count); if (n !== got) wrong.push(`${name}: ${n} beside it, ${got} in the report`); }
      }
    }
    check(tried > 40 && !wrong.length, `§6 ${tag}: the number beside each of ${tried} choices is the count that choice alone gives`, wrong.slice(0, 5).join("; "));
    const none = await run9(o, P.toggleCheck(P.toggleValue(P.newReport("people"), "people", city, N.town), { field: "gave_ever", cmp: "no" }), "&near=1");
    check(none.totals.count === 0 && none.nearest && none.nearest.count > 0 && [0, 1].includes(none.nearest.i), `§6 ${tag}: with no one found it names the filter to take off`, JSON.stringify(none.nearest));
  }

  // §7 — nested rules: opened, a box checked and unchecked, saved: the same JSON, and every rule is on a tag.
  const nested = shapes.find(d => d.limit === 25), before9 = JSON.stringify(nested);
  const saved9 = await api("POST", "/saved-reports", toks[jul.id], { name: "Nested nine", definition: nested });
  const opened = (await api("GET", `/saved-reports/${saved9.body.id}/run`, toks[jul.id])).body;
  const box = { field: "gives_monthly", cmp: "yes" };
  const there = P.toggleCheck(opened.report.definition, box), back9 = P.toggleCheck(there, box);
  await api("PUT", `/saved-reports/${saved9.body.id}`, toks[jul.id], { definition: back9 });
  const again = (await api("GET", `/saved-reports/${saved9.body.id}/run`, toks[jul.id])).body;
  check(JSON.stringify(sortKeys(again.report.definition)) === JSON.stringify(sortKeys(JSON.parse(before9))) && again.totals.count === opened.totals.count, "§7 a saved report with nested rules opens and saves with nothing lost", JSON.stringify(again.report && again.report.definition));
  for (const def of shapes) {
    const tags = P.tagsOf(cat, def), shown = new Set(tags.flatMap(t => t.idx)), rules = P.rulesOf(def);
    check(rules.every((_, i) => shown.has(i)) && tags.every(t => t.text && !/undefined|null|NaN/.test(t.text)), `§7 every rule is on a tag: ${tags.map(t => t.text).join(" · ").slice(0, 90) || "(no rules)"}`);
  }

  // §8 — another org's cities, tags, funds and numbers are never in this org's choices, nor readable in a sentence.
  for (const [o, other] of [[jul, jan], [jan, jul]]) {
    let text = "";
    for (const g of ["giving", "who", "where", "team"]) text += JSON.stringify((await api("GET", `/report-builder/choices?entity=people&group=${g}`, toks[o.id])).body);
    for (const g of ["gift", "fund", "appeal"]) text += JSON.stringify((await api("GET", `/report-builder/choices?entity=gifts&group=${g}`, toks[o.id])).body);
    check([o.nine.town, o.nine.tag, `f9_${o.slug}`].every(x => text.includes(x)) && [other.nine.town, other.nine.tag, `f9_${other.slug}`].every(x => !text.includes(x)), `§8 ${o.slug}: the choices hold this org's own and none of the other's`);
    const r = await read9(o, `people in ${other.nine.town} tagged ${other.nine.tag}`);
    check(r.none && r.unread.length && !JSON.stringify(r.definition).includes(other.nine.town), `§8 ${o.slug}: a sentence cannot read the other org's city`, JSON.stringify(r));
  }
  check((await api("GET", "/report-builder/choices?entity=people&group=where")).status === 401 && (await api("GET", "/report-builder/read?text=x")).status === 401, "§8 neither answers without a sign-in");

  // §9 — AI is off for both orgs (set above). Each phrase reads whole, into these rules.
  const [offRow] = await q(`SELECT ai_enabled FROM orgs WHERE id = $1`, [jul.id]);
  check(offRow.ai_enabled === false, "§9 AI is off for this org");
  const y = jul.fix.today.slice(0, 4), sinceJuly = jul.fix.today >= `${y}-07-01` ? `${y}-07-01` : `${Number(y) - 1}-07-01`;
  for (const [text, want9] of [
    ["gave last year", [["gave_last_year", "yes"]]], ["not this year", [["gave_this_year", "no"]]], ["over $500", [["gave_between", "yes", [500, ""]]]],
    ["people in Julyton", [["city", "in", ["Julyton"]]]], ["people tagged July gala", [["tags", "in", ["July gala"]]]], ["gave to the Julyton Garden fund", [["gave_to_fund", "yes", ["f9_rp7-jul"]]]],
    ["people since July", [["last_gift_date", "on_or_after", sinceJuly]]], ["people who paid by check", [["gave_by_method", "yes"]]], ["gives monthly", [["gives_monthly", "yes"]]]]) {
    const r = await read9(jul, text), rules = P.rulesOf(r.definition);
    check(!r.unread.length && !r.none && rules.length === want9.length && want9.every(([f, c, v]) => rules.some(x => x.field === f && x.cmp === c && (v === undefined || JSON.stringify(x.value) === JSON.stringify(v)))), `§9 "${text}" reads with AI off`, JSON.stringify(r));
    check((await run9(jul, r.definition)).totals, `§9 "${text}" runs`);
  }
  const dogs = await read9(jul, "people in Julyton who love dogs");
  check(dogs.note === "I couldn't read 'love dogs'. Everything else is on." && P.rulesOf(dogs.definition).length === 1, "§9 the part it could not read is said back, and the rest is on", JSON.stringify(dogs));
  const notIn = await read9(jul, "people not in Julyton");
  check(notIn.none && !P.rulesOf(notIn.definition).length && /not in Julyton/.test(notIn.note), "§9 a \"not\" it cannot read is said back, never read as its opposite", JSON.stringify(notIn));

  // §10 — columns: checked, moved to the front, saved, reopened, downloaded.
  let cols = P.newReport("people");
  for (const k of ["phone", "city", "given_last_year"]) cols = P.toggleColumn(cols, k);
  cols = P.moveColumn(cols, cols.columns.indexOf("city"), 0);
  const names = cols.columns.map(k => field("people", k).label);
  const savedCols = await api("POST", "/saved-reports", toks[jul.id], { name: "Columns nine", definition: cols });
  const reopened = (await api("GET", `/saved-reports/${savedCols.body.id}/run`, toks[jul.id])).body, file = (await api("GET", `/saved-reports/${savedCols.body.id}/csv`, toks[jul.id])).body;
  check(names[0] === "City" && reopened.report.definition.columns.join() === cols.columns.join() && reopened.columns.map(c => c.label).join() === names.join(), "§10 the columns come back in her order", reopened.columns && reopened.columns.map(c => c.label).join());
  check(String(typeof file === "string" ? file : (file && file.raw) || "").replace(/^\uFEFF/, "").split(/\r?\n/)[0].replace(/"/g, "") === names.join(","), "§10 and the download has them in the same order", String(typeof file === "string" ? file : JSON.stringify(file)).slice(0, 160));
  const both = (await run9(jul, { entity: "people", columns: ["tags", "person_type", "name"], filter: { op: "and", rules: [{ field: "city", cmp: "in", value: ["salem"] }, { field: "tags", cmp: "in", value: [jul.nine.tag] }] } })).rows[0] || {};
  check(both.c0 === `${jul.nine.tag}, Board` && both.c1 === "Donor", "§10 a cell with several tags in it reads as words, never as code", JSON.stringify(both));
  check(reopened.totals.count === (await run9(jul, P.newReport("people"))).totals.count, "§10 a column never changes who is on the report");

  // §11 — WHAT THE BOX OFFERS AS SHE TYPES. Every filter it offers is a sentence ordinary code reads whole, with AI off.
  const { suggest } = await import("../client/src/lib/reportSuggest.js");
  const choicesOf = async g => (await api("GET", `/report-builder/choices?entity=people&group=${g}`, toks[jul.id])).body.lists;
  const lists11 = { city: (await choicesOf("where")).city, tags: (await choicesOf("who")).tags, fund: (await choicesOf("giving")).gave_to_fund };
  const with11 = { starters: RB9.STARTERS, saved: [{ id: "sr_x", name: "Garden friends" }], lists: lists11 };
  const offered = new Map();
  for (const t of ["ga", "gave", "gave last y", "people in jul", "sal", "people tagged jul", "people who gave to the jul", "over", "mon", "people who gave last year but not", "people who gave over $500 last year but not th",
    "people in Julyton who gave ov", "people who gave last year and have an em", "never g", "gifts th", "gifts ov", "gifts to the jul", "by ch", "has a ma"]) for (const o of suggest(t, with11)) if (o.kind === "filter") offered.set(o.text, t);
  const unreadOffers = [];
  for (const [text, t] of offered) { const r = await read9(jul, text); if (r.none || r.unread.length || !(await run9(jul, r.definition)).totals) unreadOffers.push([t, text, r.note]); }
  check(offered.size > 14 && !unreadOffers.length, `§11 each of ${offered.size} filters offered is read whole with AI off`, JSON.stringify(unreadOffers));
  const said11 = (t, kind) => suggest(t, with11).filter(o => o.kind === kind).map(o => o.text || o.label);
  check(said11("pledges ow", "start").includes("Pledges outstanding") && said11("garden fr", "saved").includes("Garden friends") && said11("people in jul", "filter").includes("People in Julyton") && !suggest("p", with11).length, "§11 a ready-made start, a saved report and her own city are offered as she types");
  check(!said11("people who do not live in jul", "filter").some(x => !/not/.test(x)) && !suggest("people in jan", with11).some(o => /January/.test(o.text || "")), "§11 a \"not\" is never dropped by what is offered, and another org's city is never in it", JSON.stringify(said11("people who do not live in jul", "filter")));

  // §12 — AN AMOUNT OR A DATE BELONGS TO THE WORDS BEFORE IT. "Biggest gift topped $600" is not what they gave in all.
  for (const [text, part] of [["people whose biggest gift ever topped $1,600", "biggest gift ever topped $1,600"], ["people whose first gift was after 2020", "first gift was after 2020"], ["people whose first gift came between 2020 and 2022", "first gift came between 2020 and 2022"], ["people who gave $50 a month", "$50 a month"], ["people who gave over $500 in one gift", "over $500 in one gift"]]) {
    const r = await read9(jul, text);
    check(r.none && !P.rulesOf(r.definition).length && r.note === `I couldn't read '${part}'. Check off what you want to see.`, `§12 "${text}" is said back whole, never read as something near it`, JSON.stringify(r));
  }
  const whole12 = await read9(jul, "people who gave over $500 since July");
  check(!whole12.unread.length && P.rulesOf(whole12.definition).length === 2, "§12 and a plain amount with a plain date still reads", JSON.stringify(whole12));

  // §13 — AI READS THE REST. A stand-in model answers on a port of this suite's own; `reply` is what it says next.
  const http = require("http"), path = require("path"), { spawn } = require("child_process");
  let reply = { pieces: [] }, how = "ok"; const sent = [];
  const model = http.createServer((req, res) => {
    let b = ""; req.on("data", c => { b += c; });
    req.on("end", () => {
      sent.push(b);
      if (how === "down") { res.writeHead(500, { "Content-Type": "application/json" }); return res.end('{"type":"error","error":{"type":"api_error","message":"down"}}'); }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "msg_t", type: "message", role: "assistant", model: "x", stop_reason: how === "short" ? "max_tokens" : "tool_use", content: [{ type: "tool_use", id: "tu_1", name: "read_report_words", input: reply }], usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise(r => model.listen(0, r));
  const port = await new Promise(r => { const x = http.createServer(); x.listen(0, () => { const n = x.address().port; x.close(() => r(n)); }); });
  const child = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY: "sk-ant-test-dummy", ANTHROPIC_BASE_URL: `http://localhost:${model.address().port}`, DISABLE_BACKGROUND_TICKS: "1", TEST_MODE: "1",
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local", SENTRY_DSN: "" } });
  let errs = ""; child.stderr.on("data", d => { errs += d; });
  try {
    const B = `http://localhost:${port}`;
    let up = false;
    for (let i = 0; i < 90 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); up = await fetch(B + "/health").then(r => r.ok).catch(() => false); }
    check(up, "§13 the server with a stand-in model started", errs.slice(-300));
    const H = { "Content-Type": "application/json", Authorization: "Bearer " + toks[jul.id] };
    const plain = async text => (await fetch(`${B}/report-builder/read?text=${encodeURIComponent(text)}`, { headers: H })).json();
    const post = (text, headers = H) => fetch(B + "/report-builder/read", { method: "POST", headers, body: JSON.stringify({ text }) });
    const ask = async (text, ...pieces) => { reply = { pieces }; return (await post(text)).json(); };
    const piece = (words, fieldKey, rule, values = [], more = {}) => ({ words, does: "filter", field: fieldKey, rule, values, window: "none", ...more });
    const BIG = "people in Julyton whose biggest gift ever topped $300", TOPPED = "biggest gift ever topped $300";
    const rightBig = piece(TOPPED, "largest_gift", "gt", ["300"]);

    const off = await ask(BIG, rightBig), offPlain = await plain(BIG);
    check(!sent.length && offPlain.more === false && off.note === `I couldn't read '${TOPPED}'. Everything else is on.` && JSON.stringify(off.definition) === JSON.stringify(offPlain.definition), "§13 AI off: the model is not asked, what code read is on and the rest is said back", JSON.stringify([sent.length, off]));

    await q(`UPDATE orgs SET ai_enabled = true, name = 'Quillfeather House' WHERE id = $1`, [jul.id]);
    const trail = async () => Number((await q(`SELECT COUNT(*)::int AS c FROM fin_audit_log WHERE org_id = $1`, [jul.id]))[0].c), trail0 = await trail();
    check((await plain(BIG)).more === true && (await plain("people in Julyton")).more === false && !sent.length, "§13 AI on: the ordinary read says there is more to ask about, and asks no model itself");
    const res13 = await (async () => { reply = { pieces: [rightBig] }; return post(BIG); })(), big = await res13.json();
    const hand13 = await q(`SELECT d.id FROM donors d WHERE d.org_id = $1 AND d.city = 'Julyton' AND EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id = d.id AND g.amount >= 300)`, [jul.id]);
    check(big.note === null && !big.unread.length && P.rulesOf(big.definition).length === 2 && sameSet(idsOf(await run9(jul, big.definition)), hand13.map(r => r.id)) && hand13.length === 1, "§13 the part code could not read is on the report, and it names the people a count by hand names", JSON.stringify([big, hand13]));
    check(res13.headers.get("x-steward-changed") === "none", "§13 reading a sentence tells no screen that something changed");
    const told = sent.join("\n");
    check(sent.length === 1 && !["Quillfeather", jul.nine.tag, "Julyton Garden", "Salem", "Dayton", "nine.example.org", "Nine 1"].some(x => told.includes(x)), "§13 the model is told her words and the fields, never a person, a tag, a fund or another city", told.slice(0, 200));

    // NOTHING IT SAYS IS TAKEN ON ITS WORD. Each of these leaves the report as ordinary code read it, with the words said back.
    const DOGS = "people in Julyton who love dogs", NOTTAG = "people who gave last year who never came to the July gala";
    for (const [why, text, pieces] of [
      ["a number she never wrote", BIG, [piece(TOPPED, "largest_gift", "gt", ["5000"])]],
      ["the wrong way round", BIG, [piece(TOPPED, "largest_gift", "lt", ["300"])]],
      ["a direction her words do not give", "people in Julyton whose biggest gift landed near $300", [piece("biggest gift landed near $300", "largest_gift", "gte", ["300"])]],
      ["a field that does not exist", DOGS, [piece("love dogs", "loves_dogs", "yes")]],
      ["a tag this org does not have", DOGS, [piece("love dogs", "tags", "in", ["Dogs"])]],
      ["a tag of theirs she never named", DOGS, [piece("love dogs", "tags", "in", [jul.nine.tag])]],
      ["another org's tag", `people in Julyton who love ${jan.nine.tag}`, [piece(`love ${jan.nine.tag}`, "tags", "in", [jan.nine.tag])]],
      ["words she never wrote", DOGS, [piece("live in Salem", "city", "in", ["Salem"])]],
      ["a \"not\" read as its opposite", NOTTAG, [piece("never came to the July gala", "tags", "in", [jul.nine.tag])]],
      ["half of a \"not\"", NOTTAG, [piece("July gala", "tags", "in", [jul.nine.tag])]],
      ["the first of the month, when she named the 5th", "people in Julyton aboard since 3/5/2025", [piece("aboard since 3/5/2025", "first_gift_date", "on_or_after", ["2025-03-01"])]],
      ["3/5 read as the 3rd of May", "people in Julyton aboard since 3/5/2025", [piece("aboard since 3/5/2025", "first_gift_date", "on_or_after", ["2025-05-03"])]],
      ["code for a value", DOGS, [piece("love dogs", "email", "contains", ["'; DROP TABLE donors; --"])]],
      ["nonsense", DOGS, [null, 7, { words: "love dogs" }, piece("love dogs", "city", "in", "Salem")]],
    ]) {
      const code = await plain(text), r = await ask(text, ...pieces);
      check(JSON.stringify(r.definition) === JSON.stringify(code.definition) && r.note === code.note && /couldn't read/.test(r.note), `§13 ${why} is not put on the report, and she is told which words were not read`, JSON.stringify(r));
    }
    const fifth = await ask("people in Julyton aboard since 3/5/2025", piece("aboard since 3/5/2025", "first_gift_date", "on_or_after", ["2025-03-05"]));
    check(fifth.note === null && P.rulesOf(fifth.definition).some(r => r.field === "first_gift_date" && r.value === "2025-03-05"), "§13 3/5/2025 is March 5, 2025, and only that day", JSON.stringify(fifth));
    const half = await ask("people in Julyton whose biggest gift topped $300 and love dogs", piece("biggest gift topped $300", "largest_gift", "gte", ["300"]), piece("love dogs", "tags", "in", ["Dogs"]));
    check(half.note === "I couldn't read 'love dogs'. Everything else is on." && P.rulesOf(half.definition).some(r => r.field === "largest_gift" && r.value === 300) && P.rulesOf(half.definition).length === 2, "§13 what holds up is on, and only the rest is said back", JSON.stringify(half));
    for (const w of ["down", "short"]) {
      how = w;
      const r = await ask(BIG, rightBig); how = "ok";
      check(r.note === `I couldn't read '${TOPPED}'. Everything else is on.` && P.rulesOf(r.definition).length === 1, `§13 with the model ${w === "down" ? "down" : "cut short"}, what code read is on and she is told the rest`, JSON.stringify(r));
    }
    check((await trail()) === trail0, "§13 and none of these reads is in the record of changes");
    check((await post(BIG, { "Content-Type": "application/json" })).status === 401, "§13 it does not answer without a sign-in");
  } finally { child.kill(); model.close(); }

  await reset();
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
