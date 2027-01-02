// page-layers/PageFacts.jsx · FIX-69 item 1. WHAT THE EMAIL EDITOR SHOWS ABOUT AN EMAIL, SHOWN ABOUT A PAGE.
//
//   PageFields      the Fields tab: every line the page fills in from her records,
//                   with what it says today, so she can see which words are hers
//                   and which Steward keeps true for her.
//   PageFacts       the facts panel ("This page"), the right pane's counterpart to
//                   the email's This email: its look, address, where gifts go,
//                   whether it takes gifts, what a giver is promised, published.
//   PAGE_DARK_CSS,  Dark mode: how a phone browser that darkens websites draws the
//   darkSentence    page. A dark look is left as it is (those browsers leave a
//                   dark page alone), and the sentence says so.
//   asSentence      Preview as a person: a page shows every visitor the same words
//                   and numbers, and the sentence says that plainly.
//
// Every value is read from what the editor already holds (the same payload the
// live page is built from); nothing here fetches.
import { T } from "../shared";
import { Sec, paneNote } from "../email-builder/controls";
import { LOOKS } from "../../../../shared/looks.js";

const usd = n => "$" + (Math.round(Number(n) || 0)).toLocaleString("en-US");
const dateWords = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : ""; };
const firstOf = p => (p && p.name ? String(p.name).trim().split(/\s+/)[0] : "");

// The address a donor types, without the scheme.
export function pageAddress(surface, orgSlug, pageSlug) {
  if (!orgSlug || !pageSlug) return "";
  const host = typeof window !== "undefined" ? window.location.host : "";
  const path = surface === "volunteer" ? `/volunteer-page/${orgSlug}/${pageSlug}` : surface === "membership" ? `/membership-page/${orgSlug}/${pageSlug}` : `/give/${orgSlug}/${pageSlug}`;
  return host + path;
}

