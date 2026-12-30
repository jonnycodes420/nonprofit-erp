#!/usr/bin/env node
// scripts/ci/raw-write-scan.js · FRESH-5 item 2. EVERY WRITE IN THE APP GOES THROUGH api.js.
//
// A write through apiFetch announces what it changed (lib/changes.js) and every screen on view re-reads.
// A write sent with a bare fetch() announces nothing, so what it changed stays stale until a reload:
// Printed letters' "mark these as printed" was one (FRESH-5, 28 Nov). This fails on a fetch() whose
// method is not GET (a literal POST/PUT/PATCH/DELETE, a method from a variable, or options spread in)
// anywhere in client/src but api.js, unless the file is on ALLOWED below with the reason no screen
// of the app could show what it wrote. A write whose answer is a file uses apiWriteFile.
//
// FIX-286: and WHO SHE IS AND WHERE IS ASKED OF THE TAB. npe_user and npe_org are one copy for every tab of a browser,
// and say what the last sign-in or switch said. A tab that stayed in its organization is not described by them, so a screen
// asks lib/tabSelf.js. This fails on a file that names either one, unless it is on SHARED_COPY below with its reason.
//
//   node scripts/ci/raw-write-scan.js              # exit 1 on a raw write outside the list
//   node scripts/ci/raw-write-scan.js --self-test  # plants one, and one allowed file going stale
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "client/src");

// file (relative to client/src) -> why a raw write there re-reads nothing in the app. Keep it short.
const ALLOWED = {
  "main.jsx": "the page-ready timing beacon (keepalive, before api.js is loaded); writes a metric no screen shows",
  "components/IdleGuard.jsx": "signing out on the idle timer: keepalive while the page goes, and the app is leaving",
  "pages/LoginPage.jsx": "sign-in and its second step, before there is a session or an app on screen",
  "pages/ForgotPasswordPage.jsx": "signed out: asks for a reset link",
  "pages/ResetPasswordPage.jsx": "signed out: sets a new password",
  "pages/SignedUpPage.jsx": "signed out: the checkout's first sign-in",
  "pages/FleetReportPage.jsx": "the fleet posts a walk report with the fleet key, no staff session (SHIP-2)",
  "pages/AdminDashboard.jsx": "Steward's own admin console (super admin), not an org's screens; it re-reads itself",
  "pages/GiveOther.jsx": "a public giving page's tickets, membership and fundraiser sign-up (from Donate.jsx): the donor's browser, no session and no app screen",
  "pages/Donate.jsx": "a public giving page: the donor's browser, no session and no app screen",
  "pages/EmbeddedForm.jsx": "a public embedded form: the donor's browser, no session",
  "pages/MembershipsPage.jsx": "a public membership page: the donor's browser, no session",
  "pages/GiveSteps.jsx": "a public giving form's view and started events: the donor's browser",
  "pages/VolunteerPage.jsx": "a public volunteer page's view event: the visitor's browser",
  "pages/ManageFundraiser.jsx": "a peer fundraiser's own page, by its link: no staff session",
  "pages/QuotePage.jsx": "a customer's quote, by its link: no staff session",
  "pages/ReferralPage.jsx": "a referral, by its link: no staff session",
  "pages/ReviewPage.jsx": "an email review link's comments: no staff session",
  "pages/JoinNetwork.jsx": "the donor network's sign-up: the donor's browser",
  "pages/Portal.jsx": "the donor portal: the donor's browser, no staff session",
  "marketing/pages/book.jsx": "the public site's booking form: no session",
  "marketing/pages/resources.jsx": "the public site's help feedback and support forms: no session",
  "pages/InvitePage.jsx": "accepting an invite: the session is made by this answer, before any app screen",
  "pages/LostAndFound.jsx": "the public Lost & Found tool: no session",
  "lib/briefStream.js": "the meeting brief streams its text (apiFetch reads JSON); it stores only the brief, which only its own card shows",
  "components/VolunteerBlocks.jsx": "a public volunteer page's sign-up block: the visitor's browser",
};

