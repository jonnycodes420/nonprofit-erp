// server/onboard/order.js · ORDER-1. THE ORDER SHE READS AND SIGNS, AS PURE RULES.
//
// Jonathan approved the mockup on 24 Nov 2026 (one link from "yes" to a card on file,
// instead of an e-sign vendor). He types the order when he makes the close link
// (the start link, ONBOARD-1): the plan, the price per month or per year, the setup
// fee or "Waived", the free days before the first charge, a note line, and who signs.
// The page shows exactly that, built here into one SNAPSHOT: every line and figure as
// shown. Its SHA-256 travels with the page; signing re-builds it and refuses a
// mismatch, so what she signed is what she saw (an edited order, or a page left open
// past midnight, reloads). The signed row keeps the snapshot and its hash; the PDF is
// drawn from the stored snapshot, never re-built.
//
// No database and no network here. The figures come from shared/numbers/orderFigures.
"use strict";
const crypto = require("crypto");
const { orderFigures, usd, usdCents } = require("../../shared/numbers/orderFigures");
// The term a quote names (SALES-3), in words. The quote and the order read them here.
const TERM_WORDS = { month_to_month: "Month to month", twelve_months: "Twelve months, then month to month" };
// HONEST-7 item 2 (fleet: "The same order says 'Term: Month to month' and 'Billed once a year' in adjacent lines"):
// the term follows how the plan is billed. A plan billed once a year runs twelve months and renews yearly, whatever
// term the quote carried; "Month to month" is only ever a monthly plan's. One function, read by the order and the quote.
const YEARLY_TERM = "Twelve months, renews yearly";
const termWordsFor = (term, interval) => (interval === "year" || interval === "yearly" ? YEARLY_TERM : TERM_WORDS[term] || TERM_WORDS.month_to_month);
const PRICING = require("../billing/pricing");
const TERMS = require("../../shared/terms.json");
const PAY = require("../../shared/billing/payByCheck");   // PAYCHECK-1

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_FREE_DAYS = 30;
// Stripe refuses a trial_end under 48 hours away, so the shortest free period is 3 days.
const MIN_FREE_DAYS = 3, MAX_FREE_DAYS = 365;
const DEFAULTS = {
  planName: "Steward, everything included",
  planDetail: "Donors, gifts and receipts, letters, events, volunteers, Atlas, giving pages, integrations. Unlimited users.",
  setupDetail: "We move your donor file in, connect Stripe, QuickBooks and Outlook, and spend an hour with your team.",
};
const MONTH_TO_MONTH = "Month to month. No long contract.";
// AGREE-1 item 4: an order whose first charge isn't the Agreement's thirty-day default says so on its
// first-charge line, in its own words (the Agreement: "Unless your order names a different date").
const OWN_DATE = "This is your first-charge date. It's set by this order, not the thirty-day default.";
// The short version of the terms, as the mockup has it. The full Terms are linked beside it.
const SHORT_TERMS = [
  "Your donors' data is yours. Export all of it any time, and we delete it when you leave.",
  "Steward never emails your donors unless someone at your organization presses Send.",
  MONTH_TO_MONTH,
  "Setup fees aren't refunded once setup has started.",
];

const clean = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
const AMOUNT_READER = require("../../shared/numbers/amount");   // MONEY-1: the one amount reader
const toCents = v => {
  if (v === "" || v == null) return null;
  if (/^\s*waived\s*$/i.test(String(v))) return 0;
  const c = AMOUNT_READER.centsOf(v);   // MONEY-1: the one reader
  return c == null ? NaN : c;
};

