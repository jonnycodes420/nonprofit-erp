// fleet: "The second giving page says 'the middle gift of the last 337 was $25' while Posted gifts are 292 (337 unexplained)."
// fixed by: HONEST-10
// inputs: a live giving page with Suggest amounts on and too few gifts of its own, so the ladder reads the organization's gifts of the last 24 months: gifts from a person since deleted, gifts dated after today, a soft credit and a refunded-in-full gift beside ten plain gifts (GET /forms/:id/public, form.spec.amount)
//
// HONEST-10 item 3. Read on staging by SELECT: the walk org's ladder counted 343 gifts in 24 months, of which 63 belonged
// to people since deleted and three were dated after today; Posted counts neither. The ladder now reads a gift the way
// every count does (shared/numbers/money.js GIFT and LIVE), and its sentence says what it counted. Red on main: the
// sentence said "the middle gift of the last 20", and named no span or rule.
"use strict";
const { ok, api, q, civilPlusDays } = require("../helpers");
const { run, freshOrg, person } = require("./lib/org");

const ORG = "org_fleet_w1208fr02";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Ladder Org");
  const live = await person(tok, "Lena Ladder");
  const gone = await person(tok, "Gus Gone");
  const add = (id, donor, amount, date, extra = "") => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name${extra ? ",refunded_in_full" : ""})
    VALUES ($1,$2,$3,$4,$5,$6,'system:test:fleet','Fleet test'${extra ? ",true" : ""})`, [id, ORG, donor, amount, date, extra === "soft" ? "soft credit" : "cash"]);
  for (let i = 0; i < 10; i++) await add(`g_w1208fr_l${i}`, live, 25, civilPlusDays(-10 - i));          // counted: ten $25 gifts
  for (let i = 0; i < 6; i++) await add(`g_w1208fr_g${i}`, gone, 500, civilPlusDays(-30 - i));          // a person since deleted
  for (let i = 0; i < 3; i++)                                                                              // dated after today (recordGift's shape)
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,scheduled_on,type,created_by,created_by_name) VALUES ($1,$2,$3,900,$4,$4,'cash','system:test:fleet','Fleet test')`,
      [`g_w1208fr_f${i}`, ORG, live, civilPlusDays(20 + i)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_w1208fr_s',$1,$2,700,$3,'soft credit','system:test:fleet','Fleet test')`, [ORG, live, civilPlusDays(-5)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refunded_in_full,created_by,created_by_name) VALUES ('g_w1208fr_r',$1,$2,800,$3,'cash',true,'system:test:fleet','Fleet test')`, [ORG, live, civilPlusDays(-6)]);
  await q(`UPDATE donors SET deleted_at = NOW() WHERE id = $1 AND org_id = $2`, [gone, ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,page_kind,form_config,created_by,created_by_name)
           VALUES ('gp_w1208fr',$1,'w1208-ladder','Ladder page','active','give','{"smartAmounts":true}'::jsonb,'system:test:fleet','Fleet test')`, [ORG]);

  const r = await api("GET", "/forms/gp_w1208fr/public");
  const amt = r.body && r.body.form && r.body.form.spec && r.body.form.spec.amount || {};
  ok("the ladder is the organization's own gifts", r.status === 200 && amt.amountsSource === "org_distribution", { status: r.status, amt });
  ok("it counts the ten gifts every count counts, never the deleted person's, the future, the credit or the refunded one",
    /the middle of the 10 gifts given in the last 24 months was \$25\./.test(amt.amountsSentence || ""), amt.amountsSentence);
  ok("its sentence names what it leaves out",
    /Credits, refunds, gifts dated after today and gifts from people since deleted are left out\./.test(amt.amountsSentence || ""), amt.amountsSentence);
});
