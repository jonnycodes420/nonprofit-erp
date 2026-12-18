// shared/pagePrePublish.js · DONOR-2. BEFORE YOU PUBLISH: EVERY PRINTED LINE, ITS CONDITION, AND WHETHER IT IS TRUE.
//
// The editor's right pane ends with this list, and the server's Publish asks the
// same function, so the screen and the refusal can never disagree:
//   · a LINE is something the page prints that is only true when a record holds
//     a fact (the tax line needs the legal name, EIN and receipt address; a
//     ticket's deductible part needs its fair-market value). `ok: false` blocks
//     Publish, and the line says what would make it true;
//   · a WARNING names something a person should confirm (a price the org typed
//     itself). A warning never blocks.
// DONOR-1's pageTruth (shared/lookTruth.js) decides what a giving page prints;
// this module only reads its answer, so a line is never judged twice.
//
// Pure: no database, no network, no DOM.
import { isHidden, toggleHidden } from "./pageLayers.js";
import DED from "./numbers/priceDeductible.js";   // the one deductible rule, on a price

const usd = c => "$" + (Math.round(Number(c) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const q = s => "“" + String(s || "").replace(/\s+/g, " ").trim() + "”";
// A quoted sentence that ends one of ours: the full stop inside the quote, US style.
const qEnd = s => "“" + String(s || "").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "") + ".”";
const WARN_CAP = 3;

// The deductible part of a ticket or a level, in integer cents: the one rule
// (shared/numbers/priceDeductible.js, the gift rule of deductible.js on a price), what was paid less what
// the person receives, never below nothing and never above the price. The event
// page, the membership page and this check all state this one number.
export const deductibleCents = (priceCents, fmvCents) => DED.priceDeductibleCents(priceCents, fmvCents);
const whole = v => DED.wholeCents(v);

// No truth handed in means the page draws no tax line of its own (a block page's
// footer, which shows only what Settings holds), so there is no line to judge.
function taxLine(x) {
  if (!x.truth) return null;
  if (isHidden(x.layers, "footer.tax") || isHidden(x.layers, "footer")) return null;
  const ok = !!(x.truth && x.truth.taxReady);
  return { id: "tax", says: "Tax line: your legal name and EIN",
    condition: ok ? "Your legal name, EIN and receipt address are on file." : "Needs your legal name, EIN and receipt address in Settings, or hide the tax line on this page.",
    ok, fix: ok ? null : { settings: "/app/settings?section=organization", hide: "footer.tax" } };
}

// A giving page (Classic or a look), and a peer-to-peer page, which is one.
function giveLines(x) {
  const lines = [], warnings = [];
  const t = x.truth || {};
  const tax = taxLine(x); if (tax) lines.push(tax);
  if (t.fee && !isHidden(x.layers, "ask.fee")) {
    const pct = t.fee.rate && typeof t.fee.rate.pct === "number" ? t.fee.rate.pct : null;
    lines.push({ id: "fee", says: "Fee line: donors can cover the card fee", condition: pct != null ? `Covering the fee is on in Settings, at your card rate of ${+(pct * 100).toFixed(2)}%${t.fee.rate.flatCents ? " + " + usd(t.fee.rate.flatCents) : ""}.` : "Covering the fee is on in Settings.", ok: true });   // pct is a fraction (shared/processingRates.js)
  }
  if (t.fullGiftLine) lines.push({ id: "full", says: "“" + t.fullGiftLine + "”", condition: "Your own words from Brand and photos.", ok: true });
  if (t.bar && !isHidden(x.layers, "ask.goal")) lines.push({ id: "bar", says: `Goal bar: ${usd(Math.round(t.bar.raised * 100))} of ${usd(Math.round(t.bar.goal * 100))}`, condition: "Counted from the gifts to this page's campaign, as Reports counts them.", ok: true });
  // What each amount buys: a line when every amount has its sentence; an amount
  // without one, and every sentence she typed herself, are hers to confirm.
  const amounts = Array.isArray(x.amountsCents) ? x.amountsCents.filter(c => Number.isInteger(c) && c > 0) : [];
  const impact = x.impact && typeof x.impact === "object" ? x.impact : {};
  const tilesShown = !isHidden(x.layers, "tiles");
  if (amounts.length && tilesShown) {
    const missing = amounts.filter(c => !impact[String(c)]);
    if (!missing.length) lines.push({ id: "amounts", says: "Every amount has a sentence of what it buys", condition: "Each sentence is yours, from The gift.", ok: true });
    else warnings.push({ id: "amounts", text: `${missing.map(usd).join(", ")} ${missing.length === 1 ? "has" : "have"} no sentence of what ${missing.length === 1 ? "it buys" : "they buy"}.` });
    const typed = amounts.filter(c => impact[String(c)]).slice(-WARN_CAP);
    for (const c of typed) warnings.push({ id: "price-" + c, text: `The ${usd(c)} tile says ${qEnd(impact[String(c)])} Confirm that price before it goes out.` });
  }
  return { lines, warnings };
}

// An event page: each priced ticket states its deductible part from its fair-market value.
function eventLines(x) {
  const lines = [], warnings = [];
  const tax = taxLine(x); if (tax) lines.push(tax);
  for (const tk of Array.isArray(x.tickets) ? x.tickets : []) {
    const price = whole(tk.priceCents);
    if (price <= 0) continue;
    const fmv = whole(tk.fmvCents);
    // What the page would print (the renderer hands it in), else the one rule.
    const stated = tk.statedDeductibleCents != null ? whole(tk.statedDeductibleCents) : deductibleCents(price, fmv);
    const fits = stated >= 0 && stated <= price && fmv >= 0 && fmv <= price;
    const taxOk = stated === 0 || !!(x.truth && x.truth.taxReady);
    lines.push({ id: "ticket-" + (tk.id || tk.name), says: `${q(tk.name)}: ${usd(stated)} of the ${usd(price)} price is tax-deductible`,
      condition: !fits ? `The deductible part can't be more than the ${usd(price)} it costs. Check its fair-market value in Events.`
        : !taxOk ? "A deductible part needs your legal name, EIN and receipt address in Settings."
        : `${usd(fmv)} is what each guest receives (its fair-market value, from Events).`,
      ok: fits && taxOk });
    if (tk.typedPrice) warnings.push({ id: "price-" + (tk.id || tk.name), text: `${q(tk.name)} costs ${usd(price)}. Confirm the price and what a guest receives before it goes out.` });
  }
  return { lines, warnings };
}

// A membership page: each level's deductible part, and the card's renewal.
function membershipLines(x) {
  const lines = [], warnings = [];
  const tax = taxLine(x); if (tax) lines.push(tax);
  for (const lv of Array.isArray(x.levels) ? x.levels : []) {
    const price = whole(lv.priceCents);
    if (price <= 0) continue;
    const stated = lv.statedDeductibleCents != null ? whole(lv.statedDeductibleCents) : deductibleCents(price, lv.fmvCents);
    const ok = stated >= 0 && stated <= price;
    lines.push({ id: "level-" + (lv.id || lv.name), says: `${q(lv.name)}: ${usd(stated)} is tax-deductible`, condition: ok ? "Its price less what a member receives, from Settings › Membership." : `The deductible part can't be more than the ${usd(price)} price.`, ok });
  }
  if (x.levels && x.levels.length) lines.push({ id: "card", says: "Member card: level and renewal date", condition: "Each member's renewal comes from their membership record; none is made up.", ok: true });
  return { lines, warnings };
}

// A volunteer page: open spots, the waitlist and the reminder.
function volunteerLines(x) {
  const lines = [], warnings = [];
  const shifts = Array.isArray(x.shifts) ? x.shifts : [];
  if (shifts.length) lines.push({ id: "spots", says: "Open spots on each shift", condition: "Counted from the sign-ups on each shift, as Volunteers counts them.", ok: true });
  // A shift with "Text a reminder" asks for a mobile. Since PARITY-3 every org's reminder is a DRAFT, written the day
  // before for each person confirmed, and a person sends it (routes/volunteerScheduling.js draftRemindersFor). Steward
  // sends no texts, so the page's promise holds only if somebody on the team texts: a warning, never a block.
  if (shifts.some(s => s.textReminder)) {
    lines.push({ id: "reminder", says: "“Mobile, for shift reminders (optional)”", condition: "The day before each shift Steward drafts a reminder for every person confirmed on it, and a person on your team sends it. The mobile goes on their record.", ok: true });
    warnings.push({ id: "texts", text: "Steward sends no texts. Confirm someone on your team will text the volunteers who give a mobile, or turn off Text a reminder on those shifts." });
  }
  return { lines, warnings };
}

// kind: "give" | "p2p" | "event" | "membership" | "volunteer" | "hours"
export function prePublish(kind, x = {}) {
  const r = kind === "event" ? eventLines(x) : kind === "membership" ? membershipLines(x)
    : kind === "volunteer" || kind === "hours" ? volunteerLines(x) : giveLines(x);
  const blockers = r.lines.filter(l => !l.ok).map(l => l.id);
  return { lines: r.lines, warnings: r.warnings, blocked: blockers.length > 0, blockers };
}

// A giving page's check from its payload (server/shared/givingPagePayload.js):
// the editor hands the draft's, and the server's Publish the same builder's, so
// the screen and the refusal read one answer. `design` is the normalized design
// (impact lines, trust lines hidden, layers). A Classic page prints its tax line
// in the trust panel, which hides it with "tax".
export function givingPageCheck(gp, design) {
  if (!gp) return null;
  const d = design || {};
  const classic = !(gp.look && gp.look.key && gp.look.key !== "classic");
  const layers = classic && Array.isArray(d.hide) && d.hide.includes("tax") ? toggleHidden(d.layers, "footer.tax", true) : d.layers;
  return prePublish(gp.p2pEnabled ? "p2p" : "give", { layers, truth: gp.look ? gp.look.truth : null, impact: d.impact || {}, amountsCents: gp.form && gp.form.amountsCents });
}

// The one sentence Publish refuses with.
export function blockedSentence(check) {
  const bad = (check && check.lines || []).filter(l => !l.ok);
  if (!bad.length) return "";
  return `This page can't be published while ${bad.length === 1 ? "one line it prints isn't" : bad.length + " lines it prints aren't"} true: ${bad.map(l => l.says).join("; ")}.`;
}
