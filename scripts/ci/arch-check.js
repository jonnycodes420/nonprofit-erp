#!/usr/bin/env node
// scripts/ci/arch-check.js: ARCH-1 item 2. THE RATCHET: rules that only tighten.
//
// docs/architecture/ARCHITECTURE.md sets the rules; this checks the ones a
// machine can. Each check keeps today's violations in
// docs/architecture/baseline/<check>.json, and FAILS when a count goes UP.
// When a build removes violations it lowers the baseline in the same commit:
//
//   node scripts/ci/arch-check.js            check (CI's guards job, pre-push)
//   node scripts/ci/arch-check.js --update   lower the baselines to today's counts;
//                                            refuses if any count would go up
//   node scripts/ci/arch-check.js --root <dir>  check another tree (the planted-defect test)
//   node scripts/ci/arch-check.js --update --moved <file>
//                                            SPLIT-1: <file>'s lines moved VERBATIM into
//                                            new files, which take over its baseline; refused
//                                            unless their counts sum to exactly what left it
//
// The checks are pattern matches, written down in ARCHITECTURE.md ("The ratchet").
// They miss things and catch some innocent lines; because they are ratchets, an
// innocent line that already exists is in the baseline and costs nothing.
// No server, no database, no network.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : null; };
// HOUSE-1: shared/numbers/ is the home of numbers, and the checks below exempt it.
// drift.js, orgTime.js and lapseRule.js moved in only because the browser bundles
// them (it converts CommonJS there); they keep every check they had at the root.
const NOT_A_NUMBER_HOME = new Set(["shared/numbers/drift.js", "shared/numbers/orgTime.js", "shared/numbers/lapseRule.js"]);
const isNumberHome = f => f.startsWith("shared/numbers/") && !NOT_A_NUMBER_HOME.has(f);
const ROOT = path.resolve(flag("root") || path.join(__dirname, "..", ".."));
const BASE_DIR = path.join(ROOT, "docs", "architecture", "baseline");
const INIT = args.includes("--init");              // ARCH-1 only: write the first baselines
const UPDATE = args.includes("--update") || INIT;
const MOVED = flag("moved");

const BIG = 1500, GROWTH = 50, IMAGE_MAX = 500 * 1024;

const tracked = () => execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, maxBuffer: 64 << 20 })
  .toString().split("\0").filter(Boolean).filter(f => !f.startsWith("archive/") && fs.existsSync(path.join(ROOT, f)));   // HOUSE-2: archive/ is kept, not live
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const lineCount = f => { const s = read(f); return s.length ? s.split("\n").length - (s.endsWith("\n") ? 1 : 0) : 0; };
const countLines = (f, re) => read(f).split("\n").filter(l => re.test(l)).length;

