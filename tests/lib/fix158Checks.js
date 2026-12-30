// FIX-158 · A SHIP, A STAGING DEPLOY, A HOTFIX AND A ROLL BACK, RUN STEP BY STEP AGAINST MADE-UP
// SERVICES (tests/lib/workflowRun.js), and where the server, the worker and the website end up.
//
// tests/stage1-staging.test.js §14 calls this. What would make it fail: the server moving before
// Vercel has taken the website; the AI smoke (or a whole build) standing between the server and the
// website; a roll back moving the server first; a `deploy --prod` without --skip-domain anywhere.
"use strict";
const { world } = require("./workflowRun");
const OLD = "a".repeat(40), NEW = "b".repeat(40), order = [OLD, NEW];
const PROD = "https://nonprofit-erp-production.up.railway.app";
const REFUSED = "Vercel refused the website because today's deployments are used up. Nothing changed: customers still have the version they had. Press Ship again when Vercel accepts deployments, or move Vercel to Pro.";
const UNBUILT = "The website didn't build, so nothing changed. Customers still have the version they had.";
const APART = `The server is on ${NEW.slice(0, 7)} and the website is still on ${OLD.slice(0, 7)}. Re-run this job to finish, or press Roll back.`;

const at = s => (x => (new Set(x).size === 1 ? `all ${x[0]}` : `web ${x[0]}, worker ${x[1]}, site ${x[2]}`))([s.web, s.worker, s.site].map(v => (v === NEW ? "new" : v === OLD ? "old" : String(v))));

async function ship(o = {}) {
  const back = o.input === "rollback", w = world({ order, sha: o.to || (back ? OLD : NEW), start: back ? NEW : OLD, ...o, ...(back ? {} : { stagingAt: NEW }) });
  const inputs = { sha: o.to || (back ? OLD : NEW), mode: back ? "rollback" : "ship", reason: o.reason || "", requested_by: "test", server_only: o.serverOnly || false };
  const r = await w.job("ship.yml", "ship", { inputs, attempt: o.attempt, vars: o.vars });
  return { ...w.end(), red: r.failed };
}
async function staging(o = {}) {
  const w = world({ order, sha: NEW, start: OLD, env: "staging", ...o });
  const r = await w.job("ci.yml", "deploy-staging", { needs: { combine: { result: "success" } } });
  return { ...w.end(), red: r.failed };
}
async function hotfix(o = {}) {
  const w = world({ order, sha: NEW, start: OLD, ...o }), needs = { combine: { result: "success" }, lane: { outputs: { lane: "hotfix" } } };
  const a = await w.job("ci.yml", "deploy-railway", { needs, vars: o.vars });
  const b = await w.job("ci.yml", "deploy-vercel", { needs: { ...needs, "deploy-railway": { result: a.failed ? "failure" : "success", outputs: a.outputs } }, vars: o.vars });
  return { ...w.end(), red: a.failed || b.failed, siteJobRan: b.ran };
}

