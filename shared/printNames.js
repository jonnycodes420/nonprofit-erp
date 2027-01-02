// shared/printNames.js · FIX-200. NAMES FOR THE ANNUAL REPORT: WHAT PRINTS, IN WHAT ORDER, AND THE WORDS AROUND IT.
//
// The screen, Copy and the CSV all read this, so the list on screen is the list on paper. Nothing here is ever handed an
// email, and `copyText` and `csvRows` are never handed an amount: they read names and level names only.

// Every reason to ask, in the order a home is filed under.
export const ASK_GROUPS = [
  { kind: "changed", title: "Changed since you answered", all: false },
  { kind: "name", title: "Need a name", all: false },
  { kind: "died", title: "Somebody has died", all: true },
  { kind: "case", title: "Capitals and small letters", all: true },
  { kind: "notes", title: "More than a name on the record", all: true },
  { kind: "joint", title: "Two records for one couple", all: true },
  { kind: "spouse", title: "A spouse on the record", all: true },
  { kind: "fund", title: "Sent by a giving fund", all: true },
  { kind: "client", title: "Marked as a client", all: true },
  { kind: "many", title: "More than two people at home", all: true },
  { kind: "anon", title: "Somebody at home gave anonymously", all: true },
];
export const ANONYMOUS_LINE = "And our anonymous donors";
export const LEVELS_MAX = 20;
// No answer holds more names than this (tests/security.test.js holds every list to it). The counts are always of the whole list.
export const ROWS_MAX = 500, ASK_FIRST = 25, OFF_FIRST = 50;
// Nor does one save, or one Undo, take more than this.
export const ANSWERS_MAX = 500;

const n = x => Number(x).toLocaleString("en-US");
export const count = (x, one, many) => `${n(x)} ${x === 1 ? one : many}`;
export const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

const highestFirst = levels => [...(levels || [])].sort((a, b) => b.fromCents - a.fromCents);

// The rows that print, each under the highest level it reaches: { sections: [{ name, fromCents, range, rows }], below: [rows] }.
// A level nobody is in is left out. With no levels, one section with no name.
export function placed(rows, levels) {
  const print = rows.filter(r => !r.ask && !r.off), L = highestFirst(levels);
  if (!L.length) return { sections: print.length ? [{ name: "", range: "", rows: print }] : [], below: [] };
  const at = L.map(() => []), below = [];
  for (const r of print) { const i = L.findIndex(l => r.cents >= l.fromCents); (i < 0 ? below : at[i]).push(r); }
  return { sections: L.map((l, i) => ({ name: l.name, fromCents: l.fromCents, range: rangeWords(l, L[i - 1]), rows: at[i] })).filter(s => s.rows.length), below };
}
// "$1,000 to $4,999": a level's whole dollars. One that starts partway through a dollar says its cents.
function rangeWords(level, above) {
  if (!above) return `${usd(level.fromCents)} and up`;
  const whole = level.fromCents % 100 === 0 && above.fromCents % 100 === 0, top = usd(above.fromCents - (whole ? 100 : 1));
  return level.fromCents > 0 ? (top === usd(level.fromCents) ? top : `${usd(level.fromCents)} to ${top}`) : `Under ${usd(above.fromCents)}`;
}

