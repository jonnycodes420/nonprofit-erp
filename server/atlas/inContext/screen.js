// server/atlas/inContext/screen.js · ATLAS-14 item 1. ATLAS KNOWS THE SCREEN.
//
// Every page tells Atlas what it shows (client/src/lib/atlasScreen.js): the
// record open, the list with its filters and the rows picked, the report and
// its settings, the import and its set-aside rows, the duplicates on Data
// health, and every figure drawn on it (each <Figure> carries its source, its
// parameters and the cents it shows). So "this donor", "these 12", "this
// report" and "why is this number" mean exactly what is on screen.
//
// A figure is never worked out here. Each one is asked again of its own source
// through GET /figures/:source/rows, as the person (the route's own permission
// checks apply), and the answer says the source's value and its sentence. When
// the value is not the one on screen, it says both: the screen is older than
// the records, never "about".
"use strict";

const ID = /^[A-Za-z0-9_:.-]{1,80}$/;
const KEY = /^[a-z0-9][a-z0-9-]{0,60}$/;
const PAGES = new Set(["home", "donors", "profile", "reports", "import", "finance", "health", "fundraising", "other"]);
const ids = (v, max) => (Array.isArray(v) ? v : []).map(String).filter(x => ID.test(x)).slice(0, max);
const plain = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const words = (v, max = 120) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);

// What the browser sent, held to its shape. Anything else is dropped, never trusted.
function clean(raw) {
  const s = plain(raw);
  const out = { page: PAGES.has(s.page) ? s.page : "other" };
  if (ID.test(String(s.donorId || ""))) out.donorId = String(s.donorId);
  if (ID.test(String(s.giftId || ""))) out.giftId = String(s.giftId);
  if (ID.test(String(s.importId || ""))) out.importId = String(s.importId);
  const l = plain(s.list);
  if (Array.isArray(l.ids) || Array.isArray(l.selectedIds)) out.list = { ids: ids(l.ids, 500), selectedIds: ids(l.selectedIds, 500),
    total: Number.isFinite(Number(l.total)) ? Number(l.total) : null, label: words(l.label) };
  const r = plain(s.report);
  if (KEY.test(String(r.key || ""))) out.report = { key: String(r.key), title: words(r.title), settings: Object.fromEntries(Object.entries(plain(r.settings)).slice(0, 12).map(([k, v]) => [words(k, 40), words(v, 80)])) };
  out.pairs = (Array.isArray(s.pairs) ? s.pairs : []).map(p => plain(p)).filter(p => ID.test(String(p.a || "")) && ID.test(String(p.b || ""))).slice(0, 20).map(p => ({ a: String(p.a), b: String(p.b) }));
  out.figures = (Array.isArray(s.figures) ? s.figures : []).map(f => plain(f)).filter(f => KEY.test(String(f.key || ""))).slice(0, 40).map(f => ({
    key: String(f.key), label: words(f.label, 80), params: Object.fromEntries(Object.entries(plain(f.params)).slice(0, 12).map(([k, v]) => [words(k, 40), words(v, 80)])),
    cents: Number.isFinite(Number(f.cents)) && f.cents !== "" && f.cents != null ? Math.round(Number(f.cents)) : null, shown: words(f.shown, 40), kind: words(f.kind, 20) }));
  return out;
}