module.exports = async function fix158(ok) {
  // [name, how to run it, where it must end, red?, more to hold]
  const cases = [];
  const add = (name, go, ends, red, more) => cases.push({ name, go, ends, red, more });
  for (const [who, go] of [["Ship", ship], ["Staging", staging], ["Hotfix", hotfix]]) {
    add(`${who}, all good`, () => go(), "all new", false, s => s.made === 1);
    add(`${who}, Vercel refuses the website: nothing moved, and railway up never ran`, () => go({ mode: { refuse: true } }), "all old", true, s => !s.ups.length && (who !== "Ship" || s.log.includes(REFUSED)));
    add(`${who}, the website doesn't build: the same`, () => go({ mode: { buildFails: true } }), "all old", true, s => !s.ups.length && /npm run build exited with 1/.test(s.log) && (who !== "Ship" || s.log.includes(UNBUILT)));
    add(`${who}, Vercel says yes with no address: red, never "carry on"`, () => go({ mode: { noAddress: true } }), "all old", true, s => !s.ups.length);
    add(`${who}, web fails`, () => go({ mode: { webFails: true } }), "all old", true, s => !s.promotes);
    add(`${who}, the worker fails: the website stays old`, () => go({ mode: { workerFails: true } }), "web new, worker old, site old", true, s => !s.promotes);
    add(`${who}, the promote fails once and then works`, () => go({ mode: { promoteFails: 1 } }), "all new", false, s => s.promotes === 2);
    add(`${who}, the promote never works: three tries, red, in plain words`, () => go({ mode: { promoteFails: 99 } }), "web new, worker new, site old", true,
      s => s.promotes === 3 && (who === "Staging" ? /website is still on aaaaaaa/.test(s.log) && !/press Roll back/.test(s.log) : s.log.includes(APART)));
    add(`${who}, the promote times out but worked: not tried again`, () => go({ mode: { promoteWorksButTimesOut: true } }), "all new", false, s => s.promotes === 1);
    add(`${who}, the tool answers in its other shape, for an AI agent: the same`, () => go({ mode: { agent: true } }), "all new", false, s => s.made === 1);
    add(`${who}, right after a roll back turned off Vercel's own switching`, () => go({ autoOff: true }), "all new", false);
  }
  for (const [who, go] of [["Ship", ship], ["Hotfix", hotfix]])
    add(`${who}, the AI smoke fails: red, and the website still followed`, () => go({ mode: { smokeFails: true } }), "all new", true, s => s.smoked);
  add("Ship, the smoke runs after the website is live", () => ship(), "all new", false, s => { const n = s.steps.map(x => x.name); return n.findIndex(x => /AI smoke/.test(x)) > n.indexOf("The live site serves this commit") && n.indexOf("The live site serves this commit") > 0; });
  add("Ship re-run after the promote gave up, with Vercel's day used up since: the website built the first time goes live", () => ship({ start: { web: NEW, worker: NEW, site: OLD }, tagged: [NEW], attempt: 2, mode: { refuse: true }, stagingMoved: true }), "all new", false, s => s.made === 0);
  add("Ship re-run in the same place with nothing built: it doesn't say nothing changed", () => ship({ start: { web: NEW, worker: NEW, site: OLD }, attempt: 2, mode: { refuse: true } }), "web new, worker new, site old", true, s => !/Nothing changed/.test(s.log) && /The server is on bbbbbbb and the website is still on aaaaaaa/.test(s.log));
  add("Ship of a commit staging doesn't serve is still refused", () => ship({ stagingMoved: true }), "all old", true, s => !s.vercel.length && !s.ups.length);
  add("Ship with the website's switch off: the server deploys as it does today", () => ship({ vars: { VERCEL_DEPLOY_ENABLED: "" } }), "web new, worker new, site old", false, s => !s.vercel.length);
  add("Hotfix with the website's switch off: the same", () => hotfix({ vars: { VERCEL_DEPLOY_ENABLED: "" } }), "web new, worker new, site old", false, s => !s.vercel.length && !s.siteJobRan);
  add("Hotfix with staging off, the old flow: whole", () => hotfix({ vars: { STAGING_ENABLED: "" } }), "all new", false);
  add("Staging, refused: the commit says so", () => staging({ mode: { refuse: true } }), "all old", true, s => { const l = s.statuses.at(-1); return l.state === "failure" && l.says === "Vercel refused the website, so staging didn't change"; });
  add("Staging, inside the walk window with only the marketing site changed: the website alone", () => staging({ backend: false }), "web old, worker old, site new", false, s => !s.ups.length && s.statuses.at(-1).says === "Frontend live on staging; the walk is next");
  add("Staging, all good: the words /ops reads, and staging's own build flags", () => staging(), "all new", false, s => s.statuses.map(x => x.says).join("|") === "Deploying to staging|Live on staging; the walk is next"
    && s.deployments.every(d => d.env.VITE_STEWARD_ENV === "staging" && d.env.VITE_API_URL === "https://web-staging.example"));

  // FIX-263: a Ship that was pressed goes before the next staging deploy. Red when: the step sits below the hold or after anything
  // that moves, waits for a roll back, waits past 25 minutes, or lets a silent GitHub stop or fail the deploy.
  const press = (title, minutesAgo, checkedAt) => ({ mode: { pressed: { title, minutesAgo, checkedAt } } }), SHIP = `Ship ${OLD} (pressed by test)`;
  add("Staging, no Ship pressed: it asks once and goes on", () => staging(), "all new", false, s => s.shipAsked === 1 && !s.movedFirst && /No Ship is waiting for its first check/.test(s.log));
  add("Staging, a Ship was pressed: nothing moves until its check is done on the third look", () => staging(press(SHIP, 1, 3)), "all new", false, s => s.shipAsked === 3 && !s.movedFirst && s.log.split("Staging stays where it is until then").length === 3);
  add("Staging, a Ship pressed 24 minutes ago that never gets a machine: it waits, then goes on", () => staging({ mode: { pressed: { title: SHIP, minutesAgo: 24, checkedAt: 999 } } }), "all new", false, s => s.shipAsked >= 2 && s.shipAsked <= 4);
  add("Staging, a Ship pressed 26 minutes ago: not waited for", () => staging(press(SHIP, 26, 999)), "all new", false, s => s.shipAsked === 1);
  add("Staging, a roll back: never waited for", () => staging(press(`Roll back to ${OLD} (pressed by test)`, 1, 999)), "all new", false, s => s.shipAsked === 1);
  add("Staging, GitHub silent: three tries, then it goes on", () => staging({ mode: { githubSilent: true } }), "all new", false, s => s.shipAsked === 3 && /GitHub didn't say whether a Ship was pressed/.test(s.log));
  add("Staging, a job that has already waited 65 minutes for its turn: it goes on, with time left to deploy", () => staging({ ...press(SHIP, 1, 999), mutate: wf => { wf.jobs["deploy-staging"].steps.find(x => x.id === "began").run = `echo "at=$(( $(date +%s) - 3900 ))" >> "$GITHUB_OUTPUT"`; } }), "all new", false, s => s.shipAsked === 0 && /running out of time/.test(s.log));

  const RB = { input: "rollback" };
  add("Roll back, the old website is found: no new deployment", () => ship({ ...RB, tagged: [OLD, NEW] }), "all old", false, s => s.made === 0 && s.vercel.some(v => /^rollback /.test(v)) && s.trace.length === 4 && s.trace[1].site === OLD);
  add("Roll back, Vercel won't roll back: it builds that commit instead", () => ship({ ...RB, tagged: [OLD, NEW], mode: { rollbackRefused: true } }), "all old", false, s => s.made === 1);
  add("Roll back, Vercel says yes and nothing happens: it builds that commit instead", () => ship({ ...RB, tagged: [OLD, NEW], mode: { rollbackLies: true } }), "all old", false, s => s.made === 1);
  add("Roll back to a ship from before this build, which has no tag", () => ship(RB), "all old", false, s => s.made === 1);
  add("Roll back, Vercel says no to everything: nothing moved, and it names server_only", () => ship({ ...RB, tagged: [OLD], mode: { rollbackRefused: true, refuse: true, promoteFails: 99 } }), "all new", true, s => !s.ups.length && /server_only/.test(s.log) && /Nothing changed/.test(s.log));
  add("Roll back, the website is already there: only the server moves", () => ship({ ...RB, start: { web: NEW, worker: NEW, site: OLD } }), "all old", false, s => !s.vercel.length);
  add("Roll back, the server fails after the website went back", () => ship({ ...RB, tagged: [OLD], mode: { webFails: true } }), "web new, worker new, site old", true, s => /The website is back on aaaaaaa/.test(s.log) && /was on bbbbbbb/.test(s.log) && /Re-run this job to finish/.test(s.log));
  add("Roll back, the worker fails: re-run the job, since /ops now names the newer commit", () => ship({ ...RB, tagged: [OLD], mode: { workerFails: true } }), "web old, worker new, site old", true, s => /Re-run this job/.test(s.log) && !/Press Roll back/.test(s.log));
  add("Roll back of a roll back, to a newer commit: the server goes first, as in a ship", () => ship({ ...RB, to: NEW, start: OLD, tagged: [OLD, NEW] }), "all new", false);
  add("Roll back, server only, with a reason: the server goes and the website is left", () => ship({ ...RB, serverOnly: true, reason: "Vercel is down and the server is wrong" }), "web old, worker old, site new", false, s => !s.vercel.length);
  add("…with no reason: refused", () => ship({ ...RB, serverOnly: true, reason: "  " }), "all new", true, s => !s.ups.length);
  add("…on a ship: refused", () => ship({ serverOnly: true, reason: "a long enough reason" }), "all old", true, s => !s.ups.length && !s.vercel.length);

  add("Ship, Railway says no but the server moved: it says where things are, never that nothing changed", () => ship({ mode: { webSaysNo: true } }), "web new, worker old, site old", true, s => /The server is on bbbbbbb/.test(s.log) && !/nothing changed|didn't deploy/i.test(s.log));
  add("Ship, web fails: it says what it read, and that Railway can finish late", () => ship({ mode: { webFails: true } }), "all old", true, s => /was on aaaaaaa/.test(s.log) && /can still finish/.test(s.log) && !/changed nothing/.test(s.log));
  add("Roll back, Railway says no but the server moved: the same", () => ship({ ...RB, tagged: [OLD], mode: { webSaysNo: true } }), "web old, worker new, site old", true, s => /The website and the server are back on aaaaaaa/.test(s.log) && !/server didn't move/.test(s.log));
  add("Roll back, the live site can't be read at the end: not known, never nothing changed", () => ship({ ...RB, tagged: [OLD], mode: { siteGoesDark: true, rollbackRefused: true, refuse: true, promoteFails: 99 } }), "all new", true, s => !/Nothing changed/.test(s.log) && /can't be read/.test(s.log));
  add("Undoing a roll back, refused: it says Roll back, never Ship", () => ship({ ...RB, to: NEW, start: OLD, mode: { refuse: true } }), "all old", true, s => /Press Roll back again/.test(s.log) && !/Press Ship/.test(s.log));
  add("Undoing a roll back, the promote never works: it doesn't offer Roll back, which would undo it", () => ship({ ...RB, to: NEW, start: OLD, mode: { promoteFails: 99 } }), "web new, worker new, site old", true, s => /Re-run this job to finish/.test(s.log) && !/press Roll back/i.test(s.log));
  add("Undoing a roll back, the worker fails: the same", () => ship({ ...RB, to: NEW, start: OLD, mode: { workerFails: true } }), "web new, worker old, site old", true, s => /Re-run this job to finish/.test(s.log) && !/press Roll back/i.test(s.log));
  add("After a server_only roll back, the same roll back without it brings the website too", () => ship({ ...RB, start: { web: OLD, worker: OLD, site: NEW }, tagged: [OLD] }), "all old", false, s => s.made === 0);

  const job = (name, status, conclusion = null) => ({ name, status, conclusion });
  add("Ship waits for a hotfix whose website job isn't listed yet", () => ship({ ciJobs: [
    [job("deploy-railway", "in_progress")], [job("deploy-railway", "completed", "success")], [job("deploy-railway", "completed", "failure")],
    [job("deploy-railway", "completed", "success"), job("deploy-vercel", "in_progress")], [job("deploy-railway", "completed", "success"), job("deploy-vercel", "completed", "success")]] }), "all new", false, s => s.asked === 5);
  add("…and never for a merge that deployed only to staging", () => ship({ ciJobs: [[job("deploy-railway", "completed", "skipped"), job("deploy-vercel", "completed", "skipped")]] }), "all new", false, s => s.asked === 1);

  add("Ship waits when GitHub can't say whether a hotfix is running", () => ship({ mode: { githubBlips: true }, ciJobs: [[], [job("deploy-railway", "in_progress")], [job("deploy-railway", "completed", "success"), job("deploy-vercel", "completed", "success")]] }), "all new", false, s => s.asked === 3);

  const done = new Array(cases.length); let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < cases.length) { const i = next++; done[i] = await cases[i].go(); } }));
  cases.forEach((c, i) => {
    const s = done[i], wrong = [];
    if (at(s) !== c.ends) wrong.push(`ended ${at(s)}, not ${c.ends}`);
    if (s.red !== c.red) wrong.push(s.red ? "went red" : "stayed green");
    // One said exception: server only, and the marketing site inside the walk window.
    if (s.newerSite.length && !/server only|server_only|walk window/.test(c.name)) wrong.push(`the website was newer than the server ${s.newerSite.length} time(s)`);
    if (s.unknown.length) wrong.push(`called something unknown: ${s.unknown[0]}`);
    if (s.tokenShown) wrong.push("the token was passed on the command line");
    if (c.more && !c.more(s)) wrong.push("a detail is wrong");
    ok(`${c.name} (${c.ends}${c.red ? ", red" : ""})`, !wrong.length, wrong.length ? `${wrong.join("; ")}${process.env.FIX158_LOG ? s.log : ""}` : undefined);
  });
};
if (require.main === module) {
  let bad = 0, n = 0; const only = process.argv[2];
  module.exports((name, good, why) => { if (only && !name.includes(only)) return; n++; if (!good) bad++; console.log(`  ${good ? "PASS" : "FAIL"}  ${name}${good ? "" : ` — ${why}`}`); }).then(() => { console.log(`${n - bad} passed, ${bad} failed`); process.exit(bad ? 1 : 0); });
}
