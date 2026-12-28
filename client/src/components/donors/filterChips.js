// donors/filterChips.js · FIX-102 item 3. EVERY FILTER THAT IS ON, IN WORDS.
//
// One chip per filter, read from the list's one filter object (lib/listFilters.js), and what to change to take it off.
// A condition that is one of the panel's quick choices reads as that choice ("Last gift 1 to 2 years ago"), not as its
// dates. The Filters panel reads the same quick choices from here, so the two never disagree.
import { fmtFull } from "../../lib/money";
import { STAGES } from "../shared";
import { DESIGNATION_OPTS } from "../donorShared";
import { displayDate } from "../../../../shared/displayDate.js";
import { CLOSENESS } from "../../../../shared/engagementWeights.js";

export const EMPTY_WHERE = { join: "and", conditions: [] };

// The where param for a request, or "" when there is nothing to filter by.
export function whereParam(where) {
  if (!where || !Array.isArray(where.conditions) || !where.conditions.length) return "";
  return JSON.stringify({ join: where.join === "or" ? "or" : "and", conditions: where.conditions });
}

// The chip's words: "Zip is 40502", "Last gift between Jan 1, 2026 and today".
export function chipText(cond, byKey) {
  const f = byKey[cond.field];
  const label = f ? f.label : cond.field;
  // LIST-6: the notes filter reads as what it is, "Notes or tags: 'gala'".
  if (cond.field === "text") return `${f ? f.label : "Notes or tags"}: '${String(cond.value ?? "")}'`;
  const op = f && f.filter ? (f.filter.ops || []).find(o => o.op === cond.op) : null;
  const opLabel = op ? op.label : cond.op;
  const input = op ? op.input : "text";
  const v = cond.value;
  let val = "";
  if (input === "none") val = "";
  else if (input === "daterange") val = `${v && v.from ? displayDate(v.from) : "any time"} to ${v && v.to ? displayDate(v.to) : "today"}`;
  else if (input === "moneyrange") val = `${v && v.from !== "" && v.from != null ? fmtFull(Number(v.from)) : "$0"} and ${v && v.to !== "" && v.to != null ? fmtFull(Number(v.to)) : "any amount"}`;
  else if (input === "zipmiles") val = `${v && v.miles} miles of ${v && v.zip}`;
  else if (input === "select") { const o = ((f && f.filter && f.filter.options) || []).find(x => String(x.value) === String(v)); val = o ? o.label : String(v); }
  else if (input === "money") val = Number.isFinite(Number(v)) ? fmtFull(Number(v)) : String(v);
  else if (input === "date") val = displayDate(v) || String(v);
  else val = String(v);
  return [label, opLabel, val].filter(Boolean).join(" ");
}

