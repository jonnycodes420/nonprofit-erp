// shared/lineKey.js · One line of an imported file, as a key. FIX-112: a line of a report can hold two gifts (a person's,
// and their company's match: `part`), so the second has a key of its own.
export const lineKey = r => `${r.sheet}:${r.line}${r.part ? `#${r.part}` : ""}`;
