#!/usr/bin/env node
// FIX-85 item 2 · EVERY SUGGESTION IN A FILE, HELD TO THE SEVEN RULES. READ ONLY.
//
// server/insights/suggestRules.js is the list of rules, each one plain sentence. This runs all of them over every person
// in an org (server/insights/suggestCheck.js) and prints, per rule, how many people break it and their record ids. Never a
// name, an email or an amount. The session is read-only (Postgres refuses any write), and there is no --apply.
//
//   DATABASE_URL=… node scripts/ops/fix85-suggestions-readonly.js [--org <org id>] [--ids 20]
// With no --org it reads every org that has a gift. Exit code 1 when a rule is broken.
"use strict";
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL && require.main === module) { console.error("Set DATABASE_URL."); process.exit(1); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const path = require("path"), fs = require("fs"), ROOT = path.join(__dirname, "..", "..");

// Drift is computed by the server's own function. The boot helpers only define functions; none of the steps that open a
// port, change a table or start a job is loaded.
function driftFn() {
  const boot = path.join(ROOT, "server", "boot"), share = require(path.join(boot, "share"));
  for (const f of fs.readdirSync(boot).filter(n => /^helpers-\d+\.js$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0])) require(path.join(boot, f));
  const db = require(path.join(ROOT, "db")), OT = require(path.join(ROOT, "shared/numbers/orgTime"));
  share.share({ query: db.query, run: async () => { throw new Error("read only"); }, orgTime: OT, orgToday: OT.orgToday, driftEngine: require(path.join(ROOT, "shared/numbers/drift")),
    DRIFT_STORE_OFF: () => false, _tzCache: new Map(), TZ_CACHE_MS: 60000, MEANINGFUL_CONTACT_TYPES: "('call','meeting','email','stewardship')", donorOnly: (a = "") => require(path.join(ROOT, "shared/numbers/isDonor")).IS_DONOR(a) });
  return share.ctx.computeDriftForDonors;
}

async function main() {
  // Every connection of both pools opens read-only: the flag is a startup option, set before the first one is made.
  const P = require(path.join(ROOT, "server/db/pool"));
  for (const pool of [P.pool, P.setPool()]) pool.options.options = `${pool.options.options || ""} -c default_transaction_read_only=on`;
  const { query } = require(path.join(ROOT, "db"));
  const [ro] = await query("SHOW default_transaction_read_only");
  if (!ro || ro.default_transaction_read_only !== "on") throw new Error("The session is not read-only, so nothing was read.");
  console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (Postgres refuses writes)\n`);
  const driftFor = driftFn(), { checkOrg } = require(path.join(ROOT, "server/insights/suggestCheck"));
  const { orgToday } = require(path.join(ROOT, "shared/numbers/orgTime")), show = Number(arg("--ids")) || 12;
  const orgs = await query(`SELECT o.id, o.timezone FROM orgs o WHERE ${arg("--org") ? "o.id = ?" : "EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = o.id)"} ORDER BY o.id`, arg("--org") ? [arg("--org")] : []);
  let broken = 0;
  for (const o of orgs) {
    const r = await checkOrg(query, o.id, orgToday(o), { driftFor });   // ORG_TZ_SEAM_OK
    console.log(`${o.id}: ${r.people} people, ${r.suggestions} suggestions read`);
    for (const x of r.rules) {
      broken += x.broken;
      console.log(`  ${String(x.broken).padStart(5)}  ${x.key.padEnd(12)} ${x.sentence}`);
      if (!x.broken) continue;
      for (const [w, n] of Object.entries(x.whys).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`           ${String(n).padStart(5)} ${w}`);
      console.log(`           ids: ${x.ids.slice(0, show).join(", ")}${x.ids.length > show ? ` and ${x.ids.length - show} more` : ""}`);
    }
    console.log("");
  }
  console.log(broken ? `${broken} broken in all. Nothing was changed.` : "No rule is broken. Nothing was changed.");
  process.exit(broken ? 1 : 0);
}
module.exports = { driftFn };   // tests/suggest-rules.test.js reads Drift through the same function
if (require.main === module) main().catch(e => { console.error(e.stack || e.message); process.exit(2); });
