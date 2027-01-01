// server/reports/reportFile.js · REPORTS-8. A REPORT YOU'D HAND TO THE BOARD.
//
// One model of an open report, and three things made from it:
//   GET /reports/open?id=…        the answer the page opens on: one sentence, the chart, one next step
//   GET /reports/file.xlsx?id=…   the Download: Summary, the rows behind it, and what each column means
//   GET /reports/file.pdf?id=…    Print: the same page through the one report PDF renderer (reportPdf.js)
//
// THE SAME ANSWER AS THE SCREEN. The model asks the report's own route, in process, as the person asking
// (server/shared/inProcess.js), with the screen's own query: the same rows, the same permissions, the
// same privacy mode. Nothing is counted here that the report did not count; the sentence's figures are
// the report's own figures or a figure source (server/figures/), so every figure opens its rows.
//
// SENTENCES ARE TEMPLATES. Six reports have their own sentence and next step (SENTENCES below); every
// other report keeps the line it had. No model writes a word of it, and a sentence never names a cause
// the numbers don't show: "December is up $7,270, more than any other month", never "the gala worked".
// A next step is a real list or a real person with a button; when there is none, there is no step.
//
// THE FILE IS FINISHED. Real values (a month is a date, money has two decimals, a count is a number),
// widths that fit, the header row frozen, the total row last and bold. Text is always written as text:
// a name that starts like a formula (csvCell's FORMULA_START) is a string cell, never a formula.
"use strict";
const express = require("express");
const inProcess = require("../shared/inProcess");
const { FORMULA_START } = require("../shared/csvCell");

const routers = { r1: express.Router() };
const BEHIND_MAX = 50000;   // rows on the second sheet; past it, the sheet says how many and where they are
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const INK = "#0F1A12", BRASS = "#C9A84C", GREY = "#5A554F", RULE = "#E8E4DB", WHITE = "#FFFFFF";
const TITLES = {
  "giving-summary": "Giving summary", lybunt: "Gave last year, not this year", sybunt: "Gave some year, not this year", "by-group": "Gifts by fund",
  retention: "Retention", "top-donors": "Top donors", "year-over-year": "Year over year", "three-year": "Three-year comparison", annual: "Annual report",
};
const TYPE_WORDS = {
  money: "Dollars and cents, from the gifts on file. A refund comes off the gift it refunds.",
  month: "A calendar month, in your organization's time.",
  date: "A day, in your organization's time.",
  count: "A count.",
  bool: "Yes or no.",
  text: "As it reads on the report in Steward.",
};

