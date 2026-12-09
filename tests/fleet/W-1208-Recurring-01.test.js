// fleet: "Recurring 'Change this month' shows New 4 +$70 and Canceled 4 -$70 while the four Dec 6 to 7 plans sum to $62 ... the page states no definition."
// fixed by: HONEST-10
// inputs: this month, one $25 offline plan for a person on file, one $15 offline plan and one $10 card plan for people since deleted (each started and stopped), and Recurring's "Change this month" (GET /recurring/movement, waterfall)
//
// HONEST-10 item 3. Read on staging by SELECT: the walk org's New was every plan started since Dec 1 (two on Dec 5 among
// them), at its monthly amount; the four plans the fleet added up (Dec 6 to 7) held two whose people were since deleted.
// The offline half already left deleted people out; the card half (recurring_change_log) did not, so the waterfall read
// two rules. Both now read the person rule the monthly total reads (households.PERSON), and the card says what it counts.
// Red on main: New 2, +$35 (the deleted person's card plan in it), and no definition.
"use strict";
const { ok, api, q } = require("../helpers");
const { run, freshOrg, person } = require("./lib/org");

const ORG = "org_fleet_w1208rec";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Recurring Org");
  const kept = await person(tok, "Kit Kept");
  const gone = await person(tok, "Dov Deleted");
  const gone2 = await person(tok, "Rae Removed");
  await q(`INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,created_by,created_by_name) VALUES ('orp_w1208_k',$1,$2,25,'monthly',CURRENT_DATE::text,'system:test:fleet','Fleet test')`, [ORG, kept]);
  await q(`INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,canceled_at,created_by,created_by_name) VALUES ('orp_w1208_g',$1,$2,15,'monthly',CURRENT_DATE::text,NOW(),'system:test:fleet','Fleet test')`, [ORG, gone2]);
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ('rsub_w1208',$1,$2,'sub_w1208',10,'month','canceled')`, [ORG, gone]);
  await q(`INSERT INTO recurring_change_log (id,org_id,subscription_id,donor_id,kind,old_amount,new_amount,sub_interval,actor) VALUES
           ('rcl_w1208a',$1,'rsub_w1208',$2,'created',NULL,10,'month','donor'), ('rcl_w1208b',$1,'rsub_w1208',$2,'canceled_voluntary',10,NULL,'month','donor')`, [ORG, gone]);
  for (const d of [gone, gone2]) await q(`UPDATE donors SET deleted_at = NOW() WHERE id = $1 AND org_id = $2`, [d, ORG]);

  const m = await api("GET", "/recurring/movement", tok);
  const w = m.body && m.body.waterfall || {};
  ok("New is the one plan of a person on file: 1, +$25", m.status === 200 && w.new && w.new.count === 1 && w.new.amount === 25, w.new);
  ok("Canceled leaves out the plans of people since deleted: 0", w.voluntaryChurn && w.voluntaryChurn.count === 0 && w.voluntaryChurn.amount === 0, w.voluntaryChurn);
  ok("the monthly total and the waterfall read one person rule: MRR $25", m.body && m.body.mrr === 25, m.body && m.body.mrr);
  ok("the card says what it counts, from the first of the month",
    /^Plans started \(New\), changed or stopped since [A-Z][a-z]{2} 1, card and offline, each at its monthly amount\./.test(w.definition || "") && /started and stopped in the same month is in both New and Canceled/.test(w.definition || ""), w.definition);
});
