// AUTOMERGE-1 — GREEN PRs MERGE THEMSELVES, ONE AT A TIME, WITHOUT --admin.
//
// Guards what reaches main, and so what deploys: .github/workflows/automerge.yml
// and .github/workflows/keep-current.yml. It parses both, then runs each `run:`
// block in bash against a stub `gh` that applies the workflow's own --jq filters
// to fake API answers and records every call.
//
// WHAT WOULD MAKE THIS FAIL (each planted and watched go red before the green
// was trusted):
//   · `--admin` anywhere in either file                                 → §1
//   · GH_TOKEN from GITHUB_TOKEN / github.token instead of AUTOMERGE_TOKEN → §1
//   · the draft, `no-automerge` or same-repo condition dropped            → §2
//   · the missing-secret path failing the job or still calling gh        → §3
//   · auto-merge turned on while main requires no check (it would merge
//     the PR at once, before CI)                                          → §3
//   · keep-current with no concurrency group, or one that cancels         → §4
//   · keep-current updating a draft, a `no-automerge` PR, a PR without
//     auto-merge, or newest first; one failed update stopping the rest     → §5
//
//   §1  both files parse; the token is AUTOMERGE_TOKEN; no --admin
//   §2  automerge.yml: the triggers, and the job skips drafts, no-automerge and forks
//   §3  automerge.yml's script: no token passes; no required check, no merge; else merge --auto
//   §4  keep-current.yml: push to main, one at a time, never cancelled
//   §5  keep-current.yml's script: oldest first, only auto-merge PRs, a failure does not stop it
//       (only while main requires PRs to be up to date: strict false or unset lists and rebases nothing)
//
// No server and no database. Needs bash and jq (both on the CI runner).

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const yaml = (() => {
  try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); }
})();

let passed = 0, failed = 0;
const ok = (cond, msg) => { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.log(`  ✗ ${msg}`); } };

const read = (f) => fs.readFileSync(path.join(ROOT, ".github", "workflows", f), "utf8");
const srcA = read("automerge.yml");
const srcK = read("keep-current.yml");
// js-yaml throws on a duplicate key or bad indentation: this is the YAML lint.
const A = yaml.load(srcA);
const K = yaml.load(srcK);

// ── a stub gh ───────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "automerge1-"));
const bin = path.join(tmp, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash
printf '%s|TOKEN=%s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" "$GH_TOKEN" >> "$GH_LOG"
jqf=""; prev=""
for a in "$@"; do [ "$prev" = "--jq" ] && jqf="$a"; prev="$a"; done
# GATE-1: the api answers by path (the rules, a PR, its files, a file's contents, a commit's status).
[ -n "$FILES_JSON" ] || FILES_JSON='[]'
[ -n "$STATUS_JSON" ] || STATUS_JSON='{"statuses":[]}'
[ -n "$PR_JSON" ] || PR_JSON='{"head":{"sha":"h1"},"base":{"sha":"b1"}}'
case "$1 $2" in
  "api repos/"*"/commits/"*"/pulls"*) printf '%s' "\${PULLS_JSON:-[]}" | jq -r "$jqf" ;;
  "api repos/"*"/statuses/"*)       exit 0 ;;
  "api repos/"*"/pulls/"*"/files"*) printf '%s' "$FILES_JSON" | jq -r "$jqf" ;;
  "api repos/"*"/contents/"*)       exit "\${CONTENTS_EXIT:-1}" ;;
  "api repos/"*"/commits/"*"/status"*) printf '%s' "$STATUS_JSON" | jq -r "$jqf" ;;
  "api repos/"*"/pulls/"*)          printf '%s' "$PR_JSON" | jq -r "$jqf" ;;
  "api "*)            printf '%s' "$RULES_JSON" | jq -r "$jqf" ;;
  "pr list")          printf '%s' "$PRS_JSON" | jq -r "$jqf" ;;
  "pr update-branch") for f in $FAIL_PRS; do [ "$3" = "$f" ] && exit 1; done; exit 0 ;;
  "pr merge")         exit 0 ;;
  *)                  echo "stub gh: unexpected $*" >&2; exit 9 ;;
esac
`, { mode: 0o755 });

function runStep(script, env) {
  const log = path.join(tmp, `log-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(log, "");
  const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    env: { PATH: `${bin}:${process.env.PATH}`, GH_LOG: log, ...env }, encoding: "utf8", cwd: ROOT,
  });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { code: r.status, out: (r.stdout || "") + (r.stderr || ""), calls };
}