// ── words ────────────────────────────────────────────────────────────────────
const ymd = s => String(s || "").slice(0, 10);
const monthWords = ym => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const dayWords = (d, year = true) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}${year ? `, ${d.slice(0, 4)}` : ""}`;
const rangeWords = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? `${dayWords(a, false)} to ${dayWords(b)}` : `${dayWords(a)} to ${dayWords(b)}`);
// FIX-211: the minus goes before the dollar sign, "-$40", as everywhere on screen.
const money = (v, dp = 0) => `${Math.round(Number(v || 0) * 100) < 0 ? "-" : ""}$` + Math.abs(Math.round(Number(v || 0) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: 2 });
const plural = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : (many || one + "s")}`;
const shiftYear = (d, n) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
const monthEnd = ym => { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const fig = (value, kind, label, source, definition) => ({ fig: { value, kind, label, source, definition: definition || null } });
// FIX-211: a fiscal year by the years its dates are in ("FY 2026", "FY 2026–27"), as the screen's own chips say it. The
// report's `year` is the year picker's number, one more than the year itself when the year starts in January.
let FP = null;
const FP_READY = import("../../shared/fiscalPeriod.js").then(m => { FP = m; });
const fyName = (year, f) => FP.fyLabelFromEnd(year, f.fiscalStartMonth);
// The sentence as plain words, for the PDF and anything else that cannot click.
const plainWords = parts => (parts || []).map(p => (typeof p === "string" ? p
  : p.fig.kind === "money" ? money(p.fig.abs ? Math.abs(p.fig.value) : p.fig.value) : Number(p.fig.value).toLocaleString("en-US"))).join("");

// A file name a computer can use: no / \ : * ? " < > | or control characters, one space between words.
function fileName(orgName, title, words, ext) {
  const clean = s => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return `${[clean(orgName), clean(title), clean(words)].filter(Boolean).join(" - ").slice(0, 180) || "Report"}.${ext}`;
}

function mount(ctx) {
  const { figureSources, query, requireAuth, wrap, orgToday, orgTz, computeRetentionRate, computeDriftForDonors } = ctx;
  const app = routers.r1;
  const H = { computeRetentionRate, computeDriftForDonors };
  const value = async (orgId, source) => (await figureSources.figureValue(orgId, source)).value;

  // The report's own route, as this person. A refusal is the screen's refusal.
  async function ask(req, path) {
    const r = await inProcess.get(path, { headers: { authorization: req.headers.authorization || "", cookie: req.headers.cookie || "" } });
    if (r.status !== 200) { const e = new Error("refused"); e.status = r.status; e.body = r.body; throw e; }
    return JSON.parse(r.body);
  }
  // The screen's query, without the parts this route adds.
  const screenQs = req => {
    const q = { ...req.query }; delete q.id; delete q.format;
    return new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "")).toString();
  };

  async function orgFacts(req) {
    const [o] = await query("SELECT name, logo_data, vocabulary_json FROM orgs WHERE id=?", [req.user.orgId]);
    const [u] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
    const today = orgToday(await orgTz(req.user.orgId));   // ORG_TZ_SEAM_OK
    return { orgName: (o && o.name) || "", logo: o ? o.logo_data : null, madeBy: (u && u.name) || "", today,
      fiscalStartMonth: require("../../shared/numbers/orgTime").orgFiscalStartMonth(o || {}) };
  }

  // ── THE SIX REPORTS WITH A SENTENCE OF THEIR OWN ───────────────────────────
  // Each takes the report's own answer (d) and gives the model's parts. `behind` is the source whose
  // rows the totals are made of: the second sheet is those rows, and they add up to the first sheet.
  const SENTENCES = {
    async "giving-summary"(req, d, f) {
      const orgId = req.user.orgId;
      const to = d.to < f.today ? d.to : f.today;
      const months = [];
      for (let ym = d.from.slice(0, 7); ym <= to.slice(0, 7); ym = nextMonth(ym)) months.push(ym);
      const byMonth = new Map((d.monthly || []).map(m => [m.month, m]));
      const c = d.comparison && d.comparison.value > 0 ? d.comparison : null;
      // A fund or campaign narrows every figure here; the difference source has no narrowing, so a narrowed
      // summary states last year's figure itself rather than a difference that would open other rows.
      const narrowed = Object.fromEntries(Object.entries(d.totalSource.params).filter(([k]) => k === "fund" || k === "campaign"));
      const isNarrowed = Object.keys(narrowed).length > 0;
      // Last year's months over the same days: each clipped to the day the comparison stops.
      const points = await Promise.all(months.map(async ym => {
        const m = byMonth.get(ym);
        const from = ym + "-01" < d.from ? d.from : ym + "-01";
        const end = monthEnd(ym) < to ? monthEnd(ym) : to;
        let lastYear = null;
        if (c && !c.imported) {   // an old report gives the year's total, never its months
          const lf = shiftYear(from, -1), lt = shiftYear(end, -1) < c.to ? shiftYear(end, -1) : c.to;
          if (lf <= lt) { const src = { key: "gifts", params: { ...narrowed, from: lf, to: lt } }; lastYear = { value: await value(orgId, src), source: src }; }
        }
        const src = { key: "gifts", params: { ...d.totalSource.params, from, to: end } };
        return { month: ym, label: MONTHS[Number(ym.slice(5)) - 1].slice(0, 3), thisYear: { value: m ? Number(m.total) : 0, source: src }, lastYear };
      }));
      const running = d.to >= f.today;
      const yearWords = running && d.from <= f.today ? "this year"
        : f.ownDates ? `from ${rangeWords(d.from, to)}` : d.yearMode === "fiscal" && d.year ? `in ${fyName(d.year, f)}` : d.yearMode === "calendar" && d.year ? `in ${d.year}` : `from ${rangeWords(d.from, to)}`;
      const parts = [];
      if (!d.giftCount) parts.push(`No gifts are dated ${rangeWords(d.from, to)} yet.`);
      else {
        parts.push("You've raised ", fig(d.total, "money", "Raised", d.totalSource, d.figures && d.figures.total && d.figures.total.definition), ` ${yearWords}`);
        if (c && (isNarrowed || c.imported)) {
          parts.push(", against ", fig(c.value, "money", c.label, c.source, c.definition), ` ${running ? "by this day last year" : "over the same days last year"}${c.imported ? " (from your old system)" : ""}.`);
        } else if (c) {
          const diffSrc = { key: "giving-difference", params: { from: d.totalSource.params.from, to: d.totalSource.params.to, prevFrom: c.from, prevTo: c.to } };
          const diff = await value(orgId, diffSrc);
          // The figure is the source's own signed value; the sentence says more or less, so it draws without the sign.
          parts.push(", ", { fig: { ...fig(diff, "money", diff >= 0 ? "More than last year" : "Less than last year", diffSrc).fig, abs: true } },
            ` ${diff >= 0 ? "more" : "less"} than ${running ? "by this day last year" : "over the same days last year"}.`);
          // The month that moved most, said as a fact, never as a cause.
          const moved = points.filter(p => p.lastYear).map(p => ({ p, up: p.thisYear.value - p.lastYear.value }));
          const best = moved.length > 1 ? moved.reduce((a, b) => (b.up > a.up ? b : a)) : null;
          if (best && best.up > 0) {
            const src = { key: "giving-difference", params: { from: best.p.thisYear.source.params.from, to: best.p.thisYear.source.params.to,
              prevFrom: best.p.lastYear.source.params.from, prevTo: best.p.lastYear.source.params.to } };
            parts.push(` ${MONTHS[Number(best.p.month.slice(5)) - 1]} is up `, fig(await value(orgId, src), "money", `${monthWords(best.p.month)} against last year`, src),
              ", more than any other month.");
          }
        } else parts.push(".");
      }
      // What the old system said for these days, beside Steward's number: most of all for a year Steward has no gifts in,
      // where it is the only number there is (Jarvis, FIX-243-F1).
      // An amount whose days aren't known isn't said at all.
      const had = d.importedThisPeriod, old = had && (had.fills || had.daysWords) ? had : null;
      const oldSaid = old && ["Your old system's report said ", fig(old.value, "money", "This period, from your old system", old.source, old.note), ` for ${old.fills ? "this period" : old.daysWords}${old.system ? ` (${old.system})` : ""}`];
      if (oldSaid) parts.push(" ", ...oldSaid, ", kept beside Steward's number.");
      // NEXT: who gave in this month last year and not yet this year.
      let next = null;
      const ym = f.today.slice(0, 7);
      if (running && d.from <= f.today && !isNarrowed) {
        const params = { kind: "lybunt", from: d.from, to: d.to, prevFrom: shiftYear(ym + "-01", -1), prevTo: shiftYear(monthEnd(ym), -1) };
        const src = { key: "bunt", params }, sumSrc = { key: "bunt", params: { ...params, measure: "sum" } };
        const n = await value(orgId, src);
        if (n > 0) {
          const left = Number(monthEnd(ym).slice(8)) - Number(f.today.slice(8));
          const mon = MONTHS[Number(ym.slice(5)) - 1];
          next = { parts: [fig(n, "count", `Gave last ${mon}, not yet this year`, src), ` ${n === 1 ? "person" : "people"} gave last ${mon} and ${n === 1 ? "hasn't" : "haven't"} yet this year. They gave `,
            fig(await value(orgId, sumSrc), "money", `What they gave last ${mon}`, sumSrc), " between them.",
            left > 0 ? ` ${left === 1 ? "One day is" : `${left} days are`} left in ${mon}.` : ""],
          action: { label: `See the ${n}`, figure: { value: n, kind: "count", label: `Gave last ${mon}, not yet this year`, source: src } } };
        }
      }
      const total = { month: running ? "Year to date" : "Total", gifts: d.giftCount, total: d.total, donors: d.uniqueDonors };
      return {
        parts, next,
        chart: c && !c.imported ? { label: "Given each month", series: ["This year", "Last year"], points } : { label: "Given each month", series: ["This year"], points },
        table: { oldSaid, columns: [{ key: "month", label: "Month", type: "month", definition: "The calendar month the gifts are dated in, in your organization's time." },
          { key: "gifts", label: "Gifts", type: "count", definition: "How many gifts were received that month." },
          { key: "total", label: "Total given", type: "money", definition: d.figures && d.figures.total && d.figures.total.definition },
          { key: "donors", label: "Donors", type: "count", definition: "The people who gave that month, each counted once. A person who gave in two months is in both, so the months do not add up to the year's donors." }],
          rows: (d.monthly || []).map(m => ({ month: m.month, gifts: m.gifts, total: Number(m.total), donors: m.donors })), total },
        behind: { sheet: "Every gift", source: d.totalSource, total: d.total, totalKey: "amount" },
      };
    },

    async lybunt(req, d) {
      const people = d.figures.people, stake = d.figures.atStake;
      const prev = d.priorPeriod;
      const parts = people.value
        ? [fig(people.value, "count", "Gave last year, not this year", people.source, people.definition), ` ${people.value === 1 ? "person" : "people"} gave ${rangeWords(prev.from, prev.to)} and ${people.value === 1 ? "hasn't" : "haven't"} given yet this year. They gave `,
          fig(stake.value, "money", "What they gave last year", stake.source, stake.definition), " between them."]
        : [`Everyone who gave ${rangeWords(prev.from, prev.to)} has given again this year.`];
      const top = (d.rows || []).reduce((a, r) => (!a || r.priorYearTotal > a.priorYearTotal ? r : a), null);
      const next = top ? { parts: [`${top.name} gave `, fig(top.priorYearTotal, "money", `What ${top.name} gave last year`,
        { key: "gifts", params: { from: prev.from, to: prev.to, donor: top.id } }), " last year, more than anyone else on this list, and nothing yet this year."],
        action: { label: `Open ${String(top.name).split(" ")[0]}`, person: top.id } } : null;
      return {
        parts, next, chart: null,
        table: { summary: true, columns: [{ key: "label", label: "", type: "text" }, { key: "value", label: "", type: "mixed" }],
          rows: [{ label: "People", value: people.value, type: "count" }, { label: "What they gave last year", value: stake.value, type: "money" }] },
        behind: { sheet: "Every person", rows: (d.rows || []).map(r => ({ name: r.name, email: r.email, assignedTo: r.assignedTo, lastGiftDate: r.lastGiftDate,
          lastGiftAmount: r.lastGiftAmount, priorYearTotal: r.priorYearTotal, lifetimeGiving: r.lifetimeGiving })),
          columns: [{ key: "name", label: "Name", type: "text" }, { key: "email", label: "Email", type: "text" }, { key: "assignedTo", label: "Assigned to", type: "text" },
            { key: "lastGiftDate", label: "Last gift", type: "date" }, { key: "lastGiftAmount", label: "Last gift amount", type: "money" },
            { key: "priorYearTotal", label: "Gave last year", type: "money", definition: stake.definition }, { key: "lifetimeGiving", label: "Lifetime giving", type: "money" }],
          total: stake.value, totalKey: "priorYearTotal", count: people.value },
      };
    },

    async "by-group"(req, d) {
      const grand = d.figures && d.figures.grandTotal;
      const rows = d.rows || [];
      if (!grand || req.query.groupBy && req.query.groupBy !== "funds") return null;
      const top = rows[0];
      const parts = !rows.length ? ["No gifts are dated in this period yet."]
        : [fig(grand.value, "money", "Received this period", grand.source, grand.definition), ` came in across ${plural(rows.length, "fund")}. `,
          `${top.name} received the most, `, fig(top.total, "money", top.name, top.source), "."];
      let next = null;
      if (grand.source && grand.source.params) {
        const src = { key: "gifts", params: { ...grand.source.params, fund: "none", measure: "count" } };
        const sumSrc = { key: "gifts", params: { ...grand.source.params, fund: "none" } };
        const n = await value(req.user.orgId, src);
        if (n > 0) next = { parts: [fig(n, "count", "Gifts with no fund named", src), ` ${n === 1 ? "gift has" : "gifts have"} no fund named, `,
          fig(await value(req.user.orgId, sumSrc), "money", "Given with no fund named", sumSrc), " between them."],
          action: { label: `See the ${n}`, figure: { value: n, kind: "count", label: "Gifts with no fund named", source: src } } };
      }
      return {
        parts, next, chart: null,
        table: { columns: [{ key: "name", label: "Fund", type: "text" }, { key: "giftCount", label: "Gifts", type: "count" },
          { key: "total", label: "Total given", type: "money" }, { key: "uniqueDonors", label: "Donors", type: "count", definition: "The people who gave to that fund, each counted once. A person who gave to two funds is in both." }],
          rows: rows.map(r => ({ name: r.name, giftCount: r.giftCount, total: r.total, uniqueDonors: r.uniqueDonors })),
          total: { name: "Total", giftCount: giftCountOf(rows), total: grand.value } },
        behind: { sheet: "Every gift", source: grand.source, total: grand.value, totalKey: "amount" },
      };
    },

    async "std:first-time"(req, d, f) {
      const n = d.totals.count, fy = await fiscalYear(req);
      const src = { key: "givers", params: { from: fy.from, to: fy.to, first: "new" } };
      const lifetime = d.columns.find(c => c.type === "money");
      const parts = n ? [fig(n, "count", "First-time donors", src), ` ${n === 1 ? "person" : "people"} gave for the first time ${rangeWords(fy.from, f.today < fy.to ? f.today : fy.to)}.`]
        : [`Nobody has given for the first time since ${dayWords(fy.from)}.`];
      const top = lifetime ? d.rows.reduce((a, r) => (!a || Number(r[lifetime.key]) > Number(a[lifetime.key]) ? r : a), null) : null;
      const name = top && top[d.columns[0].key];
      const next = top && top._pid ? { parts: [`${name} has given `, fig(Number(top[lifetime.key]), "money", `What ${name} has given`, { key: "gifts", params: { from: "1900-01-01", to: "9999-12-31", donor: top._pid } }),
        " since their first gift, the most of anyone new this year."], action: { label: `Open ${String(name).split(" ")[0]}`, person: top._pid } } : null;
      return builderModel(d, parts, next, "Every person");
    },

    async "std:monthly-givers"(req, d) {
      const n = d.totals.count, a = (d.totals.sums || []).find(s => s.key === "monthly");
      const src = { key: "recurring", params: { status: "running" } };
      const parts = n ? [fig(n, "count", "Monthly givers", src), ` ${n === 1 ? "person gives" : "people give"} every month`,
        ...(a ? [", ", fig(a.cents / 100, "money", "A month, between them", { key: "recurring-monthly", params: {} }), " a month between them."] : ["."])]
        : ["Nobody gives every month yet."];
      const pastSrc = { key: "recurring", params: { standing: "past_due" } };
      const late = await value(req.user.orgId, pastSrc);
      const next = late > 0 ? { parts: [fig(late, "count", "Monthly gifts past due", pastSrc), ` monthly ${late === 1 ? "gift is" : "gifts are"} past due: the last charge did not go through.`],
        action: { label: `See the ${late}`, figure: { value: late, kind: "count", label: "Monthly gifts past due", source: pastSrc } } } : null;
      return builderModel(d, parts, next, "Every monthly gift");
    },

    async "std:pledges-outstanding"(req, d, f) {
      const n = d.totals.count, left = (d.totals.sums || []).find(s => s.key === "remaining");
      const src = { key: "pledges-open", params: {} };
      const parts = n ? [`${plural(n, "pledge is", "pledges are")} still open, with `, fig(left ? left.cents / 100 : 0, "money", "Still to come", src), " still to come."]
        : ["No pledge is open."];
      const overSrc = { key: "pledges-overdue", params: { before: f.today } };
      const over = await figureSources.figureValue(req.user.orgId, overSrc);
      const next = over.value > 0 ? { parts: [fig(over.value, "money", "Pledged, overdue", overSrc), " of it was due before today and hasn't come in."],
        action: { label: "See what is overdue", figure: { value: over.value, kind: "money", label: "Pledged, overdue", source: overSrc } } } : null;
      return builderModel(d, parts, next, "Every pledge");
    },
  };

  async function fiscalYear(req) {
    const d = await ask(req, "/reports/giving-summary?yearMode=fiscal");
    return { from: d.from, to: d.to };
  }

  // A builder report: the table on screen is every row, so the Summary is its totals and the second
  // sheet is the rows, adding up to them.
  function builderModel(d, parts, next, sheet) {
    // A sum is shown under the column it adds up (by its label); one with no column of its own is not a column here.
    const shown = (d.totals.sums || []).map(s => ({ ...s, col: (d.columns.find(c => c.type === "money" && c.label === s.label) || {}).key })).filter(s => s.col);
    return {
      parts, next, chart: null,
      table: { summary: true, columns: [{ key: "label", label: "", type: "text" }, { key: "value", label: "", type: "mixed" }],
        rows: [{ label: "Count", value: d.totals.count, type: "count" }, ...shown.map(s => ({ label: s.label, value: s.cents / 100, type: "money" }))] },
      behind: { sheet, builder: true, columns: d.columns.map(c => ({ key: c.key, label: c.label, type: c.type === "number" ? "count" : c.type, definition: c.definition })),
        rows: d.rows, count: d.totals.count, sums: shown },
    };
  }

  // ── THE MODEL ──────────────────────────────────────────────────────────────
  async function modelFor(req) {
    await FP_READY;
    const id = String(req.query.id || "");
    const qs = screenQs(req);
    const f = await orgFacts(req);
    f.ownDates = !req.query.year && !!(req.query.from && req.query.to);   // days a person typed are no year, whatever year it is now
    const builder = id.startsWith("std:") || /^rpt_[\w-]+$/.test(id);
    const d = builder ? await ask(req, `/saved-reports/${encodeURIComponent(id)}/run?${qs}${qs ? "&" : ""}all=1`)
      : await ask(req, `/reports/${encodeURIComponent(id)}${qs ? "?" + qs : ""}`);
    const own = SENTENCES[id] ? await SENTENCES[id](req, d, f) : null;
    const title = builder ? d.report.name : TITLES[id] || id;
    const from = d.from || (d.currentPeriod && d.currentPeriod.from) || null, to = d.to || (d.currentPeriod && d.currentPeriod.to) || null;
    const yearMode = d.yearMode || req.query.yearMode, year = d.year || Number(req.query.year) || null;
    const fyWords = f.ownDates ? "" : yearMode === "fiscal" && year ? fyName(year, f) : yearMode === "calendar" && year ? String(year) : "";
    const toDay = to && to > f.today ? f.today : to;
    // In words, as the screen says it: never 2026-12-23 (REPORTS-8, what Jonathan saw).
    // A download's name is a header, which can't carry the dash in "FY 2026–27".
    const fileWords = from && to ? `${fyWords.replace(/[\u2012-\u2015]/g, "-") || rangeWords(from, toDay)}${to >= f.today && fyWords ? " to date" : ""}` : `as of ${dayWords(f.today)}`;
    const periodWords = from && to ? `${fyWords ? (yearMode === "fiscal" ? fyWords : `Calendar year ${year}`) + (to >= f.today ? " to date" : "") + " · " : ""}${rangeWords(from, toDay)}`
      : `As of ${dayWords(f.today)}`;
    const m = { id, title, ...f, madeOnLabel: dayWords(f.today), periodWords, fileWords, inBuilder: builder,
      question: builder ? d.report.question || null : null, answer: null, next: null, chart: null, table: null, behind: null };
    if (own) Object.assign(m, { answer: own.parts, next: own.next, chart: own.chart, table: own.table, behind: own.behind });
    if (!m.table) Object.assign(m, builder ? (({ table, behind }) => ({ table, behind }))(builderModel(d, [], null, "Every row")) : plainTable(id, d));
    return { m, d };
  }

  // The gifts the funds' rows count, added up (a count, not money).
  function giftCountOf(rows) {
    let n = 0;
    for (const r of rows) n += Number(r.giftCount) || 0;
    return n;
  }

  // Any other report: its CSV's own table, typed. A report the CSV writer cannot shape has no file
  // table (the screen keeps its own), never a 500.
  function plainTable(id, d) {
    let csv;
    try { csv = ctx.reportToCsv(id, d, {}); } catch (e) { return { table: null, behind: null }; }
    const { headers, rows } = csv;
    const last = rows[rows.length - 1];
    const hasTotal = last && /^total$/i.test(String(last[0]));
    // FIX-211: the lines that close a list to its period's total (topDonors.js) are the CSV's last rows; here they are lines
    // of words with an amount in the column they name.
    const closing = d.closing || [], at = closing.length ? headers.indexOf("Total") : -1;
    const body = hasTotal ? rows.slice(0, -1) : rows.slice(0, rows.length - closing.length);
    const columns = headers.map((h, i) => ({ key: "c" + i, label: h, type: i === at ? "money" : typeOf(h, body.map(r => r[i])) }));
    const obj = r => Object.fromEntries(r.map((v, i) => ["c" + i, v]));
    return { table: { columns, rows: body.map(obj), total: hasTotal ? { ...obj(last), c0: "Total" } : null,
      closing: closing.map(l => ({ label: l.label, value: l.figure.value, strong: !!l.strong, note: l.note || "", at })) }, behind: null };
  }
  const typeOf = (h, vals) => {
    const seen = vals.filter(v => v !== null && v !== undefined && v !== "");
    if (!seen.length) return "text";
    if (seen.every(v => /^\d{4}-\d{2}$/.test(String(v)))) return "month";
    if (seen.every(v => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))) return "date";
    if (seen.every(v => typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v)))) {
      return /total|amount|giving|gave|given|raised|goal|dollars|largest|received|\$/i.test(h) && !/%|rate|count|gifts$|donors|people/i.test(h) ? "money" : "count";
    }
    return "text";
  };

  // The rows behind the totals, for the second sheet.
  async function behindRows(req, b) {
    if (b.rows) return { rows: b.rows, count: b.rows.length };
    const all = await figureSources.allRows(req.user.orgId, b.source, H);
    return { rows: (all || []).map(r => ({ date: r.date, name: r.name, amount: r.amount, detail: r.detail || "" })), count: (all || []).length };
  }

  const refused = (res, e) => res.status(e.status || 500).send(e.body || JSON.stringify({ error: "That report could not be read." }));

  // THE ANSWER THE PAGE OPENS ON. Read only; the page's table stays the report's own.
  app.get("/reports/open", requireAuth, wrap(async (req, res) => {
    let out;
    try { out = await modelFor(req); } catch (e) { if (e.status) return refused(res, e); throw e; }
    const { m } = out;
    const total = m.table && m.table.total ? m.table.total : null;
    res.json({ id: m.id, title: m.title, periodWords: m.periodWords, answer: m.answer, next: m.next, chart: m.chart, total, inBuilder: m.inBuilder,
      files: m.table ? { xlsx: fileName(m.orgName, m.title, m.fileWords, "xlsx"), pdf: fileName(m.orgName, m.title, m.fileWords, "pdf") } : null });
  }));

  app.get("/reports/file.xlsx", requireAuth, wrap(async (req, res) => {
    let out;
    try { out = await modelFor(req); } catch (e) { if (e.status) return refused(res, e); throw e; }
    const { m } = out;
    if (!m.table) return res.status(409).json({ error: "This report has no table to put in a file. Download the CSV instead." });
    const behind = m.behind ? { ...m.behind, ...(await behindRows(req, m.behind)) } : null;
    if (behind && await require("../auth/exportGuard").largeExportRefused(req, res, behind.count)) return;   // SECURE-2 item 8, as the CSV
    const buf = await writeXlsx(m, behind);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName(m.orgName, m.title, m.fileWords, "xlsx").replace(/"/g, "")}"`);
    res.end(buf);
  }));

  app.get("/reports/file.pdf", requireAuth, wrap(async (req, res) => {
    let out;
    try { out = await modelFor(req); } catch (e) { if (e.status) return refused(res, e); throw e; }
    const { m } = out;
    if (!m.table) return res.status(409).json({ error: "This report has no table to put in a file. Download the CSV instead." });
    const t = m.table;
    const pdf = await require("./reportPdf").renderReportPdf({
      title: m.title, question: m.question, orgName: m.orgName, logo: m.logo, producedOnLabel: m.madeOnLabel, periodWords: m.periodWords,
      answer: m.answer ? plainWords(m.answer) : null, next: m.next ? plainWords(m.next.parts) : null, chart: m.chart,
      columns: t.columns.map(c => ({ ...c, label: c.label || (c.key === "label" ? "" : c.label) })),
      rows: t.rows, totalRow: t.total || null, closing: t.closing || [], totals: t.summary || t.total ? { count: null, sums: [] } : undefined,
      definitions: (m.behind && m.behind.columns ? m.behind.columns : t.columns).filter(c => c.definition).map(c => ({ label: c.label, definition: c.definition })),
    }, pdfCell, { steward: true });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName(m.orgName, m.title, m.fileWords, "pdf").replace(/"/g, "")}"`);
    res.end(pdf);
  }));

  const pdfCell = (v, type, row) => {
    const t = type === "mixed" ? row && row.type : type;
    if (v === null || v === undefined || v === "") return "";
    if (t === "money") return money(v, 2);
    if (t === "count") return Number(v).toLocaleString("en-US");
    if (t === "month") return /^\d{4}-\d{2}$/.test(String(v)) ? monthWords(String(v)) : String(v);
    if (t === "date") return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? dayWords(ymd(v)) : String(v);
    return ctx.rbFormatCell ? ctx.rbFormatCell(v, t) : String(v);
  };
}
function nextMonth(ym) { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; }


