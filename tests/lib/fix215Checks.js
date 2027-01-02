// tests/lib/fix215Checks.js · FIX-215. A REFUND GOES WHERE ITS GIFT GOES. Run by giveedit1-pages (pages) and campaign2-goal-bar (campaigns).
// Two gifts on each page, $50 and $120; the $120 is refunded in steps and the refunds are undone. After every step each public place
// and each staff place is compared with what was really kept, worked out here and never read from Steward, and the whole public answer
// is read as text for any hint that money went back. It goes red when any one reader goes back to the plain amount (proven one at a
// time), when a refund is taken off twice, or when a refund's own day or page decides where it counts.
"use strict";
const crypto = require("crypto");
const day = k => require("../clock").dayOffset(-k);
const c = n => Math.round(Number(n || 0) * 100);
const HINT = /refund|dispute|chargeback|returned|given back|-\s?\$\s?\d|\$\s?-\d|"(?:amount|amountCents|raised|raisedAmount|raisedCents)":"?-/i;

function kit({ ORG, SLUG, tok, api, q }, tag) {
  let n = 0;
  const get = async (p, t = tok) => (await api("GET", p, t)).body;
  const open = p => get(p, null);
  const sum = async (key, params) => {
    const r = await get(`/figures/${key}/rows?` + new URLSearchParams({ ...params, pageSize: 100 }));
    return r.rows ? r.rows.reduce((t, x) => t + c(x.amount) + (x.refunds || []).reduce((a, y) => a + c(y.amount), 0), 0) :   // a refund can ride under its gift
      JSON.stringify(r).slice(0, 120);
  };
  // A check typed in by staff, then put where the page's own checkout would have put it.
  const gift = async (name, amount, on, date = day(5)) => {
    const id = `d_${tag}_${++n}`;
    await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','["donor"]','system:test','Test')`, [id, ORG, name, `${id}@example.org`]);
    const r = await api("POST", `/donors/${id}/gifts`, tok, { amount, date, paymentMethod: "Check", idempotencyKey: id });
    const gid = (r.body.gift || r.body).id;
    if (!gid) throw new Error("no gift: " + JSON.stringify(r).slice(0, 300));
    const set = { show_name_publicly: true, show_name_to_fundraiser: true, ...on }, keys = Object.keys(set);
    await q(`UPDATE gifts SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")} WHERE id=$1`, [gid, ...keys.map(k => set[k])]);
    return { id: gid, donor: id };
  };
  const refund = (g, amount) => api("POST", `/gifts/${g.id}/refund`, tok, { amount, reason: "Charged twice" });
  const undo = async g => {
    const [r] = await q(`SELECT id FROM gifts WHERE refund_of=$1 ORDER BY created_at DESC, id DESC LIMIT 1`, [g.id]);
    return api("POST", `/refunds/${r.id}/undo`, tok, { reason: "Pressed by mistake" });
  };
  return { get, open, sum, gift, refund, undo, ORG, SLUG, q };
}
const { query } = require("../../db");
const E = require("../../server/insights/engagement"), ASK = require("../../server/ai/askEngine"), WHY = require("../../server/ai/appealWhy");

