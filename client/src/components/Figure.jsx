// FIX-2 A — EVERY NUMBER OPENS. The one figure component.
//
// Jonathan, 27 September: the dashboards were thin tiles and no number on them
// could be clicked. The rule since then is that every number Steward shows is
// a <Figure>: it takes its value, its kind (money, count, percent), its label,
// the sentence that defines it and a `source` — the name and filter of the
// rows that make it (figureSources.js on the server). Clicking it, or pressing
// Enter or Space on it, opens the one drill-through panel
// (MetricBreakdownPanel): the sentence, the rows, and a total that foots to
// the number on screen to the cent.
//
// A figure drawn without a source cannot open, and it says so: it renders
// `data-no-source`, which the dashboards' browser leg counts, and the number
// census (scripts/ci/build97-number-census.js, FIGURE_SOURCE_SCOPE) fails the
// battery on a <Figure> written without `source=` on an in-scope screen.
//
// Variants — one component, the places a figure is drawn:
//   tile    a headline figure under its label
//   inline  a number inside a sentence ("We are $800 ahead…")
//   cell    a row's figure, right-aligned
//   point   a point on a chart (an SVG circle), for the Board's line
import { createContext, useContext, useState, lazy, Suspense } from "react";
import { T, fmtFull, fmtTotal } from "./shared";
import { fmtCents } from "../lib/money";   // MIGRATE-1: `cents` always prints them, on a page that ties to the cent
import { displayDate } from "../../../shared/displayDate";
import { agoLabel } from "../lib/ago";   // FIX-72
import { apiFetch } from "../api";
import { retryImport } from "../lib/lazyRetry";
import { quietly } from "../lib/chunkReload.js";
// SWEEP-6 (PERF-1): the rows behind a figure load when it is opened.
const loadPanel = () => import("./MetricBreakdownPanel");
const MetricBreakdownPanel = lazy(() => retryImport(loadPanel));
// FIX-68 item 4: in hand ten seconds after the first number is on screen, so a number in a tab left open
// across a Ship opens on the first press. Never part of the page's own loading.
if (typeof window !== "undefined") setTimeout(() => quietly(loadPanel).catch(() => {}), 10000);

// The screen that draws figures says how a person row opens that person, once.
// HOTFIX-RHYTHM: `panelZ` lifts the rows above a modal the figure sits in (the readout).
export const FigureContext = createContext({ openPerson: null, panelZ: null });

const centsOf = v => Math.round((Number(v) || 0) * 100);

// REPORTS-4 · THE "?" ON EVERY FIGURE. One sentence, how it is counted (what
// counts as retained, what a refund does), on a press, without opening the
// rows. It sits BESIDE the figure's own button, never inside it.
export function FigureWhy({ definition, label, source, tile = false }) {
  const [on, setOn] = useState(false);
  const [said, setSaid] = useState(null);
  // A figure drawn without its own sentence says its source's, read on the
  // first press (the same sentence the drawer opens with).
  const open = () => {
    setOn(v => !v);
    if (!definition && said === null && source && source.key) {
      const q = Object.entries(source.params || {}).filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
      apiFetch(`/figures/${encodeURIComponent(source.key)}/rows?${q}${q ? "&" : ""}pageSize=1`)
        .then(r => setSaid(r.sentence || "")).catch(() => setSaid(""));
    }
  };
  const text = definition || said;
  if (!definition && !(source && source.key)) return null;
  return (
    <span style={{ position: tile ? "absolute" : "relative", ...(tile ? { top: 12, right: 12 } : {}), display: "inline-flex", verticalAlign: "middle", marginLeft: tile ? 0 : 4 }}>
      <button type="button" data-testid="figure-why" aria-label={`How ${label || "this figure"} is counted`} aria-expanded={on}
        onClick={e => { e.stopPropagation(); open(); }} onBlur={() => setOn(false)}
        style={{ width: 16, height: 16, borderRadius: 99, border: "1px solid " + T.bg3, background: T.white, color: T.ink3,
                 fontSize: 10, fontWeight: 800, lineHeight: "14px", padding: 0, cursor: "pointer", fontFamily: "inherit" }}>?</button>
      {on && <span role="tooltip" data-testid="figure-why-text"
        style={{ position: "absolute", zIndex: 60, top: 20, right: tile ? 0 : "auto", left: tile ? "auto" : -8, width: 240, maxWidth: "70vw",
                 background: T.inkFill, color: T.onFill, fontSize: 12, fontWeight: 400, lineHeight: 1.45, padding: "8px 10px", borderRadius: 8,
                 textTransform: "none", letterSpacing: 0, whiteSpace: "normal", textAlign: "left", boxShadow: "0 6px 18px rgba(var(--t-shade,15,26,18),0.25)" }}>{text || "Reading how it is counted…"}</span>}
    </span>
  );
}

