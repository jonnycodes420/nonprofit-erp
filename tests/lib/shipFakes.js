// FIX-158 · A MADE-UP RAILWAY, VERCEL, GITHUB AND LIVE SITE, for tests/lib/workflowRun.js.
//
// Run as a command (`node shipFakes.js <tool> …args`, behind a shim on the PATH) it stands in for
// railway, npx vercel, npm, gh, git, curl and sleep. Preloaded (`node -r shipFakes.js script.js`)
// it answers the script's own fetch and makes its waits instant. Everything it knows is one JSON
// file ($FAKE_STATE). It touches no network, and a command or address it doesn't know is written
// down in `unknown` and fails, so a new call to the real thing can't slip through a test.
"use strict";
const fs = require("fs");

const FILE = process.env.FAKE_STATE;
const read = () => JSON.parse(fs.readFileSync(FILE, "utf8"));
// `trace` is every place prod or staging has been, one entry each time something moved.
const change = fn => {
  const s = read(), out = fn(s), now = { web: s.web, worker: s.worker, site: s.site }, last = s.trace[s.trace.length - 1];
  if (JSON.stringify(now) !== JSON.stringify(last)) s.trace.push(now);
  fs.writeFileSync(FILE, JSON.stringify(s));
  return out;
};
const unknown = what => { change(s => { s.unknown.push(what); }); console.error(`fake: I don't know "${what}"`); process.exit(97); };
const health = s => JSON.stringify({ status: "ok", env: s.env, buildSha: s.web, worker: { role: "worker", buildSha: s.worker } });
const page = s => `<html><head><meta name="build-sha" content="${s.site}"></head></html>`;
const answer = url => { const s = read(); return /\/health$/.test(url) ? health(s.env !== "staging" && /web-staging/.test(url) ? { ...s, env: "staging", web: s.stagingAt } : s) : /^https:\/\/(www\.stewardgives\.com|staging\.stewardapp\.dev)\/?$/.test(url) ? page(s) : null; };