// FIX-286: file -> why it reads or writes the browser's shared copy itself.
const SHARED_COPY = {
  "lib/tabSelf.js": "the one answer: starts from the shared copy, and writes to it only for the same person and organization",
  "main.jsx": "opening the app and signing in: where a tab learns who it is for; and signing out",
  "lib/orgBinding.js": "hears another tab sign in or switch: the shared copy is the news",
  "lib/supportSession.js": "a Steward support sign-in put on and taken off, for the whole browser",
  "lib/signOutClear.js": "signing out clears it",
  "theme/sheet.js": "her own look, drawn before the app loads; the same in every organization",
  "components/OrgSwitcher.jsx": "switching organization: what the switch answered, then a reload",
  "components/SupportBanner.jsx": "ending a support sign-in clears it",
  "pages/AdminDashboard.jsx": "signing out of Steward's own console clears it",
  "pages/LoginPage.jsx": "signing in, then a reload",
  "pages/InvitePage.jsx": "accepting an invitation: which person this browser is signed in as, and the new sign-in",
  "pages/SignedUpPage.jsx": "the first sign-in after checkout, then a reload",
  "pages/JoinNetwork.jsx": "the donor network's sign-up: the first sign-in",
};
const SHARED_KEY = /["'`]npe_(?:user|org)["'`]/;

const CALL = /(?<![\w$.])(?:window\.)?fetch\(/g;
const WRITE = /method\s*:\s*(?:["'`](?:POST|PUT|PATCH|DELETE)["'`]|(?!["'`]GET)[A-Za-z_$])|\.\.\.\s*(?:opts|options|init|o)\b/i;

function argsOf(src, at) {
  let depth = 0;
  for (let i = at; i < Math.min(src.length, at + 2000); i++) {
    const c = src[i];
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return src.slice(at, i + 1); }
  }
  return src.slice(at, at + 2000);
}

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "__tests__") walk(p, out); }
    else if (/\.(jsx?|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

// [{ file, line, text }] for every raw write; `src` replaces a file's text (relative path -> text).
function rawWrites(src = {}) {
  const out = [];
  const files = walk(SRC).map(f => path.relative(SRC, f).split(path.sep).join("/"));
  for (const extra of Object.keys(src)) if (!files.includes(extra)) files.push(extra);
  for (const rel of files) {
    if (rel === "api.js") continue;
    const text = rel in src ? src[rel] : fs.readFileSync(path.join(SRC, rel), "utf8");
    for (const m of text.matchAll(CALL)) {
      const call = argsOf(text, m.index + m[0].length - 1);
      if (!WRITE.test(call)) continue;
      out.push({ file: rel, line: text.slice(0, m.index).split("\n").length, text: call.replace(/\s+/g, " ").slice(0, 110) });
    }
  }
  return out;
}

function problems(src = {}) {
  const found = rawWrites(src);
  const bad = found.filter(f => !ALLOWED[f.file]).map(f => `${f.file}:${f.line} writes with a bare fetch(), so no screen re-reads what it changed: use apiFetch (or apiWriteFile for a file answer). ${f.text}`);
  const files = new Set(found.map(f => f.file));
  for (const f of Object.keys(ALLOWED)) if (!files.has(f) && !(f in src)) bad.push(`${f} is allowed a raw write but has none: take it off ALLOWED (the list only shrinks)`);
  return bad;
}

// FIX-286: every file that names the shared copy itself; `src` as above.
function sharedReads(src = {}) {
  const files = new Set([...walk(SRC).map(f => path.relative(SRC, f).split(path.sep).join("/")), ...Object.keys(src)]);
  return [...files].filter(rel => SHARED_KEY.test(rel in src ? src[rel] : fs.readFileSync(path.join(SRC, rel), "utf8")));
}
function sharedProblems(src = {}) {
  const found = sharedReads(src);
  return [
    ...found.filter(f => !SHARED_COPY[f]).map(f => `${f} reads the browser's shared copy of who is signed in (npe_user, npe_org), which another tab may have changed: ask lib/tabSelf.js (tabUser, tabOrg, learnUser, learnOrg)`),
    ...Object.keys(SHARED_COPY).filter(f => !found.includes(f)).map(f => `${f} is allowed the shared copy but no longer names it: take it off SHARED_COPY (the list only shrinks)`),
  ];
}

module.exports = { rawWrites, problems, ALLOWED, sharedProblems, SHARED_COPY };

if (require.main === module) {
  if (process.argv.includes("--self-test")) {
    const planted = problems({ "components/PlantedRawWrite.jsx": 'export async function save(id){ await fetch(API + "/tasks/" + id, { method: "PUT", body: "{}" }); }' });
    const viaVar = problems({ "components/PlantedRawWrite.jsx": "export const go = (m) => fetch(API + '/notes', { headers: {}, method: m });" });
    const getOk = problems({ "components/PlantedRawRead.jsx": 'export const read = () => fetch(API + "/x", { method: "GET" });' });
    const okSelf = planted.some(p => /PlantedRawWrite/.test(p)) && viaVar.some(p => /PlantedRawWrite/.test(p)) && !getOk.some(p => /PlantedRawRead/.test(p));
    console.log(okSelf ? "raw-write-scan self-test: a planted PUT and a method from a variable are caught; a GET is not" : "raw-write-scan self-test FAILED");
    const who = sharedProblems({ "components/PlantedRole.jsx": 'const role = JSON.parse(localStorage.getItem("npe_user") || "{}").role;', "components/PlantedTab.jsx": 'import { tabUser } from "../lib/tabSelf"; const role = tabUser().role;' });
    const okWho = who.length === 1 && /PlantedRole/.test(who[0]);
    console.log(okWho ? "raw-write-scan self-test: a planted read of the shared copy is caught; asking the tab is not" : "raw-write-scan self-test FAILED (the shared copy)");
    process.exit(okSelf && okWho ? 0 : 1);
  }
  const bad = [...problems(), ...sharedProblems()];
  if (process.argv.includes("--list")) for (const f of rawWrites()) console.log(`${ALLOWED[f.file] ? "allowed" : "RAW    "} ${f.file}:${f.line} ${f.text}`);
  if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
  console.log(`raw-write-scan: every write in client/src goes through api.js (${Object.keys(ALLOWED).length} files allowed, each with its reason)`);
  console.log(`raw-write-scan: every screen asks lib/tabSelf.js who she is and where (${Object.keys(SHARED_COPY).length} files read or write the shared copy, each with its reason)`);
}
