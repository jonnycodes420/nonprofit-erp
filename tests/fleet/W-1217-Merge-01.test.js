// fleet: "Merging keeps every gift, so the identical $50 gift counted twice ($100 lifetime), and the director must delete the extra by hand. Also: the audit log has no merge row, despite its own text saying merges are included."
// fixed by: FIX-63
// inputs: three records of one person with one email; the same $2,686.20 gift on all three, and a $15 and a second-day $2,686.20 on one
//
// Compare names the gift both records hold and, on "Same gift", the merge keeps one copy (sameGifts.js, mergeGifts.js). Red
// on main: $8,073.60 for $2,701.20 + $2,686.20 of distinct giving, four drafts, and an audit row that names nobody.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");
const { dayOffset } = require("../clock");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");

const ORG = "org_fleet_w1217m1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1217-Merge-01 (test)");
  await q(`UPDATE orgs SET created_at = NOW() - INTERVAL '90 days' WHERE id=$1`, [ORG]);
  const d1 = dayOffset(-6), d2 = dayOffset(-5), d3 = dayOffset(-2), ids = [];
  for (let i = 0; i < 3; i++) ids.push(await person(tok, "Ledger Recheck One", { email: "ledger.recheck@example.org", forceDuplicate: true, confirmDuplicate: true }));
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '60 days' WHERE org_id=$1`, [ORG]);   // with Steward for 60 days
  for (const id of ids) await give(tok, id, { amount: 2686.2, date: d1 });
  await give(tok, ids[2], { amount: 2686.2, date: d2 });
  await give(tok, ids[2], { amount: 15, date: d3 });
  const state = async () => JSON.stringify({
    people: await q(`SELECT id, deleted_at IS NULL AS live, total_giving, gift_count, last_gift_date FROM donors WHERE org_id=$1 ORDER BY id`, [ORG]),
    gifts: await q(`SELECT * FROM gifts WHERE org_id=$1 ORDER BY id`, [ORG]),
    ledger: await q(`SELECT id, gift_id, amount FROM fin_transactions WHERE org_id=$1 ORDER BY id`, [ORG]),
    drafts: await q(`SELECT * FROM thank_you_drafts WHERE org_id=$1 ORDER BY id`, [ORG]) });
  const drafts = async () => (await api("GET", "/thank-yous", tok)).body.drafts;
  const life = async id => cents((await q(`SELECT total_giving FROM donors WHERE id=$1`, [id]))[0].total_giving);
  // the drafts are written behind each gift
  for (let i = 0; i < 40 && (await drafts()).length < 5; i++) await new Promise(r => setTimeout(r, 250));
  const start = await state();

  const groups = (await api("GET", "/data-health/duplicates", tok)).body.groups || [];
  ok("Data health lists the three as one suggestion of 3 records", groups.length === 1 && groups[0].people.length === 3, groups.map(g => g.people.length));

  // Nobody sees a gift go: a merge with no compare screen stops and says which gift both hold.
  const acc = await api("POST", "/data-health/suggestions/accept", tok, { items: [{ kind: "duplicate", key: groups[0].key }] });
  ok("Accept on the suggestion merges nothing and says why", /same \$2,686\.20 gift/.test(JSON.stringify(acc.body.skipped || [])) && (await state()) === start, acc.body);

  const kept = ids[2], merges = [];
  for (const other of ids.slice(0, 2)) {
    const p = (await api("GET", `/data-health/pair?a=${kept}&b=${other}&keep=${kept}`, tok)).body;
    const g = (p.sameGifts || []).filter(x => x.same);
    ok("Compare asks Same gift? of the one $2,686.20 both hold, and Lifetime counts it once", g.length === 1 && g[0].cents === 268620 && g[0].date === d1 && p.ifOneCents === 538740, { same: p.sameGifts, one: p.ifOneCents });
    const m = await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: other, choices: p.choices, oneGift: g.map(x => x.removeId) });
    ok("the merge keeps one copy and says the total it left", m.status === 201 && m.body.lifetime.keptAfterCents === 538740, m.body);
    merges.push(m.body.mergeId);
  }
  const left = await q(`SELECT date, amount FROM gifts WHERE donor_id=$1 ORDER BY date`, [kept]);
  ok("lifetime equals the sum of the distinct gifts: $2,686.20, $2,686.20 and $15", left.length === 3 && await life(kept) === 538740 && cents(left.reduce((n, g) => n + Number(g.amount), 0)) === 538740, left);
  const after = (await drafts()).filter(d => d.donorId === kept);
  ok("one thank-you draft remains, and it names each gift once", after.length === 1 && /gifts of \$15, \$2,686\.20 and \$2,686\.20/.test(after[0].body) && !/ on [A-Z][a-z]+ \d/.test(after[0].body), after.map(d => d.body));
  const agree = await assertSurfacesAgree(ORG, { token: tok, label: "after the two merges" }).then(() => null, e => String(e.message).slice(0, 600));
  ok("every surface gives one answer after the merges (the truth check)", agree === null, agree);

  const log = (await api("GET", `/audit/log?person=${kept}&limit=50`, tok)).body.rows || [];
  const row = (await q(`SELECT action, entity_type, entity_id, entity_label, summary FROM fin_audit_log WHERE org_id=$1 AND request_path='/data-health/merge'`, [ORG]));
  ok("the audit log has one merge row per merge, naming the person and the gift kept once", row.length === 2 && row.every(r => r.action === "merged" && r.entity_type === "donor" && r.entity_id === kept && /One copy of the \$2,686\.20 gift/.test(r.summary))
    && log.filter(r => r.action === "merged" && /Ledger Recheck One/.test(JSON.stringify(r))).length === 2, { row, log: log.length });

  const changed = await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: await person(tok, "Ledger Recheck Other"), oneGift: [left[0].id || "g_none"] });
  ok("a gift that is not on both records can't be taken off by a merge", changed.status === 409, changed.body);
  await q(`DELETE FROM donors WHERE org_id=$1 AND name='Ledger Recheck Other'`, [ORG]);

  for (const id of merges.reverse()) { const u = await api("POST", `/data-health/merges/${id}/undo`, tok, {}); if (u.status !== 200) ok("undo answers", false, u.body); }
  const back = await state();
  ok("undoing both puts every record, gift, ledger line and draft back as it was", back === start, { start: start.slice(0, 900), back: back.slice(0, 900) });
  const told = (await q(`SELECT facts->>'what' AS what, COUNT(*)::int AS n FROM person_signals WHERE org_id=$1 AND kind='gift.changed' GROUP BY 1 ORDER BY 1`, [ORG])).map(r => `${r.what} ${r.n}`);
  ok("each copy taken off, and put back by Undo, is told to Core (SIGNALS-1)", told.join(", ") === "deleted 2, restored 2", told);

  // An erased person leaves no words behind in what the merge kept for its Undo. Red without personData.js's line.
  const p = (await api("GET", `/data-health/pair?a=${kept}&b=${ids[0]}&keep=${kept}`, tok)).body, g = (p.sameGifts || []).filter(x => x.same);
  const again = await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: ids[0], choices: p.choices, oneGift: g.map(x => x.removeId) });
  const held = async () => (await q(`SELECT gift_undo FROM donor_merges WHERE id=$1`, [again.body.mergeId]))[0].gift_undo;
  const had = !!(await held()), er = await api("POST", `/donors/${kept}/erase`, tok, { confirm: "ERASE" });
  ok("erasing the person clears the gift and the letter the merge had kept", had && er.status === 200 && (await held()) === null, { had, er: er.status });
});