// ── §1 ──────────────────────────────────────────────────────────────────────
console.log("§1 both files parse; the token is AUTOMERGE_TOKEN; no --admin");
ok(A && K, "automerge.yml and keep-current.yml parse as YAML");
const stepA = A.jobs.enable.steps[0];
const stepK = K.jobs.update.steps[0];
ok(stepA.env.GH_TOKEN === "${{ secrets.AUTOMERGE_TOKEN }}", "automerge.yml: GH_TOKEN is secrets.AUTOMERGE_TOKEN");
ok(stepK.env.GH_TOKEN === "${{ secrets.AUTOMERGE_TOKEN }}", "keep-current.yml: GH_TOKEN is secrets.AUTOMERGE_TOKEN");
for (const [f, src] of [["automerge.yml", srcA], ["keep-current.yml", srcK]]) {
  const code = src.split("\n").filter(l => !/^\s*#/.test(l)).join("\n"); // comments may say the word
  ok(!/--admin\b/.test(code), `${f}: never --admin`);
  ok(!/GH_TOKEN:\s*\$\{\{\s*(secrets\.GITHUB_TOKEN|github\.token)/.test(src), `${f}: GH_TOKEN never comes from GITHUB_TOKEN`);
}

// ── §2 ──────────────────────────────────────────────────────────────────────
console.log("§2 automerge.yml: triggers and skips");
const prOn = A.on.pull_request;
ok(["opened", "reopened", "ready_for_review", "synchronize"].every(t => prOn.types.includes(t)), "runs on opened, reopened, ready_for_review, synchronize");
const cond = A.jobs.enable.if.replace(/\s+/g, " ");
ok(/github\.event\.pull_request\.draft == false/.test(cond), "the job skips drafts");
ok(/!contains\(github\.event\.pull_request\.labels\.\*\.name, 'no-automerge'\)/.test(cond), "the job skips PRs labelled no-automerge");
ok(/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/.test(cond), "the job runs only for PRs from this repo");

// ── §3 ──────────────────────────────────────────────────────────────────────
console.log("§3 automerge.yml's script");
const PR_URL = "https://github.com/example/repo/pull/7";
const RULE_ON = JSON.stringify([{ type: "deletion" }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }]);
const RULE_OFF = JSON.stringify([{ type: "deletion" }, { type: "non_fast_forward" }]);
let r = runStep(stepA.run, { GH_TOKEN: "", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON });
ok(r.code === 0, "no AUTOMERGE_TOKEN: the job passes");
ok(r.out.includes("AUTOMERGE_TOKEN not set; merge by hand"), "no AUTOMERGE_TOKEN: it prints \"AUTOMERGE_TOKEN not set; merge by hand\"");
ok(r.calls.length === 0, "no AUTOMERGE_TOKEN: gh is never called");

r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_OFF });
ok(r.code === 0 && !r.calls.some(c => c.startsWith("pr merge")), "main requires no check: auto-merge is not turned on (it would merge before CI)");

r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON });
const merge = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && merge.length === 1, "main requires a check: gh pr merge is called once");
ok(merge[0] === `pr merge --auto --squash --delete-branch ${PR_URL}|TOKEN=pat-fake`, "…as --auto --squash --delete-branch on the PR, with the personal token");
ok(r.calls.some(c => c.startsWith("api repos/example/repo/rules/branches/main") && c.endsWith("TOKEN=read-fake")), "the rule check reads with the workflow's own read-only token");
// PIPE-1: with a merge_queue rule on main, a green PR joins the queue: no method flag.
const RULE_QUEUE = JSON.stringify([{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "test" }] } }, { type: "merge_queue", parameters: { merge_method: "SQUASH" } }]);
r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_QUEUE });
const qmerge = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && qmerge.length === 1 && qmerge[0] === `pr merge --auto ${PR_URL}|TOKEN=pat-fake`, "merge queue required: gh pr merge --auto joins the queue (no --squash, no --delete-branch)");

// GATE-1: a PR that changes a sentence in docs/INVARIANTS.md (which main already has) waits for
// invariants/approved: auto-merge is turned off, not on, until /ops's Approve sets success.
const INVF = JSON.stringify([{ filename: "docs/INVARIANTS.md" }, { filename: "server/x.js" }]);
r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON, FILES_JSON: INVF, CONTENTS_EXIT: "0" });
let gm = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && gm.length === 1 && gm[0].startsWith(`pr merge --disable-auto ${PR_URL}`) && /waits for Jonathan's Approve/.test(r.out),
  "GATE-1: a PR changing a sentence, not approved: auto-merge is turned off, never on");
r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON, FILES_JSON: INVF, CONTENTS_EXIT: "0",
  STATUS_JSON: JSON.stringify({ statuses: [{ context: "invariants/approved", state: "pending" }] }) });
ok(r.code === 0 && !r.calls.some(c => c.startsWith("pr merge --auto")), "GATE-1: …and while invariants/approved is pending");
r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON, FILES_JSON: INVF, CONTENTS_EXIT: "0",
  STATUS_JSON: JSON.stringify({ statuses: [{ context: "invariants/approved", state: "success" }] }) });
gm = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && gm.length === 1 && gm[0] === `pr merge --auto --squash --delete-branch ${PR_URL}|TOKEN=pat-fake`, "GATE-1: approved on /ops: auto-merge is turned on");
r = runStep(stepA.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PR_URL, RULES_JSON: RULE_ON, FILES_JSON: INVF, CONTENTS_EXIT: "1" });
ok(r.code === 0 && r.calls.some(c => c.startsWith("pr merge --auto --squash")), "GATE-1: the first list (main has no docs/INVARIANTS.md yet) is not held here");
const app = A.jobs.approved;
ok(!!app && /github\.event\.context == 'invariants\/approved'/.test(app.if) && /github\.event\.state == 'success'/.test(app.if) && A.on.status !== undefined,
  "GATE-1: a success on invariants/approved (the status event) turns auto-merge on for that PR");
// QUEUE-1: the approved job enqueues like `enable` does: with a merge_queue rule, no method flag.
const RULE_QUEUE_ON = JSON.stringify([...JSON.parse(RULE_ON), { type: "merge_queue" }]);
const PULLS = JSON.stringify([{ state: "open", draft: false, head: { sha: "abc1234" }, labels: [], html_url: PR_URL }]);
const appStep = app.steps[0].run;
r = runStep(appStep, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", SHA: "abc1234", RULES_JSON: RULE_QUEUE_ON, PULLS_JSON: PULLS });
gm = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && gm.length === 1 && gm[0] === `pr merge --auto ${PR_URL}|TOKEN=pat-fake`, "QUEUE-1: approved on /ops with the merge queue on: the PR joins the queue (no --squash, no --delete-branch)", r);
r = runStep(appStep, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", SHA: "abc1234", RULES_JSON: RULE_ON, PULLS_JSON: PULLS });
gm = r.calls.filter(c => c.startsWith("pr merge"));
ok(r.code === 0 && gm.length === 1 && gm[0] === `pr merge --auto --squash --delete-branch ${PR_URL}|TOKEN=pat-fake`, "QUEUE-1: …and without the queue, the old squash auto-merge", r);
r = runStep(appStep, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", SHA: "abc1234", RULES_JSON: RULE_QUEUE_ON,
  PULLS_JSON: JSON.stringify([{ state: "open", draft: false, head: { sha: "abc1234" }, labels: [{ name: "no-automerge" }], html_url: PR_URL }]) });
