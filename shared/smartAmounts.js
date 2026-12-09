// shared/smartAmounts.js — GIVE-2 §3. WHICH AMOUNTS THE FORM OFFERS.
//
// ── THE DEFAULT LADDER IS A GUESS ABOUT SOMEBODY ELSE'S DONORS ─────────────
// `DEFAULT_AMOUNTS_CENTS` in formConfig.js is $25 / $50 / $100 / $250, which is
// a sensible guess and is nobody's actual data. Two things are known and are
// not being used:
//
//   · A RETURNING DONOR arriving by their own personal link has a gift history.
//     Their last gift is a far better first button than $25, and a step up from
//     it is the ask that raises more.
//   · AN ORG has a distribution. A food bank whose typical gift is $35 and a
//     capital campaign whose typical gift is $2,500 should not open on the same
//     four buttons.
//
// ── WHAT THIS MODULE MAY NOT DO ────────────────────────────────────────────
// It reads the DONOR'S OWN HISTORY and the ORG'S OWN GIFTS. Nothing else. No
// wealth screening, no capacity estimate, no third-party data — that is
// PROSPECT-1 and it is a different build with a different set of promises. A
// suggested amount here is arithmetic on money the org already received, and
// the sentence it shows says exactly that.
//
// ── AND THE ORG ALWAYS WINS ────────────────────────────────────────────────
// A form with its own `amountsCents` set keeps them. Smart amounts are opt-in
// per form (`smartAmounts: true`), and the settings screen states in words how
// the amounts are chosen when they are on. A fundraiser who typed four numbers
// is not overruled by a median.
//
// Pure: integer cents, no DB, no clock, no network.

// ── THE FRIENDLY AMOUNTS ───────────────────────────────────────────────────
// A ladder is only useful if its rungs are amounts a person recognises. $37
// computed from a median is a number a form should never print: it reads as a
// price, not an ask. Every suggestion is snapped to this list, which is the
// 1 / 2.5 / 5 progression most giving forms use, extended both ways.
// 1 / 1.5 / 2 / 2.5 / 3.5 / 5 / 7.5 in every decade, so the rungs stay evenly
// spaced all the way up. The gaps matter: the first cut skipped $2,000 and
// $3,000, and a donor whose largest gift was $2,000 was asked for $5,000 —
// one rung in the list is one ask, and a missing rung is a 150% jump.
export const FRIENDLY_CENTS = Object.freeze([
  500, 1000, 1500, 2000, 2500, 3500, 5000, 7500,
  10000, 15000, 20000, 25000, 35000, 50000, 75000,
  100000, 150000, 200000, 250000, 350000, 500000, 750000,
  1000000, 1500000, 2000000, 2500000, 3500000, 5000000, 7500000, 10000000,
]);

export const MIN_SUGGESTION_CENTS = FRIENDLY_CENTS[0];
export const MAX_SUGGESTION_CENTS = FRIENDLY_CENTS[FRIENDLY_CENTS.length - 1];

// The nearest friendly amount AT OR ABOVE the number handed in, because every
// use of this is an ask and an ask rounds up. The one exception is the donor's
// own last gift, which is snapped DOWN when it sits between rungs so the first
// button is never more than they gave last time (`snapDown`).
export function toFriendlyCents(cents, { snapDown = false } = {}) {
  const c = Math.round(Number(cents) || 0);
  if (!Number.isFinite(c) || c <= 0) return null;
  if (c >= MAX_SUGGESTION_CENTS) return MAX_SUGGESTION_CENTS;
  if (c <= MIN_SUGGESTION_CENTS) return MIN_SUGGESTION_CENTS;
  if (snapDown) {
    let best = FRIENDLY_CENTS[0];
    for (const f of FRIENDLY_CENTS) { if (f <= c) best = f; else break; }
    return best;
  }
  return FRIENDLY_CENTS.find(f => f >= c) ?? MAX_SUGGESTION_CENTS;
}

// SWEEP-1 · THE ONE ROUNDING FOR A SUGGESTED ASK (Jonathan, 31 Oct): an ask
// a person would say out loud. Under $1,000 to the nearest $25, under $10,000
// to the nearest $250, from $10,000 to the nearest $1,000: $24,422 asks
// $24,000, $4,180 asks $4,250, $612 asks $600. Any ask at all is at least $25
// (a $10 gift would otherwise round to an ask of nothing). Every suggested ask
// reads this: Home's moves (insights.js), the profile, Atlas and the call
// list (suggestedAskCents). A monthly amount, a sponsor's level and a pledge's
// balance are not suggestions and keep their own numbers.
export function naturalAskCents(cents) {
  const c = Math.round(Number(cents) || 0);
  if (!Number.isFinite(c) || c <= 0) return 0;
  const step = c < 100000 ? 2500 : c < 1000000 ? 25000 : 100000;
  return Math.max(2500, Math.round(c / step) * step);
}

