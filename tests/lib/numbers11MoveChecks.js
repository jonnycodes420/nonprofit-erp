// tests/lib/numbers11MoveChecks.js · NUMBERS-11 items 2 and 4 (fork F2). A NEXT MOVE AND A PROFILE THAT AGREE
// WITH THE ROWS.
//
//   · a move counts gifts (W-1127-Finance-01, a repeat): every person on "First gift, no second yet" has exactly
//     one gift on file by the key below (above $0, not refunded in full, not a credit row, written out here, never
//     read from shared/numbers/), so "First gift" never stands beside "gave twice";
//   · a move names each gift: no card's sentence says "gift of $X" when X is the sum of one day's two or more gifts
//     and no single gift of that person is X (Tidewater's two $7,500 gifts read "Your gift of $15,000");
//   · a pledge move names the open pledges (W-1128-Settings-01): an item about one of a person's several open
//     pledges says "One of N open pledges" with their total, the key's balance (amount less paid gifts);
//   · Room to give's "usually gives" is the profile's Average gift (W-1128-Donors-01), to the cent;
//   · the thank-you line and the rail name one gift (W-1128-Donors-01): when a person's open thank-you next step
//     (a thread) was opened by a gift that still waits, /insights/donor's line names that gift.
//
// numbers11MoveChecks: the truth-check pass (surfacesAgree.js, skip name "numbers11moves").
// n11Moves: real-shaped's fixture step (REAL_SHAPED_ONLY=N11B), Rufus's, Epsilon's and Tidemark's made-up shapes.
"use strict";

const CREDIT = a => `LOWER(TRIM(COALESCE(${a}.type, ''))) IN ('soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal')`;
const KEY_GIFT = g => `${g}.amount > 0 AND ${g}.refunded_in_full IS NOT TRUE AND NOT ${CREDIT(g)} AND COALESCE(${g}.is_sample, false) = false`;
const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });

