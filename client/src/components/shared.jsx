import { useState, useRef, useEffect, Component, createContext, useContext } from "react";
import { daysToDue } from "../lib/taskDue";
import { createPortal } from "react-dom";
import * as Sentry from "@sentry/react";
import { streamAI, apiFetch } from "../api";
import { displayDate, civilYear } from "../../../shared/displayDate";
import { driftBadgeLabel } from "../../../shared/driftWords";
import { phoneDisplay, phoneHref } from "../../../shared/phone.js";
import { pickerFieldFocused, escapeIsLocal } from "../lib/pickerFocus";   // POLISH-15 item 3
import { useModalGuard } from "../lib/useModalGuard";   // SAFE-5 item 4: unsaved typing asks before any way out

// ── Design tokens (SINGLE SOURCE OF TRUTH — BUILD-12) ───────────────────────
// This `T` object is the one place brand color is defined for the whole
// authenticated app. New/edited UI MUST reference these tokens, never a raw
// hex literal. (Pre-BUILD-12 inline hex still exists across components — a
// documented backlog, see CLAUDE.md "Color tokens" — but nothing new adds to
// it.) Semantics are locked: green = positive/up/primary, gold =
// brand/active/highlight, terracotta = negative/attention. A treasurer needs
// terracotta to mean "look here" — never repurpose it.
//
// BUILD-12 enrichment: a real green RAMP (deep pine → mist) so dark panels get
// depth and cards get a warm hover wash, plus a small gold ramp so gold can
// carry more of the highlights (eyebrows, active tabs, key metrics) without
// getting gaudy. terracotta is unchanged.
export const T = {
  // Backgrounds
  bg:         "#f0ede6",
  // BUILD-88d — HOME'S GROUND. Cream at #f0ede6 put a card's white a long way
  // from the page behind it; at 1440 the whole morning screen read as a stack
  // of tiles on a beach. This is the page, one step off white, so the cards
  // separate by their hairline and not by their contrast.
  ground:     "#f7f5f0",
  bg2:        "#e8e4db",   // the stated hairline/tint value
  bg3:        "#d4cfc6",
  bgDeep:     "#e6dfd0",
  bgDark:     "#0f1a12",
  bgCard:     "#ffffff",
  bgElevated: "#1a2e1f",
  // Ink
  ink:        "#0f1a12",
  // PROFILE-2: the donor profile's right rail, a deep shade of emerald and ink
  // that Jonathan approved on 29 Oct for that one surface. Cream text on it.
  railGreen:  "#12291c",
  ink2:       "#2d2d2d",
  // BUILD-86 design rule — WARM GREY, the stated value. ink3 IS "secondary
  // text on light surfaces"; the rule's #5A554F was nowhere in the codebase.
  // 1,084 call sites repaint through this one line, and contrast improves:
  // ~5.4:1 on cream before, ~6.8:1 now.
  ink3:       "#5a554f",
  inkInverse: "#f0ede6",
  // ── BUILD-86 C.1 — ONE ACTION COLOUR ─────────────────────────────────────
  // Emerald #0d5c3a is it. `green` was the retired Tailwind emerald #10b981
  // and `greenMid` was #1a6b4a, so the authenticated app had THREE greens
  // competing for "this is the thing to click". All three names survive —
  // 358 call sites do not need touching to change what they render — and all
  // three now point at the one colour. Every literal of the other two was
  // swept in the same commit, so the brand allowlist (which derives what is
  // legal from THIS object) still permits exactly what exists.
  //
  // Contrast IMPROVES by the collapse, in both directions: #10b981 carried
  // white text at ~2.3:1 and now carries it at 8.6:1; #1a6b4a read on cream
  // at ~4.6:1 and now reads at ~7.4:1.
  green:      "#0d5c3a",
  greenDk:    "#0d5c3a",
  greenMid:   "#0d5c3a",
  // Green ramp (BUILD-12) — deep pine to mist. Use these for depth + hover.
  green950:   "#0e1a13",  // sidebar / ink — deep near-black pine
  green900:   "#102418",  // one step up from ink for layered dark panels
  green800:   "#14352a",  // deep pine — dark panels (goal card) with real depth
  green700:   "#1b5138",  // evergreen — hover-on-dark, secondary depth
  green650:   "#2d4a35",  // hairline borders + input edges on dark panels
  green600:   "#1e6b45",  // primary / positive (≈ greenMid, AA on cream)
  green500:   "#2f8f62",  // emerald — links, accents, active toggles
  green200:   "#dce7df",  // sage — card hover tint, section bands
  green100:   "#edf3ee",  // mist — subtle fills, zebra rows, hover wash
  // ── BUILD-86 C.1 — SAGE IS DELETED ───────────────────────────────────────
  // Sage was the secondary-text colour ON INK, and the four-colour rule has no
  // room for it. Its replacement cannot be warm grey: #5A554F scores about
  // 2.0:1 on ink, a clear AA failure the contrast guard would rightly refuse.
  // It is CREAM AT REDUCED OPACITY instead, which adds no colour at all —
  // cream is white's warm shade by the rule's own wording — and lands near
  // 8.5:1. Warm grey keeps secondary text on LIGHT surfaces, where it belongs.
  // The names survive so call sites did not have to move.
  sage400:    "rgba(240,237,230,0.7)",   // secondary text on ink
  sage600:    "rgba(240,237,230,0.55)",  // tertiary text on ink
  // Accents
  gold:       "#c9a84c",
  terracotta: "#b8593f",   // negative/attention — LOCKED, do not repurpose
  // Terracotta ramp (BUILD-33) — the product's ONLY red family. Errors,
  // destructive outlines, overdue states. Never bright library red.
  terra700:   "#8a3a24",  // deep terracotta — error TEXT on the wash (AA)
  terra200:   "#eac6b8",  // terracotta hairline / border on the wash
  terra100:   "#f6e3dd",  // terracotta wash — error/overdue backgrounds
  // Gold ramp (BUILD-12) — lean on gold a touch more for highlights.
  gold700:    "#8a6d1f",  // deepest gold — small gold text on cream (AA+)
  gold600:    "#a97f22",  // deep gold — gold text on cream (AA, ~4.5:1)
  gold500:    "#c9a84c",  // primary gold (= legacy `gold`)
  gold300:    "#e7cf91",  // soft gold — highlight underlines, hover accents
  gold100:    "#f6eccf",  // gold wash — active-tab tint, callout fills
  gold50:     "#fdfaf2",  // gold-tinted white — gold-moment / StartHere cards
  // FIX-2 C — Settings › Branding's preset accents. Customer data (the colour
  // an org picks for ITS brand, normalised on save), not Steward chrome; named
  // here so no literal lives outside the tokens.
  accentRust:  "#7c3a12",
  accentSlate: "#3f5c8a",
  accentPlum:  "#6b3f8a",
  accentOchre: "#8a5a1f",
  // COMMS-4: Scheduled's fill (espresso), and the one gradient over every hero photo (PhotoHero.jsx).
  espresso:   "#3e2a1e",
  heroInk:    "linear-gradient(90deg,rgba(15,26,18,0.82) 0%,rgba(15,26,18,0.6) 45%,rgba(15,26,18,0.12) 100%),linear-gradient(0deg,rgba(15,26,18,0.72) 0%,rgba(15,26,18,0) 75%)",
  // Surfaces
  white:      "#ffffff",
  shadow:     "0 1px 3px rgba(10,10,10,0.08), 0 4px 16px rgba(10,10,10,0.06)",
  shadowMd:   "0 4px 24px rgba(10,10,10,0.12), 0 1px 4px rgba(10,10,10,0.08)",
  shadowLg:   "0 8px 48px rgba(10,10,10,0.18), 0 2px 8px rgba(10,10,10,0.10)",
  radius:     "12px",
  radiusSm:   "8px",
  radiusLg:   "16px",
};

// FIX-2 C — THE ACTIVE TREATMENT, ONE PLACE. A selected rail item, tab or
// segmented-control option is NOT a solid green or ink block: that read as
// the whole app being green (the 27 September walk, finding 5), and emerald
// fill means "this is the button". Selected is cream's shade (T.bg2) as the
// ground, ink text at weight 700, and a 3px emerald rule on the leading edge:
// "left" for a vertical rail or list, "bottom" for a tab, "top" for a bar at
// the foot of the screen. Spread it LAST over the item's own style:
//   style={{ ...base, ...activeMark(on, "bottom") }}
// It returns {} when not selected, so the item keeps its quiet look. The
// mobile nav's CSS (.mobile-bottom-tab.active, .mobile-more-row.active) is
// the same treatment written as a class. tests/fix2-c-cream.test.js holds it.
export function activeMark(on, edge = "bottom") {
  if (!on) return {};
  const rule = edge === "left" ? "inset 3px 0 0 " : edge === "top" ? "inset 0 3px 0 " : "inset 0 -3px 0 ";
  return { background: T.bg2, color: T.ink, fontWeight: 700, boxShadow: rule + T.greenDk };
}

// interactive(onClick, {label}) — the ONE shared treatment for a card/row/stat
// that navigates somewhere (BUILD-12 "everything clickable" rule). Returns
// props that make a plain element a real, keyboard-activatable button: role,
// tabIndex, Enter/Space handling, a `.click-card` class (cursor + hover wash +
// visible focus ring, see GlobalStyles). Spread onto the element. Pass no
// onClick (or null) and it returns {} — so a non-interactive element stays
// non-interactive and doesn't look clickable.
export function interactive(onClick, opts = {}) {
  if (!onClick) return {};
  // `dark:true` for interactive DARK panels (goal card etc.) — the light mist
  // hover wash would clobber a dark gradient, so those get a lighter-pine
  // hover instead. Same focus ring either way. `row:true` for a list or table
  // row: a quiet cream wash, no lift. POLISH-3: the click and keyboard rules
  // (inner controls keep their own clicks, Cmd-click with an href) are
  // lib/rowOpen.js.
  const base = opts.dark ? "click-card-dark" : opts.row ? "click-row" : "click-card";
  return { ...rowOpenProps(onClick, opts), className: base + (opts.className ? " " + opts.className : "") };
}

// ── Helpers ────────────────────────────────────────────────────────────────
// Null-safe money formatters live in ../lib/money.js (JSX-free so the Node test
// suite can import them directly) — re-exported here so every existing
// `import { fmt, fmtFull } from "./shared"` keeps working. See BUILD-21 Part 2.
// NB: import (not a bare `export … from`) so fmt/fmtFull are also bound in THIS
// module's scope — shared.jsx itself calls fmt()/fmtFull() (GivingHistoryChart,
// buildContext). A re-export alone left them undefined here and crashed the
// donor profile with "Can't find variable: fmt" (the BUILD-21 fmt regression).
import { fmt, fmtFull, fmtTotal, fmtWhole, quietPhrase } from "../lib/money";
import { errorMessage } from "../lib/domainError";
import { rowOpenProps } from "../lib/rowOpen";
import { daysAgo, agoWords, agoLabel } from "../lib/orgToday";
import { usePeoplePicker, peopleCounts, pickPeople } from "../lib/people";
import { reopenAfterUpdate, isReopening, REOPENING_WORDS } from "../lib/chunkReload";   // FRESH-1 item 2
export { fmt, fmtFull, fmtTotal, fmtWhole, quietPhrase };
// FIX-14 Part 1 — a civil date ("2026-10-01") is counted on the ORG's calendar.
// `new Date("2026-10-02")` is UTC midnight, which is 8pm the day before in New
// York, so a meeting stored a day ahead read "(Today)" at 11pm.
// HONEST-15 item 5: an instant too, put on the org's calendar first (lib/orgToday.js daysAgo).
export const daysDiff = d => daysAgo(d) ?? NaN;
// BUILD-87 F.3.7 — A COLLEAGUE IS A FIRST NAME. "Admin User" on a row tells a
// prospect they are looking at a fixture; "Margaret Chen · Admin User" tells a
// real office that the software does not know who they are. Inside one org
// everybody is on first-name terms, so that is what a row prints. The stored
// full name is untouched — this is a rendering rule, not a data change.
export const firstNameOf = n => String(n || "").trim().split(/\s+/)[0] || "";
// TASKS-2 — a date-only value is a DAY: counted on the local calendar
// (lib/taskDue.js), never as UTC midnight minus now, which put every deadline
// a day early west of London for most of the day.
export const daysUntil = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d||"")) ? daysToDue(d) : Math.floor((new Date(d)-new Date())/86400000);