function Row({ label, value, testid }) {
  return (
    <div data-testid={testid} style={{ display: "flex", gap: 10, padding: "6px 0", borderTop: "1px solid " + T.hair, fontSize: 13, lineHeight: 1.45 }}>
      <span style={{ flex: "0 0 104px", color: T.ink3 }}>{label}</span>
      <span style={{ flex: 1, minWidth: 0, color: T.ink, overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

// ── THE FIELDS TAB ────────────────────────────────────────────────────────
export function PageFields({ surface, truth, memData, volData, as }) {
  const t = truth || {};
  const rows = [];
  if (surface === "give") {
    rows.push(["Tax line", t.taxLine || "Needs your legal name, EIN and receipt address in Settings, or hide the tax line."]);
    rows.push(["Receipt line", t.receiptLine || "Secure checkout."]);
    rows.push(["Goal bar", t.bar ? `${usd(t.bar.raised)} of ${usd(t.bar.goal)}, counted from this page's gifts` : "No goal set, so no bar shows."]);
    if (t.donorsLine) rows.push(["Givers", t.donorsLine]);
    rows.push(["Card fee", t.fee ? "Donors can cover the card fee (on in Settings)." : "Off: donors aren't offered the card fee."]);
  }
  if (surface === "membership") {
    const levels = (memData && Array.isArray(memData.levels)) ? memData.levels : [];
    rows.push(["Levels", levels.length ? levels.map(l => `${l.name} ${usd(l.price)}`).join(" · ") : "No levels yet: add them in Memberships."]);
    if (memData && memData.members && memData.members.sentence) rows.push(["Members", memData.members.sentence]);
  }
  if (surface === "volunteer") {
    const shifts = (volData && Array.isArray(volData.shifts)) ? volData.shifts : [];
    rows.push(["Shifts", shifts.length ? `${shifts.length} ${shifts.length === 1 ? "shift" : "shifts"} people can sign up for` : "No shifts yet: add them under Shifts."]);
  }
  rows.push(["Visitor's name", as && as.name ? `Shows nowhere on the page, so ${firstOf(as)} sees what everyone sees.` : "Shows nowhere on the page: every visitor sees the same page."]);
  return (
    <div data-testid="page-fields" style={{ padding: "12px 16px 24px" }}>
      <div style={paneNote}>Steward fills these in from your records and keeps them true when the records change. The rest of the words are yours.</div>
      <div style={{ marginTop: 10 }}>{rows.map(([k, v]) => <Row key={k} label={k} value={v} testid={"page-field-" + k.toLowerCase().replace(/[^a-z]+/g, "-")} />)}</div>
    </div>
  );
}

// ── THE FACTS PANEL ───────────────────────────────────────────────────────
// FIX-82 item 3: a fund with no public name isn't offered to donors, and the editor says so in one line.
export function unnamedFundsLine(funds) {
  const n = (funds || []).filter(f => f && !f.retired_at && !String(f.public_name || "").trim());
  if (!n.length) return "";
  return `${n.length === 1 ? `${n[0].name} has` : `${n.length} funds have`} no public name, so donors aren't offered ${n.length === 1 ? "it" : "them"} until ${n.length === 1 ? "it has one" : "each has one"} (Finance › Funds).`;
}

export function PageFacts({ surface, lookKey, meta, truth, address, fundName, funds, memData, volData }) {
  const t = truth || {};
  const look = LOOKS[lookKey] || LOOKS.evening;
  const published = meta && meta.publishedAt ? dateWords(meta.publishedAt) : "";
  // FIX-150: open or not is the server's state (the list's rule). The date is only said when there is one.
  const open = !["draft", "archived"].includes(meta?.pageState?.status || "draft");
  const rows = [["Look", look.label]];
  if (address) rows.push(["Address", open ? address : `${address} (opens when you publish)`]);
  if (surface === "give") {
    rows.push(["Gifts go to", fundName || "No fund chosen, so gifts are unrestricted."]);
    if (unnamedFundsLine(funds)) rows.push(["Funds donors see", unnamedFundsLine(funds)]);
    rows.push(["Takes gifts", meta && meta.takesGifts === false ? (meta.notTakingWhy || "Not yet.") : "Yes, by card through Stripe."]);
    rows.push(["Receipts", t.receipts ? "Emailed to each giver right away." : "Not promised: the page says only Secure checkout."]);
  }
  if (surface === "membership") rows.push(["Levels", String(((memData && memData.levels) || []).length)]);
  if (surface === "volunteer") rows.push(["Shifts", String(((volData && volData.shifts) || []).length)]);
  rows.push(["Published", !open ? (meta?.pageState?.status === "archived" ? "No: it's archived." : "Not yet: it's a draft.") : published ? `Live since ${published}.` : "Live now."]);
  return (
    <Sec testid="page-facts">
      <div>{rows.map(([k, v]) => <Row key={k} label={k} value={v} testid={"page-fact-" + k.toLowerCase().replace(/[^a-z]+/g, "-")} />)}</div>
    </Sec>
  );
}

// ── DARK MODE ─────────────────────────────────────────────────────────────
// A browser that darkens websites flips light grounds and dark words and leaves
// photos as they are: invert the page, then invert every picture back.
export const PAGE_DARK_CSS = `[data-page-dark="1"]{filter:invert(1) hue-rotate(180deg)}
[data-page-dark="1"] img,[data-page-dark="1"] video,[data-page-dark="1"] picture,[data-page-dark="1"] [style*="background-image"]{filter:invert(1) hue-rotate(180deg)}`;
export const lookIsDark = lookKey => !!(LOOKS[lookKey] && LOOKS[lookKey].dark);
export function darkSentence(lookKey) {
  const look = LOOKS[lookKey] || LOOKS.evening;
  return look.dark
    ? `Dark mode: ${look.label} is already dark, so a phone set to dark shows it just as it is.`
    : `Dark mode: how a phone browser that darkens websites (Samsung Internet does by default) draws this ${look.label} page.`;
}

// ── PREVIEW AS A PERSON ───────────────────────────────────────────────────
export function asSentence(as) {
  const first = firstOf(as);
  return first ? `Previewing as ${as.name}: a page shows every visitor the same words and numbers, so nothing on it is ${first}'s own.` : "";
}