// The next rung up, and the one after it. `steps` away.
function rungAbove(cents, steps = 1) {
  const i = FRIENDLY_CENTS.indexOf(cents);
  if (i < 0) return null;
  return FRIENDLY_CENTS[Math.min(FRIENDLY_CENTS.length - 1, i + steps)] ?? null;
}

const uniqAscending = list => [...new Set(list.filter(c => Number.isInteger(c) && c > 0))].sort((a, b) => a - b);

// ── A RETURNING DONOR'S OWN LADDER ─────────────────────────────────────────
// Their last gift, a step up, and a bigger step. Three buttons, not four: the
// point of arriving by a personal link is that the form already knows, and a
// fourth button is a fourth decision.
//
// `lastGiftCents` is THEIR OWN last gift through this org, which the caller
// looked up for the donor the personal link identified. Nothing is suggested
// from a gift of nothing.
export function ladderFromLastGift(lastGiftCents) {
  const exact = Math.round(Number(lastGiftCents) || 0);
  if (!Number.isFinite(exact) || exact < MIN_SUGGESTION_CENTS) return null;
  // THE FIRST BUTTON IS THEIR OWN NUMBER, not the nearest round one. "That, a
  // step up, and a bigger step" is what the brief asks for, and "that" means
  // the $120 they actually gave — snapping it to $100 both loses money and
  // loses the recognition, which is the whole point of a personal link. The
  // two steps above it come off the friendly ladder, so $120 reads
  // $120 / $150 / $200.
  const base = Math.min(exact, MAX_SUGGESTION_CENTS);
  const nextUp = FRIENDLY_CENTS.filter(c => c > base).slice(0, 2);
  const amounts = uniqAscending([base, ...nextUp]);
  if (amounts.length < 2) return null;         // already at the top of the ladder
  return {
    amountsCents: amounts,
    // THE SENTENCE. It names what it is built from, in the donor's own terms,
    // because a form that quietly knows your last gift and does not say so is a
    // form that feels like it has been reading your post.
    source: "donor_history",
    sentence: `These start from your last gift of ${dollars(lastGiftCents)}.`,
    defaultIndex: 1,                           // the step up is pre-selected, not the repeat
  };
}

// ── THE ORG'S OWN DISTRIBUTION ─────────────────────────────────────────────
// Four buttons from percentiles of the org's own recorded gifts through this
// form (or the org, when the form is new): the typical gift, and three asks
// above it. Percentiles rather than a mean, because one $50,000 gift moves a
// mean and moves nothing a form should do differently.
//
// `giftCentsList` is every gift the caller decided counts — already filtered,
// already in cents. Fewer than `MIN_SAMPLE` gifts is not a distribution, and
// the honest answer is to say so and let the default ladder stand.
export const MIN_SAMPLE = 8;

// The top suggested amount is at most this many times the first one.
export const MAX_LADDER_SPREAD = 10;