// ── Error boundary (BUILD-21 Part 2 — crash insurance) ──────────────────────
// No component render crash should ever black-screen the app. This catches a
// throw in its subtree, reports it to Sentry (already live in prod), and shows
// a graceful "reload this view / go Home" fallback instead of a blank page — in
// front of a live demo a caught view is survivable, a black screen is not.
// Wrapped app-level (whole shell) AND per major surface/tab (App.jsx), plus at
// the router root (main.jsx). `resetKey` clears a caught error when it changes
// (e.g. the user switches tabs), so navigating away recovers automatically.
function ErrorFallback({ label, onReload, onHome, onRetry }) {
  return (
    <div style={{ minHeight: 240, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ maxWidth: 440, textAlign: "center", background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "28px 26px", boxShadow: T.shadow }}>
        <div style={{ fontSize: 22, color: T.terracotta, fontFamily: "'DM Serif Display',serif", marginBottom: 6 }}>Something went wrong</div>
        <div style={{ fontSize: 13.5, color: T.ink3, lineHeight: 1.6, marginBottom: 18 }}>
          This view hit an unexpected error{label ? ` while loading ${label}` : ""}. Your data is safe. The issue has been reported. Try reloading, or head back Home.
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          {onRetry && <button onClick={onRetry} style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 10, padding: "9px 16px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Try again</button>}
          <button onClick={onReload} style={{ background: T.greenDk, border: "none", borderRadius: 10, padding: "9px 18px", color: T.white, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Reload</button>
          {onHome && <button onClick={onHome} style={{ background: T.gold, border: "none", borderRadius: 10, padding: "9px 18px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Go Home</button>}
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  // FRESH-1 item 2: a chunk gone with a deploy reopens the page once instead of crashing it.
  static getDerivedStateFromError(error) { return { error, reopening: reopenAfterUpdate(error) }; }
  componentDidCatch(error, info) {
    if (this.state.reopening || isReopening()) return;
    console.error(`[ErrorBoundary${this.props.label ? " · " + this.props.label : ""}]`, error, info);
    try { Sentry.captureException(error, { tags: { boundary: this.props.label || "app" }, extra: { componentStack: info?.componentStack } }); } catch (_) {}
  }
  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    if (this.state.error && this.state.reopening) return <div role="status" data-testid="steward-reopening-view" style={{ minHeight: 240, display: "flex", alignItems: "center", justifyContent: "center", color: T.ink, fontSize: 15, fontWeight: 600 }}>{REOPENING_WORDS}</div>;
    if (this.state.error) {
      const retry = () => this.setState({ error: null });
      if (this.props.fallback) return this.props.fallback(this.state.error, retry);
      return <ErrorFallback label={this.props.label} onRetry={retry} onReload={() => window.location.reload()} onHome={this.props.onHome} />;
    }
    return this.props.children;
  }
}
// Status colors — LOCKED to the five-color palette (BUILD-33 closed the
// blue/purple/amber pill backlog): green shades deliberately varied for
// adjacent statuses, gold = active attention, terracotta = needs attention,
// warm grey = closed/low. No library blue/purple/red/amber, ever.
export const SC = { major:T.greenDk,mid:T.greenMid,new:T.gold500,lapsed:T.gold600,converted:T.greenMid,active:T.greenMid,pending:T.gold600,prospecting:T.green500,closed:T.ink3,high:T.gold700,medium:T.gold600,low:T.ink3 };
export const askClaude = (system, user, onChunk) => streamAI(system, user, onChunk);

// ── Org Context Builder ────────────────────────────────────────────────────
// SCALE-2: the donor lines come from the server (/donors/counts and the top
// sixty by lifetime giving), not from a whole-org list held by the shell.
export async function loadContextPeople() {
  const [counts, top] = await Promise.all([peopleCounts(), pickPeople({ limit: 60 })]);
  return { total: counts?.total || 0, lapsed: counts?.lapsed || 0, top };
}
export function buildContext(data, people = { total: 0, lapsed: 0, top: [] }) {
  const rev = data.financials.revenue; const exp = data.financials.expenses;
  const ytdRev = rev.reduce((s,r)=>s+r.individual+r.grants+r.events+r.other,0);
  const ytdExp = exp.reduce((s,e)=>s+e.programs+e.admin+e.fundraising,0);
  return `ORGANIZATION: ${data.org.name}
MISSION: ${data.org.mission}
PROGRAMS: ${data.org.programs.join(", ")}

DONORS (${people.total} total, ${people.lapsed} lapsed${people.total>60?"; top 60 by lifetime giving shown":""}):
${people.top.slice(0,60).map(d=>`- ${d.name} [${d.status}]: ${fmtFull(d.total)} lifetime, last gift ${fmtFull(d.lastAmount)} ${agoWords(daysDiff(d.lastGift))}.${d.notes?" "+d.notes:""}`).join("\n")}

GRANTS:
${data.grants.map(g=>`- ${g.funder} / ${g.program}: ${fmtFull(g.amount)} [${g.status}] deadline ${g.deadline}. ${g.notes}`).join("\n")}

FINANCIALS: YTD Revenue ${fmtFull(ytdRev)} | YTD Expenses ${fmtFull(ytdExp)} | Net ${fmtFull(ytdRev-ytdExp)}
FUND BALANCES: ${data.financials.funds.map(f=>`${f.name}: ${fmtFull(f.balance)}${f.restricted?" (restricted)":""}`).join(", ")}

BOARD (${data.board.length} members): ${data.board.map(b=>`${b.name} (${b.role}, ${b.givingLevel})`).join(", ")}

OPEN TASKS: ${data.tasks.filter(t=>!t.done).map(t=>`[${t.priority}] ${t.title} due ${t.due}`).join("; ")}`;
}

// ── Stage config ───────────────────────────────────────────────────────────
// Stage colors are drawn only from the five approved brand colors (dark
// green shades, cream, gold, white, terracotta) — no blue/purple/amber/red.
// Deliberately alternates green shades with the two warm accents (gold,
// terracotta) rather than running all four greens in a row, so adjacent
// stages in the pipeline sequence stay visually distinct at a glance
// instead of reading as "two similar greens next to each other." lapsed
// keeps terracotta specifically to match the "needs attention" convention
// used everywhere else in the app (Dashboard queue rows, goal pace badge).
export const STAGES = [
  // Prospect deliberately isn't T.ink (#0f1a12) — that's the exact literal
  // background Donors.jsx's Kanban column headers already render on, which
  // would make Prospect's left-border accent invisible against its own
  // column. bgElevated is still a dark-green-family shade but visibly
  // lighter than that background.
  {id:"prospect",  label:"Prospect",  color:T.bgElevated, hint:"Identified, not yet engaged"},
  {id:"qualify",   label:"Qualify",   color:T.gold, hint:"Researching fit & capacity"},
  {id:"cultivate", label:"Cultivate", color:T.greenMid, hint:"Building relationship"},
  {id:"solicit",   label:"Solicit",   color:T.green, hint:"Ready for the ask"},
  {id:"steward",   label:"Ongoing care", color:T.greenDk, hint:"Deepen post-gift relationship"},   // POLISH-1: the product's own name was a stage
  {id:"lapsed",    label:"Lapsed",    color:T.gold600, hint:"Needs re-engagement"},   // FIX-2 C: overdue is brass, never red
];
// POLISH-1 — a phone number on a screen: formatted, and a tap dials it.
// IMPORT-5 (7d): a number marked wrong ("Incorrect number" in her notes) is
// kept as history, struck through, and never a link to dial or text.
export function Phone({ value, style, bad, badWhy }) {
  const href = phoneHref(value);
  const text = phoneDisplay(value);
  if (bad) return <span data-phone-bad="" title={badWhy || "Marked wrong. Steward will not dial or text it."} style={{ textDecoration: "line-through", ...style }}>{text}</span>;
  return href ? <a href={href} data-phone="" style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 3, ...style }}>{text}</a> : <span style={style}>{text}</span>;
}
// POLISH-1 — a stage's name on a screen, from STAGES: never its stored key.
export const stageName = k => (STAGES.find(x => x.id === k) || {}).label || (k ? String(k).charAt(0).toUpperCase() + String(k).slice(1) : "");
export const STAGE_THRESH = {prospect:[60,120],qualify:[14,30],cultivate:[30,60],solicit:[7,14],steward:[30,90],lapsed:[90,180]};
// BUILD-88a A.4 — the voice guard reaches these: no em dashes in a rendered
// sentence. A dash is a pause somebody typed; Steward's own copy uses a full
// stop, which is what the sentence meant.
export const STAGE_ACTION = {
  prospect:"Research capacity. Find a warm introduction.",
  qualify: "Schedule a discovery call or coffee",
  cultivate:"Share an impact story or invite to a program visit",
  solicit: "Book a gift conversation and make the ask",
  steward: "Send personalized impact update or thank you",
  lapsed:  "Personal outreach. Acknowledge the lapse and invite them back.",
};
export const TIER_COLOR = {Micro:T.ink3,Small:T.green500,Mid:T.greenMid,Major:T.greenDk,Principal:T.gold600};

// ── Score helpers ──────────────────────────────────────────────────────────
// LIST-6 item 1: donorScore() and donorScoreParts() are gone. Giving strength is the stored score
// (donor_scores.generosity, engagement.js), read from the row; its words are shared/givingStrength.js.

export function moveUrgency(d) {
  const lastContact=d.lastTouchpoint||d.lastGift;
  const days=lastContact?daysDiff(lastContact):999;
  const [warn,crit]=STAGE_THRESH[d.stage||"cultivate"]||[30,60];
  const level=days>crit?"critical":days>warn?"due":"ok";
  // FIX-2 finding 11 — an overdue contact is brass, not red (red is only for a
  // destructive confirm).
  const urgencyColor={critical:T.gold700,due:T.gold600,ok:T.greenMid}[level];
  const contactTextColor=days>365?T.terracotta:days>180?T.gold600:T.ink3;
  return{days,level,urgencyColor,contactTextColor};
}

// ── GTM-1a 0 — ONE ANSWER TO "WHEN DID ANYONE LAST SPEAK TO THEM?" ─────────
// The Last contact tile reads the server's `donor-contact-gap` figure: whole
// days to the most recent LOGGED CONVERSATION, and a gift on its own is not
// one. `moveUrgency` answers a different question — is this donor late for
// their stage? — and to answer it, it falls back to the last GIFT date and
// then to a flat 999. Those are fine for a colour. They are not the figure.
//
// They were being read as the figure. The prompt behind the next move was
// built from `moveUrgency(donor).days`, so a donor with a gift in May and no
// conversation ever logged got a tile saying "Never contacted." and a
// suggestion saying "it has been over four months since the last
// conversation" — the same record, two contradictory readings, on one screen.
//
// This is the one place that turns the tile's figure into words. A caller
// that has no figures loaded (the list, before the profile fetch) gets
// `known:false` and must say it does not know, never a number.
export function contactGap(d) {
  const f = d && d.figures && d.figures.contact;
  if (!f) return { known: false, days: null, phrase: "not known here" };
  // value null + a blank sentence IS the answer: nobody has logged one.
  if (f.value === null || f.value === undefined)
    return { known: true, days: null, everContacted: false,
             phrase: "never: no conversation has ever been logged with this person" };
  const days = Number(f.value);
  return { known: true, days, everContacted: true,
           phrase: agoWords(days) };
}

// ── Global styles ──────────────────────────────────────────────────────────
export function GlobalStyles() {
  return <style>{`
    html,body{margin:0;padding:0;overflow-x:hidden;overflow-x:clip;max-width:100vw;background:${T.bg};-webkit-font-smoothing:antialiased;overscroll-behavior:none;}
    *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
    body{font-family:'DM Sans',system-ui,sans-serif;color:${T.ink};}
    h1,h2,h3{font-family:'DM Serif Display',Georgia,serif;letter-spacing:-0.02em;}
    /* FIX-60 + SWEEP-6 · EVERY LABEL IN SENTENCE CASE. No label, column
       head, badge, tile or section title sets text-transform (FIX-60 took
       the inline uppercase out), and the app root wears .no-caps (SWEEP-6),
       which undoes any that comes back. .eyebrow is the small group label over
       the rail's lists and the search's result groups: small and bold, not
       capitals, since SWEEP-6 put the rail's group names in sentence case. */
    .eyebrow{font-size:10.5px;font-weight:800;letter-spacing:.01em;line-height:1.3;}
    .no-caps [style*="text-transform: uppercase"],.no-caps th{text-transform:none!important;letter-spacing:.01em!important;}
    /* ── FIX-8 Part A · THE STRAY BRASS BAR WAS A SCROLLBAR ────────────────
       The thumb was painted gold500, the brand's brass, so on a Mac set to
       "Show scroll bars: Always" every region that overflowed by a rounding
       pixel drew a brass bar. It read as a design element nobody could
       explain: at the right end of the Fundraising, Volunteers and Finance
       tab strips, down the donor profile, and above the Fundraising tabs.
       Brass is one of the four colors and it MEANS something (overdue, needs
       a look). Spending it on chrome is what made those bars unreadable.
       A scrollbar is now a quiet warm grey, and wide enough to grab. */
    ::-webkit-scrollbar{width:9px;height:9px;}
    ::-webkit-scrollbar-track{background:transparent;}
    ::-webkit-scrollbar-thumb{background:${T.bg3};border-radius:99px;border:2px solid transparent;background-clip:padding-box;}
    ::-webkit-scrollbar-thumb:hover{background:${T.ink3};background-clip:padding-box;}
    *{scrollbar-width:thin;scrollbar-color:${T.bg3} transparent;}
    /* FIX-8 Part B.4, a figure says it opens when somebody reaches for it. */
    .figure-inline{text-decoration:none;}
    .figure-inline:hover,.figure-inline:focus-visible{text-decoration:underline;text-decoration-style:dotted;text-decoration-color:${T.ink3};text-underline-offset:4px;text-decoration-thickness:2px;}
    ::selection{background:${T.greenDk}22;color:${T.ink};}
    input,textarea,select{background:${T.gold50};border:1.5px solid ${T.bg3};border-radius:8px;color:${T.ink};transition:border-color 0.15s,box-shadow 0.15s;}
    input:focus,textarea:focus,select:focus{border-color:${T.greenDk}!important;box-shadow:0 0 0 3px rgba(13,92,58,0.12)!important;outline:none!important;}
    button{transition:all 0.15s ease;touch-action:manipulation;}
    button:not(:disabled):active{transform:scale(0.97);}
    .app-header{padding-top:env(safe-area-inset-top,0px);user-select:none;}
    .app-sidebar{user-select:none;}
    /* FIX-6 item 6 - A TAKEOVER IS PAGE CONTENT, NOT AN OVERLAY OVER THE NAV.
       .fullscreen-takeover is position:fixed with z-index 200 and the sidebar
       is z-index 120, so left:0 put the donor profile and the grant profile on
       top of the whole sidebar: you could see every nav item through the
       gutter and click none of them. It starts where the content starts now,
       and follows the sidebar when it collapses.
       (No backticks in here: this block is inside a template literal and one
       backtick ends the string. It did, and 'takeover' became an identifier.) */
    .fullscreen-takeover{left:var(--sidebar-w,0px)!important;}
    /* PROFILE-2 Part 1 - A PAGE THAT FILLS THE CONTENT AREA IS STILL A PAGE.
       The donor profile and the event page were position:fixed panels with
       overflow hidden and their own scroll boxes, so the wheel did nothing
       over most of the screen. They sit in the content area now, edge to edge
       (the margins undo .app-content's padding), and the window scrolls. */
    .page-takeover{margin:-20px calc(-1 * var(--page-r,32px)) -28px -32px;min-height:calc(100vh - 52px);}
    /* FIX-72 item 6 - THE PAGE RESERVES ATLAS'S CORNER (docs/decisions/design-system.md): above 768 the right
       margin holds the button, and an edge-to-edge page pads itself by --atlas-pad. An editor over the whole
       screen hides the button: the rail still has Atlas. */
    @media (min-width:769px){
      .app-main[data-atlas]{--page-r:64px;--atlas-pad:40px;}
      .page-takeover{padding-right:var(--atlas-pad,0px);}
      .takeover-band{box-shadow:var(--atlas-pad,0px) 0 0 0 var(--band,transparent);}
      body:has(.fullscreen-takeover) .tell-fab{display:none;}
    }
    /* FIX-72 item 6 - the whole rail fits a laptop's height: its last item was
       cut in half by the pinned footer at 1440x900 and 1280x800. */
    @media (max-height:960px){
      .app-sidebar .side-nav-btn,.app-sidebar button{padding-top:6px!important;padding-bottom:6px!important;}
      #app-sidebar-nav{padding-top:8px!important;padding-bottom:6px!important;}
      #app-sidebar-nav .eyebrow{padding-top:9px!important;padding-bottom:3px!important;}
    }
    @media (max-height:860px){
      .app-sidebar .side-nav-btn,.app-sidebar button{padding-top:5px!important;padding-bottom:5px!important;font-size:13.5px!important;}
      #app-sidebar-nav{padding-top:4px!important;padding-bottom:4px!important;gap:0!important;}
      #app-sidebar-nav .eyebrow{padding-top:6px!important;padding-bottom:1px!important;}
    }
    @media (max-width:1365px){.dp2-body{--rail-w:320px;}}
    /* PROFILE-3 - THE PROFILE'S COLUMNS SCROLL ON THEIR OWN (above 768).
       The frame fills the window under the top bar (--dp-h, measured by
       profile/columns.js) and the page never scrolls; the main column and the
       rail are each a scroll box, and (PROFILE-4) only the tab row is pinned at
       the top of the main column. Every other page scrolls as one page. */
    @media (min-width:769px){
      .dp3-frame{height:var(--dp-h,calc(100vh - 52px));min-height:0!important;overflow:hidden;}
      .dp3-frame .donor-profile-body{height:100%;min-height:0;}
      .dp3-main,.dp3-rail{height:100%;min-height:0!important;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}
      .dp3-rail{scrollbar-width:thin;scrollbar-color:rgba(240,237,230,0.28) transparent;}
      .dp3-main{scrollbar-width:thin;}
      .dp3-main:focus-visible,.dp3-rail:focus-visible{outline:2px solid ${T.gold500};outline-offset:-2px;}
    }
    @media (min-width:769px){.dp4-panes{min-height:calc(var(--dp-h,calc(100vh - 52px)) - 40px);}}
    .dp4-cell:last-child{border-right:0!important;margin-right:0!important;padding-right:0!important;}
    /* PROFILE-3: inside a rail card the rail's text is ink (profile/ProfileRail RAIL). */
    .dp3-rail-card{--rail-text:${T.ink};--rail-dim:rgba(15,26,18,0.6);--rail-panel:${T.bg};--rail-line:${T.bg3};--rail-strong:${T.ink};}
    /* the header's quiet actions say their word when the header has room */
    .dp3-head{container-type:inline-size;container-name:dphead;}
    @container dphead (max-width:820px){.dph-act-label{display:none;}.dph-act{padding:0!important;width:36px;justify-content:center;}}
    .app-topbar{user-select:none;}
    /* POLISH-2 - A PLACEHOLDER LOOKS LIKE ONE. "She asked for the impact
       report." in the log-a-call box read as a note already written. Every
       placeholder is the secondary ink, lighter and in italic, so an empty box
       never looks filled in. */
    input[type="search"]::-webkit-search-cancel-button{filter:grayscale(1) brightness(0.6);}
    input::placeholder,textarea::placeholder{color:${T.ink3};opacity:0.72;font-style:italic;}
    .topbar-search::placeholder{color:rgba(240,237,230,0.7);}
    .topbar-search:focus{border-color:${T.gold500}!important;box-shadow:0 0 0 3px rgba(201,168,76,0.14)!important;}
    .side-nav-btn:not([aria-current]):hover{color:${T.inkInverse}!important;}
    .mobile-bottom-bar,.mobile-more-drawer{user-select:none;}
    @keyframes sp{to{transform:rotate(360deg)}}
    @keyframes fadeIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
    @keyframes slideUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
    @keyframes slideIn{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:translateX(0)}}
    @keyframes slideup{from{opacity:0;transform:translateY(100%)}to{opacity:1;transform:translateY(0)}}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.4}}
    @keyframes goldRise{from{opacity:0;transform:translateY(8px) scale(0.985)}to{opacity:1;transform:translateY(0) scale(1)}}
    @keyframes goldSheen{0%{background-position:-200% 0}100%{background-position:200% 0}}
    .gold-moment{animation:goldRise 0.5s cubic-bezier(0.2,0.8,0.3,1) backwards;}
    .gold-moment .gold-moment-bar{background:linear-gradient(100deg,${T.gold500} 40%,${T.gold300} 50%,${T.gold500} 60%);background-size:200% 100%;animation:goldSheen 1.8s ease-out 0.4s 1;}
    @media (prefers-reduced-motion: reduce){.gold-moment,.gold-moment .gold-moment-bar{animation:none;}}

    /* BUILD-94 FIRST RUN, the gold moment at full-screen scale. The SAME
       gesture (a rise and one sheen), nothing new: no confetti, no second
       palette, and every movement off under prefers-reduced-motion while the
       greeting itself still reads. */
    @keyframes frIn{from{opacity:0}to{opacity:1}}
    @keyframes frOut{from{opacity:1}to{opacity:0}}
    @keyframes frRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
    /* The herd runs left to right, because the horse faces right. Each one is
       off-screen at both ends of its own travel, so nobody appears or vanishes
       mid-screen. */
    @keyframes frCross{from{transform:translateX(-340px)}to{transform:translateX(calc(100vw + 340px))}}
    .fr-welcome{animation:frIn 0.45s ease-out backwards;}
    .fr-welcome.fr-leaving{animation:frOut 0.4s ease-in forwards;}
    .fr-welcome .fr-eyebrow{animation:frRise 0.6s cubic-bezier(0.2,0.8,0.3,1) 0.15s backwards;}
    .fr-welcome .fr-title{animation:frRise 0.7s cubic-bezier(0.2,0.8,0.3,1) 0.25s backwards;}
    .fr-welcome .fr-rule{animation:frRise 0.6s cubic-bezier(0.2,0.8,0.3,1) 0.45s backwards;}
    .fr-welcome .fr-line{animation:frRise 0.7s cubic-bezier(0.2,0.8,0.3,1) 0.55s backwards;}
    .fr-welcome .fr-words{animation:frRise 0.7s cubic-bezier(0.2,0.8,0.3,1) 0.7s backwards;}
    .fr-welcome .fr-sub{animation:frRise 0.7s cubic-bezier(0.2,0.8,0.3,1) 0.85s backwards;}
    .fr-welcome .fr-card button{animation:frRise 0.7s cubic-bezier(0.2,0.8,0.3,1) 1s backwards;}
    /* LINEAR, and looping. Anything eased reads as a horse slowing down in the
       middle of the screen, which no horse does. */
    .fr-welcome .fr-horse{animation-name:frCross;animation-timing-function:linear;
      animation-iteration-count:infinite;will-change:transform;}
    @media (max-width:640px){
      .fr-welcome .fr-title{font-size:38px!important;}
      .fr-welcome .fr-line{font-size:17px!important;}
    }
    @media (prefers-reduced-motion: reduce){
      .fr-welcome,.fr-welcome.fr-leaving,.fr-welcome .fr-eyebrow,.fr-welcome .fr-title,
      .fr-welcome .fr-rule,.fr-welcome .fr-line,.fr-welcome .fr-words,.fr-welcome .fr-sub,
      .fr-welcome .fr-card button,.fr-welcome .fr-horse{animation:none;}
      /* The herd still stands there; it simply does not run. */
      .fr-welcome .fr-horse:nth-child(2){transform:translateX(12vw);}
      .fr-welcome .fr-horse:nth-child(3){transform:translateX(34vw);}
      .fr-welcome .fr-horse:nth-child(4){transform:translateX(58vw);}
      .fr-welcome .fr-horse:nth-child(5){transform:translateX(78vw);}
      .fr-welcome .fr-horse:nth-child(6){transform:translateX(22vw);}
      .fr-welcome .fr-horse:nth-child(7){transform:translateX(66vw);}
      .fr-welcome .fr-horse:nth-child(8){transform:translateX(44vw);}
    }
    }
    /* BUILD-87 F.1, animation-fill-mode is "backwards", NOT "both". Every one
       of these animations ends on the identity transform, so "both" retained a
       transform of translateY(0) forever, and an element with any transform
       other than none is a CONTAINING BLOCK for every position:fixed
       descendant. That is how the Edit-campaign dialog ended up drawn at the
       middle of a tall page under a backdrop that covered only part of it
       (BUILD-22 found this; two components had worked around it locally).
       "backwards" holds the from-keyframe before the animation starts, which is
       the only part that was ever needed, and reverts to the element's own
       style afterwards. Visually identical; structurally inert.
       The Modal shell portals to document.body anyway, this is the belt to
       that pair of braces, so the next component to grow a transform cannot
       break dialogs for everybody. */
    .fade-in{animation:fadeIn 0.2s ease-out backwards;}
    .slide-in{animation:slideIn 0.18s ease-out backwards;}
    .slide-up{animation:slideup 0.25s ease backwards;}
    .modal-anim{animation:slideUp 0.2s ease-out backwards;}
    .card-click{transition:transform 0.15s ease,box-shadow 0.15s ease,border-color 0.15s;}
    .card-click:hover{box-shadow:0 4px 24px rgba(10,10,10,0.12)!important;transform:translateY(-1px);border-color:${T.greenDk}!important;}
    /* BUILD-12 shared interactive treatment, see interactive() in shared.jsx.
       Any aggregate/entity that navigates gets this: pointer, a warm green
       hover wash + gold accent, and a visible keyboard focus ring. */
    .click-card{cursor:pointer;transition:background 0.14s ease,box-shadow 0.15s ease,border-color 0.15s ease,transform 0.14s ease;outline:none;}
    .click-card:hover{background:${T.green100}!important;border-color:${T.gold500}!important;box-shadow:0 4px 20px rgba(10,10,10,0.10)!important;transform:translateY(-1px);}
    .click-card:focus-visible{box-shadow:0 0 0 3px rgba(201,168,76,0.45)!important;border-color:${T.gold500}!important;}
    /* Dark interactive panels (goal card): NO background change, the inline
       pine gradient must survive, just a gold edge + lift on hover, same
       gold focus ring. Deliberately does not carry the .click-card class so
       the light mist wash can never clobber the gradient. */
    /* POLISH-3: a list or table row that opens something. */
    .click-row{cursor:pointer;transition:background 0.12s ease;outline:none;}
    .click-row:hover{background:${T.bg}!important;}
    .click-row-focus{outline:none;}
    .click-row-focus:focus-visible{box-shadow:inset 0 0 0 2px rgba(201,168,76,0.6)!important;}
    .click-row:focus-visible{box-shadow:inset 0 0 0 2px rgba(201,168,76,0.6)!important;}
    .click-card-dark{cursor:pointer;transition:box-shadow 0.15s ease,border-color 0.15s ease,transform 0.14s ease;outline:none;}
    .click-card-dark:hover{border-color:${T.gold500}!important;box-shadow:0 6px 26px rgba(0,0,0,0.28)!important;transform:translateY(-1px);}
    .click-card-dark:focus-visible{box-shadow:0 0 0 3px rgba(201,168,76,0.5)!important;border-color:${T.gold500}!important;}
    /* gold wash behind an active section tab (added by SectionTabs) */
    .dash-row:hover{background:${T.bg}!important;box-shadow:inset 2px 0 0 ${T.greenDk};}
    /* D-1 (BUILD-45): "Needs your attention" row main is a real link. Hover
       affordance so it reads as clickable, not broken, cream-alt wash + the
       donor name underlines. Color change only, so no transition is needed
       under prefers-reduced-motion. Brass focus ring for keyboard. */
    /* BUILD-87 F.3.3, the row's record is there when you want it and silent
       when you do not. opacity (not display) so the row never changes height;
       focus-within so a keyboard reaches it; and always-on where there is no
       hover, because a phone cannot ask for it. */
    .attn-meta{opacity:0;transition:opacity 0.12s ease;}
    .attn-row:hover .attn-meta,.attn-row:focus-within .attn-meta{opacity:1;}
    @media (hover:none),(pointer:coarse){.attn-meta{opacity:1;}}
    @media (prefers-reduced-motion:reduce){.attn-meta{transition:none;}}
    .attn-row-main{cursor:default;}
    a.attn-row-main{cursor:pointer;}
    .attn-row:hover{background:${T.ground};}
    .attn-row[data-railsel="1"]{background:${T.ground};}
    a.attn-row-main:hover .attn-donor-name{text-decoration:underline;}
    a.attn-row-main:focus-visible,
    .fr-welcome .fr-card button:focus-visible{outline:2px solid ${T.gold500};outline-offset:-2px;border-radius:2px;}
    /* Touch: each of the row's two targets clears the 44px minimum, and a tap
       on one never fires the other (they're siblings, not nested). */
    .attn-row-main{min-height:44px;}
    .attn-row-action{min-height:44px;}
    /* ── BUILD-89, HOME IS ONE PANEL ──────────────────────────────────────
       White panel on the light ground, the work on the left and the rail on
       the right with ONE hairline between them. Below 1100 it stacks and the
       rail goes FIRST (order:-1), three numbers are the right thing to meet
       on a phone, and the work follows. minmax/min-width:0 everywhere: a long
       donor name in a flex child otherwise refuses to shrink. */
    /* FIX-3 A (finding 1), the two columns are the panel's TOP (the Thread
       beside the rail); every section after the Thread runs the full width of
       the panel in .home-shell-lower, so the rail never stands as a tall blank
       column beside the lower half. */
    .home-shell{background:${T.white};border:1px solid ${T.bg2};border-radius:16px;display:flex;flex-direction:column;overflow:hidden;}
    .home-shell-top{display:flex;flex-direction:column;min-width:0;}
    .home-shell-main{min-width:0;padding:40px;display:flex;flex-direction:column;}
    .home-shell-lower{min-width:0;padding:0 40px 40px;display:flex;flex-direction:column;border-top:1px solid ${T.bg2};}
    .home-rail{min-width:0;padding:32px;border-top:1px solid ${T.bg2};order:-1;}
    /* HOME-TIDY 2, the header leads on every width: above the stacked panel
       on a phone, at the top of the work column beside the rail on a wide one. */
    .home-head-narrow{padding:28px 24px 8px;display:flex;flex-direction:column;gap:20px;}
    .home-head-wide{display:flex;flex-direction:column;gap:22px;margin-bottom:6px;}
    @media (min-width:1100px){
      .home-shell-top{flex-direction:row;align-items:stretch;}
      .home-shell-main{flex:1;}
      .home-rail{order:0;width:340px;flex-shrink:0;border-top:none;border-left:1px solid ${T.bg2};}
      /* HOME-4, the rail stays in view while the deck and the page scroll, so
         its column is never a blank one. The column keeps its hairline full
         height; what is in it sticks under the 52px top bar. The panel clips
         rather than hides its overflow, which would stop the stick. */
      .home-shell{overflow:clip;}
      .home-rail-inner{position:sticky;top:68px;}

    }
    /* A row in the rail is pressable and says so quietly. */
    .home-rail-row{cursor:pointer;transition:background 0.12s ease;}
    .home-rail-row+.home-rail-row{border-top:1px solid ${T.bg2};}
    .home-rail-row:hover,.home-rail-row:focus-visible{background:${T.ground};}
    @media (prefers-reduced-motion:reduce){.home-rail-row{transition:none;}}
    /* A section inside the panel is separated by air and a rule, never by a
       second border, the panel already drew one. */
    .home-block{margin-top:28px;}
    .home-block+.home-block{border-top:1px solid ${T.bg2};padding-top:28px;}
    /* FIX (2026-09-18), the row is Drift's shape now: a face, a sentence that
       WRAPS, one fact on the right. A fixed 64px is what forced the sentence
       into one truncated line in the first place, so the height is the
       content's and the minimum is the touch target. */
    .attn-row{min-height:64px;box-sizing:border-box;}
    .rpt-row-click:hover td{background:${T.bg};}
    .dash-action:hover{background:${T.bg}!important;border-color:${T.greenDk}!important;transform:translateY(-1px);}

    /* ── Mobile bottom nav (hidden on desktop) ─────────────────────────── */
    .tell-fab{position:fixed;right:8px;bottom:24px;z-index:240;width:48px;height:48px;border-radius:14px;border:1px solid ${T.greenDk};background:${T.greenDk};color:${T.white};display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 6px 18px rgba(15,26,18,.25);}
    .tell-fab:focus-visible{outline:3px solid ${T.gold500||"#C9A84C"};outline-offset:2px;}
    @media(max-width:768px){.tell-fab{width:56px;height:56px;bottom:calc(76px + env(safe-area-inset-bottom,0px));right:16px;}}
    /* POLISH-4: the Directory's selects fold behind Filters on a phone; the view tabs scroll, never break a word */
    .dir-filters-toggle{display:none;}
    @media(max-width:640px){.dir-filters-toggle{display:inline-block;}.dir-filters:not(.open){display:none !important;}.donors-view-toggle{overflow-x:auto;max-width:100%;}}
    /* POLISH-4: a row whose action sits at the right edge keeps clear of the floating button on a phone */
    @media(max-width:768px){.fab-clear{padding-right:48px !important;}}
    @media print{.tell-fab{display:none;}}
    .mobile-bottom-bar{display:none;position:fixed;bottom:0;left:0;right:0;z-index:150;background:${T.white};border-top:1px solid ${T.bg2};box-shadow:0 -4px 20px rgba(15,26,18,.06);padding-bottom:env(safe-area-inset-bottom,0px);}
    /* FIX-9 Part E, TITLE CASE. The bar shouted HOME DONORS GRANTS SETTINGS
       MORE in uppercase while every other label in the product is sentence
       case, and it is the first thing anybody sees on a phone. */
    .mobile-bottom-tab{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:transparent;border:none;cursor:pointer;padding:8px 4px;color:${T.ink3};font-family:'DM Sans',system-ui,sans-serif;font-size:10px;font-weight:600;letter-spacing:.01em;min-height:60px;transition:color .15s;}
    .mobile-bottom-tab .mob-icon{font-size:18px;line-height:1.2;margin-bottom:1px;display:block;}
    /* FIX-2 C, the light active treatment (activeMark's, in CSS): cream's
       shade, ink, 700, a 3px emerald rule on the edge that meets the page. */
    .mobile-bottom-tab.active{background:${T.bg2};color:${T.ink};font-weight:700;box-shadow:inset 0 3px 0 ${T.greenDk};}
    .mobile-more-overlay{display:none;position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.6);align-items:flex-end;}
    .mobile-more-drawer{background:${T.white};border-radius:20px 20px 0 0;width:100%;padding-bottom:env(safe-area-inset-bottom,0px);overflow:hidden;}
    .mobile-more-handle{width:36px;height:4px;border-radius:2px;background:${T.bg3};margin:12px auto 4px;}
    .mobile-more-row{display:flex;align-items:center;gap:16px;width:100%;background:transparent;border:none;border-bottom:1px solid ${T.bg2};padding:16px 24px;color:${T.ink};font-family:'DM Sans',system-ui,sans-serif;font-size:16px;font-weight:500;cursor:pointer;text-align:left;}
    .mobile-more-row .mob-icon{font-size:20px;width:28px;text-align:center;flex-shrink:0;}
    .mobile-more-row.active{background:${T.bg2};color:${T.ink};font-weight:700;box-shadow:inset 3px 0 0 ${T.greenDk};}
    .mobile-more-signout{display:flex;align-items:center;gap:16px;width:100%;background:transparent;border:none;padding:16px 24px;color:${T.ink3};font-family:'DM Sans',system-ui,sans-serif;font-size:16px;font-weight:400;cursor:pointer;text-align:left;}
    .dir-stage-mobile{display:none;}
    /* BUILD-41 mobile donor rows + Select toggle, desktop never shows them */
    .dir-row-mobile{display:none;}
    .dir-select-toggle{display:none;}

    /* Directory: Assign button reveals on row hover/focus instead of sitting
       visible on every row at all times, same click target, just quieter
       when you're not looking at that row. Keyboard/focus-within keeps it
       reachable without a mouse. */
    .dir-assign-btn{opacity:0;transition:opacity 0.12s;}
    .dir-donor-row:hover .dir-assign-btn,.dir-donor-row:focus-within .dir-assign-btn{opacity:1;}

    /* Timeline/activity delete: hover-reveal like .dir-assign-btn (always
       visible on mobile, see the media block below, since there's no hover) */
    .tp-del-btn{opacity:0;transition:opacity 0.12s;}
    .tp-row:hover .tp-del-btn,.tp-row:focus-within .tp-del-btn{opacity:1;}

    @media(max-width:768px){
      /* No hover on touch, delete icon stays visible (small target, guarded
         by the confirm dialog) */
      .tp-del-btn{opacity:1!important;}

      /* SWEEP-6: a finger needs 44px. Every tab strip (SectionTabs and the
         Fundraising and Finance part rows) reaches it on a phone, and the
         phone header's controls are 44 square. Small inline icons (a figure's
         "?", a profile chip) are left as drawn; docs/defects.md has them. */
      .app-header button,.app-header a,[role=tab],[data-fr-part],[data-fr-section],[data-fin-part],[data-fin-section]{min-height:44px!important;}
      .app-header button,.app-header a{min-width:44px!important;}

      /* Root overflow kill, nothing bleeds past viewport */
      .app-root{overflow-x:hidden!important;max-width:100vw!important;}
      .app-content{padding:20px 16px calc(144px + env(safe-area-inset-bottom,0px)) 16px!important;max-width:100%!important;overflow-x:hidden!important;}

      /* Navigation, desktop sidebar + top bar hidden, mobile header restored */
      .app-sidebar{display:none!important;}
      .app-topbar{display:none!important;}
      .app-main{margin-left:0!important;margin-top:0!important;}
      .app-header{display:flex!important;}
      /* Full-screen takeovers cover the whole screen on mobile (no fixed bar
         to sit under but the staging strip), reset the desktop top:52 offset. */
      .fullscreen-takeover{top:var(--steward-strip-h,0px)!important;left:0!important;}
      /* FIX-26: the campaign builder's three columns (settings, editor, the
         email) were squeezed side by side at 390. They stack, full width, and
         the body scrolls as one page; the header wraps its buttons. */
      .cb-body{flex-direction:column!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch;}
      .cb-body>.cb-col{width:100%!important;flex:none!important;overflow:visible!important;border-left:none!important;border-right:none!important;border-bottom:1px solid ${T.bg3};box-sizing:border-box;}
      .cb-head{flex-wrap:wrap!important;gap:8px!important;padding:10px 16px!important;}
      .app-signout{display:none!important;}
      .mobile-bottom-bar{display:flex!important;}
      .mobile-more-overlay{display:flex!important;}

      /* Home screen: queue stacks full-width, funnel/grant-tile column moves
         below it (DOM order: queue+briefing first, funnel+grant-tile second) */
      .dash-main-grid{grid-template-columns:1fr!important;}
      .dash-main-grid>div{min-width:0!important;width:100%!important;}
      /* BUILD-16 command-center headers stack 2-up on phones */
      .dash-cmd-grid{grid-template-columns:1fr 1fr!important;}
      /* Dashboard mobile comprehensive */
      .dash-root{font-size:14px!important;}
      .dash-bleed{margin:-20px -16px calc(-144px - env(safe-area-inset-bottom,0px)) -16px!important;padding:16px 16px calc(144px + env(safe-area-inset-bottom,0px)) 16px!important;}
      .dash-cpad{padding:16px!important;}
      /* BUILD-89, the panel's own padding on a phone. */
      .home-shell{border-radius:12px!important;}
      .home-shell-main{padding:20px!important;}
      .home-shell-lower{padding:0 20px 20px!important;}
      /* FIX-3 A, inside the panel a section header has no side padding of its
         own (cPad is 0 there); the phone's 16px card padding put every Home
         heading 16px right of the rows it labels. */
      .home-shell .dash-cpad{padding-left:0!important;padding-right:0!important;padding-top:0!important;}
      .home-rail{padding:20px!important;}
      .home-rail-date{display:none!important;}
      /* BUILD-88d, a card header is a title and a link, and at 390px they run
         into each other on one line ("20 thank-yous ready.Teach Steward your
         voice"). They wrap, with a gap, on a phone. Seen in the walk's own
         capture, not in an assertion. */
      .dash-cpad{flex-wrap:wrap!important;gap:8px!important;}
      /* BUILD-87 F.3, 32px of card padding is a desktop measure; at 390px it
         would leave a donor's name about 300px to live in. */
      /* BUILD-89, the panel supplies the horizontal padding on a phone. */
      .attn-row{padding:12px 0!important;}
      .attn-band{padding:18px 0 6px 13px!important;}
      /* …and the row's THREE regions cannot share one line on a phone. Found
         by looking at the walk's 390px capture, not by an assertion: name,
         next step and buttons all collided and the Dismiss button ran off the
         right edge. They stack, the next step goes left-aligned under the
         name, and the buttons take the row below it. */
      .attn-row{flex-wrap:wrap!important;}
      .attn-row .attn-row-main{flex:1 1 100%!important;}
      /* FIX-1 walk, on Home the "how late" badge sits INSIDE the row's link,
         beside the name, so its 100% basis crushed the text to one word a
         line. The link wraps, and the badge takes its own line under the
         text, indented past the face (38px mark + 14px gap). */
      .attn-row .attn-row-main{flex-wrap:wrap!important;}
      .attn-row .attn-row-main>.attn-row-next{padding-left:52px!important;}
      /* …and the Thread header's toggle, count and "Plan a follow-up" wrap
         rather than running the button off the right edge. */
      .thread-hdr-tools{flex-wrap:wrap!important;flex-shrink:1!important;}
      .attn-row .attn-clause{flex-wrap:wrap!important;}
      .attn-row .attn-meta{flex-basis:100%!important;white-space:normal!important;}
      .attn-row .attn-row-next{flex:1 1 100%!important;text-align:left!important;margin-top:6px!important;}
      .attn-row .attn-row-next>div{max-width:100%!important;}
      .attn-row .attn-row-actions{flex:1 1 100%!important;margin-top:10px!important;}
      .attn-row .attn-row-action{flex:1!important;}
      /* A 40px headline at 24ch overflows a 390px screen. The measure is the
         point, not the size. */
      .home-note{font-size:26px!important;margin-bottom:20px!important;}
      /* the rail's numbers step down with everything else on a phone */
      .home-rail-n{font-size:32px!important;}
      .attn-row{min-height:0!important;}
      .dash-briefing-body{padding:12px 14px!important;}
      .dash-briefing-hdr{flex-wrap:wrap!important;align-items:flex-start!important;gap:8px!important;}
      .dash-briefing-hdr>div:last-child{align-self:flex-start!important;}
      /* Goal banner: keep full-width and prominent */
      .dash-goal-banner{padding:16px 18px!important;}
      /* Queue rows: keep avatar+name+reason on one line, force the action
         button onto its own full-width line below (flex-basis:100% forces
         a wrap point in a flex-wrap row) instead of squeezing the text. */
      .dash-queue-row{flex-wrap:wrap!important;padding:12px 14px!important;}
      .dash-queue-action{flex-basis:100%!important;margin-top:10px!important;padding:10px!important;text-align:center!important;}

      /* Donors toolbar */
      .donors-toolbar{flex-direction:column!important;align-items:stretch!important;gap:8px!important;}
      .donors-search{flex:none!important;min-width:unset!important;width:100%!important;}
      .donors-view-toggle{width:100%!important;}
      .donors-view-toggle button{flex:1!important;justify-content:center!important;}

      /* Kanban: contained horizontal scroll only, page never scrolls horiz */
      .donor-kanban-wrap{display:flex!important;flex-direction:row!important;overflow-x:auto!important;overflow-y:visible!important;-webkit-overflow-scrolling:touch!important;scroll-snap-type:x mandatory!important;align-items:flex-start!important;min-height:auto!important;padding-bottom:12px!important;gap:10px!important;width:100%!important;}
      .kanban-col{min-width:268px!important;width:268px!important;max-width:268px!important;flex-shrink:0!important;scroll-snap-align:start!important;}

      /* Donor profile: single column with ONE scroller (BUILD-41). The left
         column used to keep its own overflowY:auto inside the stacked grid,
         so it height-capped and SLICED the Giving History card mid-render
         with the dark rail starting straight through it. The body is now the
         only scroll container; both columns grow to their content. */
      .page-takeover,.fade-in.page-takeover{margin:-20px -16px 0 -16px!important;min-height:0!important;max-width:none!important;}
      .donor-profile-body{grid-template-columns:1fr!important;background-image:none!important;overflow-x:hidden!important;overflow-x:clip!important;}
      .dp-rail-sticky{position:static!important;min-height:0!important;}
      /* min-width:0 matters: with overflow:visible a grid item's auto min
         size is its content's min-content (the 537px tab row), without it
         the whole column blows out sideways. */
      .donor-profile-body>div{overflow:visible!important;height:auto!important;border-right:none!important;min-width:0!important;max-width:100%!important;}
      /* FIX-8 Part A.1, the phone keeps horizontal scroll on both tab
         strips. Wrapping six tabs at 390 costs three rows of vertical space
         before any content; scrolling costs a swipe. The desktop wraps. */
      .dp-tabs{overflow-x:auto!important;flex-wrap:nowrap!important;}
      .section-tabbar{overflow-x:auto!important;flex-wrap:nowrap!important;}
      /* Header stays ONE row: compact "←" back (word hidden) beside the donor
         name, the full-width Back bar wasted ~60px of a 700px fold. */
      /* PROFILE-2 Part 3: the header grid at 390: the face and the name, the
         two tags under them, then the actions as one row of 44px buttons. */
      .donor-profile-header.dp2-head{grid-template-columns:44px minmax(0,1fr)!important;padding:8px 0 12px!important;column-gap:12px!important;}
      .dp3-frame{height:auto!important;overflow:visible!important;}
      .dp3-pin{position:static!important;}
      .dp3-band,.dp-tabs-row{--dp-gutter:16px;}
      .dp2-cream,.dp3-gutter{--dp-gutter:16px;}
      .dp4-strip{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));margin-left:0!important;column-gap:16px;}
      .dp4-strip .dp4-cell{border-right:0!important;margin-right:0!important;padding-right:0!important;}
      .dp2-head .dph-row{display:contents!important;}
      .dp2-head .dph-avatar{grid-row:2!important;}
      .dp2-head .dph-contact{grid-column:1 / -1!important;grid-row:5!important;}
      .dp2-head .dph-name{font-size:24px!important;}
      .dp2-head .dph-tags{display:flex!important;gap:6px;flex-wrap:wrap;}
      .dp2-head .dph-tags>div{justify-self:auto!important;}
      .dp2-head .dph-primary{flex:0 0 auto!important;white-space:nowrap;}
      .dp2-head .dph-back{min-height:44px!important;}
      /* a tag is a small chip with a 44px reach around it */
      .dp2-head .dph-tags button{position:relative;}
      .dp2-head .dph-tags button::before{content:"";position:absolute;inset:-12px -2px;}
      /* PROFILE-3: the contact line's copy buttons get the same 44px reach */
      .dp2-head .dph-contact button{position:relative;}
      .dp2-head .dph-contact button::before{content:"";position:absolute;inset:-12px -2px;}
      .dp2-head .dph-actions{grid-column:1 / -1!important;grid-row:6!important;justify-content:flex-start!important;flex-wrap:wrap!important;margin-top:12px;}
      .dp2-head .dph-act{min-width:44px!important;}
      .dp2-head .dph-actions>button,.dp2-head .dph-actions>a{min-height:44px!important;flex-shrink:0;}
      .dp-tabs-row{position:static!important;padding:0 8px!important;}
      /* PROFILE-2 Part 3: at 390 the month sits above its cards, not beside them. */
      .tl-month-row{grid-template-columns:1fr!important;gap:6px!important;}
      .tl-month{padding-top:6px!important;}
      .tl-card{padding:14px 16px!important;grid-template-columns:36px minmax(0,1fr) auto!important;gap:12px!important;}
      /* POLISH-1: Back is its own small line above the header, word and all. */
      .dph-back{padding:6px 12px!important;font-size:13px!important;min-height:36px!important;}
      .dph-identity{flex:1 1 auto!important;min-width:0!important;}
      /* Action row: Request Gift is the full-width primary; Impact Summary +
         Edit live behind the "⋯" overflow (they wrapped and misaligned at
         four-across on 390px). Delete is gone from this row entirely. */
      .dph-actions{width:100%!important;flex-shrink:unset!important;gap:8px!important;}
      .dph-primary{flex:1!important;min-height:48px!important;font-size:14px!important;}
      .dph-desktop-act{display:none!important;}
      .dph-more{display:flex!important;align-items:center!important;justify-content:center!important;min-width:48px!important;min-height:48px!important;}
      .donor-stat-grid{grid-template-columns:repeat(2,1fr)!important;}
      /* PROFILE-1 (header): the header's seven numbers are a two-column grid
         inside the header at 390, each with a hairline above it. */
      .dph-figures{grid-template-columns:repeat(2,minmax(0,1fr))!important;margin:0!important;padding:0 0 8px!important;}
      .dph-fig{border-left:none!important;border-top:1px solid ${T.bg3};padding:9px 14px 4px!important;}
      .dph-fig:nth-child(-n+2){border-top:none;}
      .dp-more-numbers{margin:0 0 14px!important;padding:0 0 6px!important;}
      .dp-about-grid{grid-template-columns:1fr!important;}
      .dp-about-grid>div{border-left:none!important;border-top:1px solid ${T.bg3}!important;}
      .dp-about-grid>div:first-child{border-top:none!important;}
      [data-testid="dp-tabs"]{position:static!important;}
      [data-testid="dp-stage-bar"]{grid-template-columns:repeat(3,minmax(0,1fr))!important;}
      /* Profile tab row: right-edge fade = "there's more" affordance (a MASK,
         not a color fill, the §9 gradient ban is about bars/thermometers). */
      /* mask stops only use ALPHA, ink stands in for opaque (allowlist-clean) */
      .dp-tabs{-webkit-mask-image:linear-gradient(to right,${T.ink} 88%,transparent);mask-image:linear-gradient(to right,${T.ink} 88%,transparent);}

      /* Directory donor list (BUILD-41): the desktop table is GONE under
         768px, it crushed names to a 68px cell ("M…", "Ju…"). One tappable
         row per donor instead: full 17px name (wraps, never truncates),
         inline stage chip, muted meta line, right-aligned score badge.
         Checkboxes exist only in explicit Select mode. */
      .dir-header-row,.dir-donor-row{display:none!important;}
      .dir-row-mobile{display:flex!important;}
      .dir-select-toggle{display:inline-flex!important;}

      /* ReEngage table: hide non-essential columns, fix grid template */
      /* SWEEP-2: room for "+ Log" and "View →" beside the days, stacked if need be */
      .reEngage-header{grid-template-columns:minmax(0,1fr) 92px 64px!important;gap:8px!important;}
      .reEngage-row{grid-template-columns:minmax(0,1fr) 92px 64px!important;gap:8px!important;}
      .re-col-actions{flex-direction:column!important;align-items:stretch!important;}
      .re-col-lifetime,.re-col-lastgift,.re-col-score{display:none!important;}

      /* Filter bar */
      .filter-bar{flex-direction:column!important;gap:12px!important;}
      .filter-bar-row{flex-direction:column!important;align-items:flex-start!important;gap:8px!important;}

      /* Mobile modal sheets */
      .modal-sheet-overlay{align-items:flex-end!important;padding:0!important;}
      .modal-sheet-inner{border-radius:20px 20px 0 0!important;max-width:100%!important;width:100%!important;max-height:90vh!important;margin:0!important;}

      /* Ensure all cards and containers never exceed viewport */
      .fade-in,[class*="card"]{max-width:100%!important;}

      /* Finance now uses SectionTabs (.section-tabbar) which scrolls
         horizontally on its own, no finance-specific override needed. */

      /* FIX-1 §B, Fundraising is four tabs and they FIT at 390: no sideways
         scroll on the strip, the thing the walk found at 1440. */
      .fr-tabbar>button{padding:10px 7px!important;font-size:12.5px!important;gap:5px!important;}

      /* Grants pipeline + profile */
      .grants-pipeline-grid{grid-template-columns:repeat(2,1fr)!important;}
      .grant-profile-body{display:flex!important;flex-direction:column!important;overflow-x:hidden!important;overflow-x:clip!important;}
      .grant-profile-body>div{overflow-y:visible!important;border-right:none!important;padding:14px 16px!important;}
      .grant-stat-grid{grid-template-columns:repeat(2,1fr)!important;}
      .grant-2col{grid-template-columns:1fr!important;}
      .grant-add-form-grid{grid-template-columns:1fr!important;}

      /* Communications: section tabs already scroll horizontally (SectionTabs
         base style), no mobile override needed since the top-tab flip */

      /* Volunteers + Board: 3-col → 2-col */
      .vol-metric-grid,.board-metric-grid{grid-template-columns:repeat(2,1fr)!important;}

      /* Events */
      .events-stats-grid{grid-template-columns:repeat(2,1fr)!important;}
      .events-grid{grid-template-columns:1fr!important;}
      .event-detail-body{grid-template-columns:1fr!important;overflow-x:hidden!important;overflow-x:clip!important;}
      .event-detail-body>div{overflow-y:visible!important;border-right:none!important;padding:14px 16px!important;}

      /* Reports: tabs scroll horizontally at any width (SectionTabs base);
         table scrolls inside its own container (page never scrolls horiz) */
      .reports-table-wrap{overflow-x:auto!important;-webkit-overflow-scrolling:touch!important;max-width:100%!important;}

      /* Signup: two-column hero → stacked single column */
      .signup-shell{flex-direction:column!important;min-height:auto!important;}
      .signup-left{width:100%!important;min-width:unset!important;padding:28px 20px 20px!important;flex-shrink:unset!important;}
      .signup-left-top{margin-bottom:20px!important;}
      .signup-left-hero{margin-bottom:20px!important;}
      .signup-right{flex:none!important;padding:0 20px 32px!important;overflow:visible!important;}
      .signup-card{max-width:100%!important;padding:24px 20px!important;}
    }
  `}</style>;
}

// ── UI Atoms ───────────────────────────────────────────────────────────────

// ── Modal — THE ONE MODAL SHELL (BUILD-87 F.1) ─────────────────────────────
// Every dialog in the app renders through this. There were twenty-eight ad hoc
// shells before it, each re-deciding its own backdrop, z-index, scroll and
// dismissal, and the Edit-campaign dialog on Fundraising > Campaigns was
// clipped below "Start date" with the backdrop covering only the top of a tall
// page. The cause is old and documented (BUILD-22): `.fade-in` and friends
// animate a TRANSFORM with `animation-fill-mode: both`, so the final keyframe's
// `translateY(0)` is retained forever and the element becomes the containing
// block for every `position:fixed` descendant. A fixed overlay inside one is
// not fixed to the viewport at all — it is fixed to a div that may be 4,000px
// tall. `RecurringGiving.jsx` had already learned this and portalled its own.
//
// So: PORTAL TO document.body, where no ancestor can ever do that again. The
// fill-mode is fixed too (`backwards`, below) — belt and braces, because the
// next component to grow a transform should not be able to break dialogs.
//
// What every dialog gets, once, instead of twenty-eight times:
//   · backdrop `position:fixed; inset:0` on document.body
//   · `max-height:90vh` with the BODY scrolling, so nothing is ever cut off
//   · an optional sticky footer, so a long form's primary action stays put
//   · body scroll locked while open (ref-counted, so nested dialogs nest)
//   · Escape closes; focus moves in on open and RETURNS TO THE OPENER on close
//   · the mobile bottom-sheet treatment (`.modal-sheet-*`) for all of them
//
// `padding`, `width` and `dialogStyle` exist so a call site can keep the
// appearance it had: this commit consolidates the SHELL, and is not a licence
// to restyle thirty screens in the same breath.
let scrollLocks = 0;
export function Modal({
  onClose, title, subtitle, header, footer, children,
  width = 460, align = "center", zIndex = 400,
  backdrop = T.ink+"cc", blur = true,
  padding = "24px 26px", dialogStyle, overlayStyle,
  className = "", dismissOnBackdrop = true, ariaLabel, dirty = false, draft, draftPerson,   // FIX-66: draft names the record (lib/formDraft.js)
}) {
  const dialogRef = useRef(null);
  // THE OPENER IS CAPTURED DURING RENDER, NOT IN THE EFFECT. React applies a
  // child's `autoFocus` during COMMIT, which is before useEffect runs — so an
  // effect that reads `document.activeElement` on mount reads the dialog's own
  // first field and "returns focus" to a node that is about to be unmounted.
  // Closing the Edit-campaign dialog dropped focus to <body> every time, and
  // the only way to see that was to measure where focus actually landed.
  // At first render the dialog is not in the DOM yet, so this is the opener.
  const openerRef = useRef(null);
  if (openerRef.current === null && typeof document !== "undefined") openerRef.current = document.activeElement;
  // `onClose` is almost always an inline arrow at the call site, so its
  // identity changes on every render of the parent. Keeping it in the effect's
  // dependency list therefore re-ran the whole open/close cycle on every
  // render: each re-run's CLEANUP restored focus and each new run re-read
  // `document.activeElement`, so by the time the dialog actually closed the
  // "opener" it remembered was <body>. Found by the F.1 walk, which measured
  // where focus landed instead of trusting that it landed somewhere.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const guard = useModalGuard({ dialogRef, onCloseRef, dirtyRef });

  useEffect(() => {
    // Ref-counted: a dialog opened FROM a dialog must not unlock the page when
    // only the inner one closes.
    if (scrollLocks === 0) {
      document.body.dataset.modalScrollY = String(document.body.style.overflow || "");
      document.body.style.overflow = "hidden";
    }
    scrollLocks++;
    // Move focus in, so Escape and Tab land somewhere sensible. `preventScroll`
    // because focusing a control inside a freshly portalled dialog otherwise
    // scrolls the page behind it.
    const first = dialogRef.current?.querySelector(
      "[autofocus],input:not([type=hidden]):not([disabled]),select,textarea,button:not([disabled]),[href],[tabindex]:not([tabindex='-1'])");
    (first || dialogRef.current)?.focus?.({ preventScroll: true });

    const onKey = e => { if (e.key === "Escape" && !escapeIsLocal(e.target) && guard.current.isTop()) { e.stopPropagation(); guard.current.requestClose(); } };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      scrollLocks = Math.max(0, scrollLocks - 1);
      if (scrollLocks === 0) document.body.style.overflow = document.body.dataset.modalScrollY || "";
      // Returning focus to the opener is the half of "Escape closes it" that
      // keyboard users actually feel: without it focus falls to <body> and the
      // next Tab starts from the top of the page.
      const back = openerRef.current;
      if (back && back !== document.body && document.contains(back)) back.focus?.({ preventScroll: true });
    };
    // Mount/unmount ONLY. Everything inside reads through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overlay = {
    position: "fixed", inset: 0, zIndex, background: backdrop,
    backdropFilter: blur ? "blur(4px)" : undefined,
    display: "flex", alignItems: align === "top" ? "flex-start" : "center",
    justifyContent: "center", padding: align === "top" ? "6vh 16px 16px" : 20,
    overflowY: "auto", ...overlayStyle,
  };
  const dialog = {
    display: "flex", flexDirection: "column",
    background: T.white, borderRadius: 18, boxShadow: T.shadowLg,
    width: "100%", maxWidth: width, maxHeight: "90vh",
    boxSizing: "border-box", overflow: "hidden", outline: "none",
    ...dialogStyle,
  };

  return createPortal(
    <div className="modal-overlay modal-sheet-overlay" style={overlay}
      onMouseDown={e => {
        if (!dismissOnBackdrop || e.target !== e.currentTarget) return;
        // POLISH-15 item 3: the first press outside while a picker field has the focus closes the picker only (lib/pickerFocus.js).
        const f = pickerFieldFocused(dialogRef.current);
        if (f) { e.preventDefault(); f.blur(); return; }
        guard.current.requestClose();
      }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={ariaLabel || title || undefined} onClickCapture={e => guard.current.onClickCapture(e)}
        tabIndex={-1} className={"modal-anim modal-sheet-inner " + className} style={dialog} data-draft={draft || undefined} data-draft-person={draftPerson || undefined}>
        {/* A dialog whose header is more than a title and a line of prose
            passes its own node; it still does not scroll with the body. */}
        {header && <div style={{ flexShrink: 0 }}>{header}</div>}
        {title && (
          <div style={{ flexShrink: 0, padding: "22px 26px 0", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 21, fontWeight: 400, color: T.ink, lineHeight: 1.2 }}>{title}</div>
              {subtitle && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 5, lineHeight: 1.5 }}>{subtitle}</div>}
            </div>
            <button onClick={() => guard.current.requestClose()} aria-label="Close" style={{ background: "none", border: "none", fontSize: 19, lineHeight: 1, color: T.ink3, cursor: "pointer", padding: 4, flexShrink: 0 }}>✕</button>
          </div>
        )}
        <div className="modal-body" style={{ overflowY: "auto", minHeight: 0, flex: "1 1 auto", padding: title ? "16px 26px 24px" : padding }}>
          {children}
        </div>
        {footer && (
          <div style={{ flexShrink: 0, borderTop: "1px solid " + T.bg3, padding: "14px 26px", background: T.white,
                        display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10 }}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body);
}

export function Spin({dark}={}) {
  return <span style={{display:"inline-block",width:11,height:11,border:"2px solid "+(dark?T.ink:T.white)+"30",borderTopColor:dark?T.ink:T.white,borderRadius:"50%",animation:"sp 0.7s linear infinite",flexShrink:0}}/>;
}
export function Pill({label,color}) {
  return <span style={{fontSize:10,fontWeight:700,padding:"4px 10px",borderRadius:99,background:(color||T.ink3)+"1a",color:color||T.ink3,whiteSpace:"nowrap",border:`1px solid ${(color||T.ink3)}28`}}>{label}</span>;
}
// FIX-9 Part A.7 — A CARD FORWARDS ITS data-* PROPS.
// `<Card data-testid="connection-card">` silently dropped the attribute,
// because every prop this component was not itself named landed nowhere. The
// 29 Sep walk could not select a single Connections card and had to read them
// by their position on the page, which is the kind of test that passes after
// the screen has been rebuilt underneath it. Fixed here, once, for every card
// in the product rather than by threading one more named prop through.
// Only `data-*` and `aria-*` cross over: this is a div, and forwarding
// arbitrary props onto it is how an unknown React attribute reaches the DOM.
export function Card({children,selected,accent,onClick,style={},variant,...rest}) {
  const base = variant==="dark"
    ? {background:T.ink,border:`1px solid ${selected?T.gold500:T.bgElevated}`,color:T.inkInverse}
    : variant==="elevated"
    ? {background:T.white,border:`1px solid ${selected?accent||T.greenDk:T.bg3}`,boxShadow:T.shadowMd}
    : {background:T.white,border:`1px solid ${selected?accent||T.greenDk:T.bg3}`,boxShadow:T.shadow};
  const passThrough = Object.fromEntries(
    Object.entries(rest).filter(([k]) => k.startsWith("data-") || k.startsWith("aria-") || k === "id" || k === "role" || k === "title"));
  // POLISH-3: a Card that opens something opens from anywhere on it, by
  // keyboard too, and the buttons inside it keep their own clicks.
  return <div {...interactive(onClick||null)} className={onClick?"card-click":""} {...passThrough} style={{...base,borderRadius:14,padding:"20px 24px",cursor:onClick?"pointer":"default",...style}}>{children}</div>;
}
// Horizontal section-nav tabs across the top of a tab's content area — the
// in-section counterpart of the app sidebar (Communications, Reports,
// Settings). tabs: [{id,label,icon?,badge?}]. Scrolls horizontally when it
// doesn't fit (base style; no media query needed).
// FIX-1 §B — `dataKey` names a data attribute each tab carries (its id), and
// `stripProps` go on the strip itself, so a suite can find a tab by id and
// measure the strip; every tab says whether it is the selected one.
export function SectionTabs({tabs,active,onSelect,className,style,dataKey,stripProps}) {
  return <div role="tablist" {...(stripProps||{})} className={className?`section-tabbar ${className}`:"section-tabbar"} /* VOL-2 — width:fit-content so the rule under the tabs ENDS where the
         tabs end. It used to run the full width of the content, which
         left a bare tan bar past the last tab that read as a stray
         brass line. maxWidth keeps the phone overflow-scroll. */
    /* FIX-8 Part A.1 — A TAB STRIP NEVER SCROLLS ON A DESKTOP.
       `overflowX:auto` here is what drew the brass bar at the right end of
       Fundraising, Volunteers and Finance: the strip overflowed its own
       `width:fit-content` box by a rounding pixel, and a Mac set to
       "Show scroll bars: Always" drew a thumb for it. Even with the thumb now
       grey, a strip that scrolls by one pixel is a strip whose last tab can
       be half-hidden for no reason anybody can see.
       So it WRAPS instead. Every tab stays visible and reachable at any
       width, the rule under them still ends where the tabs end, and the
       phone keeps its horizontal scroll through `.section-tabbar` in the
       media block below, where wrapping four rows of tabs would cost more
       than it saves. */
    style={{display:"flex",alignItems:"center",gap:2,flexWrap:"wrap",borderBottom:"1.5px solid "+T.bg3,flexShrink:0,marginBottom:18,width:"fit-content",maxWidth:"100%",...style}}>
    {tabs.map(t=>{
      const on=active===t.id;
      return <button key={t.id} role="tab" aria-selected={on} {...(dataKey?{["data-"+dataKey]:t.id}:{})} onClick={()=>onSelect(t.id)} className={on?"section-tab-on":undefined} style={{
        background:"transparent",border:"none",
        borderRadius:"7px 7px 0 0",
        marginBottom:-1.5,padding:"10px 14px",
        color:T.ink3,fontSize:13,fontWeight:500,
        cursor:"pointer",display:"flex",alignItems:"center",gap:7,whiteSpace:"nowrap",flexShrink:0,
        transition:"color 0.15s",   // FIX-64 item 1: the rule under a tab moves at once; faded, two tabs stood underlined
        ...activeMark(on,"bottom")}}>
        {t.icon&&<span style={{fontSize:13,opacity:0.7}}>{t.icon}</span>}
        {t.label}
        {t.badge!=null&&<span style={{fontSize:11,fontWeight:700,background:on?T.white:T.bg3,borderRadius:99,padding:"1px 7px",color:on?T.ink:T.ink3}}>{t.badge}</span>}
      </button>;
    })}
  </div>;
}
export function SectionLabel({children}) {
  return <div style={{fontSize:10,fontWeight:800,color:T.ink3,marginBottom:12}}>{children}</div>;
}
// FIX-2 C — the AI button is BRASS: brass is what the agent is doing, and
// emerald is the one primary action on the screen, which a "Suggest" never is.
export function AIBtn({onClick,loading,label="✦ Suggest",small}) {
  return <button onClick={onClick} disabled={loading} style={{background:loading?T.gold100:T.gold500,border:"none",borderRadius:small?8:10,padding:small?"6px 12px":"9px 16px",color:T.ink,fontSize:small?12:13,fontWeight:700,cursor:loading?"not-allowed":"pointer",display:"flex",alignItems:"center",gap:6,opacity:loading?0.65:1,whiteSpace:"nowrap",boxShadow:"none",letterSpacing:"0.01em"}}>
    {loading?<><Spin dark/>Thinking…</>:label}
  </button>;
}
export function AIPanel({text,onClose}) {
  if(!text) return null;
  // FIX-2 C — what the agent suggests is BRASS on white, not an ink room.
  return <div className="fade-in modal-anim" style={{background:T.gold50,border:"1px solid "+T.bg2,borderLeft:"3px solid "+T.gold500,borderRadius:14,padding:"18px 20px",position:"relative",marginTop:12}}>
    <div style={{fontSize:10,fontWeight:800,color:T.gold700,marginBottom:10,display:"flex",alignItems:"center",gap:6}}><span>✦</span> Suggested</div>
    <div style={{fontSize:13,color:T.ink,lineHeight:1.8,whiteSpace:"pre-wrap"}}>{text}</div>
    {onClose&&<button onClick={onClose} style={{position:"absolute",top:12,right:14,background:T.white,border:"1px solid "+T.bg3,borderRadius:6,color:T.ink3,cursor:"pointer",fontSize:14,lineHeight:1,width:24,height:24,display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>×</button>}
  </div>;
}
export function MetricCard({label,value,sub,color,trend}) {
  return <div className="fade-in" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:14,padding:"16px 20px",display:"flex",flexDirection:"column",gap:5,borderLeft:`3px solid ${color||T.bg3}`,boxShadow:T.shadow}}>
    <span style={{fontSize:10,fontWeight:800,color:T.ink3}}>{label}</span>
    <span style={{fontSize:28,fontWeight:800,color:color||T.ink,fontFamily:"'DM Serif Display',serif",lineHeight:1.05,letterSpacing:"-0.02em"}}>{value}</span>
    {sub&&<span style={{fontSize:11,color:T.ink3}}>{sub}</span>}
    {trend!==undefined&&(
      trend===0
        ?<span style={{fontSize:11,color:T.ink3,fontWeight:600}}>No change</span>
        :<span style={{fontSize:11,color:trend>0?T.greenMid:T.terracotta,fontWeight:600}}>{trend>0?"↑":"↓"} {Math.abs(trend)}%</span>
    )}
  </div>;
}
// Empty-state ornament is a restrained on-palette gold rule — NOT a diamond/
// hexagon logo-ish glyph (retired brand mark, 2026-07-29). A legacy `icon` prop
// some call sites still pass is ignored (no longer a decorative glyph).
export function EmptyState({title,message,action,onAction}) {
  return <div className="fade-in" style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"52px 24px",gap:12,textAlign:"center"}}>
    <div aria-hidden style={{width:32,height:3,borderRadius:2,background:T.gold500,opacity:0.9,marginBottom:6}}/>
    <div style={{fontSize:15,fontWeight:700,color:T.ink2}}>{title||"Nothing here yet"}</div>
    <div style={{fontSize:13,color:T.ink3,maxWidth:340,lineHeight:1.65}}>{message||"Nothing here yet. This is where it starts."}</div>
    {action&&<button onClick={onAction} style={{marginTop:8,background:T.greenDk,border:"none",borderRadius:10,padding:"9px 18px",color:T.white,fontSize:13,fontWeight:700,cursor:"pointer",boxShadow:"0 2px 10px rgba(26,107,74,0.2)"}}>{action}</button>}
  </div>;
}
// ── DriftBadge (BUILD-76 Part 2) ───────────────────────────────────────────
// The drift marker, everywhere a donor appears: brass, small, quiet — these
// are people who LIKE the organization, not problems, so it is deliberately
// not terracotta. Renders ONLY from the server's `drift` field (one
// computation, one truth — the Part 1 exclusion assertions guarantee an
// excluded donor never carries it). The reason rides `title` for hover;
// donor-record surfaces show it inline themselves.
export function DriftBadge({drift,style}) {
  if (!drift || drift.state !== "drifting") return null;
  return (
    <span title={drift.reason} style={{
      display:"inline-flex",alignItems:"center",gap:4,flexShrink:0,
      background:T.gold100,border:"1px solid "+T.gold500+"55",borderRadius:99,
      padding:"1px 8px",fontSize:9.5,fontWeight:800,
      color:T.gold600,lineHeight:1.6,whiteSpace:"nowrap",...style,
    }}>
      <span aria-hidden style={{fontSize:8,lineHeight:1}}>◉</span>
      {/* FIX-10 Part A — the words come from shared/driftWords.js, the one
          place drift is named, so this badge and the see-all list's "Early
          signs" group can never drift apart from each other. */}
      {driftBadgeLabel(drift.confidence)}
    </span>
  );
}

// ── Warmth pass (BUILD-08 Phase D) ─────────────────────────────────────────
// GoldMoment: the product's one celebration pattern — a single gold moment
// (soft rise + one sheen across the accent bar, no confetti, gone under
// prefers-reduced-motion). Fires ONCE per org per `moment` key: the
// localStorage flag is set the first time it renders, so it never re-greets.
export function GoldMoment({moment,title,line,onDismiss}) {
  const orgId = (()=>{try{return JSON.parse(localStorage.getItem("npe_org")||"{}").id||"org";}catch{return "org";}})();
  const key = `steward_gold_${moment}_${orgId}`;
  const [show,setShow] = useState(()=>{ try{return !localStorage.getItem(key);}catch{return false;} });
  useEffect(()=>{ if(show){ try{localStorage.setItem(key,new Date().toISOString());}catch{} } },[]);
  if(!show) return null;
  return (
    <div className="gold-moment" style={{position:"relative",background:`linear-gradient(135deg,${T.gold50},${T.gold100})`,border:"1px solid "+T.gold500+"55",borderRadius:14,padding:"16px 44px 16px 18px",display:"flex",gap:14,alignItems:"center",overflow:"hidden"}}>
      <div className="gold-moment-bar" style={{position:"absolute",left:0,top:0,bottom:0,width:4,background:T.gold}}/>
      <div style={{width:34,height:34,borderRadius:"50%",background:T.gold,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,color:T.ink,fontSize:15}}>✦</div>
      <div style={{minWidth:0}}>
        <div style={{fontFamily:"'DM Serif Display',Georgia,serif",fontSize:17,color:T.ink,lineHeight:1.3}}>{title}</div>
        {line&&<div style={{fontSize:13,color:T.ink2,marginTop:3,lineHeight:1.55}}>{line}</div>}
      </div>
      <button onClick={()=>{setShow(false);onDismiss&&onDismiss();}} aria-label="Dismiss"
        style={{position:"absolute",top:10,right:12,background:"none",border:"none",color:T.ink3,fontSize:16,cursor:"pointer",lineHeight:1,padding:4}}>×</button>
    </div>
  );
}

// StartHere: the gold signpost for first-run states — points at the one
// thing worth doing first, in the product's narrative voice. Not a modal,
// not a tour; one card that stops rendering once there's data (callers gate
// it) or once dismissed when a `dismissKey` is given.
export function StartHere({line,actionLabel,onAction,dismissKey}) {
  const orgId = (()=>{try{return JSON.parse(localStorage.getItem("npe_org")||"{}").id||"org";}catch{return "org";}})();
  const key = dismissKey ? `steward_seen_${dismissKey}_${orgId}` : null;
  const [show,setShow] = useState(()=>{ if(!key) return true; try{return !localStorage.getItem(key);}catch{return true;} });
  if(!show) return null;
  const dismiss = ()=>{ if(key){ try{localStorage.setItem(key,"1");}catch{} } setShow(false); };
  return (
    <div className="fade-in" style={{background:T.gold50,border:"1px solid "+T.gold500+"55",borderLeft:"4px solid "+T.gold,borderRadius:12,padding:"14px 18px",display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
      <div style={{flex:"1 1 280px",minWidth:0}}>
        <div style={{fontSize:10,fontWeight:800,color:T.gold600,marginBottom:4}}>Start here</div>
        <div style={{fontSize:13.5,color:T.ink2,lineHeight:1.6}}>{line}</div>
      </div>
      <div style={{display:"flex",gap:10,alignItems:"center",flexShrink:0}}>
        {actionLabel&&<button onClick={()=>{if(key){try{localStorage.setItem(key,"1");}catch{}}onAction&&onAction();}} style={{background:T.gold,border:"none",borderRadius:10,padding:"9px 16px",color:T.ink,fontSize:13,fontWeight:700,cursor:"pointer"}}>{actionLabel}</button>}
        {dismissKey&&<button onClick={dismiss} style={{background:"none",border:"none",color:T.ink3,fontSize:12,fontWeight:600,cursor:"pointer",textDecoration:"underline"}}>Got it</button>}
      </div>
    </div>
  );
}

export function PageTitle({main,accent,sub}) {
  return (
    <div style={{marginBottom:16}}>
      <h1 style={{fontFamily:"'DM Serif Display',Georgia,serif",fontSize:32,fontWeight:400,letterSpacing:"-0.02em",margin:0,lineHeight:1.15}}>
        <span style={{color:T.ink}}>{`${main} `}</span><span style={{color:T.ink,borderBottom:"3px solid "+T.gold500,paddingBottom:2}}>{accent}</span>
      </h1>
      {sub&&<div style={{fontSize:14,color:T.ink3,marginTop:12,fontFamily:"'DM Sans',sans-serif"}}>{sub}</div>}
    </div>
  );
}
// LockGlyph — a monochrome padlock drawn in SVG (NOT an emoji, so it reads
// premium and passes the no-emoji guard).
export const LockGlyph=({size=12,color="currentColor",style})=>(
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{display:"block",...style}}>
    <path d="M7 10.5V8a5 5 0 0 1 10 0v2.5" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round"/>
    <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.4" fill={color}/>
  </svg>
);

// PlanPending — what a Team surface shows while the org's plan is still
// unknown (FIX-3 finding 9). Never the lock: a plan that has not loaded is not
// a plan without the feature (client/src/lib/entitlement.js). `failed` says
// so when the plan fetch itself failed, instead of spinning for ever.
export function PlanPending({failed=false,minHeight=120}){
  return (
    <div data-testid="plan-pending" role="status" aria-live="polite"
      style={{minHeight,display:"flex",alignItems:"center",justifyContent:"center",gap:9,background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px",color:T.ink3,fontSize:13}}>
      {failed?"Couldn't check your plan. Reload the page to try again.":<><Spin dark/>Loading…</>}
    </div>
  );
}
export function GivingHistoryChart({gifts:all}) {
  // IMPORT-4: a gift with no date has no place on a timeline; it is in the gift list.
  const gifts=(all||[]).filter(g=>g&&g.date);
  if (!gifts?.length) return <div style={{height:80,display:"flex",alignItems:"center",justifyContent:"center",color:T.ink3,fontSize:12}}>No gift history recorded</div>;
  const sorted=[...gifts].sort((a,b)=>new Date(a.date)-new Date(b.date));
  const maxAmt=Math.max(...sorted.map(g=>g.amount),1);
  const W=500,H=110,pad={t:8,r:16,b:24,l:44};
  const pw=W-pad.l-pad.r, ph=H-pad.t-pad.b;
  const xs=sorted.map((_,i)=>pad.l+(sorted.length>1?(i/(sorted.length-1))*pw:pw/2));
  const ys=sorted.map(g=>pad.t+ph-(g.amount/maxAmt)*ph);
  const pts=xs.map((x,i)=>`${x},${ys[i]}`).join(" ");
  const area=sorted.length>1?`M ${xs[0]},${pad.t+ph} L ${xs.map((x,i)=>`${x} ${ys[i]}`).join(" L ")} L ${xs[xs.length-1]},${pad.t+ph} Z`:null;
  const yearOf=g=>civilYear(g.date);   // HARDEN-1: a Jan 1 gift is that year, in every zone
  return(
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{display:"block",overflow:"visible"}}>
      <defs>
        <linearGradient id="giftGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={T.greenDk} stopOpacity="0.22"/>
          <stop offset="100%" stopColor={T.greenDk} stopOpacity="0.01"/>
        </linearGradient>
      </defs>
      {area&&<path d={area} fill="url(#giftGrad)"/>}
      {sorted.length>1&&<polyline points={pts} stroke={T.greenDk} strokeWidth="2" fill="none" strokeLinejoin="round"/>}
      {sorted.map((g,i)=>(
        <g key={i}>
          <circle cx={xs[i]} cy={ys[i]} r={4} fill={T.greenDk} stroke={T.white} strokeWidth={1.5}/>
          <title>${g.amount.toLocaleString()} · {displayDate(g.date)}</title>
        </g>
      ))}
      <text x={pad.l-4} y={pad.t+7} textAnchor="end" fontSize={9} fill={T.ink3}>{fmt(maxAmt)}</text>
      <text x={pad.l-4} y={pad.t+ph+1} textAnchor="end" fontSize={9} fill={T.ink3}>$0</text>
      {sorted.map((g,i)=>(i===0||i===sorted.length-1||(sorted.length<=6))?(
        <text key={i} x={xs[i]} y={H-4} textAnchor="middle" fontSize={9} fill={T.ink3}>{yearOf(g)}</text>
      ):null)}
    </svg>
  );
}

// ── GIVING BY YEAR (PROFILE-1) ─────────────────────────────────────────────
// The line chart plotted one point per GIFT, so a donor with eight gifts got
// eight x-positions labelled with whichever years happened to fall at the
// ends — two 2023s and two 2025s side by side on the demo record, which is
// not a shape anybody can read a giving pattern out of. This is one bar per
// CALENDAR YEAR, every year in the span drawn even when it is empty (a gap is
// the thing you came to see), and each bar OPENS the gifts behind it.
//
// `onOpenYear(year)` is what makes a bar a button. Without it the bars are
// inert and no `role` or tab stop is drawn — an element that looks clickable
// and is not is worse than a plain one.
export function GivingByYearChart({gifts, onOpenYear, currency=fmtFull}) {
  if (!gifts?.length) return <div style={{height:80,display:"flex",alignItems:"center",justifyContent:"center",color:T.ink3,fontSize:12}}>No gift history recorded</div>;
  const yearOf=g=>Number(String(g.date).slice(0,4))||0;
  const years=gifts.map(yearOf).filter(Boolean);
  if(!years.length) return <div style={{height:80,display:"flex",alignItems:"center",justifyContent:"center",color:T.ink3,fontSize:12}}>No gift history recorded</div>;
  const lo=Math.min(...years), hi=Math.max(...years);
  // A very long history collapses to the last twelve years rather than
  // drawing forty bars four pixels wide.
  const from=Math.max(lo,hi-11);
  const totals=new Map();
  for(const g of gifts){const y=yearOf(g);if(y>=from)totals.set(y,(totals.get(y)||0)+(Number(g.amount)||0));}
  const span=[];for(let y=from;y<=hi;y++)span.push(y);
  const max=Math.max(...span.map(y=>totals.get(y)||0),1);
  const W=640,H=176,pad={t:10,r:8,b:34,l:52};
  const pw=W-pad.l-pad.r, ph=H-pad.t-pad.b;
  const slot=pw/span.length, bw=Math.min(48,slot*0.62);
  const mid=max/2;
  return(
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Giving by year, ${from} to ${hi}`} style={{display:"block",overflow:"visible"}}>
      {[0,mid,max].map((v,i)=>{
        const y=pad.t+ph-(v/max)*ph;
        return <g key={i}>
          <line x1={pad.l} y1={y} x2={W-pad.r} y2={y} stroke={i===0?T.bg3:T.bg2}/>
          <text x={pad.l-6} y={y+3} textAnchor="end" fontSize={10} fill={T.ink3}>{i===0?"$0":fmt(v)}</text>
        </g>;
      })}
      {span.map((y,i)=>{
        const v=totals.get(y)||0;
        const h=v>0?Math.max(3,(v/max)*ph):0;
        const x=pad.l+i*slot+(slot-bw)/2;
        const top=pad.t+ph-h;
        const open=onOpenYear&&v>0?()=>onOpenYear(y):null;
        return (
          <g key={y} data-bar-year={y} {...(open?{role:"button",tabIndex:0,style:{cursor:"pointer"},onClick:open,
               onKeyDown:e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}}}:{})}>
            {open&&<rect x={x-3} y={pad.t} width={bw+6} height={ph} fill="transparent"/>}
            {v>0
              ? <rect x={x} y={top} width={bw} height={h} rx={3} fill={T.greenDk}/>
              : <rect x={x} y={pad.t+ph-3} width={bw} height={3} rx={1.5} fill={T.bg3}/>}
            <text x={x+bw/2} y={H-10} textAnchor="middle" fontSize={10} fill={T.ink3}>{y}</text>
            <title>{v>0?`${currency(v)} in ${y}${open?", open these gifts":""}`:`Nothing recorded in ${y}`}</title>
          </g>
        );
      })}
    </svg>
  );
}

// ── Touchpoint helpers (module-level to avoid focus-loss on re-render) ──────
export function TpField({label,children}){
  return <div style={{display:"flex",flexDirection:"column",gap:4}}>
    <span style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:5,display:"block"}}>{label}</span>
    {children}
  </div>;
}
export function TpYesNo({val,set}){
  return <div style={{display:"flex",gap:6}}>
    {["yes","no"].map(v=><button key={v} aria-pressed={val===v} onClick={()=>set(v)} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:7,padding:"7px 20px",color:T.ink3,fontSize:13,fontWeight:600,cursor:"pointer",...activeMark(val===v,"bottom")}}>{v}</button>)}
  </div>;
}
// onDelete (optional): called with the interaction after the user confirms —
// only passed where entries are actual `interactions` rows (DonorProfile);
// Grants renders grant_interactions through this too and passes nothing.
export function TouchpointTimeline({interactions,onDelete,renderActions}){
  if(!interactions?.length)return<div style={{fontSize:13,color:T.ink3,textAlign:"center",padding:"16px 0"}}>No touchpoints logged yet.</div>;
  const typeColor={call:T.green500,email:T.greenDk,meeting:T.greenMid,gift:T.gold600,event:T.gold500,note:T.ink3,stewardship:T.gold,ask:T.gold500,voice_memo:T.green500,pledge_reminder:T.terracotta};
  const typeLabel={voice_memo:"Voice Memo",pledge_reminder:"Pledge Reminder",ask:"Ask made"};
  const sorted=[...interactions].sort((a,b)=>new Date(b.date)-new Date(a.date));
  return(
    <div style={{display:"flex",flexDirection:"column",gap:0}}>
      {sorted.map((int,i)=>{
        const c=typeColor[int.type]||T.ink3;
        const dAgo=daysDiff(int.date);
        const when=agoLabel(dAgo);

        // Parse Gmail-synced email metadata
        const meta=int.metadata||(int.metadata_raw?JSON.parse(int.metadata_raw):null);
        let emailSubject=null,emailSnippet=null,direction=null;
        if(int.type==="email"&&int.note){
          const m=int.note.match(/^Subject: (.+?)(?:\n\n([\s\S]*))?$/);
          if(m){emailSubject=m[1];emailSnippet=m[2]||"";}
        }
        if(meta?.direction)direction=meta.direction;

        return(
          <div key={int.id||i} className="tp-row" style={{display:"flex",gap:12,paddingBottom:16,position:"relative"}}>
            {i<sorted.length-1&&<div style={{position:"absolute",left:12,top:26,width:2,bottom:0,background:T.bg3}}/>}
            <div style={{width:26,height:26,borderRadius:"50%",background:c+"28",border:`2px solid ${c}`,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",zIndex:1,marginTop:2}}>
              {int.type==="email"
                ?<span style={{fontSize:11,lineHeight:1,color:c}}>✉</span>
                :<div style={{width:10,height:10,borderRadius:"50%",background:c}}/>}
            </div>
            <div style={{flex:1}}>
              <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:3,flexWrap:"wrap"}}>
                <span style={{fontSize:11,fontWeight:700,textTransform:"capitalize",color:c}}>{typeLabel[int.type]||int.type}</span>
                {direction&&(
                  <span style={{fontSize:10,fontWeight:700,padding:"1px 7px",borderRadius:99,
                    background:direction==="inbound"?T.green100:T.gold100,
                    color:direction==="inbound"?T.greenDk:T.gold700,
                    border:"1px solid "+(direction==="inbound"?T.green200:T.gold300)}}>
                    {direction==="inbound"?"Received":"Sent"}
                  </span>
                )}
                {meta?.gmail_message_id&&<span style={{fontSize:10,color:T.ink3,fontWeight:500}}>via Gmail</span>}
                <span style={{fontSize:11,color:T.ink3}}>{displayDate(int.date)}</span>
                <span style={{fontSize:11,color:T.ink3,opacity:0.6}}>({when})</span>
              </div>
              {emailSubject?(
                <div>
                  <div style={{fontSize:13,fontWeight:600,color:T.ink,marginBottom:2}}>{emailSubject}</div>
                  {emailSnippet&&<div style={{fontSize:12,color:T.ink3,lineHeight:1.5,overflow:"hidden",textOverflow:"ellipsis",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{emailSnippet}</div>}
                </div>
              ):(
                <div style={{fontSize:13,color:T.ink2,lineHeight:1.5,whiteSpace:"pre-wrap"}}>{int.note}</div>
              )}
            </div>
            {/* FIX-14 Part 2: a profile passes its Edit/Delete menu (with Undo). */}
            {renderActions&&int.id?renderActions(int):onDelete&&int.id&&(
              <button className="tp-del-btn" title="Delete this entry" aria-label="Delete this entry"
                onClick={()=>onDelete(int)}
                style={{background:"transparent",border:"none",cursor:"pointer",color:T.terracotta,fontSize:14,padding:"2px 4px",alignSelf:"flex-start",flexShrink:0,lineHeight:1}}>
                ✕
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Voice memo capture ────────────────────────────────────────────────────
// Record -> transcribe (Whisper via /voice-memos/transcribe) -> the officer
// reviews the transcript + two AI-suggested extras and explicitly opts in to
// each before anything is saved. Reachable either pre-scoped to a donor
// (DonorProfile passes `donor`) or as a global quick-capture entry point
// (App.jsx passes `donors` for the picker instead).
function pickMimeType(){
  const candidates=["audio/webm;codecs=opus","audio/webm","audio/mp4","audio/ogg"];
  for(const c of candidates){ if(window.MediaRecorder?.isTypeSupported?.(c)) return c; }
  return "";
}
function blobToBase64(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onloadend=()=>resolve(String(reader.result).split(",")[1]||"");
    reader.onerror=reject;
    reader.readAsDataURL(blob);
  });
}

export function VoiceMemoModal({donor,donors,onClose,onSaved}){
  const [selectedDonor,setSelectedDonor]=useState(donor||null);
  const [search,setSearch]=useState("");
  const [phase,setPhase]=useState("idle"); // idle|recording|recorded|transcribing|review|saving
  const [error,setError]=useState("");
  const [audioUrl,setAudioUrl]=useState(null);
  const [elapsed,setElapsed]=useState(0);
  const [transcript,setTranscript]=useState("");
  const [suggestedDetail,setSuggestedDetail]=useState(null);
  const [suggestedAction,setSuggestedAction]=useState(null);
  const [includeDetail,setIncludeDetail]=useState(false);
  const [includeAction,setIncludeAction]=useState(false);

  const mediaRecorderRef=useRef(null);
  const chunksRef=useRef([]);
  const audioBlobRef=useRef(null);
  const timerRef=useRef(null);
  const streamRef=useRef(null);

  const stopStream=()=>{ streamRef.current?.getTracks()?.forEach(t=>t.stop()); streamRef.current=null; };

  const startRecording=async()=>{
    setError("");
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      streamRef.current=stream;
      const mimeType=pickMimeType();
      const mr=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
      chunksRef.current=[];
      mr.ondataavailable=e=>{ if(e.data.size>0) chunksRef.current.push(e.data); };
      mr.onstop=()=>{
        const blob=new Blob(chunksRef.current,{type:mimeType||"audio/webm"});
        audioBlobRef.current=blob;
        setAudioUrl(URL.createObjectURL(blob));
        setPhase("recorded");
        stopStream();
      };
      mediaRecorderRef.current=mr;
      mr.start();
      setElapsed(0);
      timerRef.current=setInterval(()=>setElapsed(s=>s+1),1000);
      setPhase("recording");
    }catch(e){
      setError("Could not reach the microphone. Check your browser permissions.");
    }
  };

  const stopRecording=()=>{
    clearInterval(timerRef.current);
    mediaRecorderRef.current?.stop();
  };

  const reRecord=()=>{
    setAudioUrl(null); audioBlobRef.current=null; setPhase("idle");
  };

  const transcribeAndSuggest=async()=>{
    if(!audioBlobRef.current||!selectedDonor)return;
    setPhase("transcribing"); setError("");
    try{
      const audioBase64=await blobToBase64(audioBlobRef.current);
      const r=await apiFetch("/voice-memos/transcribe",{method:"POST",body:JSON.stringify({
        donorId:selectedDonor.id, audioBase64, mimeType:audioBlobRef.current.type,
      })});
      setTranscript(r.transcript||"");
      setSuggestedDetail(r.suggestedDetail||null);
      setSuggestedAction(r.suggestedAction||null);
      setIncludeDetail(false); setIncludeAction(false);
      setPhase("review");
    }catch(e){
      setError(errorMessage(e, "Transcription failed. Try again."));
      setPhase("recorded");
    }
  };

  const save=async()=>{
    setPhase("saving"); setError("");
    try{
      const r=await apiFetch("/voice-memos/save",{method:"POST",body:JSON.stringify({
        donorId:selectedDonor.id, transcript,
        addDetailToNotes:includeDetail, detailText:suggestedDetail,
        createFollowUpTask:includeAction, actionText:suggestedAction,
      })});
      onSaved?.(selectedDonor,r);
      close();
    }catch(e){
      setError(errorMessage(e, "Could not save. Try again."));
      setPhase("review");
    }
  };

  const close=()=>{
    clearInterval(timerRef.current);
    stopStream();
    if(audioUrl) URL.revokeObjectURL(audioUrl);
    onClose?.();
  };

  const mm=String(Math.floor(elapsed/60)).padStart(2,"0");
  const ss=String(elapsed%60).padStart(2,"0");

  // SCALE-2: the people come from the server as she types (lib/people.js),
  // not from a whole-org list held in memory. `donors` = "pick someone".
  const [filteredDonors,pickPending]=usePeoplePicker(search,{match:"name",limit:8,enabled:!!donors&&!donor});

  return(
    <Modal onClose={close} width={460} padding={24} ariaLabel="Voice memo"
      dialogStyle={{border:"1px solid "+T.bg3}}>
      <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <div style={{fontSize:16,fontWeight:800,color:T.ink}}>Voice memo</div>
          <button onClick={close} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:T.ink3,lineHeight:1}}>×</button>
        </div>

        {!selectedDonor?(
          <div>
            <div style={{fontSize:12,fontWeight:600,color:T.ink3,marginBottom:6}}>Who is this about?</div>
            <input autoFocus value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search donors…"
              style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:14,color:T.ink,background:T.bg,outline:"none",marginBottom:10}}/>
            {filteredDonors.map(d=>(
              <div key={d.id} onClick={()=>{setSelectedDonor(d);setSearch("");}}
                style={{padding:"9px 12px",borderRadius:8,cursor:"pointer",fontSize:13,color:T.ink,border:"1px solid "+T.bg3,marginBottom:6}}
                onMouseEnter={e=>e.currentTarget.style.background=T.bg}
                onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                {d.name}
              </div>
            ))}
            {search.trim()&&!pickPending&&filteredDonors.length===0&&<div style={{fontSize:12,color:T.ink3,fontStyle:"italic"}}>No donors match "{search}"</div>}
          </div>
        ):(
          <>
            <div style={{fontSize:12,color:T.ink3,marginBottom:14}}>About <strong style={{color:T.ink}}>{selectedDonor.name}</strong>{!donor&&<button onClick={()=>setSelectedDonor(null)} style={{marginLeft:8,background:"none",border:"none",color:T.greenDk,fontSize:12,fontWeight:600,cursor:"pointer",padding:0}}>Change</button>}</div>

            {error&&<div style={{marginBottom:12,fontSize:13,color:T.terra700,background:T.terra100,border:"1px solid "+T.terra200,borderRadius:8,padding:"8px 12px"}}>{error}</div>}

            {(phase==="idle")&&(
              <div style={{textAlign:"center",padding:"24px 0"}}>
                <button onClick={startRecording} style={{width:64,height:64,borderRadius:"50%",background:T.terracotta,border:"none",color:T.white,fontSize:24,cursor:"pointer",boxShadow:"0 4px 16px rgba(184,89,63,0.35)"}}>●</button>
                <div style={{fontSize:12,color:T.ink3,marginTop:12}}>Tap to start recording</div>
              </div>
            )}

            {phase==="recording"&&(
              <div style={{textAlign:"center",padding:"24px 0"}}>
                <button onClick={stopRecording} style={{width:64,height:64,borderRadius:12,background:T.terracotta,border:"none",color:T.white,fontSize:20,cursor:"pointer",boxShadow:"0 4px 16px rgba(184,89,63,0.35)"}}>■</button>
                <div style={{fontSize:18,fontWeight:700,color:T.ink,marginTop:12,fontFamily:"monospace"}}>{mm}:{ss}</div>
                <div style={{fontSize:12,color:T.ink3,marginTop:4}}>Recording. Tap to stop</div>
              </div>
            )}

            {phase==="recorded"&&(
              <div style={{padding:"12px 0"}}>
                {audioUrl&&<audio controls src={audioUrl} style={{width:"100%",marginBottom:14}}/>}
                <div style={{display:"flex",gap:8}}>
                  <button onClick={transcribeAndSuggest} style={{flex:1,background:T.green,border:"none",borderRadius:10,padding:"11px",color:T.white,fontSize:14,fontWeight:700,cursor:"pointer"}}>Transcribe</button>
                  <button onClick={reRecord} style={{background:T.bg,border:"none",borderRadius:10,padding:"11px 14px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Re-record</button>
                </div>
              </div>
            )}

            {phase==="transcribing"&&(
              <div style={{textAlign:"center",padding:"32px 0",display:"flex",flexDirection:"column",alignItems:"center",gap:10}}>
                <Spin/><div style={{fontSize:13,color:T.ink3}}>Transcribing…</div>
              </div>
            )}

            {(phase==="review"||phase==="saving")&&(
              <div>
                <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:5}}>Transcript</div>
                <textarea value={transcript} onChange={e=>setTranscript(e.target.value)} rows={4}
                  style={{width:"100%",boxSizing:"border-box",border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",fontSize:13,color:T.ink,background:T.bg,outline:"none",marginBottom:14,resize:"vertical",fontFamily:"inherit",lineHeight:1.55}}/>

                {(suggestedDetail||suggestedAction)&&(
                  <div style={{background:T.green100,border:"1px solid "+T.green200,borderRadius:10,padding:"12px 14px",marginBottom:14}}>
                    <div style={{fontSize:10,fontWeight:800,color:T.ink3,marginBottom:8}}>Worth saving? (your call)</div>
                    {suggestedDetail&&(
                      <label style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:13,color:T.ink,cursor:"pointer",marginBottom:suggestedAction?8:0}}>
                        <input type="checkbox" checked={includeDetail} onChange={e=>setIncludeDetail(e.target.checked)} style={{marginTop:3,width:15,height:15,cursor:"pointer",flexShrink:0}}/>
                        <span>Add to donor notes: <em>"{suggestedDetail}"</em></span>
                      </label>
                    )}
                    {suggestedAction&&(
                      <label style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:13,color:T.ink,cursor:"pointer"}}>
                        <input type="checkbox" checked={includeAction} onChange={e=>setIncludeAction(e.target.checked)} style={{marginTop:3,width:15,height:15,cursor:"pointer",flexShrink:0}}/>
                        <span>Create follow-up task: <em>"{suggestedAction}"</em></span>
                      </label>
                    )}
                  </div>
                )}

                <div style={{display:"flex",gap:8}}>
                  <button onClick={save} disabled={phase==="saving"||!transcript.trim()} style={{flex:1,background:T.green,border:"none",borderRadius:10,padding:"11px",color:T.white,fontSize:14,fontWeight:700,cursor:phase==="saving"?"not-allowed":"pointer",opacity:phase==="saving"?0.7:1}}>
                    {phase==="saving"?"Saving…":"Save to timeline"}
                  </button>
                  <button onClick={close} style={{background:T.bg,border:"none",borderRadius:10,padding:"11px 14px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ── BUILD-94 Part 1 — PersonMark: the ONE mark for a person ─────────────────
// Wherever a person's name appears as a row, the same mark appears beside it:
// their photograph if the org has one, otherwise their initials on the org's
// colour. Never a grey silhouette — a stranger-shaped icon tells you nothing
// and reads as a placeholder the product forgot to fill; initials at least say
// whose record you are looking at.
//
// ONE component, deliberately. Before this there were two ad-hoc circles (the
// profile header's stage-tinted letter, the pipeline card's assignee dot) and
// five surfaces with no mark at all, which is how a product ends up looking
// like six products.
//
// `photos` is the org-wide { donorId: signedUrl } map from GET /people/photos
// (see PhotoContext below). A row only needs to pass the person's id and name;
// the profile header passes `url` directly because it signs its own.
export function personInitials(name, kind) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const letter = w => (Array.from(w).find(c => /\p{L}|\p{N}/u.test(c)) || "").toUpperCase();
  if (kind === "organization" || words.length === 1) return letter(words[0]) || "?";
  return (letter(words[0]) + letter(words[words.length - 1])) || "?";
}

// The org's colour, set on the app root as --org-accent by App.jsx (BUILD-13's
// one white-label accent, already contrast-normalised server-side). The
// fallbacks are the product's own emerald + ink, so a page rendered outside the
// app shell still gets a legible mark rather than a transparent hole.
export const PhotoContext = createContext({ photos: {}, refresh: () => {} });

// `tint`/`tintFg` colour the INITIALS FALLBACK only — never the photo. Several
// donor lists tinted their initials circle with the person's pipeline stage,
// which is real information, and swapping those for a plain PersonMark would
// have bought faces at the cost of a signal. A caller that passes no tint gets
// the org accent exactly as before.
export function PersonMark({ id, name, kind, url, size = 34, style = {}, title, tint, tintFg }) {
  const ctx = useContext(PhotoContext);
  const src = url !== undefined ? url : (id ? (ctx.photos || {})[id] : null);
  const [broken, setBroken] = useState(false);
  // A signed URL that has expired (a tab left open past its twelve hours) 404s
  // or 403s. The mark falls back to initials rather than to a broken-image
  // glyph, and the next page load mints a fresh URL.
  //
  // BUILD-95 — but SAY SO. This fallback is correct and it is also what hid a
  // real defect for a day: /person-photos was not proxied through Vercel, so
  // every <img> received index.html, failed to decode, and fell back here.
  // The screen said "no photo" when the truth was "this route is unreachable
  // in production". Silence is not success; a line in the console is the
  // difference between a five-minute fix and a day.
  useEffect(() => { setBroken(false); }, [src]);
  const base = {
    width: size, height: size, borderRadius: "50%", flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center",
    overflow: "hidden", ...style,
  };
  if (src && !broken) {
    return (
      <img src={src} alt="" title={title || name || ""} data-testid="person-mark"
        onError={() => { setBroken(true); console.warn("[PersonMark] photo failed to load, falling back to initials:", src); }}
        style={{ ...base, objectFit: "cover", background: T.bg2 }} />
    );
  }
  return (
    <div data-testid="person-mark" title={title || name || ""} aria-hidden="true"
      style={{
        ...base,
        background: tint || "var(--org-accent, " + T.greenDk + ")",
        color: tintFg || (tint ? T.ink : "var(--org-accent-fg, " + T.white + ")"),
        fontSize: Math.max(9, Math.round(size * 0.4)),
        fontWeight: 800, letterSpacing: "0.02em",
      }}>
      {personInitials(name, kind)}
    </div>
  );
}

// ── BUILD-94 FIRST RUN — THE GREETING AN ORG GETS ONCE ─────────────────────
// A new organisation's first sign-in is the one moment where the product gets
// to say "this is yours" before it says anything else. It fires ONCE per user
// (the server stamps `welcomed_at`; localStorage is only a same-session
// guard), and everything on it is the organisation's own: their name, their
// mission in their words, and — where they have one — a motif that draws the
// thing they are actually about.
//
// IT STAYS INSIDE THE FOUR COLOURS. No confetti: the product's one celebration
// pattern is a gold moment (GoldMoment above, BUILD-33), and this is its
// larger sibling, not a different aesthetic. Brass, ink, cream, and the org's
// own accent — nothing else reaches the screen, and `prefers-reduced-motion`
// turns every movement off while still greeting.
// A motif is ONE path, drawn at whatever size and opacity the herd asks for.
// `box` is its intrinsic viewBox so a caller can scale it without distorting.
//
// PROVENANCE: the horse outline is traced from the reference silhouette
// Jonathan supplied (scratchpad/horse/ref.webp, traced by a contour follower
// in scratchpad/horse/trace.js). Five hand-drawn attempts produced a sheep, a
// deer and three ponies — the browser was the only thing that could tell me,
// and tracing the shape he actually wanted was the honest answer. If that
// reference came from a stock library, check its licence before this ships to
// anyone but a demo org.
const WELCOME_MOTIFS = {
  horse: {
    box: "0 0 298 193",
    d: "M271.0 0.0L269.0 10.0L270.0 14.0L276.0 20.0L281.0 30.0L293.0 40.0L298.0 47.0L295.0 54.0L290.0 57.0L286.0 57.0L282.0 52.0L271.0 51.0L260.0 47.0L253.0 47.0L249.0 51.0L241.0 80.0L242.0 90.0L240.0 106.0L236.0 114.0L253.0 135.0L266.0 147.0L267.0 153.0L271.0 160.0L288.0 184.0L290.0 193.0L279.0 190.0L279.0 181.0L273.0 177.0L271.0 171.0L262.0 157.0L252.0 147.0L225.0 128.0L218.0 125.0L215.0 126.0L210.0 135.0L201.0 163.0L178.0 185.0L163.0 190.0L154.0 189.0L148.0 182.0L149.0 175.0L110.0 145.0L109.0 140.0L116.0 126.0L115.0 121.0L107.0 129.0L100.0 131.0L84.0 141.0L73.0 144.0L65.0 149.0L56.0 160.0L47.0 181.0L31.0 187.0L26.0 187.0L27.0 181.0L30.0 176.0L34.0 175.0L37.0 177.0L45.0 169.0L57.0 135.0L68.0 132.0L79.0 123.0L79.0 90.0L81.0 80.0L85.0 73.0L83.0 71.0L80.0 71.0L77.0 76.0L74.0 72.0L69.0 85.0L68.0 82.0L64.0 80.0L61.0 83.0L54.0 85.0L47.0 92.0L41.0 107.0L40.0 105.0L34.0 114.0L24.0 123.0L11.0 128.0L23.0 112.0L23.0 99.0L12.0 117.0L5.0 124.0L1.0 126.0L6.0 121.0L6.0 115.0L0.0 120.0L15.0 99.0L19.0 90.0L21.0 79.0L35.0 67.0L33.0 65.0L29.0 68.0L31.0 65.0L30.0 64.0L25.0 64.0L22.0 66.0L29.0 60.0L44.0 57.0L53.0 57.0L89.0 63.0L112.0 56.0L153.0 60.0L173.0 59.0L192.0 46.0L182.0 40.0L186.0 42.0L190.0 41.0L184.0 37.0L189.0 39.0L197.0 38.0L200.0 34.0L196.0 30.0L206.0 27.0L211.0 23.0L207.0 22.0L213.0 21.0L215.0 19.0L209.0 17.0L204.0 18.0L209.0 16.0L235.0 17.0L241.0 13.0L248.0 11.0L248.0 9.0L251.0 8.0L260.0 9.0L268.0 1.0L269.0 3.0L270.0 1.0ZM143.0 116.0L142.0 115.0L140.0 117.0L136.0 126.0L130.0 133.0L128.0 138.0L128.0 146.0L132.0 151.0L148.0 163.0L160.0 178.0L164.0 178.0L167.0 182.0L173.0 177.0L180.0 174.0L192.0 162.0L194.0 154.0L194.0 141.0L198.0 130.0L198.0 123.0L163.0 122.0L144.0 116.0Z",
  },
};

// THE HERD. One horse crossing an empty screen was a lone pony; a herd
// streaming past is what an equine programme actually looks like. Depth is
// done the way depth is always done — the far ones are smaller, fainter and
// slower — and they LOOP, because a greeting whose screen empties out while
// she is still reading looks broken rather than finished.
// NEGATIVE delays, so every horse starts PART-WAY ACROSS and the herd is
// already running the instant the screen appears. Positive delays leave an
// empty screen for the first several seconds and then a bunch arriving
// together — which is exactly the wrong first impression, and the only three
// seconds most people will ever see.
const HERD = [
  { scale: 0.34, bottom: "31%", opacity: 0.10, dur: "17s",   delay: "-12.2s" },
  { scale: 0.46, bottom: "22%", opacity: 0.13, dur: "14s",   delay: "-2.1s"  },
  { scale: 0.58, bottom: "13%", opacity: 0.16, dur: "11.5s", delay: "-5.2s"  },
  { scale: 0.72, bottom: "6%",  opacity: 0.20, dur: "9.5s",  delay: "-8.4s"  },
  { scale: 0.52, bottom: "26%", opacity: 0.13, dur: "12.5s", delay: "-3.8s"  },
  { scale: 0.92, bottom: "1%",  opacity: 0.24, dur: "8s",    delay: "-4.8s"  },
  { scale: 0.64, bottom: "17%", opacity: 0.17, dur: "10.5s", delay: "-0.5s"  },
];

export function FirstRunWelcome({ firstName, orgName, mission, motif, words = [], line, nextStep, logo, funds = [], onDone }) {
  const [leaving, setLeaving] = useState(false);
  const close = () => { setLeaving(true); setTimeout(() => onDone && onDone(), 420); };
  // Escape closes it, like every other takeover in the product.
  useEffect(() => {
    const onKey = e => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const art = WELCOME_MOTIFS[motif] || null;

  return (
    <div className={`fr-welcome${leaving ? " fr-leaving" : ""}`} role="dialog" aria-modal="true"
      aria-label={`Welcome to Steward, ${firstName || ""}`} data-testid="first-run-welcome"
      style={{
        position: "fixed", inset: 0, zIndex: 900, background: T.ink,
        display: "flex", alignItems: "center", justifyContent: "center", padding: 24, overflow: "hidden",
      }}>
      {/* A soft warm centre, so the ink is a lit room rather than a flat wall.
          This replaced a sweeping band that read as a green smear with a hard
          edge down the middle of the screen — a vignette has no edge to see. */}
      <div aria-hidden="true" style={{
        position: "absolute", inset: "-20%", pointerEvents: "none",
        background: "radial-gradient(ellipse 55% 45% at 50% 42%, rgba(201,168,76,0.10), rgba(201,168,76,0.03) 45%, transparent 70%)",
      }}/>
      {art && HERD.map((hh, i) => (
        <div key={i} className="fr-horse" aria-hidden="true"
          style={{ position: "absolute", bottom: hh.bottom, left: 0, opacity: hh.opacity,
                   animationDuration: hh.dur, animationDelay: hh.delay }}>
          <svg viewBox={art.box} style={{ width: Math.round(300 * hh.scale), display: "block", color: T.gold500 }}>
            <path d={art.d} fill="currentColor" fillRule="evenodd"/>
          </svg>
        </div>
      ))}

      <div className="fr-card" style={{ position: "relative", maxWidth: 620, textAlign: "center", zIndex: 2 }}>
        {/* CKRH-1 — THEIR mark, on a light plaque. A logo drawn straight onto
            the ink loses every dark colour in it, and most nonprofit logos have
            one: the plaque is how a logo is presented everywhere else it is
            presented, and it keeps the screen inside the four colours while the
            only brand on it is genuinely theirs. */}
        {logo && (
          <div className="fr-logo" style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            background: T.white, borderRadius: 16, padding: "18px 26px", marginBottom: 22,
            boxShadow: "0 10px 30px rgba(0,0,0,0.28)",
          }}>
            <img src={logo} alt={orgName || "Organization logo"}
              style={{ maxWidth: 220, maxHeight: 76, display: "block" }}/>
          </div>
        )}
        {orgName && (
          <div className="fr-eyebrow" style={{
            fontSize: 11, fontWeight: 800, 
            color: T.gold500, marginBottom: 18,
          }}>{orgName}</div>
        )}
        <div className="fr-title" style={{
          fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 54, lineHeight: 1.08,
          color: T.bg, letterSpacing: "-0.02em", marginBottom: 6,
        }}>
          Welcome, {firstName || "and hello"}.
        </div>
        <div className="fr-rule" aria-hidden="true" style={{
          height: 3, width: 76, background: T.gold500, margin: "20px auto 22px", borderRadius: 2,
        }}/>
        {/* CKRH-1 — ONE SENTENCE, NOT TWO. An org that has written its own line
            gets that line here, in the display face, and its mission statement
            does NOT also appear: a mission is a paragraph written for funders,
            and at 390 it ran to seven lines and buried the one warm sentence
            underneath it. The greeting is the org talking to its own person, so
            the sentence it wrote for her outranks the one it wrote for a grant
            application. With no line of its own, the mission still speaks. */}
        {line ? (
          <div className="fr-line" style={{
            fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 26, lineHeight: 1.45,
            color: T.bg, marginBottom: 26, maxWidth: 440, marginLeft: "auto", marginRight: "auto",
          }}>{line}</div>
        ) : mission ? (
          <div className="fr-line" style={{
            fontFamily: "'DM Serif Display',Georgia,serif", fontSize: 21, lineHeight: 1.5,
            color: T.sage400, marginBottom: 18, fontStyle: "italic",
          }}>&ldquo;{mission}&rdquo;</div>
        ) : null}
        {words.length > 0 && (
          <div className="fr-words" style={{
            display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap", marginBottom: 26,
            fontSize: 12, fontWeight: 700, color: T.gold300,
          }}>
            {words.map((w, i) => <span key={w}>{i > 0 && <span style={{ opacity: 0.5, marginRight: 14 }}>·</span>}{w}</span>)}
          </div>
        )}
        {/* Steward talking about Steward — only when the org has said nothing of
            its own. Saying both is how a calm screen becomes a busy one. */}
        {!line && (
          <div className="fr-sub" style={{ fontSize: 15, lineHeight: 1.65, color: T.sage400, marginBottom: 30, maxWidth: 460, marginLeft: "auto", marginRight: "auto" }}>
            This is yours. Your people, your giving, and the next conversation waiting to be picked back up,
            all in one place, in your words.
          </div>
        )}
        {/* What is ALREADY here, named. Funds come from the org's own rows, so
            this is never a promise — it is a description of the account she is
            about to open. */}
        {funds.length > 0 && (
          <div className="fr-funds" style={{
            display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginBottom: nextStep ? 22 : 30,
          }}>
            {funds.map(f => (
              <span key={f} style={{
                border: "1px solid rgba(240,237,230,0.22)", borderRadius: 999, padding: "7px 14px",
                fontSize: 12.5, fontWeight: 600, color: T.sage400, background: "rgba(240,237,230,0.05)",
              }}>{f}</span>
            ))}
          </div>
        )}
        {/* ONE next step. Never a list: a first run that opens with three things
            to do is a to-do list, and she has not seen the product yet. */}
        {nextStep && (
          <div className="fr-next" style={{
            border: "1px solid rgba(201,168,76,0.34)", borderRadius: 14, padding: "14px 18px",
            marginBottom: 30, textAlign: "left", display: "flex", gap: 12, alignItems: "flex-start",
            background: "rgba(201,168,76,0.07)", maxWidth: 460, marginLeft: "auto", marginRight: "auto",
          }}>
            <span aria-hidden="true" style={{
              fontSize: 10, fontWeight: 800, 
              color: T.gold500, paddingTop: 3, whiteSpace: "nowrap",
            }}>Next</span>
            <span style={{ fontSize: 14, lineHeight: 1.6, color: T.bg }}>{nextStep}</span>
          </div>
        )}
        <button onClick={close} data-testid="first-run-go" autoFocus style={{
          background: T.greenDk, border: "none", borderRadius: 12, padding: "14px 34px",
          color: T.white, fontSize: 15, fontWeight: 800, cursor: "pointer", letterSpacing: "0.01em",
        }}>Show me</button>
      </div>
    </div>
  );
}
