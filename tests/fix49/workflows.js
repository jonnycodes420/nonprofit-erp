// FIX-49 Part 5 · the Workflows recipes still running become journeys, and stop.
const bcrypt = require("bcryptjs");
const { ok, api, q, login, civilToday, civilPlusDays } = require("../helpers");

const SEED = require("crypto").randomBytes(4).toString("hex");
const ORG = `org_f49w_${SEED}`;

module.exports = async function run() {
  console.log("\n§W workflows become journeys");
  const email = `f49w-${SEED}@example.org`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled,emails_enabled,staff_mail_enabled)
           VALUES ($1,'Fix 49 Workflows',$2,1,'active','team','America/New_York',NOW(),false,true,NULL)`, [ORG, `f49w-${SEED}`]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`,
    [`u_${ORG}`, ORG, email, bcrypt.hashSync("loadtest1234", 4)]);
  const tok = await login(email);
  const list = await api("GET", "/workflows", tok);
  ok("§W the recipes are there to turn on", Array.isArray(list.body) && list.body.length >= 7, list.status);
  // Five recipes running the way an org left them before AGENT-5.
  await q(`UPDATE workflows SET enabled=true WHERE org_id=$1 AND recipe_key IN ('failed_recurring_recovery','new_donor_welcome','major_gift_alert','lapsing_reengage','instant_gift_thanks')`, [ORG]);
  await q(`UPDATE workflows SET config='{"threshold":2500}'::jsonb WHERE org_id=$1 AND recipe_key='major_gift_alert'`, [ORG]);
  const sw = await api("POST", "/workflows/run-sweeps", tok, {});
  ok("§W the sweep runs", sw.status === 200, sw.body);

  const conv = await q(`SELECT recipe_key, outcome, journey_id FROM workflow_conversions WHERE org_id=$1`, [ORG]);
  const by = Object.fromEntries(conv.map(r => [r.recipe_key, r]));
  for (const k of ["failed_recurring_recovery", "new_donor_welcome", "major_gift_alert", "lapsing_reengage"])
    ok(`§W ${k} became a journey`, by[k] && by[k].outcome === "converted" && by[k].journey_id, by[k] || conv);
  ok("§W the team's gift alert is kept, and listed with its reason", by.instant_gift_thanks && by.instant_gift_thanks.outcome === "kept", by.instant_gift_thanks);
  const wfs = await q(`SELECT recipe_key, enabled FROM workflows WHERE org_id=$1 AND enabled=true`, [ORG]);
  ok("§W the converted recipes stopped (only the gift alert is still on)", wfs.length === 1 && wfs[0].recipe_key === "instant_gift_thanks", wfs);
  const js = await q(`SELECT trigger_key, trigger_amount_cents, journey_enabled, steps, created_by FROM cultivation_templates WHERE org_id=$1 AND archived_at IS NULL`, [ORG]);
  const jt = Object.fromEntries(js.map(j => [j.trigger_key, j]));
  ok("§W the journeys run on the same events", ["recurring_failed", "first_gift", "gift_over", "lapsed"].every(t => jt[t] && jt[t].journey_enabled === true), js.map(j => j.trigger_key));
  ok("§W the major-gift journey keeps the recipe's $2,500", jt.gift_over && Number(jt.gift_over.trigger_amount_cents) === 250000, jt.gift_over);
  ok("§W every journey is stamped with a system actor", js.every(j => String(j.created_by).startsWith("system:")), js.map(j => j.created_by));
  ok("§W no journey step sends: a step with words only drafts them",
    js.every(j => (j.steps || []).every(s => s.type !== "auto_send" && s.autoSend !== true)), js.map(j => j.steps));

  // A second pass changes nothing.
  await api("POST", "/workflows/run-sweeps", tok, {});
  const again = await q(`SELECT COUNT(*)::int AS n FROM cultivation_templates WHERE org_id=$1`, [ORG]);
  ok("§W converting twice makes no second journey", again[0].n === js.length, again[0].n);

  // The recipe no longer fires; the journey starts instead.
  const d = await api("POST", "/donors", tok, { name: "Rosa Lind", email: `rosa-${SEED}@example.org` });
  const donorId = d.body && (d.body.id || (d.body.donor && d.body.donor.id));
  const sim = await api("POST", "/workflows/simulate", tok, { trigger: "gift_received", donorId, amount: 50, isFirstGift: true, dedupKey: `f49w:${SEED}` });
  ok("§W the old first-gift recipe does not fire", sim.status === 200 && !(sim.body.ran || []).some(r => r.recipeKey === "new_donor_welcome"), sim.body);
  const g = await api("POST", `/donors/${donorId}/gifts`, tok, { amount: 50, date: civilToday(), method: "check" });
  ok("§W a first gift is recorded", g.status === 200 || g.status === 201, g.body);
  let plan = [];
  for (let i = 0; i < 20 && !plan.length; i++) {
    plan = await q(`SELECT p.template_id FROM cultivation_plans p WHERE p.org_id=$1 AND p.donor_id=$2`, [ORG, donorId]);
    if (!plan.length) await new Promise(r => setTimeout(r, 250));
  }
  ok("§W ...and starts the first-gift journey the recipe became", plan.some(p => p.template_id === by.new_donor_welcome.journey_id), plan);

  // Turning a convertible recipe on by its old route makes it a journey too.
  await q(`UPDATE workflows SET enabled=false WHERE org_id=$1 AND recipe_key='quiet_past_pattern'`, [ORG]);
  const [pd] = await q(`SELECT id FROM workflows WHERE org_id=$1 AND recipe_key='failed_recurring_recovery'`, [ORG]);
  const put = await api("PUT", `/workflows/${pd.id}`, tok, { enabled: true });
  const [after] = await q(`SELECT enabled FROM workflows WHERE id=$1`, [pd.id]);
  ok("§W turning a recipe on again leaves it off and points at its journey", put.status === 200 && after.enabled === false && put.body.journeyId, put.body);

  await everybody(tok);
};