// What Jonathan typed → the order as stored (start_links.order_json), or an error.
// b: { planName, planDetail, interval, price, setupFee ("" | "Waived" | dollars), setupDetail,
//      freeDays, note, signerName, signerTitle, signerEmail, band }
function validateOrder(b = {}) {
  const planName = clean(b.planName, 120) || DEFAULTS.planName;
  const planDetail = clean(b.planDetail, 300) || DEFAULTS.planDetail;
  const interval = b.interval === "year" ? "year" : "month";
  const priceCents = toCents(b.price);
  if (priceCents == null || !Number.isFinite(priceCents) || priceCents <= 0)
    return { ok: false, error: "price_invalid", field: "price", message: `The ${interval === "year" ? "yearly" : "monthly"} price is an amount above zero, like 149.` };
  const fee = toCents(b.setupFee);
  if (fee != null && (!Number.isFinite(fee) || fee < 0))
    return { ok: false, error: "setup_fee_invalid", field: "setupFee", message: "The setup fee is an amount, or Waived." };
  const setupFeeCents = fee || null;   // 0 and empty are both Waived
  const setupDetail = clean(b.setupDetail, 300) || DEFAULTS.setupDetail;
  const freeDays = b.freeDays === "" || b.freeDays == null ? DEFAULT_FREE_DAYS : Number(b.freeDays);
  if (!DATE_RE.test(String(b.startOn || "")) && (!Number.isInteger(freeDays) || freeDays < MIN_FREE_DAYS || freeDays > MAX_FREE_DAYS))
    return { ok: false, error: "free_days_invalid", field: "freeDays", message: `Free days is a whole number from ${MIN_FREE_DAYS} to ${MAX_FREE_DAYS}.` };
  const note = clean(b.note, 300) || null;
  const signerName = clean(b.signerName, 200);
  const signerTitle = clean(b.signerTitle, 200);
  const signerEmail = clean(b.signerEmail, 320).toLowerCase();
  if (!signerName) return { ok: false, error: "signer_name_required", field: "signerName", message: "Who signs: their full name." };
  if (!EMAIL_RE.test(signerEmail)) return { ok: false, error: "signer_email_invalid", field: "signerEmail", message: "Who signs: a valid email." };
  const tier = PRICING.tierById(String(b.band || "")) || PRICING.TIERS[0];
  // PRICING-3: an order or quote written on a held band keeps it through an edit; its price is the one typed.
  if (!PRICING.TIERS.includes(tier) && !PRICING.LEGACY_TIERS.includes(tier)) return { ok: false, error: "invalid_band", field: "band", message: "Pick the size band (it sets the Stripe product)." };
  const order = { planName, planDetail, interval, priceCents, setupFeeCents, setupDetail, freeDays, note,
    signerName, signerTitle, signerEmail, tierId: tier.id };
  // SALES-6: an order made from a quote keeps the quote's day, list price and agreement through an edit.
  if (DATE_RE.test(String(b.startOn || ""))) { order.startOn = String(b.startOn); order.freeDays = null; }
  if (Number.isInteger(b.listCents) && b.listCents > 0) order.listCents = b.listCents;
  // ORDER-5 item 2: the reason a price is below list, as the quote said it ("Pilot price"), for the plan table.
  if (order.listCents && clean(b.listReason, 80)) order.listReason = clean(b.listReason, 80);
  if (b.fromQuote && typeof b.fromQuote === "object") order.fromQuote = { id: clean(b.fromQuote.id, 64), version: Number(b.fromQuote.version) || 1 };
  if (b.agreementVersion) order.agreementVersion = clean(b.agreementVersion, 40);
  // ORDER-2: the quote's term travels with a yearly order (a monthly order's page is unchanged).
  if (interval === "year" && TERM_WORDS[b.term]) order.term = b.term;
  return { ok: true, order };
}

// SW-2026-0007. `n` is this year's count so far plus one.
const orderNumber = (year, n) => `SW-${year}-${String(n).padStart(4, "0")}`;

function dateWords(at, tz) {
  try { return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: tz }); }
  catch { return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }); }
}
function dayOfMonth(at, tz) {
  try { return Number(new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: tz }).format(new Date(at))); }
  catch { return new Date(at).getUTCDate(); }
}
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"));
function monthDay(at, tz) {
  try { return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz }); }
  catch { return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" }); }
}

