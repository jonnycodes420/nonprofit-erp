// tests/lib/ledger1Checks.js · LEDGER-1 item 6. EVERY SURFACE THE RATCHET NAMES, ASKED AT ONCE.
//
// Each check holds a surface against a key worked out here by hand in SQL (never through
// shared/numbers/), and against the other surfaces that show the same figure:
//   · pipeline   Home's Major gifts card, the board (every board) and the figure source each stage
//                opens, against people assigned to a fundraiser at each stage (placed, else
//                suggested); Lapsed beside the pipeline, never in it; each board card's Lifetime and
//                ask against that person's profile and their open proposals.
//                The fleet read 10/78/493/22/233 (836) on Home vs 10/53/310/8/155 + Lapsed 182.
//   · drift      Drift's heading (past their pattern, early signs, at risk) against the rows it lists.
//                The fleet read 16 + 27 = 43 and $26,185 over 40 rows summing to $22,185.
//   · yearEnd    Home's Year-end card: its amount against the gifts its figure opens; its goal line
//                names the goal's own raised figure, not the since-Nov-1 total.
//   · draftText  each thank-you draft names its gift's amount as the gift row holds it now.
//                The fleet read $2,608 in a draft for a gift of $2,686.20.
//   · paged      the year's gifts drawer and the Donors list, paged at 50: no row twice, every row
//                once; the Acknowledgment backlog's pages, added, foot to its head.
//                The fleet read the last 17 rows repeating the top, and a page-1 "Total" unlabeled.
"use strict";

const PIPE = ["prospect", "qualify", "cultivate", "solicit", "steward"];

