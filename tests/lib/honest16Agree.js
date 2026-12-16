// tests/lib/honest16Agree.js · HONEST-16 items 3 and 4. MEMBERSHIPS AND YEAR-END COUNTS, IN THE TRUTH CHECK.
//
//   members    each status's headline = its dialog's rows = the list's rows = the level rows added up = the report's, all
//              of them the memberships typed into the database for people on file; the members in the Trash are named.
//   statements the year's one sum foots, and each number in it is the receipts in the database.
// The expected figures are written out here in SQL, with no app code.
"use strict";

async function honest16Agree({ orgId, get, q, agree, diffs, skip }) {
  const no = skip || new Set();
  if (!no.has("memberships")) await membersAgree({ orgId, get, q, agree, diffs });
  if (!no.has("statements")) await ledgerAgree({ orgId, get, q, agree, diffs });
}

async function membersAgree({ orgId, get, q, agree, diffs }) {
  const all = await get("/memberships").catch(() => null), levels = await get("/membership-levels").catch(() => null);
  if (!all || !all.byStatus || !Array.isArray(levels && (levels.levels || levels))) return;
  const list = levels.levels || levels;
  const latest = `m.id = (SELECT x.id FROM memberships x WHERE x.org_id = m.org_id AND x.donor_id = m.donor_id ORDER BY x.starts_on DESC, x.created_at DESC LIMIT 1)`;
  // A membership always has its level (the foreign key): clean1-merge plants one without, its checks off.
  const rows = await q(`SELECT m.status, (d.deleted_at IS NULL AND d.erased_at IS NULL) AS here, (d.deleted_at IS NOT NULL AND d.erased_at IS NULL) AS bin, COUNT(*)::int AS n
      FROM memberships m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id JOIN membership_levels l ON l.id = m.level_id WHERE m.org_id = $1 AND (m.status <> 'lapsed' OR ${latest}) GROUP BY 1, 2, 3`, [orgId]);
  for (const s of ["active", "grace", "lapsed", "cancelled"]) {
    const want = rows.filter(r => r.status === s && r.here).reduce((n, r) => n + r.n, 0);
    const src = (all.byStatusSource || {})[s], dialog = src ? await get(`/figures/${src.key}/rows?${new URLSearchParams({ ...src.params, page: "1", pageSize: "1" })}`).catch(() => null) : null;
    const only = await get(`/memberships?status=${s}`).catch(() => null);
    const said = [["the memberships on file", want], ["the headline", Number(all.byStatus[s] || 0)], ["the level rows", list.reduce((n, l) => n + Number((l.counts || {})[s] || 0), 0)]];
    if (only && Array.isArray(only.members)) said.push(["the list, filtered to it", only.members.length]);
    if (dialog && dialog.count != null) said.push(["its dialog", Number(dialog.count)]);
    agree(`memberships: ${s}`, said);
  }
  const bin = rows.filter(r => r.bin && r.status !== "renewed").reduce((n, r) => n + r.n, 0);
  if (bin && !((all.leftOut || {}).sentence || "").startsWith(`${bin} `)) diffs.push(`memberships: ${bin} belong to people in the Trash and the screen doesn't say so: ${JSON.stringify(all.leftOut)}`);
}

async function ledgerAgree({ orgId, get, q, agree, diffs }) {
  const ready = await get("/receipts/year-end/ready").catch(() => null);
  if (!ready || !ready.year) return;
  const h = await get(`/receipts/year-end/runs?year=${ready.year}`).catch(() => null), L = h && h.ledger;
  if (!L) return diffs.push(`Tax Receipts ${ready.year}: the runs come with no sum beside them`);
  const [w] = await q(`SELECT COUNT(*)::int AS ever, COUNT(*) FILTER (WHERE voided_at IS NULL)::int AS standing,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM statement_run_items i WHERE i.receipt_id = r.id AND i.change IN ('new','changed')))::int AS by_runs
      FROM receipts r WHERE r.org_id = $1 AND r.tax_year = $2 AND r.type IN ('year_end','household_year_end')`, [orgId, ready.year]);
  const sum = a => a.reduce((n, x) => n + x.n, 0);
  agree(`Tax Receipts ${ready.year}: who gets a statement today`, [["the readiness line", ready.statements], ["the sum's first line", L.today]]);
  agree(`Tax Receipts ${ready.year}: statements standing`, [["the receipts", w.standing], ["the sum", L.standing], ["its lines added up", L.today + sum(L.lines)]]);
  agree(`Tax Receipts ${ready.year}: statements ever made`, [["the receipts", w.ever], ["the sum", L.ever], ["its lines added up", sum(L.made)], ["each run's added up, and the ones made one at a time", Object.values(L.runs).reduce((n, r) => n + r.made, 0) + L.oneByOne]]);
  agree(`Tax Receipts ${ready.year}: statements made by runs`, [["the receipts", w.by_runs], ["each run's added up", Object.values(L.runs).reduce((n, r) => n + r.made, 0)]]);
}

module.exports = { honest16Agree };