// The words that point at the screen.
const THIS_PERSON = /\b(this|the) (donor|person|supporter|record|profile|contact|giver)\b/i;
const THESE = /\b(these|those|the selected|selected|the picked|the checked|everyone (?:shown|on (?:this|the) (?:list|screen|page)))\b(?:\s+(\d{1,4}))?/i;
const THIS_FIGURE = /\b(why is (?:this|that|the) (?:number|figure|total|amount)|what(?:'s| is| does) (?:this|that) (?:number|figure|total)\b|explain (?:this|that|the) (?:number|figure|total|report)|(?:this|that) (?:number|figure|total)\b|this report|the numbers? (?:on|here|on this (?:page|screen))|what am i looking at)/i;

const usd = c => require("../../money/cents").formatCentsPlain(Math.round(Number(c) || 0));

// "this donor" -> the person's name, so every reader Atlas has (a brief, a gift, a note) takes it.
function personWords(text, screen, name) {
  if (!screen.donorId || !name || !THIS_PERSON.test(text)) return null;
  return String(text).replace(new RegExp(THIS_PERSON.source, "ig"), name);
}

// ── "THESE 12" ──────────────────────────────────────────────────────────────
// The rows she picked, or every row on the list when none are picked. The
// lifetime figure is each person's stored Lifetime (donors.total_giving, the
// Donors list's own column), added.
async function listAnswer({ query, req }, text, screen) {
  const m = THESE.exec(text);
  // a question about them ("how much have these 12 given"); "add these to the Gala group" stays the group ask
  if (!m || !screen.list || !/\b(how much|how many|given|gave|give|total|lifetime|count|who are)\b/i.test(text)) return null;
  const picked = screen.list.selectedIds.length ? screen.list.selectedIds : screen.list.ids;
  if (!picked.length) return { line: "Nothing is picked on this list, and it has no rows, so there's no one for me to count." };
  const v = require("../../auth/portfolio").visibleSql(req, "d");
  const rows = await query(`SELECT d.id, d.name, ROUND(COALESCE(d.total_giving, 0) * 100)::bigint AS cents FROM donors d
                             WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.deleted_at IS NULL${v.sql} ORDER BY d.total_giving DESC NULLS LAST, d.id`,
    [req.user.orgId, picked, ...v.args]);
  const said = m[2] ? Number(m[2]) : null;
  const cents = require("../../../shared/numbers/lifetime").addedLifetimeCents(rows);
  const which = screen.list.selectedIds.length ? "you picked" : "on this list";
  const top = rows.slice(0, 3).map(r => `${r.name} (${usd(r.cents)})`);
  const mismatch = said != null && said !== rows.length ? ` You said ${said}; ${rows.length === 1 ? "one is" : `${rows.length} are`} ${which}.` : "";
  return { line: `The ${rows.length === 1 ? "person" : `${rows.length.toLocaleString("en-US")} people`} ${which} have given ${usd(cents)} in their lifetimes (each person's Lifetime on the Donors list, added).${top.length ? ` The most: ${top.join(", ")}.` : ""}${mismatch}`,
    ids: rows.map(r => r.id) };
}

// ── "WHY IS THIS NUMBER" ────────────────────────────────────────────────────
const MAJOR_ONLY = f => require("../../figures").needsMajorGifts(f.key, f.params);   // FIX-253: as the figure declares it
async function figureAnswer({ req, get }, text, screen) {
  if (!THIS_FIGURE.test(text) || !screen.figures.length) return null;
  const mg = require("../../auth/roleRules").hasMajorGifts(req.user);
  // A label she names ("why is Lifetime giving that") picks those; otherwise every figure on the page, the first six.
  const t = String(text).toLowerCase();
  const named = screen.figures.filter(f => f.label && t.includes(f.label.toLowerCase()));
  const figs = (named.length ? named : screen.figures).slice(0, 6);
  const lines = [], checked = [];
  let held = 0;
  for (const f of figs) {
    if (MAJOR_ONLY(f) && !mg) { held++; continue; }
    const r = await get(`/figures/${encodeURIComponent(f.key)}/rows?${new URLSearchParams({ ...f.params, pageSize: "3" })}`);
    if (r.status === 403) { held++; continue; }
    if (r.status !== 200 || !r.body) continue;
    if (MAJOR_ONLY(f)) require("../../auth/roleRules").took(req, "majorGifts");
    const b = r.body;
    const cents = b.cents != null ? Number(b.cents) : null;
    const shownMoney = cents != null && (b.amountKind || "money") === "money";
    const value = shownMoney ? usd(cents) : b.value == null ? "none yet" : Number(b.value).toLocaleString("en-US");
    const agrees = f.cents == null || cents == null || f.cents === cents;
    const top = (b.rows || []).filter(x => x.name).slice(0, 3).map(x => `${x.name}${x.amount != null ? ` ${usd(Math.round(x.amount * 100))}` : ""}`);
    lines.push(`${f.label || "This figure"} is ${value}. ${b.sentence || ""}`.trim()
      + (b.totalRows ? ` It opens ${b.totalRows.toLocaleString("en-US")} ${b.totalRows === 1 ? "row" : "rows"}${top.length ? `; the first ${top.length === 1 ? "is" : "are"} ${top.join(", ")}` : ""}.` : "")
      + (agrees ? "" : ` The screen shows ${f.shown || usd(f.cents)}, older than the records: reload the page to see ${value}.`));
    checked.push({ key: f.key, label: f.label, screenCents: f.cents, cents, agrees });
  }
  if (held) lines.push(held === 1 ? "One figure here is for people with the Major gifts permission, so I left it out." : `${held} figures here are for people with the Major gifts permission, so I left them out.`);
  if (!lines.length) return null;
  return { line: lines.join(" "), figures: checked };
}

// ── "THIS REPORT" with no figure to read: say what the report is and its settings.
function reportAnswer(text, screen) {
  if (!/\bthis report\b/i.test(text) || !screen.report || screen.figures.length) return null;
  const set = Object.entries(screen.report.settings).map(([k, v]) => `${k} ${v}`).join(", ");
  return { line: `This is ${screen.report.title || screen.report.key}${set ? `, set to ${set}` : ""}. It has no figure on screen yet for me to explain; run it and ask again.` };
}

module.exports = { clean, personWords, listAnswer, figureAnswer, reportAnswer, THIS_PERSON, THESE, THIS_FIGURE };