ok(r.code === 0 && !r.calls.some(c => c.startsWith("pr merge")), "QUEUE-1: …and a no-automerge PR never joins the queue", r);

// QUEUE-1: invariants/approved on the queue's own commit is the PR's decision, copied, never a new one.
const I = yaml.load(read("invariants.yml"));
ok(I.on.merge_group && I.jobs.status.if === "github.event_name == 'pull_request'" && I.jobs.queue.if === "github.event_name == 'merge_group'",
  "QUEUE-1: invariants.yml runs on merge_group, and only its queue job does");
const qStep = I.jobs.queue.steps[0].run;
const QREF = "refs/heads/gh-readonly-queue/main/pr-7-0123456789abcdef0123456789abcdef01234567";
const qEnv = st => ({ GH_TOKEN: "tok", REPO: "example/repo", QUEUE_REF: QREF, QUEUE_SHA: "q999", RUN_URL: "u",
  PR_JSON: JSON.stringify({ head: { sha: "h7" } }), STATUS_JSON: JSON.stringify({ statuses: st ? [{ context: "invariants/approved", state: st }] : [] }) });
const posted = c => (c.find(x => x.startsWith("api repos/example/repo/statuses/q999")) || "");
r = runStep(qStep, qEnv("success"));
ok(r.code === 0 && /state=success/.test(posted(r.calls)) && r.calls.some(c => c.startsWith("api repos/example/repo/commits/h7/status")),
  "QUEUE-1: the queued PR (#7, read from the queue ref) was approved: success on the queue's commit", r);
for (const st of ["pending", "failure", ""]) {
  r = runStep(qStep, qEnv(st));
  ok(r.code === 0 && /state=failure/.test(posted(r.calls)), `QUEUE-1: …PR's status ${st || "not set"}: failure on the queue's commit, never success or pending`, r);
}
r = runStep(qStep, { ...qEnv("success"), QUEUE_REF: "refs/heads/feature/x" });
ok(r.code === 0 && /state=failure/.test(posted(r.calls)), "QUEUE-1: a ref that names no queued PR is failure, not a guess", r);

// ── §4 ──────────────────────────────────────────────────────────────────────
console.log("§4 keep-current.yml: push to main, one at a time");
ok(Array.isArray(K.on.push.branches) && K.on.push.branches.includes("main") && !K.on.pull_request, "runs on push to main only");
const conc = K.concurrency || K.jobs.update.concurrency;
ok(conc && typeof conc.group === "string" && conc.group.length > 0 && !/\$\{\{/.test(conc.group), "has one fixed concurrency group");
ok(conc && conc["cancel-in-progress"] === false, "a running update is never cancelled");

// ── §5 ──────────────────────────────────────────────────────────────────────
console.log("§5 keep-current.yml's script");
const am = { enabledAt: "2026-11-08T10:00:00Z" };
const PRS = JSON.stringify([
  { number: 40, createdAt: "2026-11-08T12:00:00Z", isDraft: false, autoMergeRequest: am, labels: [] },
  { number: 31, createdAt: "2026-11-08T09:00:00Z", isDraft: false, autoMergeRequest: am, labels: [] },
  { number: 35, createdAt: "2026-11-08T10:00:00Z", isDraft: false, autoMergeRequest: am, labels: [] },
  { number: 33, createdAt: "2026-11-08T09:30:00Z", isDraft: false, autoMergeRequest: null, labels: [] },
  { number: 34, createdAt: "2026-11-08T09:40:00Z", isDraft: true, autoMergeRequest: am, labels: [] },
  { number: 36, createdAt: "2026-11-08T09:50:00Z", isDraft: false, autoMergeRequest: am, labels: [{ name: "no-automerge" }] },
]);
r = runStep(stepK.run, { GH_TOKEN: "", REPO: "example/repo", PRS_JSON: PRS });
ok(r.code === 0 && r.out.includes("AUTOMERGE_TOKEN not set; merge by hand") && r.calls.length === 0, "no AUTOMERGE_TOKEN: it says so, passes, and calls nothing");

// MAIN-FIX: keep-current rebases only while main requires a PR to be up to date (strict).
const RULE_STRICT = JSON.stringify([{ type: "deletion" }, { type: "required_status_checks",
  parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: "test" }] } }]);
const RULE_NOT_STRICT = JSON.stringify([{ type: "required_status_checks",
  parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: "test" }] } }]);
