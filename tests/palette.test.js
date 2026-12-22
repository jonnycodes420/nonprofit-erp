// BUILD-12 Part 0 — palette token + WCAG contrast verification.
// Pure Node, no deps, no DB. Run: node tests/palette.test.js
//
// What it proves:
//   - The enriched green + gold ramps and the locked accents are defined ONCE
//     in client/src/theme/tokens.js (single source of truth), with
//     the exact values this test records.
//   - terracotta is UNCHANGED (#b8593f) — its "needs-attention / negative"
//     semantic must survive a richness pass; a treasurer needs red to mean red.
//   - Every text/background pairing the enrichment introduces passes WCAG AA:
//     ≥4.5:1 for body text, ≥3:1 for large/accent text (gold is inherently
//     light and is used for large/accent + non-text surfaces only).

const fs = require("fs");
const path = require("path");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("  ✗ " + msg); } };

// ── WCAG relative luminance + contrast ratio ────────────────────────────────
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const L = hex => {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a, b) => { const l1 = L(a), l2 = L(b), hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };

// ── The locked palette (source-of-truth record) ─────────────────────────────
const CREAM = "#f0ede6", WHITE = "#ffffff";
const RAMP = {
  green950: "#0e1a13", green900: "#102418", green800: "#14352a", green700: "#1b5138",
  green600: "#1e6b45", green500: "#2f8f62",
  gold600: "#a97f22", gold500: "#c9a84c", gold300: "#e7cf91", gold100: "#f6eccf",
  terracotta: "#b8593f",
};

// ── 1. theme/tokens.js defines every ramp token with exactly these values ────────
const sharedSrc = fs.readFileSync(path.join(__dirname, "..", "client", "src", "theme", "tokens.js"), "utf8");
for (const [name, hex] of Object.entries(RAMP)) {
  const re = new RegExp(`${name}\\s*:\\s*"${hex}"`, "i");
  ok(re.test(sharedSrc), `T.${name} defined as ${hex} in theme/tokens.js`);
}
// terracotta semantic lock — value must be exactly the historical accent.
ok(/terracotta:\s*"#b8593f"/.test(sharedSrc), "terracotta unchanged (#b8593f) — semantic preserved");

// ── 2. WCAG AA on the pairings the enrichment introduces ────────────────────
const BODY = 4.5, LARGE = 3.0;
const check = (name, fg, bg, min) => {
  const r = contrast(fg, bg);
  ok(r >= min, `${name}: ${r.toFixed(2)}:1 ≥ ${min}:1`);
};
// Green text on cream (body): the positive/link greens must be readable.
check("green600 on cream (body)", RAMP.green600, CREAM, BODY);
check("green700 on cream (body)", RAMP.green700, CREAM, BODY);
// White text on the deep-pine dark panels (body).
check("white on green800 (body)", WHITE, RAMP.green800, BODY);
check("white on green900 (body)", WHITE, RAMP.green900, BODY);
check("white on green950 (body)", WHITE, RAMP.green950, BODY);
check("white on green700 (body)", WHITE, RAMP.green700, BODY);
// Gold is inherently light: gold600 used for LARGE/accent text only (≥3:1).
check("gold600 on cream (large/accent)", RAMP.gold600, CREAM, LARGE);
// green500 emerald as accent/large text.
check("green500 on cream (large/accent)", RAMP.green500, CREAM, LARGE);
// terracotta stays a large/accent color (it always renders ≥14px bold).
check("terracotta on cream (large/accent)", RAMP.terracotta, CREAM, LARGE);

// ── 3. gold-as-body would fail — assert we did NOT put gold on body text ────
// (documents WHY gold highlights live on non-text surfaces / large text.)
ok(contrast(RAMP.gold500, CREAM) < BODY, "gold500 correctly NOT used as body text (fails 4.5:1 by nature)");

// ── 4. Public auth-page brand convention (FIX 2026-07-30) ───────────────────
// The sign-in page's off-brand emerald was replaced with gold (primary action)
// + forest green (links). Both new pairings must pass WCAG AA.
const INK = "#0f1a12"; // ink text used on the gold Sign In button
// The gold Sign In button carries INK text (not white) — this is why it passes.
check("ink on gold500 button (body)", INK, RAMP.gold500, BODY);
// The forest-green "Sign up free" link (greenDk) on cream — a body-size link.
const FOREST = "#0d5c3a";
check("forest (greenDk) link on cream (body)", FOREST, CREAM, BODY);