// ── the quick choices ───────────────────────────────────────────────────────
// The day a year before (or two) the org's today, for Last gift.
const yearsBack = (today, n) => { const [y, m, d] = String(today).split("-").map(Number); const t = new Date(Date.UTC(y - n, m - 1, d)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };
const shift = (s, n) => { const t = new Date(s + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// 12 months: on or after a year ago. 1 to 2 years: the year before that. Over 2 years: on or before two years ago. No day is in two.
const spanOf = today => ({ y1: yearsBack(today, 1), from12: shift(yearsBack(today, 2), 1), to12: shift(yearsBack(today, 1), -1), y2: yearsBack(today, 2) });

export const LAST_GIFT = [["12m", "In the last 12 months", "Last gift in the last 12 months"], ["1to2", "1 to 2 years ago", "Last gift 1 to 2 years ago"], ["2y", "Over 2 years ago", "Last gift over 2 years ago"], ["never", "No gift yet", "No gift yet"]];
export const THIS_YEAR = [["gave", "Gave this year"], ["not", "Not yet this year"]];
export function lastGiftCond(v, today) {
  const S = spanOf(today);
  return v === "12m" ? { field: "last_gift_date", op: "after", value: S.y1 }
    : v === "1to2" ? { field: "last_gift_date", op: "between", value: { from: S.from12, to: S.to12 } }
    : v === "2y" ? { field: "last_gift_date", op: "before", value: S.y2 }
    : v === "never" ? { field: "last_gift_date", op: "blank" } : null;
}
export const thisYearCond = v => (v === "gave" ? { field: "this_year", op: "gte", value: "0.01" } : v === "not" ? { field: "this_year", op: "lte", value: "0" } : null);
// Which quick choice a condition is: its key, or "" for one she built herself.
export function quickOf(c, today) {
  if (!c) return "";
  if (c.field === "this_year") return c.op === "gte" && Number(c.value) === 0.01 ? "gave" : c.op === "lte" && Number(c.value) === 0 ? "not" : "";
  if (c.field === "tags") return c.op === "is" ? String(c.value) : "";
  if (c.field !== "last_gift_date" || !today) return "";
  const S = spanOf(today);
  if (c.op === "after" && c.value === S.y1) return "12m";
  if (c.op === "between" && c.value && c.value.from === S.from12 && c.value.to === S.to12) return "1to2";
  if (c.op === "before" && c.value === S.y2) return "2y";
  return c.op === "blank" ? "never" : "";
}

// PARITY-1's tags and the engagement word, as one choice: [group, [[value, words, the chip's words], …]].
export const STATUS_GROUPS = [
  ["Giving level", [["level:general", "General"], ["level:mid", "Mid"], ["level:major", "Major"]].map(x => [...x, "Giving level: " + x[1]])],
  ["Lifecycle", [["lifecycle:new", "New"], ["lifecycle:current", "Current"], ["lifecycle:recaptured", "Recaptured"], ["lifecycle:lapsing", "Lapsing"], ["lifecycle:lapsed", "Lapsed"], ["retained:1", "Retained"]].map(x => [...x, "Status: " + x[1]])],
  ["Engagement", CLOSENESS.map(c => ["closeness:" + c.key, c.label, "Engagement: " + c.label])],
  ["Giving", [["given:never", "Has never given", "Has never given"]]],
];

export const NO_OWNER = "none";
export function filterChips(LF, where, { fields = [], team = [], today = "" } = {}) {
  const byKey = Object.fromEntries((fields || []).map(f => [f.key, f]));
  const out = [];
  const one = (key, text, patch, testid) => out.push({ key, text, patch, testid });
  if (String(LF.search || "").trim()) one("search", `Search: ${LF.search.trim()}`, { search: "" });
  if (LF.owner) one("owner", LF.owner === NO_OWNER ? "No owner" : `Owner: ${(team.find(u => u.id === LF.owner) || {}).name || "someone no longer on your team"}`, { owner: "" });
  if (LF.stage) one("stage", `Stage: ${(STAGES.find(s => s.id === LF.stage) || {}).label || LF.stage}`, { stage: "" });
  if (LF.status) { const hit = STATUS_GROUPS.flatMap(g => g[1]).find(x => x[0] === LF.status); one("status", hit ? hit[2] : LF.status, { status: "" }); }
  if (LF.designation) one("designation", `Planned giving: ${(DESIGNATION_OPTS.find(x => x[0] === LF.designation) || [])[1] || LF.designation}`, { designation: "" });
  if (LF.household) one("household", "One household", { household: "" }, "dir-household");
  if (LF.fromImport) one("import", "Brought in by one import", { fromImport: "" }, "dir-from-import");
  const conds = (where && where.conditions) || [];
  conds.forEach((c, i) => {
    const k = quickOf(c, today);
    const text = c.field === "last_gift_date" && k ? LAST_GIFT.find(x => x[0] === k)[2] : c.field === "this_year" && k ? THIS_YEAR.find(x => x[0] === k)[1]
      : c.field === "tags" && k ? `Tag: ${k}` : chipText(c, byKey);
    out.push({ key: "where-" + i, text, join: i > 0 && where.join === "or" ? "or" : "", patch: { where: whereParam({ join: where.join, conditions: conds.filter((_, j) => j !== i) }) } });
  });
  return out;
}