// THE SNAPSHOT: everything the page shows, in order, as words and cents. `at` is the
// moment it is for: now on the page, the signing instant on the stored row.
function buildSnapshot({ order, orderNumber: number, version, orgName, preparedBy, preparedAt, tz, at }) {
  const f = orderFigures(order, at, tz);
  const per = f.interval === "year" ? "year" : "month";
  const first = dateWords(f.firstChargeAt, tz);
  const dom = dayOfMonth(f.firstChargeAt, tz);
  const yearly = f.interval === "year";
  const termWords = yearly ? termWordsFor(order.term, f.interval) : null;
  const then = yearly
    ? `Then ${usd(f.priceCents)} every year on ${monthDay(f.firstChargeAt, tz)}, when it renews.${termWords ? ` Term: ${termWords}.` : ""}`
    : `Then ${usd(f.priceCents)} on the ${ordinal(dom)} of each month${dom > 28 ? " (the month's last day when it is shorter)" : ""}.`;
  // ORDER-2: a yearly price says plainly when it is billed and what it comes to a month.
  const billedOnce = yearly ? `${usd(f.yearlyCents)} a year, billed once on ${first} · that's ${usd(f.monthlyCents)} a month. ` : "";
  // SALES-6: below a list price the plan line says so, as the quote did.
  const list = order.listCents > f.priceCents ? ` List price ${usd(order.listCents)} / ${per}; this is the price agreed with Steward for ${orgName}.` : "";
  const lines = [
    { key: "plan", label: order.planName, detail: `${billedOnce}${order.planDetail}${list}`, cents: f.priceCents, amount: `${usd(f.priceCents)} / ${per}` },
    { key: "setup", label: "Hands-on setup", detail: order.setupDetail, cents: f.setupCents, amount: f.setupWaived ? "Waived" : usd(f.setupCents) },
    f.startOn
      ? { key: "free", label: `Until ${first}`, detail: `Starts the day you sign. Nothing is charged before ${first}; cancel any time before then and you pay nothing.`, cents: 0, amount: "$0" }
      : { key: "free", label: `First ${f.freeDays} days`, detail: `Starts the day you sign. Cancel any time before ${first} and you pay nothing.`, cents: 0, amount: "$0" },
  ];
  const ownDate = !!f.startOn || f.freeDays !== DEFAULT_FREE_DAYS;
  const total = {
    key: "first", label: `First charge, ${first}`, cents: f.firstChargeCents, amount: usd(f.firstChargeCents),
    detail: `${ownDate ? `${OWN_DATE} ` : ""}${f.setupWaived ? "" : `Your ${per === "year" ? "first year" : "first month"} and the ${usd(f.setupCents)} setup fee. `}${then} Cancel any time in two clicks from Settings.`,
  };
  return {
    orderNumber: number, version: Number(version) || 1, termsVersion: TERMS.version,
    orgName, preparedBy: preparedBy || "Steward", preparedOn: dateWords(preparedAt, tz), timeZone: tz,
    signer: { name: order.signerName, title: order.signerTitle || "", email: order.signerEmail },
    billingEmail: order.signerEmail,
    lines, total, note: order.note || null,
    figures: { priceCents: f.priceCents, interval: f.interval, setupCents: f.setupCents, freeDays: f.freeDays,
      firstChargeAt: f.firstChargeAt.toISOString(), firstChargeOn: first, firstChargeCents: f.firstChargeCents, todayCents: 0,
      // ORDER-2: a yearly order carries its billing and both figures (a monthly order's figures are as they were).
      ...(yearly ? { billing: f.billing, yearlyCents: f.yearlyCents, monthlyCents: f.monthlyCents } : {}) },
    // A yearly order isn't month to month: its short terms name the quote's term instead.
    shortTerms: yearly ? SHORT_TERMS.map(t => (t === MONTH_TO_MONTH ? `${termWords}. Billed once a year.` : t)) : SHORT_TERMS,
    // ORDER-5 item 3: every order refers to the Customer Agreement by link, version and sha256. Its body is
    // never on the page; it is added to the signed record (withAgreementText) so the PDF carries it whole.
    agreement: agreementFor(order.agreementVersion),
    // ORDER-5 item 2: the one-page order form, as words. Every figure is orderFigures'.
    plan: planTable(order, f, first, termWords),
    charges: { today: usdCents(0), firstOn: first, first: usdCents(f.firstChargeCents),
      reminder: `You get a reminder email seven days before ${first} with the amount, how you're paying, and a one-click cancel link.` },
    payment: { ways: PAY.WAYS },   // PAYCHECK-1: card, bank account and the check line, together
    boxes: boxesFor(f, first, monthDay(f.firstChargeAt, tz)),
    stewardSigns: `Steward Software LLC, signed when this order was issued, ${dateWords(preparedAt, tz)}`,
  };
}

