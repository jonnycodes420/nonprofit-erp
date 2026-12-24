// ENGAGE-1 — THE ONE TEST: a donor's score breakdown parts sum to the score,
// and each part's rows are exactly the rows it counted.
//
// A fixture org with six people and every kind of touch the engagement score
// reads (a meeting, calls, an inbound reply, an outbound email that must NOT
// count, a call older than 24 months that must NOT count, an event attended, a
// volunteer shift, a newsletter click), plus gifts across five years and a
// recurring gift. WIRE-1 addendum: F does things FOR the org and nothing else
// (runs a peer-to-peer page that raised money, holds a ticket, bid in an
// auction, joined as a member) and is not Distant-at-zero any more; E's
// no-show ticket and cancelled membership count nothing. Planted before the
// fix: F scored 0 with no rows, and the F checks went red. After POST /scores/recompute, for every person:
//   1. the engagement parts add to the engagement score, and the generosity
//      parts add to the generosity score;
//   2. every part's rows (GET /figures/donor-*-part/rows, the screen's "See why")
//      are the rows that part counted: as many as its count, adding to its raw
//      total (points, or cents);
//   3. those rows are the right rows, checked against the database directly:
//      lifetime giving foots to SUM(gifts.amount) to the cent, and the touches
//      are exactly the fixture's ids (the old call and the outbound email are
//      not among them).
//
// How it fails, planted and watched before trusting it: make the compute count
// one more touch than the row builder returns (or drop the window from the
// breakdown only) and checks 2 and 3 go red; round a part independently instead
// of apportioning and check 1 goes red.
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const orgTime = require("../shared/numbers/orgTime");

const ORG = "org_eng1t", TZ = "America/New_York";
const PW = bcrypt.hashSync("loadtest1234", 10);
const P = ["d_e1_a", "d_e1_b", "d_e1_c", "d_e1_d", "d_e1_e", "d_e1_f", "d_e1_g"];

async function clear() {
  for (const t of ["donor_scores", "auction_bids", "auction_items", "auction_bidders", "auctions", "memberships", "membership_levels",
                   "peer_fundraisers", "giving_pages", "email_marketing_activity", "email_marketing_campaigns", "event_attendees", "events",
                   "volunteer_shifts", "recurring_subscriptions", "gifts", "interactions", "threads", "donors", "users"]) {
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  }
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]);
}
async function reset() {
  await clear();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'ENGAGE-1 scores','engage1-scores',1,'active','team',$2)`, [ORG, TZ]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana','admin')`,
    [`u_${ORG}`, ORG, `dana@${ORG}.local`, PW]);
  for (const [i, id] of P.entries()) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','system:test','test')`,
      [id, ORG, `Person ${"ABCDEFG"[i]}`, `p${i}@example.org`]);
  }
}

