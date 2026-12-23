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
const bcrypt = require("bcryptjs");
const { testNow, RealDate } = require("./clock");
const orgTime = require("../shared/numbers/orgTime");
const { ok, summary, login, api, q, closeDb } = require("./helpers");

const check = (cond, name, extra) => ok(name, cond, extra);
const PW = "loadtest1234";
const ORGS = [{ id: "org_rp7_jul", month: 7, slug: "rp7-jul" }, { id: "org_rp7_jan", month: 1, slug: "rp7-jan" }];
const TABLES = ["saved_reports", "gift_fund_lines", "gifts", "fin_funds", "donors", "users"];
async function reset() {
  for (const o of ORGS) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o.id]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o.id]).catch(() => {});
  }
}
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

  await reset();
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