// ORDER-5 item 2 · the plan table: plan, record band, the price with the list price struck through and its
// reason, the setup fee or "Waived" (the band's list setup struck through), billed, first charge, term.
function planTable(order, f, first, termWords) {
  const yearly = f.interval === "year";
  const tier = PRICING.tierById(order.tierId);
  const list = order.listCents > f.priceCents ? usd(order.listCents) : null;
  const bandSetup = tier && tier.setupUsd ? tier.setupUsd * 100 : 0;
  return {
    name: order.planName, detail: order.planDetail, band: tier ? tier.band : "",
    priceLabel: yearly ? "Yearly price" : "Monthly price",
    price: yearly ? `${usd(f.priceCents)} a year` : `${usd(f.priceCents)} a month`, list,
    reason: list ? (order.listReason || "Price agreed with Steward") : null,
    setupLabel: "One-time setup (moving your data in)",
    setup: f.setupWaived ? "Waived" : usd(f.setupCents),
    setupList: f.setupWaived && bandSetup ? usd(bandSetup) : null,
    billed: yearly ? "Once a year" : "Every month",
    firstCharge: first,
    term: termWordsFor(order.term, f.interval),
  };
}

// ORDER-5 item 2 · the three boxes, all required: the Agreement, auto-renewal on the date, and the charge.
function boxesFor(f, first, day) {
  const yearly = f.interval === "year";
  return {
    agreement: "Where this order and the Agreement differ on price, billing, first charge or term, this order governs.",
    renewal: yearly
      ? `I understand this plan renews every ${day} at the price above unless I cancel. I can cancel any time before ${first} and pay nothing.`
      : `I understand this plan renews every month from ${first} at the price above unless I cancel. I can cancel any time before ${first} and pay nothing.`,
    charge: "I authorize Steward to charge the card or bank account I add next for the amounts on this order, on the dates shown.",
    // PAYCHECK-1: the third box when she pays by check. She authorizes no charge.
    check: "I'll pay the amounts on this order by mailed check. Steward emails an invoice on each date shown, and charges no card or bank account.",
  };
}
// AGREE-1 item 3: the Agreement as it is NOW, not as it was when the quote was made. An order opened
// before a new version and signed after it shows, hashes and signs the new text (the page's stale
// check reloads it once). `sha256` is the whole document's, the one /public/agreement serves and
// terms_acceptances keeps, so the signed snapshot names exactly which version she agreed to.
function agreementFor(version) {
  const a = require("../billing/customerAgreement").agreement();
  return a.ok ? { version: a.version, sha256: a.sha256, url: "/agreement" } : { version: version || null, sha256: null, url: "/agreement" };
}
// The signed record, and only the signed record, carries the Agreement's text (without its paper signature
// block, agreementBlock.js) so the PDF and her emailed copy are complete. The page never does.
function withAgreementText(snapshot) {
  if (!snapshot.agreement) return snapshot;
  const a = require("../billing/customerAgreement").agreement();
  const text = a.ok && a.sha256 === snapshot.agreement.sha256 ? require("./agreementBlock").bodyOf(a.text).body : "";
  return { ...snapshot, agreement: { ...snapshot.agreement, text } };
}
// What the page is sent: never the Agreement's body (an older signed row may hold it).
function forPage(snapshot) {
  if (!snapshot || !snapshot.agreement || snapshot.agreement.text == null) return snapshot;
  const { text, ...rest } = snapshot.agreement;
  return { ...snapshot, agreement: rest };
}