// The screens the pages above can't reach (a supporter's own page, Atlas, the year-end card, a journey's goal) are held by reading the
// code: no statement may add up the plain amount of the gifts of one page, fundraiser, team, event or campaign.
const PLACE = /\b(peer_fundraiser_id|giving_page_id|event_id)\s*=(?!\s*\$?\{?NULL)|=\s*\w+\.peer_fundraiser_id\b|\bcampaign_id\s*=\s*\?|(CAMPAIGN|EVENT|PAGE)_GIFT_MATCH\(/;
const PLAIN = /SUM\s*\(\s*(?:ROUND\s*\(\s*)?(?:\w+\.)?amount\b/i;
const plainSums = src => require("../../scripts/ci/countsRule").statements(src)
  .filter(s => /\b(FROM|JOIN)\s+gifts\b/.test(s) && PLACE.test(s) && PLAIN.test(s) && !/KEPT_AMOUNT\("g"\)\} AS amount/.test(s));   // screenTotals names what was kept "amount" first
function readers(ok) {
  const fs = require("fs"), root = require("path").join(__dirname, "../..") + "/", bad = [];
  for (const f of require("child_process").execSync("git ls-files server routes shared", { cwd: root }).toString().split("\n").filter(x => /\.js$/.test(x)))
    for (const s of plainSums(fs.readFileSync(root + f, "utf8"))) bad.push(`${f}: ${s.replace(/\s+/g, " ").slice(0, 140)}`);
  ok("FIX-215: no code adds up the plain amount of one page's, event's or campaign's gifts", bad.length === 0, bad);
  ok("FIX-215: and that check sees one", plainSums("query(`SELECT SUM(g.amount) AS raised FROM gifts g WHERE g.peer_fundraiser_id = ?`)").length === 1, null);
}
const block = (p, type) => (p.page || []).find(x => x.type === type) || {};
const listed = a => (a || []).map(x => String(x.amount)).sort().join(" ");

// A page of its own, given through a fundraiser on a team, at an event.
async function pages(ctx) {
  readers(ctx.ok);
  const { ok, api, tok } = ctx, K = kit(ctx, "f215p"), { ORG, SLUG, q } = K, T = "f215tok" + Math.random().toString(36).slice(2);
  await q(`INSERT INTO giving_pages (id,org_id,title,slug,status,p2p_enabled,goal_amount,published) VALUES ('gp_f215',$1,'Trail Walk','trail-walk','active',true,1000,$2)`,
    [ORG, JSON.stringify([{ id: "r", type: "recentgifts", count: 8, showAmounts: true }])]);
  await q(`INSERT INTO p2p_teams (id,org_id,giving_page_id,name,slug,goal_amount) VALUES ('tm_f215',$1,'gp_f215','Trail Team','trail',500)`, [ORG]);
  await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,slug,email,status,team_id,personal_goal_amount,edit_token_hash)
           VALUES ('pf_f215',$1,'gp_f215','Fay Lund','fay','fay@example.org','active','tm_f215',300,$2)`, [ORG, crypto.createHash("sha256").update(T).digest("hex")]);
  await q(`INSERT INTO events (id,org_id,name,date,status,event_type) VALUES ('ev_f215',$1,'Spring Dinner',$2,'upcoming','dinner')`, [ORG, day(5)]);
  const on = { giving_page_id: "gp_f215", peer_fundraiser_id: "pf_f215", event_id: "ev_f215" };
  await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ('d_f215fay',$1,'Fay Lund','fay@example.org','individual','["donor"]','system:test','Test')`, [ORG]);
  await q(`UPDATE peer_fundraisers SET person_id='d_f215fay' WHERE id='pf_f215'`);
  await K.gift("Juno Calloway", 50, on);
  const big = await K.gift("Wes Thorne", 120, on);
  await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,status) VALUES ('ea_f215',$1,'ev_f215',$2,'Wes Thorne','attended')`, [ORG, big.donor]);
  await q(`INSERT INTO auctions (id,org_id,event_id,title,public_slug,opens_at,closes_at,created_by) VALUES ('au_f215',$1,'ev_f215','Quilts','f215-quilts',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day','system:test')`, [ORG]);
  await q(`INSERT INTO auction_items (id,org_id,auction_id,title,paid_gift_id,starting_bid,bid_increment,created_by) VALUES ('ai_f215',$1,'au_f215','Quilt',$2,10,5,'system:test')`, [ORG, big.id]);

  // waits: the gift itself counts nowhere. A winner's payment is always a confirmed one, and a page's row in a report by day keeps the refund on its own day.
  async function right(label, kept, waits = false) {
    const b = `/org/${SLUG}/giving-page/trail-walk`, want = 5000 + kept, people = kept > 0 ? 2 : 1, bad = [];
    const [P, F, B, TM, TS, M, ev, rep, evRows, by] = await Promise.all([K.open(b + "/public"), K.open(b + "/fundraiser/fay/public"), K.open(b + "/leaderboard"), K.open(b + "/team/trail/public"),
      K.open(b + "/teams"), K.open(`/peer-fundraisers/manage/${T}`), K.get(`/events/ev_f215/report`), K.get("/reports/p2p-fundraisers"), K.get("/events/ev_f215/rows?rows=raised"),
      K.get(`/reports/by-group?groupBy=giving_pages&from=${day(300)}&to=${day(0)}`)]);
    const p = P.givingPage, f = F.peerFundraiser;
    const is = (k, got, w = want) => { if (got !== w) bad.push(`${k}: ${got}, should be ${w}`); };
    is("page total", c(p.progress.raised)); is("page bar", p.progress.pct, Math.round(want / 100) / 10);
    is("leaderboard", c((((P.peerFundraisers || {}).leaderboard || [])[0] || {}).raisedAmount)); is("See all", c((B.rows[0] || {}).raisedAmount));
    is("team page", c(TM.team.raisedAmount)); is("team member", c((TM.team.members[0] || {}).raisedAmount)); is("sign-up's teams", (TS.teams[0] || {}).raisedCents);
    is("fundraiser page", c(f.raisedAmount)); is("fundraiser's own screen", c(M.raisedAmount)); is("the list on it", (M.gifts || []).reduce((t, g) => t + g.amountCents, 0));
    is("people on the page", p.progress.givers, people); is("people on the fundraiser", f.donorCount, people);
    const names = kept > 0 ? [`$${kept / 100}`, "$50"].sort().join(" ") : "$50";
    is("recent gifts on the page", listed(block(p, "recentgifts").gifts), names); is("recent gifts on the fundraiser", listed(f.recentDonors), names);
    is("staff: the page's rows", await K.sum("page-raised", { gpage: "gp_f215" })); is("staff: the fundraiser's rows", await K.sum("fundraiser-gifts", { fundraiser: "pf_f215" }));
    const r = (rep.rows || []).find(x => /Fay/.test(JSON.stringify(x))) || {};
    is("staff: fundraisers report", c(r.raised)); is("staff: its gifts", Number(r.gifts ?? r.giftCount ?? r.gift_count), people);
    const raised = (ev.figures || []).find(x => x.key === "raised") || {};
    is("staff: the event", c(raised.value)); is("staff: its gifts counted", raised.count, people);
    is("staff: the event's list", (evRows.donors || []).reduce((t, x) => t + c(x.amount), 0)); is("staff: the event's rows", await K.sum("event-raised", { event: "ev_f215" }));
    if (!waits) is("staff: the auction", await K.sum("auction-raised", { auction: "au_f215" }), kept);
    const g = (by.rows || []).find(x => x.id === "gp_f215" || /Trail Walk/.test(JSON.stringify(x))) || {};
    if (!waits) is("staff: gifts by page", c(g.total ?? g.amount ?? g.raised)); is("its rows", await K.sum("gifts", { from: day(300), to: day(0), gpage: "gp_f215" }));
    // The staff screens about the same page, person and event.
    const [L, LT, S, FG] = await Promise.all([K.get("/giving-pages/gp_f215/fundraisers"), K.get("/giving-pages/gp_f215/teams"), K.get("/giving-pages/gp_f215/p2p"), K.get("/peer-fundraisers/pf_f215/gifts")]);
    if (!waits) is("staff: the guest's own gift", c((((await K.get("/events/ev_f215")).attendees || []).find(x => x.donor_id === big.donor) || {}).event_given), kept);
    const span = { from: day(300), to: day(0) }, mate = ((M.team || {}).members || [])[0] || {}, sf = (S.fundraisers || [])[0] || {};
    is("team on their own screen", mate.raisedCents); is("staff: the page's fundraisers", c((L[0] || {}).raised_amount)); is("staff: the page's teams", (LT.teams[0] || {}).raisedCents);
    is("staff: one fundraiser's gifts", FG.totalCents); is("staff: peer-to-peer screen", S.totals.pageCents); is("and through people", S.totals.throughPeopleCents); is("and its fundraiser", sf.raisedCents);
    is("and its team", ((S.teams || [])[0] || {}).raisedCents); is("and its gifts counted", sf.giftCount, people); is("and straight to the page", S.totals.directCents, 0);
    is("staff: gifts through the page", await K.sum("page-gifts", { gpage: "gp_f215" }));
    is("profile: raised as a fundraiser", await K.sum("donor-fundraising", { donor: "d_f215fay" })); is("profile: in these dates", await K.sum("donor-activity", { donor: "d_f215fay", part: "fundraising", ...span }));
    is("staff: received for the event", await K.sum("event-received", { event: "ev_f215" })); is("staff: received at events", await K.sum("events-year-received", span));
    const touch = (await E.touchRows(query, ORG, day(0), "d_f215fay")).map(x => JSON.stringify(x)).find(x => /peer-to-peer page/.test(x)) || "";
    const words = `raised $${(want / 100).toFixed(2).replace(/\.00$/, "")}"`;
    if (!touch.includes(words)) bad.push(`profile: why this score: ${touch.slice(0, 200)}, should say ${words}`);
    if (!waits) is("Ask, by event", (await ASK.giftSet(ORG, { filters: { event: "ev_f215" } }, span)).reduce((t, x) => t + (x.cents ?? c(x.amount)), 0));
    const said = JSON.stringify([P, F, B, TM, TS, M]).match(HINT);
    if (said) bad.push("the public answer says " + said[0]);
    ok(`FIX-215: ${label}`, bad.length === 0, bad.slice(0, 12));
  }
  await right("nothing refunded: $170 from two people", 12000);
  await K.refund(big, 30.01); await right("$30.01 of the $120 refunded: every place is $30.01 lower, and none says why", 8999);
  await K.refund(big, 44.99); await right("and $44.99 more", 4500);
  await K.refund(big, 45); await right("all of it refunded: $50 from one person, and the other is off the lists", 0);
  for (let i = 0; i < 3; i++) await K.undo(big);
  await right("all three undone: everything is back", 12000);
  await K.refund(big, 30);
  await q(`UPDATE gifts SET amount_asked_at=NOW() WHERE id=$1`, [big.id]); await right("nobody has confirmed the $120: neither it nor its refund counts", 0, true);
  await q(`UPDATE gifts SET amount_asked_at=NULL WHERE id=$1`, [big.id]);
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [big.donor]); await right("its giver is in the Trash: the same", 0, true);
  await q(`UPDATE donors SET deleted_at=NULL WHERE id=$1`, [big.donor]); await right("back again: $90 of it", 9000);
  // The amount corrected after the refund: all $120 back then really $200, so $80 stands; then really $120 again, so nothing does; then $100.
  const correct = amount => api("PUT", `/gifts/${big.id}`, tok, { amount });
  await K.refund(big, 90); await correct(200); await right("refunded in full, then the amount corrected to $200: $80 of it is back on the lists", 8000);
  await correct(120); await right("corrected back to $120: off the lists again", 0);
  await K.undo(big); await right("and that refund undone: $90", 9000);
  await correct(20);   // more went back than the gift now says: nothing is left of it to show
  const odd = await Promise.all([K.open(`/org/${SLUG}/giving-page/trail-walk/public`), K.open(`/org/${SLUG}/giving-page/trail-walk/fundraiser/fay/public`)]), two = [block(odd[0].givingPage, "recentgifts").gifts, odd[1].peerFundraiser.recentDonors].map(listed);
  ok("FIX-215: $30 back, then the amount corrected to $20: no $-10 on a public list, and one giver", two.every(x => x === "$50") && odd[0].givingPage.progress.givers === 1 && odd[1].peerFundraiser.donorCount === 1 && !HINT.test(JSON.stringify(odd)), two);
  await correct(120); await right("and corrected back: $90", 9000);
  // The refund row itself naming the page, as an older one can, is never taken off twice.
  await q(`UPDATE gifts SET giving_page_id='gp_f215', peer_fundraiser_id='pf_f215', event_id='ev_f215' WHERE refund_of=$1`, [big.id]); await right("a refund row that names the page too is taken off once", 9000);
}

