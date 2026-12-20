// ORDER-5 item 4: customer-facing words say Steward, not Jonathan.
//
// scanJonathan(rootDir) returns every "Jonathan" a customer org's people (her
// admins, staff and officers) or her donors and volunteers can read: the word
// inside a string literal, a template literal or JSX text, in the same roots
// scanEnGb reads plus support/ (the help assistant). Comments are never
// read, because the files are parsed (tests/polish2/enGb.js), not grepped.
//
// Unlike scanEnGb, a string with no space counts (a lone "Jonathan" sign-off).
// Allowed, and only these:
//   - the Steward signature line on the signed PDF (STEWARD_SIGNS in
//     server/onboard/agreementBlock.js), the one place his name stays;
//   - /ops and super-admin code (client/src/pages/ops/, server/admin/, the
//     super-admin panels), which only Steward's own staff see;
//   - the marketing founder bio and research pages, which are ABOUT him;
//   - internal mail to FOUNDER_EMAIL and ops alerts (mailBlock/mailPolicy
//     internals, console lines);
//   - the marketing booking page and the one CTA that leads to it: a call
//     with him by name, his photo and his calendar.
//
// It fails when: someone writes "Ask Jonathan for a new one", "Sent to
// Jonathan" or "Jonathan will follow up today" in a screen, an email, a PDF or
// a help article a customer reads. Write "Steward" or "your Steward contact".
"use strict";
const fs = require("fs");
const path = require("path");

function loadParser(rootDir) {
  for (const base of [path.join(rootDir, "client"), rootDir, __dirname]) {
    try { return require(require.resolve("@babel/parser", { paths: [base] })); } catch (_) { /* next */ }
  }
  throw new Error("polish2/jonathan: @babel/parser not found (npm ci in client/)");
}

const NAME = /\bJonathan\b/;

// The same places scanEnGb reads.
const ROOTS = ["client/src", "routes", "server", "shared", "server.js",
  "support"];   // the help assistant's sentences (support/engine.js) reach her too

// Paths a customer never reaches: prefix match on the repo-relative path.
const ALLOWED_PREFIXES = [
  "client/src/pages/ops/",        // /ops: super-admin only
  "server/admin/",                // /ops server side
  "server/db/",                   // schema and DDL: stored values, not screens
  "server/boot/",                 // boot seeds of Steward's own ops rows
];

// Whole files a customer never reads, or that are about him by design.
const ALLOWED_FILES = new Set([
  "client/src/marketing/data/team.js",      // the founder bio
  "client/src/marketing/data/research.js",  // the founder's research page
  "client/src/pages/AdminDashboard.jsx",    // super-admin console
  "client/src/components/admin/StartLinkPanel.jsx",
  "client/src/components/admin/OrgMenuPanel.jsx",
  "client/src/components/admin/OrdersToSign.jsx",
  "server/mail/mailBlock.js",               // internal: who is never mailed
  "server/mail/mailPolicy.js",              // internal: ops mail policy
  "server/orgs/orgKind.js",                 // org kind "why", read on /admin and /ops only
  "client/src/marketing/pages/book.jsx",    // the booking page: a call with him, his name and photo
  "server/onboard/walkOrder.js",            // the ops walk, never a customer's
  "server/onboard/walkNewOrg.js",           // the ops walk, never a customer's
  "server/onboard/stuck.js",                // /ops board drafts he sends himself, from his own mailbox, signed by him
]);

// Single strings allowed where the file is otherwise read. The Steward
// signature on the signed PDF (STEWARD_SIGNS) is skipped by name below.
const ALLOWED_TEXT = {
  // The marketing CTA into the booking page, which is a call with him by name.
  "client/src/marketing/lib.jsx": /^Book a half-hour call with Jonathan\./,
  // LANDING-8: the founder signs the company's own pledge on The Steward way, his full name and nothing else.
  "client/src/marketing/front/Inner.jsx": /^Jonathan Atkinson$/,
  // LANDING-6: /book's description says whose calendar the visitor picks a time on (the booking page).
  "client/src/marketing/routes.js": /Pick a time on Jonathan's calendar\.$/,
};
function allowedText(rel, text) {
  const re = ALLOWED_TEXT[rel];
  return !!(re && re.test(text.trim()));
}

