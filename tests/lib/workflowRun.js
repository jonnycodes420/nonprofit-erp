// FIX-158 · RUNS A WORKFLOW FILE'S OWN STEPS, IN ORDER, AGAINST MADE-UP SERVICES.
//
// It reads the real .github/workflows file, works out each step's `if:`, env and ${{ … }}, and runs
// its real bash with shipFakes.js standing in for railway, vercel, gh, git, curl and sleep. Our own
// site-release.js, wait-live.js and vercel-staging-config.js run for real. The token is made up.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const yaml = (() => { try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); } })();
const FAKES = path.join(__dirname, "shipFakes.js");
const OURS = ["site-release.js", "wait-live.js", "vercel-staging-config.js", "ship-goes-first.js"];

// GitHub's expression language, as far as these files use it. A name with no value reads as ''.
function value(expr, ctx) {
  const js = expr.replace(/'((?:[^']|'')*)'|([a-z_]+(?:\.[A-Za-z0-9_-]+)+)|\b(always|success|failure)\(\)/g, (_, str, name, fn) => {
    if (str !== undefined) return JSON.stringify(str.replace(/''/g, "'"));
    if (fn) return String(fn === "always" ? true : fn === "failure" ? ctx.failed : !ctx.failed);
    return JSON.stringify(name.split(".").reduce((o, k) => (o == null ? o : o[k]), ctx) ?? "");
  });
  try { return Function(`"use strict";return (${js});`)(); } catch (e) { throw new Error(`could not read the expression ${expr}: ${e.message}`); }
}
const fill = (text, ctx) => String(text).replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e) => String(value(e, ctx)));
const bare = e => String(e).replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1");
const holds = (cond, ctx) => (cond == null ? !ctx.failed : !!value(/\b(always|success|failure)\(\)/.test(bare(cond)) ? bare(cond) : `(${bare(cond)}) && success()`, ctx));

const run = (cmd, args, opts) => new Promise(res => {
  const p = spawn(cmd, args, opts); let out = "";
  p.stdout.on("data", d => (out += d)); p.stderr.on("data", d => (out += d));
  p.on("close", code => res({ code, out }));
});

// One made-up world. `mutate(yaml)` plants a defect in the workflow before it runs.
function world({ sha, start, order, env = "production", mode = {}, tagged = [], backend = true, ciJobs = [], stagingAt = null, stagingMoved = false, autoOff = false, mutate = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-run-")), bin = path.join(dir, "bin"), tree = path.join(dir, "tree"), state = path.join(dir, "state.json");
  for (const d of [bin, path.join(tree, "scripts", "ci"), path.join(tree, ".ship-tools", "scripts", "ci")]) fs.mkdirSync(d, { recursive: true });
  for (const f of OURS) for (const at of ["scripts", ".ship-tools/scripts"]) if (fs.existsSync(path.join(ROOT, "scripts/ci", f))) fs.copyFileSync(path.join(ROOT, "scripts/ci", f), path.join(tree, at, "ci", f));
  fs.copyFileSync(path.join(ROOT, "vercel.json"), path.join(tree, "vercel.json"));
  const first = { web: start, worker: start, site: start, ...(typeof start === "object" ? start : {}) };
  fs.writeFileSync(state, JSON.stringify({ ...first, stagingAt: stagingMoved ? "c".repeat(40) : stagingAt, env, mode, order, backend, ciJobs, asked: 0, shipAsked: 0, movedFirst: false, trace: [first], ups: [], vercel: [], statuses: [], unknown: [],
    deployments: tagged.map((s, i) => ({ id: `dpl_${i + 1}`, sha: s, tag: s, env: {} })), made: 0, promotes: 0, autoDomains: !autoOff, smoked: false }));
  const N = process.execPath, shim = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  for (const t of ["railway", "npx", "npm", "gh", "git", "curl", "sleep"]) shim(t, `exec ${N} ${FAKES} ${t} "$@"`);
  shim("node", `case "$1" in -e|*/${OURS.join("|*/")}) exec ${N} -r ${FAKES} "$@";; *) exec ${N} ${FAKES} script "$@";; esac`);
  const steps = [];
  const base = { github: { sha, ref: "refs/heads/main", event_name: "push", repository: "made/up", run_id: "1", server_url: "https://github.example", token: "made-up" },
    secrets: { RAILWAY_TOKEN: "made-up", RAILWAY_STAGING_TOKEN: "made-up", VERCEL_TOKEN: "made-up", PROD_AI_SMOKE_PASSWORD: "made-up" },
    vars: { VERCEL_DEPLOY_ENABLED: "true", STAGING_ENABLED: "true", RAILWAY_WORKER_SERVICE: "steward-worker", STAGING_API_URL: "https://web-staging.example", VERCEL_STAGING_PROJECT_ID: "prj_made_up" } };
  let all = "";
  // Runs one job. Answers { ran, failed, outputs }.
  async function job(file, name, over = {}) {
    const wf = yaml.load(fs.readFileSync(path.join(ROOT, ".github", "workflows", file), "utf8"));
    if (mutate) mutate(wf);
    const j = wf.jobs[name], ctx = { ...base, ...over, vars: { ...base.vars, ...over.vars }, steps: {}, failed: false };
    if (j.if != null && !value(bare(j.if), ctx)) return { ran: false, failed: false, outputs: {} };
    const envOf = (e, c) => Object.fromEntries(Object.entries(e || {}).map(([k, v]) => [k, fill(v, c)]));
    const jobEnv = envOf(j.env, ctx);
    for (const s of j.steps) {
      if (!s.run || !holds(s.if, ctx)) continue;
      const outFile = path.join(dir, "out"), sum = path.join(dir, "summary");
      fs.writeFileSync(outFile, "");
      const r = await run("/bin/bash", ["-e", "-c", fill(s.run, ctx)], { cwd: tree, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, FAKE_STATE: state, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: sum,
        GITHUB_SHA: sha, GITHUB_REPOSITORY: "made/up", GITHUB_RUN_ID: "1", GITHUB_RUN_ATTEMPT: String(over.attempt || 1), ...jobEnv, ...envOf(s.env, ctx) } });
      const outputs = Object.fromEntries(fs.readFileSync(outFile, "utf8").split("\n").filter(l => /^[\w-]+=/.test(l)).map(l => l.split(/=(.*)/s).slice(0, 2)));
      if (s.id) ctx.steps[s.id] = { outputs };
      all += `\n── ${s.name || s.run.slice(0, 40)} (${r.code})\n${r.out}`;
      steps.push({ job: name, name: s.name, ok: r.code === 0 });
      if (r.code !== 0) ctx.failed = true;
    }
    return { ran: true, failed: ctx.failed, outputs: envOf(j.outputs, ctx) };
  }
  const end = () => { const s = JSON.parse(fs.readFileSync(state, "utf8")); fs.rmSync(dir, { recursive: true, force: true });
    // The rule: at every move, the website is no newer than the server.
    return { ...s, steps, log: all, newerSite: s.trace.filter(t => order.indexOf(t.site) > order.indexOf(t.web)) }; };
  return { job, end };
}
module.exports = { world, yaml };