export function ladderFromDistribution(giftCentsList, { count = 4, scope = null } = {}) {
  const sorted = (giftCentsList || []).map(c => Math.round(Number(c) || 0)).filter(c => c > 0).sort((a, b) => a - b);
  if (sorted.length < MIN_SAMPLE) {
    return { amountsCents: null, source: "too_few", sampleSize: sorted.length,
             sentence: `Not enough gifts yet to tell. ${sorted.length === 1 ? "One gift" : `${sorted.length} gifts`} is not a pattern, so the form keeps the amounts you set.` };
  }
  const at = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
  const median = at(0.5);
  const base = toFriendlyCents(median);
  if (!base) return { amountsCents: null, source: "too_few", sampleSize: sorted.length, sentence: "" };
  // The typical gift, then the 75th and 90th percentiles snapped up, then one
  // rung past the top of those. Duplicates collapse, which is correct: an org
  // whose gifts are nearly all $25 gets $25 / $35 / $50 / $75 from the rungs
  // rather than $25 four times.
  // ── THE LADDER MAY NOT SPAN THE WHOLE DISTRIBUTION ───────────────────────
  // The 90th percentile of a real nonprofit's gifts is a long way from the
  // middle one: Harborlight's median is $126 and its p90 is in the thousands,
  // so the first cut of this offered $150 / $500 / $3,500 / $5,000. That is not
  // a ladder, it is a list of four unrelated asks, and a donor meeting it
  // presses "Another amount". The browser walk on the year-end campaign page
  // found it.
  //
  // So the top rung is capped at ten times the first. Ten is the widest spread
  // that still reads as one ladder, and an org whose big gifts really are
  // thirty times its middle one is better served by the ask being plausible
  // than by the ask being its own 90th percentile.
  const ceiling = base * MAX_LADDER_SPREAD;
  const capped = c => (c != null && c > ceiling ? toFriendlyCents(ceiling, { snapDown: true }) : c);
  const wanted = uniqAscending([base, capped(toFriendlyCents(at(0.75))), capped(toFriendlyCents(at(0.9)))]);
  const amounts = [...wanted];
  let guard = 0;
  while (amounts.length < count && guard++ < 20) {
    const next = rungAbove(amounts[amounts.length - 1], 1);
    // AND THE FILLER OBEYS THE CEILING TOO. Capping the percentiles and then
    // padding past the cap is capping nothing: it produced $150 / $500 /
    // $1,500 / $2,000 off a $126 median, a thirteen-fold spread, on the first
    // run after the cap went in. Three buttons inside the ceiling beat four
    // that leave it.
    if (!next || amounts.includes(next) || next > ceiling) break;
    amounts.push(next);
  }
  return {
    amountsCents: uniqAscending(amounts).slice(0, count),
    source: "org_distribution",
    sampleSize: sorted.length,
    medianCents: median,
    // HONEST-10 item 3: the sentence names its population, so "337" is never read against another screen's count.
    sentence: `Chosen from this organization's own gifts: the middle of the ${sorted.length.toLocaleString("en-US")} gifts given in the last 24 months${scope === "this form" ? " through this form" : ""} was ${dollars(median)}. Credits, refunds, gifts dated after today and gifts from people since deleted are left out.`,
    defaultIndex: 1,
  };
}

// ── THE ASK FROM A DONOR'S HISTORY ─────────────────────────────────────────
// GIVE-2 §3 is the form's ladder. This is the same arithmetic in the other
// direction and it belongs in the same file: the single amount a development
// director should ASK a donor for, shown with its working. ENGAGE-1 §3 owns the
// screen; the arithmetic is here so there is one place it lives.
//
// From the donor's OWN history only: their largest gift, the average of their
// last three, and whether that average is rising. Never from wealth or capacity
// data.
// PROSPECT-1 — the next friendly amount above this one (the ask, one step up).
export function nextFriendlyAbove(cents) { return rungAbove(toFriendlyCents(cents), 1) ?? cents; }

// ── ASKS-2 · THE STEP UP IS ONE STEP FROM THE ASK, NOT FROM A ROUNDED-UP RUNG ──
// A customer's donor (largest $35,712, last three averaging $13,397 and
// rising) was asked $75,000: the anchor was rounded UP to the $50,000 rung and
// then stepped one more rung, 2.1 times their largest gift. A director reads
// that as a computer number and stops trusting every ask.
// Now the step starts from the natural ask of the anchor (naturalAskCents) and
// lands on the first STEP rung at least a quarter above it, never above 1.5
// times the anchor. The step rungs are finer than the form's ladder (above
// $10,000 the friendly rungs are $25,000 apart): 1 / 1.25 / 1.5 / 1.75 / 2 /
// 2.5 / 3 / 3.5 / 4 / 4.5 / 5 / 6 / 7 / 7.5 / 8 / 9 in every decade, kept only
// where the rung is itself a natural ask, so $36,000 steps to $45,000, $2,750
// to $3,500 and $250 to $350.
export const STEP_FACTOR = 1.25;
export const STEP_CEILING = 1.5;
const STEP_MANTISSAS = [100, 125, 150, 175, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900];
export const STEP_RUNGS_CENTS = Object.freeze((() => {
  const out = [];
  for (let decade = 1000; decade <= MAX_SUGGESTION_CENTS; decade *= 10) {   // $10, $100, … each times 1 … 9
    for (const m of STEP_MANTISSAS) { const c = Math.round(decade * m / 100); if (c >= 2500 && c <= MAX_SUGGESTION_CENTS) out.push(c); }
  }
  // Only rungs that are themselves natural asks ($30 and $12,500 are not).
  return [...new Set(out)].filter(c => naturalAskCents(c) === c).sort((a, b) => a - b);
})());
// One step up from `fromCents` (a natural ask), never above STEP_CEILING times
// `anchorCents`: the first step rung at least STEP_FACTOR above it; failing
// that the ceiling itself rounded DOWN to a natural amount; failing that
// (a $10 gift already asks the $25 minimum), no step.
export function stepUpCents(fromCents, anchorCents = fromCents) {
  const from = Math.round(Number(fromCents) || 0);
  if (!(from > 0)) return from;
  const ceiling = Math.floor(STEP_CEILING * (Math.round(Number(anchorCents) || 0) || from));
  const rung = STEP_RUNGS_CENTS.find(r => r > from && r >= from * STEP_FACTOR && r <= ceiling);
  if (rung) return rung;
  const unit = ceiling < 100000 ? 2500 : ceiling < 1000000 ? 25000 : 100000;
  const down = Math.floor(ceiling / unit) * unit;
  return down > from ? down : from;
}

