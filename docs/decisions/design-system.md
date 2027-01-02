# Design system

Read this when you touch anything that reaches a screen: colours, tokens, modals, mobile layout, vocabulary, empty states, org branding or emoji.

## Rules
- **It always looks good, and premium means pictures (Jonathan, 18 Dec 2026).** Nothing a donor or a
  director sees may look unfinished: no empty photo slot, no grey placeholder words, no text-only card where a
  picture belongs, no test name a donor can see, no clipped text, no washed-out color, and no color outside ink,
  white and cream, emerald, brass (and warm black and espresso in dark mode). Looking finished is how Steward
  wins against the big-box CRMs, and every walk checks it. Home shows the org's own photo. No other screen gets a
  photo header unless Jonathan approved a mockup of that exact screen. Pages, emails and templates a donor sees
  always carry a real photo. (HUB-1, 20 Dec: Home's photo is full-page wallpaper fading into cream; every hub
  opens with its title on cream, `HubTitle` in shared.jsx.) See HOW-WE-BUILD, "Finished, not just working".
- **Home's photo is cut ahead of time and drawn at the screen's resolution (PHOTO-1, 23 Dec 2026).** No request
  waits for sharp: Steward's own photos are cut in the repo (`scripts/ops/photo-cuts.js`, AVIF at 60, 800 to 3840
  wide, served from the app at `/photos/home/`), an org's own when it is uploaded (`server/shared/homeCuts.js`,
  WebP at 82). Home takes the first cut that covers the real pixels it draws, never enlarged, and draws the tiny copy
  `/org/hero` carries blurred until the sharp one lands. Every photo Home can open on is 3,840 px wide or more
  (`tests/lib/stockPhotosCheck.js` checkHomePhotos). A new Home photo of Steward's means re-running the cut script.
- **No tint of emerald reaches a screen, and no blue (APPEAR-1, 21 Dec 2026).** Selected (a row, tab, layer or
  day) is cream or espresso with a 3px brass bar. Status is one of four: Live or on is an emerald fill with white
  words; Draft or needs you is a brass fill with ink words; Scheduled is an espresso fill with white words; Sent
  or ended is white with an ink outline. A field chip in an editor is a brass outline on white (or espresso). A
  success or info notice is cream (or espresso) with a brass left edge. Charts draw in emerald, brass, brown and
  ink. `tests/brand-allowlist.test.js` computes the hue of every colour in the client and fails on a mint or a blue.
- **Dark mode is a set of token values, never a second set of styles (APPEAR-1).** `client/src/theme/tokens.js` holds
  both. `T.<name>` is a CSS variable whose fallback is the light value, and `<html data-theme="dark">` changes the
  variable. So: name a colour by its ROLE (text, fill, line), never by its light value; never glue an alpha pair
  onto a token (`alpha(T.bg3, "55")` instead); and never put `T.white` or `T.greenDk` in a `color:`, they are fills.
- **What a donor sees never follows a staff member's theme (APPEAR-1).** `useStaffLook` puts the look on only while a
  staff screen is mounted. A donor's page, email or letter drawn inside a staff screen sits in a
  `data-theme="light"` box. Print and exports are always light (`@media not print`). The one exception is the
  editors' own Dark mode switch, which shows how an inbox in dark mode would redraw the email.
- **Text size is rem (APPEAR-1).** `client/scripts/remText.mjs` turns every px text size in a staff file into rem at
  build time, so Smaller (93.75%) and Larger (112.5%) scale the words by the root. Keep writing px. A box that
  holds text gets `minHeight`, never `height`.
- **PROFILE-2 (2026-10-29): `T.railGreen` `#12291C` is the donor profile's rail and nothing else.** Jonathan
  approved it for that one surface (a deep shade of emerald and ink, cream text, brass labels).

- **Red is for an error and for a delete (FIX-85).** An overdue date, a falling trend, money going out, an at-risk count and
  Sign out are not errors: brass (`brassText`) for the status, ink for the button.
- **SECURE-1 (2026-10-28): no SVG is stored.** An SVG can carry script and our files are served
  from the app's own domain, so the browser draws an SVG as a PNG before it uploads
  (`lib/imageResize.js svgToPng`) and the server refuses a raw one. Old SVGs still serve, sandboxed.
- **A full-screen layer starts below the top bar: `top: 52` with `.fullscreen-takeover`, never
  `inset: 0`.** The top bar is z 250 so it stays over the z-200 layers, and at inset 0 it covered the
  campaign builder's Save draft (FIX-25). On a phone the class resets it to top 0.
- **A full-screen takeover starts where the content starts, not at x=0.** `.fullscreen-takeover`
  is `position: fixed; z-index: 200` and the sidebar is `z-index: 120`, so `left: 0` painted the
  donor profile and the grant profile over the ENTIRE nav: every item visible through the
  transparent gutter and none of them clickable, while the keyboard still worked. It reads
  `--sidebar-w`, published on `.app-root`, so it follows the sidebar when it collapses, and the
  mobile block resets it to 0 where there is no sidebar. (FIX-6)
- **The rule under a tab bar ends where the tabs end.** `SectionTabs` and the second-level part
  rows are `width: fit-content; max-width: 100%`, so the border-bottom is the underline of a set
  of tabs rather than a bare bar running to the right edge of the content. At 1440 on Volunteers
  it was 835px of empty rule, which reads as a stray brass line on cream. `max-width` keeps the
  phone overflow-scroll. (VOL-2)
- **No browser boxes (FIX-287).** A refusal is said in Steward's own window (`sayNo` in `communications/whoGetsIt.js`, which is `askConfirm` with only Close), or, when one field is missing, in a line right under that field with the field marked and focused. Never `window.alert`.
- **Use `Modal` from `shared.jsx` for every dialog in the authenticated app; never hand-roll a shell.** It
  portals to `document.body`, caps at 90vh with its own scroll, takes a sticky footer, ref-counts the
  body-scroll lock, closes on Escape and returns focus to the opener. (BUILD-87 F.1)
