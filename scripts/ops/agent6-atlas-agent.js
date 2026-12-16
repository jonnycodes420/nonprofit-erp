#!/usr/bin/env node
// AGENT-6 item 1. OPENS "ATLAS LOOKS UP YOUR QUESTIONS" FOR ONE ORGANIZATION, OR CLOSES IT. Jonathan runs it, never a deploy.
//
// orgs.atlas_agent unset is on for staging, the demos and Steward's own organizations, and off for a customer. Once it is
// opened here, the organization's admin can turn it off and on in Settings > Atlas. First: docs/needs-jonathan/AGENT-6.md.
//
// With no flag it lists every organization's setting and writes nothing. Ids only, no names.
//   DATABASE_URL=… node scripts/ops/agent6-atlas-agent.js
//   DATABASE_URL=… node scripts/ops/agent6-atlas-agent.js --org=org_x --on            says what it would change
//   DATABASE_URL=… node scripts/ops/agent6-atlas-agent.js --org=org_x --on --apply    changes it (--off closes it: unset),
//                                                      through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod)
"use strict";
const arg = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || "").split("=")[1] || null;
const has = n => process.argv.includes(`--${n}`);
const apply = has("apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

async function main() {
  const { query, run } = require("../../db");
  const { agentSetting, setAgent } = require("../../server/org/atlasAgent");
  const org = arg("org");
  if (!org) {
    for (const o of await query("SELECT id, atlas_agent FROM orgs ORDER BY id")) {
      const s = await agentSetting(query, o.id);
      console.log(`${o.id}: ${s.on ? "on" : "off"} (${o.atlas_agent === null ? "never set" : "set"})`);
    }
    return console.log("\nNothing was written.");
  }
  if (has("on") === has("off")) throw new Error("say --on or --off");
  const [o] = await query("SELECT id, atlas_agent FROM orgs WHERE id=?", [org]);
  if (!o) throw new Error(`no organization ${org}`);
  const on = has("on") ? true : null;
  console.log(`${org}: atlas_agent ${o.atlas_agent} -> ${on}`);
  if (!apply) return console.log("Nothing was written. Add --apply to change it.");
  await setAgent(run, org, on);
  console.log("Changed.");
}
main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
