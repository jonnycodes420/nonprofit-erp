// tests/fix124-campaign-keeps-gifts.test.js · FIX-124. A CAMPAIGN KEEPS EVERY GIFT GIVEN TO IT.
//
// A gift says its campaign by ID, or only in words. Renaming, merging or removing the campaign used to lose the ones with only words.
//   §1  every door that saves a gift: the campaign there, not there, in other capitals, and two with one name
//   §2  a new name, on all three routes: no total moves, and a new campaign with the old name has $0 everywhere it is read
//   §3  a campaign made after its gifts, by each way to make one
//   §4  a merge and its Undo, a gift changed in between
//   §5  Remove, and Delete from Communications
//   §6  two campaigns with one name, one that is only an email, another organization, a new name already on gifts
//   §7  an event renamed
//   §8  a gift already sent to QuickBooks
//   §10 a merge and the kept campaign's dates, and refunds that follow their gift
//   §11 what the review found: an event of that name, a refund at the moment of a rename, two of one name after an Undo, the ship, dates
//   §9  a rename, a merge and a removal while a file is being added; nothing is sent or started by any of it
//
// HOW IT GOES RED (each planted, see docs/history/FIX-124.md): campaign_id out of recordGifts.js COLS; tie() returning at once;
// CAMPAIGN_GIFT_OWN without "only when it has no ID"; campaignKnown doing nothing.
"use strict";
const crypto = require("crypto"), bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, BASE, civilToday, waitFor } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const RUN = crypto.randomBytes(3).toString("hex"), only = process.env.FIX124_ONLY, TODAY = civilToday(), YEAR = TODAY.slice(0, 4);
const pause = ms => new Promise(r => setTimeout(r, ms)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let made = 0;
async function org() {
  const key = `${RUN}${++made}`, O = `org_f124_${key}`, U = `u_f124_${key}`, mail = `wren-${key}@f124.invalid`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,onboarded_at,receipts_enabled,receipt_address,legal_name,ein)
           VALUES ($1,'Saltmarsh Commons',$1,1,'active','team','America/New_York',NOW(),true,'12 Quay St, Saltmarsh, ME 04101','Saltmarsh Commons Inc','12-3456781')`, [O]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Hale','admin')`, [U, O, mail, bcrypt.hashSync("loadtest1234", 4)]);
  const t = (await api("POST", "/auth/login", null, { email: mail, password: "loadtest1234" })).body.token;
  const k = { O, U, t, key, email: `dana-${key}@f124.invalid`, call: (m, path, body) => api(m, path, t, body) };
  const p = await k.call("POST", "/donors", { name: "Dana Whitlow", email: k.email }); k.D = p.body.id || p.body.donor.id;
  k.goal = async (name, goalAmount = 9000) => { const r = await k.call("POST", "/fundraising/campaigns", { name, goalAmount }); if (r.status > 299) throw new Error("goal " + r.text); return r.body.id || (await q("SELECT id FROM campaigns WHERE org_id=$1 AND name=$2 ORDER BY created_at DESC LIMIT 1", [O, name]))[0].id; };
  // A gift from before this build, or a file added before its campaign: only words.
  k.said = async (amount, campaign, date = TODAY) => { const r = await k.call("POST", `/donors/${k.D}/gifts`, { amount, date, confirmOnFile: true }), id = (r.body.gift || r.body).id; await q("UPDATE gifts SET campaign=$2, campaign_id=NULL WHERE id=$1", [id, campaign]); return id; };
  k.raised = async id => { const c = ((await k.call("GET", "/fundraising/campaigns")).body || []).find(x => x.id === id); return c ? Number(c.raised ?? c.currentAmount ?? c.raised_amount) : "not listed"; };
  k.row = async id => (await q("SELECT * FROM gifts WHERE id=$1", [id]))[0];
  k.gifts = async () => (await q("SELECT id, campaign, campaign_id, amount::text, date, donor_id, fund_id, thanked_at FROM gifts WHERE org_id=$1 ORDER BY id", [O]));
  // What must never move, whatever a campaign is called.
  k.books = async () => (await q(`SELECT (SELECT json_agg(json_build_array(name,total_giving,gift_count,last_gift_date) ORDER BY id) FROM donors WHERE org_id=$1) AS people,
      (SELECT json_agg(json_build_array(id,amount,date,fund_id,donor_id) ORDER BY id) FROM gifts WHERE org_id=$1) AS gifts,
      (SELECT json_agg(json_build_array(id,amount,date,fund_id,gift_id) ORDER BY id) FROM fin_transactions WHERE org_id=$1) AS ledger`, [O]))[0];
  k.quiet = async () => (await q(`SELECT (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1)::int AS journeys, (SELECT COUNT(*) FROM notification_sends WHERE org_id=$1)::int AS sends, (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS lines`, [O]))[0];
  k.agree = async what => { const r = await assertSurfacesAgree(O, { token: t, q, soft: true, label: what, skip: ["atlas"] }); ok(`${what}: every screen agrees`, r.ok, r.diffs); };
  k.sheet = (rows, more = {}) => k.call("POST", "/sheet-import/commit", { fileName: `gifts-${++made}.csv`, sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Date", "Amount", "Campaign"], ...rows.map(r => ["Dana Whitlow", k.email, r.date || TODAY, String(r.amount), r.campaign])] }], answers: { savedMapping: "off" }, ...more });
  return k;
}

// Each door, as its own screen or program calls it. They answer the id of the gift they made.
async function doors(k) {
  const key = (await k.call("POST", "/api-keys", { name: "Robin's shop", scopes: ["read:people", "write:gifts"] })).body.key;
  const by = async amount => ((await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=$2", [k.O, amount]))[0] || {}).id;
  return {
    "the main file import": async (campaign, amount) => { const r = await k.sheet([{ amount, campaign }]); return (await by(amount)) || r.text; },
    "the main file import, gifts from years back": async (campaign, amount) => { const r = await k.sheet([{ amount, campaign, date: `${YEAR - 3}-04-05` }, { amount: amount + 0.5, campaign, date: `${YEAR - 3}-04-06` }]); const both = [await by(amount), await by(amount + 0.5)], [a, b] = await Promise.all(both.map(x => k.row(x || "none"))); return a && b && a.campaign_id === b.campaign_id ? a.id : r.text; },
    "a program through the API": async (campaign, amount) => { const r = await fetch(BASE + "/api/v1/gifts", { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key }, body: JSON.stringify({ personId: k.D, amount, date: TODAY, campaign }) }); return (await by(amount)) || r.status; },
    "a workbook": async (campaign, amount) => { const r = await k.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts: [{ donorName: "Dana Whitlow", name: "Dana Whitlow", amount, date: TODAY, campaign }] }); return (await by(amount)) || r.text; },
    "a gift history file": async (campaign, amount) => { const r = await k.call("POST", "/gifts/import-history", { gifts: [{ donorId: k.D, amount, date: `${YEAR - 2}-03-04`, campaign }] }); return (await by(amount)) || r.text; },
    "an event guest's gift": async (campaign, amount) => {
      const e = `ev_${k.key}_${amount}`; await q("INSERT INTO events (id,org_id,name,event_type,date,status) VALUES ($1,$2,$3,'other',$4,'upcoming')", [e, k.O, campaign, TODAY]);
      await q("INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,'Dana Whitlow','registered')", ["at_" + e, e, k.O, k.D]);
      const r = await k.call("PATCH", `/events/${e}/attendees/at_${e}`, { status: "attended", giftAmount: amount }); return (await by(amount)) || r.text;
    },
  };
}