- **Never animate a transform with `animation-fill-mode: both` or `forwards`; use `backwards`.** A retained
  transform makes the element the containing block for every `position:fixed` descendant, which clips
  backdrops. (BUILD-87 F.1)
- **A dialog is defined by its translucent scrim (`rgba()` or hex with alpha).** A drawer, a takeover, a toast
  or an opaque loader is not a modal. Do not count it as one to move a number. (BUILD-87 F.1)
- **Keep `pages/Landing.jsx` and `ProductMark.jsx` free of any `shared.jsx` import.** Landing is the eager
  entry chunk. `Landing.jsx` and `Donate.jsx` are named exclusions in the modal guard. (BUILD-81, BUILD-87 F.1)
- **A selected item is `activeMark(on, edge)` from `shared.jsx`, never a solid green or ink block.** Cream's shade
  (`T.bg2`), ink text, weight 700 and a 3px brass rule (`T.mark`) on the leading edge: left for a rail or list, bottom
  for a tab or segmented option, top for the mobile bottom bar. Mark it `aria-current`, `aria-selected` or
  `aria-pressed`. (FIX-2 C)
- **Ink is a ground only for the sidebar and the top bar** (and the Agent room's margin). Pages, panels, heroes
  and table headers are cream or white; what the agent is doing (AIBtn, AIPanel) is brass on white. Emerald
  fills ONE control per screen: a second action is ink or an ink outline, and a label, figure, badge or band
  is never emerald. `tests/fix2-c-cream.test.js` walks every rail screen at 1440 and 390 for it. (FIX-2 C)
- **Zero hex literals outside the token definitions** (`tests/fix2-c-hex.test.js`, an AST scan). The app reads
  `T`; a public or white-label surface names each colour once in its own palette (`publicTheme`'s `T`, the
  landing's `C`, the portal's `PAL`, the ops console's `A`) and never inline in a style. (FIX-2 C)
- **Give each row one emerald action.** Put secondary verbs such as Dismiss in a "…" menu. A reason line or
  label is never emerald, because on these screens emerald means "this is the button". (BUILD-87 F.3, BUILD-88d)
- **When four or more sibling action buttons appear, show one primary and a labelled menu.** (BUILD-33)
- **Keep Delete out of the top action row at every width.** Put it at the foot of the record as a quiet outline
  behind a confirm, never at thumb height beside Edit. (BUILD-41)
- **Write an empty state as one line, with the working behind a "why" (`OneLineEmpty`).** Unmount the detail
  rather than hiding it. Text that is present but invisible lets an empty state lie to a test. (BUILD-87 F.3)
- **Render an empty money tile as a warm-grey "—" plus a sentence, never `$0`.** A rate with no denominator
  is null and says "No decided asks yet", never 0%. (BUILD-45 D-2, BUILD-46)
- **Cards get the `#e8e4db` hairline (`T.bg2`), a 12px radius and no shadow.** The card edge never turns brass
  for overdue: the band, the row and the count already say it. (BUILD-87 F.3, BUILD-88d)
- **Show a colleague by first name (`firstNameOf`).** When the logger and the owner are the same person,
  show one name. (BUILD-87 F.3.7)
- **Every count's plural comes from `shared/countWords.js` (FIX-58).** A count label (a tile, chip,
  badge, button, list header, receipt line) is `countLabel(n, "donor")`: numerals always, "1 sustainer",
  "1,200 sustainers". A count inside a sentence is `countWords`: under ten spelled ("three donors"), ten
  and up in numerals. Drift follows the same split. No `n === 1 ? "" : "s"` anywhere else
  (`tests/palette.test.js` §5 fails on one). Attention, including Critical and tasks due, is brass.
- **Every "waiting" says what for (FIX-76).** Waiting to be thanked, waiting to post, waiting to send, drafts waiting
  to send, waiting on you, on the waiting list. A bare "Waiting" or "Nothing is waiting" never reaches a screen.
- **Send every piece of her vocabulary through `makeT`/`t()` in `shared/vocabulary.js`.** The defaults are
  today's strings, only the difference from them is stored, and the plural is stored rather than computed. (BUILD-86 B)
- **Never let vocabulary reach a receipt, a year-end statement or the donor portal.** A §170
  acknowledgment is a legal document. The vocabulary suite asserts this. (BUILD-86 B)
- **Apply vocabulary to rendered text only, never to identifiers.** A count that crosses person types says
  "people". Where every row is a donor, the output stays byte-identical to the default. (BUILD-86 A, BUILD-94)
- **A first-run prompt asks and never walls.** A blocking modal on Home would stop every existing org at its
  next login. (BUILD-86 B)
- **Org branding is a logo plus one accent, placed only on accent moments.** It is never a re-skin and never
  touches attention or destructive surfaces. It is not used in the Home greeting line. (BUILD-13, BUILD-88d)
- **Normalise the accent on save with `normalizeAccent` (branding.js), adjusting rather than rejecting.**
  Receipts freeze the accent and logo into their snapshot at issue. (BUILD-13)
- **Add a new colour as a `T` token in `shared.jsx` before using it.** `brand-allowlist` derives what is legal
  from `T` and runs inside the client build, so drift fails the deploy. (BUILD-33, BUILD-86 C.1)
- **Verify mobile at a true 390px Playwright viewport, never by resizing a window.** Chrome will not go
  below 500px and silently shows the desktop layout. (BUILD-40)
- **Always show hover-only metadata under `(hover:none),(pointer:coarse)`.** Toggle it with opacity rather
  than display so the row height holds, and reveal it on `:focus-within` for keyboard users. (BUILD-87 F.3)
- **On a phone, names wrap and never truncate.** Tap targets are at least 44px and card headers wrap, never
  run into their link. (BUILD-41, BUILD-88d)
- **Walks at 1440 and 390 assert that no two regions of a row overlap, every action sits inside its card, and
  nothing scrolls horizontally.** Look at the captures as well. The overlap bugs were found by eye. (BUILD-87 F.3, BUILD-41)
- **Never let content visibility depend on an animation succeeding.** Reveals fail open, stay off at phone
  width and turn off under `prefers-reduced-motion`. Animate only opacity and transform. (BUILD-40, BUILD-34)
- **Navigation is a real `<a href>` and `<button>` is for on-page actions.** A row whose main region links to
  a donor puts its action button beside the anchor as a sibling, never nested inside it. (BUILD-81, BUILD-45 D-1)
- **The rail is `PRIMARY_NAV` (five) plus a `MORE_NAV` disclosure.** More opens itself when the current
  surface lives inside it, a portal-tier org keeps Portal on the rail, and every `TABS` id must be reachable. (BUILD-87 F.3.5)
- **Labels are sentence case; the eyebrow is the one ALL-CAPS style (FIX-60).** No label, column head,
  badge, tile, field or section title sets `text-transform: uppercase`, and none is typed in capitals. The
  eyebrow is `.eyebrow` (GlobalStyles): 10px, 800, letter-spaced, a one- or two-word group name over a list
  of navigation (the rail's groups, the search's result groups), never over content. SWEEP-5's `.no-caps`
  is retired. `tests/smoke-walk.test.js` fails on computed uppercase outside `.eyebrow` at 11px or less, and
  on a literal ALL-CAPS run of two words, on every tab and every profile tab.
- **A count's noun sits before its "?" (FIX-60).** An inline `<Figure>` takes `unit` ("3 grants ?"), so the
  "?" explains the whole phrase and never splits "0 ? grants"; the Board's answer lifts the noun from the
  text part after a count. The smoke walk checks every "?" after a count.
- **One voice (POLISH-2).** American spelling in every sentence a person reads (stored values like
  `'cheque'` stay). One date style, "Oct 8, 2026", through `shared/displayDate.js`; never an ISO date in
  text. "Log a call" is the only label for logging a conversation. A machine tag (`donorTags.js`) never
  reaches a screen, and LYBUNT/SYBUNT appear only beside their plain meaning. An all-caps imported
  surname displays in title case (`shared/displayName.js`, display only). `tests/polish2-voice.test.js`
  guards all of it.
- **A table's columns (TABLE-1).** Every column of the Donors table declares a default width, a min
  width and an alignment in `COLUMN_SPEC` (`client/src/components/DonorColumns.jsx`): text left,
  money and counts right in tabular figures, short badges centred. Header and cells share one cell
  box (14 px each side), a heading is one line (cut short with its name on hover), a cell is one
  line unless its column says two (Donor, Last gift), and then every row uses two. Widths are fixed
  tracks: resizing stops at the min, the table scrolls sideways with Donor pinned, it never
  squeezes a neighbour. Assigning lives only in the Owner column. `tests/table1-columns-clean.test.js`
  guards it at 1440, 1280 and 1024.
- **An editor is one shell and three scrolls (FIX-68).** `StewardEditor.jsx` fills the window, which never scrolls; the
  layers, the canvas and the settings scroll alone, notices share one bar, and buttons with no room fold into More, never
  Publish. A part that comes from Brand says "From Brand" with Edit Brand; no padlocks. A new editor uses the shell.
- **An org's public page is in the org's colours, never the four screen colours (DONOR-1).** The four colours rule
  is for Steward's own screens. A giving page in a look draws only from its look tokens, which carry the org's
  ground, accent, button and paper (Brand and photos); a colour that fails WCAG AA there is adjusted on the page,
  the org's setting is kept, and Brand says which look adjusts it and to what.

## Gotchas
- **Capture the dialog's opener during render, not in `useEffect`.** React applies a child's `autoFocus` at
  commit, before effects run. Keep the inline `onClose` out of effect dependencies, or every parent render
  re-runs open and close. (BUILD-87 F.1)
- **A raw hex inside a `var()` fallback string counts against the census ratchet.** Write
  `"var(--x, " + T.white + ")"`. (BUILD-94)
- **Masks are alpha-only, but `#000` still trips the allowlist.** Use ink `#0F1A12` in mask stops. (BUILD-41)
- **A grid item's auto min size is its content's min-content, so the column overflows.** Use
  `min-width:0` and `minmax(0,Nfr)` on columns that hold long names or tab rows. (BUILD-41, BUILD-88d)
- **To test `(hover:none)`, Playwright needs `hasTouch`/`isMobile`.** A window narrowed to 390px still reports
  a mouse. (BUILD-87 F.3)
- **`getComputedStyle` returns `24ch` in px, and `innerText` applies `text-transform`.** An uppercase label
  comes back as "MORE". Assert against that. (BUILD-87 F.3)
- **A control that commits on `onMouseDown` ignores a synthetic `.click()`.** Drive it with real pointer events. (BUILD-87 F.3)
- **A JSX comment cannot sit between an element's attributes.** A misplaced `</div>` inside a `<>…</>`
  produces an error that points at the fragment close, not at the cause. (BUILD-89, BUILD-87 F.3)
- **Palette and emoji guards must be taught that a comment is not a screen.** Otherwise they flag source
  comments as rendered text. (BUILD-86 C)
## Where the code is
- `client/src/components/shared.jsx` — `T` tokens, `Modal`, `interactive()`, `PageTitle`, `firstNameOf`, GlobalStyles
- `shared/vocabulary.js` — `VOCAB_KEYS`, `VOCAB_DEFAULTS`, `normalizeVocabulary`, `makeT`
- `branding.js` — `normalizeAccent`, `contrast`; `App.jsx` sets `--org-accent` and holds `PRIMARY_NAV`/`MORE_NAV`
- `client/src/components/ProductMark.jsx` — the one pill for the named products, with no dependencies
- `tests/brand-allowlist.test.js`, `palette.test.js`, `palette-census.test.js` — value guard, contrast guard, the ratchet
- `tests/fix2-c-cream.test.js`, `fix2-c-hex.test.js` — cream grounds, the active treatment and one emerald per screen (browser); zero hex outside tokens
- `tests/modal-shell.test.js`, `no-emoji.test.js`, `brand-glyph.test.js`, `vocabulary.test.js` — the other design guards

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## THE DESIGN RULE (BUILD-86 — standing, applies to every build from here on)
**FOUR COLOURS reach a screen. Nothing else.**
- **Ink `#0F1A12`** — nav, headings, primary text, the one dark surface.
- **White `#FFFFFF`**, with **Cream `#F0EDE6`** as the page ground and **`#E8E4DB`** as a hairline. Cream is white's warm shade, **not a fifth colour**.
- **Emerald `#0D5C3A`** — the ONE action colour. Every primary button is emerald. **There is no second green.** `T.green`, `T.greenMid` and `T.greenDk` all point at it (BUILD-86 C.1); the names survive so 358 call sites did not have to move.
- **Brass `#C9A84C`** — emphasis, progress, the underline under a heading, the marker on an overdue row.

**Secondary text** is warm grey `#5A554F` on LIGHT surfaces and **cream at 70%** (`T.sage400`) on INK. Warm grey cannot take the dark job — it scores ~2.0:1 on ink and `tests/palette.test.js` would rightly refuse it; cream at opacity adds no colour and lands near 8.5:1. **Sage is deleted.**

**INK BELONGS TO THE THREE FRAMES: the sidebar, the top bar, and the donor profile's right rail.** Nothing inside the reading column is painted ink or a dark green — that is the FIX-2 C rule ("less green, more cream") and it is unchanged. PROFILE-1 added the rail to the list of frames, because an ink rail on the right is the same move as the ink sidebar on the left: it ends the cream column rather than interrupting it. Emerald INSIDE the rail (the selected stage) is the rail's own selected-state treatment on its own ground, not a second primary action; the "one filled emerald control" count is about the reading column, where the one primary action lives. `tests/fix2-c-cream.js` scopes both checks around `[data-testid="dp-right-rail"]`, and `tests/hotfix1-profile.js` §1 is what holds the rail to ink.

**The donor profile always has the right rail, on a contrasting ground to the main column. No build removes it.** The profile is two columns at desktop width: the main column on cream (`T.bg`) carrying the six tabs (Overview · Gifts & Pledges · Funds · Related · Materials · Activity), and the rail on white (`T.white`) beside it. The rail is where the things that are true of the person all the time live — the relationship owner, the recurring state, the major-gift tools, the suggestion panel — and the contrast is what tells you they are not part of whatever tab you are reading. FIX-3 D restacked the whole screen into sections and the rail went with it; HOTFIX-1 put it back and made the rule a gate, because "the rail came off in a redesign" is not a thing that should be possible to discover on a walk. Both grounds are declared explicitly on their own elements — a contrast between two inherited values is not a contrast anybody can check. Pinned by `tests/hotfix1-profile.test.js` (§1, at 1440): the rail exists, sits right of the main column, is a real column and not a sliver, and its computed background differs from the main column's.

**OVERDUE IS BRASS, NOT RED.** Red exists ONLY for a destructive confirm ("Delete this donor"), never for status. A screen that shouts in red every morning stops being read, and nothing on a follow-up list is dangerous — it is late.

**The token census RATCHETS DOWN, NEVER UP** (`tests/palette-census.test.js`). The finished parts are held at ZERO (no second green, no bright library red, overdue brass, sage gone from the app); every other count is a ceiling that may only fall, and the suite prints a note telling you to lower it when the gap opens. **A ratchet is not a weaker rule than "zero" — it is the same rule with a date on it, and unlike a TODO it cannot be quietly lost.** Public surfaces (landing, donor portal, giving dashboard) keep their own audited palettes and their own guards; they are excluded by name, with the reason, in the census.

## Design system
- Colors: cream #f0ede6, dark green #0f1a12, primary green #1a6b4a, accent green #10b981, gold #c9a84c, terracotta (gold-tinted brown accent) #b8593f
- Fonts: Besley (headlines and figures) + Jost (everything else), the same two as the public site (TYPE-1)
- **Two tokens name them, and nothing else does (TYPE-1).** `var(--font-serif)` and `var(--font-sans)`, set once on `:root` in `client/index.html`. A staff screen never writes a typeface's name. The files are the app's own cuts in `client/public/fonts/` ('Besley App', 'Jost App'): line metrics of the faces they replaced, Besley at .89 of its size so a headline takes the width it took in DM Serif Display, Jost's weight stopping at 500. Weights: Jost 300 only for body copy of 15px or more on white or cream; 400 for smaller text, anything on ink or a photo, and every label, button, tab, table header and nav row; 500 for emphasis (a 600 to 800 draws as 500). A heading under 15px is a label: Jost. A column of figures carries `tabular-nums` (every `td` does). A staff page outside the app shell marks its root `data-type-app`, so its buttons and boxes follow the page. Codes, hex values and pasted snippets stay monospace.
- **Steward's emails to staff (TYPE-1)** write `'Besley',Georgia,serif` and `'Jost',Helvetica,Arial,sans-serif`; `server/shared/staffType.js` adds the faces at the one Resend client. Mail to a donor, and every donor-facing page, keeps the org's own type.
- **The two typefaces are Steward's own files, and nothing moves when they arrive (PERF-3).** `client/public/fonts/app-fonts.css` holds the faces; app.html writes them into its head with each file under `/assets/` with a hashed name (a year's cache), and preloads only Jost (the serif draws headlines and never holds the first paint). DM Sans and DM Serif Display are still there for the donor-facing pages this shell serves (the portal, /giving, page previews) and the older marketing pages; no staff screen reads them. Until a typeface is in, text draws in a system font sized to it ('DM Sans Fallback', 'DM Serif Fallback': Arial and Georgia, Roboto and Noto Serif on Android, Liberation Sans and Liberation Serif on Linux), each covering exactly the characters its typeface draws. `client/vite.config.js` adds those names after `'DM Sans'` and `'DM Serif Display'` in every stack at build time, so a stack is written as it always was, with the family in single quotes and a comma after it. perf-app holds Home's CLS under 0.02 on a phone.
- **Five-color rule (established 2026-07-15, Home dashboard + STAGES pass)**: nothing outside this set (dark green shades, cream, gold, white, terracotta) anywhere in the authenticated app — no red/orange/teal/blue/purple, even for status/semantic coloring. Gold = positive/on-track/primary emphasis; terracotta = needs-attention/behind/urgent; multiple dark-green shades (ink `#0f1a12`, greenDk `#0d5c3a`, greenMid `#1a6b4a`, green accent `#10b981`, bgElevated `#1a2e1f`) are available and expected to be used deliberately varied (not near-identical shades side by side) when more than one neutral/positive category needs to be visually distinct — see `STAGES` below for the reference example. When a status needs to be visually distinct but doesn't cleanly map to gold/terracotta/green, lean on weight/size/label text before reaching for a color outside this set.
- **Color tokens are the SINGLE SOURCE OF TRUTH — the `T` object in `client/src/components/shared.jsx` (BUILD-12, 2026-07-18).** New or edited UI MUST reference a `T.*` token, never a raw hex literal. BUILD-12 enriched `T` with a full **green ramp** (`green950 #0e1a13` sidebar/ink → `green900 #102418` → `green800 #14352a` deep-pine dark panels → `green700 #1b5138` hover-on-dark → `green600 #1e6b45` primary/positive → `green500 #2f8f62` emerald links/accents → `green200 #dce7df` sage → `green100 #edf3ee` mist hover-wash) and a small **gold ramp** (`gold600 #a97f22` deep-gold large/accent text → `gold500 #c9a84c` primary = legacy `gold` → `gold300 #e7cf91` soft highlight → `gold100 #f6eccf` wash). Semantics are LOCKED: green = positive/up/primary, gold = brand/active/highlight, **terracotta `#b8593f` = negative/attention (never repurpose — a treasurer needs red to mean red)**. Depth goes on dark panels (goal cards use `green950→green800`, not flat near-black); warm hover washes use `green100/200`; extra gold rides eyebrows/active-tab wash (`gold100`, via `SectionTabs`' `.section-tab-on`)/hairline accents/key metrics. **Gold can't hit 4.5:1 body contrast on cream** (it's inherently light) — so gold highlights live on non-text surfaces (underlines, washes, hairlines) and large/accent text only; `gold600` (3.13:1) is large/accent-only. Enforced by `tests/palette.test.js` (WCAG AA on every green-on-cream/white-on-dark pairing + terracotta-value lock). **Pre-BUILD-12 inline hex still exists across components (~1300 literals, incl. deprecated Events/Board/Volunteers/Tasks) — a documented backlog, NOT a green grep-guard; the rule is "nothing new adds to it," and a full migration is a separate, deliberate, non-overnight pass (do not attempt as a risky repo-wide sed on the live app).**
- **Solid page titles (BUILD-19, 2026-07-18).** The shared `PageTitle` (shared.jsx) renders the **whole title in one solid color** — `main` and `accent` are both `T.ink`. The old two-tone treatment (muted `T.ink3` first word + dark accent word) read washed-out and was removed globally. The gold underline is kept and now tokenized (`T.gold500`, no raw hex). Guarded by `tests/pipeline-gating.test.js`.
- **The NAV's icons are lucide-react, drawn, not glyphs (NAV-1, 2026-09-30).** The geometric set below is still the icon set for a chip, a table cell, a section header or an empty state. The thirteen SIDEBAR items are literal drawn icons instead — a house for Home, a wallet for Finance — at one size (20px), one stroke width (1.75) and `currentColor`, from `client/src/components/NavIcon.jsx` (lucide-react, ISC). Two PAIRS of nav items used to share a glyph (Events/Volunteers `◎`, Reports/Dashboards `▤`), so the one place an icon has a job could not do it. This is not a licence to swap glyphs for drawn icons anywhere else: the nav is the surface where "which row is this" is the whole question. See `docs/decisions/architecture.md` → The sidebar.
- **No emoji, ever (BUILD-20 Part 1, 2026-07-18).** Steward reads serious and premium — **no color/pictographic emoji anywhere user-facing** (app UI, landing, AND email/receipt templates). Every emoji was purged (🎉💳🗑📊🔒⚠⭐… and all SMP pictographs + `U+FE0F`) — replaced with a plain word or the existing **monochrome icon set**. What stays and IS the icon set: geometric shapes (`◈ ♦ ◫ ◉ ◑ ◇ ▤ ● •`), arrows (`→ ← ↑ ↓ ↗ ↻ ⇆`), and text-default dingbats (`✓ ✕ ✗ ✎ ✦ ✉ ⚙`) — these render monochrome and read premium. When you need an icon, use one of those glyphs or a word, **never a color emoji**. The Workflows nav icon changed `⚡→◧`; Admin nav icons went from emoji to geometric. **Enforced by `tests/no-emoji.test.js`** — a grep-guard that scans tracked product source (client/src, server.js, db.js, branding.js, auth.js, index.html) and FAILS on any forbidden-emoji codepoint. "No emojis from now on" is automatic, not a memory: add nothing new that trips it.
- **The logo is a one-line house beside "Steward" in Fraunces Medium Italic, saved as shapes, all one colour (LOGO-2, 2026-12-31).** The cursive name (LOGO-1), the serif S badge and the name typed in Besley are all retired. The files are Jonathan's own: never redraw, stretch, part-colour or retype them, and leave about half the house's height clear on every side. Ink `#0F1A12` on light, cream `#F0EDE6` on dark, never gold.
  - On a page: `<StewardLogo on="light|dark|theme"/>` (`client/src/components/StewardLogo.jsx`). The app's own top bar, phone header and loading screen use `ShellLogo.jsx`, apart so Home downloads no extra file. Donors' pages say "Powered by" with `PoweredBySteward` (`PortalWidgets.jsx`).
  - In Steward's own emails, server pages and PDFs: `server/shared/stewardLogo.js`. Email gets a PNG on a filled ground. An organization's own mail, receipts and pages carry the organization's logo, never this.
  - A new version of a file in `client/public/brand/` changes the `?v=` where a page asks for it: browsers may keep one for a day. The PNGs stay 600 by 160, because emails already sent ask for them at that shape.
  - Too small for the name: the house alone, cream on deep forest `#143A2A` (LOGO-2). That green is the tile's only: actions and links stay emerald `#0D5C3A`. (`favicon.svg`, `favicon.ico`, `favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`).
  - Safari in Dark mode draws a white plate behind a tab icon it finds too dark. There only, the tab shows `favicon-safari-dark.png`, the same house in green on cream (`client/src/lib/safariTabIcon.js`). Every other tab keeps the green tile.
  - **Empty-state ornaments carry no logo-ish glyph**: `EmptyState` (shared.jsx) draws a gold rule, and the old hexagon stays gone. Guard: `tests/brand-allowlist.test.js`.
- **The off-brand "AI green" is BANNED on public/auth surfaces + email templates, and guarded (FIX, 2026-07-30).** The bright Tailwind **emerald `#10b981`** (and its mint sibling `#34d399`) is the retired off-brand "AI green". The BUILD-20/brand-glyph public-surface sweep missed **sign-in**, which used it for the "Sign In" button, the "Sign up free" link, and the "Welcome back" underline. **Public auth pages now follow the PUBLIC brand convention** (matching the landing's "Start free" and the onboarding CTA): **primary action = gold** (`gold500 #c9a84c` with **ink text** `#0f1a12`, never white — gold+white fails contrast), **page-title underline = gold**, **links/accents = forest green** (`greenDk #0d5c3a`, WCAG-AA on cream). On the dark **invite** page (grey Tailwind theme), the emerald accents became **gold** (legible on dark; forest is too dark there). Swept: `LoginPage`, `SignupPage` (a tick), `ForgotPasswordPage`/`ResetPasswordPage` (success ticks + their mint circles → on-brand green), `InvitePage`, the dead `green` token in `publicTheme.js`, and the three server email CTAs (password-reset, invite, manage-fundraiser → gold bg + ink text). **Scope: PUBLIC/auth + email only.** The authenticated app still uses `#10b981` as its documented "accent green" — that's the ~1300-literal BUILD-12 backlog (a separate, deliberate pass; do NOT repo-wide-sed the live app). Guarded by `tests/brand-glyph.test.js` §6–8 (no `#10b981`/`#34d399` on any listed public surface or in server.js; sign-in button/underline gold + link forest; demo creds DEV-gated) and the AA contrast of ink-on-gold + forest-on-cream by `tests/palette.test.js`.
- **No demo credentials on production auth screens (FIX, 2026-07-30).** The sign-in page's `Demo: admin@creoarts.org` hint was gated to local development, and FIX-250 took it out altogether. It's the public front door where beta users land — same reason demo-cred logging was pulled from server startup. No sign-in or password is written on any page.
- **No page-subtitle blurbs (BUILD-12).** Top-level tab pages render the `PageTitle` **title only** — no descriptive subtitle strip (Fundraising/Reports/Finance had one; removed). Also drop purely decorative grey per-subtab sentences (e.g. Reports' per-report "question this answers" line). **Keep** anything actionable: empty-state guidance, `StartHere` CTAs (Reports' "Open LYBUNT"), the Money-in "Connect Stripe" card, field help. If a removed subtitle carried a number shown nowhere else, surface it in a stat card instead of dropping it (Finance's vs-prior-period revenue delta → Revenue card caption `revDeltaCaption`). Guarded by `tests/clickability.test.js`.
- **Everything showing an aggregate or entity is clickable (BUILD-12).** Any card/row/stat that displays a total or names an entity routes to its source/detail via the ONE shared treatment — `interactive(onClick, {label, dark})` in shared.jsx (returns `role=button` + `tabIndex` + Enter/Space handler + `.click-card` = pointer, `green100` hover wash, gold focus ring; `dark:true` for dark panels keeps the pine gradient with a gold-edge hover instead). Conversely, non-interactive elements must NOT look clickable — where no sensible destination exists, leave the element visibly static rather than a dead click, and note the gap. Reference impl: **Fundraising** (fully wired — goal card→Campaigns, all four stat tiles, leading-campaign card, recent-gift rows→donor profile via `selectDonorId`, which needed `/fundraising/overview` to return `donorId`). App-wide pass: **Finance** (stat cards→Transactions by type via `gotoTxns`, fund rows→fund-filtered ledger, monthly rows→ledger, Funds-subtab "View txns →" link); **Grants** (pipeline stat cards toggle a `statusFilter` that filters the grant list — active card highlighted, "Clear ×" chip); **Communications** ("Campaigns Sent" + "Best Campaign" cards→Campaigns subtab; Total-Sent/Open-Rate left static — no filtered destination); **Donors** already navigates all its entity rows (directory/kanban/team/re-engage → donor profile). Guarded by `tests/clickability.test.js` (**43 assertions**). Known gaps (documented, not dead clicks): Finance has no month filter so Monthly-Breakdown rows land on the full ledger; Reports summary stat cards (Unique/New/Returning) and Comms Total-Sent/Open-Rate have no clean filtered destination and are left visibly static; Donors' pre-existing entity-row onClicks aren't yet upgraded to the keyboard-accessible `interactive()` (new BUILD-12 surfaces all are).
- **One focus ring, two lines, brass and ink, and only for the keyboard (FOCUS-1, FIX-298).** The rule sits in the `<head>` of `index.html`, `giving.html` and `give.html` with no weight, so a control's own focus style wins; nothing falls back to the browser's blue ring. It reads `--focus-out` and `--focus-in`: brass inside and ink outside on light, swapped once by each dark ground (dark mode, the menu, the top bar, the profile's rail). Don't write a ring of your own: use `RING` or `RING_INSIDE` from `theme/tokens.js`, and `data-ring="own"` on a button styled `all: unset`. `client/src/lib/focusRing.js` marks the page while the mouse was last used, which hides the ring when a menu or dialog moves focus by itself (Safari showed it). Moving focus in code needs nothing extra. Guard: `tests/lib/focusRing.js` (run by smoke-walk), Chrome's engine and Safari's: one line at least 3 to 1 on its ground, everywhere.
- **Where a box begins (FIX-298).** `T.edge` is the edge of every text box and list, 3 to 1 on the page and on a card. `theme/sheet.js` puts it on all of them on staff pages, so a new box needs nothing. Lines between rows and cards stay `bg3` and `hair`.
- **The `<head>` of `index.html` (BUILD-28, TYPE-1).** Its comments are downloaded with every page, so they live here. It preconnects to the font hosts because `Landing.jsx` adds their stylesheet later with `display=optional` (a render-blocking link there slowed the first paint). It is the one place the app's typefaces are named: every staff screen reads `var(--font-serif)` or `var(--font-sans)`, the faces are in `public/fonts/app-fonts.css`, and a staff page outside the app shell marks its root `data-type-app`.
- **Finance header layout (BUILD-12):** the `PageTitle` and the fiscal/calendar **year-basis toggle** (+ period label) share ONE `space-between` row at the top — the toggle no longer sits in its own row below the title leaving a dead white band. The stat-card grid follows immediately.

## Product design patterns
- **Warmth primitives (BUILD-08 Phase D, shared.jsx)**: `GoldMoment` is the product's ONLY celebration pattern — one gold banner (soft rise + a single sheen across the accent bar via `.gold-moment`/`.gold-moment-bar` CSS in GlobalStyles; disabled under prefers-reduced-motion; no confetti, ever). It fires **once per org per `moment` key** — localStorage flag `steward_gold_{moment}_{orgId}` is set the first time it renders. Current moments: onboarding import success (inline copy of the pattern in WelcomePage — it renders outside GlobalStyles so the keyframes are declared locally there; the flow now deliberately STAYS on step 2 after import so the moment is actually seen, instead of auto-advancing), goal reaching 100% (keyed per goal id, so next quarter's goal gets its own single moment), and first recovered recurring gift (Dashboard, `recoveredThisMonth > 0`). `StartHere` is the gold first-run signpost (gold left bar, "START HERE" eyebrow, one warm sentence + optional action) — used on Communications' empty campaign list and Reports' first visit (`dismissKey="reports_intro"`, dismissed by "Got it" OR taking the action). Onboarding also gained per-step time estimates (`STEP_TIMES`) + a continuous green→gold progress bar. **Empty-state voice rule**: a "no data" view gets one warm, specific sentence that says what will appear there and the single best first move — never a bare "No X yet." `fmtFull` renders cents-carrying amounts as real money ($140.50, never $140.5) since the Phase B NUMERIC migration.
- **Name the vague anxiety as a number.** When a feature is answering a fuzzy staff worry ("are we neglecting our best donors?", "are new donors falling through the cracks?"), don't default to a generic stat card — compute it into one concrete, trackable, trending number instead. Two examples so far, sharing the same `metric_snapshots` table/trend mechanism (org_id, metric_key, value, snapshot_date; one row per org+metric+day, `snapshotMetricsForOrg()`/`snapshotAllOrgMetrics()` in server.js) rather than a bespoke history table per metric:
  - `stewardship_debt` — donors weighted by (days since last meaningful contact) × (giving significance), summed across the portfolio. Up = donors are going quiet relative to what they've given.
  - `first_touch_delay` — average days between a donor's first gift and their first personal (non-gift) touch. Up = new donors waiting longer for a human response.
  Both are computed live on every `GET /metrics/stewardship-summary` call (never served stale-only) and featured as a headline number on the home screen (Dashboard.jsx), not buried in a stat grid. When building the next feature that's really answering an anxiety rather than reporting a fact, reach for this pattern — a real formula + a trend — before reaching for a plain count or dollar total.

## Marketing site (LANDING-6)

Read this when you touch `client/src/marketing/` or `/login`.

- **The four-colour rule is the app's, unchanged.** The marketing site (stewardapp.dev's public pages)
  and the `/login` page use their own palette, decided by Jonathan on 9 Dec 2026:
  ink `#0A120C` (the bands alternate with `#0F1A12`), cream `#F0EDE6`, emerald `#0D5C3A`, deep green
  `#2E7A50`, gold `#C9A84C`, muted text `#B8B2A6` (FIX-88: it was `#A9B5AD`, a pale green).
- **The brand guard is scoped, not loosened.** `tests/brand-allowlist.test.js` skips `client/src/marketing/`
  only (`SCOPED_OUT`), and asserts that the app's components and pages are still scanned. `/login` is
  covered because its look lives in `marketing/front/LoginLook.jsx` and `login.css`; `LoginPage.jsx`
  itself holds no colour.
- **No pale green, on any surface (FIX-88).** The scope above is for the palette list only. The same test's §5d reads the
  app, the marketing site, donor pages, emails, PDFs and `client/public` for an emerald hue lighter than half, a green shape
  at part strength (`fillOpacity`) and a colour animation that passes through one. A tag is ink on cream or white; the second
  bar of a chart is brass; an icon circle is brass tint. `tests/lib/looks.js` reads the same off the drawn page.
- **Type (LANDING-7 sunrise, 21 Dec 2026):** Besley for headlines (400/500, its italic carries the gold
  emphasis) and Jost for everything else (300 body, 400/500 nav, buttons and labels), self-hosted from
  `client/src/marketing/fonts/` with their faces in `front/front.css`, never the main chunk. The app,
  `/login` and staff emails are the same two (TYPE-1, above). No Google Fonts, on any page.
- **Home's hero is one still photo** picked at random per page load (never in the prerender), opening
  like a sunrise once per load; reduced motion shows the finished screen. The headline, the buttons and the nav are there
  from the first frame, in the page's own colors (FIX-92): `scripts/prerender.mjs` puts the front stylesheet in the head.
- **The site's logo stands still, in cream,** over a photo and everywhere else (FIX-88, LOGO-1). The typed name it replaced
  used to cycle white → gold → deep green, and half way between white and deep green is mint.
- **One shell:** `marketing/front/Shell.jsx` draws the nav (Who we are, How we help, The Steward way;
  then Book a conversation and, at the far right, Log in), the page fade (a 460px circle of three
  photos under "Steward" in a thin gold ring, ~0.36s in and ~0.26s out; once per session, ~1.3s,
  before the first page), the magnetic Book buttons and the footer. `prefers-reduced-motion` turns all of it off.
- **Every "Book a conversation" goes to `/book`,** which books through the SlotPicker adapter
  (`booking/slots.jsx`). With no live times the card opens SlotPicker inline with name and email filled
  in; this overrides HONEST-4 item 7's "never the embed".
- **No customer's name, words or logo in the repo.** "In their words" reads `/public/site-partners`, which a
  super-admin fills on `/ops → Site partners`; it hides on every page when empty. Only a figure marked
  there counts up.
- **Photos:** `marketing/front/pics.jsx` lists each 2x crop with the widths on disk; `srcset` never asks a
  file to fill a slot wider than itself. Credits are in `assets/stock/LICENSES.md`, "The website's crops".

## The corner, the rail's height and relative days (FIX-72)

- **Every page reserves Atlas's corner.** Above 768px `.app-main[data-atlas]` sets `--page-r` (the right margin) wide enough for
  the button. Something that undoes the page's padding to run edge to edge uses `var(--page-r, …)`, never a fixed -32px, and a
  `.page-takeover` band paints its own ground to the edge with `.takeover-band`.
- **The sidebar's last item is whole at 1440x900 and 1280x800.** A new rail item is checked at both.
- **"today", "yesterday", "N days ago" come from `shared/numbers/ago.js`** (`agoWords`, `agoLabel`); a surface never writes them.

## The tokens in light and dark (APPEAR-1)

Source: `client/src/theme/tokens.js`. `tests/palette.test.js` checks every text and ground pair at WCAG AA in both.

| Token | What it is for | Light | Dark |
|---|---|---|---|
| `bg` | the page | `#f0ede6` | `#0e0b09` |
| `ground` | Home's page | `#f7f5f0` | `#0e0b09` |
| `bg2` | raised, hover | `#e8e4db` | `#2b1e15` |
| `bg3` | a border | `#d4cfc6` | `#3e2a1e` |
| `bgDeep` | a deeper cream | `#e6dfd0` | `#2b1e15` |
| `bgDark` | the darkest ground | `#0f1a12` | `#0a0807` |
| `bgCard` | a card | `#ffffff` | `#211710` |
| `bgElevated` | a field on the shell | `#1a2e1f` | `#2b1e15` |
| `white` | a card, a field, a pill | `#ffffff` | `#211710` |
| `wash` | a selected row, a quiet notice | `#f0ede6` | `#2b1e15` |
| `hair` | a quieter line | `#e8e4db` | `#3e2a1e` |
| `wordmark` | initials on an ink circle (the logo has its own files) | `#f0ede6` | `#e8d49a` |
| `markText` | words on a selected row | `#0f1a12` | `#e8d49a` |
| `skeleton` | a loading shape | `#e8e4db` | `#2b1e15` |
| `inkFill` | an ink block with light words | `#0f1a12` | `#3e2a1e` |
| `shell` | the sidebar and top bar | `#0f1a12` | `#0a0807` |
| `ink` | text | `#0f1a12` | `#f0ede6` |
| `ink2` | text, softer | `#2d2d2d` | `#f0ede6` |
| `ink3` | secondary text | `#5a554f` | `#c9bba6` |
| `greenText` | a link | `#0d5c3a` | `#e8d49a` |
| `brassText` | brass words | `#6f5717` | `#e8d49a` |
| `terraText` | an error's words | `#8a3a24` | `#e0a893` |
| `railGreen` | the donor profile's rail | `#12291c` | `#2b1e15` |
| `greenLine` | the edge of a chosen card, a tick box | `#0d5c3a` | `#c9a84c` |
| `green950` | deep panels | `#0e1a13` | `#0a0807` |
| `green900` | deep panels | `#102418` | `#2b1e15` |
| `green800` | deep panels | `#14352a` | `#2b1e15` |
| `green700` | a line on a deep panel | `#1b5138` | `#3e2a1e` |
| `green650` | a line on a deep panel | `#2d4a35` | `#3e2a1e` |
| `gold100` | a brass note's ground | `#f6eccf` | `#2b1e15` |
| `gold50` | a brass note's ground | `#fdfaf2` | `#2b1e15` |
| `terra200` | an error's edge | `#eac6b8` | `#8a3a24` |
| `terra100` | an error's ground | `#f6e3dd` | `#2b1e15` |

The same in both: emerald `#0D5C3A` (`greenDk`, the one action colour), brass `#C9A84C` (`gold500`, and `mark`, the
bar on a selected row), espresso `#3E2A1E` (Scheduled), white words on a fill (`onFill`), ink words on brass
(`onBrass`), and terracotta `#B8593F` (a destructive confirm, nothing else).
