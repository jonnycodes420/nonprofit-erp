// theme/tokens.js · THE DESIGN TOKENS, SINGLE SOURCE OF TRUTH (BUILD-12, two themes since APPEAR-1).
//
// Every colour on a staff screen is a token here, named for the ROLE it plays, never a raw hex. A token in
// DARK changes with the theme: T.<name> is `var(--t-<name>, <light value>)`, and theme/theme.js writes the
// dark values under :root[data-theme="dark"]. No sheet, or data-theme="light" on a box, reads the light value,
// so a donor's page, a donor preview, a print window and an export are always light. A token that is not in
// DARK is the same in both and is a plain hex (safe for a colour input, a canvas or a value that is saved).
//
// THE ROLES (tests/palette.test.js holds these):
//   · text on a page or card: ink, ink2, ink3 · links and emerald words: greenText · brass words: brassText ·
//     errors: terraText. Never color: T.white / T.greenDk / T.gold700, which are fills.
//   · text on a fill: onFill (on emerald, ink or brown) and onBrass (on brass). They never change.
//   · fills: white (a card), bg/ground (the page), bg2 (raised), wash (selected, a quiet notice), inkFill (an
//     ink block with light text), greenDk (THE action colour), gold500 (needs you), espresso (scheduled).
//   · lines: bg3 (a border), hair (a quieter one), greenLine (the edge of a chosen card or radio),
//     edge (a text box or a list; theme/sheet.js puts it on every one), mark (the brass bar on a selected row, tab or layer, with markText on it).
// No tint of emerald reaches a screen: selected is cream or espresso with brass.
export const LIGHT = {
  // Backgrounds
  bg:         "#f0ede6",
  ground:     "#f7f5f0",   // BUILD-88d: Home's page, one step off white
  bg2:        "#e8e4db",
  bg3:        "#d4cfc6",
  bgDeep:     "#e6dfd0",
  bgDark:     "#0f1a12",
  bgCard:     "#ffffff",
  bgElevated: "#1a2e1f",
  white:      "#ffffff",
  wash:       "#f0ede6",   // selected rows, quiet notices: cream, never mint
  hair:       "#e8e4db",
  edge:       "#857c6b",   // FIX-298: where a text box or a list begins, 3 to 1 on white and cream
  wordmark:   "#f0ede6",
  mark:       "#c9a84c",   // the bar on a selected row, tab or layer
  markText:   "#0f1a12",   // its words
  skeleton:   "#e8e4db",
  inkFill:    "#0f1a12",
  greyFill:   "#5a554f",
  shell:      "#0f1a12",   // the rail and the top bar
  // Text
  ink:        "#0f1a12",
  ink2:       "#2d2d2d",
  ink3:       "#5a554f",   // BUILD-86: warm grey, secondary text on light surfaces
  inkInverse: "#f0ede6",
  onFill:     "#ffffff",
  onBrass:    "#0f1a12",
  greenText:  "#0d5c3a",
  brassText:  "#6f5717",   // AA on white, cream and bg2
  terraText:  "#8a3a24",
  // PROFILE-2: the donor profile's right rail, approved 29 Oct for that one surface.
  railGreen:  "#12291c",
  // ONE ACTION COLOUR (BUILD-86). The three names are one emerald.
  green:      "#0d5c3a",
  greenDk:    "#0d5c3a",
  greenMid:   "#0d5c3a",
  greenLine:  "#0d5c3a",
  // Deep shades for dark panels. The two tints (green100, green200) are gone: APPEAR-1.
  green950:   "#0e1a13",
  green900:   "#102418",
  green800:   "#14352a",
  green700:   "#1b5138",
  green650:   "#2d4a35",
  green600:   "#1e6b45",
  green500:   "#2f8f62",
  // Secondary text ON INK: cream at reduced opacity, which adds no colour (BUILD-86).
  sage400:    "rgba(240,237,230,0.7)",
  sage600:    "rgba(240,237,230,0.62)",
  // Accents
  gold:       "#c9a84c",
  gold700:    "#8a6d1f",
  gold600:    "#a97f22",
  gold500:    "#c9a84c",
  gold300:    "#e7cf91",
  gold100:    "#f6eccf",
  gold50:     "#fdfaf2",
  brassDeep:  "#8a6d1f",   // a brass fill dark enough for white text
  terracotta: "#b8593f",   // the only red: a destructive confirm
  terra700:   "#8a3a24",
  terra200:   "#eac6b8",
  terra100:   "#f6e3dd",
  espresso:   "#3e2a1e",   // COMMS-4: Scheduled's fill
  // FIX-2 C: Settings › Branding's preset accents. Customer data, not Steward chrome.
  accentRust:  "#7c3a12",
  accentSlate: "#3f5c8a",
  accentPlum:  "#6b3f8a",
  accentOchre: "#8a5a1f",
};

