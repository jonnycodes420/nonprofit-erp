// tests/atlas-eval/walk-fixture.js · AGENT-6. THE WALK ORG, AS IT STOOD ON 16 DECEMBER 2026.
//
// Jarvis's failed questions of that night are asked of the rows Jarvis asked them of. The walk org changes with every walk
// (its LYBUNT list went from 16 people to 11 in one morning), so its money rows are kept here as they were, read once from
// staging: walk-rows.json. Every name in that org is made up; only the ones a question needs are kept, the rest are
// "Walk Person 012", two records with one name or one email still sharing it, so a duplicate is still a duplicate.
//
// truth() works each answer out from those rows alone, never by a Steward figure.
"use strict";
const bcrypt = require("bcryptjs");
const { q, civilToday } = require("../helpers");
const ROWS = require("./walk-rows.json");

const ORG = "org_agent_walk", ADMIN = "walk.admin@agent-eval.test";
const CREDIT = /^\s*(soft credit|matching gift credit)\s*$/i;
const GIFTS = ROWS.gifts.map(([id, donor, cents, date, type, refundOf, pledge]) => ({ id, donor, cents, date, type, refundOf, pledge }));

const clear = () => require("./agent-fixture").clear([ORG]);

async function build() {
  await clear();
  const today = civilToday();
  const sys = "'system:test','test'";
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,ai_enabled,atlas_agent) VALUES ($1,'Staging walk','agent-walk',1,'active','team','America/New_York',NOW(),NOW(),true,true)`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_agent_walk',$1,$2,$3,'Walk Account','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 4)]);
  for (const d of ROWS.donors) {
    const money = GIFTS.filter(g => g.donor === d.id && !CREDIT.test(g.type) && g.date <= today), real = money.filter(g => g.cents > 0).sort((a, b) => (a.date < b.date ? 1 : -1)), l = real[0], f = real[real.length - 1];
    await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,person_types,total_giving,gift_count,last_gift_amount,last_gift_date,first_gift_date,deceased,deleted_at,erased_at,created_at,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,'active','["donor"]'::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,'2016-01-01T12:00:00Z',${sys})`,
    [d.id, ORG, d.name, d.email || "", d.kind || null, money.reduce((n, g) => n + g.cents, 0) / 100, real.length, l ? l.cents / 100 : 0, l ? l.date : null, f ? f.date : null, !!d.deceased, d.deleted ? "2026-12-16T05:00:00Z" : null, d.erased ? "2026-12-16T05:00:00Z" : null]);
  }
  for (const p of ROWS.pledges) await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,frequency,installment_count,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${sys})`, [p.id, ORG, p.donor_id, p.amount, p.due_date || null, p.status, p.frequency || null, p.installment_count || 1]);
  for (const g of GIFTS) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,pledge_id,scheduled_on,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${sys})`, [g.id, ORG, g.donor, g.cents / 100, g.date, g.type, g.pledge, g.date > today ? g.date : null]);
  for (const g of GIFTS.filter(x => x.refundOf)) await q("UPDATE gifts SET refund_of=$2 WHERE id=$1", [g.id, g.refundOf]);
  // As Steward's own refund writes it: a gift with nothing left of it is marked refunded in full.
  for (const g of GIFTS.filter(x => x.cents > 0 && !x.refundOf)) if (GIFTS.filter(r => r.refundOf === g.id).reduce((n, r) => n + r.cents, g.cents) <= 0) await q("UPDATE gifts SET refunded_in_full=true WHERE id=$1", [g.id]);
  for (const [i, x] of ROWS.installments.entries()) await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount,paid_gift_id,paid_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`pli_wk_${i}`, ORG, x.pledge_id, x.seq, x.due_date, x.amount, x.paid_gift_id || null, x.paid_at || null]);
  for (const [i, x] of ROWS.plans.entries()) await q(`INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,end_date,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${sys})`, [`orp_wk_${i}`, ORG, x.donor_id, x.amount, x.frequency, x.start_date, x.end_date, x.status]);
  for (const [i, x] of ROWS.subs.entries()) await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,amount,interval,status,stripe_subscription_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [`rs_wk_${i}`, ORG, x.donor_id, x.amount, x.interval, x.status, `sub_agent_walk_${i}`]);
  return { today, truth: truth(today) };
}

// What is true on `today`, from the rows alone. Money is a hard gift or its refund, of someone not in the trash, dated by today.
function truth(today) {
  const live = new Map(ROWS.donors.filter(d => !d.deleted).map(d => [d.id, d]));
  // FIX-66: an erased person's gifts are in no total (shared/numbers/countsInTotals.js); they are on the erased line only.
  const money = GIFTS.filter(g => live.has(g.donor) && !live.get(g.donor).erased && !CREDIT.test(g.type) && g.date <= today);
  const sum = gs => gs.reduce((n, g) => n + g.cents, 0);
  const between = (from, to) => sum(money.filter(g => g.date >= from && g.date <= to));
  const y = +today.slice(0, 4) - (today.slice(5) < "07-01" ? 1 : 0), fy = { from: `${y}-07-01`, to: today }, last = { from: `${y - 1}-07-01`, to: `${y}-06-30` };
  const person = n => [...live.values()].find(d => d.name === n);
  const ruf = person("Rufus Tallgrass"), open = ROWS.pledges.filter(p => p.donor_id === ruf.id && p.status === "open");
  const left = open.reduce((n, p) => n + Math.max(0, Math.round(Number(p.amount) * 100) - sum(money.filter(g => g.pledge === p.id))), 0);
  // One person filed more than once (one name and one email) is ranked once, their records added up (ATLAS-26).
  const byPerson = new Map();
  for (const d of live.values()) if (!d.erased) { const k = `${d.name.toLowerCase()}|${d.email || d.id}`, x = byPerson.get(k) || { name: d.name, ids: [], cents: 0 }; x.ids.push(d.id); x.cents += sum(money.filter(g => g.donor === d.id)); byPerson.set(k, x); }
  const top = [...byPerson.values()].sort((a, b) => b.cents - a.cents);
  // Gave: a gift in those days with something left of it after its refunds, whenever they came.
  const kept = g => g.cents > 0 && sum(GIFTS.filter(r => r.refundOf === g.id)) + g.cents > 0;
  const gave = (id, s) => money.some(g => g.donor === id && kept(g) && g.date >= s.from && g.date <= s.to);
  const plans = ROWS.plans.filter(p => p.status === "active" && live.has(p.donor_id)), subs = ROWS.subs.filter(s => s.status === "active" && live.has(s.donor_id));
  return { fy, last, live, allTime: sum(money), between, left, fenwick: person("Fenwick Holdings, Inc."), rufus: ruf,
    big: GIFTS.filter(g => g.donor === person("Fenwick Holdings, Inc.").id && g.cents === 2400000).map(g => g.date).sort().reverse(),
    lybunt: [...live.values()].filter(d => !d.erased && gave(d.id, last) && !gave(d.id, fy)).map(d => d.id),
    top: top.slice(0, 5), monthly: { people: new Set([...plans, ...subs].map(p => p.donor_id)).size, cents: [...plans, ...subs].reduce((n, p) => n + Math.round(Number(p.amount) * 100), 0) } };
}
module.exports = { ORG, ADMIN, build, clear, truth };
