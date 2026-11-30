// fleet: "Public pages still list file-only and unavailable tools as connections."
// fixed by: HONEST-3
// inputs: signed out, the public site's Connections list (GET /public/connections)
//
// GATE-1 backfill. The public list has what connects today and, under its own heading, "Import from a file" (not a
// connection); it never lists a tool Steward can't connect to yet. Before HONEST-3 a "Not available yet" group showed.
"use strict";
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const r = await api("GET", "/public/connections", null);
  const groups = (r.body && r.body.groups) || {};
  ok("the public list answers, signed out", r.status === 200, r.status);
  ok("it has no Not available yet group", !("notYet" in groups), Object.keys(groups));
  ok("file-only tools sit under Import from a file, never under Connects",
    Array.isArray(groups.files) && groups.files.length > 0 && !(groups.connects || []).some(c => (groups.files || []).some(f => f.key === c.key)), groups);
  ok("the file group says it is not a connection", /Not a connection/.test(((r.body.words || {}).files || {}).sentence || ""), r.body.words);
});
