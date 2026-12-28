// screens1-parts — SCREENS-1. EVERY PART OF THE SPLIT SCREENS MOUNTS.
//
// SCREENS-1 moved Settings' cards into components/settings/, the import
// wizard's steps into components/import/ and Home's parts into
// components/home/, verbatim. Each part gets one small render here: mounted
// with fake data in a real browser, it draws its main text and no error. The
// cases are tests/lib/screens1Parts.jsx, bundled with the client's own esbuild
// and React; the network is cut, so a card that reads on mount draws its
// empty or failed state, never a stranger's data.
//
// HOW IT GOES RED: a part that throws on mount (a name it reads that the move
// left behind, a TDZ read, an import path one folder off) draws the boundary's
// "RENDER ERROR" instead of its text, and a part that draws nothing fails its
// pattern. SCREENS-1 planted both: an import of "./MetricBreakdownPanel"
// left un-rewritten in home/homeParts.jsx, and a prop read before its const.
//
// Browser suite conventions (BUILD-44 Part 6): SKIPs cleanly without Playwright.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, summary, browserLegOrSkip } = require("./helpers");

const ROOT = path.join(__dirname, "..");
// The bundle is written outside the repo: the source scans read .generated/ too.
const OUT = fs.mkdtempSync(path.join(require("os").tmpdir(), "screens1-parts-"));
const skip = why => { browserLegOrSkip(why); console.log("\n0 passed, 0 failed (suite skipped)"); process.exit(0); };
let chromium, esbuild;
try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); }
catch { skip("Playwright not found (set PLAYWRIGHT_DIR)"); }
try { esbuild = require(path.join(ROOT, "client", "node_modules", "esbuild")); }
catch { skip("esbuild not found (npm ci --prefix client)"); }

// main.jsx boots the whole app when it is imported; a part only needs useAuth.
const stubMain = {
  name: "stub-main",
  setup(b) {
    b.onResolve({ filter: /(^|\/)main(\.jsx)?$/ }, a => (path.resolve(a.resolveDir, a.path).replace(/\.jsx$/, "") === path.join(ROOT, "client", "src", "main") ? { path: "main", namespace: "stub" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "js", contents:
      'export const useAuth = () => ({ auth: { user: { id: "u_fake", name: "Allie Test", role: "admin" }, org: { id: "org_fake", name: "Fake Org" } }, logout() {} });' }));
  },
};