r = runStep(stepK.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PRS_JSON: PRS, RULES_JSON: RULE_STRICT });
const updated = r.calls.filter(c => c.startsWith("pr update-branch")).map(c => Number(c.split(" ")[2]));
ok(r.code === 0, "the job passes");
ok(JSON.stringify(updated) === JSON.stringify([31, 35, 40]), `updates only the auto-merge PRs, oldest first (got ${JSON.stringify(updated)})`);
ok(r.calls.filter(c => !c.startsWith("api repos/example/repo/rules")).every(c => c.endsWith("TOKEN=pat-fake")), "every PR call uses the personal token (the rule read uses the read-only one)");
// PIPE-1: while main requires the merge queue, keep-current rebases nothing.
const kq = runStep(stepK.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PRS_JSON: PRS, RULES_JSON: RULE_QUEUE });
ok(kq.code === 0 && !kq.calls.some(c => c.startsWith("pr update-branch") || c.startsWith("pr list")), "merge queue required: keep-current lists and rebases nothing");
// MAIN-FIX: up to date not required (strict false, or no strict at all): a PR behind main merges, so nothing to rebase.
for (const [rules, why] of [[RULE_NOT_STRICT, "strict false"], [RULE_ON, "strict not set"]]) {
  const ks = runStep(stepK.run, { GH_TOKEN: "pat-fake", READ_TOKEN: "read-fake", REPO: "example/repo", PRS_JSON: PRS, RULES_JSON: rules });
  ok(ks.code === 0 && !ks.calls.some(c => c.startsWith("pr update-branch") || c.startsWith("pr list")), `up to date not required (${why}): keep-current lists and rebases nothing`);
}

r = runStep(stepK.run, { GH_TOKEN: "pat-fake", REPO: "example/repo", PRS_JSON: PRS, FAIL_PRS: "31", RULES_JSON: RULE_STRICT });
const after = r.calls.filter(c => c.startsWith("pr update-branch")).map(c => Number(c.split(" ")[2]));
ok(r.code === 0 && JSON.stringify(after) === JSON.stringify([31, 35, 40]), "a PR that cannot update does not stop the others");