// FIX-310 · MORE THAN 200 AT ONCE: everybody who goes quiet, and every pledge coming due, gets its one task, however many there are.
async function everybody(tok) {
  console.log("\n§W more than 200 quiet people, and more than 200 pledges coming due");
  const N = 205, P = `d_f310q_${SEED}_`, L = `d_f310p_${SEED}_`, due = civilPlusDays(7);
  const sweep = () => api("POST", "/workflows/run-sweeps", tok, {});
  const tasks = async trigger => (await q(`SELECT donor_id FROM workflow_runs WHERE org_id=$1 AND trigger=$2 AND jsonb_array_length(actions_taken) > 0`, [ORG, trigger])).map(r => r.donor_id);
  const made = async () => (await q(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND donor_id LIKE 'd_f310%'`, [ORG]))[0].n;
  // Quiet for 100 days, from a gift a month, all known for years but 001, added today. The last by name usually gives most.
  // Somebody with a pledge open is never called quiet, so the pledges are other people's.
  await q(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name,created_at,gift_count,total_giving,last_gift_date)
           SELECT p||lpad(i::text,3,'0'),$2,'Person '||lpad(i::text,3,'0'),'active','["donor"]','system:test','test',
                  CASE WHEN i = 1 THEN NOW() ELSE NOW() - INTERVAL '4 years' END,8,800,$5 FROM unnest(ARRAY[$1,$3]) p, generate_series(0,$4::int) i`, [P, ORG, L, N, civilPlusDays(-100)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name)
           SELECT d.id||'g'||k,$1,d.id,CASE WHEN d.id=$3 THEN 5000 ELSE 100 END,($4::date-30*k)::text,'check','system:test','test' FROM donors d, generate_series(0,7) k WHERE d.org_id=$1 AND starts_with(d.id, $2)`,
    [ORG, P, P + N, civilPlusDays(-100)]);
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,status,due_date,created_by,created_by_name)
           SELECT 'p_'||d.id,$1,d.id,CASE WHEN d.id=$3 THEN 9000 ELSE 250 END,'open',$4,'system:test','test' FROM donors d WHERE d.org_id=$1 AND starts_with(d.id, $2) AND d.id <> $5`, [ORG, L, L + N, due, L + "000"]);
  await q(`UPDATE workflows SET enabled=true WHERE org_id=$1 AND recipe_key IN ('quiet_past_pattern','pledge_due_soon')`, [ORG]);
  await sweep();
  const q1 = await tasks("donor_drifting"), p1 = await tasks("pledge_due");
  ok("§W the first pass makes 200 of each", q1.length === 200 && p1.length === 200, [q1.length, p1.length]);
  ok("§W and the one who usually gives most, last by name, is in it", q1.includes(P + N), q1.length);
  ok("§W so is the largest pledge", p1.includes(L + N), p1.length);
  await sweep();
  const q2 = await tasks("donor_drifting"), p2 = await tasks("pledge_due");
  ok("§W the second pass reaches the rest: every quiet person, and every pledge", q2.length === N && p2.length === N, [q2.length, p2.length]);
  ok("§W nobody has two, and somebody quiet since before they were added has none", new Set(q2).size === N && new Set(p2).size === N && !q2.includes(P + "001"), [new Set(q2).size, new Set(p2).size]);
  const n = await made();
  ok("§W the tasks are on file, one a run", n === 2 * N, n);
  await sweep();
  ok("§W a third pass makes nothing", (await made()) === n, await made());
  // A new gift and a new quiet spell: a second task, and no third.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'check','system:test','test')`, [`${P}again`, ORG, P + "002", civilPlusDays(-90)]);
  await q(`UPDATE donors SET last_gift_date=$2 WHERE id=$1`, [P + "002", civilPlusDays(-90)]);
  await sweep(); await sweep();
  const again = (await tasks("donor_drifting")).filter(d => d === P + "002").length;
  ok("§W a new quiet spell gives a second task, once", again === 2 && (await made()) === n + 1, again);
}
