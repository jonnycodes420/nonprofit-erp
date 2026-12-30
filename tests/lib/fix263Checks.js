// FIX-263 · WHAT TURNS SHIP OFF, READ FROM MADE-UP GITHUB RUNS, AND THE PRESS ITSELF.
//
// tests/stage1-staging.test.js §3c calls this. The real shipSources.js and shipRoutes.js run in this process against a made-up
// GitHub and staging on localhost. What would make it fail: a run still in its tests turning Ship off; a version moving onto
// staging, or a hotfix, missed because it isn't among the newest or because another run couldn't be read; a dead job turning it off for good; the press sending
// anything but the green commit staging serves; ci.yml's step renamed, or put after something has moved.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40);   // prod, staging, a newer merge

module.exports = async function fix263(ok) {
  const SHIP = require("../../server/admin/shipSources"), STEP = "The walk on this commit is pending";
  let world = {}; const sent = [];
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x"), p = url.pathname, say = (o, code = 200) => { res.statusCode = code; res.end(o == null ? "" : JSON.stringify(o)); };
    if (p === "/health") return say({ env: "staging", buildSha: B, worker: { buildSha: world.worker || B } });
    if (p === "/site") return res.end(`<meta name="build-sha" content="${B}">`);
    if (/ship\.yml\/dispatches$/.test(p)) { let d = ""; req.on("data", x => (d += x)); return req.on("end", () => { sent.push(JSON.parse(d)); say(null, 204); }); }
    if (/ship\.yml\/runs$/.test(p)) return say({ workflow_runs: [] });
    if (/ci\.yml\/runs$/.test(p)) return say({ workflow_runs: world.runs.slice(0, Number(url.searchParams.get("per_page"))).map(({ jobs, ...r }) => r) });
    const job = /\/actions\/runs\/(\d+)\/jobs$/.exec(p);
    if (job && world.unread === Number(job[1])) return say({}, 502);
    if (job) return say({ jobs: world.runs.find(r => r.id === Number(job[1])).jobs });
    if (/\/commits\/b{40}\/status$/.test(p)) return say({ statuses: [{ context: "staging/walk", state: world.walk || "success", description: "All checks passed" }] });
    if (p.endsWith(`/compare/${A}...${B}`)) return say({ status: "ahead", ahead_by: 1, commits: [{ sha: B, commit: { message: "FIX-1 · made up" } }] });
    if (p.endsWith(`/compare/${B}...main`)) return say({ status: "identical", commits: [] });
    say({}, 404);
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${srv.address().port}`;
  // STEWARD_ENV=staging: the card then doesn't look at the live site.
  const env = { OPS_GITHUB_API: at, STAGING_API_URL: at, STAGING_FRONTEND_URL: `${at}/site`, STEWARD_ENV: "staging", OPS_SHIP_TOKEN: "made-up", OPS_GITHUB_TOKEN: "" }, was = {};
  for (const k of Object.keys(env)) { was[k] = process.env[k]; process.env[k] = env[k]; }
  try {
    const NOW = Date.parse("2026-12-29T18:00:00Z"), ago = m => new Date(NOW - m * 60000).toISOString();
    const j = (name, status, more = {}) => ({ name, status, conclusion: status === "completed" ? "success" : null, steps: [], ...more });
    const run = (n, sha, jobs, status = "in_progress") => ({ id: n, run_number: n, head_sha: sha, html_url: `https://github.example/${n}`, status, jobs });
    const deploy = (status, step, m = 3) => j("deploy-staging", status, { started_at: ago(m), steps: [{ name: "Hold during the overnight walk (STAGE-3)", conclusion: "success" }, { name: STEP, conclusion: step }] });
    const testing = (n, sha = String(n % 10).repeat(40)) => run(n, sha, [j("tree-check", "completed"), j("shard (1)", "in_progress")], "queued");
    const served = run(10, B, [j("deploy-staging", "completed"), j("staging-walk", "completed")], "completed");
    const moving = "Staging is moving to ccccccc now. Ship turns on when that version's walk passes.";
    const five = [16, 15, 14, 13, 12].map(n => testing(n));
    const rows = [   // [name, main's runs newest first, why Ship is off (null: on), newer merges being tested?]
      ["nothing newer", [served], null, false],
      ["a merge in its tests, its deploy not listed yet", [testing(11, C), served], null, true],
      ["a deploy waiting for a machine", [run(11, C, [j("deploy-staging", "queued")], "queued"), served], null, true],
      ["a deploy waiting for its turn", [run(11, C, [deploy("in_progress", null)]), served], null, true],
      ["a deploy past the marking step", [run(11, C, [deploy("in_progress", "success")]), served], moving, true],
      ["the same, sixth newest", [...five, run(11, C, [deploy("in_progress", "success")]), served], moving, true],
      ["the same, begun 81 minutes ago: a dead job", [run(11, C, [deploy("in_progress", "success", 81)]), served], null, true],
      ["held overnight: its deploy finished and nothing moved", [run(11, C, [deploy("completed", "skipped"), j("staging-walk", "completed", { conclusion: "skipped" }), j("timings", "in_progress")]), served], null, false],
      ["the served version's walk run again over a green", [run(10, B, [deploy("completed", "success"), j("staging-walk", "queued")], "queued")], "Staging's walk on bbbbbbb is being run again. Ship turns on when it passes.", false],
      ["an older version's walk that never ends", [served, run(9, "9".repeat(40), [deploy("completed", "success"), j("staging-walk", "queued")], "queued")], null, false],
    ];
    const deps = { query: async () => [], run: async () => ({}) }, card = () => SHIP.readCard({ ...deps, prodSha: A, now: NOW });
    for (const [name, runs, off, later] of rows) {
      world = { runs };
      const c = await card();
      ok(`${name}: Ship is ${off ? "off, and says so" : `on${later ? ", and newer merges are being tested" : ""}`}`, c.canShip === !off && c.shipReason === off && c.later === later && !c.errors.some(e => /deploys/.test(e)), [c.canShip, c.shipReason, c.later, c.errors]);
    }
    const hot = run(11, C, [j("deploy-railway", "in_progress")]);
    world = { runs: [...five.slice(0, 4), hot, served] };
    ok("a hotfix behind four newer runs is seen", (await SHIP.deploysInFlight(B)).hotfix === true);
    const lost = [];   // GitHub fails on one run (12). What the others said still counts, and the card says it couldn't read everything.
    for (const [runs, off] of [[[testing(12), run(11, C, [deploy("in_progress", "success")]), served], moving],
      [[testing(12), run(10, B, [deploy("completed", "success"), j("staging-walk", "queued")], "queued")], "Staging's walk on bbbbbbb is being run again. Ship turns on when it passes."]]) {
      world = { runs, unread: 12 }; const c = await card();
      if (c.canShip || c.shipReason !== off || c.errors.filter(e => e === "staging's deploys: GitHub answered 502.").length !== 1) lost.push([c.canShip, c.shipReason, c.errors]);
    }
    ok("GitHub fails on one run: a version moving onto staging, or a second walk of the served one, still keeps Ship off, and the card says what it couldn't read", !lost.length, lost);
    const bad = [];
    for (const [w, says] of [[{ worker: C }, /different versions/], [{ walk: "pending" }, /has not finished/], [{ walk: "failure" }, /failed/], [{ walk: "error" }, /doesn't count/]]) {
      world = { runs: [testing(11, C), served], ...w }; const c = await card(); if (c.canShip || !says.test(c.shipReason)) bad.push([w, c.shipReason]);
    }
    ok("with a merge in its tests, Ship is still off for parts that differ and for a walk that is unfinished, red or not counted", !bad.length, bad);

    // The press, through the real route: it reads everything again and sends exactly the green commit staging serves.
    const routes = {}, app = { get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); }, post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); } };
    require("../../server/admin/shipRoutes").mount(app, { ...deps, wrap: f => f, opsOnly: null, opsLimiter: null, buildSha: A });
    const press = async sha => { const out = { status: 200 }, res = { status: s => { out.status = s; return res; }, json: b => { out.body = b; return res; } };
      await routes["POST /ops/ship"]({ body: { sha, reason: "a made-up press in a test" }, user: { userId: "u", name: "Test" } }, res); return out; };
    world = { runs: [testing(11, C), served] };
    const wrong = await press(C), went = await press(B);
    ok("a press while a merge is in its tests sends staging's commit, once, and never the newer one", wrong.status === 409 && wrong.body.error === "moved" && went.status === 202 && sent.length === 1 && sent[0].inputs.sha === B && sent[0].inputs.mode === "ship", [wrong, went, sent]);
    // The route reads the real clock, so this deploy doesn't say when it began: then it counts as moving.
    world = { runs: [run(11, C, [{ ...deploy("in_progress", "success"), started_at: null }]), served] };
    const late = await press(B);
    ok("a press from a page left open while staging is moving is refused, in the card's words", late.status === 409 && late.body.message === moving && sent.length === 1, late);
  } finally {
    for (const k of Object.keys(env)) { if (was[k] == null) delete process.env[k]; else process.env[k] = was[k]; }
    srv.closeAllConnections(); await new Promise(r => srv.close(r));
  }

  const { yaml } = require("./workflowRun"), wf = f => yaml.load(fs.readFileSync(path.join(ROOT, ".github", "workflows", f), "utf8"));
  const steps = wf("ci.yml").jobs["deploy-staging"].steps, i = steps.findIndex(s => s.name === SHIP.MOVING_STEP), first = re => steps.findIndex(s => re.test(s.run || ""));
  ok("ci.yml still has the step /ops reads, before the website is built and before railway up", SHIP.MOVING_STEP === STEP && i > 0 && i < first(/site-release\.js build/) && i < first(/railway up/), i);
  const ship = wf("ship.yml"), src = fs.readFileSync(path.join(ROOT, "scripts/ci/ship-goes-first.js"), "utf8"), check = (/const CHECK = "([^"]+)"/.exec(src) || [])[1];
  ok("ship.yml still has the job, the step and the title that staging waits on", ship.jobs.ship.steps.some(s => s.name === check) && /'Roll back to' \|\| 'Ship' \}\} \$\{\{ inputs\.sha/.test(ship["run-name"]), check);
};
if (require.main === module) {
  let bad = 0;
  module.exports((name, good, why) => { if (!good) bad++; console.log(`  ${good ? "PASS" : "FAIL"}  ${name}${good ? "" : ` — ${JSON.stringify(why)}`}`); }).then(() => process.exit(bad ? 1 : 0));
}
