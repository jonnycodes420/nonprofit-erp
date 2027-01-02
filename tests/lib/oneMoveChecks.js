// tests/lib/oneMoveChecks.js · ONE-MOVE-1, run by tests/insights.test.js (§OM). Made-up people only.
//
//   §OM1 one person's move and ask is the same on Home, the profile's Next move (the Activity
//        banner), the Giving tab's "Next:" line and its suggested ask. A lapsing $10,000 donor
//        whose largest gift was $50,000 and who also has a legacy signal: every surface reads
//        "Ask $10,000: what they gave last, on <day>." (main: Home asked $50,000 under "Ask for
//        what they gave last", and the profile led with the Planned card's "No money ask").
//   §OM2 a household member's step is labelled a household step and names whose gift it is; a
//        household member moved to the trash drives nobody's move (main: "thank Bravo for the
//        $50 gift" on the member who gave nothing; the trashed member's pledge still asked).
//   §OM3 one donor's gifts on one day make one thank-you draft that names each gift (NUMBERS-10:
//        "your gifts of $40 and $60", main said "$100" as if one gift); marking it sent thanks both
//        gifts and Undo puts both back (main: two drafts). The Gift History header counts and totals
//        exactly the rows listed and names the refund row it does not count (NUMBERS-10 item 4).
//
// Dates are the run's own (tests/clock.js), so the server's today and the fixture agree.
"use strict";
const { dayOffset } = require("../clock");

