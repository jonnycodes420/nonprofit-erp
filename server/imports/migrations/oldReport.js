// server/imports/migrations/oldReport.js · MIGRATE-1. HER OLD SYSTEM'S OWN REPORT, AS THE SHEET'S LEFT-HAND COLUMN. Pure.
//
// The reading is REPORTS-5's (server/reports/oldReports.js totalsFromTable) and RECONCILE-1's (reportPeople): no second
// reader. This only asks which of the sheet's lines a report prints: a total, counts, years, funds or campaigns, donors.
// What it doesn't print is said (cantSee), never guessed.
"use strict";
const O = require("../../reports/oldReports");
const R = () => require("../../reports/reconcile");   // on first use: the figure sources load this file, and reconcile loads them

const ALL = { from: "1900-01-01", to: "2999-12-31" };
const TOTAL_RE = /^(grand\s+)?totals?:?$/i;
const norm = s => String(s ?? "").trim().toLowerCase().replace(/[\s_]+/g, " ");
const count = v => { const t = String(v ?? "").trim().replace(/,/g, ""); return /^\d+$/.test(t) ? Number(t) : null; };
const pad = n => String(n).padStart(2, "0");

// FY2024 in an org whose year starts in July is Jul 1, 2023 to Jun 30, 2024. A calendar start reads as the calendar year.
function fiscalSpan(y, startMonth) {
  if (!startMonth || startMonth === 1) return { from: `${y}-01-01`, to: `${y}-12-31` };
  const end = startMonth - 1;
  return { from: `${y - 1}-${pad(startMonth)}-01`, to: `${y}-${pad(end)}-${pad(new Date(Date.UTC(y, end, 0)).getUTCDate())}` };
}

// `sheet` is reconcile.loadSheet()'s row. → { id, title, fileName, savedOn, system, kind, span, total, gifts, donors, years, funds, people, cantSee }
function readReport(sheet, { fiscalStart = 1 } = {}) {
  const headers = sheet.headers || [], rows = sheet.rows || [], mapping = sheet.mapping && Object.keys(sheet.mapping).length ? sheet.mapping : O.guessMapping(headers);
  const asked = sheet.period_from && sheet.period_to ? { from: String(sheet.period_from).slice(0, 10), to: String(sheet.period_to).slice(0, 10) } : null;
  const base = { id: sheet.id, title: sheet.title || sheet.file_name, fileName: sheet.file_name, savedOn: sheet.created_at, system: sheet.source_system, kind: sheet.report_kind, span: asked,
    total: null, gifts: null, donors: null, years: [], funds: [], people: null, cantSee: [] };
  if (sheet.scanned || !headers.length) return { ...base, unreadable: "This report is a picture of a page, so it has no numbers Steward can read." };
  const t = O.totalsFromTable({ headers, rows }, mapping, asked || ALL);
  if (!t.ok) return { ...base, unreadable: t.error };
  const byYear = !!mapping.wide || Number.isInteger(mapping.period);
  const totalRow = mapping.wide ? null : rows.find(r => TOTAL_RE.test(String(r[0] ?? "").trim()) || (Number.isInteger(mapping.label) && TOTAL_RE.test(String(r[mapping.label] ?? "").trim())));
  const printed = k => (totalRow && Number.isInteger(mapping[k]) ? count(totalRow[mapping[k]]) : null);
  const sum = k => (t.rows.length && t.rows.every(r => r[k] != null) ? t.rows.reduce((n, r) => n + r[k], 0) : null);
  base.total = t.fileTotal != null ? t.fileTotal : t.rows.length ? t.cents : null;
  // a gift is in one year and one fund line, so its count adds up; a donor can be in several, so only a printed total is one
  base.gifts = printed("gifts") ?? sum("gifts");
  base.donors = printed("donors") ?? (t.rows.length === 1 ? t.rows[0].donors : null);

  if (byYear) {
    const pHead = mapping.wide ? headers.join(" ") : headers[mapping.period], fiscal = /fiscal|\bfy/i.test(pHead || "") || rows.some(r => /^fy/i.test(String(r[mapping.period] ?? "").trim()));
    const years = new Map();
    for (const r of t.rows) { const y = Number(r.from.slice(0, 4)); years.set(y, (years.get(y) || 0) + r.cents); }
    base.years = [...years].sort((a, b) => b[0] - a[0]).map(([y, cents]) => ({ year: y, cents, fiscal, ...(fiscal ? fiscalSpan(y, fiscalStart) : { from: `${y}-01-01`, to: `${y}-12-31` }) }));
    if (base.years.length) base.span = { from: base.years[base.years.length - 1].from, to: base.years[0].to };
  }
  const pc = R().peopleColumns(headers), people = mapping.wide ? null : R().reportPeople({ ...sheet, headers, rows, mapping });
  if (people && people.length && people.some(p => p.hasAmount)) {
    const idCol = headers.findIndex(h => /^(donor id|donor number|account number|constituent id|lgl constituent id|account id|contact id)$/.test(norm(h)));
    if (idCol >= 0) for (const r of rows) {
      const p = people.find(x => x.name === String(r[pc.name] ?? "").trim() && !x.oldId && (pc.email < 0 || x.email === norm(r[pc.email]))); const v = String(r[idCol] ?? "").trim(); if (p && v) p.oldId = v;
    }
    base.people = people.filter(p => p.hasAmount).map(p => ({ name: p.name, email: p.email, oldId: p.oldId || null, cents: p.cents }));
    if (sheet.report_kind !== "top_donors" && base.donors == null) base.donors = base.people.length;
  }
  if (!byYear && Number.isInteger(mapping.label) && mapping.label !== pc.name) {
    const funds = new Map();
    for (const r of t.rows) { const k = r.label || ""; funds.set(k, (funds.get(k) || 0) + r.cents); }
    base.funds = [...funds].map(([label, cents]) => ({ label, cents }));
  }
  if (sheet.report_kind === "top_donors") Object.assign(base, { total: null, gifts: null, donors: null });   // a list of some donors is not everyone's total
  const words = norm(`${headers.join(" ")} ${rows.map(r => r[0]).join(" ")} ${sheet.title || ""}`);
  const says = re => re.test(words), no = x => base.cantSee.push(`Your old system's report doesn't ${x}.`);
  if (!says(/soft credit/)) no("break out soft credits");
  if (!says(/refund|revers|adjust|\bnet\b/)) no("say whether refunds are already taken off");
  if (!says(/pledge/)) no("say whether pledges are in it");
  return base;
}

module.exports = { readReport, fiscalSpan, ALL };