// ── THE SPREADSHEET ──────────────────────────────────────────────────────────
// A cell as a real value. Text is ALWAYS a string cell; a text that starts like a formula
// (FORMULA_START, the CSV's one guard) is pinned to String so nothing downstream reads it as one.
function textCell(v, style = {}) {
  const s = v === null || v === undefined ? "" : String(v);
  // A shared-string cell is never run. Pinning the type matters for exactly these: never `type: "Formula"`.
  if (FORMULA_START.test(s)) return { value: s, type: String, ...style };
  return { value: s, type: String, ...style };
}
const NOUNS = { "Every gift": ["gift"], "Every person": ["person", "people"], "Every pledge": ["pledge"], "Every monthly gift": ["monthly gift"], "Every row": ["row"] };
const MONEY_FMT = '"$"#,##0.00', COUNT_FMT = "#,##0";
function valueCell(v, type, style = {}) {
  if (v === null || v === undefined || v === "") return { value: "", type: String, ...style };
  if (type === "money") return { value: Math.round(Number(v) * 100) / 100, type: Number, format: MONEY_FMT, ...style };
  if (type === "count") return Number.isFinite(Number(v)) ? { value: Number(v), type: Number, format: COUNT_FMT, ...style } : textCell(v, style);
  if (type === "month" && /^\d{4}-\d{2}$/.test(String(v))) {
    const [y, m] = String(v).split("-").map(Number);
    return { value: new Date(Date.UTC(y, m - 1, 1)), type: Date, format: "mmmm yyyy", align: "left", ...style };
  }
  if (type === "date" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) {
    const [y, m, d] = ymd(v).split("-").map(Number);
    return { value: new Date(Date.UTC(y, m - 1, d)), type: Date, format: "mmmm d, yyyy", align: "left", ...style };
  }
  if (type === "bool") return textCell(v === true ? "Yes" : v === false ? "No" : v, style);
  if (typeof v === "number") return { value: v, type: Number, ...style };
  return textCell(v, style);
}
const shown = (v, type) => (type === "money" ? 14 : type === "month" ? 16 : type === "date" ? 19 : String(v === null || v === undefined ? "" : v).length + 2);
const widths = (columns, rows) => columns.map(c => ({ width: Math.min(48, Math.max(10, String(c.label || "").length + 4, ...rows.slice(0, 2000).map(r => shown(r[c.key], c.type)))) }));