// The list in the parts the screen shows: "ask:<kind>", "off", and "level:<cents>" ("level:" with no levels).
const levelPart = s => `level:${s.fromCents ?? ""}`;
function partsOf(rows, levels) {
  const { sections, below } = placed(rows, levels), ask = rows.filter(r => r.ask);
  return { sections, below, parts: new Map([
    ...ASK_GROUPS.map(g => [`ask:${g.kind}`, ask.filter(r => r.why[0].kind === g.kind)]), ["off", rows.filter(r => r.off)], ...sections.map(s => [levelPart(s), s.rows])]) };
}
// The next names of one part, after the ones the screen has.
export const morePart = (rows, levels, part, skip) => (partsOf(rows, levels).parts.get(part) || []).slice(skip, skip + ROWS_MAX);
// A fresh answer has only the first names of each part again. This reads on, so every part she had opened with Show more is
// open as far as it was. opened: { part: how many names were showing }; readPart(part, skip) answers the next ones.
export async function openAsFar(d, opened, readPart) {
  const more = await Promise.all(Object.entries(opened).map(async ([part, want]) => {
    const first = (partsOf(d.rows, d.levels).parts.get(part) || []).length, got = [];
    while (first + got.length < want) { const next = await readPart(part, first + got.length); if (!next.length) break; got.push(...next); }
    return got.slice(0, Math.max(0, want - first));
  }));
  return { ...d, rows: [...new Map([...d.rows, ...more.flat()].map(r => [r.id, r])).values()] };
}
// The one button that answers a whole group: the names it sends, and what it says.
export function asShown(rows, total) {
  const list = rows.slice(0, ANSWERS_MAX);
  return { rows: list, label: `Print ${list.length < rows.length ? "the first" : list.length < total ? "these" : "all"} ${list.length} as shown` };
}
// The first names of every part, never more than ROWS_MAX together, and how many there are of each in all. What the
// questions leave is shared between the levels: a short level shows whole, and the long ones split the rest.
export function firstPage(rows, levels) {
  const { sections, below, parts } = partsOf(rows, levels), take = new Set();
  for (const [part, of] of parts) if (!part.startsWith("level:")) of.slice(0, part === "off" ? OFF_FIRST : ASK_FIRST).forEach(r => take.add(r));
  let room = ROWS_MAX - take.size;
  [...sections].sort((a, b) => a.rows.length - b.rows.length).forEach((s, i, all) => {
    const some = s.rows.slice(0, Math.floor(room / (all.length - i)));
    some.forEach(r => take.add(r)); room -= some.length;
  });
  below.slice(0, room).forEach(r => take.add(r));
  return { rows: rows.filter(r => take.has(r)), counts: {
    ready: sections.reduce((m, s) => m + s.rows.length, 0), ask: Object.fromEntries(ASK_GROUPS.map(g => [g.kind, parts.get(`ask:${g.kind}`).length])),
    off: parts.get("off").length, below: below.length, sections: sections.map(s => ({ part: levelPart(s), name: s.name, range: s.range, fromCents: s.fromCents, count: s.rows.length })) } };
}

// What Copy puts on the clipboard: the level's name, then one name a line. Names only.
export function copyText(sections, anonymousLine) {
  const parts = sections.map(s => [s.name, ...s.rows.map(r => r.name)].filter(Boolean).join("\n"));
  return withAnonymous(parts.join("\n\n"), anonymousLine);
}
export const withAnonymous = (text, on) => [text, on ? ANONYMOUS_LINE : ""].filter(Boolean).join("\n\n");
// The same, as the CSV's rows: [level, name].
export function csvRows(sections, anonymousLine) {
  return [["Level", "Name"], ...sections.flatMap(s => s.rows.map(r => [s.name, r.name])), ...(anonymousLine ? [["", ANONYMOUS_LINE]] : [])];
}

// Why this can't be printed as a name, or "" when it can.
export function nameProblem(name) {
  const s = String(name || "").trim();
  if (!s) return "Type the name to print.";
  if (s.length > 200) return "Keep the name under 200 characters.";
  if (/\S@\S/.test(s)) return "That's an email address. Type the name to print.";
  if (!/\p{L}/u.test(s)) return "That has no letters in it. Type the name to print.";
  return "";
}

// Levels as she typed them ([{ name, from }]) -> { levels: [{ name, fromCents }] } or { problem }. Empty lines are ignored.
// `centsOf` reads a typed amount (null when it can't).
export function readLevels(typed, centsOf) {
  const levels = [];
  for (const t of Array.isArray(typed) ? typed : []) {
    const name = String((t && t.name) || "").replace(/\s+/g, " ").trim(), from = String((t && t.from) ?? "").trim();
    if (!name && !from) continue;
    if (!name) return { problem: "Give this level a name." };
    if (name.length > 80) return { problem: "Keep each level's name under 80 characters." };
    const fromCents = from ? centsOf(from) : null;
    if (fromCents == null || fromCents < 0) return { problem: `Give ${name} its lowest amount.` };
    if (levels.some(l => l.fromCents === fromCents)) return { problem: `Two levels start at ${usd(fromCents)}. Change one.` };
    if (levels.some(l => l.name.toLowerCase() === name.toLowerCase())) return { problem: `Two levels are called ${name}. Change one.` };
    levels.push({ name, fromCents });
  }
  if (levels.length > LEVELS_MAX) return { problem: `Use ${LEVELS_MAX} levels or fewer.` };
  return { levels: highestFirst(levels) };
}
