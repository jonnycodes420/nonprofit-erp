// fleet: "Thank-yous tab says 175 while the draft list is exactly 164 (11 gifts waiting with no draft ready)" · "Recent gifts tab says 50 but the dialog total is 166 (50 is the page size)" · "'Ask the 11 volunteers' opens a Volunteers page showing 9 volunteers." · "Team tab says 'Nobody owns a donor yet' while the Directory shows Walk as owner on 69 rows." · "Gave this year 69 people match, with a 53 vs 54 count mismatch inside the filtered view."
// fixed by: TRUST-3
// inputs: Home → the Thank-yous and Recent gifts tabs and All gifts; Ask the N volunteers; Donors → Team; Donors → Giving this year: Gave this year; Home → Major gifts (made-up data in the test's own org)
//
// Each count is the count of the list it opens, asked at once by assertSurfacesAgree (tests/lib/trust3Checks.js) on
// an org shaped like the fleet's: 55 gifts this week (more than the 50-row page), two of the three people who gave
// with a thank-you draft ready, volunteers who are paused or erased beside one Active one never asked, people with an
// owner, and a household of two who both gave this year. Before TRUST-3: the Thank-yous tab counted gifts, not drafts;
// Recent gifts said 50; Ask the volunteers counted the paused and the erased; the Team tab's list carried no owner (a
// SQL comment swallowed the column); and "N people match" counted rows, a household once.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");

const ORG = "org_fleet_w1130h01";
const OTHERS = ["numbers10fund", "numbers10softevent", "numbers11moves", "numbers11finance", "reports6", "import14"];

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1130-Home-01 (test)");
  const cards0 = (await api("GET", "/home/cards", tok)).body || {};
  const today = cards0.recentGifts && cards0.recentGifts.source && cards0.recentGifts.source.params.to;
  ok("Home's cards answer, with their week", !!today, cards0);
  if (!today) return;

  // 55 gifts this week from three people (one is a household of two, both giving), more than one page.
  const a = await person(tok, "Marisol Quillfeather"), b = await person(tok, "Teodor Quillfeather"), c = await person(tok, "Imogen Saltmarsh");
  const gifts = [];
  for (let i = 0; i < 55; i++) gifts.push(await give(tok, [a, b, c][i % 3], { amount: 10 + i, date: today }));
  await q(`INSERT INTO households (id, org_id, name, primary_donor_id, created_by, created_by_name) VALUES ('hh_w1130h01', $1, 'The Quillfeather Household', $2, 'system:fleet', 'Fleet test')`, [ORG, a]);
  await q(`UPDATE donors SET household_id = 'hh_w1130h01' WHERE org_id = $1 AND id = ANY($2::text[])`, [ORG, [a, b]]);
  // Thank-you drafts ready for two gifts only; the other 53 wait with no draft.
  await q(`DELETE FROM thank_you_drafts WHERE org_id = $1`, [ORG]);
  for (const [i, g] of gifts.slice(0, 2).entries())
    await q(`INSERT INTO thank_you_drafts (id, org_id, donor_id, gift_id, body, also_gift_ids) SELECT $1, $2, donor_id, id, 'Thank you.', '{}' FROM gifts WHERE id = $3 AND org_id = $2`, [`tyd_w1130h01_${i}`, ORG, g]);
  // Owners: two people are the admin's.
  await q(`UPDATE donors SET assigned_to = $2, assigned_to_name = 'Fenna Fleetwood' WHERE org_id = $1 AND id = ANY($3::text[])`, [ORG, "u_" + ORG, [a, c]]);
  // Volunteers, none of whom gave or was asked: one Active, one paused, one erased.
  const v1 = await person(tok, "Wilhelmina Driftwood"), v2 = await person(tok, "Barnaby Driftwood"), v3 = await person(tok, "Ottoline Driftwood");
  await q(`UPDATE donors SET person_types = '["volunteer"]'::jsonb WHERE org_id = $1 AND id = ANY($2::text[])`, [ORG, [v1, v2, v3]]);
  await q(`INSERT INTO volunteer_records (id, org_id, person_id, availability, roles, status, created_by, created_by_name, created_at, updated_at)
           VALUES ('vr_w1130h01', $1, $2, '{}'::jsonb, '[]'::jsonb, 'paused', 'system:fleet', 'Fleet test', NOW(), NOW())`, [ORG, v2]).catch(e => ok("a paused volunteer is seeded (" + e.message + ")", false));
  await q(`UPDATE donors SET erased_at = NOW() WHERE org_id = $1 AND id = $2`, [ORG, v3]);

  const cards = (await api("GET", "/home/cards", tok)).body || {};
  ok("the Recent gifts tab says 55, never the page size", cards.recentGifts && cards.recentGifts.gifts === 55, cards.recentGifts && cards.recentGifts.gifts);
  ok("the Thank-yous tab says the 2 drafts it lists", cards.thankYous && cards.thankYous.ready === 2, cards.thankYous && cards.thankYous.ready);
  ok("and names the 53 gifts with no draft on their own line", cards.thankYous && cards.thankYous.undrafted === 53, cards.thankYous && cards.thankYous.undrafted);
  const x = (await api("GET", "/volunteer-hub/crossover", tok)).body || {};
  ok("Ask the volunteers counts the one Active volunteer never asked", x.neverAskedCount === 1 && /Ask the 1 volunteer\b/.test((x.nextStep || {}).label || ""), x);

  let r = null;
  try { r = await assertSurfacesAgree(ORG, { token: tok, only: ["trust3"], skip: OTHERS, soft: true, noKnown: true }); }
  catch (e) { r = { ok: false, diffs: [String(e.message)] }; }
  ok("every count agrees with the list it opens (assertSurfacesAgree · trust3)", r.ok, r.diffs);
  const f = (r && r.facts) || {};
  ok("the five pairs were each asked", ["trust3 Thank-yous tab: the tab's count and the drafts it lists", "trust3 Recent gifts tab: the tab's count and the dialog's total",
    "trust3 Ask the volunteers: the button, its rows and the roster", "trust3 owners: the people with an owner, as the Team tab reads them",
    "trust3 Gave this year: people who match, Everyone and the rows' people in all"].every(k => f[k] && Object.keys(f[k]).length >= 2), Object.keys(f));

  // The client: "N people match" reads the people the rows hold, and Home's Major gifts card says its scope.
  const fs = require("fs"), path = require("path"), src = p => fs.readFileSync(path.join(__dirname, "..", "..", p), "utf8");
  ok("the filter's count is people, not rows, when households are shown together", /const matching=unitsNow\?unitsNow\.unitCounts\.people:dirTotal;/.test(src("client/src/components/Donors.jsx")) && /count=\{counting\?"Updating…":`\$\{matching\.toLocaleString/.test(src("client/src/components/Donors.jsx")));
  ok("Home's Major gifts card says All portfolios and opens the board on them", /All portfolios/.test(src("client/src/components/home/HomeCards.jsx")) && /onNavigate\("majorgifts", \{ scope: "all" \}\)/.test(src("client/src/components/home/HomeCards.jsx")));
});
