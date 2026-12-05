// fleet: "a row with an unclosed quote swallows the following row (Otto's $35 never lands), the preview says 'Nothing is lost', and the receipt reports '0 errored'."
// fixed by: SAFE-3
// inputs: unclosed-quote.csv (Name,Email,Amount,Date,Notes; Nell's Notes cell opens a quote that never closes; Otto $35 and Perpetua $20 below it), read the way the browser reads a CSV, previewed, then imported
//
// SAFE-3 item 2. The browser counts the file's lines before it parses (shared/csvLineCheck.js). The preview names
// lines 3 and 4 in one sentence and holds the commit until she chooses; imported without them, they count as
// errored. Red on main: ready, one gift, "0 errored".
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, run, wait } = require("./lib/org");

const ORG = "org_fleet_w1204imp1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Import-S1 (test)");
  const R = await import("../../shared/sheetRead.js");
  const text = 'Name,Email,Amount,Date,Notes\nNell Quarrington,nell.q@fleet.invalid,50,2026-11-02,"Met at the fair\nOtto Brackwater,otto.b@fleet.invalid,35,2026-11-03,\nPerpetua Lindqvist,perpetua.l@fleet.invalid,20,2026-11-04,\n';
  const body = { fileName: "unclosed-quote.csv", sheets: [R.sheetFromText ? R.sheetFromText("Sheet1", text) : { name: "Sheet1", grid: R.gridFromText(text) }] };
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  ok("the preview names lines 3 and 4 and is not ready", u.ready === false && u.lostLines && /^Lines 3 and 4 of unclosed-quote\.csv aren't read as rows/.test(u.lostLines.sentence), { ready: u.ready, lost: u.lostLines });
  const held = await api("POST", "/sheet-import/commit", tok, body);
  ok("the commit is held until she chooses", held.status === 409, held.status);
  const chosen = { ...body, answers: { lostLines: "without" } };
  const go = await api("POST", "/sheet-import/commit", tok, { ...chosen, background: true });
  let job = null;
  for (let i = 0; i < 400 && go.status === 202; i++) { job = (await api("GET", `/sheet-import/jobs/${encodeURIComponent(go.body.importId)}`, tok)).body; if (job && job.status !== "running") break; await wait(150); }
  const [row] = await q(`SELECT rows_errored FROM imports WHERE org_id=$1`, [ORG]);
  ok("imported without them, the receipt counts the two lines as errored, never '0 errored'", job && job.status === "done" && row && Number(row.rows_errored) === 2, { job: job && job.status, row });
});