async function numbers11MoveChecks({ orgId, get, q, agree, skip, sample = 12 }) {
  if (skip && skip.has("numbers11moves")) return;
  const deck = await get("/insights").catch(() => null);
  const cards = (deck && (deck.cards || (deck.result && deck.result.cards))) || [];
  if (!cards.length) return;
  const items = cards.flatMap(c => (c.items || []).map(i => ({ ...i, kind: c.kind })));
  const ids = [...new Set(items.flatMap(i => i.ids || []))];
  if (!ids.length) return;
  const counts = new Map((await q(`SELECT g.donor_id, COUNT(*)::int AS n FROM gifts g WHERE g.org_id = $1 AND g.donor_id = ANY($2) AND ${KEY_GIFT("g")} GROUP BY 1`, [orgId, ids]))
    .map(r => [r.donor_id, r.n]));
  const giftCents = new Map();
  for (const r of await q(`SELECT g.donor_id, ROUND(g.amount * 100)::bigint AS c FROM gifts g WHERE g.org_id = $1 AND g.donor_id = ANY($2) AND ${KEY_GIFT("g")}`, [orgId, ids]))
    (giftCents.get(r.donor_id) || giftCents.set(r.donor_id, new Set()).get(r.donor_id)).add(Number(r.c));
  const daySums = new Map();
  for (const r of await q(`SELECT g.donor_id, SUM(ROUND(g.amount * 100))::bigint AS c FROM gifts g WHERE g.org_id = $1 AND g.donor_id = ANY($2) AND ${KEY_GIFT("g")} AND g.date IS NOT NULL
                            GROUP BY g.donor_id, LEFT(g.date::text, 10) HAVING COUNT(*) > 1`, [orgId, ids]))
    (daySums.get(r.donor_id) || daySums.set(r.donor_id, []).get(r.donor_id)).push(Number(r.c));

  // a move counts gifts
  for (const i of items.filter(x => x.kind === "second_gift")) {
    const n = (i.ids || []).reduce((s, id) => s + (counts.get(id) || 0), 0);
    agree(`numbers11 "First gift, no second yet" for ${i.lead}: gifts on file`, [["the key", 1], ["the rows", n]], String);
  }
  // a move names each gift
  for (const i of items) {
    // a fact is one gift's when its label says gift ("last gift", "recent gift"); "last 12 months" is a total
    const giftFacts = (i.facts || []).filter(f => /\bgifts?\b/i.test(String(f[0])));
    const text = [i.what, i.how && i.how.say].filter(Boolean).join(" ");
    for (const id of i.ids || []) for (const s of daySums.get(id) || []) {
      // A single person is held to their own gifts. Only a household (two or more people in the move) reads the unit's
      // gifts, since its move may name another member's single gift of that amount.
      const own = (i.ids || []).length > 1 ? i.ids : [id];
      if (own.some(u => (giftCents.get(u) || new Set()).has(s))) continue;
      const said = new RegExp(`gift of \\${usd(s).replace(/[.,]/g, m => "\\" + m)}(?![\\d,])|^\\${usd(s).replace(/[.,]/g, m => "\\" + m)} \\(`);
      agree(`numbers11 ${i.kind} for ${i.lead} names each gift of a day, never their sum ${usd(s)}`,
        [["the rows", "each gift"], ["the move", said.test(text) || giftFacts.some(f => f[1] === usd(s) || String(f[1]).startsWith(usd(s) + " (")) ? `one gift of ${usd(s)}` : "each gift"]], String);
    }
  }
  // a pledge move names the open pledges
  const pl = items.filter(x => x.kind === "pledges");
  if (pl.length) {
    const open = await q(`SELECT p.donor_id, COUNT(*)::int AS n, SUM(ROUND(p.amount * 100) - COALESCE((SELECT SUM(ROUND(g.amount * 100)) FROM gifts g WHERE g.org_id = p.org_id AND g.pledge_id = p.id AND g.amount > 0), 0))::bigint AS left_cents
                            FROM pledges p WHERE p.org_id = $1 AND p.status NOT IN ('fulfilled','cancelled','written_off')
                             AND ROUND(p.amount * 100) > COALESCE((SELECT SUM(ROUND(g.amount * 100)) FROM gifts g WHERE g.org_id = p.org_id AND g.pledge_id = p.id AND g.amount > 0), 0)
                           GROUP BY p.donor_id`, [orgId]);
    const byPerson = new Map(open.map(r => [r.donor_id, r]));
    for (const i of pl) {
      const o = (i.ids || []).map(id => byPerson.get(id)).filter(Boolean);
      const n = o.reduce((s, r) => s + r.n, 0), left = o.reduce((s, r) => s + Number(r.left_cents), 0);
      if (n < 2) continue;
      const m = String(i.what || "").match(/One of (\d+) open pledges \([^)]*\), (\$[\d,.]+) still to come in all\./);
      agree(`numbers11 pledge move for ${i.lead} names the open pledges`, [["the rows", `${n} open, ${usd(left)}`], ["the move", m ? `${m[1]} open, ${m[2]}` : "one pledge alone"]], String);
    }
  }
  // Room to give's "usually gives" is the profile's Average gift; the thank-you line and the rail name one gift
  const people = ids.slice(0, sample);
  for (const id of people) {
    const rtg = await get(`/donors/${id}/room-to-give`).catch(() => null);
    const big = rtg && (rtg.reasons || []).find(r => r.key === "bigGift");
    if (big) {
      const st = await get(`/donors/${id}/status`).catch(() => null);
      const avg = st && st.glance && st.glance.average;
      const m = String(big.text).match(/usually gives (\$[\d,.]+)/);
      if (avg && avg.cents != null) agree(`numbers11 Room to give's usual gift for ${id}`, [["the profile's Average gift", usd(avg.cents)], ["Room to give", m ? m[1] : "none"]], String);
    }
  }
  const threads = await q(`SELECT th.donor_id, th.opening_gift_id FROM threads th JOIN gifts g ON g.id = th.opening_gift_id AND g.org_id = th.org_id
                            WHERE th.org_id = $1 AND th.closed_at IS NULL AND th.next_step_type IN ('thank','thank_you_note')
                              AND g.thanked_at IS NULL AND ${KEY_GIFT("g")} LIMIT ${Number(sample)}`, [orgId]);
  for (const t of threads) {
    const mv = await get(`/insights/donor/${t.donor_id}`).catch(() => null);
    const after = mv && mv.after;
    // HONEST-9 item 6: the rail's step names the newest gift still waiting (server/tasks/thankGift.js), not the gift
    // its thread opened on; read it from the rail's own answer.
    const rail = ((await get(`/threads?donorId=${encodeURIComponent(t.donor_id)}&scope=all`).catch(() => null)) || {}).list || [];
    const step = rail.find(it => it.kind === "thread" && it.lastTouch && it.lastTouch.kind === "gift" && it.lastTouch.ref);
    const railGift = step ? step.lastTouch.ref.id : t.opening_gift_id;
    if (after && after.thank && !(mv.move)) agree(`numbers11 the thank-you line and the rail's Next step for ${t.donor_id}: one gift`, [["the rail's open thank-you step", railGift], ["the thank-you line", after.giftId]], String);
  }
}