// WIRE-1 addendum: `stepUp` false holds a rising donor at their own level (the
// friendly rung at or above what they have given). The caller passes false when
// Room to give is Not yet known, so the ask never claims more room than the
// record shows, and `holdWords` says why in the same sentence.
export function suggestedAskCents({ largestCents = 0, lastThreeCents = [], stepUp = true, holdWords = "" } = {}) {
  const three = (lastThreeCents || []).map(c => Math.round(Number(c) || 0)).filter(c => c > 0).slice(0, 3);
  const largest = Math.max(0, Math.round(Number(largestCents) || 0));
  if (!largest && !three.length) return null;
  const avgThree = three.length ? Math.round(three.reduce((a, b) => a + b, 0) / three.length) : 0;
  // RISING means the most recent of the three is above the oldest of them. The
  // caller hands them newest-first, which is the order every gift list in this
  // product is already in.
  const rising = three.length >= 2 && three[0] > three[three.length - 1];
  const anchor = Math.max(largest, avgThree);
  if (!(anchor > 0)) return null;
  const held = rising && !stepUp;
  // SWEEP-1: held at their level, the ask is their level, rounded the one way
  // (naturalAskCents). ASKS-2: a step up is one step from that natural ask,
  // never above 1.5 times the anchor (stepUpCents), and every step rung is natural.
  const base = naturalAskCents(anchor);
  const ask = rising && stepUp ? stepUpCents(base, anchor) : base;
  const bits = [];
  if (largest) bits.push(`Largest gift ${dollars(largest)}`);
  if (avgThree) bits.push(`last ${three.length === 1 ? "gift was" : `${three.length} averaged`} ${three.length === 1 ? dollars(avgThree) : wholeDollars(avgThree)}${rising ? " and rising" : ""}`);
  return {
    askCents: ask,
    // THE MATH IN ONE LINE, which is the brief's own requirement and the
    // difference between a suggestion a fundraiser trusts and a number a
    // computer produced.
    sentence: `${bits.join(", ")}: ask ${dollars(ask)}${held && holdWords ? `, ${holdWords}` : ""}.`,
    largestCents: largest,
    avgLastThreeCents: avgThree,
    rising,
    held,
  };
}

// ── A MONTHLY ASK, from what they give in a year (WIRE-1 addendum) ─────────
// "Ask about monthly giving" with a one-time-sized number beside it asked a
// $4,863-a-year donor for $7,500 a month. A monthly ask is their own year
// divided by twelve: their usual gift times how many times a year they give
// (from their own rhythm, at most twelve), rounded to an amount a person would
// say out loud ($5 steps under $50, $10 under $250, $25 under $1,000, then $100).
export function monthlyAskCents({ usualGiftCents = 0, giftsPerYear = 0, cadenceWords = "" } = {}) {
  const usual = Math.round(Number(usualGiftCents) || 0);
  const per = Math.min(12, Math.max(0, Number(giftsPerYear) || 0));
  if (!(usual > 0) || !(per > 0)) return null;
  const annual = Math.round(usual * per);
  const m = annual / 12;
  const step = m < 5000 ? 500 : m < 25000 ? 1000 : m < 100000 ? 2500 : 10000;
  const ask = Math.max(500, Math.round(m / step) * step);
  return {
    askCents: ask, monthly: true, annualCents: annual,
    sentence: `Usual gift ${dollars(usual)}${cadenceWords ? `, ${cadenceWords}` : ""}: about ${dollars(annual)} a year, so ask ${dollars(ask)} a month.`,
  };
}

// `en-US`, named. Whole dollars when the amount is whole, which every friendly
// rung is — a suggested ask of "$2,500.00" reads like an invoice.
// LOAD-1: the two formatters made once. A new Intl.NumberFormat per call was
// the most expensive line on the web under load (Insights reads every gift).
const USD_WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const USD_CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
// POLISH-5 · whole dollars for a sentence or a summary ("last 3 averaged
// $10,833"). Cents belong to one gift or one receipt, which is `dollars`.
export function wholeDollars(cents) {
  return USD_WHOLE.format(Math.round((Number(cents) || 0) / 100));
}
export function dollars(cents) {
  const c = Math.round(Number(cents) || 0);
  return (c % 100 === 0 ? USD_WHOLE : USD_CENTS).format(c / 100);
}

