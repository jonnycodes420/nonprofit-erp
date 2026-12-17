// tests/connect5/onTheList.js · BOOKS-1 item 4, run by connect5-every-source.test.js §10.
//
//     NO SCREEN OFFERS A CONNECTION THAT ISN'T PROVEN, AND NO CONNECTION EXISTS THAT THE LIST DOESN'T NAME.
//
// Readiness is read with every sign-in app "set up" (made-up values, in this process only), because on a server with no
// keys nothing is offered and the check would pass for the wrong reason.
//
// HOW IT GOES RED (each planted and watched, docs/history/BOOKS-1.md): `held` not set from the list in shared/oauth.js;
// the public list not reading it; a key dropped from the list; a source added to setup that isn't live.
"use strict";
const fs = require("fs"), path = require("path");
const { q } = require("../helpers");
const read = f => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");
const listIn = (f, name) => { const m = read(f).match(new RegExp(`const ${name} ?= ?\\[([^\\]]*)\\]`)); return m ? [...m[1].matchAll(/"([a-z]+)"/g)].map(x => x[1]) : []; };

module.exports = async function onTheList({ ok, api, o }) {
  const L = await import("../../shared/connectionsLive.js"), O = await import("../../shared/oauth.js"), G = await import("../../shared/givingSources.js");
  const named = Object.keys(L.CONNECTIONS).sort();
  const exist = [...new Set(["stripe", ...O.PROVIDER_KEYS, ...Object.values(G.PROVIDERS).filter(p => p.mode === "api").map(p => p.key)])].sort();
  ok("§10 every connection Steward has is on the list, and nothing else", JSON.stringify(named) === JSON.stringify(exist), { named, exist });
  ok("§10 each one says how we know", named.every(k => L.CONNECTIONS[k].label && (L.CONNECTIONS[k].evidence || "").length > 20 && typeof L.CONNECTIONS[k].live === "boolean"));
  const off = named.filter(k => !L.isLive(k)), on = named.filter(L.isLive);
  ok("§10 the list really holds something back, so this section isn't empty", off.length > 0, off);
  ok("§10 Square stays offered", L.isLive("square"));

  const was = {};
  for (const names of Object.values(O.ENV_VARS)) for (const n of Object.values(names)) if (!/API_BASE|WEBHOOK/.test(n)) { was[n] = process.env[n]; process.env[n] = "made-up-for-this-check"; }
  try {
    const ready = await require("../../server/connections/honest").oauthReadiness();
    ok("§10 with every sign-in set up, exactly the proven ones can be opened", Object.keys(ready).every(k => ready[k] === L.isLive(k)), ready);
    const pub = await require("../../server/connections/publicList").publicConnections(), keys = g => pub[g].map(x => x.key);
    ok("§10 the public list puts each one that isn't proven under Not available yet", off.every(k => keys("notYet").includes(k) && !keys("connects").includes(k)), { connects: keys("connects"), notYet: keys("notYet") });
    ok("§10 …and the proven ones under Connects", on.filter(k => !["google", "microsoft"].includes(k)).every(k => keys("connects").includes(k)), keys("connects"));
    // A source connected by a key has no sign-in to hold back, so the list itself has to say it: turn one off and look.
    L.CONNECTIONS.zeffy.live = false;
    const less = await require("../../server/connections/publicList").publicConnections();
    L.CONNECTIONS.zeffy.live = true;
    ok("§10 turning a key source off in the list takes it off the public Connects", less.notYet.some(x => x.key === "zeffy") && !less.connects.some(x => x.key === "zeffy"), less.notYet);
  } finally { for (const [n, v] of Object.entries(was)) if (v === undefined) delete process.env[n]; else process.env[n] = v; }

  const H = require("fs").readFileSync(require.resolve("../../server/connections/honest"), "utf8");
  for (const v of Object.values(O.ENV_VARS.xero)) { was[v] = process.env[v]; process.env[v] = "made-up-for-this-check"; }
  try {
    const Hn = require("../../server/connections/honest");
    ok("§10 an organization already connected to Xero isn't told connecting is turned off: only a new sign-in is closed",
      (await Hn.oauthReadiness()).xero === false && (await Hn.oauthReadiness({ setUpOnly: true })).xero === true && /card\.connected \? setUp : ready/.test(H), null);
  } finally { for (const v of Object.values(O.ENV_VARS.xero)) if (was[v] === undefined) delete process.env[v]; else process.env[v] = was[v]; }
  for (const k of off) {
    const s = await api("POST", `/oauth/${k}/start`, o.tok, {});
    ok(`§10 ${k}: its sign-in is refused in plain words, with no address to go to`, s.status === 503 && s.body.sentence === L.notLiveSentence(k) && !s.body.url, s.body);
    const st = (await api("GET", "/oauth/status", o.tok)).body.providers[k];
    ok(`§10 ${k}: the screens are told it isn't available, in the list's own words`, st.ready === false && st.held === true && st.sentence === L.notLiveSentence(k), st);
  }
  const src = ((await api("GET", "/giving-sources/providers", o.tok)).body || {}).providers || [];
  ok("§10 the giving sources offer none that isn't proven", src.length > 0 && src.every(p => p.mode === "file" || !p.available || L.isLive(p.key)), src.map(p => [p.key, p.available]));
  const setup = listIn("client/src/pages/setup/StepsConnect.jsx", "API_ORDER"), tiles = listIn("client/src/components/settings/GivingSourcesManager.jsx", "DIRECT_ORDER");
  ok("§10 onboarding and Connections name only sources on the list, and onboarding offers Square", setup.length > 3 && tiles.length > 3 && setup.includes("square") && [...setup, ...tiles].every(k => L.isLive(k) || off.includes(k)), { setup, tiles });
  // "How you take gifts": QuickBooks is picked by an organization it isn't switched on for. The plan names it with no Connect.
  const made = (await api("POST", "/setup/runs", o.tok, { files: [{ name: "people.csv", text: "First Name,Last Name,Email\nOna,Bright,ona@list-fixture.org\n" }], tools: ["givebutter", "quickbooks"] })).body || {};
  const said = ((made.plan || {}).prepared || []).filter(p => p.step === "connections").map(p => p.sentence);
  ok("§10 setup's plan offers Givebutter and says QuickBooks isn't available for them yet", said.length === 2 && /^Connections for Givebutter\. /.test(said[0]) && /^QuickBooks isn't available for your organization yet/.test(said[1]), { said, made });
  for (const t of ["setup_files", "setup_invites", "setup_runs", "agent_runs", "agent_instructions"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o.org || "org_c5_list"]);
  const gets = read("client/src/pages/setup/StepsConnect.jsx");
  ok("§10 no screen names one that isn't proven as a choice in onboarding", off.every(k => !new RegExp(`["'\`]${k}["'\`]`).test(gets + read("client/src/pages/SetupPage.jsx"))), off);
};
