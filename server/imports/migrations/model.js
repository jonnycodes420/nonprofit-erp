// server/imports/migrations/model.js · MIGRATE-1. ONE MIGRATION, READ AND WORKED OUT.
//
//   loadMigration   the migration, its imports, its reports, its ledger (one read of each)
//   buildSheet      every line of the sheet, from the one arithmetic (shared/numbers/migrationSheet.js)
//   partRows        the rows behind one number on it: the same cells the number is the sum of
// The screen, the PDF, the figure sources and the state all call buildSheet; none of them adds anything up.
"use strict";
const S = require("../../../shared/numbers/migrationSheet");
const { readReport } = require("./oldReport");
const { readLedger } = require("./ledger");
const C = require("../../org/migrationReads");
const { importFooting, reasonKey } = require("../footing");
const R = () => require("../../reports/reconcile");   // on first use: the figure sources load this file, and reconcile loads them

const TOP = 25;
const parse = v => (v == null ? {} : typeof v === "string" ? JSON.parse(v) : v);
const SYSTEMS = require("../../reports/oldReports").SYSTEMS;
const systemLabel = k => (SYSTEMS[k] ? SYSTEMS[k].label : k && k !== "spreadsheet" ? String(k) : "your old system");

// One import as a run of the ledger: its file, its set-aside rows, what it made. FIX-65: the import's check page reads it too.
function runOf(r) {
  const s = parse(r.summary_json), files = Array.isArray(s.files) ? s.files : [];
  const foot = importFooting(r, s), parts = (foot.rows.file && s.receipt && s.receipt.parts) || null;
  return { id: r.id, fileName: r.source_filename || r.name, on: r.committed_at, by: r.actor_user_name, staged: !!r.staged_at && !r.accepted_at, files,
    fixedAside: s.fixedAside || [], aside: (s.aside || []).map(a => ({ ...a, reasonKey: reasonKey(a.reason) })), moneyCents: foot.dollars.moneyFileCents,
    made: { cents: foot.dollars.giftCents, gifts: parts ? (Number(parts.gift) || 0) + (Number(parts.pledge_payment) || 0) : Number(r.gifts_created) || 0 } };
}

async function loadMigration(query, orgId, id) {
  const [m] = await query("SELECT * FROM migrations WHERE id = ? AND org_id = ?", [id, orgId]);
  if (!m) return null;
  const [runs0, reps, signerRows, sigs, org, jobs, funds, fundMaps] = await Promise.all([
    query(`SELECT i.* FROM migration_runs r JOIN imports i ON i.id = r.import_id AND i.org_id = r.org_id WHERE r.org_id = ? AND r.migration_id = ? ORDER BY i.committed_at, i.id`, [orgId, id]),
    query("SELECT sheet_id, counts FROM migration_reports WHERE org_id = ? AND migration_id = ? ORDER BY created_at, sheet_id", [orgId, id]),
    query("SELECT user_id FROM migration_signers WHERE org_id = ? AND migration_id = ? ORDER BY user_id", [orgId, id]),
    query(`SELECT id, signer_name, signer_title, signed_at, state_key, gift_state, pdf_sha256, build_sha, created_by_name, sheet->'notSigned' AS not_signed, sheet->'sections' AS signed_sections, sheet->'asBrought' AS as_brought FROM migration_signatures WHERE org_id = ? AND migration_id = ? ORDER BY signed_at DESC, id DESC`, [orgId, id]),
    C.orgOf(query, orgId),
    query("SELECT j.id FROM sheet_import_jobs j WHERE j.org_id = ? AND j.status = 'running' AND j.updated_at > NOW() - interval '10 minutes'", [orgId]),
    C.fundsOf(query, orgId),
    C.fundMapsOf(query, orgId),
  ]);
  const signers = signerRows.length ? (await C.staffOf(query, orgId, signerRows.map(r => r.user_id))).map(u => ({ user_id: u.id, name: u.name, email: u.email })) : [];
  const undone = runs0.filter(r => r.reversed_at), OT = require("../../../shared/numbers/orgTime");
  const runs = runs0.filter(r => !r.reversed_at).map(r => ({ ...runOf(r), day: OT.orgToday(org, new Date(r.committed_at)) }));
  const ledger = await readLedger(query, orgId, runs.map(r => r.id));
  const start = require("../../../shared/numbers/orgTime").orgFiscalStartMonth(org);
  const reports = [];
  for (const x of reps) {
    const sh = await R().loadSheet(orgId, x.sheet_id); if (!sh) continue;
    const rep = readReport(sh, { fiscalStart: start }); rep.counts = S.countsOf(parse(x.counts));
    if (rep.people) await R().matchPeople(orgId, rep.people);
    reports.push(rep);
  }
  const L = { m, org, runs, undone: undone.map(r => ({ id: r.id, fileName: r.source_filename || r.name, at: r.reversed_at })), reports, signers, signatures: sigs, ledger, funds, fundMaps, importing: jobs.length > 0 };
  // FIX-83: a sheet signed before Steward compared gifts as they were brought over reads the way it was signed, untouched, for
  // as long as it still reads as signed. Everything else compares what was brought over.
  L.asBrought = !require("./signed").readsAsSignedBefore(L);
  return L;
}