const PAGE = "http://screens1-parts.test", FAKE_API = "http://127.0.0.1:9";
const FAKE = {
  "/me/phone-alerts": { available: true, publicKey: "k", on: { gift: true, giftCents: 100000, assigned: false, card_failed: true, meeting: true, refund: false, import: false, names: false }, sizes: [25000, 100000], imports: true, calendar: false,
    last30: { count: 2, days: 30, source: null }, devices: [{ id: "pd_1", name: "iPhone", kind: "phone", since: "2026-12-27", here: false }] },   // FIX-119
  "/legal/dpa": { published: true },
  // YEAREND-1: one thing missing, so Home's card draws its sentence and its link
  "/receipts/year-end/runs/yer_1/statements": { total: 41, rows: [{ receiptId: "r1", name: "Fiona Faketon", cents: 25000, deductibleCents: 25000 }] },
  "/receipts/year-end/ready": { year: 2026, today: "2026-12-15", years: [2026, 2025], inSeason: true, receiptsOn: true, missing: [{ key: "ein", label: "EIN", focus: "ein", why: "It is on every statement." }], signatureMissing: false, people: 41, statements: 41, households: 0, noEmail: 3, noPost: 0, lastRun: null },
  "/settings/giving-levels": { midCents: 100000, majorCents: 500000 },
  // WALKB-2: one pending invite under Team
  "/billing/invoices": { invoices: [], sentence: "No invoices yet. Your first one appears here after your first charge." },   // HONEST-2
  // SQUARE-1
  "/giving-sources/duplicates": { questions: [{ id: "gdq1", sourceId: "gs1", sourceName: "Square", donorName: "Harlan Quist", amountCents: 300000, occurredAt: "2026-12-10", sentence: "Looks like the same $3,000 gift Rosa Admin entered by hand, dated Dec 10." },
    { id: "gdq2", sourceId: null, door: "file", sourceName: "a file you imported", donorName: "Odile Marsh", amountCents: 3725, occurredAt: "2026-12-04", sentence: "Looks like the same $37.25 gift Rosa Admin entered by hand, dated Dec 3." },
    { id: "gdq3", sourceId: null, door: "api", sourceName: "another tool", donorName: "Willa Crane", amountCents: 15000, occurredAt: "2026-12-24", sentence: "Looks like the same $150 gift Rosa Admin entered by hand, dated Dec 24." }] },
  "/giving-sources/gs1/preview": { ok: true, needed: true, locationIds: ["L1"], since: "2026-11-10", askByHand: 1, held: { count: 2, cents: 305000 },
    ask: { count: 1, cents: 300000, rows: [{ who: "Harlan Quist", on: "2026-12-10", cents: 300000 }] }, fresh: { count: 1, cents: 5000, rows: [{ who: "Ada Brooks", on: "2026-11-10", cents: 5000 }] },
    onFile: { count: 0, cents: 0, rows: [] }, nobody: { count: 0, cents: 0, rows: [] }, unreadable: { count: 0, cents: 0, rows: [] } },
  // MIGRATE-1: one signed move, and two imports that look like another
  "/migrations": { migrations: [{ id: "mig_fake", name: "Move from DonorPerfect", systemLabel: "DonorPerfect", state: "signed", stateWords: "Signed", headline: "Every line ties to the cent.", changed: false, runs: [],
      signatures: [{ id: "msg_fake", name: "Odessa Fennimore", title: "Executive Director", at: "2026-12-10T15:00:00Z", on: "Dec 10, 2026" }] }],
    suggestions: [{ system: "bloomerang", systemLabel: "Bloomerang", imports: [{ id: "imp_a", fileName: "constituents.csv", on: "2026-12-11T15:00:00Z" }, { id: "imp_b", fileName: "transactions.csv", on: "2026-12-11T15:05:00Z" }] }] },
  "/org/invites": { invites: [{ id: "inv_fake", email: "wren.halloway@example.org", role: "staff", createdAt: "2026-11-05T15:00:00Z", expiresAt: "2026-11-12T15:00:00Z", expired: false, invitedBy: "Allie Test", link: "http://localhost/invite/fake" }] },
  // ACCESS-1: the admin's switch for view-only exports, on
  "/org/sending-domain": { status: "none", fromEmail: "", records: [] },   // SETTINGS-1
  "/org": { other_income_enabled: false, other_income_this_year: null },
  "/org/wealth-scores": { team: false, maySee: true },   // WEALTH-1
  "/org/viewer-exports": { on: true, label: "Viewers can export", description: "People with view-only access can download the lists and reports they can see." },
  "/settings/inbound-email": { address: "log-wrenfield@log.stewardapp.dev", unmatched: [] },
  // ERASE-3: Privacy's "Erased at a person's request" (settings/ErasedRecords; Trash reads the same line)
  "/privacy/erasures": { line: { people: 1, lead: "1 person erased.", money: true, amount: 75, cents: 7500, rest: "they gave stays on file with no name, on Finance's erased line and in no total.", records: 1, unrecorded: 0 },
    rows: [{ id: "er_fake", number: "ER-2026-0001", day: "2026-12-20", dayWords: "December 20, 2026", erasedBy: "Allie Test", erasedByRole: "Admin", askedWords: "The person, by email", cents: 7500, gifts: 1,
      kept: "Kept: 1 gift ($75.00) as an anonymous gift, for the organization's financial records.", removed: "Removed: 1 task.", takenOut: "", afterTheFact: false }],
    neverSent: "Steward never sends this certificate. Download it, or copy the text into your own email, and send it yourself.", asked: [] },
  // INTEGRITY-2: the Trash list (settings/TrashList, inside EmptyTrash)
  "/trash/people": { total: 1, inTrash: 1, limit: 50, offset: 0, keepDays: 30, sentence: "1 person is in the trash.",
    people: [{ id: "d_fake", name: "Fiona Faketon", email: null, gifts: 2, deletedAt: "2026-11-08T12:00:00Z", leavesOn: "2026-12-09T00:00:00Z", deletedBy: "Allie Test", why: "Import undo of fixture.csv, 8 Nov" }] },
  // HOME-6 hotfix: a new org's first Home read, before its Insights are built (INSIGHTS-2's answer).
  "/insights": { asOf: "2026-11-05", preparing: true, stale: false, sentence: "Insights are being prepared. They will be here in a moment.", cards: [], ladder: [], stats: {}, deck: { tabs: [], preparing: true } },
  "/import-mappings": { mappings: [{ id: "m1", name: "Wrenfield gift export", columns: [{ key: "gift date", header: "Gift Date", role: "date" }, { key: "amount", header: "Amount", role: "amount" }] }], roles: [{ key: "date", label: "Gift date" }, { key: "amount", label: "Amount" }] },
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(__dirname, "lib", "screens1Parts.jsx")], bundle: true, format: "iife", outfile: path.join(OUT, "parts.js"),
    jsx: "automatic", loader: { ".js": "jsx", ".png": "dataurl", ".jpg": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".css": "empty", ".woff2": "empty" },
    // one React: the client's, for the cases and the parts alike
    nodePaths: [path.join(ROOT, "client", "node_modules")], plugins: [stubMain], logLevel: "error",
    alias: { react: path.join(ROOT, "client", "node_modules", "react"), "react-dom": path.join(ROOT, "client", "node_modules", "react-dom") },
    define: { "import.meta.env": JSON.stringify({ VITE_API_URL: FAKE_API, MODE: "test", DEV: false, PROD: true }), "process.env.NODE_ENV": '"development"' },
  });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  // No network: the page is served here, a handful of reads get fake answers
  // so their cards draw, and everything else is refused, so nothing a part
  // reads on mount reaches a server.
  await page.route("**/*", r => {
    const u = new URL(r.request().url());
    if (u.origin === PAGE) return r.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" });
    if (u.origin === FAKE_API && FAKE[u.pathname]) return r.fulfill({ contentType: "application/json", body: JSON.stringify(FAKE[u.pathname]) });
    return r.abort();
  });
  await page.goto(PAGE + "/");
  await page.addScriptTag({ content: fs.readFileSync(path.join(OUT, "parts.js"), "utf8") });
  const names = await page.evaluate(() => window.__names);
  const files = ["settings", "import", "home"].flatMap(d => fs.readdirSync(path.join(ROOT, "client", "src", "components", d))
    .filter(f => /\.jsx?$/.test(f)).map(f => d + "/" + f.replace(/\.jsx?$/, "")));
  const missing = files.filter(f => !names.includes(f));
  ok(`every part file has a case (${files.length} files)`, files.length > 0 && missing.length === 0, missing);
  for (const name of names) {
    const r = await page.evaluate(n => window.__case(n), name);
    const re = new RegExp(r.pattern, r.flags);
    ok(`${name} mounts and shows its text`, !r.error && re.test(r.text), (r.error || r.text).replace(/\s+/g, " ").slice(0, 200));
  }
  await browser.close();
  fs.rmSync(OUT, { recursive: true, force: true });
})().catch(e => ok("suite ran", false, e.stack)).finally(() => summary());