async function oneMove({ ok, api, q, freshOrg }) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const settled = async (tok, path) => { let r; for (let i = 0; i < 30; i++) { r = await api("GET", path, tok); if (r.status === 200 && r.body && !r.body.preparing && !r.body.stale) return r; await wait(1000); } return r; };

  // ── §OM1 ────────────────────────────────────────────────────────────────
  {
    const tok = await freshOrg("org_om1one", "One Move (test)");
    const d = (await api("POST", "/donors", tok, { name: "Quinn Lapsewell", email: "quinn@om1.test" })).body;
    let lastDay = null;
    for (let k = 0; k < 11; k++) {   // every six months, the largest $50,000, the last $10,000 fourteen months ago
      const day = dayOffset(-425 - 180 * (10 - k)), amt = k === 3 || k === 8 ? "50000" : "10000";
      const r = await api("POST", `/donors/${d.id}/gifts`, tok, { amount: amt, date: day, type: "cash", confirmFarOutside: true });
      if (amt === "50000") await api("POST", `/gifts/${r.body.gift.id}/confirm-amount`, tok);   // HONEST-16: a young org's $50,000 waits for someone to confirm it
      lastDay = day;
    }
    for (let i = 0; i < 20; i++) { const x = (await api("POST", "/donors", tok, { name: `Filler Person${i}`, email: `f${i}@om1.test` })).body; await api("POST", `/donors/${x.id}/gifts`, tok, { amount: String(100 + i), date: dayOffset(-30 - i), type: "cash" }); }
    await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1`, ["org_om1one"]);   // HONEST-15: each typed gift opens a thank-you draft, and nobody is asked before it is sent
    const home = await settled(tok, "/insights");
    const hm = [].concat(...((home.body.deck && home.body.deck.tabs) || []).map(t => t.moves)).find(m => (m.ids || []).includes(d.id));
    const pm = (await settled(tok, `/insights/donor/${d.id}`)).body.move;
    const st = (await api("GET", `/donors/${d.id}/status`, tok)).body;
    const sc = (await api("GET", `/donors/${d.id}/scores`, tok)).body;
    const words = hm && hm.ask && hm.ask.words;
    ok("§OM1 Home leads with Lapsing and asks for what they gave last: \"Ask $10,000: what they gave last, on …\"",
      !!hm && hm.kind === "lapsing" && /^Ask \$10,000: what they gave last, on /.test(words || ""), JSON.stringify(hm && { kind: hm.kind, ask: hm.ask, also: hm.also }));
    ok("§OM1 the profile's Next move is the same move and the same ask", !!pm && pm.kind === "lapsing" && pm.item.how.ask.words === words, JSON.stringify(pm && { kind: pm.kind, ask: pm.item.how.ask }));
    ok("§OM1 the Giving tab's Next line and its suggested ask are $10,000, the same ask",
      st.next && /\$10,000/.test(st.next.text) && !/\$50,000/.test(st.next.text) && sc.suggestedAsk && sc.suggestedAsk.askCents === 1000000 && sc.suggestedAsk.sentence === words,
      JSON.stringify([st.next && st.next.text, sc.suggestedAsk]));
    ok("§OM1 the ask names the gift it came from", pm && pm.item.how.ask.gift && pm.item.how.ask.gift.date === lastDay && pm.item.how.ask.gift.cents === 1000000, JSON.stringify(pm && pm.item.how.ask));
  }

  // ── §OM2 ────────────────────────────────────────────────────────────────
  {
    const ORG = "org_om1house";
    const tok = await freshOrg(ORG, "One Move House (test)");
    const a = (await api("POST", "/donors", tok, { name: "Alma Brightcourt", email: "alma@om1.test" })).body;
    const b = (await api("POST", "/donors", tok, { name: "Bram Brightcourt", email: "bram@om1.test" })).body;
    const hh = await api("POST", "/households", tok, { memberIds: [a.id, b.id], primaryDonorId: a.id });
    await api("POST", `/donors/${a.id}/gifts`, tok, { amount: "50", date: dayOffset(-1), type: "cash" });
    const bm = (await settled(tok, `/insights/donor/${b.id}`)).body;
    const sayBram = bm.move ? !!bm.move.household : bm.after ? bm.after.giverId === a.id && bm.after.giver === "Alma Brightcourt" : false;
    ok("§OM2 on the member who gave nothing, the step is the household's and names whose gift it is", hh.status < 300 && sayBram,
      JSON.stringify({ hh: hh.status, move: bm.move && { kind: bm.move.kind, household: bm.move.household }, after: bm.after && { giverId: bm.after.giverId, giver: bm.after.giver } }));
    const pl = await api("POST", `/donors/${a.id}/pledges`, tok, { amount: "1200", dueDate: dayOffset(60) });
    const del = await api("DELETE", `/donors/${a.id}`, tok);
    const after = (await settled(tok, `/insights/donor/${b.id}`)).body;
    const pledgeMove = after.move && after.move.item && after.move.item.pledgeId;
    const alma = after.after && after.after.giverId === a.id;
    ok("§OM2 after the member who gave is trashed, their pledge and gift drive nobody's move", pl.status < 300 && del.status < 300 && !pledgeMove && !alma,
      JSON.stringify({ pledge: pl.status, del: del.status, move: after.move && after.move.kind, after: after.after }));
  }

  // ── §OM3 ────────────────────────────────────────────────────────────────
  {
    const ORG = "org_om1thanks";
    const tok = await freshOrg(ORG, "One Move Thanks (test)");
    const d = (await api("POST", "/donors", tok, { name: "Tamsin Twicegift", email: "tamsin@om1.test" })).body;
    await q(`UPDATE donors SET created_at = NOW() - INTERVAL '30 days' WHERE org_id = $1`, [ORG]);   // FIX-63 item 5: started with Steward before yesterday's gifts, so their draft is a ready one
    await api("POST", `/donors/${d.id}/gifts`, tok, { amount: "40", date: dayOffset(-1), type: "cash" });
    await api("POST", `/donors/${d.id}/gifts`, tok, { amount: "60", date: dayOffset(-1), type: "cash" });
    let drafts = [];
    for (let i = 0; i < 20 && drafts.length === 0; i++) { await wait(500); drafts = await q(`SELECT id, also_gift_ids, body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, d.id]).catch(() => []); }
    await wait(1500);
    drafts = await q(`SELECT id, also_gift_ids, body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, d.id]).catch(e => [{ err: e.message }]);
    // NUMBERS-10 item 4 (W-1127-Finance-01): the draft names each gift, never the day's sum as one gift
    // (main: "Thank you for your gift of $100").
    ok("§OM3 one donor's two gifts on one day make one thank-you draft that names each gift: \"your gifts of $40 and $60\", never \"$100\"",
      drafts.length === 1 && /your gifts of \$40 and \$60\b/.test(drafts[0].body || "") && !/\$100\b/.test(drafts[0].body || ""),
      JSON.stringify(drafts.map(x => ({ also: x.also_gift_ids, body: String(x.body || "").slice(0, 160) }))));
    const ty = (await api("GET", "/thank-yous", tok)).body || {};
    const row = (ty.drafts || []).find(x => x.donorId === d.id) || {};
    ok("§OM3 the thank-you queue's row carries the day's other gift by its amount (the line reads \"$40 and $60 on …\")",
      Math.round(Number(row.amount) * 100) + (row.alsoGifts || []).reduce((n, a) => n + Math.round(Number(a.amount) * 100), 0) === 10000 && (row.alsoGifts || []).length === 1,
      JSON.stringify({ amount: row.amount, also: row.alsoGifts }));
    // NUMBERS-10 item 4: the Gift History header counts and totals exactly the rows listed, and names the rest.
    const gs = await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount = 60`, [ORG, d.id]);
    const rf = gs[0] ? await api("POST", `/gifts/${gs[0].id}/refund`, tok, { amount: "15", reason: "NUMBERS-10 fixture" }) : { status: 0 };
    const prof = (await api("GET", `/donors/${d.id}`, tok)).body || {};
    const rows = prof.gifts || [], head = prof.gift_history_head || {};
    const inCount = rows.filter(g => g.in_count === true).length;
    const inTotal = rows.filter(g => g.in_total === true).reduce((n, g) => n + Math.round(Number(g.amount) * 100), 0);
    ok("§OM3 the Gift History header foots to the rows listed: 2 gifts (the glance's count), $85 after a $15 refund, and the refund row named, not counted",
      (rf.status === 200 || rf.status === 201) && rows.length === 3 && inCount === 2 && inCount === prof.gift_count && inTotal === 8500
      && head.words === "Total: $85 · 2 gifts · 3 rows listed: 1 refund (-$15), not in the count",
      JSON.stringify({ refund: rf.status, rows: rows.length, inCount, glance: prof.gift_count, inTotal, words: head.words }));
    const thanked = async () => (await q(`SELECT COUNT(*) FILTER (WHERE thanked_at IS NOT NULL)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, d.id]))[0].n;
    const s = drafts[0] ? await api("POST", `/thank-yous/${drafts[0].id}/sent`, tok, {}) : { status: 0 };
    const n1 = await thanked();
    const u = drafts[0] ? await api("POST", `/thank-yous/${drafts[0].id}/unsent`, tok, {}) : { status: 0 };
    const n2 = await thanked();
    ok("§OM3 marking it sent thanks both gifts, and Undo puts both back", s.status === 200 && n1 === 2 && u.status === 200 && n2 === 0, JSON.stringify([s.status, n1, u.status, n2]));

    // Two gifts of one day saved at the same moment are one letter (main: each read no draft yet, and wrote its own), and a
    // letter written again after an edit names every gift it covers, whichever was edited (main: the edited one alone, or the old amount).
    const day = dayOffset(-1), of = async id => q(`SELECT body, cardinality(also_gift_ids) AS also FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]);
    const until = async (id, done) => { let r; for (let i = 0; i < 60; i++) { r = await of(id); if (done(r)) return r; await wait(250); } return r; };
    const p = (await api("POST", "/donors", tok, { name: "Ines Samemoment", email: "ines@om1.test" })).body;
    await q(`CREATE OR REPLACE FUNCTION om3_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(2); RETURN NEW; END $f$`);
    await q(`CREATE TRIGGER om3_slow BEFORE INSERT OR UPDATE ON thank_you_drafts FOR EACH ROW WHEN (NEW.donor_id = '${p.id}') EXECUTE FUNCTION om3_slow()`);
    const two = async list => (await Promise.all(list.map(amount => api("POST", `/donors/${p.id}/gifts`, tok, { amount, date: day, type: "cash", confirmDuplicate: true })))).map(r => (r.body || {}).gift || {});
    let gifts = [], together, four;
    try {
      gifts = await two(["30", "45"]);
      together = await until(p.id, r => r.length === 1 && Number(r[0].also) === 1);
      await two(["61", "72"]);   // both join the one that waits
      four = await until(p.id, r => r.length === 1 && Number(r[0].also) === 3);
    } finally { await q("DROP TRIGGER om3_slow ON thank_you_drafts"); await q("DROP FUNCTION om3_slow()"); }
    ok("§OM3 two gifts of one day saved at the same moment are one draft that names both", together.length === 1 && /\$30\b/.test(together[0].body) && /\$45\b/.test(together[0].body), JSON.stringify(together));
    ok("§OM3 two more joining it at the same moment: it names all four", four.length === 1 && ["$30", "$45", "$61", "$72"].every(w => four[0].body.includes(w)), JSON.stringify(four));
    for (const [i, amount, want] of [[0, "35", ["$35", "$45"]], [1, "50", ["$35", "$50"]]]) {
      const e = await api("PUT", `/gifts/${gifts[i].id}`, tok, { amount }), r = await of(p.id);
      ok(`§OM3 one of the two edited to $${amount}: the saved letter names both gifts as they are now`, e.status === 200 && r.length === 1 && /your gifts of /.test(r[0].body) && want.every(w => r[0].body.includes(w)), JSON.stringify([e.status, r]));
    }

    // A gift corrected while another joins its letter: the letter names both as they are now (main: the corrected one alone).
    const give = async (id, amount) => ((await api("POST", `/donors/${id}/gifts`, tok, { amount, date: day, type: "cash", confirmDuplicate: true })).body || {}).gift || {};
    const c = (await api("POST", "/donors", tok, { name: "Odile Corrected", email: "odile@om1.test" })).body;
    const first = await give(c.id, "30"); await until(c.id, r => r.length === 1);
    await q(`CREATE FUNCTION om3_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(2); RETURN NEW; END $f$`);
    await q(`CREATE TRIGGER om3_slow BEFORE INSERT OR UPDATE ON thank_you_drafts FOR EACH ROW WHEN (NEW.donor_id = '${c.id}') EXECUTE FUNCTION om3_slow()`);
    let fixed;
    const now = r => r.length === 1 && Number(r[0].also) === 1 && r[0].body.includes("$35") && r[0].body.includes("$45");
    try {
      const second = give(c.id, "45");   // not waited for: its letter is being written while the first gift is corrected
      for (let i = 0; i < 100 && !(await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`)).length; i++) await wait(50);
      await api("PUT", `/gifts/${first.id}`, tok, { amount: "35" }); await second;
      fixed = await until(c.id, now);
    } finally { await q("DROP TRIGGER om3_slow ON thank_you_drafts"); await q("DROP FUNCTION om3_slow()"); }
    ok("§OM3 a gift corrected while another joins its letter: the letter names both as they are now", now(fixed), JSON.stringify(fixed));

    // Each of two gifts has written a letter, and the other one is marked sent just as this one joins it: this gift keeps its own.
    const DG = require("../../server/outreach/draftGifts"), { query } = require("../../server/db/query"), finished = `%${require("../../shared/numbers/thanks").FINISHING}%`;
    const s1 = (await api("POST", "/donors", tok, { name: "Petra Sentalready", email: "petra@om1.test" })).body;
    const a = await give(s1.id, "30"); await until(s1.id, r => r.length === 1);
    const b = await give(s1.id, "45"); await until(s1.id, r => r.length === 1 && Number(r[0].also) === 1);
    await q(`UPDATE thank_you_drafts SET also_gift_ids = '{}' WHERE org_id=$1 AND gift_id=$2`, [ORG, a.id]);
    await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) SELECT 'ty_om3_' || id, org_id, donor_id, $2, 'Thank you for your gift of $45.', voice FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$3`, [ORG, b.id, a.id]);
    const letters = () => q(`SELECT id, gift_id, also_gift_ids, body, sent_at IS NOT NULL AS sent FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 ORDER BY gift_id = $3`, [ORG, s1.id, b.id]);
    const [other, mine] = await letters(), joinIt = () => DG.join(query, ORG, other, { giftId: b.id, body: "Both.", also: [b.id], finished });
    let went;
    await DG.oneForTheDay(query, ORG, { id: mine.id, donorId: s1.id, finished }, async () => { await api("POST", `/thank-yous/${other.id}/sent`, tok, {}); went = await joinIt(); return null; });
    const kept = await letters();
    ok("§OM3 the other letter is sent just before this gift joins it: this gift keeps its own", went === false && kept.length === 2 && kept[0].sent && kept[0].also_gift_ids.length === 0 && !kept[1].sent, JSON.stringify([went, kept]));
    await api("POST", `/thank-yous/${other.id}/unsent`, tok, {});
    await q(`UPDATE thank_you_drafts SET body = 'Changed meanwhile.' WHERE id=$1`, [other.id]);
    const stale = await joinIt(), two2 = await letters();
    await q(`UPDATE thank_you_drafts SET body = $2 WHERE id=$1`, [other.id, other.body]);
    const joined = await joinIt(), one = await letters();
    ok("§OM3 its words changed meanwhile: nothing is written; otherwise it joins, and its own goes in the same step", stale === false && two2.length === 2 && joined === true && one.length === 1 && one[0].also_gift_ids[0] === b.id, JSON.stringify([stale, two2.length, joined, one]));
  }
}

module.exports = { oneMove };