const YMD = iso => { const [y, m, d] = iso.split("-").map(Number); return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${d}, ${y}`; };
const spanWords = s => (!s ? null : s.from.slice(4) === "-01-01" && s.to.slice(4) === "-12-31" ? (s.from.slice(0, 4) === s.to.slice(0, 4) ? s.from.slice(0, 4) : `${s.from.slice(0, 4)} to ${s.to.slice(0, 4)}`) : `${YMD(s.from)} to ${YMD(s.to)}`);

// Every line, with the cells it was summed from kept beside it (never sent): key → { line, cells, donorParts?, oldRows }.
function build(L) {
  const rows = S.rowsOf(L.ledger, L.runs, { asBrought: L.asBrought !== false }), D = S.dimsOf(rows, { funds: L.funds, fundMaps: L.fundMaps });
  const usable = L.reports.filter(r => !r.unreadable), from = f => usable.find(f) || null;
  const lines = new Map(), put = (sec, line, extra) => { lines.set(line.key, { ...extra, line: { ...line, section: sec } }); };
  const src = rep => ({ counts: rep ? rep.counts : null, span: rep ? rep.span : null });
  const nameOf = id => { const d = L.ledger.donors.get(id); return d ? (d.erased ? "Anonymous" : d.name) : null; };

  // the totals: her report's when one prints a total, else the export file's own (the check page's "Your file", FIX-61)
  const T = from(r => r.total != null && r.kind === "giving_summary") || from(r => r.total != null), tot = S.cellsOf(rows, src(T)), file = !T;
  const kept = L.runs.every(r => L.ledger.kept.has(r.id));
  // FIX-77: with her report setting the totals, the files' own total stands first all the same. The sheet's totals foot to what
  // was imported whatever the report says, and a report that covers other gifts is a line of its own that can't be signed.
  if (T && L.runs.length) { const ic = S.cellsOf(rows, { counts: null, span: null });
    put("totals", S.lineOf({ key: "imported", label: "What you imported", kind: "money", printed: S.fileCents(L.runs), cells: ic, fileSide: true, note: "Your files' own total, beside what Steward holds from them." }),
      { cells: ic, oldRows: L.runs.map(r => ({ name: r.fileName, detail: "The money rows in this file", cents: r.moneyCents })) }); }
  const dupRep = T ? [{ name: T.title, detail: `The total printed on ${T.fileName}`, cents: T.total }] : null;
  put("totals", S.lineOf({ key: "total", label: "Total giving", kind: "money", printed: T ? T.total : L.runs.length ? S.fileCents(L.runs) : null, cells: tot, fileSide: file }), { cells: tot, oldRows: dupRep });
  const G = T && T.gifts == null ? from(r => r.gifts != null) : T, gc = G === T ? tot : S.cellsOf(rows, src(G));
  put("totals", S.lineOf({ key: "gifts", label: "Gifts", kind: "gifts", printed: G ? G.gifts : file ? S.oldGifts(rows) : null, cells: gc, fileSide: !G,
    note: T && !G ? "Your old system's report doesn't print a number of gifts." : null }), { cells: gc, oldRows: G ? [{ name: G.title, detail: `The number of gifts printed on ${G.fileName}`, n: G.gifts }] : null });
  const N = T && T.donors == null ? from(r => r.donors != null) : T, nc = N === T ? tot : S.cellsOf(rows, src(N)), dc = S.donorCells(nc);
  const dPrinted = N ? N.donors : file ? dc.old : null, dBy = new Map();
  for (const p of dc.parts) dBy.set(p.group, (dBy.get(p.group) || 0) + p.value);
  const dDiff = dPrinted == null ? null : dc.steward - dPrinted, dParts = [...dBy].filter(([, v]) => v).map(([k, v]) => ({ key: k, label: S.GROUPS[k], value: v })).sort((a, b) => S.ORDER.indexOf(a.key) - S.ORDER.indexOf(b.key));
  put("totals", { key: "donors", label: "Donors", kind: "donors", old: dPrinted, steward: dc.steward, diff: dDiff, gap: dPrinted == null ? 0 : dc.old - dPrinted,
    ...(dPrinted == null ? { reasons: [], unexplained: 0, wrong: null } : S.foot({ diff: dDiff, parts: dParts, gap: dc.old - dPrinted, fileSide: !N })), ...(T && !N ? { note: "Your old system's report doesn't print a number of donors." } : {}) },
  { donors: dc, cells: nc, oldRows: N ? [{ name: N.title, detail: `The number of donors on ${N.fileName}`, n: N.donors }] : null });

  // by year
  const Y = from(r => r.years.length), yc = Y ? Y.counts : null;
  const years = Y ? Y.years : [...new Set(rows.flatMap(r => [S.oldPart(r, null) && r.date, S.nowPart(r) && S.dayOf(r)]).filter(Boolean).map(d => Number(d.slice(0, 4))))].sort((a, b) => b - a).map(y => ({ year: y, from: `${y}-01-01`, to: `${y}-12-31` }));
  for (const y of years) {
    const cells = S.cellsOf(rows, { counts: yc, span: y });
    put("years", S.lineOf({ key: `y:${y.year}`, label: y.fiscal ? `FY${y.year}` : String(y.year), kind: "money", printed: Y ? y.cents : S.oldCents(cells), cells }), { cells, oldRows: Y ? [{ name: Y.title, detail: `${y.year} on ${Y.fileName}`, cents: y.cents }] : null });
  }
  if (!Y) { const cells = rows.map(r => ({ r, old: !r.date ? S.oldPart(r, null) : null, now: (r.gift || r.then) && !S.dayOf(r) ? S.nowPart(r) : null })).filter(c => c.old || c.now);
    if (cells.length) put("years", S.lineOf({ key: "y:none", label: "No date in the file", kind: "money", printed: S.oldCents(cells), cells }), { cells }); }

  // by fund, or by campaign when that is what the report (or the file) has
  const F = from(r => r.funds.length), campKeys = new Set(rows.filter(r => r.campaign).map(r => D.campaign.old(r))), fundLabels = new Set([...L.funds.map(f => S.nameKey(f.name)), ...rows.filter(r => r.fund).map(r => S.nameKey(r.fund))]);
  const score = (has) => (F ? F.funds.filter(f => has(f.label)).length : 0);
  const useCamp = F ? score(l => campKeys.has(D.campaign.ofLabel(l))) > score(l => fundLabels.has(S.nameKey(l)) || L.fundMaps.some(m => m.label_key === S.nameKey(l))) : !rows.some(r => r.fund) && campKeys.size > 0;
  const dim = useCamp ? D.campaign : D.fund, fs = src(F), seen = new Map();
  if (F) for (const f of F.funds) { const k = dim.ofLabel(f.label), x = seen.get(k) || { label: f.label, cents: 0, parts: [] }; x.cents += f.cents; x.parts.push(f); seen.set(k, x); }
  const fundKeys = new Set(seen.keys());
  if (F || rows.some(r => r.fund || r.campaign)) for (const r of rows) {
    const o = S.oldPart(r, fs.counts), w = S.nowPart(r);
    if (o && (!fs.span || (r.date && r.date >= fs.span.from && r.date <= fs.span.to))) fundKeys.add(dim.old(r));
    if (w && (!fs.span || (S.dayOf(r) && S.dayOf(r) >= fs.span.from && S.dayOf(r) <= fs.span.to))) fundKeys.add(dim.now(r));
  }
  for (const k of fundKeys) {
    const cells = S.cellsOf(rows, { ...fs, dim, key: k }), rep = seen.get(k);
    put("funds", S.lineOf({ key: k, label: (k.startsWith("f:") && dim.label(k)) || (rep && rep.label) || dim.label(k), kind: "money", printed: F ? (rep ? rep.cents : 0) : S.oldCents(cells), cells,
      note: F && !rep ? "Not a line on your old system's report." : null }), { cells, oldRows: F ? (rep ? rep.parts.map(p => ({ name: p.label || "No name", detail: `A line on ${F.fileName}`, cents: p.cents })) : []) : null });
  }

  // the 25 largest donors on the old side
  const P = from(r => r.people && r.kind === "top_donors") || from(r => r.people), ps = src(P), tops = new Map();
  const addTop = (k, name, cents, oldId, row) => { const x = tops.get(k) || { name, cents: 0, ids: new Set(), rows: [] }; x.cents += cents; if (oldId) x.ids.add(oldId); if (row) x.rows.push(row); tops.set(k, x); };
  if (P) for (const p of P.people) {
    const owner = (p.oldId && D.ownerOf(`id:${p.oldId.toLowerCase()}`)) || p.donorId;
    addTop(owner ? `d:${owner}` : `w:${S.hash(S.nameKey(p.name))}`, p.name, p.cents, p.oldId, { name: p.name, donorId: owner || null, detail: `A line on ${P.fileName}`, cents: p.cents });
  } else for (const r of rows) { const o = S.oldPart(r, null), k = o && D.donor.old(r); if (o && k !== "w:none") addTop(k, r.who, o.cents, r.oldId); }
  let rank = 0;
  for (const [k, x] of [...tops].sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0])).slice(0, TOP)) {
    const cells = S.cellsOf(rows, { ...ps, dim: D.donor, key: k }), id = k.startsWith("d:") ? k.slice(2) : null;
    put("donors", { ...S.lineOf({ key: k, label: (id && nameOf(id)) || x.name || "No name in the file", kind: "money", printed: x.cents, cells, note: P && x.rows.length > 1 ? `${x.rows.length} records in your old system, one person in Steward.` : null }),
      donorId: id, rank: ++rank, oldIds: [...x.ids] }, { cells, oldRows: P ? x.rows : null });
  }
  return { lines, rows, D, T, Y, F, P, kept, useCamp };
}

const figure = (mid, line, part, kind) => ({ key: kind === "gifts" ? "migration-gifts" : kind === "donors" ? "migration-donors" : "migration-money", params: { migration: mid, line, part } });
const W = require("./words"), { usd } = W;

// Switching one thing her report counts would leave nothing unexplained on the total: said, never done for her.
function hintOf(L, B) {
  const rep = B.T, total = B.lines.get("total").line; if (!rep || !total.gap) return null;
  for (const k of Object.keys(S.COUNTS)) {
    const line = S.lineOf({ key: "total", kind: "money", printed: rep.total, cells: S.cellsOf(B.rows, { counts: { ...rep.counts, [k]: !rep.counts[k] }, span: rep.span }) });
    if (line.gap === 0) return { reportId: rep.id, key: k, to: !rep.counts[k], sentence: `${usd(Math.abs(total.unexplained || total.gap))} isn't explained. It would be exactly $0.00 if this were ${rep.counts[k] ? "not " : ""}true of your report: "${S.COUNTS[k].label}". Check the report's own settings in your old system before you change it.` };
  }
  return null;
}

// FIX-71: which line can't foot, and why, in one sentence. Not a reason for the difference: a reason to settle it first.
function wrongOf(l, B, rep) {
  const amt = v => (l.kind === "money" ? usd(Math.abs(v)) : `${Math.abs(v).toLocaleString("en-US")} ${l.kind}`), more = l.gap > 0 ? "more" : "less";
  if (l.wrong === "rows") return `The rows Steward kept from your files come to ${amt(l.gap)} ${more} than the files' own total, so this line can't be broken into parts.`;
  return `Your files hold ${amt(l.gap)} ${more} here than ${rep ? rep.title : "your old system's report"} says, so what Steward set aside from them can't be what makes the difference. The report and the files don't cover the same gifts.`;
}

// FIX-77, FIX-83: what has happened in Steward to these gifts since they were brought over: read under the sheet, and in no line of it.
const laterRows = L => { const rows = S.rowsOf(L.ledger, L.runs, { asBrought: true }); return S.laterOf(rows, S.dimsOf(rows, { funds: L.funds, fundMaps: L.fundMaps })); };
function sinceImport(L, line) {
  const rows = laterRows(L); if (!rows.length) return null;
  const { gifts, cents } = S.laterTotal(rows);
  return { gifts, cents, sentence: W.sinceImportSentence(gifts), source: figure(L.m.id, line, "later", "money") };
}

// The sheet as the screen, the PDF and the signed copy read it. No SQL, no adding up.
function buildSheet(L) {
  const B = build(L), lines = [...B.lines.values()].map(x => x.line), mid = L.m.id, rep = r => r && { id: r.id, title: r.title, fileName: r.fileName, savedOn: r.savedOn, span: spanWords(r.span), counts: r.counts };
  for (const l of lines) l.sources = { old: figure(mid, l.key, "old", l.kind), steward: figure(mid, l.key, "steward", l.kind), reason: Object.fromEntries([...l.reasons.map(x => x.key), "unexplained"].map(k => [k, figure(mid, l.key, k, l.kind)])) };
  const named = { totals: B.T, years: B.Y, funds: B.F, donors: B.P };
  const sections = [["totals", "Totals"], ["years", "By year"], ["funds", B.useCamp ? "By campaign" : "By fund"], ["donors", `Top ${TOP} donors`]].map(([key, title]) => {
    const r = named[key];
    return { key, title, from: r ? `From ${r.title}` : "From your export file", span: r ? spanWords(r.span) : null, lines: lines.filter(l => l.section === key) };
  });
  for (const l of lines) { const kind = l.wrong; if (kind) l.wrong = wrongOf(l, B, named[l.section]); l.sign = W.signOf(l, kind, systemLabel(L.m.system)); }
  const staged = L.runs.some(r => r.staged), differs = lines.some(l => l.diff), unexplained = lines.filter(l => l.unexplained).length;
  const work = !L.runs.length ? "importing" : L.importing || staged ? "importing" : differs ? "differences" : "ties";
  const cantSee = [...new Set(L.reports.filter(r => !r.unreadable).flatMap(r => r.cantSee))];
  if (!B.T) cantSee.unshift(`There is no summary report from ${systemLabel(L.m.system)} here, so the old numbers are your export file's own totals. They show that everything in the file is in Steward. They can't show a gift that was never in the file.`);
  if (!B.kept) cantSee.push("One of these files was imported before Steward kept every row of a file, so its set-aside rows, and gifts deleted since, have no date or fund here.");
  const notSigned = lines.filter(l => !l.sign.ok).map(l => ({ key: l.key, label: l.label, section: l.section, why: l.sign.why, fix: l.sign.fix }));
  return { id: mid, name: L.m.name, system: L.m.system, systemLabel: systemLabel(L.m.system), orgName: L.org.legal_name || L.org.name, sections, cantSee, hint: hintOf(L, B),
    notSigned, importLine: B.lines.has("imported") ? "imported" : "total", sinceImport: sinceImport(L, B.lines.has("imported") ? "imported" : "total"), asBrought: L.asBrought !== false,
    state: work, unexplained, wrong: lines.filter(l => l.wrong).map(l => ({ key: l.key, label: l.label, sentence: l.wrong })), staged,
    runs: L.runs.map(({ aside, fixedAside, ...r }) => r), undone: L.undone, reports: L.reports.map(r => ({ ...rep(r), unreadable: r.unreadable || null })),
    countLabels: Object.fromEntries(Object.entries(S.COUNTS).map(([k, v]) => [k, v.label])) };
}

// The rows behind one number: old, steward, one reason, or unexplained. Amounts in dollars for money, whole people or gifts for counts.
function partRows(L, lineKey, part) {
  const B = build(L), x = B.lines.get(lineKey); if (!x) return [];
  const { line } = x, count = line.kind !== "money", f = count ? "n" : "cents", amt = v => (count ? v : v / 100);
  const nameOf = r => { const id = r.gift ? r.gift.donor_id : r.donorId, d = id && L.ledger.donors.get(id); return { donor_id: id || null, name: (d && d.name) || r.who || "No name in the file" }; };
  const sheets = new Map(); for (const r of B.rows) if (r.sheet) sheets.set(r.importId, (sheets.get(r.importId) || new Set()).add(r.sheet));
  const where = r => (r.line ? `${sheets.get(r.importId).size > 1 || / \+ /.test(r.file) ? r.sheet : r.file}, row ${r.line}` : r.file);
  const row = (r, v, why, i = "") => ({ id: r.id + i, type: "gift", ...nameOf(r), date: (part === "steward" && (r.gift || r.then) ? S.dayOf(r) : r.date) || null, amount: amt(v), detail: why ? `${where(r)}: ${why}` : where(r) });
  if (part === "later") return laterRows(L).map((x, i) => row(x.r, x.cents, x.why, `:${i}`));
  if (part === "unexplained") return line.unexplained ? [{ id: `${lineKey}:unexplained`, type: "total", donor_id: null, name: "Not explained", date: null, amount: amt(line.unexplained),
    detail: "No row in your files accounts for this. It is what your old system's number says over (or under) every row Steward was given." }] : [];
  if (part === "old" && x.oldRows) return x.oldRows.map((o, i) => ({ id: `${lineKey}:old${i}`, type: "total", donor_id: o.donorId || null, name: o.name, date: null, amount: count ? o.n : amt(o.cents), detail: o.detail }));
  if (x.donors) {
    if (part === "steward" || part === "old") {
      const seen = new Set(), out = [];
      for (const c of x.cells) { const k = part === "old" ? c.old && c.old.n > 0 && (c.r.oldKey || `row:${c.r.id}`) : c.now && c.now.n && c.r.kind !== "since" && S.holderOf(c.r); if (k && !seen.has(k)) { seen.add(k); out.push({ ...row(c.r, 1), id: `${part}:${k}`, date: null, detail: part === "old" && c.r.oldId ? `Number ${c.r.oldId} in your old system` : null }); } }
      return out;
    }
    return x.donors.parts.filter(p => p.group === part).map((p, i) => ({ ...row(p.r, p.value, p.why, `:${i}`), date: null }));
  }
  if (part === "old" || part === "steward") { const side = part === "old" ? "old" : "now"; return x.cells.filter(c => c[side] && c[side][f]).map(c => row(c.r, c[side][f])); }
  return x.cells.map(c => ({ c, d: (c.now ? c.now[f] : 0) - (c.old ? c.old[f] : 0) })).filter(y => y.d && S.groupOf(y.c.r)[0] === part).map(y => row(y.c.r, y.d, S.groupOf(y.c.r)[1]));
}

// The gifts that changed since a signature, one row each, as they stand now (a removed gift has no row left to open).
function changedRows(L, sigId) {
  const sig = L.signatures.find(x => x.id === sigId); if (!sig) return [];
  const c = require("./signed").changedSince(sig, L), gifts = new Map(L.ledger.gifts.map(g => [g.id, g]));
  const one = (id, why) => { const g = gifts.get(id); return { id, type: "gift", donor_id: g ? g.donor_id : null, name: g ? g.donor_name : "A gift no longer in Steward", date: g ? g.day : null, amount: 1, detail: g ? `${why}. Now ${usd(g.cents)}` : why }; };
  return [...c.edited.map(id => one(id, "Edited since signed")), ...c.removed.map(id => one(id, "Removed since signed")), ...c.added.map(id => one(id, "Added since signed"))];
}

module.exports = { runOf, changedRows, loadMigration, buildSheet, partRows, systemLabel, spanWords, usd, TOP };