// ── real-shaped §N11B: the fleet's shapes, made up, in a fresh org ─────────────────────────────────────────
async function n11Moves({ ok, api, q, freshOrg, surfaces }) {
  console.log("\n§N11B a next move names each gift and counts gifts; one record, one story");
  const ORG = "org_n11moves";
  const tok = await freshOrg(ORG, "N11 moves (test)");
  const person = async (name, extra = {}) => { const r = await api("POST", "/donors", tok, { name, email: name.split(" ")[0].toLowerCase() + "@example.org", ...extra }); return r.body.id || (r.body.donor && r.body.donor.id); };
  const gift = (id, amount, date) => api("POST", `/donors/${id}/gifts`, tok, { amount, date, paymentMethod: "check", secondGift: true });   // FIX-75: two real $7,500 gifts on one day
  const { dayOffset } = require("../clock");
  const day = n => dayOffset(n);
  // Tidemark: $5,000 two years running, then two $7,500 gifts on one day
  const tid = await person("Tidemark Trust", { kind: "organization" });
  await gift(tid, 5000, day(-770)); await gift(tid, 5000, day(-400)); await gift(tid, 7500, day(-40)); await gift(tid, 7500, day(-40));
  // Quillon: two gifts on one day, nothing before
  const qid = await person("Quillon Ashby");
  await gift(qid, 40, day(-20)); await gift(qid, 60, day(-20));
  // Rufus: small gifts, one $325, three open pledges totalling $920
  const rid = await person("Rufus Penhallow");
  for (let k = 0; k < 8; k++) await gift(rid, 11, day(-300 + k * 30));
  await gift(rid, 325, day(-90));
  for (const [a, d] of [[310, 20], [310, 110], [300, 200]]) await api("POST", `/donors/${rid}/pledges`, tok, { amount: a, dueDate: day(d), secondPledge: true });
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1 AND donor_id=$2`, [ORG, rid]);   // HONEST-15: his pledge move comes once his gifts are thanked
  // Epsilon: a $100 gift a year ago opened the thank-you step; a second $100 gift since, neither thanked
  const eid = await person("Epsilon Varga");
  await gift(eid, 100, day(-427)); await gift(eid, 100, day(-32));

  const deck = (await api("GET", "/insights", tok)).body;
  const items = ((deck && deck.cards) || []).flatMap(c => (c.items || []).map(i => ({ ...i, kind: c.kind })));
  const of = id => items.filter(i => (i.ids || []).includes(id));
  const tWords = of(tid).map(i => [i.what, i.how && i.how.say].join(" ")).join(" ");
  ok("§N11B Tidemark's move names each $7,500 gift, never \"gift of $15,000\"", /\$7,500 and \$7,500/.test(tWords) && !/gift of \$15,000/.test(tWords), tWords.slice(0, 400));
  ok("§N11B two gifts on one day are not \"First gift, no second yet\"", !of(qid).some(i => i.kind === "second_gift"), JSON.stringify(of(qid).map(i => i.kind)));
  const qs = (await api("GET", `/donors/${qid}/status`, tok)).body;
  ok("§N11B Quillon's profile says gave twice this fiscal year, by the header's count", JSON.stringify(qs).includes("gave twice this fiscal year"), JSON.stringify(qs).match(/gave [^"]* fiscal year/));
  const rp = of(rid).filter(i => i.kind === "pledges");
  ok("§N11B Rufus's pledge move names his three open pledges, $920 in all", rp.length > 0 && rp.every(i => /One of 3 open pledges \(\$310, \$310, \$300\), \$920 still to come in all\./.test(i.what)), JSON.stringify(rp.map(i => i.what)));
  const rtg = (await api("GET", `/donors/${rid}/room-to-give`, tok)).body;
  const big = (rtg.reasons || []).find(r => r.key === "bigGift");
  // the key: (8 × $11 + $325) / 9 = $45.89, the profile's Average gift
  ok("§N11B Room to give's \"usually gives\" is the profile's Average gift, $45.89", big && /usually gives \$45\.89 \(their average gift\)/.test(big.text), big && big.text);
  const st = (await api("GET", `/donors/${rid}/status`, tok)).body;
  ok("§N11B the profile's Average gift is the key's $45.89", st.glance && st.glance.average && st.glance.average.cents === 4589, JSON.stringify(st.glance && st.glance.average));
  const [th] = await q(`SELECT opening_gift_id FROM threads WHERE org_id = $1 AND donor_id = $2 AND closed_at IS NULL`, [ORG, eid]);
  const [first] = await q(`SELECT id FROM gifts WHERE org_id = $1 AND donor_id = $2 ORDER BY date ASC LIMIT 1`, [ORG, eid]);
  const em = (await api("GET", `/insights/donor/${eid}`, tok)).body;
  // HONEST-9 item 6: the step opened on the first gift; the rail's step and the line both name the newest one waiting.
  const [newest] = await q(`SELECT id FROM gifts WHERE org_id = $1 AND donor_id = $2 ORDER BY date DESC LIMIT 1`, [ORG, eid]);
  const rail = ((await api("GET", `/threads?donorId=${eid}&scope=all`, tok)).body || {}).list || [];
  const step = rail.find(it => it.kind === "thread" && it.lastTouch && it.lastTouch.kind === "gift" && it.lastTouch.ref);
  ok("§N11B Epsilon's rail step and thank-you line name the same gift (the newest still waiting)",
    th && th.opening_gift_id === first.id && step && step.lastTouch.ref.id === newest.id && em.after && em.after.giftId === newest.id,
    JSON.stringify([th, first, newest, step && step.lastTouch.ref.id, em.after && em.after.giftId]));
  await surfaces(ORG, { step: "§N11B the fleet's shapes", token: tok });
}

module.exports = { numbers11MoveChecks, n11Moves };