export function Figure({ value, kind = "count", label, definition, source, blank, blankShort, blankWords, variant = "tile",
                         figureKey, abs = false, suffix = "", ago = false, unit, sub, cx, cy, r = 5, color, why = true, whole = false, cents = false, words }) {
  const [open, setOpen] = useState(false);
  const { openPerson, panelZ } = useContext(FigureContext);
  const isBlank = value === null || value === undefined;
  const shown = abs && !isBlank ? Math.abs(Number(value)) : value;
  const openable = !!(source && source.key);
  const data = {
    "data-figure": figureKey || label || "",
    "data-figure-key": figureKey || undefined,
    "data-source-key": openable ? source.key : undefined,
    // FIX-60: what the figure is drawn as and what it opens, so the truth
    // check can ask the source whether a money figure is money (tests/lib/units.js).
    "data-kind": kind,
    "data-source-params": openable && source.params ? JSON.stringify(source.params) : undefined,
    "data-no-source": openable ? undefined : "",
    "data-cents": kind === "money" && !isBlank ? String(centsOf(value)) : undefined,
    "data-value": isBlank ? "" : String(value),
  };
  const text = isBlank ? blankWords || "None yet"   // SWEEP-5: a blank figure says so in words; its reason stays under it. FIX-324: retention under the floor says its counts
    : kind === "money" ? (cents ? fmtCents(shown) : whole ? fmtTotal(shown) : fmtFull(shown))   // FUNDRAISING-2: `whole` drops cents on a big total
    : kind === "percent" ? `${shown}%`
    : kind === "date" ? displayDate(shown)   // FLOWS-15 item 3: a date answer reads as a date, never a number
    : ago ? agoLabel(shown)   // FIX-72: days since something, in words: "Today", "Yesterday", "3 days ago"
    : Number(shown).toLocaleString("en-US") + suffix;
  data["data-shown"] = text;   // FIX-60: the words drawn, for the units check
  const act = () => { if (openable) setOpen(true); };
  const onKey = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } };
  // FIX-298: the name starts with what is drawn, from the same words that are drawn, so the two can't differ.
  const aria = [`${label || "Figure"}, ${words || text}`, variant === "tile" && isBlank ? blankShort || blank : "", definition, openable ? "Opens the rows behind it" : ""]
    .filter(Boolean).map(x => (/[.?!]$/.test(String(x).trim()) ? String(x).trim() : String(x).trim() + ".")).join(" ");
  const panel = open && (
    <Suspense fallback={null}><MetricBreakdownPanel open onClose={() => setOpen(false)} title={label} explanation={definition}
      source={source} figure={{ value, kind, blank }} zIndex={panelZ || undefined} onSelectDonor={openPerson ? row => { setOpen(false); openPerson(row.donorId); } : undefined} /></Suspense>
  );

  if (variant === "point") {
    return (
      <g>
        <circle cx={cx} cy={cy} r={r} fill={color || T.greenText} stroke={T.bgCard} strokeWidth={2}
          role="button" tabIndex={0} aria-label={aria} onClick={act} onKeyDown={onKey}
          style={{ cursor: openable ? "pointer" : "default" }} {...data}>
          <title>{`${label || "Figure"}, ${text}`}</title>
        </circle>
        {panel}
      </g>
    );
  }

  if (variant === "inline" || variant === "cell") {
    return (
      <>
        {/* FIX-8 Part B.4 — THE DOTTED UNDERLINE IS A HOVER STATE, NOT A
            PERMANENT MARK. It was drawn in brass under every figure on every
            screen, always on: a fifth place the one attention colour was
            spent on chrome, and four of them in a row across the donor
            profile read as four things wanting to be noticed. The affordance
            is kept and moved to :hover and :focus-visible (`.figure-inline`
            in GlobalStyles), so a figure still says it opens at the moment
            somebody reaches for it. */}
        <button type="button" onClick={act} onKeyDown={onKey} title={definition} aria-label={aria} {...data}
          className={openable ? "figure-inline" : undefined}
          style={{ background: "none", border: "none", padding: 0, margin: 0, font: "inherit", color: "inherit",
                   cursor: openable ? "pointer" : "default",
                   fontWeight: variant === "cell" ? 700 : "inherit", whiteSpace: "nowrap", ...(words ? { textDecoration: "underline", textUnderlineOffset: 3 } : {}) }}>
          {words || text}{/* FIX-108: `words`, a link that opens the figure's rows ("See all 101") */}
        </button>
        {/* FIX-60: the noun a count counts ("3 grants") is `unit`, drawn between
            the number and its "?", so the "?" sits after what it explains and
            never splits "0 ? grants". Plain text, outside the button. */}
        {unit ? <span data-figure-unit="">{" " + unit}</span> : null}
        {/* POLISH-3: why={false} when the label above already carries the "?". */}
        {variant === "inline" && why && <FigureWhy definition={definition} label={label} source={source} />}
        {panel}
      </>
    );
  }

  // tile — the card, the figure as its button, and any line under it (a
  // retention cohort) outside the button, so a figure never nests in another.
  return (
    <div className="fig-tile" style={{ background: T.bgCard, border: "1px solid " + T.hair, borderRadius: 12, minWidth: 0,
                                       display: "flex", flexDirection: "column", containerType: "inline-size", position: "relative" }}>
      <FigureWhy definition={definition} label={label} source={source} tile />
      <button type="button" onClick={act} onKeyDown={onKey} title={definition} aria-label={aria} {...data}
        style={{ textAlign: "left", background: "transparent", border: "none", borderRadius: 12, width: "100%",
                 padding: "16px 18px 12px", cursor: openable ? "pointer" : "default", minWidth: 0,
                 display: "flex", flexDirection: "column", gap: 6, font: "inherit", color: T.ink }}>
        {/* SWEEP-4: room for the "?" pinned top-right: "Pledged · first year" ran into it */}
        <span style={{ fontSize: 11, color: T.ink3, fontWeight: 700, paddingRight: 22 }}>{label}</span>
        {/* Sized to the TILE (a container query), never broken across lines: a
            figure split as "$1,575.7 / 5" is a different number. */}
        <span style={{ fontFamily: "var(--font-serif)", fontSize: "clamp(22px, 14cqi, 34px)", lineHeight: 1.1, color: T.ink, whiteSpace: "nowrap" }}>{text}</span>
        {/* A BLANK IS SAID, NOT GUESSED, and it says when it will appear. */}
        {/* The tile says when in a few words; the panel says the whole sentence. */}
        {isBlank && (blankShort || blank) && <span style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.45 }}>{blankShort || blank}</span>}
      </button>
      {sub && <div style={{ padding: "0 18px 14px", fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{sub}</div>}
      {panel}
    </div>
  );
}

export default Figure;
