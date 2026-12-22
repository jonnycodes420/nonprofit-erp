// fleet: "FAIL: no duplicate warning on a same donor, amount, date, method gift, nor on a perfect duplicate of an existing Fenwick gift. Nothing was saved."
// fixed by: SAFE-6
// inputs: a company with a $25 Check gift of yesterday on file; the same $25, Check, yesterday through Log a touch, To confirm (a photographed check) and Atlas ("<name> gave $25 today", then Confirm, for a person with a $25 gift today)
//
// The on-file question lived in the gift form's route only, so the other doors a person types a gift into wrote the
// copy without asking. server/donors/giftAsks.js asks it on every one. Red on main: 201 / 200, the copy written.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1206g4";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Gifts-04 (test)");
  const co = await person(tok, "Fenmoor Holdings");
  const day = dayOffset(-1);
  await give(tok, co, { amount: 25, date: day, payment_method: "Check" });
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, co]))[0].n);
  const words = /^(A \$25 gift .*entered by hand, dated [A-Z][a-z]{2} \d{1,2}, already exists\. Same gift\?|This looks like a gift you already have: \$25( for [^.]+)? on [A-Z][a-z]{2} \d{1,2}(, [^.]+)?\. Is this a second one\?)$/;
  const touch = await api("POST", `/donors/${co}/conversations`, tok, { touch: "gift", line: "Same check again.", date: day,
    gift: { amount: "25", paymentMethod: "Check" }, nextStep: { skipped: true } });
  ok("Log a touch with the same $25 Check asks about the gift on file and writes nothing",
    touch.status === 409 && words.test(touch.body.sentence || "") && (await n()) === 1, { status: touch.status, body: touch.body });
  await q(`INSERT INTO capture_items (id,org_id,kind,stakes,status,source,proposal,created_by,created_by_name)
           VALUES ('cap_w1206g4',$1,'check','money','waiting','photo','{}'::jsonb,'system:fleet','Fleet test')`, [ORG]);
  const cap = await api("POST", "/capture/cap_w1206g4/confirm", tok, { kind: "check", amountCents: 2500, date: day, donorId: co });
  ok("To confirm's photographed $25 check of the same day asks the same question and writes nothing",
    cap.status === 409 && words.test(cap.body.sentence || "") && (await n()) === 1, { status: cap.status, body: cap.body });
  // Atlas: "<name> gave $25 today", Confirm with the sheet's amount and date, for a person with that $25 on file today.
  const ros = await person(tok, "Rosamund Fenly");
  await give(tok, ros, { amount: 25, date: dayOffset(0), payment_method: "Check" });
  // Entered a month ago, as Fenwick's were: one written in the last two days settles Atlas's line "Already recorded" before Confirm.
  await q(`UPDATE gifts SET created_at = NOW() - interval '30 days' WHERE org_id=$1 AND donor_id=$2`, [ORG, ros]);
  const nR = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, ros]))[0].n);
  const r = await fetch(require("../helpers").BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: JSON.stringify({ text: "Rosamund Fenly gave $25 today" }) }).then(x => x.json()).catch(() => ({}));
  const line = (((r && r.request) || {}).lines || []).find(l => l.kind === "gift");
  const sheet = line ? ((await api("POST", `/atlas/actions/${line.id}/yes`, tok, {})).body || {}).sheet : null;
  const yes = line && sheet ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, { cardToken: line.token, confirm: { amount: sheet.amount, date: sheet.date } }) : { status: 0, body: {} };
  ok("Atlas's Record this gift? with the same $25 asks about the gift on file and writes nothing",
    !!line && yes.status === 409 && /^(A \$25 gift .*entered by hand, dated [A-Z][a-z]{2} \d{1,2}, already exists\. Same gift\?|This looks like a gift you already have: \$25( for [^.]+)? on [A-Z][a-z]{2} \d{1,2}(, [^.]+)?\. Is this a second one\?)$/.test(yes.body.sentence || "") && (await nR()) === 1, { line: !!line, sheet, status: yes.status, body: yes.body });
});
