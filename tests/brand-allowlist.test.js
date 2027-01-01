// BUILD-33 Part 4 — the HARD token allowlist. Every color literal in active
// battery: skip — runs as the first step of every client build (client/package.json build and brand-guard) and in CI's guard step, so the battery would only run it twice.
// client source must be a value from the token set (client/src/theme/tokens.js), the public
// theme, or the explicit, documented EXTRAS list below. Anything else fails —
// brand drift stops being "Jonathan notices it in a screenshot" and becomes
// "the build fails."
//
// Pure source guard — no server needed. Run: node tests/brand-allowlist.test.js
//
// To add a color: add it to LIGHT (and DARK) in theme/tokens.js (preferred — that's the
// single source of truth) or, for a surface-specific one-off (a chart ramp
// stop, a public-page neutral), add it to EXTRAS *with a comment saying where
// and why*. Never inline a new raw color and ignore this test.

const fs = require("fs");
const path = require("path");
const { readSource } = require("../scripts/lib/readSource");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra)?.slice(0, 500) : "")); }
}

const ROOT = path.join(__dirname, "..", "client");
const read = p => readSource(path.join(ROOT, p));

// ── 1) The token set — read live from theme/tokens.js (LIGHT and DARK, APPEAR-1) + publicTheme ──
const shared = read("src/components/shared.jsx");
const tObject = read("src/theme/tokens.js").match(/export const LIGHT = \{[\s\S]*?\n\};[\s\S]*?export const DARK = \{[\s\S]*?\n\};/);
ok("theme/tokens.js holds the two themes' tokens, and shared.jsx hands on the same T", !!tObject && /export \{ T, alpha \};/.test(shared));
const publicTheme = read("src/pages/publicTheme.js");
const ALLOWED = new Set();
for (const m of (tObject[0] + publicTheme).matchAll(/#[0-9a-fA-F]{6}/g)) ALLOWED.add(m[0].toLowerCase());

// ── 2) Documented EXTRAS — every entry has a reason. Keep this list SHORT. ──
const EXTRAS = [
  // FIX-88: sage (#8fa896, #6b8f7a) is gone from the public surfaces too; BUILD-86 had left it there.
  // Warm neutrals / sage one-offs inside the authenticated app — same cream/
  // pine family as the palette, used for hairlines and muted chrome:
  "#f3f0eb", "#c9beac", "#b7ad9b", "#a1b5a8", "#f6f4ee", "#faf9f6", "#c9c3b8",
  "#4a5e4f", "#c9c2b4", "#0a120c", "#3d5245", "#5a7566", "#f6ece8",
  "#a9c3b2", "#faf5e6", "#e0dccf", "#5b6b60", "#faf6f3",
  // Public-surface extended neutrals (Landing/auth/legal/Pricing — the
  // art-directed BUILD-28/29 pages; all warm greys, sage, and gold tints):
  "#ddd9d0", "#3a3a3a", "#030712", "#e9e5dc", "#152420",
  "#f5f5f0", "#6b7c72", "#f8f6f0", "#e8e4da", "#0f0f0f", "#d9c48a", "#5a4d29",
  "#e0a893", "#12241a", "#3d4a42", "#9ca896",
  // InvitePage's deliberate dark-grey theme (kept in the 2026-07-30 emerald
  // sweep — gold accents on Tailwind greys; documented, not drift):
  "#111827", "#1f2937", "#0d1117", "#374151", "#f3f4f6", "#6b7280", "#f9fafb",
  // Settings › Branding PRESET_ACCENTS — customer-choice org accent colors
  // (data an org picks for ITS brand, normalized on save — not Steward chrome):
  "#7c3a12", "#3f5c8a", "#6b3f8a", "#8a5a1f",
  // D-1 (BUILD-45): "Cream alt" hover wash on the Home "Needs your attention"
  // row link (GlobalStyles a.attn-row-main:hover) — a warm neutral in the cream
  // family, one surface, gives the row a clickable affordance:
  "#e8e4db",
  // BUILD-48 (GivingDashboard takeover state): the portal's muted-text grey.
  // In the single-org TAKEOVER the /giving page is the ORG's white-label
  // surface (the same rule that excludes Portal.jsx); this is the one neutral
  // it borrows from the portal so quiet chrome stays AA on any validated
  // background tint (it is also the anchor normalizeTint guards against):
  "#6b6b64",
  // BUILD-74: the landing page's muted grey. It is T.ink3 (#6b6560) darkened
  // by one step. #6b6560 measures 4.53:1 on the landing's #E8E4DB ground —
  // AA, but with 0.03 of headroom, so any later nudge to either value dropped
  // it under with nothing to catch it. #5a554f is 5.81:1 there and visually
  // near-identical, and landing-prod-verify.js now holds a 5.0 floor against
  // it. Landing.jsx ONLY — T.ink3 is unchanged for the authenticated app.
  "#5a554f",
  // FIX-4 6 — the approved pricing section (docs/landing/pricing-mockup.html),
  // Pricing.jsx ONLY. Four warm neutrals, each measured on the ground it sits
  // on, and none of them a second action colour:
  //   #ece8df — the monthly/yearly toggle's tray. A background only: the
  //     selected tab is ink, the unselected label is #5a554f on it at 6.03:1.
  //   #f3e9cc — the "two months free" pill's brass wash. It is the gold ramp's
  //     own #f6eccf, one step warmer, and carries only large-ish bold text.
  //   #5c4710 — the ink ON that wash, 7.33:1. A dark brass, not a new hue.
  //   #3e3a35 — the terms strip under the four included groups, on #f7f5f0 at
  //     10.35:1. One step darker than #5a554f because the strip is 15px and
  //     sits furthest from the reader's focus.
  "#ece8df", "#f3e9cc", "#5c4710", "#3e3a35",
  // LANDING-2 — the marketing site (client/src/marketing/site.css ONLY), whose
  // palette is copied value for value from the approved reference,
  // docs/landing/steward-site.html. Every one is a shade of the four colours:
  //   #18241b ink-2, one step off ink · #faf8f3 paper, the cream family's
  //   lightest · #ddd7cb the hairline · #0a4a2e emerald hover ·
  //   #b5522e the reference's "late" text inside the drawn product screens.
  //   #000000 appears only as the opaque stop of the reel and marquee
  //   mask-image gradients: it is an alpha mask and is never painted.
  "#18241b", "#faf8f3", "#ddd7cb", "#0a4a2e", "#b5522e", "#000000",
];
for (const v of EXTRAS) ALLOWED.add(v.toLowerCase());

// ── 3) Library defaults that are BANNED outright (the drift this guard
// exists to stop) — they must appear nowhere in scanned source, and must
// never be smuggled back in via the EXTRAS list above.
const BANNED = [
  "#ef4444", "#dc2626", "#f87171", "#b91c1c",             // Tailwind red
  "#f59e0b", "#fbbf24", "#eab308", "#d97706",             // Tailwind amber
  "#3b82f6", "#2563eb", "#1d4ed8", "#60a5fa", "#0ea5e9",  // Tailwind blue/sky
  "#8b5cf6", "#7c3aed", "#6366f1", "#a855f7", "#c084fc",  // violet/indigo/purple
  "#ec4899", "#f472b6",                                    // pink
  "#34d399", "#6ee7b7",                                    // the banned mint/emerald siblings
];
ok("EXTRAS never smuggles a banned library color", BANNED.every(v => !EXTRAS.includes(v)));

// ── 4) Scan scope ──
// Excluded, documented:
//   pages/AdminDashboard.jsx — super-admin ops tool with its own `A` palette
//   pages/Portal.jsx — BUILD-45 donor portal: a deliberately WHITE-LABEL
//     public surface that carries the ORG's server-validated theme (CSS vars
//     + warm neutrals), never Steward's palette — Steward-invisible by design
//   components/PortalWidgets.jsx — BUILD-54 §4: the portal-page widget
//     renderer — the SAME white-label surface as Portal.jsx (org theme CSS
//     vars + the portal's warm neutrals), split into its own file
//   pages/PortalEditor.jsx — BUILD-54 §4: edit mode renders that same
//     white-label preview inside a dark editing chrome; neither half is a
//     Steward-branded CRM surface
//   components/{Events,Board,Volunteers,Programs,AnnualFund}.jsx — hidden/
//     deprecated surfaces (pivot backlog, not in any nav; AnnualFund and
//     Programs are not even imported)
const EXCLUDE = new Set([
  "pages/AdminDashboard.jsx",
  "pages/Portal.jsx",
  "components/PortalWidgets.jsx",
  "pages/PortalEditor.jsx", "pages/PortalEditorBlockOptions.jsx",   // PAGES-1: split from PortalEditor.jsx, the same editor
  "components/Events.jsx", "components/Board.jsx", "components/Volunteers.jsx",
  "components/Programs.jsx", "components/AnnualFund.jsx",
]);
// LANDING-6 (Jonathan, 9 Dec): the marketing site (client/src/marketing/) has its own palette and
// is out of this guard's scope; its colours are recorded in docs/decisions/design-system.md,
// "Marketing site (LANDING-6)". The app's four-colour rule is unchanged: every other file under
// client/src is still scanned, and the guard below proves the app is still in scope.
const SCOPED_OUT = /^marketing\//;
const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(path.join(ROOT, "src", dir))) {
    const rel = dir ? dir + "/" + f : f;
    const full = path.join(ROOT, "src", rel);
    if (fs.statSync(full).isDirectory()) walk(rel);
    else if (/\.(jsx|js|css)$/.test(f) && !EXCLUDE.has(rel) && !SCOPED_OUT.test(rel)) files.push(rel);
  }
})("");