// A page that counts toward a campaign, with a match, a goal above it, and a campaign that has ended.
async function campaigns(ctx) {
  const { ok } = ctx, K = kit(ctx, "f215c"), { ORG, SLUG, q } = K;
  await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,goal_progress_public,status) VALUES ('c_f215top',$1,'Whole Barn',5000,true,'active')`, [ORG]);
  for (const [id, name] of [["c_f215", "Roof"], ["c_f215b", "Garden"]])
    await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,goal_progress_public,match_cents,match_started_at,match_sponsor,status,parent_goal_id)
             VALUES ($1,$2,$3,1000,true,20000,NOW()-INTERVAL '10 days','the Ames family','active','c_f215top')`, [id, ORG, name]);
  await q(`INSERT INTO giving_pages (id,org_id,title,slug,status,goal_amount,campaign_id,published) VALUES ('gp_f215r',$1,'Roofing','f215-roofing','active',1000,'c_f215',$2)`,
    [ORG, JSON.stringify([{ id: "r", type: "recentgifts", count: 8, showAmounts: true }, { id: "m", type: "matchchallenge" }, { id: "cc", type: "campaign", campaignId: "c_f215" }])]);
  const on = { giving_page_id: "gp_f215r", campaign_id: "c_f215", campaign: "Roof" };
  await K.gift("Juno Calloway", 50, on);
  const big = await K.gift("Wes Thorne", 120, on);
  async function right(label, kept, { match = 5000 + kept, garden = 0 } = {}) {
    const want = 5000 + kept, people = kept > 0 ? 2 : 1, bad = [];
    const [P, list, prog] = await Promise.all([K.open(`/org/${SLUG}/giving-page/f215-roofing/public`), K.get("/fundraising/campaigns"), K.get("/campaigns/c_f215/progress")]);
    const p = P.givingPage, row = id => list.find(x => x.id === id) || {}, m = block(p, "matchchallenge").match || {};
    const is = (k, got, w = want) => { if (got !== w) bad.push(`${k}: ${got}, should be ${w}`); };
    is("page total", c(p.progress.raised)); is("people", p.progress.givers, people); is("campaign block", c((block(p, "campaign").campaign || { goal: {} }).goal.raised));
    is("match used", m.claimedCents, match); is("match left", m.remainingCents, 20000 - match);
    is("recent gifts", listed(block(p, "recentgifts").gifts), (kept > 0 ? [`$${kept / 100}`, "$50"].sort() : ["$50"]).join(" "));
    is("staff: the campaign", c(row("c_f215").raised)); is("staff: its people", row("c_f215").donorCount, people); is("staff: its progress", c(prog.raised ?? prog.giftRaised ?? prog.total));
    is("staff: its rows", await K.sum("goal-raised", { campaign: "c_f215" })); is("staff: the goal above", c(row("c_f215top").rollupGiftRaised), want + garden);
    is("staff: everything under that goal", await K.sum("goal-rollup-raised", { campaign: "c_f215top" }), want + garden);
    is("staff: its donors", await K.sum("campaign-donors", { campaign: "c_f215" })); is("Ask why, its gifts", (await WHY.campaignGifts(ORG, { id: "c_f215", name: "Roof" })).reduce((t, x) => t + x.cents, 0));
    is("Garden", c(row("c_f215b").raised), garden); is("Garden's rows", await K.sum("goal-raised", { campaign: "c_f215b" }), garden);
    const said = JSON.stringify(P).match(HINT);
    if (said) bad.push("the public answer says " + said[0]);
    ok(`FIX-215: ${label}`, bad.length === 0, bad.slice(0, 12));
  }
  await right("campaign, nothing refunded", 12000);
  await K.refund(big, 30); await right("campaign, $30 refunded: its bar, match, rows and the goal above it are $30 lower", 9000);
  await q(`UPDATE campaigns SET start_date=CURRENT_DATE-30, end_date=CURRENT_DATE-2 WHERE id='c_f215'`);
  await right("the campaign ended before the refund: still $30 lower", 9000);
  await K.refund(big, 90); await right("and the rest refunded after it ended", 0);
  await K.undo(big); await right("undone: $90 again", 9000);
  await q(`UPDATE campaigns SET match_started_at=NOW()-INTERVAL '3 days' WHERE id='c_f215'`);
  await right("gifts from before the match began use none of it, and their refund gives none back", 9000, { match: 0 });
  await q(`UPDATE campaigns SET match_started_at=NOW()-INTERVAL '10 days' WHERE id='c_f215'`);
  // Given to Garden, refunded there, then moved: its refund comes with it.
  const g = await K.gift("Ivo Marsh", 40, { campaign_id: "c_f215b", campaign: "Garden" });
  await K.refund(g, 15); await right("a gift to another campaign, $15 of it refunded, stays out of this one", 9000, { garden: 2500 });
  await q(`UPDATE gifts SET campaign_id='c_f215', campaign='Roof' WHERE id=$1`, [g.id]);
  await q(`UPDATE campaigns SET start_date=CURRENT_DATE, end_date=NULL WHERE id='c_f215'`);
  const early = ((await K.get("/fundraising/campaigns")).find(x => x.id === "c_f215") || {}).earlyGiven;
  ok("FIX-215: given before the campaign starts, less what went back", c(early) === 16500, early);
  await q(`UPDATE campaigns SET start_date=CURRENT_DATE-30 WHERE id='c_f215'`);
  const list = await K.get("/fundraising/campaigns");
  ok("FIX-215: moved to another campaign, a gift takes its refund with it", c(list.find(x => x.id === "c_f215").raised) === 16500 && c(list.find(x => x.id === "c_f215b").raised) === 0
    && await K.sum("goal-raised", { campaign: "c_f215" }) === 16500 && await K.sum("goal-raised", { campaign: "c_f215b" }) === 0, list.filter(x => /f215/.test(x.id)).map(x => [x.name, x.raised]));
}
module.exports = { pages, campaigns, plainSums };
