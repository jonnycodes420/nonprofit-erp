// shared/supporterPage.js — MEMBERS-2. THE SHAPE OF "YOUR PAGE".
//
// One page per person per org. It is the only place a supporter ever has to
// go, and it holds only what that person has: a membership, tickets, shifts,
// a fundraiser page, gifts and receipts.
//
// THE RULE THIS FILE EXISTS FOR: a section with nothing in it does not
// render. Not an empty state, not a "you have no tickets" card — nothing.
// A member who has never volunteered should not be told, on their own page,
// about a part of the organisation they have no relationship with; a page
// that is four empty boxes and one real one reads as a page that is broken.
//
// Pure: no DB, no clock of its own, no network. It decides what shows and
// what each number's sentence says; routes/supporter.js renders it.

export const SECTIONS = [
  { key: "membership",  title: "Your membership" },
  { key: "tickets",     title: "Your tickets" },
  { key: "shifts",      title: "Your shifts" },
  { key: "fundraising", title: "Your fundraising" },
  { key: "giving",      title: "Your giving" },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
                "August", "September", "October", "November", "December"];

// "14 March" — how a person says a date out loud, and how the membership
// sentence has to read. Civil text in, civil text out: never through a Date.
export function dayWords(civil) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(civil == null ? "" : civil).slice(0, 10));
  if (!m) return "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}
export function dayWordsFull(civil) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(civil == null ? "" : civil).slice(0, 10));
  if (!m) return "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export const money = cents => {
  const n = Number(cents || 0) / 100;
  return (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};

// THE MEMBERSHIP SENTENCE. Level, status and the date, said once, in a
// sentence rather than a row of labelled fields — this is the first thing a
// member reads on their own page and "Status: active" is not English.
//
// `autoRenew` changes the verb and nothing else: a membership that renews
// itself "renews on"; one that does not "runs through", because telling
// somebody their membership renews when it is about to lapse is the one
// mistake on this page that costs the org a member.
export function membershipSentence({ levelName, status, expiresOn, autoRenew = false, term = "12_months" }) {
  const lvl = String(levelName || "").trim() || "Member";
  if (term === "lifetime" || !expiresOn) return `Your ${lvl} membership does not expire.`;
  const when = dayWords(expiresOn);
  if (status === "lapsed")    return `Your ${lvl} membership lapsed on ${when}.`;
  if (status === "cancelled") return `Your ${lvl} membership was cancelled.`;
  if (status === "grace")     return `Your ${lvl} membership ran out on ${when}. There is still time to renew it.`;
  return autoRenew
    ? `Your ${lvl} membership renews on ${when}.`
    : `Your ${lvl} membership runs through ${when}.`;
}

// "Member since March 2024." Its own sentence, because it is the one number
// on this page that is about the person rather than about the money.
export function memberSinceSentence(joinedOn) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(joinedOn || "").slice(0, 10));
  if (!m) return "";
  return `Member since ${MONTHS[Number(m[2]) - 1]} ${m[1]}.`;
}

// The sentence under the giving total. Every number on a Steward screen comes
// with the one sentence that says what it counts, and a supporter's own page
// is not an exception — it is the screen where being wrong is most expensive.
export function givingSentence({ year }) {
  return `Every gift you have given, newest first. The total is what you gave, less anything refunded, not what was deductible; each receipt states the deductible part${year ? ` for ${year}` : ""}.`;
}

// FIX-188: `standing` is recurringPlans.js donorStanding(). Only "charging" says the gift is running.
export function recurringSentence({ amountCents, interval, standing, nextOn }) {
  const per = { year: "a year", quarter: "every three months", week: "a week" }[interval] || "a month";
  const gift = `${money(amountCents)} ${per}`;
  if (standing === "charging") return nextOn ? `You give ${gift}. The next one is ${dayWords(nextOn)}.` : `You give ${gift}.`;
  if (standing === "past due") return `Your ${gift} gift did not go through. Updating your card starts it again.`;
  if (standing === "unpaid")   return `Your ${gift} gift did not go through.`;
  if (standing === "paused")   return `Your ${gift} gift is paused. Nothing is being charged.`;
  if (standing === "canceled") return `Your ${gift} gift is cancelled. Nothing more will be charged.`;
  return `We can't tell from here if your ${gift} gift is still running. The organization can tell you.`;
}

// FIX-188 · THE ROWS UNDER THE TOTAL ADD UP TO IT. A total brought in from an old system has no gifts of its own, and
// gifts on file from the days it covers are inside it already. So it is one last row: what is left of it once those
// are listed. When they come to more than it, they can't add up: the row is the whole old
// total, and the note says the total uses it in their place. Never "part of it": one gift alone can be more than it.
// oldCents: the total brought in. insideCents: the listed gifts it already covers. Null when there is no row.
export function earlierRow({ oldCents, insideCents = 0, through }) {
  const left = oldCents - insideCents, when = dayWordsFull(through);
  if (left === 0) return null;
  const words = also => `${also ? "Also given" : "Given"}${when ? ` through ${when}` : ""}, from earlier records`;
  if (left > 0) return { label: words(insideCents !== 0), cents: left, note: "" };
  return { label: words(false), cents: oldCents, note: "This is the amount in the organization's earlier records for that time. The total uses it in place of the gifts listed above from that time." };
}

// WHICH SECTIONS RENDER. `counts` is what the person actually has; a section
// is in the page only when its count is above zero. The order is fixed: it is
// the order of how close the thing is to happening.
export function sectionsFor(counts = {}) {
  return SECTIONS.filter(s => Number(counts[s.key] || 0) > 0);
}

// A page with nothing on it at all is not an empty page: it is a person whose
// email we know and whose records are somewhere else. Say so plainly rather
// than showing five headings and no content.
export function nothingYetLine(orgName) {
  return `There is nothing on your page yet. When ${orgName || "the organization"} records a membership, a ticket, a shift or a gift for you, it appears here.`;
}

export const CARD_SENTENCE = "Show this at the door. The code is read by the organization and says who you are; it carries nothing else.";