// APPEAR-1 · THE DARK LOOK: warm black ground, espresso surfaces, brass for selection. The logo has its own files (StewardLogo.jsx).
export const DARK = {
  bg:         "#0e0b09",
  ground:     "#0e0b09",
  bg2:        "#2b1e15",
  bg3:        "#3e2a1e",
  bgDeep:     "#2b1e15",
  bgDark:     "#0a0807",
  bgCard:     "#211710",
  bgElevated: "#2b1e15",
  white:      "#211710",
  wash:       "#2b1e15",
  hair:       "#3e2a1e",
  edge:       "#9a8872",
  wordmark:   "#e8d49a",
  markText:   "#e8d49a",
  skeleton:   "#2b1e15",
  inkFill:    "#3e2a1e",
  shell:      "#0a0807",
  ink:        "#f0ede6",
  ink2:       "#f0ede6",
  ink3:       "#c9bba6",
  greenText:  "#e8d49a",
  brassText:  "#e8d49a",
  terraText:  "#e0a893",
  railGreen:  "#2b1e15",
  greenLine:  "#c9a84c",
  green950:   "#0a0807",
  green900:   "#2b1e15",
  green800:   "#2b1e15",
  green700:   "#3e2a1e",
  green650:   "#3e2a1e",
  gold100:    "#2b1e15",
  gold50:     "#2b1e15",
  terra200:   "#8a3a24",
  terra100:   "#2b1e15",
};

const SHAPE = {
  shadow:     "0 1px 3px rgba(10,10,10,0.08), 0 4px 16px rgba(10,10,10,0.06)",
  shadowMd:   "0 4px 24px rgba(10,10,10,0.12), 0 1px 4px rgba(10,10,10,0.08)",
  shadowLg:   "0 8px 48px rgba(10,10,10,0.18), 0 2px 8px rgba(10,10,10,0.10)",
  radius:     "12px",
  radiusSm:   "8px",
  radiusLg:   "16px",
};

export const cssName = k => "--t-" + k.toLowerCase();
export const T = Object.freeze({
  ...Object.fromEntries(Object.entries(LIGHT).map(([k, v]) => [k, DARK[k] ? `var(${cssName(k)},${v})` : v])),
  ...SHAPE,
});

// FIX-298 · THE FOCUS RING, two lines: brass and ink. One of them can always be seen, whatever it is drawn on. The rule
// itself is in the <head> of index.html; these are for a control whose own styles would hide it. A dark ground swaps the
// pair by setting --focus-out and --focus-in once (theme/sheet.js, shared.jsx).
export const RING = "outline:2px solid var(--focus-out,#0F1A12);outline-offset:2px;box-shadow:0 0 0 2px var(--focus-in,#C9A84C)";
export const RING_INSIDE = "outline:2px solid var(--focus-out,#0F1A12);outline-offset:-2px;box-shadow:inset 0 0 0 4px var(--focus-in,#C9A84C)";

// A token at part strength, for an edge, a ring or a scrim: alpha(T.gold500, "55"), the hex pair as before.
export const alpha = (color, hex) => `color-mix(in srgb, ${color} ${Math.round(parseInt(hex, 16) / 2.55)}%, transparent)`;
