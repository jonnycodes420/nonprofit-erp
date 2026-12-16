// fleet: "How many first-time donors this year?" asked after "How many people gave this fiscal year?" answered the
//        all-donors count again (89) while Reports' "First-time givers this year" tile said 81
// fixed by: ATLAS-26
// inputs: someone who gave last year and this one, three first-time givers, one first gift known only from an import
//
// shared/askCatalog.js followUp read a question with its own subject as a change of period to the one before it.
"use strict";
const { ok, api, q } = require("../helpers");
const CLOCK = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const first = s => { const m = /^([\d,]+)\b/.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1215a09", tok = await freshOrg(ORG, "Fleet W-1215-Atlas-09 (test)");
  const today = CLOCK.civilDay(), last = `${Number(today.slice(0, 4)) - (today.slice(5) < "07-01" ? 1 : 0)}-03-15`;   // inside the fiscal year before this one
  const back = await person(tok, "Cordelia Waneford"); await give(tok, back, { amount: 40, date: last }); await give(tok, back, { amount: 45, date: today });
  for (const n of ["Tamsin Ferrywell", "Osbert Larkspur", "Philippa Grandholm"]) await give(tok, await person(tok, n), { amount: 25, date: today });
  // A first gift an old system stated, with no gift row in Steward: the tile counts them, so every answer does.
  const told = await person(tok, "Imelda Stonecroft");
  // Kept as an import keeps it (donorSummary.js KEEP_IMPORTED_TOTAL), then the app's own recompute writes the stored dates.
  await q(`UPDATE donors SET imported_total=30, imported_gift_count=1, imported_first_gift_date=$1, imported_last_gift_date=$1, imported_last_gift_amount=30,
             imported_through=$1, imported_source='the old system', imported_on=$1, imported_import_id='imp_fleet_w1215a09' WHERE id=$2 AND org_id=$3`, [today, told, ORG]);
  await q(require("../../server/donors/donorSummary").DONOR_SUMMARY_UPDATE("AND d.id = ANY($2)"), [ORG, [told]]);
  const tile = ((await api("GET", "/your-dashboard", tok)).body.tiles || []).flatMap(t => t.figures || []).find(f => f.label === "First-time givers this year");
  ok("the Reports tile counts the four first-time givers", tile && tile.value === 4, tile);
  const gave = (await api("POST", "/ask", tok, { text: "How many people gave this year?" })).body;
  ok("people who gave this year is its own count", gave.figures.value.value === 4 && gave.plan.metric === "donor_count", gave.sentence);
  for (const w of ["How many first-time donors this year?", "How many new donors this year?", "How many people gave for the first time this year?"]) {
    const alone = (await api("POST", "/ask", tok, { text: w })).body, after = (await api("POST", "/ask", tok, { text: w, previous: gave.plan })).body;
    ok(`"${w}" is the tile's figure, asked alone and after another question`, [alone, after].every(a => a.plan && a.plan.metric === "new_donor_count" && a.figures.value.value === tile.value), { alone: alone.sentence, after: after.sentence });
    const atlas = (((await askAtlas(tok, w)).lines || [])[0] || {}).line;
    ok(`Atlas: "${w}" is the tile's figure`, first(atlas) === tile.value && /first time/.test(atlas), atlas);
  }
  // Off the path: a real follow-up still changes only the period.
  const prior = (await api("POST", "/ask", tok, { text: "And last year?", previous: gave.plan })).body;
  ok("\"And last year?\" keeps the question and changes the year", prior.plan && prior.plan.metric === "donor_count" && prior.figures.value.value === 1, prior.sentence);
  const who = (await api("POST", "/ask", tok, { text: "Who are they?", previous: { kind: "metric", metric: "new_donor_count", period: { kind: "this_year" } } })).body;
  ok("\"Who are they?\" after it lists the first-time givers", (who.people || []).length === tile.value && !who.people.some(p => p.donorId === back), who.people);
});
