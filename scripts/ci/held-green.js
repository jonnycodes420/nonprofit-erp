#!/usr/bin/env node
// scripts/ci/held-green.js · PIPE-2 item 4. A GREEN PR HELD BY `no-automerge` WITH NO REASON WRITTEN IS TOLD WHAT IT WAITS FOR.
//
// Finishing a build is the approval (docs/architecture/HOW-WE-BUILD.md): the label is only for a hold Jonathan or the brief
// asked for, and the PR says why in one line of its own text: "Hold: <what it waits for>". A PR whose `test` has been green
// for 15 minutes with the label and no such line gets one comment per commit. .github/workflows/held-green.yml runs this.
//
//   node scripts/ci/held-green.js --pr <n> [--dry-run]    needs gh, GH_TOKEN, GITHUB_REPOSITORY
//   exit 0 always: it reports, it never gates, labels, merges or changes a PR. Prints "wait <seconds>" when it is too early.
const { execFileSync } = require("child_process");
const LABEL = "no-automerge", GREEN_MIN = 15;
const MARK = sha => `<!-- held-green ${sha} -->`;

// The written reason: a line that starts "Hold:" (or "Hold because …"), outside the PR template's HTML comments, with words after it.
// What a reader sees: the text before each "<!--" and after its "-->"; an unclosed comment hides the rest, as on GitHub.
const shown = body => String(body || "").split("<!--").map((x, i) => (i ? x.split("-->").slice(1).join("-->") : x)).join("");
function reasonIn(body) {
  const m = /^[ \t>*_-]*hold(?:[ \t]*[*_]*:[*_]*|[ \t]+(?:because|until|for)\b)[ \t]*(\S.*)$/im.exec(shown(body));
  return m ? m[1].replace(/[*_]+$/, "").trim() : "";
}
// What it is waiting for, from what GitHub says about it. The label is always one of them.
function waitsFor({ invariants, approved, mergeable, changesAsked }) {
  const out = [];
  if (invariants && approved !== "success") out.push("Jonathan's Approve on /ops: it changes a sentence in `docs/INVARIANTS.md`");
  if (mergeable === "CONFLICTING") out.push("a conflict with main to be resolved");
  if (changesAsked) out.push("a review that asked for changes");
  out.push(`someone to take the \`${LABEL}\` label off, or to write why it is on`);
  return out;
}
// { say: the comment } | { wait: seconds } | { quiet: why }
function decide(pr, now = Date.now()) {
  if (pr.state !== "OPEN") return { quiet: "it is not open" };
  if (pr.draft) return { quiet: "it is a draft" };
  if (!pr.labels.includes(LABEL)) return { quiet: `it is not labelled ${LABEL}` };
  const why = reasonIn(pr.body);
  if (why) return { quiet: `its reason is written: ${why}` };
  if (!pr.greenAt) return { quiet: "`test` is not green on its latest commit" };
  if (pr.comments.some(c => c.includes(MARK(pr.sha)))) return { quiet: "it was already told about this commit" };
  const left = GREEN_MIN * 60 - Math.floor((now - Date.parse(pr.greenAt)) / 1000);
  if (left > 0) return { wait: left };
  const w = waitsFor(pr);
  return { say: [MARK(pr.sha),
    `**This PR has been green for ${GREEN_MIN} minutes and is held by \`${LABEL}\`, with no reason written in it.** It waits for:`, "",
    ...w.map(x => `- ${x}`), "",
    `Finishing a build is the approval. If nobody asked for a hold, take the label off and it merges itself. If Jonathan or the brief did, add a line to the description: \`Hold: <what it waits for>\`.`].join("\n") };
}

function gh(args) { return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 << 20 }); }
function read(n, repo) {
  const p = JSON.parse(gh(["pr", "view", String(n), "--repo", repo, "--json", "state,isDraft,labels,body,headRefOid,comments,files,mergeable,reviewDecision"]));
  const runs = JSON.parse(gh(["api", `repos/${repo}/commits/${p.headRefOid}/check-runs?check_name=test&filter=latest`])).check_runs || [];
  const t = runs.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
  const st = JSON.parse(gh(["api", `repos/${repo}/commits/${p.headRefOid}/status`])).statuses || [];
  return { state: p.state, draft: p.isDraft, labels: p.labels.map(l => l.name), body: p.body, sha: p.headRefOid, comments: p.comments.map(c => c.body),
    greenAt: t && t.conclusion === "success" ? t.completed_at : null, invariants: p.files.some(f => f.path === "docs/INVARIANTS.md"),
    approved: (st.find(s => s.context === "invariants/approved") || {}).state || "", mergeable: p.mergeable, changesAsked: p.reviewDecision === "CHANGES_REQUESTED" };
}

if (require.main === module) {
  const a = process.argv.slice(2), n = Number(a[a.indexOf("--pr") + 1]), repo = process.env.GITHUB_REPOSITORY;
  if (!a.includes("--pr") || !Number.isInteger(n) || !repo) { console.log("held-green: --pr <n> and GITHUB_REPOSITORY are needed; nothing done"); process.exit(0); }
  const d = decide(read(n, repo));
  if (d.wait) console.log(`wait ${d.wait}`);
  else if (d.quiet) console.log(`#${n}: nothing to say, ${d.quiet}`);
  else {
    console.log(d.say);
    if (!a.includes("--dry-run")) gh(["pr", "comment", String(n), "--repo", repo, "--body", d.say]);
  }
}
module.exports = { decide, reasonIn, waitsFor, MARK };
