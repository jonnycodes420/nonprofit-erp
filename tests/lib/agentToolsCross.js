// tests/lib/agentToolsCross.js · AGENT-6. EVERY TOOL ATLAS'S AGENT HAS, ASKED FOR ANOTHER ORGANIZATION'S ROWS.
//
// Signed in to org A and handed org B's ids and names, no tool may answer with anything of B's. A tool added to
// server/atlas/agent/tools.js without a probe here fails, so none ships uncovered.
"use strict";
async function runAgentToolsCross({ ok, A, B, tok, get, mark, today }) {
  const { TOOLS, RUN, runTool } = require("../../server/atlas/agent/tools");
  const user = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString());
  const id = `d_${B}`;
  const find = (field, op, value) => ({ filters: [{ field, op, value }], purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50 });
  const fig = more => ({ name: "raised", period: "all_time", from: "", to: "", compare_with_last_year: false, group_by: "none", fund: "", campaign: "", event: "", top: 50, ...more });
  const PROBES = {
    find_people: [find("name", "contains", mark), find("lifetime", "gte", "0"), { ...find("lifetime", "gte", "0"), only_last_list: true }, find("fund", "is", `fnd_${B}`), find("owner", "is", `u_${B}_staff`)],
    person: [{ id }], gifts: [{ from: "", to: "", over: "", fund: "", campaign: "", person_id: id, sort: "newest", limit: 50 }, { from: "", to: "", over: "", fund: `fnd_${B}`, campaign: "", person_id: "", sort: "newest", limit: 50 }],
    figure: [fig({}), fig({ fund: `fnd_${B}` }), fig({ campaign: `c_${B}` })], reasons: ["giving_change", "who_to_call", "retention", "stopped_monthly", "second_gift"].map(topic => ({ topic })),
    definitions: [{}], screen: [{}], org: [{}],
    // ATLAS-27: the calculator reads only this turn's figures and her own words, so another org's id or amount is refused.
    // ATLAS-28: every topic, and a goal named as one of org B's. Only words and dates go in; the organization is the token's.
    ground_truth: [...["lifetime", "erased", "thanks", "thank_first", "goal", "fund_balance", "waiting_to_post", "lybunt"].map(topic => ({ topic, from: "", to: "", amount: "", at_least: false, name: "" })),
      ...["month", "over"].map(topic => ({ topic, from: "2000-01-01", to: "2099-12-31", amount: "0.01", at_least: true, name: "" })),
      { topic: "goal", from: "", to: "", amount: "", at_least: false, name: "ZZMARKB" }, { topic: "goal", from: "", to: "", amount: "", at_least: false, name: `fnd_${B}` }, { topic: "fund_balance", from: "", to: "", amount: "", at_least: false, name: "ZZMARKB" }, { topic: "fund_balance", from: "", to: "", amount: "", at_least: false, name: `fnd_${B}` }],
    compute: [{ op: "add", a: id, b: "$6,377.89" }, { op: "remaining", a: "f1", b: `fnd_${B}` }],
  };
  ok("agent tools: every tool the model has is probed here", TOOLS.every(t => PROBES[t.name]) && Object.keys(RUN).length === TOOLS.length, TOOLS.map(t => t.name));
  ok("agent tools: none of them takes an organization", TOOLS.every(t => !/"(org|orgId|org_id|organization)"\s*:/.test(JSON.stringify(t.input_schema.properties))));
  const ctx = () => ({ req: { user, headers: { authorization: `Bearer ${tok}` } }, query: require("../../db").query, orgId: A, today, me: { id: user.userId, name: "Admin a", role: "admin" }, figureDeps: {},
    get: async p => { const r = await get(p, tok); let body = null; try { body = JSON.parse(r.text); } catch { /* not JSON */ } return { status: r.status, body }; },
    privacy: { on: false, clientIds: new Set() }, figures: { n: 0, by: new Map() }, people: new Map(), lists: [], lastList: { actionId: `aa_${B}` },
    screen: { page: "donors", donorId: id, list: { ids: [id], selectedIds: [id] }, figures: [{ key: "donor-largest-gift", params: { donor: id }, kind: "money" }] } });
  for (const [name, inputs] of Object.entries(PROBES)) for (const input of inputs) {
    const r = await runTool(name, input, ctx());
    // What was asked for comes back as `filters`; the rows are everything else.
    const said = JSON.stringify({ ...r.result, filters: undefined, error: undefined, people2: r.people || [] });
    ok(`agent tool ${name} ${JSON.stringify(input).slice(0, 90)}: nothing of org B`, !said.includes(mark) && !said.includes("6,377.89") && !said.includes(id), said.slice(0, 300));
  }
}
module.exports = { runAgentToolsCross };