if (require.main !== module) {
  // Preloaded into a real script: its fetch and its clock.
  let ahead = 0;
  const now = Date.now.bind(Date), later = global.setTimeout;
  Date.now = () => now() + ahead;
  global.setTimeout = (fn, ms, ...a) => later(() => { ahead += ms || 0; fn(...a); }, 0);
  global.fetch = async url => { const s = read(); if (s.mode.siteGoesDark && s.vercel.length && /stewardapp\.dev|stewardgives\.com/.test(url)) throw new Error("fetch failed"); const body = answer(String(url)); if (body == null) unknown(`fetch ${url}`); return new Response(body, { status: 200 }); };
} else {
  const [, , tool, ...a] = process.argv;
  const opt = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const all = k => a.filter((x, i) => a[i - 1] === k);
  const say = o => console.log(JSON.stringify(o));
  const tools = {
    sleep() {},
    npm() { if (a.join(" ") !== "install -g @railway/cli") unknown(`npm ${a.join(" ")}`); },
    railway() {
      if (a[0] === "--version") return;
      // Prod's web by its id only: its name changed once (nonprofit-erp to Steward, 28 Dec 2026) and may again.
      const part = { "799fdd60-1918-499c-84da-fd572d8abdef": "web", web: "web", "steward-worker": "worker", worker: "worker" }[opt("--service")];
      if (a[0] !== "up" || !part || !a.includes("--ci")) unknown(`railway ${a.join(" ")}`);
      const sha = fs.readFileSync(".build-sha", "utf8"), stray = fs.existsSync("vercel.staging.json");
      const failed = change(s => { s.ups.push(part); if (stray) s.unknown.push("vercel.staging.json was uploaded to Railway"); if (s.mode[`${part}Fails`]) return true; s[part] = sha; return s.mode[`${part}SaysNo`]; });
      if (failed) { console.error("Deploy failed"); process.exit(1); }
    },
    // What the pinned CLI (69.10.0) printed against a made-up Vercel IN GITHUB'S ENVIRONMENT (env -i CI=true
    // GITHUB_ACTIONS=true). It prints something else when it thinks an AI agent runs it (CLAUDECODE, AI_AGENT):
    // mode.agent. `deploy` answers with the deployment itself and its errors are words on stderr, the reason first
    // and advice last; `promote` and `rollback` put JSON errors on stderr.
    npx() {
      while (/^(--yes|-y)$/.test(a[0])) a.shift();
      const pkg = a.shift(), cmd = a.shift();
      if (!/^vercel@/.test(pkg || "")) unknown(`npx ${pkg}`);
      const fail = (reason, message) => { console.error(JSON.stringify({ status: "error", reason, message })); process.exit(1); };
      const noDeploy = message => { if (read().mode.agent) say({ status: "error", reason: "deploy_failed", message }); console.error(`${message}\n  Check the requirement reported above with a team owner. Retry after that requirement is resolved.`); process.exit(1); };
      const spent = 'Resource is limited - try again in 24 hours (more than 100, code: "api-deployments-free-per-day").';
      change(s => { s.vercel.push([cmd, ...a].join(" ")); });
      if (a.includes("--token")) change(s => { s.tokenShown = true; });
      const m = read().mode;
      if (cmd === "deploy") {
        if (!a.includes("--prod")) unknown("a deployment that isn't --prod");
        const env = Object.fromEntries(all("--build-env").map(x => x.split(/=(.*)/s).slice(0, 2)));
        const cfg = opt("--local-config");
        if (cfg && !fs.existsSync(cfg)) unknown(`--local-config ${cfg}, which isn't there`);
        if (m.refuse) return noDeploy(`✗ ${spent}`);
        const id = change(s => {
          const d = { id: `dpl_${s.deployments.length + 1}`, sha: env.BUILD_SHA, tag: (all("--meta").find(x => /^stewardSha=/.test(x)) || "").slice(11), env };
          s.deployments.push(d); s.made++;
          if (!m.buildFails && !a.includes("--skip-domain") && s.autoDomains) s.site = d.sha;
          return d.id;
        });
        if (m.buildFails) return noDeploy("Error: Command npm run build exited with 1");
        if (m.noAddress) return say({ readyState: "READY", target: "production" });
        const made = { id, url: `https://${id}.vercel.app`, productionUrl: "https://site.vercel.app", inspectorUrl: null, readyState: "READY", target: "production" };
        return say(m.agent ? { status: "ok", deployment: made } : made);
      }
      const target = s => s.deployments.find(d => String(a[0]).includes(d.id));
      if (cmd === "list") {
        const want = (opt("--meta") || "").replace("stewardSha=", "");
        return say({ contextName: "made-up", deployments: read().deployments.filter(d => want && d.tag === want).map(d => ({ id: d.id, url: `${d.id}.vercel.app`, state: "READY", target: "production" })), pagination: {} });
      }
      if (cmd === "promote") {
        const r = change(s => {
          const d = target(s); s.promotes++;
          if (!d) return "none";
          if (m.promoteWorksButTimesOut) { s.site = d.sha; s.autoDomains = true; return "timeout"; }
          if (s.promotes <= (m.promoteFails || 0)) return "no";
          s.site = d.sha; s.autoDomains = true;
        });
        return r ? fail(r === "timeout" ? "timeout" : "api_error", r === "timeout" ? "The promotion timed out" : "Vercel is having an outage") : say({ deployment: { id: a[0] }, outcome: "promoted" });
      }
      if (cmd === "rollback") {
        const r = change(s => { const d = target(s); if (!d || m.rollbackRefused) return "no"; s.autoDomains = false; if (!m.rollbackLies) s.site = d.sha; });
        return r ? fail("payment_required", "To roll back further than the previous production deployment, upgrade to pro") : say({ deployment: { id: a[0] }, outcome: "rolled_back" });
      }
      unknown(`vercel ${cmd}`);
    },
    curl() { const body = answer(a[a.length - 1]); if (body == null) unknown(`curl ${a[a.length - 1]}`); process.stdout.write(body); },
    git() {
      if (a[0] === "fetch") return;
      if (a[0] === "merge-base" && a[1] === "--is-ancestor") {
        const order = read().order, x = order.indexOf(a[2]), y = a[3] === "origin/main" ? order.length : order.indexOf(a[3]);
        process.exit(x >= 0 && x <= y ? 0 : 1);
      }
      unknown(`git ${a.join(" ")}`);
    },
    gh() {
      const url = a.find(x => /^repos\//.test(x)) || "", jq = opt("--jq");
      if (/\/statuses\/[0-9a-f]{40}$/.test(url)) { const f = Object.fromEntries(all("-f").map(x => x.split(/=(.*)/s).slice(0, 2))); return change(s => { s.statuses.push({ state: f.state, says: f.description }); }); }
      // FIX-263: the pressed Ship (mode.pressed: { title, minutesAgo: before this job began, checkedAt: the look that finds its check done }).
      // movedFirst: something had already moved, or been marked, when staging asked.
      if (/\/workflows\/ship\.yml\/runs\?/.test(url)) {
        const s = change(x => { x.shipAsked++; if (x.vercel.length || x.ups.length || x.statuses.length) x.movedFirst = true; return { ...x }; }), p = s.mode.pressed;
        if (s.mode.githubSilent) { console.error("gh: HTTP 502"); process.exit(1); }
        return say({ workflow_runs: p ? [{ id: 8, status: "queued", display_title: p.title, run_started_at: new Date(process.env.JOB_BEGAN * 1000 - p.minutesAgo * 60000).toISOString() }] : [] });
      }
      if (/\/actions\/runs\/8\/jobs/.test(url)) { const s = read(); return say({ jobs: [{ name: "ship", status: "in_progress", steps: s.shipAsked >= s.mode.pressed.checkedAt ? [{ name: "Check the commit may go out", status: "completed" }] : [] }] }); }
      const body = /\/commits\/[0-9a-f]{40}\/status$/.test(url) ? { statuses: [{ context: "staging/walk", state: "success" }] }
        : /\/actions\/workflows\/ci\.yml\/runs\?/.test(url) ? { workflow_runs: change(s => {
            // GitHub calls a run "queued" whenever one of its jobs waits for a machine, even while another deploys.
            s.asked++; if (s.mode.githubBlips && s.asked === 1) return null;
            const all = [...(s.asked <= s.ciJobs.length ? [{ id: 7, status: "queued" }] : []), { id: 6, status: "completed" }], want = (/[?&]status=(\w+)/.exec(url) || [])[1];
            return all.filter(x => !want || x.status === want); }) }
        : /\/actions\/runs\/7\/jobs/.test(url) ? { jobs: read().ciJobs[read().asked - 1] } : null;
      if (!body) unknown(`gh ${a.join(" ")}`);
      if (body.workflow_runs === null) { console.error("gh: HTTP 502"); process.exit(1); }
      const r = require("child_process").spawnSync("jq", ["-r", jq || "."], { input: JSON.stringify(body), encoding: "utf8" });
      if (r.status !== 0) unknown(`a jq filter that failed: ${r.stderr}`);
      process.stdout.write(r.stdout);
    },
    // The scripts this suite doesn't test: the turnstile, the hold, the lane and the AI smoke.
    script() {
      const s = read(), name = require("path").basename(a[0], ".js"), out = { "deploy-turnstile": "deploy=true", "change-lane": `frontend_only=${!s.backend}`, "staging-hold": `deploy=true\nbackend=${s.backend}`, "prod-ai-smoke": "" }[name];
      if (out == null) unknown(`node ${a.join(" ")}`);
      if (out) fs.appendFileSync(process.env.GITHUB_OUTPUT, out + "\n");
      if (name === "prod-ai-smoke") { change(x => { x.smoked = true; }); if (s.mode.smokeFails) { console.error("the AI smoke failed"); process.exit(1); } }
    },
  };
  (tools[tool] || (() => unknown(tool)))();
}