const CODE = /\.(js|jsx|mjs|cjs)$/;
// SPLIT-1: a route registration, the way crm.js's 561 were written.
const CRM_ROUTE = /\b(app|router|routers\.\w+)\.(get|post|put|patch|delete|all)\(\s*["'`]/;

// Gift SQL a route must not compute: a sum of an amount, or a window over a gift's date.
const GIFT_SQL = /SUM\s*\([^)]*amount|\b(g|gifts|gi|g2)\.date\s*(>=|<=|<|>|BETWEEN)|LEFT\s*\(\s*(\w+\.)?date\s*,\s*4\s*\)/i;
// NUMBERS-4: every file of server code, not only routes/ (the architect found
// 153 hand-written SUM(amount) outside shared/numbers/, most of them outside
// routes/; docs/architecture/money-sums.md lists and classes them). The home,
// shared/numbers/, is exempt: it is where the rule lives.
const isServerCode = f => /\.(js|cjs|mjs)$/.test(f) && !/^(client|tests|scripts|docs|audit|node_modules)\//.test(f)
  && !/(^|\/)node_modules\//.test(f) && !isNumberHome(f);

// NUMBERS-4 · A SECOND RULE FOR A DONOR LABEL. The shapes a copy of one of
// shared/numbers' rules takes, so a new copy goes red here: a "major" or "top
// tenth" line (the org's giving-level cut read, or a 90th percentile of
// lifetime), a hand-built lapse window (LAPSED_DAYS or 365 days off a last
// gift), or a first gift worked out from MIN over gift dates.
const NUMBER_COPY = new RegExp([
  String.raw`percentile_cont\(0\.9\)`,
  String.raw`giving_level_major_cents\s*(>=|<=|>|<)|(>=|<=|>|<)\s*\w*\.?giving_level_major_cents`,
  String.raw`(today|now|cutoff)\w*\s*-\s*(last_gift_date|lastGift)\w*\s*\)?\s*>=?\s*(365|LAPSED_DAYS)`,
  String.raw`MIN\s*\(\s*LEFT\s*\(\s*\w+\.date\s*,\s*10\s*\)\s*\)\s*FROM\s+gifts`,
].join("|"), "i");

// LEDGER-1 · THE LEDGER LAYER. Every money figure and count a person sees is computed in
// shared/numbers/ and the figure sources it names (figureSources.js, server/**/*Sources.js), with
// shared/giftFooting.js for net and fee. Outside it, two shapes count and may only go down:
//   money-math   SQL SUM( over a money column, and client .reduce( over amounts
//   gift-counts  SQL COUNT( over gifts, giving or stages (gift rows, total_giving, gift_count,
//                last_gift_date, stage, opportunities)
const isLedgerLayer = f => isNumberHome(f) || f.startsWith("server/figures/") || /^server\/.+Sources\.js$/.test(f) || f === "shared/giftFooting.js";
const isLedgerScoped = f => isAppCode(f) && !isLedgerLayer(f) && !/^client\/(dist|public)\//.test(f) && !/(^|\/)marketing\//.test(f);
const MONEY_COL = String.raw`(amount|total_giving|target_amount|gift_amount|\w*_cents|raised|imported_total|price)`;
const SQL_MONEY_SUM = new RegExp(String.raw`SUM\s*\(\s*(COALESCE\s*\(\s*)?(ROUND\s*\(\s*)?[\w.]*${MONEY_COL}`, "i");
const JS_MONEY_REDUCE = new RegExp(String.raw`\.reduce\s*\([^;]*\b\w*\.(amount|cents|\w*Cents|totalGiving|total_giving|askAmount|raised|value)\b`);
const MONEY_MATH = l => SQL_MONEY_SUM.test(l) || JS_MONEY_REDUCE.test(l);
const GIFT_COUNT = l => /\bCOUNT\s*\(/i.test(l) && /\b(FROM\s+gifts|JOIN\s+gifts|gift_count|total_giving|last_gift_date|suggested_stage|\w\.stage\b|FROM\s+opportunities)\b/i.test(l);

// A hand-rolled fiscal-year boundary: a month compared with the start month, a
// date string built from the start month, or one of the known copies by name.
const SM = String.raw`(sm|startMonth|fiscalStartMonth|fyStartMonth|fsm|fyMonth)`;
const FISCAL = new RegExp([
  String.raw`\b(m|month|mo|c\.m|t\.m|now\.m|cm|_today\.m)\s*(<|>=)\s*${SM}\b`,
  String.raw`\$\{[^}]*\}-\$\{[^}]*\b${SM}\b`,
  // (NUMBERS-3: donorStatus.windowsFor now reads shared/numbers/fiscalYear.js,
  // so its name is no longer a copy; finPeriodBounds and fyOf are deleted.)
  String.raw`\bfunction\s+(fyOf|finPeriodBounds)\b`,
  String.raw`\bconst\s+fyOf\s*=`,
  String.raw`getMonth\(\)\s*(\+\s*1\s*)?(<|>=)\s*\w*${SM}`,
].join("|"));
const FISCAL_HOME = new Set(["shared/numbers/orgTime.js", "shared/fiscalPeriod.js", "shared/numbers/fiscalYear.js"]);   // NUMBERS-3: the home
const isAppCode = f => CODE.test(f) && !/^(tests|scripts|docs|audit|node_modules)\//.test(f) && !/(^|\/)node_modules\//.test(f);

// A test that reads the real clock instead of setting its own (the same count
// tests/test-clock-seam.test.js §5 holds against audit/test-clock-direct.json).
const REAL_CLOCK = /Date\.now\(\s*\)|new Date\(\s*\)/;
// CLOCK-1: every test file and helper under tests/, not only the top level.
// The two clocks themselves (tests/clock.js, tests/lib/browserClock.js) and the
// seam's own test read the real clock on purpose; fixtures are data.
const isTestFile = f => /^tests\/.+\.js$/.test(f) && !/^tests\/fixtures\//.test(f)
  && !/^tests\/(clock|test-clock-seam\.test|lib\/browserClock)\.js$/.test(f);
const countClock = f => read(f).split("\n").filter(l => REAL_CLOCK.test(l.replace(/\/\/.*$/, ""))).length;

// Code for one customer: an org id written into app code, or a branch on one
// org's slug. Differences between orgs are settings or data. Tests, scripts and
// fixtures are exempt (a fixture org is supposed to have an id). ORG-1: what
// names an org, and what is only Steward's own word (org_not_found), is org-names.js.
const { orgLines } = require("./org-names");

// IDS-1: a row id built from a cut-down UUID ("th_" + uuid().slice(0, 8)) collides at
// tens of thousands of rows. Server code makes ids with server/shared/newId.js (20 hex).
// Any uuid().slice( counts, and so does uuid().replace(/-/g, "").slice(0, N) with N <= 12.
const SHORT_ID = /(uuid|randomUUID)\(\)\.slice\(|(uuid|randomUUID)\(\)\.replace\([^)]*\)\.slice\(0,\s*([1-9]|1[0-2])\)/;

// STATUS-1 · A SECOND RHYTHM. "When is this person's next gift due, and has
// it passed?" is shared/numbers/rhythm.js, once. The shapes a second answer
// takes: an expected date built from a cadence, a copy of the median /
// variability / season helpers, the old yearly-only "usual time ahead", and
// the closeness word read from the stored nightly pattern.
const RHYTHM_COPY = new RegExp([
  String.raw`addDays\(\s*[\w.]*last[\w.]*\s*,[^)]*\bcadence`,
  String.raw`\bfunction\s+(intervalCv|detectSeasonalCluster)\b`,
  String.raw`rhythm\s+IN\s*\(\s*'yearly'`,
  String.raw`YEARLY\.includes\(`,
  String.raw`ds\.pattern\b|\.pattern\s*===?\s*["']on_track`,
].join("|"));

// SCORES-1 · A DELETE OF AN ORG'S SCORES. On 4 Nov prod was down ~2.5 hours
// behind an ANALYZE of donor_scores, a table that churned because every
// change deleted and reinserted the whole org's rows. Scores are upserted
// (engagement.js writeScores); the only delete is a person's own row, so a
// line that deletes from donor_scores names donor_id on that line.
const SCORE_DELETE = /DELETE\s+FROM\s+donor_scores\b(?![^\n]*\bdonor_id\b)/i;

// SPLIT-2: the files cut down to a shell. Each is capped at the size the split
// left it; new code goes in its parts (server/db/, components/profile/).
// RULES-1: server/db/ddl/part7.js too. Every build appended to it, and four builds in one week
// conflicted there; a build's DDL is its own file in server/db/ddl/builds/ now.
const SHELLS0 = new Set(["server.js", "db.js", "client/src/components/DonorProfile.jsx", "server/db/ddl/part7.js"]);
// SPLIT-3: routes/give.js only mounts its families now, and it only shrinks. The
// files its routes moved to (server/give/, marked "SPLIT-3: moved VERBATIM") are
// not shells: each may grow up to the 1,500-line rule, which big-files enforces
// (an unlisted file over 1,500 lines fails it).
// SPLIT-4: routes/finance.js only shrinks too. The families it moves to server/finance/
// are not capped here: like any file, each may grow to 1,500 lines (big-files).
// SPLIT-5: shared/importShape.js is an index now; its code is in shared/importShape/, one part per job
// (and one per source system in systems/), each up to 1,500 lines; shared/sheetRead.js and shared/sheetRead/ the same.
// SPLIT-7: routes/webhooks.js and routes/billing.js only shrink too; their routes are in server/webhooks/, one module per
// provider, and server/billing/, one per family.
const SHELLS = { has: f => SHELLS0.has(f) || f === "routes/webhooks.js" || f === "routes/billing.js" || f === "routes/give.js" || f === "routes/finance.js" || f === "shared/importShape.js" || f === "shared/sheetRead.js" };

// SPLIT-2 · A WRITE NOBODY ELSE SEES. server.js's statements live in
// server/boot/, and each module reads another's names through its own copy,
// refreshed by __boot.share(). A write to a module-scope name that is not
// followed at once by `__share({ name })` leaves every other module reading
// the old value: no error, just a stale status or an import that never landed.
const isBootModule = f => /^server\/boot\/(helpers|steps)-\d+\.js$/.test(f) || (/^server\/.*\.js$/.test(f) && /^\/\/ SPLIT-2: moved VERBATIM from server\.js/m.test(read(f).slice(0, 2000)));
function unsharedWrites(f) {
  const ROOTDIR = ROOT;
  const espree = require(path.join(ROOTDIR, "client", "node_modules", "espree"));
  const es = require(path.join(ROOTDIR, "client", "node_modules", "eslint-scope"));
  const ast = espree.parse(read(f), { ecmaVersion: "latest", sourceType: "script", range: true });
  const sm = es.analyze(ast, { ecmaVersion: 2022, sourceType: "script", nodejsScope: true, childVisitorKeys: null });
  const parents = new Map();
  (function mark(n, p) { if (!n || typeof n.type !== "string") return; parents.set(n, p);
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(c => mark(c, n)); else if (v && typeof v.type === "string") mark(v, n); } })(ast, null);
  // the bind callbacks write every copy on purpose
  const inRegister = n => { for (let p = n; p; p = parents.get(p)) if (p.type === "CallExpression" && p.callee.type === "MemberExpression" && p.callee.object.name === "__boot" && p.callee.property.name === "register") return true; return false; };
  const shares = (stmt, name) => stmt && stmt.type === "ExpressionStatement" && stmt.expression.type === "CallExpression" && stmt.expression.callee.name === "__share"
    && stmt.expression.arguments[0] && stmt.expression.arguments[0].properties.some(p => p.key.name === name);
  let bad = 0;
  for (const v of sm.scopes[1].variables) for (const r of v.references) {
    if (!r.isWrite() || r.init || inRegister(r.identifier)) continue;
    let n = r.identifier;
    while (parents.get(n) && !["Program", "BlockStatement", "SwitchCase"].includes(parents.get(n).type)) n = parents.get(n);
    const list = parents.get(n); const body = list && (list.body || list.consequent);
    if (!shares(body && body[body.indexOf(n) + 1], v.name)) bad++;
  }
  return bad;
}

// FIX-173 · A NAME THAT ISN'T THERE. A file that holds server.js's blocks reads every other file's names through its own bind
// list. A name missing from it doesn't stop the server: it throws, or reads undefined, when that job next runs, often
// inside a .catch that swallows it. Read without a server, for every file under server/ that holds a block.
const HOLDS_PIECE = /^\/\/ SPLIT-2 server\.js piece \d+$/m;
function bootNames(files) {
  const NODE = new Set([...Object.getOwnPropertyNames(globalThis), "require", "module", "exports", "__dirname", "__filename"]);
  const holders = files.filter(f => /^server\/.*\.js$/.test(f) && HOLDS_PIECE.test(read(f)));
  if (!holders.length) return [];   // a planted tree with no pieces has no parser either
  const espree = require(path.join(ROOT, "client", "node_modules", "espree"));
  const es = require(path.join(ROOT, "client", "node_modules", "eslint-scope"));
  const shared = new Set(holders.flatMap(f => [...read(f).matchAll(/__share\(\{([^}]*)\}\)/g)].flatMap(m => m[1].split(",").map(s => s.trim()).filter(Boolean))));
  // server.js loads the helpers and steps, and families.js the files that moved on
  const loaded = new Set(["server.js", "server/boot/families.js"].filter(f => files.includes(f))
    .flatMap(f => [...read(f).matchAll(/^require\("(\.\.?\/[^"]+)"\)/gm)].map(m => path.posix.join(path.posix.dirname(f), m[1]).replace(/(\.js)?$/, ".js"))));
  const out = [];
  for (const f of holders) {
    const s = read(f), ast = espree.parse(s, { ecmaVersion: "latest", sourceType: "commonjs", range: true });
    const bound = new Set([...s.matchAll(/^  if \("([\w$]+)" in c\) (?:\{ )?\1 = c\.\1;/gm)].map(m => m[1]));
    const free = new Set(es.analyze(ast, { ecmaVersion: 2022, sourceType: "commonjs" }).globalScope.through.map(r => r.identifier.name));
    // a name Node also has (crypto) is still server.js's own when somebody shares it
    for (const n of free) if (shared.has(n) || !NODE.has(n)) out.push(`${f} reads ${n} and never binds it`);
    for (const n of bound) if (!shared.has(n)) out.push(`${f} binds ${n} and nobody shares it`);
    const blocks = [...s.matchAll(/^\/\/ SPLIT-2 server\.js piece \d+\n[\s\S]*?^\/\/ SPLIT-2 end$/gm)].map(m => [m.index, m.index + m[0].length]);
    for (const n of ast.body) {
      if (blocks.some(([a, b]) => n.range[0] >= a && n.range[1] <= b)) continue;
      if (n.type === "FunctionDeclaration") out.push(`${f} has ${n.id.name} outside a marked block`);
      if (n.type === "VariableDeclaration" && n.kind === "let") for (const d of n.declarations) if (!d.init && !bound.has(d.id.name)) out.push(`${f} declares ${d.id.name} and never fills it from the shared names`);
    }
    if (!isBootModule(f)) out.push(`${f} holds a block of server.js without the header readSource finds it by`);
    if (!loaded.has(f)) out.push(`${f} is loaded by neither server.js nor server/boot/families.js`);
  }
  return out;
}

// PRICING-2 · ONE PRICE FILE. A plan's dollar amount lives in shared/pricing.js and nowhere else in
// app code or scripts/ops. Two shapes: a price key given a number (`monthlyUsd: 249`), and a dollar
// figure of any band's monthly, annual or setup price (read from shared/pricing.js, so this check
// holds no copy) on a line that talks about a plan. Also any "$NNN/mo" or "$NNN a month" on a line
// naming a plan, tier, band or an old tier name, which is how "Team $499" was written.
const PRICE_HOME = new Set(["shared/pricing.js"]);
const PRICE_KEY = /\b(monthlyUsd|yearlyUsd|annualUsd|setupUsd|amountUsd|priceUsd)\s*:\s*\d/;
const PLAN_WORDS = /\b(plan|band|Team|Core|Founding|Seed|Sapling|Orchard|Forest|setup fee|subscription)\b/;
const PER_MONTH = /\$\s?\d{2,3}(,\d{3})?\s*(\/\s*mo\b|\/\s*month|a month|per month)/;
let PLAN_FIGURE = null;
function planFigure() {
  if (PLAN_FIGURE) return PLAN_FIGURE;
  const file = path.join(ROOT, "shared", "pricing.js");
  const P = fs.existsSync(file) ? require(file) : { BANDS: [], annualUsd: n => n };
  const figs = new Set();
  for (const b of P.BANDS) for (const n of [b.monthlyUsd, P.annualUsd(b.monthlyUsd), b.setupUsd]) { figs.add(String(n)); figs.add(Number(n).toLocaleString("en-US")); }
  PLAN_FIGURE = figs.size ? new RegExp("\\$\\s?(" + [...figs].map(x => x.replace(",", ",")).join("|") + ")(?![\\d,])") : /$^/;
  return PLAN_FIGURE;
}
const isPriceScope = f => (isAppCode(f) || /^scripts\/ops\/.+\.js$/.test(f)) && !PRICE_HOME.has(f) && !/^client\/src\/marketing\//.test(f);
const planPriceLine = l => PRICE_KEY.test(l) || (PLAN_WORDS.test(l) && (planFigure().test(l) || PER_MONTH.test(l)));
// A comment line is not a price anyone reads; a price in code or copy is.
const isCommentLine = l => /^\s*(\/\/|\*|\/\*|\{\s*\/\*)/.test(l);
const countPlanPrices = f => read(f).split("\n").filter(l => !isCommentLine(l) && planPriceLine(l)).length;

// MONEY-1: text into money goes through shared/numbers/amount.js. A parseFloat,
// parseInt or Number( on a money field outside shared/numbers/ is a second reader.
// Counted per file and only goes down (the stored-value reads that predate it are
// in the baseline); a new one goes red.
const MONEY_PARSE = /\b(parseFloat|parseInt|Number)\s*\(\s*(String\s*\(\s*)?[\w.?$[\]"'`]*?\b\w*(amount|amt|price|cents|dollars|total_giving|totalGiving|fee|money|fmv|raised)\w*\b/i;
const countMoneyParse = f => read(f).split("\n").filter(l => !isCommentLine(l) && MONEY_PARSE.test(l.replace(/\/\/.*$/, ""))).length;
const ERASED_NAME = require("./erased-name");   // ERASE-2
const UNWIRED = require("./unwired-controls");   // GUARD-1
const RAW_AMOUNT = require("./rawAmountInput");
const GIFT_GATE = require("./giftGateRule");
// ATLAS-15 item 1: a count Atlas states is the screen's own function (server/atlas/screenCount.js calls the route the
// screen calls). A SQL COUNT( written in server/atlas/ is a second count of something a screen already counts, so the
// lines that have one only go down.
const isAtlasCode = f => /^server\/atlas\/.+\.js$/.test(f);
const ATLAS_COUNT = /\bCOUNT\s*\(/i;
const countAtlasCounts = f => read(f).split("\n").filter(l => !isCommentLine(l) && ATLAS_COUNT.test(l.replace(/\/\/.*$/, ""))).length;
// AGENT-6 (was ATLAS-19's "the model never sums"): THE MODEL STATES ONLY WHAT IT READ. A model may be handed rows, in a
// tool_result block, only in a file that passes the reply through ground.js (a `ground(` call) before anyone sees it.
// Every other tool_result on Atlas's model path fails, and every /ask answer Atlas states still passes the closest-figure
// guard (routes/atlas.js CF.guard, server/atlas/closestFigure.js).
const isModelPath = f => /^(?:server\/atlas\/.+|routes\/atlas|routes\/why|server\/ai\/.+)\.js$/.test(f);
const modelStates = f => {
  const src = read(f);
  const lines = src.split("\n").filter(l => !isCommentLine(l)).map(l => l.replace(/\/\/.*$/, ""));
  const grounded = lines.some(l => /\bground\(/.test(l)) && lines.some(l => /require\("[./a-z]*\/ground"\)/.test(l));
  let n = grounded ? 0 : lines.filter(l => /\btool_result\b/.test(l)).length;
  if (f === "routes/atlas.js" && !/\bCF\.guard\(/.test(src)) n++;
  return n;
};
// HOUSE-2 item 2 · ONE FILE DEFINES WHAT COUNTS AS MONEY (shared/numbers/money.js). Two shapes fail outright: a
// MONEY, GIFT or LIVE of its own that is a predicate (a function, or SQL in a string; a word list or a text pattern
// that happens to share the name is neither), and a copy of the fragments that decide which gift rows count (not
// refunded in full, the credit types spelled out). Scripts and test helpers are not app code, but a script that
// defines its own GIFT is how a repair disagrees with the screen, so scripts/ is in the first shape's scope.
const MONEY_HOME = "shared/numbers/money.js", CREDIT_HOME = "server/money/creditTypes.js";
const MONEY_DEF = /\b(?:const|let|var)\s+(?:MONEY|GIFT|LIVE)\s*=\s*(?:async\s+)?(?:\([^)]*\)\s*=>|\w+\s*=>|function\b|`|["'][^"']*\b(?:IS NULL|IS NOT|NOT IN|deleted_at)\b)|\bfunction\s+(?:MONEY|GIFT|LIVE)\s*\(|\bexports\.(?:MONEY|GIFT|LIVE)\s*=|\b(?:MONEY|GIFT|LIVE)\s*:\s*(?:\([^)]*\)|\w+)\s*=>/;
const ROW_RULE = /\brefunded_in_full\s+IS\s+(?:NOT\s+TRUE|FALSE|DISTINCT\s+FROM\s+TRUE)\b|'soft[ _-]credit'\s*,\s*'/i;
const isScript = f => /^scripts\/.+\.js$/.test(f);
const countPredicates = f => read(f).split("\n").filter(l0 => {
  if (isCommentLine(l0)) return false;
  const l = l0.replace(/(^|\s)\/\/.*$/, "");
  return MONEY_DEF.test(l) || (isAppCode(f) && f !== CREDIT_HOME && ROW_RULE.test(l));
}).length;
// The bare half of the rule, `amount > 0` on a gift row, is written in many reads that predate this. It may only go down.
const BARE_GIFT = /(?:\b(?:g|g2|gi|gx|gf|gm|gu|gt|gn|gc|ng|og|bg|al|x|gifts)|\$\{\w+\})\.amount\s*>\s*0\b/;
const bareGift = l => BARE_GIFT.test(l) || (/\b(?:FROM|JOIN|UPDATE)\s+gifts\b/i.test(l) && /(?<![.\w])amount\s*>\s*0\b/.test(l));
const countBareGift = f => read(f).split("\n").filter(l => !isCommentLine(l) && bareGift(l)).length;
const SILENT = require("./silent-downloads");   // HOUSE-2 item 3
// PRODUCTS-1 · SIX PRODUCTS ON ONE CORE (docs/architecture/products.json). A tree with no map (a planted one) has no products.
const PRODUCTS = require("./products"), PRODUCT_MAP = PRODUCTS.loadMap(ROOT);
// HOUSE-2 item 5 · THE CENSUS LISTS EVERY FIGURE MODULE (shared/numberCensus.js FIGURE_MODULES), and nothing that is gone.
const CENSUS = "shared/numberCensus.js";
const isFigureModule = f => /^(?:shared|server)\/numbers\/[^/]+\.js$/.test(f) && f !== "shared/numbers/index.js";
function censusGaps(files) {
  const modules = files.filter(isFigureModule);
  if (!modules.length && !files.includes(CENSUS)) return {};
  const src = files.includes(CENSUS) ? read(CENSUS) : "", at = src.indexOf("export const FIGURE_MODULES");
  const listed = new Set(at < 0 ? [] : [...src.slice(at).matchAll(/^\s*"([^"]+\.js)":\s*"[^"]{8,}"/gm)].map(m => m[1]));
  return Object.fromEntries([...modules.filter(f => !listed.has(f)).map(f => [f, 1]), ...[...listed].filter(f => !modules.includes(f)).map(f => [f, 2])]);
}
// FIX-100 · THE RECORD OF DATABASE CHANGES (server/db/changes/, scripts/ci/schema-changes.js), and the layout made anywhere
// else: a file outside server/db/ that makes a table or a column while the app runs is in no record. Only goes down.
const SCHEMA_CHANGES = require("./schema-changes");
const isStrayLayout = f => isServerCode(f) && !f.startsWith("server/db/");
const MAKES_LAYOUT = /\bCREATE\s+TABLE\b|\bADD\s+COLUMN\b/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|avif)$/i;
const IMAGE_OK = f => f.startsWith("client/src/assets/") || f.startsWith("assets/");

// ── the checks: each returns { counts: {key: n} } and how to judge it ───────
const CHECKS = {
  "big-files": {
    what: `files over ${BIG} lines (a listed file may grow by at most ${GROWTH})`,
    measure: files => Object.fromEntries(files.filter(f => CODE.test(f)).map(f => [f, lineCount(f)]).filter(([, n]) => n > BIG)),
    // A file in the baseline may be up to baseline + GROWTH; one not in it is new.
    worse: (key, now, base) => base == null ? `${key} is ${now} lines (no new file over ${BIG})`
      : now > base + GROWTH ? `${key} grew to ${now} lines (baseline ${base}, at most +${GROWTH})` : null,
  },
  // FIX-66 item 1: a total that sums gifts reads the one counts rule (scripts/ci/countsRule.js).
  "counts-rule": {
    what: "SQL that sums or ranks a gift amount FROM gifts and reads none of MONEY/GIFT/countsInTotals (shared/numbers/countsInTotals.js)",
    measure: files => { const CR = require("./countsRule"); return Object.fromEntries(files.filter(CR.inScope).map(f => [f, CR.unruled(read(f))]).filter(([, n]) => n > 0)); },
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} gift total(s) or ranking(s) that skip the counts rule (baseline ${base || 0}); read NUM.money.MONEY / GIFT, or countsInTotals` : null,
  },
  "route-gift-sql": {
    what: "lines in server code (outside shared/numbers/) that sum an amount or window a gift's date",
    measure: files => Object.fromEntries(files.filter(isServerCode).map(f => [f, countLines(f, GIFT_SQL)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} gift-SQL lines (baseline ${base || 0}); call the service or figure source` : null,
  },
  // LEDGER-1: money math and gift counts outside the ledger layer (docs/architecture/ARCHITECTURE.md
  // "The ledger layer"). A new SUM over a money column, client reduce over amounts, or COUNT over
  // gifts or stages outside shared/numbers/ and the figure sources goes red.
  "money-math": {
    what: "money math outside the ledger layer (SQL SUM over a money column, client reduce over amounts)",
    measure: files => Object.fromEntries(files.filter(isLedgerScoped).map(f => [f, read(f).split("\n").filter(MONEY_MATH).length]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} money-math line(s) (baseline ${base || 0}); read the figure from shared/numbers/ or a figure source` : null,
  },
  "gift-counts": {
    what: "counts of gifts, givers or stages outside the ledger layer (SQL COUNT over gifts, giving or stages)",
    measure: files => Object.fromEntries(files.filter(isLedgerScoped).map(f => [f, read(f).split("\n").filter(GIFT_COUNT).length]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} gift/stage count line(s) (baseline ${base || 0}); count in shared/numbers/ (pipeline.js, giftCount.js, donorCount.js) or a figure source` : null,
  },
  "number-copies": {
    what: "a second rule for a donor label (major, top tenth, lapsed, first gift) outside shared/numbers/",
    measure: files => Object.fromEntries(files.filter(f => isAppCode(f) && !isNumberHome(f)).map(f => [f, countLines(f, NUMBER_COPY)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} line(s) with a donor label's own rule (baseline ${base || 0}); call shared/numbers/ (tags.js, lapse.js, firstGift.js)` : null,
  },
  "fiscal-year": {
    what: "hand-rolled fiscal-year boundaries outside orgTime.orgPeriodBounds",
    measure: files => Object.fromEntries(files.filter(f => isAppCode(f) && !FISCAL_HOME.has(f)).map(f => [f, countLines(f, FISCAL)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} fiscal-year boundary lines (baseline ${base || 0}); use orgTime.orgPeriodBounds(org, "fiscal_year")` : null,
  },
  "scripts-root": {
    what: "files in the scripts/ root (new ones go in scripts/ops, ci or once)",
    measure: files => Object.fromEntries(files.filter(f => /^scripts\/[^/]+$/.test(f) && !/README\.md$/.test(f)).map(f => [f, 1])),
    worse: (key, now, base) => base == null ? `${key} is new in the scripts/ root; put it in scripts/ops/, scripts/ci/ or scripts/once/` : null,
  },
  // CLOCK-1: the count reached zero, so it is a hard rule now.
  "real-clock": {
    what: "test files that read the real clock (Date.now(), new Date()) instead of setting their own (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isTestFile).map(f => [f, countClock(f)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} real-clock read(s); read the run's clock through tests/clock.js (testNow, civilDay, dayOffset)`,
  },
  // ORG-1: reached zero, so it is a hard rule, with no baseline to raise.
  "org-specific": {
    what: "app code naming one org by id or slug (a hard rule; tests, scripts and fixtures excepted)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isAppCode).map(f => [f, orgLines(read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} line(s) naming one org; make it a setting or data. node scripts/ci/org-names.js ${key} lists them; a new code or field name goes in its ORG_WORDS`,
  },
  // SPLIT-1: routes/crm.js only shrinks. Its routes moved to server/<domain>/,
  // and a new route goes in its domain's file (ARCHITECTURE.md "Routes").
  "crm-routes": {
    what: "routes registered in routes/crm.js (a hard rule: a new route goes in its domain's file under server/)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(f => f === "routes/crm.js").map(f => [f, countLines(f, CRM_ROUTE)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key} registers ${now} route(s); put each in server/<domain>/`,
  },
  // IDS-1: reached zero in the build that made it, so it is a hard rule.
  "short-ids": {
    what: "server code that builds an id from a cut-down UUID (a hard rule: use newId() from server/shared/newId.js)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isServerCode).map(f => [f, countLines(f, SHORT_ID)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} id(s) cut from a UUID; use newId(prefix) from server/shared/newId.js (20 hex, never collides)`,
  },
  // STATUS-1: zero in the build that made it, so a hard rule.
  "rhythm-copies": {
    what: "a second rhythm (an expected next gift or an on-time test) outside shared/numbers/rhythm.js (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(f => isAppCode(f) && !isNumberHome(f)).map(f => [f, countLines(f, RHYTHM_COPY)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} line(s) working out a rhythm of its own; read rhythmFor from shared/numbers/rhythm.js`,
  },
  // SCORES-1: zero in the build that made it, so a hard rule.
  "score-deletes": {
    what: "app code that deletes donor_scores rows without naming the person (a hard rule: upsert, and delete only a person's own row)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isAppCode).map(f => [f, countLines(f, SCORE_DELETE)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} org-wide delete(s) of donor_scores; upsert the changed rows (engagement.js writeScores) and delete only a person's own row by donor_id`,
  },
  // FIX-173: zero in the build that made it, so a hard rule.
  "boot-names": {
    what: "a name a moved piece of server.js reads that isn't there, or a piece nothing loads or no suite can find (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(bootNames(files).map(p => [p, 1])),
    worse: key => `${key} (server/boot/share.js; a missing name fails only when that job next runs)`,
  },
  "boot-shares": {
    what: "a write in server/boot/, or in a block that moved on from it, to a name other modules read, with no __share({ name }) after it (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isBootModule).map(f => [f, unsharedWrites(f)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} write(s) not followed by __share({ name }); every other module keeps the old value (see server/boot/share.js)`,
  },
  "split-shells": {
    what: "the files SPLIT-2 cut down to a shell (each capped at the size the split left it), part7.js (RULES-1), routes/give.js (SPLIT-3), routes/finance.js (SPLIT-4), shared/importShape.js and shared/sheetRead.js (SPLIT-5), routes/webhooks.js and routes/billing.js (SPLIT-7)",
    measure: files => Object.fromEntries(files.filter(f => SHELLS.has(f)).map(f => [f, lineCount(f)])),
    worse: (key, now, base) => base == null ? `${key} has no cap in the baseline`
      : now > base ? `${key} grew to ${now} lines (cap ${base}); put the new code in its parts` : null,
  },
  // ERASE-2: the stored name of an erased record, or a row naming a person with nobody asking whether they were erased
  // (scripts/ci/erased-name.js lists the lines). Only goes down.
  "erased-name": {
    what: "an erased person's stored name written outside shared/numbers/giftPerson.js, or a query naming a person on a gift, hours or work row without asking whether they were erased",
    measure: files => Object.fromEntries(files.filter(ERASED_NAME.isScope).map(f => [f, ERASED_NAME.findings(f, read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} row(s) name a person and never ask whether they were erased (baseline ${base || 0}); use PERSON_NAME and PERSON_ID, or leave them out (d.erased_at IS NULL): shared/numbers/giftPerson.js. node scripts/ci/erased-name.js ${key} lists them` : null,
  },
  // PRICING-2: zero in the build that made it, so a hard rule.
  "plan-prices": {
    what: "a plan's dollar amount written outside shared/pricing.js (a hard rule: the one price file)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isPriceScope).map(f => [f, countPlanPrices(f)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} line(s) with a plan's dollar amount; read it from shared/pricing.js (BANDS, annualUsd, priceFor)`,
  },
  // GUARD-1: a control with no behaviour. Zero in the build that made it, so a hard rule.
  "unwired-controls": {
    what: "a <button> with no onClick, no type=\"submit\" and no disabled-with-a-reason, or an <a> with no href (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(UNWIRED.isClient).map(f => [f, UNWIRED.unwired(read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} control(s) that do nothing when clicked; give each its onClick (or href), or make it not a control. node scripts/ci/unwired-controls.js ${key} lists them`,
  },
  // GUARD-1: a disabled button that doesn't say why. Only goes down.
  "disabled-no-reason": {
    what: "a disabled <button> with no title or aria-describedby saying why (in-flight disables excepted)",
    measure: files => Object.fromEntries(files.filter(UNWIRED.isClient).map(f => [f, UNWIRED.disabledNoReason(read(f))]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} disabled button(s) that don't say why (baseline ${base || 0}); add a title naming what it waits for` : null,
  },
  // FIX-71 item 2: zero in the build that made it, so a hard rule.
  "live-reads": {
    what: "a component that reads person, gift or task data once and listens for no change (a hard rule: scripts/ci/live-reads.js says which and why a few may)",
    hard: true,
    measure: () => Object.fromEntries(require("./live-reads").problems().map(p => [p, 1])),
    worse: key => key,
  },
  // FIX-70 item 4: zero in the build that made it, so a hard rule.
  "raw-amount-input": {
    what: "a money box that isn't the one money box (a hard rule: client/src/components/inputs/AmountInput.jsx shows what was typed and refuses letters)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(RAW_AMOUNT.isClient).map(f => [f, RAW_AMOUNT.findings(read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} money box(es) that drop what they can't read; use AmountInput or CentsInput (client/src/components/inputs/AmountInput.jsx). node scripts/ci/rawAmountInput.js ${key} lists them`,
  },
  "money-parse": {
    what: "parseFloat, parseInt or Number( on a money field outside shared/numbers/ (read text with shared/numbers/amount.js)",
    measure: files => Object.fromEntries(files.filter(f => isAppCode(f) && !f.startsWith("shared/numbers/") && !/^client\/(dist|public)\//.test(f)).map(f => [f, countMoneyParse(f)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} money parse line(s) (baseline ${base || 0}); read an amount with shared/numbers/amount.js (readAmount, centsOf) and a stored one with server/money/cents.js storedCents` : null,
  },
  "atlas-counts": {
    what: "SQL COUNT( in server/atlas/ (ATLAS-15: a count Atlas states reads the screen's own function, never a query of its own)",
    measure: files => Object.fromEntries(files.filter(isAtlasCode).map(f => [f, countAtlasCounts(f)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} count quer(ies) (baseline ${base || 0}); answer a count from the screen's own route or shared/numbers/ (server/atlas/screenCount.js)` : null,
  },
  "model-states-only-what-it-read": {
    what: "rows handed to a model (tool_result) in a file that never checks the reply with ground( (server/atlas/agent/ground.js), or an /ask answer Atlas states without the closest-figure guard (AGENT-6; a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(isModelPath).map(f => [f, modelStates(f)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} place(s) where a model is handed rows and its reply is never checked against them, or an /ask figure is stated unguarded; pass every reply through server/atlas/agent/ground.js ground()`,
  },
  // HOUSE-2: zero in the build that made it, so a hard rule.
  "money-predicates": {
    what: "a MONEY, GIFT or LIVE predicate, or a copy of the SQL that decides which gift rows count, outside shared/numbers/money.js (a hard rule)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(f => (isAppCode(f) || isScript(f)) && f !== MONEY_HOME && f !== "scripts/ci/arch-check.js" && !/^client\/(dist|public)\//.test(f))
      .map(f => [f, countPredicates(f)]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} line(s) deciding for themselves what counts as money; read MONEY, GIFT, KEPT, NOT_REFUNDED or LIVE from shared/numbers/money.js`,
  },
  "bare-gift-rules": {
    what: "a gift row counted by `amount > 0` alone, outside shared/numbers/money.js (it keeps a gift refunded in full)",
    measure: files => Object.fromEntries(files.filter(f => isAppCode(f) && f !== MONEY_HOME && !/^client\//.test(f)).map(f => [f, countBareGift(f)]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} bare gift rule(s) (baseline ${base || 0}); read GIFT or KEPT from shared/numbers/money.js` : null,
  },
  "silent-downloads": {
    what: "a file saved, opened or refused without words on screen (a hard rule: client/src/lib/saveFile.js and downloadFile.js say what happened)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(SILENT.isClient).map(f => [f, SILENT.silent(f, read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} place(s) a file can fail in silence; use downloadFile or saveFile. node scripts/ci/silent-downloads.js ${key} lists them`,
  },
  "figure-census": {
    what: "a figure module the census doesn't list, or a listed one that is gone (a hard rule: shared/numberCensus.js FIGURE_MODULES)",
    hard: true,
    measure: censusGaps,
    worse: (key, now) => now === 2 ? `${key} is in the census but not in the tree; take its line out of shared/numberCensus.js`
      : `${key} is not in the census; check shared/numberCensus.js for a module that already answers it, then add a line in this PR`,
  },
  // PRODUCTS-1: a product never reads another product's tables or internals; it goes through Core. Keyed "<file> > <what>".
  "cross-product": {
    what: "a module importing another product's module, or SQL in one product naming another product's table (node scripts/ci/products.js)",
    measure: files => PRODUCT_MAP ? PRODUCTS.counts(files, read, PRODUCT_MAP) : {},
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} crossing(s) (baseline ${base || 0}); read it through a Core function, or have its product write a signal. node scripts/ci/products.js --list ${key.split(" > ")[0]} lists them` : null,
  },
  // FIX-139: zero in the build that made it, so a hard rule.
  "gift-gate": {
    what: "a door that asks \"is this gift already here?\" outside the gate (a hard rule: scripts/ci/giftGateRule.js lists the previews)",
    hard: true,
    measure: files => Object.fromEntries(files.filter(GIFT_GATE.isDoor).map(f => [f, GIFT_GATE.outside(f, read(f)).length]).filter(([, n]) => n > 0)),
    worse: (key, now) => `${key}: ${now} ask(s) outside the gate; ask and write inside server/connections/giftGate.js, or a second door writes the same gift in between. node scripts/ci/giftGateRule.js ${key} lists them`,
  },
  "schema-record": {
    what: "a database change that ran and was edited, one that takes something away, or an edit to the closed server/db/ddl/ (a hard rule: server/db/changes/README.md)",
    hard: true,
    measure: () => Object.fromEntries(SCHEMA_CHANGES.check(ROOT).map(p => [p, 1])),
    worse: key => key,
  },
  "stray-layout": {
    what: "lines outside server/db/ that make a table or a column while the app runs, so no record has them",
    measure: files => Object.fromEntries(files.filter(isStrayLayout).map(f => [f, read(f).split("\n").filter(l => !isCommentLine(l) && MAKES_LAYOUT.test(l)).length]).filter(([, n]) => n > 0)),
    worse: (key, now, base) => now > (base || 0) ? `${key}: ${now} line(s) that make a table or column (baseline ${base || 0}); put the change in server/db/changes/ (its README has the form)` : null,
  },
  "big-images": {
    what: `committed images over ${IMAGE_MAX / 1024} KB outside client/src/assets/ and assets/ (a hard rule)`,
    hard: true,
    measure: files => Object.fromEntries(files.filter(f => IMAGE.test(f) && !IMAGE_OK(f))
      .map(f => [f, fs.statSync(path.join(ROOT, f)).size]).filter(([, n]) => n > IMAGE_MAX)),
    worse: (key, now) => `${key} is ${Math.round(now / 1024)} KB; screenshots and captures stay out of git`,
  },
};

const files = tracked();
let failed = 0;
const out = [];
for (const [name, c] of Object.entries(CHECKS)) {
  const now = c.measure(files);
  const bPath = path.join(BASE_DIR, name + ".json");
  let base = c.hard ? {} : (fs.existsSync(bPath) ? JSON.parse(fs.readFileSync(bPath, "utf8")).counts : null);
  if (base == null && INIT) base = { ...now };   // the first baseline is today, once
  if (base == null) { out.push(`  ✗ ${name}: no baseline at ${path.relative(ROOT, bPath)}`); failed++; continue; }
  // A check's keys are files, or "<file> > <what>" (cross-product); each <what> is handed over on its own.
  const movedKeys = MOVED && UPDATE && !c.hard && name !== "big-files" && name !== "split-shells" ? Object.keys(base).filter(k => k === MOVED || k.startsWith(MOVED + " > ")) : [];
  if (movedKeys.length) {
    // what left the moved file is exactly what the new files hold, or nothing moves
    const gone = base;
    let wrong = false;
    base = { ...base };
    // FIX-173: out of Core into the product that owns it, a crossing changes its name (Core reading Outreach's table is now
    // Outreach reading Core's). The new files take what they hold only if that is no more than what left.
    if (name === "cross-product") {
      const fresh = Object.keys(now).filter(k => !(k in gone)), left = movedKeys.reduce((n, k) => n + gone[k] - (now[k] || 0), 0), got = fresh.reduce((n, k) => n + now[k], 0);
      if (got > left) { out.push(`  \u2717 ${name}: ${left} crossing(s) left ${MOVED} but the new files hold ${got}; not moved`); failed++; continue; }
      for (const k of movedKeys) { if (now[k]) base[k] = now[k]; else delete base[k]; }
      for (const k of fresh) base[k] = now[k];
      out.push(`  \u2192 ${name}: ${left} crossing(s) left ${MOVED}, the new files hold ${got}`);
      movedKeys.length = 0;
    }
    for (const key of movedKeys) {
      const what = key.slice(MOVED.length), left = gone[key] - (now[key] || 0);
      const fresh = Object.keys(now).filter(k => !(k in gone) && (what ? k.endsWith(what) : true));
      const got = fresh.reduce((n, k) => n + now[k], 0);
      if (got !== left) { out.push(`  ✗ ${name}: ${left} line(s) left ${key} but the new files hold ${got}; not moved`); wrong = true; continue; }
      for (const k of fresh) base[k] = now[k];
      if (now[key]) base[key] = now[key]; else delete base[key];
      out.push(`  → ${name}: ${key}'s ${left} line(s) moved to ${fresh.length} file(s)`);
    }
    if (wrong) { failed++; continue; }
  }
  const bad = Object.keys(now).map(k => c.worse(k, now[k], base[k])).filter(Boolean);
  const total = o => Object.values(o).reduce((s, n) => s + n, 0);
  if (bad.length) {
    failed++;
    out.push(`  ✗ ${name}: ${c.what}`);
    for (const b of bad) out.push(`      ${b}`);
  } else {
    const lower = Object.keys(base).filter(k => (now[k] || 0) < base[k]).length;
    out.push(`  ✓ ${name}: ${c.hard ? "none" : `${Object.keys(now).length} ${name === "cross-product" ? "file-and-target pair(s)" : "file(s)"}, ${name === "big-files" || name === "scripts-root" ? "" : total(now) + (name === "real-clock" ? " read(s), " : " line(s), ")}within the baseline`}${lower ? ` (${lower} below it: run --update to lower it)` : ""}`);
  }
  if (UPDATE && !c.hard && !bad.length) {
    // Only ever down: each key keeps the lower of its baseline and today, and a
    // key with nothing left drops out. (A big file that grew within its +50 keeps
    // its old baseline, so the allowance never compounds.)
    fs.mkdirSync(BASE_DIR, { recursive: true });
    const kept = Object.keys(now).filter(k => k in base).map(k => [k, Math.min(now[k], base[k])]);
    const sorted = Object.fromEntries(kept.sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(bPath, JSON.stringify({ check: name, what: c.what, counts: sorted }, null, 2) + "\n");
  }
}
console.log(`arch-check (docs/architecture/ARCHITECTURE.md)\n${out.join("\n")}`);
if (UPDATE && failed) console.log("\nNot updated where a count went up: the baseline only goes down.");
if (failed) { console.log(`\n${failed} check(s) failed.`); process.exit(1); }