const sha = s => crypto.createHash("sha256").update(s).digest("hex");
// Where somebody reads which campaign a gift was for.
async function reads(k, id) {
  const plan = JSON.stringify({ kind: "metric", metric: "raised", period: { kind: "all_time" }, filters: { campaign: id } });
  const ask = await k.call("GET", `/figures/ask/rows?plan=${encodeURIComponent(plan)}&cell=cur`);
  const group = (await k.call("POST", "/groups", { name: `g${++made}`, kind: "dynamic", rules: { gaveCampaign: id } })).body.id;
  const n = (await k.call("GET", `/groups/${group}`)).body;
  return { raised: await k.raised(id), ask: ask.status === 200 ? Number(ask.body.total ?? ask.body.value) : ask.text, group: Number(n.count ?? n.memberCount ?? (n.members || []).length) };
}
async function portal(k) {
  await q(`INSERT INTO portal_settings (org_id, enabled) VALUES ($1,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [k.O]);
  const t = crypto.randomBytes(16).toString("hex"); await q("INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '1 hour')", ["ps_" + t, k.O, k.email, sha(t)]);
  return (await fetch(`${BASE}/portal/${k.O}/me`, { headers: { Cookie: "steward_portal=" + t } })).text();
}

const W = "Winter Warmth";
const SECTIONS = {
  async "§1"() {
    const k = await org(), D = await doors(k), here = await k.goal(W), two = [await k.goal("Both"), await k.goal("Both")];
    await k.goal("Year-end letter"); let n = 100;
    for (const [what, give] of Object.entries(D)) {
      const at = async (said, want, how) => { const id = await give(said, ++n), g = await k.row(id); ok(`§1 ${what}: ${how}`, !!g && g.campaign_id === want && g.campaign.replace(/ +/g, " ") === said.replace(/ +/g, " "), g ? [g.campaign, g.campaign_id] : id); };
      await at(W, here, "a gift that names the campaign has its ID");
      await at("winter  WARMTH", here, "so does one in other capitals and spaces, and its words stay as they came");
      await at("Roof fund", null, "a campaign nobody made stays as words");
      await at("Both", null, "with two of that name nobody guesses");
    }
    ok("§1 none of them made a campaign", (await q("SELECT COUNT(*)::int n FROM campaigns WHERE org_id=$1", [k.O]))[0].n === 4);
    ok("§1 the event's own gift has the event too", (await q("SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND event_id IS NOT NULL", [k.O]))[0].n === 4);
    const sum = (await q("SELECT SUM(amount)::float s FROM gifts WHERE org_id=$1 AND campaign_id=$2", [k.O, here]))[0].s;
    ok("§1 the campaign's Raised is all of them", await k.raised(here) === sum && sum > 900, [await k.raised(here), sum]);
    const told = (await q("SELECT payload->>'giftId' AS g, payload->>'campaignId' AS c FROM events_outbox WHERE org_id=$1 AND type='gift.recorded'", [k.O])), on = new Map((await k.gifts()).map(g => [g.id, g.campaign_id]));
    ok("§1 what the rest of Steward is told about each gift names its campaign", told.length > 9 && told.every(x => (x.c || null) === (on.get(x.g) || null)), told);
    await k.agree("§1");
  },

  async "§2"() {
    for (const [route, rename] of [["the Rename button", (k, id, name) => k.call("POST", `/campaigns/${id}/rename`, { name })], ["the campaign's form", (k, id, name) => k.call("PUT", `/fundraising/campaigns/${id}`, { name })], ["the campaign's page", (k, id, name) => k.call("PUT", `/campaigns/${id}`, { name })]]) {
      const k = await org(), big = await k.goal("Year of giving"), id = (await k.call("POST", "/fundraising/campaigns", { name: W, goalAmount: 900, parentGoalId: big })).body.id;
      await k.call("POST", `/donors/${k.D}/gifts`, { amount: 802, date: TODAY, confirmOnFile: true, campaignId: id });
      const words = [await k.said(301, W), await k.said(201, W), await k.said(5, W, `${YEAR - 4}-05-05`)], other = await k.said(44, "winter warmth");
      const was = [await k.raised(id), await k.raised(big)], books = await k.books(), quiet = await k.quiet(), log = async () => (await q("SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1", [k.O]))[0].n, l0 = await log();
      const r = await rename(k, id, "Warm Nights"); await pause(400);
      ok(`§2 ${route}: Raised is what it was, and so is its bigger campaign's`, r.status === 200 && was[0] === 1309 && same([await k.raised(id), await k.raised(big)], was), [r.status, was, await k.raised(id), await k.raised(big)]);
      ok(`§2 …donors, gifts and the books haven't moved a cent, and nothing was started`, same(await k.books(), books) && same(await k.quiet(), quiet), [quiet, await k.quiet()]);
      ok("§2 …the words on each gift are the ones it came with", (await Promise.all(words.map(k.row))).every(g => g.campaign === W && g.campaign_id === id) && (await k.row(other)).campaign_id === null);
      const [a] = await q("SELECT * FROM fin_audit_log WHERE org_id=$1 ORDER BY created_at DESC LIMIT 1", [k.O]);
      ok("§2 …one row in the log, with how many", await log() - l0 === 1 && /"?gifts_tied"?: ?3/.test(JSON.stringify(a).replace(/\\/g, "")), a);
      const fresh = await k.goal(W); await q("UPDATE campaigns SET donor_description='A new coat for every child', created_at=NOW() - INTERVAL '9 days' WHERE id=$1", [fresh]);
      const g0 = await reads(k, fresh), g1 = await reads(k, id);
      ok("§2 a new campaign with the old name has $0, for Raised, for Ask and for a group", same(g0, { raised: 0, ask: 0, group: 0 }), g0);
      ok("§2 …and the renamed one has it all there", g1.raised === 1309 && g1.ask === 1309 && g1.group === 1, g1);
      const page = await portal(k); ok("§2 …a donor isn't thanked for the new one", /giving/.test(page) && !page.includes("A new coat"), page.slice(0, 300));
      const rc = await k.call("POST", `/gifts/${words[0]}/receipt`, { send: false }), [paper] = await q("SELECT * FROM receipts WHERE org_id=$1", [k.O]);
      ok("§2 …nor told about it on a receipt", rc.status < 300 && !!paper && !JSON.stringify(paper).includes("A new coat"), rc.text);
      const over = JSON.stringify((await k.call("GET", "/fundraising/overview")).body), table = await k.call("POST", "/report-builder/run", { definition: { entity: "gifts", columns: [], groupBy: "campaign", filter: { op: "and", rules: [] } } }), by = JSON.stringify(table.body);
      ok("§2 …Recent gifts says the name it has now", over.includes("Warm Nights") && !over.includes(`"campaign":"${W}"`), over.slice(0, 400));
      ok("§2 …and a report by campaign has one row for it, with that name", table.status === 200 && by.includes("Warm Nights") && !by.includes(`"${W}"`), by.slice(0, 500));
      await k.agree(`§2 ${route}`);
    }
  },

  async "§3"() {
    const ways = {
      "Fundraising": async k => k.goal(W),
      "a new peer-to-peer page": async k => (await q("SELECT campaign_id FROM giving_pages WHERE id=$1", [(await k.call("POST", "/giving-pages", { title: W, goalAmount: 900, p2pEnabled: true })).body.id]))[0].campaign_id,
      "the gift form": async k => (await k.call("POST", "/gift-attribution/campaign", { name: W })).body.id,
    };
    for (const [what, make] of Object.entries(ways)) {
      const k = await org(); await k.sheet([{ amount: 61, campaign: W }, { amount: 62, campaign: W }]); await k.said(63, "winter warmth");
      const id = await make(k), n = (await q("SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND campaign_id=$2", [k.O, id]))[0].n;
      ok(`§3 a campaign made on ${what} after its file has both gifts by its ID`, n === 2, n);
      const r = await k.call("PUT", `/fundraising/campaigns/${id}`, { name: "Warm Nights", goalAmount: 500 });
      ok("§3 …and keeps them under another name", r.status === 200 && await k.raised(id) === 123, [r.status, await k.raised(id)]);
    }
    const t = await org(), name = `GivingTuesday ${YEAR}`; await t.sheet([{ amount: 71, campaign: name }]);
    const made = await t.call("POST", "/campaigns/from-template", { template: "givingtuesday", goalAmount: 900 }), [c] = await q("SELECT id, name FROM campaigns WHERE org_id=$1", [t.O]);
    ok("§3 one made from a template, the same", made.status < 300 && c.name === name && (await t.gifts())[0].campaign_id === c.id, [made.status, made.text, c, name]);
    const k = await org(); await k.said(70, "Giving Tuesday letter");
    await k.call("POST", "/campaigns", { name: "Giving Tuesday letter", subject: "Hello", body: "Hi" });
    ok("§3 an email with a gift's words as its name takes none", (await k.gifts()).every(g => g.campaign_id === null));
  },

  async "§4"() {
    const k = await org(), keep = await k.goal("Spring appeal"), gone = await k.goal(W);
    await k.call("POST", `/donors/${k.D}/gifts`, { amount: 10, date: TODAY, confirmOnFile: true, campaignId: keep });
    await k.call("POST", `/donors/${k.D}/gifts`, { amount: 20, date: TODAY, confirmOnFile: true, campaignId: gone });
    const old = await k.said(5, "Spring appeal"), a = await k.said(30, W), b = await k.said(40, W), odd = await k.said(50, "Winter warmth");
    await q("UPDATE gifts SET campaign_id=$2 WHERE id=$1", [odd, gone]);   // by its ID, with words of its own
    const start = await k.gifts(), books = await k.books(), quiet = await k.quiet(), was = [await k.raised(keep), await k.raised(gone)];
    const merge = () => k.call("POST", "/campaign-tidy/merge", { keepId: keep, mergeIds: [gone] }), m = await merge();
    ok("§4 a merge moves the gifts that only said the name too, and counts them", m.status === 200 && await k.raised(keep) === was[0] + was[1] && was[1] === 140 && /4 gifts/.test(JSON.stringify(m.body)), [was, await k.raised(keep), m.body]);
    ok("§4 …nobody's totals or books move", same(await k.books(), books) && same(await k.quiet(), quiet));
    const u = await k.call("POST", `/campaign-tidy/merge/${m.body.mergeId}/undo`, {});
    ok("§4 Undo: every gift as it was, by its ID or only by its words", u.status === 200 && same(await k.gifts(), start) && same([await k.raised(keep), await k.raised(gone)], was), [u.body, (await k.gifts()).map(g => [g.campaign, g.campaign_id]), start.map(g => [g.campaign, g.campaign_id])]);
    const m2 = await merge(), third = await k.goal("Roof fund"); await k.call("PUT", `/gifts/${a}`, { campaignId: third, campaign: "Roof fund" });
    const mine = await k.row(a), u2 = await k.call("POST", `/campaign-tidy/merge/${m2.body.mergeId}/undo`, {});
    ok("§4 a gift she moved in between stays where she put it", mine.campaign_id === third && u2.status === 200 && same([(await k.row(a)).campaign_id, (await k.row(a)).campaign], [third, mine.campaign]) && (await k.row(b)).campaign === W, [mine.campaign_id, await k.row(a), u2.body]);
    const x = await k.goal("Coats"); await k.goal("Coats"); const c = await k.said(9, "Coats"), m3 = await k.call("POST", "/campaign-tidy/merge", { keepId: keep, mergeIds: [x] });
    ok("§4 with a third campaign of that name, its gifts aren't taken", m3.status === 200 && (await k.row(c)).campaign_id === null, m3.body); void old;
    await k.agree("§4");
  },

  async "§5"() {
    for (const [what, remove] of [["Remove", (k, id) => k.call("POST", `/removals/campaign/${id}`, {})], ["Delete in Communications", (k, id) => k.call("DELETE", `/campaigns/${id}`)]]) {
      const k = await org(), id = await k.goal(W), g = [await k.said(25, W), await k.said(5, W, `${YEAR - 6}-05-05`)], books = await k.books(), before = await k.gifts();
      const look = await k.call("GET", `/removals/campaign/${id}`);
      ok(`§5 ${what}: the box counts both gifts, and writes nothing`, /2 gifts/.test(JSON.stringify(look.body)) && same(await k.gifts(), before), look.body);
      const r = await remove(k, id), [c] = await q("SELECT retired_at FROM campaigns WHERE id=$1", [id]);
      ok("§5 …it is retired, never deleted, and the answer says so", r.status === 200 && !!c && !!c.retired_at && /retired/i.test(r.body.sentence || ""), [r.status, r.body, c]);
      ok("§5 …with its gifts by its ID", (await Promise.all(g.map(k.row))).every(x => x.campaign_id === id) && same(await k.books(), books));
      const un = await k.call("POST", "/removals/undo", { undoIds: r.body.undoIds || [] });
      ok("§5 …and Undo brings it back with its total", un.status === 200 && await k.raised(id) === 30, [un.body, await k.raised(id)]);
      const mail = (await k.call("POST", "/campaigns", { name: "Autumn letter", subject: "Hello", body: "Hi" })).body, d = await k.call("DELETE", `/campaigns/${mail.id}`);
      ok("§5 a draft with no gifts is still deleted, with an Undo", d.status === 200 && !!(d.body.undoId || d.body.undoToken || d.body.undo) && !(await q("SELECT 1 FROM campaigns WHERE id=$1", [mail.id])).length, d.body);
    }
  },

  async "§6"() {
    const k = await org(), a = await k.goal(W), b = await k.goal(W), g = [await k.said(301, W), await k.said(201, W)], new1 = await k.said(103, "Autumn Drive"), theirs = await org(), t = await theirs.goal(W), tg = await theirs.said(12, W);
    const r = await k.call("POST", `/campaigns/${a}/rename`, { name: "Autumn Drive" });
    ok("§6 two with one name, one renamed: its gifts stay with the other, and it says how many", await k.raised(b) === 502 && (await k.row(g[0])).campaign_id === null && (r.body.sentence || "").includes(`2 gifts ($502.00) that only say ${W} stay with the other campaign called ${W}.`), [r.body, await k.raised(b)]);
    ok("§6 a gift that already said the new name counts toward it, and it says so", await k.raised(a) === 103 && (await k.row(new1)).campaign_id === a && (r.body.sentence || "").includes("1 gift ($103.00) that already said Autumn Drive now counts toward it."), r.body);
    await k.call("POST", `/campaigns/${b}/rename`, { name: "Warm Nights" });
    ok("§6 the last one of that name takes them with it", await k.raised(b) === 502 && (await k.row(g[1])).campaign_id === b);
    ok("§6 another organization's are never touched", (await theirs.row(tg)).campaign_id === null && await theirs.raised(t) === 12);
    const mail = (await k.call("POST", "/campaigns", { name: "Year-end", subject: "Hello", body: "Hi" })).body.id; await q("UPDATE campaigns SET status='sent', sent_at=NOW() WHERE id=$1", [mail]);
    const goal = await k.goal("Year-end"); await k.sheet([{ amount: 88, campaign: "Year-end" }]);
    ok("§6 a gift named Year-end belongs to the goal, not to the email called Year-end", await k.raised(goal) === 88, await k.gifts());
  },

  async "§7"() {
    const k = await org(), e = (await k.call("POST", "/events", { name: "Harbor Night", date: TODAY, eventType: "other" })).body, id = e.id || (e.event || {}).id;
    await q("INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,'Dana Whitlow','registered')", ["at_" + k.key, id, k.O, k.D]);
    await k.call("PATCH", `/events/${id}/attendees/at_${k.key}`, { status: "attended", giftAmount: 20 }); await k.said(481, "Harbor Night");
    const raised = async () => { const r = (await k.call("GET", `/events/${id}/report`)).body; return Number(((r.figures || r.cards || []).find(f => f.key === "raised") || {}).value); }, was = await raised(), before = (await k.gifts()).map(g => g.campaign_id), books = await k.books();
    const r = await k.call("PUT", `/events/${id}`, { name: "Harbor Evening" });
    ok("§7 an event renamed has raised what it had", r.status === 200 && was === 501 && await raised() === 501, [r.status, was, await raised()]);
    ok("§7 …no gift moved to another campaign, and no total moved", same((await k.gifts()).map(g => g.campaign_id), before) && same(await k.books(), books));
  },

  async "§8"() {
    const k = await org(), id = await k.goal(W), keep = await k.goal("Spring appeal"), g = await k.said(90, W), old = await k.said(91, W);
    const F = (await k.row(g)).fund_id, FN = F && (await q("SELECT name FROM fin_funds WHERE id=$1", [F]))[0].name, line = { accountId: "79", accountName: "Gifts", classId: null, locationId: null, cents: 9000, revenue: false };
    await q("INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,realm_id,status,qbo_id,txn_type,amount_cents,account_id,sent_lines) VALUES ($1,$2,$3,'quickbooks','r1','synced','501','SalesReceipt',9000,'79',$4), ($5,$2,$6,'quickbooks','r1','synced','502','SalesReceipt',9100,'79',$7)",
      ["s1" + k.key, k.O, g, JSON.stringify([{ ...line, fundId: F, fundName: FN, campaignId: null, said: "Gift" }]), "s2" + k.key, old, JSON.stringify([{ ...line, cents: 9100, said: F ? `Gift to ${FN}` : "Gift" }])]);
    const CH = require("../server/qbo/changed"), map = { funds: { [F || "__none"]: { accountId: "79", accountName: "Gifts" } }, campaigns: { [id]: { accountId: "80", accountName: "Appeals" }, [keep]: { accountId: "81", accountName: "Spring" } }, types: {}, depositAccount: { id: "35" } };
    const state = async () => { const l = await CH.load(k.O, "r1", [g, old]); return l.gifts.map(x => { const c = CH.compare(x, l.lines, map); return /\b(account|Appeals|Spring|split)\b/.test(c.reason || "") ? c.reason : true; }); }, sent = async () => q("SELECT gift_id,status,qbo_id,sent_lines FROM gift_bookkeeping_syncs WHERE org_id=$1 ORDER BY id", [k.O]);
    const s0 = await sent(); ok("§8 (two gifts that went to QuickBooks say what it says)", same(await state(), [true, true]), await state());
    const m = await k.call("POST", "/campaign-tidy/merge", { keepId: keep, mergeIds: [id] });
    ok("§8 merged, neither is shown as changed, though the campaign has an account of its own", m.status === 200 && same(await state(), [true, true]), await state());
    await k.call("POST", `/campaign-tidy/merge/${m.body.mergeId}/undo`, {});
    ok("§8 …nor after the Undo, and what was kept about each is as it was", same(await state(), [true, true]) && same(await sent(), s0), [await state(), await sent(), s0]);
    await k.call("POST", `/campaigns/${id}/rename`, { name: "Warm Nights" }); const s1 = await sent();
    ok("§8 renamed, neither is changed, and neither waits to be sent again", same(await state(), [true, true]) && (await k.row(g)).campaign_id === id && s1.every((x, i) => x.status === "synced" && x.qbo_id === s0[i].qbo_id), [await state(), s1]);
    await q("UPDATE gifts SET campaign_id=$2, campaign='Spring appeal' WHERE id=$1", [g, keep]); const own = await state();   // as the gift form saves it
    ok("§8 …and one she moves to another campaign herself is still shown", own.filter(x => x === true).length === 1 && own.some(x => /belongs on Spring now/.test(x)), own);
  },

  async "§10"() {
    const k = await org(), keep = await k.goal("Spring appeal"), gone = await k.goal(W), merge = () => k.call("POST", "/campaign-tidy/merge", { keepId: keep, mergeIds: [gone] });
    const old = `${YEAR - 1}-06-01`, a = (await k.call("POST", `/donors/${k.D}/gifts`, { amount: 100, date: old, confirmOnFile: true, campaignId: gone })).body, id = (a.gift || a).id, b = await k.said(40, W, old);
    await q("UPDATE campaigns SET start_date=$2, end_date=$3 WHERE id=$1", [keep, `${YEAR}-01-01`, `${YEAR}-12-31`]);
    const start = await k.gifts(), no = await merge();
    ok("§10 a merge that would put gifts outside the kept campaign's dates isn't made, and says why", no.status === 409 && no.body.sentence === `Spring appeal runs Jan 1, ${YEAR} to Dec 31, ${YEAR}, and 2 gifts ($140.00) are dated outside that, so a merge would stop them counting. Change the dates of Spring appeal to take them in, then merge again. Nothing was changed.`, no.body);
    ok("§10 …and nothing was changed", same(await k.gifts(), start) && await k.raised(gone) === 140);
    await q("UPDATE campaigns SET start_date=$2 WHERE id=$1", [keep, `${YEAR - 1}-01-01`]); const m = await merge();
    ok("§10 with the dates changed it goes through, and every dollar is there", m.status === 200 && await k.raised(keep) === 140, [m.body, await k.raised(keep)]);
    const rf = await k.call("POST", `/gifts/${b}/refund`, { amount: 15, reason: "asked" }), u = await k.call("POST", `/campaign-tidy/merge/${m.body.mergeId}/undo`, {});
    ok("§10 a refund made while they were one goes back with a gift that only said the name", rf.status < 300 && u.status === 200 && await k.raised(gone) === 125 && await k.raised(keep) === 0, [rf.status, u.body, await k.raised(gone), await k.raised(keep)]);
    const roof = await k.goal("Roof fund"); await k.call("POST", `/gifts/${id}/refund`, { amount: 30, reason: "asked" }); const e = await k.call("PUT", `/gifts/${id}`, { campaignId: roof });
    ok("§10 a refunded gift moved to another campaign by hand takes its refund along", e.status === 200 && await k.raised(roof) === 70 && await k.raised(gone) === 25, [e.status, await k.raised(roof), await k.raised(gone)]);
    await k.agree("§10");
  },

  async "§11"() {
    const merge = (k, keep, gone) => k.call("POST", "/campaign-tidy/merge", { keepId: keep, mergeIds: [gone] }), undo = (k, m) => k.call("POST", `/campaign-tidy/merge/${m.body.mergeId}/undo`, {});
    // An event with the merged campaign's name.
    for (const how of ["only say the name", "have the campaign's ID"]) {
      const k = await org(), keep = await k.goal("Spring appeal"), gone = await k.goal("Gala"), e = await k.call("POST", "/events", { name: "Gala", date: TODAY, eventType: "other" }), E = e.body.id || e.body.event.id, g = await k.said(501, "Gala");
      if (how !== "only say the name") await q("UPDATE gifts SET campaign_id=$2 WHERE id=$1", [g, gone]);
      const at = async () => { const b = (await k.call("GET", `/events/${E}/report`)).body, f = (b.figures || b.cards || []).find(x => x.key === "raised") || {}; return Number(String(f.value).replace(/[$,]/g, "")); };
      const a = await at(), m = await merge(k, keep, gone), b = await at(), r = await k.raised(keep), u = await undo(k, m), c = await at();
      ok(`§11 an event with a merged campaign's name keeps its money, when its gifts ${how}`, m.status === 200 && u.status === 200 && same([a, b, r, c, await k.raised(gone)], [501, 501, 501, 501, 501]), [a, b, r, c, await k.raised(gone)]);
    }
    { // A refund saved while the campaign gets a new name: the gift's row is held here, so the rename is waiting when the refund is saved.
      const k = await org(), id = await k.goal(W), g = await k.said(20, W), hold = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL });
      const before = await k.row(g);
      await hold.connect(); await hold.query("BEGIN"); await hold.query("SELECT 1 FROM gifts WHERE id=$1 FOR UPDATE", [g]);
      const a = k.call("POST", `/gifts/${g}/refund`, { amount: 2, reason: "asked" }); await pause(400);
      const b = k.call("POST", `/campaigns/${id}/rename`, { name: "Warm Nights" }); await pause(400); await hold.query("COMMIT"); await hold.end();
      const r = await Promise.all([a, b]), [rf] = await q("SELECT campaign_id FROM gifts WHERE refund_of=$1", [g]);
      ok("§11 a refund saved at the moment of a rename comes off the campaign", r.every(x => x.status < 300) && rf && rf.campaign_id === id && await k.raised(id) === 18, [r.map(x => x.status), rf, await k.raised(id)]);
      // By card the gift was read before Stripe was asked, and the rename may be saved while Stripe answers. What would be saved is caught here.
      const was = await require("../server/donors/refundOnce").onFile(require("../server/db/query").query, k.O, g), saved = []; let no = null;
      await require("../server/donors/refundCore").writeRefund({ recordGift: async o => { saved.push(o); throw Object.assign(new Error("only looking"), { code: "22000" }); } }, { orgId: k.O, g: before, cents: 100, was, day: TODAY, reason: "asked", who: { id: k.U, name: "Wren Hale" } }).catch(e => { no = e.message; });
      ok("§11 …and one whose gift was read before the rename is saved on the campaign the gift has now", before.campaign_id === null && no === "only looking" && saved.length > 0 && saved.every(o => o.campaignId === id), [no, saved.map(o => o.campaignId)]);
    }
    { // The kept campaign has the merged one's name by the time of the Undo.
      const k = await org(), keep = await k.goal("Spring appeal"), gone = await k.goal(W); await k.said(100, W); await k.call("POST", `/donors/${k.D}/gifts`, { amount: 7, date: TODAY, confirmOnFile: true, campaignId: keep });
      const m = await merge(k, keep, gone), r = await k.call("POST", `/campaigns/${keep}/rename`, { name: W }), u = await undo(k, m);
      ok("§11 after an Undo no gift counts toward two campaigns, though both have one name now", r.status === 200 && u.status === 200 && same([await k.raised(gone), await k.raised(keep)], [100, 7]), [await k.raised(gone), await k.raised(keep)]);
    }
    { // The ship itself. Dana is in each group by this code, and the line on file was taken by the code before it, without Dana.
      const k = await org(), id = await k.goal(W), other = await k.goal("Roof fund"), g = await k.said(30, W), js = [], gids = []; await q("UPDATE gifts SET campaign_id=$2 WHERE id=$1", [g, id]);
      const report = JSON.stringify({ kind: "builder", def: { entity: "gifts", columns: ["donor", "amount"], filter: { op: "and", rules: [{ field: "campaign", cmp: "contains", value: "Winter" }] } }, label: "r", by: k.U });
      for (const [name, rules, mark] of [["gave", { gaveCampaign: id }, "__baseline__"], ["did not give", { notGaveCampaign: other }, "__baseline__"], ["report", { report }, "__baseline_4__"], ["the list's own filter", null, "__baseline__"]]) {
        const gid = (await k.call("POST", "/groups", { name, kind: "dynamic", rules: rules || { where: JSON.stringify({ join: "and", conditions: [{ field: "group", op: "is", value: gids[1] }] }) } })).body.id, b = (await k.call("GET", `/groups/${gid}`)).body;
        const j = (await k.call("POST", "/journeys", { name, trigger: "joined_group", triggerFilters: { groupId: gid }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] })).body, jid = (j.journey || j).id;
        gids.push(gid); await k.call("PATCH", `/journeys/${jid}`, { enabled: true }); js.push([jid, Number(b.count ?? b.memberCount ?? (b.members || []).length), (await q("SELECT journey_enabled AS x FROM cultivation_templates WHERE id=$1", [jid]))[0]]);
        await q("DELETE FROM group_sweep_seen WHERE group_id=$1", [gid]); await q("INSERT INTO group_sweep_seen (org_id,group_id,donor_id,seen_on) VALUES ($1,$2,$3,$4)", [k.O, gid, mark, TODAY]);
      }
      const begun = async who => (await q("SELECT t.name FROM cultivation_plans p JOIN cultivation_templates t ON t.id=p.template_id WHERE p.org_id=$1 AND p.donor_id=$2 ORDER BY 1", [k.O, who])).map(x => x.name);
      await k.call("POST", "/journeys/run-sweep", {}); const a = await begun(k.D);
      ok("§11 the first look after the ship starts a journey for nobody", js.every(([, n, x]) => n === 1 && x && x.x) && a.length === 0, [js, a]);
      const p = (await k.call("POST", "/donors", { name: "Tam Birchwood", email: `tam-${k.key}@f124.invalid` })).body, tam = p.id || p.donor.id;
      await k.call("POST", `/donors/${tam}/gifts`, { amount: 12, date: TODAY, confirmOnFile: true, campaignId: id }); await k.call("POST", "/journeys/run-sweep", {}); const b = await begun(tam);
      ok("§11 …and somebody who gives after it still starts each one", same([...b].sort(), ["did not give", "gave", "report", "the list's own filter"]) && (await begun(k.D)).length === 0, [b, await begun(k.D)]);
    }
    { // What a merge does about dates: only a refund outside them, and a gift the merged campaign's own dates left out.
      const k = await org(), keep = await k.goal("Spring appeal"), gone = await k.goal(W), old = `${YEAR - 1}-06-01`, g = await k.said(100, W, old); await k.call("POST", `/gifts/${g}/refund`, { amount: 40, reason: "asked" });
      await q("UPDATE campaigns SET start_date=$2, end_date=$3 WHERE id=$1", [keep, `${YEAR - 1}-01-01`, `${YEAR - 1}-06-30`]); const no = await merge(k, keep, gone);
      // FIX-215: a campaign counts what was kept of its gift, whenever the refund was made. So a refund outside the dates stops nothing.
      const put = no.status === 200 ? await k.raised(keep) : null; if (no.status === 200) await undo(k, no);
      ok("§11 a gift and its refund are one gift moved, in the merge's own sentence", /\. 1 gift moved; /.test(no.body.sentence || ""), no.body);
      ok("§11 when only a refund is outside the dates, the merge goes through and the gift counts at what was kept", put === 60, [no.status, put, no.body]);
      await q("UPDATE campaigns SET start_date=$2, end_date=$3 WHERE id=$1", [keep, `${YEAR}-01-01`, `${YEAR}-12-31`]); const out = await merge(k, keep, gone);
      ok("§11 when the gift is outside them, it says what was kept of it", out.status === 409 && out.body.sentence.includes(", and 1 gift ($60.00) is dated outside that"), out.body);
      await q("UPDATE campaigns SET start_date=NULL, end_date=NULL WHERE id=$1", [keep]); await q("UPDATE campaigns SET start_date=$2 WHERE id=$1", [gone, `${YEAR - 1}-01-01`]); await k.said(77, W, `${YEAR - 2}-01-05`);
      const a = await k.raised(gone), m = await merge(k, keep, gone);
      ok("§11 a gift the merged campaign's dates left out is named when it starts to count", a === 60 && m.status === 200 && await k.raised(keep) === 137 && m.body.sentence.includes(' 1 gift ($77.00) that earlier dates left out now counts toward "Spring appeal".'), [a, m.body.sentence, await k.raised(keep)]);
    }
  },

  async "§9"() {
    const acts = [["a rename", (k, id) => k.call("POST", `/campaigns/${id}/rename`, { name: "Warm Nights" })], ["a merge", async (k, id) => k.call("POST", "/campaign-tidy/merge", { keepId: k.keep, mergeIds: [id] })], ["Remove", (k, id) => k.call("POST", `/removals/campaign/${id}`, {})]], bad = [];
    for (const [what, act] of acts) for (const wait of [0, 60, 200, 500]) {
      const k = await org(); k.keep = await k.goal("Spring appeal"); const id = await k.goal(W); await k.said(7, W);
      const rows = Array.from({ length: 300 }, (_, i) => ({ amount: 10 + i, date: `${YEAR - 1 - i % 3}-0${1 + i % 9}-1${i % 9}`, campaign: W }));
      const file = k.sheet(rows); await pause(wait); const a = await act(k, id), f = await file; await pause(200);
      const on = await q("SELECT campaign_id AS c, campaign AS w, COUNT(*)::int n FROM gifts WHERE org_id=$1 GROUP BY 1,2", [k.O]), [c] = await q("SELECT retired_at FROM campaigns WHERE id=$1", [id]), total = on.reduce((s, x) => s + x.n, 0);
      // After a rename the rest of the file may still say the old name: those stay as words, and nothing is lost.
      const fine = total === 301 && a.status === 200 && f.status < 300 && !!c && on.every(x => x.c || x.w === W) && (what === "a rename" || on.every(x => x.c === (what === "a merge" ? k.keep : id)));
      if (!fine) bad.push([what, wait, a.status, a.body, f.status, total, on]);
    }
    ok("§9 a file of 300 gifts while its campaign is renamed, merged or removed, 12 times: every gift is there and on a campaign that is", bad.length === 0, bad);
    ok("§9 nothing was sent to anybody in any of this", (await q("SELECT COUNT(*)::int n FROM notification_sends WHERE org_id LIKE $1", [`org_f124_${RUN}%`]))[0].n === 0);
  },
};

(async () => {
  try {
    for (const [name, run] of Object.entries(SECTIONS)) {
      if (only && !only.split(",").includes(name)) continue;
      console.log(`\n── ${name} ──`);
      try { await run(); } catch (e) { ok(`${name} ran to the end`, false, e.stack || e.message); }
    }
  } finally { await closeDb(); }
  summary(); process.exit(process.exitCode || 0);
})();