(async () => {
  await reset();
  const tok = await login(`dana@${ORG}.local`);
  const today = orgTime.orgToday({ timezone: TZ });
  const ago = n => orgTime.addDays(today, -n);
  const touch = (id, donor, type, date, meta = null) => q(
    `INSERT INTO interactions (id,org_id,donor_id,type,note,date,metadata,created_by) VALUES ($1,$2,$3,$4,'fixture',$5,$6,'u_${ORG}')`,
    [id, ORG, donor, type, date, meta ? JSON.stringify(meta) : null]);
  // A: a meeting, two calls, a reply; an outbound email and an old call that do not count.
  await touch("i_e1_m1", P[0], "meeting", ago(5));
  await touch("i_e1_c1", P[0], "call", ago(40));
  await touch("i_e1_c2", P[0], "call_reached", ago(400));
  await touch("i_e1_r1", P[0], "email", ago(10), { direction: "inbound" });
  await touch("i_e1_o1", P[0], "email", ago(11), { direction: "outbound" });
  await touch("i_e1_old", P[0], "call", ago(800));
  // B: one call. C: an event and a volunteer shift. D: a newsletter click. E, F: nothing.
  await touch("i_e1_c3", P[1], "call", ago(200));
  // G: a call and a reply, so seven people and six givers: percentiles that are
  // not round numbers, which is what makes a rounding mistake show.
  await touch("i_e1_c4", P[6], "call", ago(50));
  await touch("i_e1_r2", P[6], "email", ago(70), { direction: "inbound" });
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ('ev_e1',$1,'Open house','other',$2)`, [ORG, ago(60)]);
  await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ('ea_e1','ev_e1',$1,$2,'Person C','attended')`, [ORG, P[2]]);
  await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,created_by) VALUES ('vs_e1',$1,$2,$3,3,'system:test')`, [ORG, P[2], ago(20)]);
  await q(`INSERT INTO email_marketing_campaigns (id,org_id,provider,provider_campaign_id,name) VALUES ('emc_e1',$1,'mailchimp','mc1','Spring news')`, [ORG]);
  await q(`INSERT INTO email_marketing_activity (id,org_id,campaign_id,donor_id,opened,clicked,occurred_at) VALUES ('ema_e1',$1,'emc_e1',$2,true,true,NOW() - INTERVAL '3 days')`, [ORG, P[3]]);
  // Gifts: A gives every year and more this year; B once long ago; C monthly; D a refund against a gift; E twice.
  const gift = (id, donor, amount, date) => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','system:test','test')`,
    [id, ORG, donor, amount, date]);
  await gift("g_e1_a1", P[0], 100.10, ago(30));
  await gift("g_e1_a2", P[0], 50.05, ago(400));
  await gift("g_e1_a3", P[0], 75.33, ago(800));
  await gift("g_e1_a4", P[0], 60, ago(1200));
  await gift("g_e1_b1", P[1], 500, ago(1500));
  await gift("g_e1_c1", P[2], 25, ago(15));
  await gift("g_e1_c2", P[2], 25, ago(45));
  await gift("g_e1_d1", P[3], 40, ago(100));
  await gift("g_e1_d2", P[3], -10.01, ago(90));
  await gift("g_e1_e1", P[4], 1000, ago(500));
  await gift("g_e1_e2", P[4], 999.99, ago(200));
  await gift("g_e1_g1", P[6], 300, ago(700));
  await gift("g_e1_g2", P[6], 333.33, ago(20));
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ('rs_e1',$1,$2,'sub_e1_fixture',25,'month','active')`, [ORG, P[2]]);

  // F: fundraising, a ticket, an auction bid, a membership. E: a no-show and a cancelled membership, which count nothing.
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,p2p_enabled) VALUES ('gp_e1',$1,'e1-page','Spring drive',true)`, [ORG]);
  await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,status,person_id) VALUES ('pf_e1',$1,'gp_e1','Person F','p5@example.org','person-f','active',$2)`, [ORG, P[5]]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,peer_fundraiser_id,created_by,created_by_name) VALUES ('g_e1_pf1',$1,$2,75,$3,'cash','pf_e1','system:test','test')`, [ORG, P[4], ago(12)]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ('ev_e1b',$1,'Gala','other',$2)`, [ORG, orgTime.addDays(today, 20)]);
  await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ('ea_e1f','ev_e1b',$1,$2,'Person F','registered')`, [ORG, P[5]]);
  await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ('ea_e1e','ev_e1',$1,$2,'Person E','no_show')`, [ORG, P[4]]);
  await q(`INSERT INTO auctions (id,org_id,title,public_slug,opens_at,closes_at,created_by) VALUES ('au_e1',$1,'Spring auction','e1-auction',NOW() - INTERVAL '10 days',NOW() + INTERVAL '10 days','system:test')`, [ORG]);
  await q(`INSERT INTO auction_items (id,org_id,auction_id,title,starting_bid,bid_increment,created_by) VALUES ('ai_e1',$1,'au_e1','Quilt',50,5,'system:test')`, [ORG]);
  await q(`INSERT INTO auction_bidders (id,org_id,auction_id,donor_id,name,email,bidder_number,token_hash,created_by) VALUES ('ab_e1',$1,'au_e1',$2,'Person F','p5@example.org',1,'x','system:test')`, [ORG, P[5]]);
  await q(`INSERT INTO auction_bids (id,org_id,auction_id,item_id,bidder_id,amount,created_by) VALUES ('abid_e1',$1,'au_e1','ai_e1','ab_e1',55,'system:test')`, [ORG]);
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ('ml_e1',$1,'Friend',50,'12_months')`, [ORG]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,status) VALUES ('m_e1f',$1,$2,'ml_e1',$3,$3,'active')`, [ORG, P[5], ago(100)]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,status) VALUES ('m_e1e',$1,$2,'ml_e1',$3,$3,'cancelled')`, [ORG, P[4], ago(100)]);

  const rc = await api("POST", "/scores/recompute", tok, {});
  ok("the recompute ran for every person", rc.status === 200 && rc.body.people === P.length, rc.text.slice(0, 200));

  const expectTouches = { [P[0]]: { meetings: ["i_e1_m1"], calls: ["i_e1_c1", "i_e1_c2"], replies: ["i_e1_r1"] },
                          [P[1]]: { calls: ["i_e1_c3"] }, [P[2]]: { events: ["ea_e1"], volunteering: ["vs_e1"] }, [P[3]]: { email: ["ema_e1"] },
                          [P[6]]: { calls: ["i_e1_c4"], replies: ["i_e1_r2"] },
                          [P[5]]: { fundraising: ["pf_e1"], tickets: ["ea_e1f"], auctions: ["ab_e1"], memberships: ["m_e1f"] } };
  for (const id of P) {
    const s = (await api("GET", `/donors/${id}/scores`, tok)).body;
    const eSum = s.parts.engagement.reduce((a, p) => a + p.points, 0);
    const gSum = s.parts.generosity.reduce((a, p) => a + p.points, 0);
    ok(`${id}: engagement parts add to the score (${s.engagement})`, eSum === s.engagement, s.parts.engagement);
    ok(`${id}: generosity parts add to the score (${s.generosity})`, gSum === s.generosity, s.parts.generosity);

    for (const p of s.parts.engagement) {
      const r = (await api("GET", `/figures/donor-engagement-part/rows?donor=${id}&part=${p.key}&pageSize=200`, tok)).body;
      const pts = Math.round(r.rows.reduce((a, x) => a + Number(x.amount), 0) * 100);
      ok(`${id} ${p.key}: rows are as many as it counted (${p.count})`, r.totalRows === p.count, r.rows);
      ok(`${id} ${p.key}: rows add to its points before scaling (${p.raw})`, pts === Math.round(p.raw * 100), { pts, raw: p.raw });
      const want = ((expectTouches[id] || {})[p.key] || []).slice().sort();
      ok(`${id} ${p.key}: they are exactly the fixture's touches`, JSON.stringify(r.rows.map(x => x.id).sort()) === JSON.stringify(want), { got: r.rows.map(x => x.id), want });
    }
    for (const p of s.parts.generosity) {
      const r = (await api("GET", `/figures/donor-generosity-part/rows?donor=${id}&part=${p.key}&pageSize=200`, tok)).body;
      ok(`${id} ${p.key}: rows are as many as it counted (${p.count})`, r.totalRows === p.count, r.rows);
      if (["lifetime", "recent", "upgrade"].includes(p.key) && p.raw > 0) {
        ok(`${id} ${p.key}: rows add to its raw total to the cent`, r.cents === p.raw, { cents: r.cents, raw: p.raw });
      } else if (p.key === "consistency" || p.key === "monthly") {
        ok(`${id} ${p.key}: one row per thing it counted`, r.totalRows === p.raw, { rows: r.totalRows, raw: p.raw });
      }
      if (p.key === "lifetime") {
        const [{ c }] = await q(`SELECT COALESCE(ROUND(SUM(amount) * 100), 0)::bigint AS c FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]);
        ok(`${id} lifetime: foots to the database to the cent`, Math.max(0, Number(c)) === p.raw && (p.raw === 0 || r.cents === Number(c)), { db: c, raw: p.raw, rows: r.cents });
      }
    }
  }
  // WIRE-1 addendum: doing things for the org is engagement. F has no meeting,
  // call or reply, and is not at zero; every new part opens its own rows.
  const f = (await api("GET", `/donors/${P[5]}/scores`, tok)).body;
  const fParts = Object.fromEntries(f.parts.engagement.map(p => [p.key, p.count]));
  ok("a fundraiser with a ticket, a bid and a membership has engagement above zero", f.engagement > 0, f);
  ok("each of the four new parts counted one row", ["fundraising", "tickets", "auctions", "memberships"].every(k => fParts[k] === 1), fParts);
  const fr = (await api("GET", `/figures/donor-engagement-part/rows?donor=${P[5]}&part=fundraising&pageSize=20`, tok)).body;
  ok("the fundraising row says what the page raised", fr.rows.length === 1 && /raised \$75\b/.test(fr.rows[0].detail), fr.rows);
  ok("the score's explanation names fundraising", /peer-to-peer page/.test(((await api("GET", `/donors/${P[5]}/scores`, tok)).body.explanation || {}).engagement || ""));
  const e = (await api("GET", `/donors/${P[4]}/scores`, tok)).body;
  ok("a no-show ticket and a cancelled membership count nothing", e.engagement === 0, e.parts.engagement);

  // The old call and the outbound email counted nothing, anywhere.
  const aCalls = (await api("GET", `/figures/donor-engagement-part/rows?donor=${P[0]}&part=calls&pageSize=200`, tok)).body.rows.map(r => r.id);
  ok("a call older than 24 months is not counted", !aCalls.includes("i_e1_old"), aCalls);

  // FIX-90 item 6 (fleet, 24 Dec: Giving strength 70, then 58, after an address was added and cleared). The address is no part
  // of the score; any edit re-ranked that one person against today's givers while everyone else kept the last full pass's rank.
  // So the population moves under them (three larger givers, scored), and an address edit leaves both scores exactly alone.
  const EN = require("../server/insights/engagement"), DBM = require("../db"), today90 = require("./helpers").civilToday();
  const who = (await q(`SELECT donor_id, generosity, engagement FROM donor_scores WHERE org_id=$1 AND generosity > 0 ORDER BY generosity DESC, donor_id LIMIT 1`, [ORG]))[0];
  for (const i of [1, 2, 3]) {
    await q(`INSERT INTO donors (id,org_id,name,stage,status,created_by,created_by_name) VALUES ($1,$2,$3,'cultivate','active','system:test','engage1')`, [`d_e90_${i}`, ORG, `Rank Mover ${i}`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,90000,$4,'cash','system:test','engage1')`, [`g_e90_${i}`, ORG, `d_e90_${i}`, today90]);
  }
  const one = async ids => (await EN.scorePeople(DBM.query, ORG, today90, ids)).scores;
  const put = async ss => { for (const s of ss) await q(`INSERT INTO donor_scores (org_id,donor_id,engagement,generosity,band,parts,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'system:test','engage1') ON CONFLICT (org_id,donor_id) DO UPDATE SET engagement=$3,generosity=$4,band=$5,parts=$6`, [ORG, s.donor_id || s.donorId || s.id, s.engagement, s.generosity, s.band, JSON.stringify(s.parts)]); };
  await put(await one([1, 2, 3].map(i => `d_e90_${i}`)));
  await q(`UPDATE donors SET address='1 Elm St' WHERE id=$1`, [who.donor_id]);
  const [after] = await one([who.donor_id]);
  ok("FIX-90: an address added moves neither score", after.generosity === Number(who.generosity) && after.engagement === Number(who.engagement), { was: who, now: [after.generosity, after.engagement] });
  ok("FIX-90: …and the parts still add to it", after.parts.generosity.reduce((t, p) => t + p.points, 0) === after.generosity, after.parts.generosity);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_e90_own',$1,$2,250000,$3,'cash','system:test','engage1')`, [ORG, who.donor_id, today90]);
  const [moved] = await one([who.donor_id]);
  ok("FIX-90: a gift of their own does move it (the check above can fail)", JSON.stringify(moved.parts.generosity) !== JSON.stringify(after.parts.generosity), moved.parts.generosity);
  if (DBM.closePool) await DBM.closePool().catch(() => {});

  await clear();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