const HEAD = { backgroundColor: INK, textColor: WHITE, fontWeight: "bold" };
const FOOT = { fontWeight: "bold", topBorderStyle: "thin", topBorderColor: INK };
// A number's heading sits over its numbers, on the right; a word's or a date's on the left.
const headFor = c => (c.type === "money" || c.type === "count" ? { ...HEAD, align: "right" } : HEAD);

function heading(m) {
  return [
    [textCell(String(m.orgName || "").toUpperCase(), { textColor: BRASS, fontWeight: "bold", fontSize: 9 })],
    [textCell(m.title, { fontSize: 18, fontWeight: "bold", textColor: INK })],
    // Two short lines, not one long one: a spreadsheet cuts text off at the table's edge.
    [textCell(m.periodWords, { textColor: GREY })],
    [textCell(`Made by ${m.madeBy || "Steward"} on ${m.madeOnLabel}`, { textColor: GREY })],
  ];
}

async function writeXlsx(m, behind) {
  const writeXlsxFile = require("write-excel-file/node").default || require("write-excel-file/node");
  const t = m.table;
  const summary = heading(m);
  let summaryCols;
  if (t.summary) {
    for (const r of t.rows) summary.push([textCell(r.label), valueCell(r.value, r.type)]);
    summaryCols = [{ width: 34 }, { width: 18 }];
  } else {
    summary.push(t.columns.map(c => textCell(c.label, headFor(c))));
    for (const r of t.rows) summary.push(t.columns.map(c => valueCell(r[c.key], c.type)));
    if (t.total) summary.push(t.columns.map((c, i) => (i === 0 ? textCell(t.total[c.key], FOOT) : valueCell(t.total[c.key], c.type === "month" ? "text" : c.type, FOOT))));
    // The sheet has no opening sentence, so what the old system said stands under the total, in two short lines.
    if (t.oldSaid) summary.push([], [textCell(plainWords(t.oldSaid), { textColor: GREY })], [textCell("It is kept beside Steward's number, never added to it.", { textColor: GREY })]);
    // FIX-211: the words beside their amount, the note under the last of them.
    for (const l of t.closing || []) {
      const look = l.strong ? FOOT : {};
      summary.push(t.columns.map((c, i) => (i === l.at - 1 ? textCell(l.label, { ...look, wrap: true }) : i === l.at ? valueCell(l.value, "money", { ...look, alignVertical: "top" }) : textCell("", look))));
      if (l.note) summary.push(t.columns.map((c, i) => textCell(i === l.at - 1 ? l.note : "", { textColor: GREY })));
    }
    summaryCols = widths(t.columns, [...t.rows, ...(t.total ? [t.total] : [])]);
    if ((t.closing || []).length) summaryCols[t.closing[0].at - 1] = { width: 48 };
  }
  summary.push([], [textCell(behind ? `Every row ties to the "${behind.sheet}" sheet. Made by Steward · stewardgives.com` : "Made by Steward · stewardgives.com", { textColor: GREY })]);
  const sheets = [{ sheet: "Summary", data: summary, columns: summaryCols, stickyRowsCount: t.summary ? 4 : 5, showGridLines: false }];

  if (behind) {
    const cols = behind.columns || [{ key: "date", label: "Date", type: "date" }, { key: "name", label: "Name", type: "text" },
      { key: "amount", label: "Amount", type: "money" }, { key: "detail", label: "Fund", type: "text" }];
    const data = [cols.map(c => textCell(c.label, headFor(c)))];
    const rows = behind.rows.slice(0, BEHIND_MAX);
    for (const r of rows) data.push(cols.map(c => valueCell(r[c.key], c.type)));
    // The total row: what the column adds up to, from the same report the Summary is.
    const totalRow = cols.map((c, i) => {
      if (i === 0) return textCell(`Total, ${plural(behind.count, ...(NOUNS[behind.sheet] || ["row"]))}`, FOOT);
      if (behind.builder) { const s = (behind.sums || []).find(x => x.col === c.key); return s ? valueCell(s.cents / 100, "money", FOOT) : textCell("", FOOT); }
      return c.key === behind.totalKey ? valueCell(behind.total, "money", FOOT) : textCell("", FOOT);
    });
    data.push(totalRow);
    if (behind.count > rows.length) {
      data.push([], [textCell(`There are ${behind.count.toLocaleString("en-US")} rows; this sheet holds the first ${rows.length.toLocaleString("en-US")}. Open the total on the report in Steward and choose Download to get every one.`, { textColor: GREY })]);
    }
    sheets.push({ sheet: behind.sheet, data, columns: widths(cols, rows), stickyRowsCount: 1 });
  }

  // What this means: each column's definition, in the words the screen uses.
  const defs = [[textCell("Column", HEAD), textCell("What it means", HEAD)]];
  const described = [...(t.summary ? [] : t.columns), ...((behind && behind.columns) || (behind ? [{ label: "Amount", type: "money" }] : []))];
  const seen = new Set();
  for (const c of described) {
    if (!c.label || seen.has(c.label)) continue;
    seen.add(c.label);
    defs.push([textCell(c.label, { fontWeight: "bold" }), textCell(c.definition || TYPE_WORDS[c.type] || "As it reads on the report in Steward.", { wrap: true })]);
  }
  if (m.question) defs.push([textCell("This report", { fontWeight: "bold" }), textCell(`The question it answers: ${m.question}`, { wrap: true })]);
  sheets.push({ sheet: "What this means", data: defs, columns: [{ width: 28 }, { width: 90 }], stickyRowsCount: 1 });
  return writeXlsxFile(sheets).toBuffer();
}

module.exports = { routers, mount, fileName, writeXlsx, valueCell, textCell, plainWords };
