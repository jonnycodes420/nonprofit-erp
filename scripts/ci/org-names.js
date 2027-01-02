#!/usr/bin/env node
// scripts/ci/org-names.js · ORG-1. WHICH LINES OF APP CODE NAME ONE ORGANIZATION. Read-only.
//
// arch-check's `org-specific` check counts with this. The first pattern (ARCH-1) matched any quoted `org_…`, so on
// 17 December 66 of its 79 lines were Steward's own words (an error code like org_not_found, a merge field like
// org_name), and it missed a walk org's slug. Here a line names an organization when, outside a comment, it holds:
//   1. a quoted `org_…` that is not one of Steward's words (ORG_WORDS below). A new code or field name is added to the
//      list by hand, so an id nobody has seen before fails instead of passing;
//   2. the id of an org Steward made up, quoted or not (scripts/lib/fixtureOrgs.js);
//   3. one of those orgs' slugs, quoted;
//   4. an org's slug compared with a literal.
//
//   node scripts/ci/org-names.js [file …]     lists the lines (every app file when none is named)
"use strict";
const fs = require("fs");
const path = require("path");
const { FIXTURE_ORG_IDS, FIXTURE_SLUGS } = require("../lib/fixtureOrgs");

const ROOT = path.join(__dirname, "..", "..");

// Steward's own words that start with org_: columns, tables, merge fields, error codes and reasons. Never an id.
const ORG_WORDS = new Set([
  // columns, tables and merge fields
  "org_id", "org_key", "org_name", "org_address", "org_slug", "org_kind", "org_memberships", "org_tags", "org_changes", "org_summary", "org_mail_types",
  // error codes and reasons
  "org_not_found", "org_required", "org_id_required", "org_name_required", "org_changed", "org_added", "org_off",
  "org_wait", "org_emails_disabled", "org_mail_off", "org_gate_unreadable", "org_archived",
  // where a value came from
  "org_default", "org_distribution", "org_form", "org_list", "org_samples",
]);

// An id can't be waved through as a word: every id Steward makes has a digit in it, and the made-up orgs are named.
for (const w of ORG_WORDS) if (/\d/.test(w) || FIXTURE_ORG_IDS.includes(w)) throw new Error(`org-names: "${w}" is an organization's id, not one of Steward's words`);

const esc = s => s.replace(/[-.*+?^${}()|[\]\\]/g, "\\$&");
const QUOTED = /["'`](org_[a-z0-9][a-z0-9_]*)["'`]/gi;
const FIXTURE_ID = new RegExp(`\\b(?:${FIXTURE_ORG_IDS.map(esc).join("|")})\\b`);
const FIXTURE_SLUG = new RegExp(`["'\`](?:${FIXTURE_SLUGS.map(esc).join("|")})["'\`]`);
const SLUG_IS = /\b(?:org_slug|orgSlug|org\.slug)\s*(?:={1,3}|!==?|<>)\s*["'`](?!string["'`])[a-z0-9]/;

const isComment = l => /^\s*(\/\/|\*|\/\*|\{\s*\/\*)/.test(l);
const code = l => (isComment(l) ? "" : l.replace(/(^|\s)\/\/.*$/, ""));

function namesOrg(line) {
  const l = code(line);
  if (!l) return false;
  if ([...l.matchAll(QUOTED)].some(m => !ORG_WORDS.has(m[1]))) return true;
  return FIXTURE_ID.test(l) || FIXTURE_SLUG.test(l) || SLUG_IS.test(l);
}
const orgLines = src => src.split("\n").map((text, i) => ({ n: i + 1, text })).filter(x => namesOrg(x.text));

const isAppCode = f => /\.(js|jsx|mjs|cjs)$/.test(f) && !/^(tests|scripts|docs|audit|node_modules)\//.test(f) && !/(^|\/)node_modules\//.test(f);

if (require.main === module) {
  const named = process.argv.slice(2);
  const files = named.length ? named : require("child_process").execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 })
    .split("\n").filter(isAppCode);
  let n = 0;
  for (const f of files) {
    const at = path.join(ROOT, f);
    if (!fs.existsSync(at)) continue;
    for (const x of orgLines(fs.readFileSync(at, "utf8"))) { n++; console.log(`${f}:${x.n}  ${x.text.trim().slice(0, 160)}`); }
  }
  console.log(`${n} line(s) of app code name one organization.`);
}

module.exports = { ORG_WORDS, namesOrg, orgLines };