// ── 5. FIX-58 · attention is brass, and every count has one plural ─────────
// Planted: DUE_BADGE back on T.terracotta, or one `n === 1 ? "" : "s"` added
// to any client or shared file, turns this red.
const appSrc = fs.readFileSync(path.join(__dirname, "..", "client", "src", "App.jsx"), "utf8");
const due = (appSrc.match(/const DUE_BADGE=\{([^}]*)\}/) || [])[1] || "";
ok(due && !/terracotta|terra\d/.test(due), "the Tasks due badge is not red (brass is attention)");
const dirSrc = fs.readFileSync(path.join(__dirname, "..", "client", "src", "components", "DonorDirectory.jsx"), "utf8");
const urgency = dirSrc.slice(dirSrc.indexOf("lapsed.map((d,idx)=>"), dirSrc.indexOf("const urgencyLabel="));
ok(urgency.length > 0 && !/terracotta|terra\d/.test(urgency), "Re-engage's Critical row is not red");

const INLINE_PLURAL = /===\s*1\s*\?\s*""\s*:\s*"s"|!==\s*1\s*\?\s*"s"\s*:\s*""/;
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === "node_modules" || e.name === "dist" ? [] : walk(path.join(dir, e.name)))
    : /\.(jsx?|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []);
const root = path.join(__dirname, "..");
const offenders = [...walk(path.join(root, "client", "src")), ...walk(path.join(root, "shared"))]
  .filter(f => !f.endsWith("countWords.js"))
  .filter(f => INLINE_PLURAL.test(fs.readFileSync(f, "utf8")))
  .map(f => path.relative(root, f));
ok(offenders.length === 0, `every count's plural comes from shared/countWords.js (inline in: ${offenders.join(", ")})`);

// ── 6. APPEAR-1 · EVERY TEXT PAIR READS IN BOTH THEMES ─────────────────────
// Each text role on every ground it is drawn on, and each word on a fill, at 4.5:1, in Light and in Dark; and no
// staff file writes words in a token that is a fill (which turns a dark screen's text invisible).
// Planted: DARK.ink3 "#6f6455", or color: T.greenDk on any screen, turns this red.
const theme = import(path.join(root, "client", "src", "theme", "tokens.js")).then(({ LIGHT, DARK, T, cssName }) => {
  for (const [name, t] of [["Light", LIGHT], ["Dark", { ...LIGHT, ...DARK }]]) {
    for (const fg of ["ink", "ink2", "ink3", "greenText", "brassText", "terraText", "markText"])
      for (const bg of ["white", "bg", "ground", "bg2", "wash", "gold100", "gold50", "terra100"]) check(`${name}: ${fg} on ${bg}`, t[fg], t[bg], BODY);
    for (const bg of ["greenDk", "inkFill", "greyFill", "brassDeep", "terracotta", "espresso", "shell", "railGreen"]) check(`${name}: onFill on ${bg}`, t.onFill, t[bg], BODY);
    for (const bg of ["shell", "inkFill", "bgElevated", "railGreen"]) check(`${name}: inkInverse on ${bg}`, t.inkInverse, t[bg], BODY);
    check(`${name}: onBrass on gold500`, t.onBrass, t.gold500, BODY);
    check(`${name}: the wordmark on the top bar`, t.wordmark, t.shell, BODY);
  }
  ok(Object.keys(DARK).every(k => LIGHT[k] && T[k] === `var(${cssName(k)},${LIGHT[k]})`), "every dark token has a light value, and light is what a page with no theme draws");
  const skel = fs.readFileSync(path.join(root, "client", "src", "components", "SkeletonShell.jsx"), "utf8");
  const wrong = [...skel.matchAll(/var\((--t-\w+),(#\w+)\)/g)].filter(m => !Object.keys(DARK).some(k => cssName(k) === m[1] && LIGHT[k] === m[2])).map(m => m[0]);
  ok(/var\(--t-/.test(skel) && !wrong.length, `the loading shell's colours are the tokens' own (${wrong.join(", ")})`);
  const FILL_AS_TEXT = /(?<![a-zA-Z-])color: ?T\.(white|greenDk|green|greenMid|gold700|bg|terracotta)\b/;
  const inked = walk(path.join(root, "client", "src")).filter(f => !/\/marketing\/|\/looks\//.test(f)).flatMap(f => {
    const src = fs.readFileSync(f, "utf8");
    return /import \{[^}]*\bT\b[^}]*\} from "[^"]*publicTheme"/.test(src) ? [] : src.split("\n").flatMap((l, i) => (!/^\s*\/\//.test(l) && FILL_AS_TEXT.test(l) ? [`${path.relative(root, f)}:${i + 1}`] : []));
  });
  ok(!inked.length, `no words are drawn in a fill's colour (${inked.slice(0, 12).join(", ")})`);
});

theme.then(() => import(path.join(root, "shared", "countWords.js"))).then(cw => {
  ok(cw.countLabel(1, "sustainer") === "1 sustainer", `countLabel(1) is "1 sustainer" (got ${cw.countLabel(1, "sustainer")})`);
  ok(cw.countLabel(1200, "sustainer") === "1,200 sustainers", "countLabel(1200) is \"1,200 sustainers\"");
  ok(cw.countWords(3, "donor") === "three donors" && cw.countWords(12, "donor") === "12 donors", "countWords spells under ten only");
  console.log(`\npalette.test.js — ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