// The hash is of the snapshot with its keys in a fixed order, so the same order always
// hashes the same, on the page, at signing and in a test.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v === undefined ? null : v);
}
const snapshotSha = s => crypto.createHash("sha256").update(canonical(s), "utf8").digest("hex");
// What the page SHOWS: the snapshot without the first charge's exact instant (the page shows
// its date). The stale check compares this one, so a page opened at 9:00 still signs at 9:05,
// and one opened before midnight on a 30-day order (a new date) reloads.
const shownSha = s => snapshotSha({ ...s, figures: { ...s.figures, firstChargeAt: null } });

// The order as text: what start_signatures.rendered_text holds, so Settings → Billing and
// ONBOARD-2's paper gate read an order signature the way they read every other.
function snapshotText(s) {
  const rows = [
    `# Steward order ${s.orderNumber}`,
    `For ${s.orgName}. Signing for the organization: ${s.signer.name}${s.signer.title ? `, ${s.signer.title}` : ""}. Billing email: ${s.billingEmail}.`,
    ...(s.customer ? [`Mailing address: ${s.customer.address || "not given"}. Phone: ${s.customer.phone || "not given"}. Billing contact: ${s.customer.billingName || s.signer.name}, ${s.customer.billingEmail || s.billingEmail}.`] : []),
    `## What you're getting`,
    ...s.lines.map(l => `**${l.label}: ${l.amount}.** ${l.detail}`),
    `**${s.total.label}: ${s.total.amount}.** ${s.total.detail}`,
    ...(s.note ? [s.note] : []),
    `## The short version of the terms`,
    ...s.shortTerms.map(t => `- ${t}`),
    ...(s.agreed && s.boxes ? [`## What was agreed`, ...["agreement", "renewal", "charge", "check"].filter(k => s.agreed[k]).map(k => `- [x] ${k === "agreement" ? `I've read the Steward Customer Agreement (version ${s.agreement ? s.agreement.version : ""}). ${s.boxes.agreement}` : s.boxes[k]}`)] : []),
    ...(s.payment ? [`## How you're paying`, s.payment.payBy === "check" ? `${PAY.PAYING_BY_CHECK}. ${PAY.CHECK_LINE}` : s.payment.ways.map(w => `- ${w.label}`).join("\n")] : []),
    `This order and the Terms of Service (version ${s.termsVersion}) at stewardapp.dev/terms.`,
    ...(s.agreement ? ["---", s.agreement.text.trim()] : []),
  ];
  return rows.join("\n\n");
}

// "Signed by the first customer's director on Nov 24, 2026 at 11:14 PM ET." Always Eastern, as the brief says.
function signedStamp(name, at) {
  const d = new Date(at);
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  return `Signed by ${name} on ${day} at ${time} ET`;
}
function updatedWords(at) {
  const d = new Date(at);
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`;
}

module.exports = { YEARLY_TERM, termWordsFor, OWN_DATE, agreementFor, withAgreementText, forPage, planTable, TERM_WORDS, DEFAULTS, DEFAULT_FREE_DAYS, SHORT_TERMS, TERMS_VERSION: TERMS.version, validateOrder, orderNumber,
  buildSnapshot, snapshotSha, shownSha, snapshotText, signedStamp, updatedWords, canonical, usd };