ok("LANDING-6: only client/src/marketing/ is scoped out; the app (components, pages, ops) is still scanned",
  files.includes("components/shared.jsx") && files.includes("pages/OpsPage.jsx") && files.some(f => f.startsWith("components/")) && !files.some(f => f.startsWith("marketing/")));

// ── 5) The allowlist check ──
const violations = [];
for (const rel of files) {
  const src = fs.readFileSync(path.join(ROOT, "src", rel), "utf8");
  src.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}(?![0-9a-fA-F])/g)) {
      let v = m[0].toLowerCase();
      if (v.length === 4) v = "#" + [...v.slice(1)].map(c => c + c).join("");
      if (!ALLOWED.has(v)) violations.push(`${rel}:${i + 1} ${v}`);
    }
  });
}
ok("every color literal in active client source is an allowlisted token (0 violations)", violations.length === 0, violations.slice(0, 25));

// ── 5b) APPEAR-1 · NO TINT OF EMERALD, AND NO BLUE, REACHES A SCREEN ──
// Selected is cream or espresso with brass; status is emerald, brass, brown or white. Judged by the colour itself,
// not by a list, so a mint nobody has thought of yet is caught too, in every file (the EXCLUDE list above is about
// off-token neutrals; none of those surfaces may carry a mint either). Only marketing/ is out, as LANDING-6 says.
// Three ways a tint gets in: written out, as emerald at part strength, or as a colour with an alpha pair glued on
// (which a var() token turns into no colour at all).
// Plant to see red: background: "#E5EFE8" on any screen; T.greenDk + "18"; rgba(13,92,58,0.08).
const hsl = h => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m, l = (M + m) / 2;
  const hue = !d ? 0 : ((M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360;
  return [hue, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
};
const isMint = h => { const [H, S, l] = hsl(h); return H >= 80 && H <= 175 && l > 0.72 && S > 0.05; };
const isBlue = h => { const [H, S, l] = hsl(h); return H > 175 && H < 330 && S > 0.15 && l > 0.12 && l < 0.98; };
{
  ok("APPEAR-1: the tint check knows a mint and a blue when it sees one, and leaves the palette alone",
    ["#e5efe8", "#edf3ee", "#dce7df", "#d1fae5", "#cfe8dc"].every(isMint) && isBlue("#3b82f6") && isBlue("#eff6ff")
    && !["#f0ede6", "#e8e4db", "#0d5c3a", "#2f8f62", "#c9a84c", "#ffffff", "#0f1a12"].some(h => isMint(h) || isBlue(h)));
  // Settings › Branding's preset accents are colours an org picks for ITS pages, not Steward's screens.
  const PICKED = new Set(["#3f5c8a", "#6b3f8a"]);
  const all = [...files, ...EXCLUDE].filter(rel => fs.existsSync(path.join(ROOT, "src", rel)));
  const tints = [];
  for (const rel of all) {
    fs.readFileSync(path.join(ROOT, "src", rel), "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      const at = `${rel}:${i + 1} `;
      for (const m of line.matchAll(/#[0-9a-fA-F]{6}\b/g)) { const v = m[0].toLowerCase(); if (!PICKED.has(v) && (isMint(v) || isBlue(v))) tints.push(at + v); }
      for (const m of line.matchAll(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(0?\.\d+)/g)) if (+m[2] > +m[1] + 30 && +m[2] > +m[3] + 15) tints.push(at + m[0]);
      for (const m of line.matchAll(/T\.\w+ ?\+ ?["'][0-9a-fA-F]{2}["']|\$\{T\.\w+\}[0-9a-fA-F]{2}(?![0-9a-zA-Z%])|alpha\(T\.green\w*, ?["'][0-9a-fA-F]{2}["']\)/g)) tints.push(at + m[0]);
    });
  }
  // The field chips the email editor draws are written in shared/, inside the preview's frame, where the walk can't read.
  const chip = /CHIP_STYLE = "([^"]*)"/.exec(fs.readFileSync(path.join(ROOT, "..", "shared", "emailBlocks.js"), "utf8"));
  if (!chip) tints.push("shared/emailBlocks.js: CHIP_STYLE not found");
  else for (const m of chip[1].matchAll(/#[0-9a-fA-F]{6}\b/g)) if (isMint(m[0].toLowerCase()) || isBlue(m[0].toLowerCase())) tints.push("shared/emailBlocks.js CHIP_STYLE " + m[0]);
  ok("APPEAR-1: no light green, no blue and no emerald at part strength on any screen", tints.length === 0, tints.slice(0, 25));
}

// ── 5c) FIX-82 · AN OFF BUTTON IS A NEUTRAL, NEVER EMERALD AT PART STRENGTH ──
// The fleet saw the Ask button, off, as a pale green: emerald with opacity 0.45 over cream reads #92b6a6, which the
// hue check above can't see (the opacity is a separate property). Sixty-odd buttons are written that way, so the app's
// GlobalStyles turns every disabled emerald button into the neutral, and the editor's own buttons (outside the app's
// shell, so outside GlobalStyles) are neutral when off. The rendered check (tests/lib/looks.js, every smoke-walk
// screen) reads a fill through its opacity. Plant to see red: delete the rule in GlobalStyles, or put `opacity:
// disabled ? 0.5 : 1` back on StewardEditor's bPrimary.
{
  const sharedSrc = read("src/components/shared.jsx"), ed = read("src/components/StewardEditor.jsx"), rail = read("src/components/AskRail.jsx");
  const offRule = sharedSrc.split("\n").find(l => l.includes('button:disabled[style*="background: rgb(13, 92, 58)"]{background:${T.bg2}!important;color:${T.ink3}!important;')) || "";
  ok("FIX-82: GlobalStyles draws every disabled emerald button as the neutral (bg2, grey words, full strength)", /opacity:1!important;\}/.test(offRule), offRule.slice(0, 120));
  const offFaded = [...ed.matchAll(/const (bPrimary|primaryBtn) = disabled => \(\{[\s\S]*?\}\);/g)].filter(m => /opacity: ?disabled/.test(m[0]) || !/disabled \? T\.bg2/.test(m[0])).map(m => m[1]);
  ok("FIX-82: the editor's Publish and Save are a neutral when off, not faded", offFaded.length === 0, offFaded);
  ok("FIX-82: Home's Ask button off is the neutral OFF, not emerald at 45%", /\.\.\.\(text\.trim\(\) \? null : OFF\)/.test(rail) && !/opacity: text\.trim\(\) \? 1 : 0\.45/.test(rail));
}

// ── 5d) FIX-88 · NO PALE GREEN ANYWHERE A PERSON READS, AND THE HOLES THAT LET FOUR THROUGH ──
// The fleet found a pale green tag and bar on a profile, pale green circles on the Tools pages, and a mint Steward over
// the landing photo. Each came through its own hole: marketing/ was skipped by the hue check as well as by the palette
// list; an SVG shape's fillOpacity is a separate property, like a button's opacity was; and a colour animation passes
// through colours nobody wrote (white to deep green is mint half way). Its palette stays its own (LANDING-6); what it may
// not hold is a pale green. The same scan reads what the server draws: donor pages, emails and PDFs.
// A pale green is an emerald hue lighter than half. Plant to see red: --emerald-tint:#DCEBE2 in site.css; fillOpacity on
// a green bar in ByYear.jsx; the fd-hue keyframes in front.css; color: T.greenText on ProfileStatus's level tag.
{
  const isPale = h => { const [H, S, l] = hsl(h); return H >= 80 && H <= 175 && l > 0.5 && S > 0.05; };
  const mix = (a, b, t) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
  const palesIn = (rel, src) => {
    const out = [];
    src.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      for (const m of line.matchAll(/#[0-9a-fA-F]{6}\b/g)) if (isPale(m[0].toLowerCase())) out.push(`${rel}:${i + 1} ${m[0]}`);
      for (const m of line.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g)) { const h = "#" + m.slice(1, 4).map(v => Number(v).toString(16).padStart(2, "0")).join(""); if (isPale(h)) out.push(`${rel}:${i + 1} ${m[0]})`); }
      if (/(fill|stroke)=\{[^}]*green/i.test(line) && /(fillOpacity|strokeOpacity|fill-opacity|stroke-opacity|\sopacity)=/.test(line)) out.push(`${rel}:${i + 1} a green shape at part strength`);
    });
    for (const k of src.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)) {
      const cs = [...k[2].matchAll(/#[0-9a-fA-F]{6}\b/g)].map(m => m[0].toLowerCase());
      if (cs.some((a, i) => cs.slice(i + 1).some(b => [0.25, 0.5, 0.75].some(t => isPale(mix(a, b, t)))))) out.push(`${rel} @keyframes ${k[1]} passes through a pale green`);
    }
    return out;
  };
  ok("FIX-88: the check knows each of the four, and leaves the palette alone",
    palesIn("x.css", ".a{--emerald-tint:#DCEBE2}").length === 1 && palesIn("x.jsx", "<rect fill={T.greenText} fillOpacity={y ? 0.55 : 1} />").length === 1
    && palesIn("x.css", "@keyframes h{0%,100%{color:#FFFFFF}33%{color:#C9A84C}66%{color:#2E7A50}}").length === 1 && palesIn("x.css", "a{color:rgba(169,181,173,.8)}").length === 1
    && palesIn("x.css", "a{color:#0D5C3A;background:#F0EDE6;border-color:#C9A84C;fill:#2E7A50}@keyframes k{0%{opacity:0}100%{color:#F0EDE6}}").length === 0);
  const REPO = path.join(__dirname, ".."), read1 = p => fs.readFileSync(path.join(REPO, p), "utf8"), seen = [];
  for (const d of ["client/src", "client/public", "server", "routes", "shared"]) (function walk(dir) {
    for (const f of fs.readdirSync(path.join(REPO, dir))) {
      const rel = dir + "/" + f;
      if (f === "node_modules" || rel === "client/public/logos") continue;   // logos: other companies' own marks
      if (fs.statSync(path.join(REPO, rel)).isDirectory()) walk(rel);
      else if (/\.(jsx?|mjs|css|svg|html)$/.test(f)) seen.push(rel);
    }
  })(d);
  const pale = seen.flatMap(p => palesIn(p, read1(p)));
  ok(`FIX-88: no pale green in ${seen.length} files a person reads: the app, the public site, donor pages, emails and PDFs`, seen.some(p => p.startsWith("client/src/marketing/")) && pale.length === 0, pale.slice(0, 25));
  const tone = /const TAG_TONE = \{[\s\S]*?\n\};/.exec(read1("client/src/components/ProfileStatus.jsx"));
  ok("FIX-88: a profile's tags are ink on cream or white", !!tone && !/green/.test(tone[0]) && (tone[0].match(/color: T\.ink\b/g) || []).length === 3, tone && tone[0]);
  ok("FIX-88: the Steward name over a photo is still, and cream", /\.fd \.mark\{color:var\(--cream\)\}/.test(read1("client/src/marketing/front/front.css")));
}

// index.html carries only the documented body bg + brand ink
{
  const html = read("index.html");
  const bad = [...html.matchAll(/#[0-9a-fA-F]{6}/g)].map(m => m[0].toLowerCase()).filter(v => !ALLOWED.has(v) && v !== "#0f1a12");
  ok("index.html inline colors are allowlisted", bad.length === 0, bad);
}

// ── 6) Banned library colors appear NOWHERE (belt over the allowlist) ──
{
  const hits = [];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, "src", rel), "utf8").toLowerCase();
    for (const b of BANNED) if (src.includes(b)) hits.push(rel + " " + b);
  }
  ok("no banned library color anywhere in active source", hits.length === 0, hits);
}

// ── 7) The T object itself carries no off-palette legacy tokens ──
ok("legacy off-palette tokens (red/amber/blue/greenPale) are gone from T",
  !/\bred:\s*"#c0392b"/.test(tObject[0]) && !/\bamber:/.test(tObject[0]) && !/\bblue:/.test(tObject[0]) && !/greenPale/.test(tObject[0]));
ok("T defines the BUILD-33 ramp stops (sage, green650, terracotta ramp, gold700/gold50)",
  ["sage400", "sage600", "green650", "terra700", "terra200", "terra100", "gold700", "gold50"].every(k => tObject[0].includes(k)));

// ── 8) BUILD-33 surface guards ──
// Grants (Part 2): on-palette columns, no colored top borders, honest overdue.
const grants = read("src/components/Grants.jsx");
// GRANTS-1: the board moved to GrantBoard.jsx; its columns take only T tokens.
const grantBoard = read("src/components/GrantBoard.jsx");
ok("Grants board columns reference T tokens only", !/#[0-9a-fA-F]{3,6}\b/.test(grantBoard) && grantBoard.includes("background: over === s.key ?"));
ok("Grants has NO colored top borders on stat cards", !grants.includes("borderTop:`3px solid"));
ok("Grants has NO colored left border bars on cards/columns", !grants.includes("borderLeft:`3px solid"));
ok("Grants overdue is honest — only actionable statuses carry deadline urgency",
  grants.includes("GRANT_ACTIONABLE") && grants.includes("const deadlineMeta = g => {") && grants.includes("!GRANT_ACTIONABLE.has(g.status)) return null"));
ok("Grants keeps a summary line above the board/list", grantBoard.includes("data.openPipeline && data.openPipeline.sentence"));
ok("Grants keeps Board/List toggle + drag-and-drop", grantBoard.includes('[["board", "Board"], ["list", "List"]]') && grantBoard.includes("onDragStart"));

// Donors (Part 3): consolidated action row — one menu, every path reachable.
const donors = read("src/components/Donors.jsx");
// FIX-102: the menu is beside the title (donors/TitleRow.jsx), holds donors/ImportMenu.jsx, and `pickImport` opens each choice.
const titleRow = read("src/components/donors/TitleRow.jsx"), importMenu = read("src/components/donors/ImportMenu.jsx"), moreLists = read("src/components/donors/MoreListsPanel.jsx");
const picks = donors.slice(donors.indexOf("const pickImport="), donors.indexOf("const pickImport=") + 420);
ok("Donors has ONE Import menu", (titleRow.match(/donors-tools-toggle/g) || []).length === 1 && (donors.match(/<ImportMenu/g) || []).length === 1);
// HARDEN-1: the old mapper's three doors (Import + History, donors only, giving
// history) became the one reader, "Import a spreadsheet", the first choice.
ok("menu reaches Import a spreadsheet (first)", picks.includes("sheet:()=>setShowSheetImport(true)") && importMenu.indexOf('it("sheet", "Import a spreadsheet"') > 0 && importMenu.indexOf('it("sheet"') < importMenu.indexOf('it("history"'));
ok("every choice in the menu opens something", ["sheet", "history", "hours", "grants", "reports", "screen", "screened"].every(k => importMenu.includes(`it("${k}"`) && picks.includes(`${k}:()=>set`)));
ok("menu no longer opens the old mapper", !picks.includes("setShowCombinedImport(true)") && !picks.includes("setShowImport(true)") && !picks.includes("setShowGiftImport(true)"));
// CLEAN-1: merging lives in Data health now (pairs, side by side, undo); More lists opens it.
ok("More lists reaches merge duplicates", moreLists.includes('go("health", "Data health", "Duplicates and addresses to tidy"'));
ok("the four sibling toolbar buttons are gone", !donors.includes("↑ Giving History</button>") && !donors.includes("⇆ Merge duplicates</button>"));
// BUILD-81 — "Log a conversation" is the directory's gold primary action
// (logging a conversation IS creating the follow-up); Add a person is a quiet
// outline beside it.
ok("Log a conversation is the gold primary action", /onClick=\{onLogTouch\}[^\n]*background: T\.gold500/.test(titleRow) && donors.includes("onLogTouch={()=>setConvoPickerOpen(true)}") && (titleRow.match(/background: T\.gold500/g) || []).length === 1);
ok("Add a person is a quiet outline", /onClick=\{onAddPerson\}[^\n]*\.\.\.BTN/.test(titleRow) && !/onClick=\{onAddPerson\}[^\n]*background:/.test(titleRow) && /export const BTN = \{ background: T\.bg,/.test(read("src/components/donors/MenuPanel.jsx")));

// Communications (Part 4 known offenders): conventions applied.
const comms = read("src/components/Communications.jsx");
ok("Communications primary buttons are gold with ink text", comms.includes('primary: { background: T.gold500, border: "none", borderRadius: 8, padding: "9px 18px", color: T.onBrass'));
ok("Communications destructive buttons are quiet terracotta outlines", comms.includes('danger:  { background: "transparent", border: "1px solid " + T.terracotta'));
ok("no giant-letter template thumbnails", !comms.includes("{t.name[0]}"));
// BUILD-88c C.2 SUPERSEDES the BUILD-33 thumbnail. It was a serif name on a
// gold band — Steward's colours on Steward's card. The six are the ORG's
// emails now, so the card wears the ORG's band, the ORG's logo and its own
// name in serif; the gold rule went with the stock thumbnail it belonged to.
// The rule that survives is the one that mattered: a type sample, never a grey
// letter block.
ok("template cards wear the ORG's band and logo, with the name in serif",
  comms.includes("brand?.band || T.greenDk") && comms.includes("brand?.logo") &&
  comms.includes("fontFamily: \"var(--font-serif)\", fontSize: 21"));
ok("sequence rows are cream cards, not near-black panels", comms.includes('<div key={seq.id} style={{ background: T.white') && !comms.includes('background: "#0f1a12", borderRadius: 12, border: "1px solid #1a2e1f"'));

// HUB-1 (Jonathan, 20 Dec: "Reverse everything except for Home"): only Home has a photo header. The hub hero is
// gone (PhotoHero.jsx), and Home's wallpaper, its greeting and the photo read may be drawn only by Home's own files
// (home/HomeHero.jsx, home/homeWeek.jsx, Dashboard.jsx on surface "home"); the Volunteers screen reads the photo only
// for the picture of a page not made yet. Plant to see red: put <PhotoHero …> or <HW.HomeWallpaper/> back on Communications.
const HERO_HOME = new Set(["components/home/HomeHero.jsx", "components/home/homeWeek.jsx", "components/home/HomeFirstLook.jsx", "components/Dashboard.jsx", "lib/orgPhoto.js", "components/volunteers/VolunteerPagesTop.jsx",
  // FIX-78: the photo's address is asked for as the app loads, in the shell's bundle, and kept for Home. These read it; none draws anything.
  "lib/heroPhotoEarly.js", "lib/bootReads.js", "lib/homeReads.js"]);
const heroElsewhere = files.filter(rel => !HERO_HOME.has(rel) && /PhotoHero|photo-hero|HomeWallpaper|home-wall\b|HomeHero|useHeroPhoto|\/org\/hero/.test(read("src/" + rel)));
ok("HUB-1: the photo header is drawn on Home only, never on a hub", !heroElsewhere.length && !/PhotoHero/.test(read("src/components/home/HomeHero.jsx")), heroElsewhere);

// shared.jsx: the status/tier pill sets are on-palette by construction.
ok("SC status colors reference T tokens", /export const SC = \{ major:T\.green\w+/.test(shared));
ok("TIER_COLOR references T tokens", /export const TIER_COLOR = \{Micro:T\.ink3/.test(shared));

// LOGO-1: the logo is Jonathan's own files. The old S badge is gone, by file and by name, and nobody types the name in a
// typeface where the logo belongs. Plant to see red: copy any PNG to client/public/android-chrome-192x192.png, or put
// <span>Steward</span> back in TopBar.jsx.
const OLD_ICONS = ["favicon-16x16.png", "favicon-32x32.png", "android-chrome-192x192.png", "android-chrome-512x512.png"];
const shells = ["index.html", "give.html", "giving.html", "public/offline.html", "public/site.webmanifest", "public/sw.js"].map(f => [f, read(f)]);
const oldIcons = [...OLD_ICONS.filter(f => fs.existsSync(path.join(ROOT, "public", f))),
  ...shells.filter(([, s]) => OLD_ICONS.some(f => s.includes(f))).map(([f]) => f)];
ok("LOGO-1: no old S badge file, and nothing asks for one", !oldIcons.length, oldIcons);
const oneInk = [["brand/steward-logo.svg", "#0f1a12"], ["brand/steward-logo-on-dark.svg", "#f0ede6"]]
  .filter(([f, ink]) => [...new Set([...read("public/" + f).matchAll(/fill="(#[^"]+)"/g)].map(m => m[1].toLowerCase()))].join() !== ink).map(([f]) => f);
ok("LOGO-1: the logo is one colour, ink on light and cream on dark", !oneInk.length, oneInk);
// LOGO-2: a box drawn at another logo's shape leaves this one small and floating in it. Plant to see red: put 1018.3 / 256 back in
// StewardLogo.jsx, 3.978 back in ShellLogo.jsx, or any PNG that isn't 600 by 160 in public/brand/.
const [, , vbW, vbH] = read("public/brand/steward-logo.svg").match(/viewBox="([^"]+)"/)[1].split(" ").map(Number), shape = vbW / vbH;
const boxes = { StewardLogo: (([, w, h]) => w / h)(read("src/components/StewardLogo.jsx").match(/const RATIO = ([\d.]+) \/ ([\d.]+);/) || []),
  ShellLogo: Number((read("src/components/ShellLogo.jsx").match(/height \* ([\d.]+)\)/) || [])[1]),
  "Powered by": (([, w, h]) => w / h)(read("src/components/PortalWidgets.jsx").match(/alt="Steward" width=\{(\d+)\} height=\{(\d+)\}/) || []),
  "offline.html": (([, w, h]) => w / h)(read("public/offline.html").match(/alt="Steward" width="(\d+)" height="(\d+)"/) || []) };
const wrongShape = Object.entries(boxes).filter(([, r]) => !(Math.abs(r - shape) / shape < 0.02)).map(([n]) => n);
const pngSize = f => { const b = fs.readFileSync(f); return b.readUInt32BE(16) + "x" + b.readUInt32BE(20); };
const mailPngs = [...["cream", "white", "ink"].map(g => path.join(ROOT, "public", "brand", `steward-logo-on-${g}.png`)), path.join(ROOT, "..", "assets", "brand", "steward-logo-on-white.png")]
  .filter(f => pngSize(f) !== "600x160").map(f => path.basename(f));
ok("LOGO-2: every box the logo is drawn in has the file's own shape", !wrongShape.length && !mailPngs.length, { wrongShape, mailPngs });
ok("LOGO-2: the house sits on deep forest in the browser tab", /<rect[^>]*fill="#143a2a"/i.test(read("public/favicon.svg")));
const typed = [...files.map(rel => [rel, read("src/" + rel)]), ...shells].filter(([, s]) => />\s*(S|Steward)<\/(span|div|b|strong|p|a|h1|td)>/.test(s)).map(([f]) => f);
ok("LOGO-1: Steward's name is the logo, never typed in its place", !typed.length, typed);

// Safari in Dark mode puts a white plate behind the green tab icon. There, and nowhere else, the page asks for the cream one.
// Plant to see red: take installSafariTabIcon() out of main.jsx, or its Dark mode line out of lib/safariTabIcon.js.
const iconAsked = (vendor, userAgent, dark) => {
  const links = [0, 1, 2].map(i => ({ href: "/green-" + i, gone: false, setAttribute() {}, remove() { this.gone = true; } }));
  const src = read("src/lib/safariTabIcon.js").replace(/export /g, "");
  new Function("win", src + "\ninstallSafariTabIcon(win);")({ navigator: { vendor, userAgent }, matchMedia: () => ({ matches: dark }), document: { querySelectorAll: () => links } });
  return links.filter(l => !l.gone).map(l => l.href).join();
};
const GREEN = "/green-0,/green-1,/green-2", CREAM = "/favicon-safari-dark.png";
const asked = { safariDark: iconAsked("Apple Computer, Inc.", "Version/26.0 Safari/605.1.15", true), safariLight: iconAsked("Apple Computer, Inc.", "Version/26.0 Safari/605.1.15", false),
  chromeDark: iconAsked("Google Inc.", "Chrome/143.0 Safari/537.36", true), firefoxDark: iconAsked("", "Firefox/145.0", true) };
ok("LOGO-1: Safari in Dark mode asks for the cream tab icon, and every other tab keeps the green one",
  asked.safariDark === CREAM && [asked.safariLight, asked.chromeDark, asked.firefoxDark].every(x => x === GREEN) && fs.existsSync(path.join(ROOT, "public", CREAM))
  && ["src/main.jsx", "src/giveMain.jsx"].every(f => /^installSafariTabIcon\(\);/m.test(read(f))), asked);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
