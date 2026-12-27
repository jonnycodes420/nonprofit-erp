// tests/lib/thankFirstChecks.js · HONEST-15 items 1 to 3, run by tests/insights.test.js (§TF). Made-up people only.
//
//   §TF1 a first-time donor 15 days after an unthanked first gift gets the thank-you, never an ask
//        (main: "Would you give again before the year is out?" beside "not thanked yet").
//   §TF2 thanked, at day 30: one short note on what the gift did, with no ask (main: the second-gift ask).
//   §TF3 at day 95: the second-gift ask is due (a rule that never asks again fails here).
//   §TF4 a giver of two months whose gift was a memorial, and a card payment whose memo names a foundation, get no
//        legacy move (main: both did); someone who earned it (years, a conversation, all thanked) still does, and the
//        same person with no conversation, or with a gift not thanked, does not.
//   §TF5 THE PAGE'S TRUTH: nobody is in an ask (or a legacy suggestion) and in the not-thanked list at once, on Home's
//        five, the whole deck, the cards, the profile, the Giving tab and the scores. Proven able to fail.
//   §TF6 a deck stored before today's gift: the ask becomes the thank-you at the read (applyHolds), and goes when thanked.
//
//   §TF8 FIX-81: an open "Check in on the ask" over a gift not thanked is not the next move, the thank-you is (main: the open
//        step); a $1,200 gift with $900 given back is asked as $300 (main: $1,250); a capacity below their largest gift is dropped.
//
// Dates are the run's own (tests/clock.js).
"use strict";
const { dayOffset, testNow } = require("../clock");
const MA = require("../../shared/numbers/mayAsk");
const TF = require("../../server/insights/thankFirst");

const ASKS = m => !!(m && ((m.ask && m.ask.cents != null) || (m.ask && /^Ask\b/.test(m.ask.words || "")) || m.kind === "planned" || /would you (give|consider)/i.test(m.say || "")));
// people both asked and waiting: the page-level truth, over any list of moves
const both = (moves, waiting) => moves.filter(m => ASKS(m) && [m.lead || m.donorId, ...(m.ids || [])].some(id => waiting.has(id))).map(m => `${m.name}: ${m.kind}`);