async function ledger1Checks({ orgId, get, q, agree, diffs, skip, today, key }) {
  const cents = v => Math.round(Number(v || 0) * 100);
  const money = c => `$${(Number(c) / 100).toFixed(2)}`;
  // The walks (pages, each card's profile, the backlog over all time) are for an org a suite builds
  // to the size of the defect. On an import-sized org (import-systems' 4,314 people and 14k gifts) they
  // held the server past the next import's request; the counts above them still run there.
  const small = !key || !(key.people > 1500);
  if (!small) { skip = new Set([...skip, "paged"]); }
  let cardsP = null;
  const homeCards = () => (cardsP = cardsP || get("/home/cards").catch(() => null));

  // ── pipeline ──
  if (!skip.has("pipeline")) {
    const key = await q(`SELECT COALESCE(stage, suggested_stage) AS s, COUNT(*)::int AS n FROM donors
                          WHERE org_id = $1 AND deleted_at IS NULL AND erased_at IS NULL AND assigned_to IS NOT NULL
                            AND COALESCE(stage, suggested_stage) IN ('prospect','qualify','cultivate','solicit','steward','lapsed')
                          GROUP BY 1`, [orgId]);
    const k = s => (key.find(r => r.s === s) || {}).n || 0;
    const board = await get("/pipeline?scope=all").catch(() => null);
    const cards = await homeCards();
    const home = cards && cards.major;
    for (const s of [...PIPE, "lapsed"]) {
      const homeN = home ? (s === "lapsed" ? (home.lapsed ? home.lapsed.n : 0) : ((home.stages || []).find(x => x.stage === s) || { n: 0 }).n) : undefined;
      const src = (home || k(s)) ? await get(`/figures/pipeline-stage/rows?stage=${s}&page=1&pageSize=1`).catch(() => null) : null;
      agree(`ledger1 pipeline ${s}`, [["by hand (assigned, at this stage)", k(s)],
        ["Home's Major gifts card", homeN],
        ["the board (every board)", board && board.counts ? board.counts[s] : undefined],
        ["the stage's rows (pipeline-stage)", src ? src.totalRows : undefined]]);
    }
    const inPipe = PIPE.reduce((t, s) => t + k(s), 0);
    agree("ledger1 pipeline: in the pipeline (Lapsed not in it)", [["by hand", inPipe],
      ["the board's count", board && board.pipeline ? board.pipeline.inPipeline : undefined],
      ["Home's card", home ? home.inPipeline : undefined]]);
    if (board && board.pipeline && !/Lapsed is not a stage/.test(board.pipeline.definition || "")) diffs.push("ledger1 pipeline: the board does not say whether Lapsed is a stage");
    if (home && home.stagesDefinition !== (board && board.pipeline && board.pipeline.definition)) diffs.push("ledger1 pipeline: Home's card and the board define the pipeline in different words");
    // each card: Lifetime is the profile's, the ask is their open proposals (by hand)
    const cardsOn = board && board.columns ? Object.values(board.columns).flat().slice(0, small ? 12 : 3) : [];
    if (cardsOn.length) {
      const asks = await q(`SELECT donor_id, ROUND(SUM(target_amount)::numeric * 100)::bigint AS c FROM opportunities
                             WHERE org_id = $1 AND status = 'open' AND donor_id = ANY($2::text[]) GROUP BY donor_id`, [orgId, cardsOn.map(c => c.donorId)]);
      for (const c of cardsOn) {
        const prof = await get(`/donors/${encodeURIComponent(c.donorId)}`).catch(() => null);
        agree(`ledger1 pipeline card ${c.donorId}: Lifetime`, [["the profile's Lifetime", prof && prof.total_giving != null ? cents(prof.total_giving) : undefined],
          ["the board card", cents(c.totalGiving)]], money);
        agree(`ledger1 pipeline card ${c.donorId}: ask`, [["their open proposals, by hand", Number((asks.find(a => a.donor_id === c.donorId) || { c: 0 }).c)],
          ["the board card", cents(c.askAmount)]], money);
      }
    }
  }

  // ── drift ──
  if (!skip.has("driftHead")) {
    const d = await get("/drift?all=1&includeMedium=1").catch(() => null);
    if (d && Array.isArray(d.list)) {
      const high = d.list.filter(r => r.confidence === "high"), med = d.list.filter(r => r.confidence === "medium");
      agree("ledger1 drift: past their pattern", [["the rows listed", high.length], ["the heading", d.counts.driftingHigh]]);
      agree("ledger1 drift: early signs", [["the rows listed", med.length], ["the heading", d.counts.driftingMedium]]);
      agree("ledger1 drift: at risk", [["the listed rows' usual gifts, added", high.reduce((t, r) => t + cents(r.usualGift), 0)],
        ["the heading", cents(d.atRiskAmount)]], money);
      if (d.list.some(r => r.handled)) diffs.push("ledger1 drift: a person reached in the last 30 days is listed");
    }
  }

  // ── year-end card ──
  if (!skip.has("yearEnd")) {
    const cards = await homeCards();
    const ye = cards && cards.yearEnd;
    if (ye && ye.source) {
      const f = await get(`/figures/gifts/rows?from=${ye.source.params.from}&to=${ye.source.params.to}&page=1&pageSize=1`).catch(() => null);
      const h = key && key.between ? key.between(ye.from, ye.to < today ? ye.to : today) : null;   // THE KEY (TRUTH-1): hard credit, refunds off
      agree("ledger1 year-end: given since Nov 1", [["the card", ye.cents], ["the rows it opens", f ? cents(f.value) : undefined],
        ["the key (hard credit, refunds off)", h ? h.cents : undefined]], money);
      if (ye.goal) {
        const words = String(ye.goal.sentence || "");
        if (!words.includes(`$${Math.round(ye.goal.raisedCents / 100).toLocaleString("en-US")} raised`)) diffs.push(`ledger1 year-end: the goal line does not name the goal's own raised figure ("${words}")`);
        if (ye.goal.raisedCents !== ye.cents && words.includes(`$${Math.round(ye.cents / 100).toLocaleString("en-US")} raised`)) diffs.push("ledger1 year-end: the goal line names the since-Nov-1 total as the goal's raised");
      }
    }
  }

  // ── thank-you drafts name the gift as it is now ──
  if (!skip.has("draftText")) {
    const ty = await get("/thank-yous").catch(() => null);
    const drafts = (ty && ty.drafts) || [];
    if (drafts.length) {
      const ids = drafts.flatMap(d => [d.giftId, ...(d.alsoGifts || []).map(a => a.id)]).filter(Boolean);
      // MONEY-2 item 3: a draft thanks for the gift as it is after refunds (the gift plus its negative refund rows).
      const rows = await q(`SELECT g.id, g.amount + COALESCE((SELECT SUM(r.amount) FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id), 0) AS amount
                              FROM gifts g WHERE g.org_id = $1 AND g.id = ANY($2::text[])`, [orgId, ids]);
      const amt = new Map(rows.map(r => [r.id, cents(r.amount)]));
      const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
      for (const d of drafts) {
        if (!/\bgifts? of \$|making it \$/.test(d.body || "")) continue;   // her own words: no gift clause to hold
        for (const id of [d.giftId, ...(d.alsoGifts || []).map(a => a.id)]) {
          if (amt.has(id) && !String(d.body).includes(usd(amt.get(id)))) diffs.push(`ledger1 thank-you draft ${d.id}: the gift row says ${usd(amt.get(id))}, the draft does not name it`);
        }
      }
    }
  }

  // ── paged lists: no row twice, every row once; a page's foot is that page ──
  if (!skip.has("paged")) {
    const walk = async (label, pageOf, idOf, total, max = 8) => {
      const seen = new Map(); let n = 0;
      for (let p = 1; p <= max; p++) {
        const rows = await pageOf(p).catch(() => null);
        if (!rows || !rows.length) break;
        for (const r of rows) { const id = idOf(r); n++; if (seen.has(id)) { diffs.push(`ledger1 paged ${label}: ${id} is on page ${seen.get(id)} and again on page ${p}`); return; } seen.set(id, p); }
        if (rows.length < 50) break;
      }
      if (total != null && total <= 50 * max && n !== total) diffs.push(`ledger1 paged ${label}: the pages hold ${n} rows, the list says ${total}`);
    };
    const yr = String(today).slice(0, 4);
    const g1 = await get(`/figures/gifts/rows?from=${yr}-01-01&to=${today}&page=1&pageSize=50`).catch(() => null);
    if (g1) await walk("the year's gifts drawer", p => get(`/figures/gifts/rows?from=${yr}-01-01&to=${today}&page=${p}&pageSize=50`).then(b => b.rows || []),
      r => `${r.id}|${r.detail || ""}|${r.amount}`, g1.totalRows);
    for (const sort of ["", "&sort=name&dir=asc", "&sort=last_gift_date&dir=desc"]) {
      const first = await get(`/donors?limit=50&offset=0${sort}`).catch(() => null);
      if (first && Array.isArray(first.donors)) await walk(`the Donors list${sort || " (default order)"}`,
        p => get(`/donors?limit=50&offset=${(p - 1) * 50}${sort}`).then(b => b.donors || []), r => r.id, first.total);
    }
    const ack = await get("/saved-reports/std:ack-backlog/run?from=0001-01-01").catch(() => null);
    if (ack && ack.paging && ack.totals) {
      let sum = 0, n = 0;
      for (let p = 1; p <= Math.min(ack.paging.pages, 10); p++) {
        const b = p === 1 ? ack : await get(`/saved-reports/std:ack-backlog/run?from=${ack.paging.from}&to=${ack.paging.to}&page=${p}`).catch(() => null);
        for (const r of (b && b.rows) || []) { sum += cents(r.c2); n++; }
      }
      if (ack.paging.pages <= 10) {
        agree("ledger1 paged the Acknowledgment backlog: gifts", [["the head", ack.totals.count], ["every page's rows", n]]);
        agree("ledger1 paged the Acknowledgment backlog: total", [["the head", cents(ack.figures && ack.figures.total && ack.figures.total.value)], ["every page's rows, added", sum]], money);
      }
    }
  }
}

module.exports = { ledger1Checks };