// ── §6 ──────────────────────────────────────────────────────────────────────
// PIPE-2: green means merged. Taking the label off turns auto-merge on, and a green PR held with no reason is told what it waits for.
// Red when: `unlabeled` leaves automerge.yml; a written reason, a PR green for 14 minutes, a red one or one already told gets a
// comment; an unapproved sentence change is not named; held-green.yml runs a PR's own code or can do more than comment.
console.log("§6 PIPE-2: a green PR held with no reason written");
ok(prOn.types.includes("unlabeled"), "automerge.yml runs when a label comes off, so lifting no-automerge merges a green PR");
{
  const H = require("../scripts/ci/held-green");
  const now = Date.parse("2026-12-23T12:00:00Z"), ago = m => new Date(now - m * 60000).toISOString();
  const pr = o => ({ state: "OPEN", draft: false, labels: ["no-automerge"], body: "Adds a thing.", sha: "abc", comments: [], greenAt: ago(16), invariants: false, approved: "", mergeable: "MERGEABLE", changesAsked: false, ...o });
  const told = H.decide(pr(), now);
  ok(/green for 15 minutes/.test(told.say || "") && /take the `no-automerge` label off/.test(told.say), "green 16 minutes, labelled, no reason: told what it waits for");
  ok(/Jonathan's Approve on \/ops/.test(H.decide(pr({ invariants: true, approved: "pending" }), now).say || ""), "…and an unapproved change to a sentence is named as Jonathan's");
  ok(!/Approve on/.test(H.decide(pr({ invariants: true, approved: "success" }), now).say || "Approve on"), "…and not once it is approved");
  ok(H.decide(pr({ greenAt: ago(14) }), now).wait === 60, "green 14 minutes: it waits the last one");
  for (const [what, o] of [["its reason is written", { body: "Adds a thing.\n\n**Hold:** Jonathan reads the copy first" }], ["not labelled", { labels: [] }], ["test is red or running", { greenAt: null }],
    ["a draft", { draft: true }], ["merged", { state: "MERGED" }], ["already told about this commit", { comments: [H.MARK("abc") + " x"] }]])
    ok(!!H.decide(pr(o), now).quiet, `nothing is said when: ${what}`);
  for (const b of ["Hold:", "<!-- Hold: why -->", "The household: three people", "It should hold up."]) ok(H.reasonIn(b) === "", `not a reason: ${JSON.stringify(b)}`);
  const G = yaml.load(read("held-green.yml")), steps = G.jobs.tell.steps;
  ok(steps[0].with.ref === "main" && !/pull_request_target/.test(read("held-green.yml")), "held-green.yml runs main's script, never the PR's");
  ok(JSON.stringify(G.permissions) === JSON.stringify({ contents: "read", checks: "read", statuses: "read", "pull-requests": "write" }) && !/secrets\./.test(read("held-green.yml")), "…with a token that can only read and comment");
  ok(G.on.workflow_run.workflows[0] === yaml.load(read("ci.yml")).name, "…when CI finishes, by the name CI has");
  const R = require("../scripts/ci/room-left"), line = kb => `x\n  ROOM {"within":3,"left":[{"what":"in all","kb":${kb},"bar":335}]}\n`;
  ok(R.tight(R.roomIn(line(333))).length === 1 && /2 KB left/.test(R.comment(R.roomIn(line(333)), R.tight(R.roomIn(line(333))))), "Home at 333 of 335 KB is said on the PR");
  ok(!R.tight(R.roomIn(line(332))).length && !R.tight(R.roomIn("no line")).length, "…at 332 it is not, nor when perf-app did not run");
}

// ── §7 ──────────────────────────────────────────────────────────────────────
// HOLD-1: a PR on hold runs its quick checks only, can't go green on them, and is run whole when the hold comes off.
// Red when: `test` is skipped or green on a held PR (it would merge untested the moment the label is off); a run on main or a PR
// not on hold loses its plan or shards; a run that tested everything is started again by lifting a label; GitHub not answering reads as held.
console.log("§7 HOLD-1: a PR on hold runs its quick checks only");
{
  const C = yaml.load(read("ci.yml")), O = yaml.load(read("hold-off.yml")), HOLD = require("../scripts/ci/hold");
  // GitHub's conditions, worked out for one run. Every name they use must be known here, so a new one fails instead of passing.
  const truth = (cond, { event = "pull_request", o = {} }) => {
    const out = { skip: "false", docs_only: "false", lane: "full", product: "", held: "", ...o };
    const js = String(cond).replace(/needs\.tree-check\.outputs\.(\w+)/g, (_, k) => { if (!(k in out)) throw new Error(k); return JSON.stringify(out[k]); })
      .replace(/github\.event_name/g, JSON.stringify(event)).replace(/steps\.late\.outputs\.moved/g, '"true"').replace(/steps\.late-nm-cache\.outputs\.cache-hit/g, '""').replace(/hashFiles\('[^']*'\)/g, '"h"').replace(/\b(always|failure)\(\)/g, "true");
    return Function(`"use strict"; return !!(${js})`)();
  };
  const on = (name, how) => truth(C.jobs[name].if, how), held = { o: { held: "true" } };
  ok(!on("plan", held) && !on("shard", held), "on hold: no plan and no shards");
  ok(on("guards", held) && on("semgrep", held) && on("combine", held), "…the guards and semgrep still run, and `test` is never skipped (a skipped required check reads as passed)");
  for (const [what, how] of [["a PR not on hold", { o: { held: "false" } }], ["a push to main", { event: "push" }], ["a merge-queue run", { event: "merge_group" }], ["the nightly battery", { event: "workflow_dispatch" }]])
    ok(on("plan", how) && on("shard", how) && on("combine", how), `${what} runs its plan, its shards and \`test\``);
  const tc = C.jobs["tree-check"], ask = tc.steps.find(s => /hold\.js check/.test(s.run || "")), mark = tc.steps.find(s => s.name === HOLD.QUICK_STEP);
  ok(tc.outputs.held === "${{ steps.h.outputs.held }}" && ask.id === "h" && ask.if === "github.event_name == 'pull_request'" && mark.if === "steps.h.outputs.held == 'true'", "only a pull request can be on hold, and the run says so by a step hold.js looks for");
  const [, gate, ...rest] = C.jobs.combine.steps, say = path.join(tmp, "summary");
  const script = (h, lane) => runStep(gate.run.replace(/\$\{\{ needs\.\w+\.result \}\}/g, "success"), { HELD: h, LANE: lane, GITHUB_STEP_SUMMARY: say });
  ok(gate.env.HELD === "${{ needs.tree-check.outputs.held }}" && ["full", "marketing", "product:programs"].every(l => script("true", l).code === 1) && /On hold, not tested/.test(script("true", "full").out), "on hold, `test` is red in every lane, even with every quick check green, and says why");
  ok(script("false", "full").code === 0 && script("", "full").code === 0 && script("", "marketing").code === 0, "…and otherwise that step passes as it did");
  const full = { o: { held: "false" } };
  ok(rest.length > 20 && rest.every(s => s.if && !truth(s.if, held)) && rest.filter(s => truth(s.if, full)).length > 15, "on hold, every later step of `test` is skipped: no shard to read, nothing posted");
  // the label, read live
  const api = path.join(tmp, "api"); fs.mkdirSync(api);
  fs.writeFileSync(path.join(api, "gh"), `#!/bin/bash\necho "$*" >> "$GH_LOG"\nn=$(wc -l < "$GH_LOG")\ncase "$*" in\n  *rerun|*cancel) exit 0 ;;\n  *"/pulls/"*) [ -n "$PR_JSON" ] || exit 1; printf '%s' "$PR_JSON" ;;\n  *"/jobs?"*) [ "$n" -gt 5 ] && printf '%s' "$JOBS2" || printf '%s' "$JOBS1" ;;\n  *"/runs?"*) [ "$n" -gt 4 ] && printf '%s' "$RUNS2" || printf '%s' "$RUNS1" ;;\nesac\n`, { mode: 0o755 });
  const hold = (args, env) => {
    const log = path.join(tmp, `hold-${Math.random().toString(36).slice(2)}`), gout = log + ".out"; fs.writeFileSync(log, ""); fs.writeFileSync(gout, "");
    const r = spawnSync("node", ["scripts/ci/hold.js", ...args], { cwd: ROOT, encoding: "utf8", env: { PATH: `${api}:${process.env.PATH}`, GH_LOG: log, GITHUB_OUTPUT: gout, GITHUB_REPOSITORY: "example/repo", HOLD_WAIT_S: "0.01", ...env } });
    return { code: r.status, out: fs.readFileSync(gout, "utf8").trim(), posts: fs.readFileSync(log, "utf8").split("\n").filter(l => /-X POST/.test(l)).map(l => l.split("/").pop()) };
  };
  const pr = (...labels) => JSON.stringify({ state: "open", head: { sha: "abc" }, labels: labels.map(name => ({ name })) });
  ok(hold(["check"], { PR_NUMBER: "7", PR_JSON: pr("main-fix", "no-automerge") }).out === "held=true" && hold(["check"], { PR_NUMBER: "7", PR_JSON: pr("main-fix") }).out === "held=false", "the label is read from GitHub at that moment");
  const quiet = hold(["check"], { PR_NUMBER: "7", PR_JSON: "" });
  ok(quiet.code === 0 && quiet.out === "held=false", "…and when GitHub doesn't answer, everything runs");
  // the hold comes off
  const runs = (status, conclusion = null) => JSON.stringify({ workflow_runs: [{ id: 5, run_number: 2, status, conclusion }, { id: 4, run_number: 1, status: "completed" }] });
  const jobs = (quick, status = "completed") => JSON.stringify({ jobs: [{ name: "tree-check", status, steps: [{ name: HOLD.READ_STEP, conclusion: status === "completed" ? "success" : null }, { name: HOLD.QUICK_STEP, conclusion: quick ? "success" : "skipped" }] }] });
  const off = (r1, j1, r2 = r1, j2 = j1, who = pr()) => hold(["release", "--pr", "7"], { PR_JSON: who, RUNS1: r1, JOBS1: j1, RUNS2: r2, JOBS2: j2 }).posts.join();
  const done = runs("completed", "failure");
  ok(off(done, jobs(true)) === "rerun", "a quick run that has ended is run again, whole");
  ok(off(runs("in_progress"), jobs(true), done, jobs(true)) === "force-cancel,rerun", "…one still going is stopped first");
  ok(off(done, jobs(false)) === "" && off(runs("in_progress"), jobs(false)) === "", "a run that tested everything is never started again, red or still going: a label is not a second try");
  ok(off(runs("in_progress"), jobs(false, "in_progress"), runs("in_progress"), jobs(true)).startsWith("force-cancel"), "…one that is reading the label just then is asked again");
  const cut = (...more) => JSON.stringify({ jobs: [{ name: "tree-check", status: "completed", conclusion: "cancelled", steps: [{ name: "Run actions/checkout@v4", conclusion: "cancelled" }, { name: HOLD.READ_STEP, conclusion: "skipped" }, { name: HOLD.QUICK_STEP, conclusion: "skipped" }] }, ...more] });
  ok(tc.steps.some(s => s.name === HOLD.READ_STEP && /hold\.js check/.test(s.run)) && off(done, cut()) === "rerun" && off(runs("queued"), cut({ name: "test", status: "queued" }), done, cut()) === "force-cancel,rerun", "a run cut off before it read the label tested nothing, so it is started whole (29 Dec: the pull request would have waited for good)");
  ok(off(done, cut({ name: "shard (1)", status: "completed", conclusion: "failure" })) === "", "…but never one that has a shard");
  ok(off(JSON.stringify({ workflow_runs: [] }), "") === "" && off(done, jobs(true), done, jobs(true), pr("no-automerge")) === "", "nothing is started with no run yet, or with the label back on");
  const src = read("hold-off.yml"), w = O.jobs.whole;
  ok(JSON.stringify(O.on.pull_request.types) === '["unlabeled"]' && /label\.name == 'no-automerge'/.test(w.if) && /head\.repo\.full_name == github\.repository/.test(w.if), "hold-off.yml runs when no-automerge comes off a PR of this repo");
  ok(w.steps[0].with.ref === "main" && !/pull_request_target|secrets\./.test(src) && JSON.stringify(O.permissions) === JSON.stringify({ contents: "read", "pull-requests": "read", actions: "write" }), "…runs main's script, with a token that can't write code, labels or merges");
}

// ── §8 ──────────────────────────────────────────────────────────────────────
// HOLD-1 part 2: main tests the newest waiting version. Red when: a run steps aside with nothing newer, for a commit that does
// not contain it, with no other main run testing (staging would never move), or as a hotfix; it stops a run that is not itself;
// an unanswered question skips the tests; a run that stepped aside is trusted as green by a later push.
console.log("§8 HOLD-1: main tests the newest waiting version");
{
  const N = require("../scripts/ci/newest-main"), T = require("../scripts/ci/tree-already-passed");
  const sh = [{ name: "tree-check", status: "completed" }, { name: "shard (1)", status: "in_progress" }, { name: "shard (2)", status: "completed", conclusion: "success" }], done = sh.map(j => ({ ...j, status: "completed", conclusion: "success" })), ended = [...done, { name: "test", status: "completed", conclusion: "success" }];
  const run = (id, o = {}) => ({ id, run_number: id, status: "in_progress", head_sha: String(id).repeat(40).slice(0, 40), jobs: [{ name: "tree-check", status: "queued" }], contains: true, ...o });
  const me = run(5), go = (runs, o = {}) => N.decide({ me, runs: [me, ...runs], lane: "staging", staging: true, ...o }).aside;
  const older = run(4, { jobs: sh }), newer = run(6, { status: "queued" });
  ok(go([older, newer]) === true, "a newer version waits and an older one is testing: this one steps aside");
  ok(go([run(4, { status: "completed" }), run(7, { jobs: sh }), newer]) === true, "…or the newer one is testing already");
  ok(go([older]) === false && go([older, run(6, { status: "completed" })]) === false, "nothing newer is waiting: it tests");
  ok(go([older, run(6, { contains: false })]) === false && go([older, run(6, { contains: undefined })]) === false, "the newer one doesn't contain it, or nobody could say: it tests");
  ok(go([newer]) === false && go([run(4, { jobs: ended }), newer]) === false && go([run(4), newer]) === false, "no other main run is testing (none, one deploying or walking, one not started): it tests, so staging always moves");
  ok(go([older, newer], { lane: "hotfix" }) === false && go([older, newer], { staging: false }) === false, "a hotfix tests, and so does every merge when staging is off");
  const wait = { name: "test", status: "queued" };
  ok(go([run(4, { jobs: [...done, wait] }), newer]) === false, "the other run's shards are all done and only `test` is waiting: this one tests, so main isn't idle meanwhile");
  ok(go([run(4, { jobs: [...sh, { name: "shard (3)", status: "completed", conclusion: "failure" }] }), newer]) === false && go([run(4, { jobs: [{ name: "shard (1)", status: "queued" }] }), newer]) === true, "the other run has a failed shard already: this one tests (and shards still in line do count as testing)");
  const api = path.join(tmp, "api8"); fs.mkdirSync(api);
  fs.writeFileSync(path.join(api, "gh"), `#!/bin/bash\necho "$*" >> "$GH_LOG"\n[ "$BROKEN" = 1 ] && [[ "$*" == *"/compare/"* ]] && exit 1\ncase "$*" in\n  *cancel) exit 0 ;;\n  *"/runs/5") printf '%s' "$ME" ;;\n  *"/runs?"*) printf '%s' "$RUNS" ;;\n  *"/runs/4/jobs"*) printf '%s' "$OLD" ;;\n  *"/jobs?"*) printf '{"jobs":[]}' ;;\n  *"/compare/"*) printf '{"status":"%s"}' "$CMP" ;;\n  *"/pulls") printf '%s' "\${PULLS:-[]}" ;;\n  *) exit 9 ;;\nesac\n`, { mode: 0o755 });
  const real = env => {
    const log = path.join(tmp, `aside-${Math.random().toString(36).slice(2)}`); fs.writeFileSync(log, "");
    const r = spawnSync("node", ["scripts/ci/newest-main.js"], { cwd: ROOT, encoding: "utf8", env: { PATH: `${api}:${process.env.PATH}`, GH_LOG: log, GITHUB_REPOSITORY: "example/repo", GITHUB_RUN_ID: "5", GITHUB_SHA: me.head_sha, STAGING_ENABLED: "true", ASIDE_WAIT_S: "0.01", CMP: "ahead",
      ME: JSON.stringify({ ...me, workflow_id: 1 }), RUNS: JSON.stringify({ workflow_runs: [newer, me, older] }), OLD: JSON.stringify({ jobs: sh }), ...env } });
    return { code: r.status, out: r.stdout, posts: fs.readFileSync(log, "utf8").split("\n").filter(l => /-X/.test(l)) };
  };
  const did = real();
  ok(did.posts.length === 1 && /\/actions\/runs\/5\/force-cancel$/.test(did.posts[0]) && did.code === 0 && /did not stop this run, so it tests everything/.test(did.out), "it stops itself and no other run, and tests everything if GitHub didn't stop it");
  for (const [what, env] of [["GitHub doesn't answer", { BROKEN: "1" }], ["the newer commit isn't on top of this one", { CMP: "diverged" }], ["its PR is a hotfix", { PULLS: JSON.stringify([{ number: 9, labels: [{ name: "hotfix" }], body: "Hotfix reason: receipts are not going out" }]) }]])
    ok((r => r.code === 0 && !r.posts.length)(real(env)), `it tests when ${what}`);
  ok(T.beforeGreen([{ run_number: 5, status: "completed", conclusion: "cancelled" }], null) === false, "a run that stepped aside vouches for no later push");
  const p = yaml.load(read("ci.yml")).jobs.plan, at = p.steps.findIndex(s => /newest-main\.js/.test(s.run || ""));
  ok(p.steps[at].if === "github.event_name == 'push' && github.ref == 'refs/heads/main'" && at < p.steps.findIndex(s => /run-all\.sh --plan/.test(s.run || "")) && !(read("ci.yml").match(/newest-main\.js\n/g).length > 1), "only a push to main asks, once, before it has a plan or a shard");

  // THE LINE. Red when: it stops a version that has begun its plan or gone further, the newest, the oldest waiting, a hotfix, one
  // the newest doesn't contain, or anything after a question GitHub didn't answer.
  const first = [{ name: "tree-check", status: "queued" }, { name: "drift / railway-drift", status: "completed", conclusion: "success" }], planned = s => [...first, { name: "plan (full)", status: s }];
  const w = (id, o = {}) => run(id, { jobs: first, contained: true, lane: "staging", ...o }), out = (runs, staging = true) => N.between({ runs, staging }).map(r => r.id).join();
  ok(out([w(1, { jobs: sh }), w(2), w(3), w(4, { jobs: planned("queued") }), w(5)]) === "3,4", "of the waiting versions it keeps the oldest and the newest, and stops the ones between");
  ok(out([w(2), w(3)]) === "" && out([w(3)]) === "" && out([]) === "", "two waiting, one or none: nothing to stop");
  ok(out([w(1), w(2, { jobs: planned("in_progress") }), w(3, { jobs: sh }), w(4, { jobs: ended }), w(5, { jobs: [...first, { name: "deploy-staging", status: "queued" }] }), w(6, { jobs: [{ name: "staging-walk", status: "in_progress" }] }), w(7, { jobs: undefined }), w(8)]) === "", "one that has begun its plan, is testing, deploying or walking, or can't be read is never stopped");
  ok(out([w(1), w(2, { lane: "hotfix" }), w(3, { lane: undefined }), w(4, { contained: false }), w(5, { contained: undefined }), w(6, { run_attempt: 2 }), w(7)]) === "" && out([w(1), w(2), w(3)], false) === "", "nor a hotfix, one the newest doesn't contain, one somebody started again, or any when staging is off");
  const now = Date.parse("2026-12-29T12:00:00Z"), aged = (id, h) => w(id, { created_at: new Date(now - h * 3600e3).toISOString() });
  ok(N.between({ staging: true, now, runs: [aged(1, 25), aged(2, 2), aged(3, 1), aged(4, 0)] }).map(r => r.id).join() === "3", "one hung in GitHub's line is left alone and the next oldest is kept too, so something always reaches its tests");
  ok([["failure"], ["cancelled"], ["timed_out"]].every(([c]) => out([w(1), w(2), w(3, { jobs: [...first, { name: "guards", status: "completed", conclusion: c }] })]) === "") && out([w(1), w(2), w(3, { jobs: undefined })]) === "", "the newest has failed a job already, or can't be read: nothing is stopped");
  // main's own job lists, as GitHub gave them on 29 Dec (9:10 AM ET): waiting for its plan, and one whose tree had passed.
  const jb = (names, status, conclusion = null) => names.map(name => ({ name, status, conclusion }));
  const real29 = [...jb(["tree-check", "lane", "drift / railway-drift", "playwright-cache"], "completed", "success"), ...jb(["plan (full)", "guards", "semgrep"], "queued"), ...jb(["timings", "marketing"], "completed", "skipped")];
  const trusted = [...jb(["tree-check", "lane"], "completed", "success"), ...jb(["plan (${{ needs.tree-check.outputs.lane }})", "shard", "test", "guards", "semgrep", "marketing"], "completed", "skipped")];
  ok(out([w(1), w(2, { jobs: real29 }), w(3)]) === "2", "a version waiting for its plan is stopped, with the two jobs it skips listed beside it");
  ok(!N.waiting(trusted) && !N.waiting(trusted.filter(j => !/^(shard|test)$/.test(j.name))) && !N.waiting(real29.filter(j => !/^plan/.test(j.name))) && !N.waiting(real29.map(j => (j.name === "marketing" ? { ...j, status: "queued", conclusion: null } : j))), "…never one whose tree had passed (its plan is skipped and it deploys next), nor one whose marketing job is its own");
  const api9 = path.join(tmp, "api9"); fs.mkdirSync(api9);
  fs.writeFileSync(path.join(api9, "gh"), `#!/bin/bash\necho "$*" >> "$GH_LOG"\ncase "$*" in\n  *cancel) exit 0 ;;\n  *"/ci.yml/runs?"*"branch=main"*"event=push"*) printf '%s' "$RUNS" ;;\n  *"/runs/13/jobs"*) if [ "$REDS" = 1 ] && [ "$(grep -c '/runs/13/jobs' "$GH_LOG")" -gt 1 ]; then printf '%s' "$RED"; else printf '%s' "$FIRST"; fi ;;\n  *"/runs/12/jobs"*) if [ "$BEGINS" = 1 ] && [ "$(grep -c '/runs/12/jobs' "$GH_LOG")" -gt 1 ]; then printf '%s' "$BEGUN"; else printf '%s' "$FIRST"; fi ;;\n  *"/jobs?"*) printf '%s' "$FIRST" ;;\n  *"/compare/"*) [ "$BROKEN" = 1 ] && exit 1; printf '{"status":"%s"}' "\${CMP:-ahead}" ;;\n  *"/pulls") printf '%s' "$PULLS" ;;\n  *) exit 9 ;;\nesac\n`, { mode: 0o755 });
  const cleared = env => {
    const log = path.join(tmp, `line-${Math.random().toString(36).slice(2)}`); fs.writeFileSync(log, "");
    const r = spawnSync("node", ["scripts/ci/newest-main.js", "clear"], { cwd: ROOT, encoding: "utf8", env: { PATH: `${api9}:${process.env.PATH}`, GH_LOG: log, GITHUB_REPOSITORY: "example/repo", STAGING_ENABLED: "true", RUNS: JSON.stringify({ workflow_runs: [run(13), run(12), run(11), run(10, { status: "completed" })] }), PULLS: JSON.stringify([{ number: 9, labels: [], body: "" }]), RED: JSON.stringify({ jobs: [{ name: "guards", status: "completed", conclusion: "failure" }] }), FIRST: JSON.stringify({ jobs: first }), BEGUN: JSON.stringify({ jobs: planned("in_progress") }), ...env } });
    return { code: r.status, posts: fs.readFileSync(log, "utf8").split("\n").filter(l => /-X/.test(l)).join() };
  };
  ok((c => c.code === 0 && /\/actions\/runs\/12\/force-cancel$/.test(c.posts) && !/,/.test(c.posts))(cleared()), "it stops the one between, and only that one");
  ok(cleared({ BEGINS: "1" }).posts === "" && (c => c.code === 0 && c.posts === "")(cleared({ BROKEN: "1" })), "it looks again just before it stops one, and stops none when GitHub doesn't answer");
  ok(["behind", "diverged", "identical", ""].every(CMP => cleared({ CMP: CMP || "unknown" }).posts === "") && cleared({ PULLS: "[]" }).posts === "" && cleared({ REDS: "1" }).posts === "", "…nor one GitHub doesn't say the newest is ahead of, one with no pull request found, or any once the newest has failed (the list it reads is main's pushes only)");
  const names = Object.entries(yaml.load(read("ci.yml")).jobs).filter(([, j]) => /shard|combine|deploy|walk/.test(JSON.stringify(j.name || "")) ).map(([k, j]) => String(j.name || k));
  ok(names.every(n => !N.waiting([{ name: n.replace(/\$\{\{.*?\}\}/g, "1"), status: "queued" }])) && ["test", "shard (1)", "deploy-staging", "staging-walk", "deploy-railway", "deploy-vercel"].every(n => !N.waiting([{ name: n, status: "queued" }])), "every job from the tests on counts as begun");
  const ml = yaml.load(read("main-line.yml"));
  ok(JSON.stringify(ml.on || ml[true]) === JSON.stringify({ push: { branches: ["main"] } }) && ml.concurrency["cancel-in-progress"] === false && !/secrets\./.test(read("main-line.yml")), "main-line.yml runs on a push to main only and holds no secret");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nautomerge-workflows: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