async function thankFirst({ ok, api, q, freshOrg }) {
  const ORG = "org_h15thank";
  const tok = await freshOrg(ORG, "Thank First (test)");
  const settled = async path => { let r; for (let i = 0; i < 30; i++) { r = await api("GET", path, tok); if (r.status === 200 && r.body && !r.body.preparing && !r.body.stale) return r.body; await new Promise(s => setTimeout(s, 500)); } return r.body; };
  const P = {};
  let n = 0;
  // Everyone has been on file since before any gift here, so every gift is one that waits for its thanks.
  const person = async (key, name, gifts, { talk = false, household = null } = {}) => {
    const id = P[key] = `${ORG}_${key}`;
    await q(`INSERT INTO donors (id,org_id,name,email,household_id,created_at) VALUES ($1,$2,$3,$4,$5,NOW() - INTERVAL '3000 days')`, [id, ORG, name, `${key}@h15.test`, household]);
    for (const [days, amount, thanked, extra = {}] of gifts) {
      const gid = `g_h15_${key}_${++n}`;
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,notes,tribute_type,tribute_name,thanked_at,created_by) VALUES ($1,$2,$3,$4,$5,'one-time',$6,$7,$8,$9,$10,'system:test')`,
        [gid, ORG, id, amount, dayOffset(-days), extra.method || "check", extra.memo || "", extra.tribute || null, extra.tributeName || null, thanked ? new Date(testNow()).toISOString() : null]);
    }
    if (talk) await api("POST", `/donors/${id}/conversations`, tok, { touchKind: "call", outcome: "reached", line: "Talked for a while", date: dayOffset(-20), nextStep: { skipped: true } });
    await q(`UPDATE donors d SET total_giving=(SELECT COALESCE(SUM(amount),0) FROM gifts WHERE donor_id=d.id), gift_count=(SELECT COUNT(*) FROM gifts WHERE donor_id=d.id),
               last_gift_date=(SELECT MAX(date) FROM gifts WHERE donor_id=d.id), last_gift_amount=(SELECT amount FROM gifts WHERE donor_id=d.id ORDER BY date DESC LIMIT 1) WHERE id=$1`, [id]);
    return id;
  };
  const years = (k, amt, lastThanked = true, extra = {}) => Array.from({ length: k }, (_, i) => [40 + 365 * (k - 1 - i), amt, i < k - 1 || lastThanked, i === 0 ? extra : {}]);
  await person("day15", "Fern Hollowell", [[15, 100, false]]);
  await person("day30", "Otis Marlbrook", [[30, 120, true]]);
  await person("day95", "Nell Copperfield", [[95, 140, true]]);
  await person("newmem", "Ivo Larkspur", [[60, 300, true, { tribute: "memorial", tributeName: "Dorothea Larkspur", memo: "In memory of Dorothea Larkspur" }]], { talk: true });
  await person("cardmemo", "Petra Windermere", [[800, 90, true], [420, 90, true, { method: "Visa", memo: "Square invoice #1043 · Lantern Community Foundation" }]], { talk: true });
  await person("earned", "Harlan Osgood", years(4, 250, true, { tribute: "memorial", tributeName: "Wilma Osgood", memo: "In memory of Wilma Osgood" }), { talk: true });
  await person("untalked", "Beatrix Fennimore", years(4, 250, true, { tribute: "memorial", tributeName: "Cyril Fennimore", memo: "In memory of Cyril Fennimore" }));
  await person("owedlegacy", "Lucius Thornby", years(4, 250, false, { tribute: "memorial", tributeName: "Edna Thornby", memo: "In memory of Edna Thornby" }), { talk: true });
  // gave every five months, stopped, and the last gift was never thanked: Lapsing (or Drift) would ask them back.
  // Five months, not six: gifts six months apart put two of them in one calendar month in two years on some run days
  // (from 22 Dec, 965 and 605 days back are 1 May and 26 Apr), and the rhythm then read "Gives in October", next due a
  // year out, so nobody was asked and §TF5 went red with no change to the product. 150 days apart never pairs a month.
  await person("lapsed", "Cordelia Plum", [[875, 500, true], [725, 500, true], [575, 500, true], [425, 500, false]]);
  await person("older", "Amos Tattersall", [[875, 400, true], [725, 400, false], [575, 400, true], [425, 400, true]]);   // the newest is thanked, an older one is not
  await q(`INSERT INTO households (id,org_id,name) VALUES ($1,$2,'Winslow household') ON CONFLICT DO NOTHING`, [`${ORG}_hh`, ORG]);
  await person("wina", "Greta Winslow", [[1200, 300, true], [430, 300, true]], { household: `${ORG}_hh` });
  await person("winb", "Rolf Winslow", [[20, 75, false]], { household: `${ORG}_hh` });

  // the not-thanked list is Home's own (shared/numbers/thankBacklog.js WAITING), read from the rows
  const { WAITING } = require("../../shared/numbers/thankBacklog");
  const unthanked = async () => new Set((await q(`SELECT DISTINCT g.donor_id AS id FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$2 AND ${WAITING("g", "d", "$1")}`, [dayOffset(-2900), ORG])).map(r => r.id));
  const look = async () => {
    const r = await settled("/insights?moves=all"), five = (await api("GET", "/home/five", tok)).body;
    const moves = ((r.deck && r.deck.tabs) || []).flatMap(t => t.moves.map(m => ({ ...m, tab: t.key })));
    const items = (r.cards || []).flatMap(c => c.items.map(i => ({ ...i, kind: c.kind, ask: i.how && i.how.ask, say: i.how && i.how.say })));
    return { r, moves, items, five: (five.open || []), of: k => moves.find(m => (m.ids || []).includes(P[k])), cards: (r.cards || []).map(c => c.kind) };
  };
  const L = await look();
  const brief = m => m && { kind: m.kind, what: m.what, say: m.say, ask: m.ask && m.ask.words };

  // ── §TF1 to §TF3 ──
  const f = L.of("day15"), o = L.of("day30"), c = L.of("day95");
  ok("§TF1 day 15, the first gift not thanked: the move is the thank-you, and nothing asks", !!f && f.kind === "thank" && !ASKS(f) && /\$100 gift on .+ isn't thanked yet/.test(f.what), brief(f));
  ok("§TF2 day 30, thanked: one short note on what the gift did, and nothing asks", !!o && o.kind === "impact_note" && !ASKS(o) && !/give again/i.test(o.say || ""), brief(o));
  ok("§TF3 day 95, thanked: the second-gift ask is due", !!c && c.kind === "second_gift" && ASKS(c) && /give again/i.test(c.say || ""), brief(c));
  const D = "2026-06-01", at = (d, w = 0, g = 1, stated = false) => MA.askHold({ waiting: w, gifts: g, firstGift: d, stated }, D);
  ok("§TF3 the rule's edges: day 89 waits, day 90 may be asked, a second gift or a stated history may be asked, and one waiting gift holds anybody",
    at("2026-03-04") === "wait" && at("2026-03-03") === null && at("2026-05-20", 0, 2) === null && at("2026-05-20", 0, 1, true) === null && at("2020-01-01", 1, 9) === "thank" && MA.mayAsk({ waiting: 0, gifts: 9, firstGift: "2020-01-01" }, D), at("2026-03-04"));

  // ── §TF4 ──
  const planned = L.moves.concat(L.items).filter(m => m.kind === "planned" || (m.also || []).some(a => a.kind === "planned"));
  const isP = k => planned.some(m => (m.ids || []).includes(P[k]));
  ok("§TF4 a giver of two months with a memorial gift (thanked, and talked with) gets no legacy move", !isP("newmem"), brief(L.of("newmem")));
  const cm = (await settled(`/insights/donor/${P.cardmemo}`)).unit;
  ok("§TF4 a card payment whose memo names a foundation is no sign of legacy at all", !isP("cardmemo") && !!cm && (cm.plannedWhy || []).length === 0, cm && cm.plannedWhy);
  ok("§TF4 four years of giving, every gift thanked and a conversation on file: the legacy conversation still shows", isP("earned"), brief(L.of("earned")));
  ok("§TF4 …and not with no conversation logged, nor with a gift not thanked", !isP("untalked") && !isP("owedlegacy"), [brief(L.of("untalked")), brief(L.of("owedlegacy"))]);

  // ── §TF5 ──
  const owed = await unthanked();
  ok("§TF5 the fixture: five people wait for a thank-you", owed.size === 5 && ["day15", "owedlegacy", "lapsed", "older", "winb"].every(k => owed.has(P[k])), [...owed]);
  const hh = new Set([...owed, P.wina]);   // a household is asked together
  ok("§TF5 the deck, the cards and this week's five: nobody is asked who is in the not-thanked list", [both(L.moves, hh), both(L.items, hh), both(L.five, hh)].every(x => x.length === 0),
    { deck: both(L.moves, hh), cards: both(L.items, hh), five: both(L.five, hh) });
  ok("§TF5 …each of them who would have been asked has the thank-you as their move", ["day15", "lapsed", "older"].every(k => (L.of(k) || {}).kind === "thank"), ["day15", "lapsed", "older"].map(k => brief(L.of(k))));
  ok("§TF5 …and the check can fail: the same deck with one of them asked", both([...L.moves, { kind: "second_gift", name: "planted", lead: P.day15, ids: [P.day15], ask: { cents: 10000, words: "Ask $100" } }], hh).length === 1, "");
  const bad = [];
  for (const k of ["day15", "day30", "lapsed", "older", "owedlegacy", "wina", "winb"]) {
    const prof = await settled(`/insights/donor/${P[k]}`), st = (await api("GET", `/donors/${P[k]}/status`, tok)).body, sc = (await api("GET", `/donors/${P[k]}/scores`, tok)).body;
    const m = prof.move && { ...prof.move, ask: prof.move.item.how.ask, say: prof.move.item.how.say };
    if (ASKS(m)) bad.push([k, "profile", m.kind]);
    if (st.next && st.next.ask && st.next.ask.cents != null) bad.push([k, "giving tab", st.next.text]);
    if (st.next && /ask (them back|for|about)/i.test(st.next.step)) bad.push([k, "giving tab step", st.next.text]);
    if (sc.suggestedAsk && sc.suggestedAsk.askCents != null) bad.push([k, "scores", sc.suggestedAsk.sentence]);
    if (k !== "day30" && !(prof.after && prof.after.thank)) bad.push([k, "the profile doesn't say thank them", JSON.stringify(prof.after)]);
  }
  ok("§TF5 the profile's next move, the Giving tab and the suggested ask ask none of them either, and the profile says to thank them", bad.length === 0, bad);
  const why = (await api("POST", "/why/ask", tok, { key: "person", donor: P.lapsed })).body, whyTxt = JSON.stringify(why || {});
  ok("§TF5 Ask why plans no ask for them", !/Ask for \$|Set the ask|an ask of \$/.test(whyTxt), whyTxt.slice(0, 500));
  const script = (await api("POST", `/donors/${P.day15}/call-script`, tok, {})).body;
  ok("§TF5 the call script thanks them and raises no ask", !!script.script && /No ask on this call/.test(script.script.ask), script.script && script.script.ask);

  // ── §TF6 ──
  await api("POST", "/home/five/start", tok, {});
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1 AND donor_id=$2`, [ORG, P.day15]);
  const L2 = await look();
  ok("§TF6 thanked: the thank-you move goes, and at day 15 the note on what it did takes its place", (L2.of("day15") || {}).kind === "impact_note", brief(L2.of("day15")));
  await q(`UPDATE gifts SET thanked_at=NULL WHERE org_id=$1 AND donor_id=$2`, [ORG, P.day95]);
  const L3 = await look();
  ok("§TF6 a thank-you taken back holds the ask again", (L3.of("day95") || {}).kind === "thank", brief(L3.of("day95")));
  const stored = { open: "grow", tabs: [{ key: "keep", count: 0, cents: 0, moves: [] },
    { key: "grow", count: 2, cents: 30000, split: { secondGifts: 2, more: 0 }, moves: [{ kind: "second_gift", lead: "a", ids: ["a"], name: "Ada", cents: 10000, ask: { cents: 1 } }, { kind: "second_gift", lead: "b", ids: ["b"], name: "Bea", cents: 20000, ask: { cents: 1 } }] }] };
  const one = new Map([["a", { hold: "thank", gifts: [{ id: "g1", donorId: "a", giver: "Ada", greet: "Hi Ada", cents: 10000, date: "2026-05-20" }] }]]);
  const fixed = TF.applyHolds(stored, one, { asOf: D });
  ok("§TF6 a deck stored before the gift: the ask becomes the thank-you under Keep, and both tabs count right",
    fixed.tabs[0].count === 1 && fixed.tabs[0].moves[0].kind === "thank" && fixed.tabs[0].moves[0].ask === null && fixed.tabs[1].count === 1 && fixed.tabs[1].split.secondGifts === 1 && both(fixed.tabs.flatMap(t => t.moves), new Set(["a"])).length === 0, fixed.tabs.map(t => [t.key, t.count, t.moves.map(m => m.kind)]));
  ok("§TF6 …a thank-you marked done is not made again", TF.applyHolds(stored, one, { asOf: D, gone: () => true }).tabs[0].moves.length === 0, "");
  const W5 = require("../../server/insights/weekFive");
  const row = (kind, held) => W5.rowToday({ donor_id: "a", move: { kind, itemKey: "a", ids: ["a"] }, state: "open" }, null, { deck: { tabs: [] }, exact: new Map(), byLead: new Map(), held: new Map(held ? [["a", held]] : []) });
  ok("§TF6 this week's five: Monday's ask for somebody now held leaves the list, a thank-you since sent is done, and Monday's legacy row goes when it is no longer due",
    row("lapsing", "thank").drop === true && (row("thank", null).by || {}).words === "thanked" && row("planned", null).drop === true && !row("lapsing", null).drop, [row("lapsing", "thank"), row("thank", null), row("planned", null)]);

  const G2 = (n, id, donorId, date) => ({ id, donorId, cents: n, date }), TW = TF.thankWords({ greet: "Hi Ada", gifts: [G2(750000, "x", "a", "2026-05-20"), G2(2500, "y", "a", "2026-05-20"), G2(4000, "z", "a", "2026-03-01")] });
  ok("§TF6 two gifts on one day are each named in the thank-you, never as one gift or one sum", /your gifts of \$7,500 and \$25 on May 20, 2026\. They are/.test(TW.say) && /^3 gifts .+The newest are \$7,500 and \$25 on/.test(TW.what), TW);

  // ── §TF7 ── found on staging after #775: gifts from before the org started with Steward, never marked thanked. Home
  // waits for no thanks for them, so the person may be asked, and then the profile must not say "thank them first" beside it.
  const ORG7 = "org_h15hist", t7 = await freshOrg(ORG7, "Thank First History (test)"), H = `${ORG7}_a`, G7 = [200, 170, 140].map(n => `g_h15hist_${n}`);
  await q(`UPDATE orgs SET created_at=NOW() WHERE id=$1`, [ORG7]);
  await q(`INSERT INTO donors (id,org_id,name,email,total_giving,gift_count,last_gift_date,last_gift_amount,created_at) VALUES ($1,$2,'Marigold Penhallow','marigold@h15.test',120,3,$3,40,NOW())`, [H, ORG7, dayOffset(-140)]);
  for (const [i, n] of [200, 170, 140].entries()) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by) VALUES ($1,$2,$3,40,$4,'one-time','check','system:test')`, [G7[i], ORG7, H, dayOffset(-n)]);
  const at7 = async () => { let pr; for (let i = 0; i < 30; i++) { pr = (await api("GET", `/insights/donor/${H}`, t7)).body; if (pr && !pr.preparing && !pr.stale) break; await new Promise(s => setTimeout(s, 400)); }
    const sc = (await api("GET", `/donors/${H}/scores`, t7)).body, dk = (await api("GET", "/insights?view=deck&moves=all", t7)).body;
    const mv = ((dk.deck && dk.deck.tabs) || []).flatMap(t => t.moves).filter(m => (m.ids || []).includes(H));
    return { thank: !!(pr.after && pr.after.thank), why: pr.after && pr.after.why, asks: !!(sc.suggestedAsk && sc.suggestedAsk.askCents != null) || mv.some(ASKS) || ASKS(pr.move && { ask: pr.move.item.how.ask }) }; };
  const h1 = await at7();
  ok("§TF7 gifts from before Steward, none marked thanked: they may be asked, and the profile doesn't say to thank them first", h1.asks && !h1.thank && !/isn't thanked yet|is thanked\./.test(h1.why || ""), h1);
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,created_at) VALUES ('tyd_h15hist',$1,$2,$3,'Thank you for your gift.',NOW())`, [ORG7, H, G7[2]]);
  const h2 = await at7();
  ok("§TF7 …with a thank-you draft open for one of them, the profile says to thank them and nothing asks", h2.thank && !h2.asks, h2);
  await q(`UPDATE thank_you_drafts SET skipped_at=NOW() WHERE id='tyd_h15hist'`);
  const h3 = await at7();
  ok("§TF7 …and skipped, the ask may come back and the line goes", h3.asks && !h3.thank, h3);

  // ── §TF8 ── FIX-81 items 2 and 3.
  const NM = require("../../shared/numbers/nextMove");
  await person("askstep", "Hester Quillon", [[40, 400, false]]);
  const cs = await api("POST", `/donors/${P.askstep}/conversations`, tok, { touchKind: "call", outcome: "reached", line: "Asked about spring", date: dayOffset(-3), nextStep: { type: "check_in_ask", due: dayOffset(2) } });
  const nextOf = async id => (await api("GET", `/donors/${id}/status`, tok)).body.next || {};
  const s8 = await nextOf(P.askstep);
  ok("§TF8 an ask to check in on, over a gift not thanked: the next move is the thank-you, and the open step comes after",
    cs.status === 201 && s8.step === "thank them for their $400 gift" && /isn't thanked yet\. .+After that: Check in on the ask, due /.test(s8.why) && !/\b(you|we) thanked\b/i.test(`${s8.text} ${s8.why}`), [cs.status, cs.body && cs.body.error, s8]);
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1 AND donor_id=$2`, [ORG, P.askstep]);
  const s9 = await nextOf(P.askstep);
  ok("§TF8 …once thanked, the open step is the next move", s9.step === "Check in on the ask", s9);
  ok("§TF8 the rule: only a thank-you step may lead while a thank-you is owed, and an amount to confirm leads everything",
    NM.stepLeads("thank", "Send thank-you note") && !NM.stepLeads("thank", "Check in on the ask") && !NM.stepLeads("check", "Send thank-you note") && NM.stepLeads("wait", "Call her") && NM.stepLeads(null, "Call her") && !NM.stepLeads(null, null), "");
  await person("partback", "Corwin Ablett", [[400, 1200, true], [390, -900, true]]);
  await q(`UPDATE gifts SET type='refund', refund_of=(SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount>0) WHERE org_id=$1 AND donor_id=$2 AND amount<0`, [ORG, P.partback]);
  const sc8 = (await api("GET", `/donors/${P.partback}/scores`, tok)).body.suggestedAsk || {}, un8 = (await settled(`/insights/donor/${P.partback}`)), t8 = JSON.stringify([un8.move, (await nextOf(P.partback))]);
  ok("§TF8 $300 kept of a $1,200 gift: every ask rests on the $300, and says so", sc8.askCents > 0 && sc8.askCents <= 45000 && /\$300/.test(sc8.sentence || "") && !/1,200|1,250/.test(`${sc8.sentence} ${t8}`), [sc8, t8.slice(0, 600)]);
  const { fitCapacity } = require("../../server/wealth/prospect"), cap = (lo, hi) => { const f8 = fitCapacity({ capacityLowCents: lo, capacityHighCents: hi }, 700000); return [f8.capacityLowCents, f8.capacityHighCents]; };
  ok("§TF8 a capacity below their largest gift ($7,000) is not shown: $5 goes, $5,000 to $10,000 is up to $10,000, $25,000 stands",
    JSON.stringify([cap(500, null), cap(500000, 1000000), cap(2500000, null)]) === JSON.stringify([[null, null], [null, 1000000], [2500000, null]]), [cap(500, null), cap(500000, 1000000), cap(2500000, null)]);

  // ── §TF9 ── FIX-92 item 3 (fleet: a $750,000 gift saved for 31 Dec, and the person's Giving tab said "Consider them for
  // ... campaign appeals" beside "No ask yet"). The gift goes in by the gift route, as a person saves it.
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f_h15youth',$1,'Youth Fund',true) ON CONFLICT DO NOTHING`, [ORG]);
  await person("coming", "Sabine Ellery", [[875, 500, true], [725, 500, true], [575, 500, true], [425, 500, true]]);
  await person("notcoming", "Tobias Ellwood", [[875, 500, true], [725, 500, true], [575, 500, true], [425, 500, true]]);
  await q(`UPDATE gifts SET fund_id='f_h15youth' WHERE org_id=$1 AND donor_id=ANY($2)`, [ORG, [P.coming, P.notcoming]]);
  const asks9 = async id => {
    const out = [], prof = await settled(`/insights/donor/${id}`), dk = await settled("/insights?view=deck&moves=all");
    const get = async (m, p, b) => (await api(m, p, tok, b)).body || {};
    const [st, sc, fa, js, mv, cs9, w9] = [await get("GET", `/donors/${id}/status`), await get("GET", `/donors/${id}/scores`), await get("GET", `/donors/${id}/fund-affinity`), await get("GET", `/donors/${id}/journey-suggestion`),
      await get("GET", `/donors/${id}/move-suggestions`), await get("POST", `/donors/${id}/call-script`, {}), JSON.stringify(await get("POST", "/ask", { text: `What should I ask ${(await q("SELECT name FROM donors WHERE id=$1", [id]))[0].name} for?`, person: { donor: id, intent: "ask" } }))];
    if (prof.move && ASKS({ ...prof.move, ask: prof.move.item.how.ask, say: prof.move.item.how.say })) out.push("profile");
    if (((dk.deck && dk.deck.tabs) || []).flatMap(t => t.moves).some(m => (m.ids || []).includes(id) && ASKS(m))) out.push("home");
    if (st.next && ((st.next.ask && st.next.ask.cents != null) || /ask (them back|for|about)/i.test(st.next.step))) out.push("next line");
    if (sc.suggestedAsk && sc.suggestedAsk.askCents != null) out.push("suggested ask");
    // main sends no `ask`, and its card shows whenever they gave to a fund
    if ((fa.affinity || []).some(f9 => f9.fundId && f9.total > 0) && !(fa.ask && fa.ask.may === false)) out.push("giving tab card");
    if (js.suggestion && /Welcome back|Major donor/.test(js.suggestion.name)) out.push("journey");
    if ((mv.suggestions || []).some(s => s.signal === "going_quiet")) out.push("going quiet");
    if (cs9.script && !/No ask on this call/.test(cs9.script.ask)) out.push("call script");
    if (/Ask for \$|Set the ask|an ask of \$|Start Welcome back|Major donor journey/.test(w9)) out.push("ask why");
    return { out, says: [st.next && st.next.text, sc.suggestedAsk && sc.suggestedAsk.sentence, fa.ask && fa.ask.sentence, prof.after && prof.after.why] };
  };
  const b9 = await asks9(P.coming), g9 = await api("POST", `/donors/${P.coming}/gifts`, tok, { amount: 600, date: dayOffset(5), type: "one-time", paymentMethod: "check", confirmFarOutside: true, confirmOnFile: true });
  const a9 = await asks9(P.coming);
  // the fleet's own gift: $750,000, which waits for somebody to confirm it as well
  await person("comingbig", "Leonie Ashgrove", [[875, 500, true], [725, 500, true], [575, 500, true], [425, 500, true]]);
  await q(`UPDATE gifts SET fund_id='f_h15youth' WHERE org_id=$1 AND donor_id=$2`, [ORG, P.comingbig]);
  const gb = await api("POST", `/donors/${P.comingbig}/gifts`, tok, { amount: 750000, date: dayOffset(5), type: "one-time", paymentMethod: "check", confirmFarOutside: true, confirmOnFile: true }), big9 = await asks9(P.comingbig);
  ok("§TF9 a $750,000 gift saved for next week: nothing on their page asks for more, the Giving tab's card included", gb.status < 300 && big9.out.length === 0, [gb.status, big9]);
  const o9 = await asks9(P.notcoming);
  ok("§TF9 the fixture may be asked before the gift is saved, on the profile, the Giving tab and Ask why", ["suggested ask", "giving tab card", "ask why"].every(k => b9.out.includes(k)) && b9.out.length >= 5, b9);
  ok("§TF9 a gift saved for next week: nothing on their page, Home, Ask why or the call script asks for more", g9.status < 300 && a9.out.length === 0, [g9.status, g9.body && g9.body.error, a9]);
  ok("§TF9 …and it says why: a gift of theirs is on its way", a9.says.slice(1).every(s => /gift of theirs is on its way/.test(s || "")), a9.says);
  ok("§TF9 …and it asks for no thank-you before its day", !/^Next: thank/i.test(a9.says[0] || "") && !(await unthanked()).has(P.coming), a9.says);
  ok("§TF9 …somebody with no gift on its way is still asked, so the hold isn't everybody's", o9.out.includes("suggested ask") && o9.out.includes("giving tab card"), o9);
  await q(`UPDATE donors SET do_not_solicit=TRUE WHERE id=$1`, [P.notcoming]);
  ok("§TF9 marked do not solicit: the Giving tab suggests no appeal either", !(await asks9(P.notcoming)).out.includes("giving tab card"), "");
  const nm9 = NM.nextMove({ hold: "coming", askCents: 50000, proposalCents: 60000 });
  ok("§TF9 a card's own ask waits too, and says so", nm9.move === "coming" && nm9.askHeld && nm9.askCents === null && /on its way/.test(nm9.proposalLine || ""), nm9);
}
module.exports = { thankFirst };
