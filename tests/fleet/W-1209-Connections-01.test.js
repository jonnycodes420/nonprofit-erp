// fleet: "Constant Contact and Xero show dual status ('Needs attention, connecting turned off' in lists; 'Connected' in detail)."
// fixed by: HONEST-11 item 3
// inputs: an org with a Xero link and a Constant Contact link (made-up), the daily check run (POST /connections/checks/run), and a stored check row from before this build that failed only for "connecting turned off"
//
// Read on staging: the web process holds Xero's and Constant Contact's app settings and the worker, which runs the
// daily check, holds none. So each night's check stored "connecting turned off" and the badge in the list rested on it,
// while the live read under it (and every Connect button) said connecting was on. "Connecting turned off" is the
// deployment's fact, read live on every request; a check no longer stores it, and a stored one is read without it.
// Red on main: the run stores the reason, and the old row reads back as a failed check whose badge says it.
"use strict";
const { ok, api, q } = require("../helpers");
const { run, freshOrg } = require("./lib/org");

const ORG = "org_fleet_w1209cn01";
// server/connections/checks.js reads with "?" placeholders; the test database speaks "$n".
const query = (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); };

run(async () => {
  const tok = await freshOrg(ORG, "Fleet Two Status Org");
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,mapping,created_by,created_by_name)
           VALUES ('bk_w1209cn_xero',$1,'xero','active','{}'::jsonb,'system:test:fleet','Fleet test')`, [ORG]);

  const ran = await api("POST", "/connections/checks/run", tok, {});
  ok("setup: the daily check runs for the org", ran.status < 300, { status: ran.status, body: ran.body });
  const stored = await q(`SELECT card_key, reasons FROM connection_checks WHERE org_id=$1`, [ORG]);
  ok("setup: the check wrote a row for the Xero link", stored.some(r => r.card_key === "bk_w1209cn_xero"), stored);
  ok("a check never stores \"connecting turned off\" (the deployment's fact, read live)",
    stored.every(r => !(r.reasons || []).includes("connecting turned off")), stored);

  // A row from before this build: failed only because the worker held no app settings.
  await q(`DELETE FROM connection_checks WHERE org_id=$1`, [ORG]);
  await q(`INSERT INTO connection_checks (org_id,card_key,checked_at,ok,reasons,counts,created_by,created_by_name)
           VALUES ($1,'bk_w1209cn_xero',NOW() - INTERVAL '2 hours',false,'["connecting turned off"]'::jsonb,'{"sent":0}'::jsonb,'system:test:fleet','Fleet test')`, [ORG]);
  const CK = require("../../server/connections/checks");
  const checks = (await CK.recentChecks(query, ORG))["bk_w1209cn_xero"] || [];
  ok("the old row reads back as a check that passed, with no deployment reason", checks.length === 1 && checks[0].ok === true && !checks[0].reasons.length, checks);
  const live = CK.badgeOf({ connected: true, kind: "bookkeeping", provider: "xero" }, { reasons: [], checks });
  ok("so a card whose live read is clean says Connected, the same word as its detail", live.state === "connected", live);
  const off = CK.badgeOf({ connected: true, kind: "bookkeeping", provider: "xero" }, { reasons: ["connecting turned off"], checks });
  ok("and when connecting really is off, the live read still says so", off.state === "attention" && /connecting turned off/.test(off.words), off);

  // The list (GET /connections) and its panel history agree with each other on every card.
  const list = await api("GET", "/connections", tok);
  const x = (list.body.cards || []).find(c => c.id === "bk_w1209cn_xero") || {};
  ok("the history line under the card does not say a stored \"connecting turned off\"",
    (x.checks || []).every(c => !/connecting turned off/.test(c.sentence || "")), x.checks);
});