const HELP_DATA = /[\\/]shared[\\/]help[\\/][^\\/]+\.json$/;
function walk(abs, out) {
  let st;
  try { st = fs.statSync(abs); } catch (_) { return; }
  if (st.isDirectory()) {
    const base = path.basename(abs);
    if (base === "node_modules" || base === "dist" || base.startsWith(".")) return;
    for (const f of fs.readdirSync(abs)) walk(path.join(abs, f), out);
  } else if (/\.(jsx?|mjs|cjs)$/.test(abs) || HELP_DATA.test(abs)) out.push(abs);
}
// SPLIT-6: the help articles are data (shared/help/*.json), still words a
// person reads. A JSON file is read as `export default <its text>;`, so the
// parser sees its strings on the lines they are on.
function readSource(abs) {
  const src = fs.readFileSync(abs, "utf8");
  return HELP_DATA.test(abs) ? "export default " + src.replace(/\s*$/, "") + ";\n" : src;
}

function scanJonathan(rootDir) {
  const parser = loadParser(rootDir);
  const files = [];
  for (const r of ROOTS) walk(path.join(rootDir, r), files);
  const hits = [];
  for (const abs of files) {
    const rel = path.relative(rootDir, abs).split(path.sep).join("/");
    if (ALLOWED_FILES.has(rel) || ALLOWED_PREFIXES.some(p => rel.startsWith(p))) continue;
    const src = readSource(abs);
    if (!NAME.test(src)) continue;
    let ast;
    try {
      ast = parser.parse(src, { sourceType: "unambiguous", errorRecovery: true,
        plugins: ["jsx", "classProperties", "optionalChaining", "topLevelAwait"] });
    } catch (e) {
      hits.push({ file: rel, line: 0, text: "(unparsed) " + e.message });
      continue;
    }
    // STEWARD_SIGNS is the one allowed declaration: skip its whole initializer.
    const visit = (node) => {
      if (!node || typeof node.type !== "string") return;
      if (node.type === "VariableDeclarator" && node.id && node.id.name === "STEWARD_SIGNS") return;
      if (node.type === "ObjectProperty" && node.key && (node.key.name || node.key.value) === "STEWARD_SIGNS") return;
      let text = null;
      if (node.type === "StringLiteral" || node.type === "JSXText") text = node.value;
      else if (node.type === "TemplateLiteral") text = node.quasis.map((q) => q.value.cooked || q.value.raw).join(" ${} ");
      // A console line is a log for Steward's own staff, not a screen.
      if (node.type === "CallExpression" && node.callee && node.callee.type === "MemberExpression" &&
          node.callee.object && node.callee.object.name === "console") return;
      // Unlike the spelling rule, a string with no space counts: a lone
      // "Jonathan" sign-off under an email is read by her too.
      if (text != null && NAME.test(text)) {
        if (!allowedText(rel, text)) hits.push({ file: rel, line: node.loc ? node.loc.start.line : 0, text: text.trim().slice(0, 160) });
      }
      if (node.type === "StringLiteral" || node.type === "JSXText") return;
      for (const k of Object.keys(node)) {
        if (k === "loc" || k === "start" || k === "end" || k === "leadingComments" || k === "trailingComments" || k === "innerComments") continue;
        const v = node[k];
        if (Array.isArray(v)) v.forEach((c) => c && typeof c === "object" && visit(c));
        else if (v && typeof v === "object" && typeof v.type === "string") visit(v);
      }
    };
    visit(ast.program);
  }
  return hits;
}

module.exports = { scanJonathan, ALLOWED_FILES, ALLOWED_PREFIXES, ALLOWED_TEXT };

if (require.main === module) {
  const root = process.argv[2] || path.join(__dirname, "..", "..");
  const hits = scanJonathan(root);
  for (const h of hits) console.log(`${h.file}:${h.line}  ${h.text}`);
  console.log(`${hits.length} customer-facing "Jonathan" string(s)`);
}
