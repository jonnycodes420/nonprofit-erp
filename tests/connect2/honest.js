// tests/connect2/honest.js: HONEST-1. A CONNECTION ONLY SAYS CONNECTED WHEN SOMETHING IS
// FLOWING, AND A QUIET FEED RAISES ITS HAND.
//
//   §1  Every card on GET /connections carries one `flow` from server/connections/status.js, and
//       the page's summary is counted from those flows. Stripe with its giving pages off reads
//       "Connected, but giving pages are off, so no one can give yet."; QuickBooks reads what is
//       waiting (count and dollars equal to /qbo/pending) and the fund that holds it back; a
//       Givebutter silent past its own rhythm needs you, in the one quiet sentence.
//   §2  The badge, the Settings line, Home and Finance all READ `flow`: the Settings card's state,
//       the detail's badge and sentence, Home's line and Finance's QuickBooks line draw from it,
//       and none recomputes a status (source checks).
//   §3  A feed past its usual gap creates exactly ONE task for the admin, however often the sweep
//       runs, and no email; the sweep is scheduled, for live orgs.
//   §4  A source's History includes the check its status names (same day as last_synced_at).
//   §5  "Tell us you need it" records one ask per org and provider; a made-up provider is refused.
//
// HOW IT GOES RED (run against main first): main's cards carry no `flow` (§1, §2), nothing
// schedules sweepQuietConnections (§3), History reads only import runs and says "not checked"
// under a status that names a check (§4), and POST /connections/ask does not exist (§5).

const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { testNow } = require("../clock");

const ORG = "org_c2hon";
const ADMIN = "admin@c2hon-fixture.org";
const ROOT = path.join(__dirname, "..", "..");
const TABLES = ["tasks", "gifts", "giving_sources", "bookkeeping_connections", "gift_bookkeeping_syncs", "donors",
                "fin_funds", "imports", "connection_asks", "users"];
const civil = ms => new Date(ms).toISOString().slice(0, 10);
const DAY = 86400000;

async function reset(q) {
  for (let i = 0; i < 6; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    const gone = await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false);
    if (gone) return;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function run({ ok, login, api, q }) {
  const now = testNow();
  await reset(q);
  // The org keeps UTC days, so the fixture's day arithmetic (in UTC) is the org's own at any hour
  // (CI at 00:11 UTC read 39 days for a gift 40 UTC days back in an Eastern org).
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled,run_background_work,timezone)
           VALUES ($1,'Honest Fixture Trust','honest-fixture-trust',1,'active','team',true,true,'UTC')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ('u_c2hon',$1,$2,$3,'Hon Admin','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_hon_gen',$1,'General',false),('ff_hon_bld',$1,'Building',true)`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,created_by,created_by_name)
           VALUES ('d_hon_1',$1,'Wren Talbot','wren@c2hon-fixture.org','active','system:test','honest suite')`, [ORG]);
  // Givebutter: one gift every 7 days, the last one 40 days ago (a rhythm of 7, so quiet after 21).
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,last_synced_at,created_by,created_by_name)
           VALUES ('gs_hon_gb',$1,'givebutter','Givebutter','active',$2,'system:test','honest suite'),
                  ('gs_hon_stripe',$1,'stripe','Stripe','active',$2,'system:test','honest suite')`, [ORG, new Date(now - 2 * DAY)]);
  for (let i = 0; i < 8; i++)
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,giving_source_id,created_by,created_by_name)
             VALUES ($1,$2,'d_hon_1',25,$3,'online','ff_hon_gen','gs_hon_gb','system:test','honest suite')`,
      ["g_hon_gb" + i, ORG, civil(now - (40 + 7 * i) * DAY)]);
  // Stripe's history, read in; the giving pages are NOT set up (no stripe_account_id on the org).
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,giving_source_id,stripe_payment_id,created_by,created_by_name)
           VALUES ('g_hon_st',$1,'d_hon_1',40,$2,'online','ff_hon_gen','gs_hon_stripe','pi_hon_1','system:test','honest suite')`, [ORG, civil(now - 2 * DAY)]);
  // QuickBooks: connected, nothing ever sent, the Building fund has no income account.
  const start = civil(now - 120 * DAY);
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name)
           VALUES ('bk_hon_qbo',$1,'quickbooks','active','realm_hon',$2::jsonb,'system:test','honest suite')`,
    [ORG, JSON.stringify({ qbo: { mode: "salesreceipt", startDate: start, realmId: "realm_hon",
      bankChosen: true, depositAccount: { id: "4", name: "Undeposited Funds" }, funds: { ff_hon_gen: { accountId: "79", accountName: "Contributions" } } } })]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,created_by,created_by_name)
           VALUES ('g_hon_bld',$1,'d_hon_1',500.5,$2,'check','ff_hon_bld','system:test','honest suite')`, [ORG, civil(now - 5 * DAY)]);
  const tok = await login(ADMIN);

  // ── §1 · one flow per card ────────────────────────────────────────────────
  const r = await api("GET", "/connections", tok);
  const cards = (r.body && r.body.cards) || [];
  const by = p => cards.find(c => c.provider === p && (c.connected || p === "xero")) || cards.find(c => c.provider === p);
  ok("§1 every card carries one flow with a state, a label and a sentence",
    cards.length > 5 && cards.every(c => c.flow && c.flow.state && c.flow.label && typeof c.flow.sentence === "string"),
    cards.filter(c => !c.flow).map(c => c.id));
  const stripe = cards.find(c => c.kind === "own_stripe");
  ok("§1 Stripe with the giving pages off is not Working: it says no one can give yet, with the step",
    stripe && stripe.flow.state === "waiting" && stripe.flow.sentence === "Connected, but giving pages are off, so no one can give yet."
      && stripe.flow.step && stripe.flow.step.label === "Turn on giving pages", stripe && stripe.flow);
  const gb = by("givebutter");
  ok("§1 Givebutter silent 40 days against a 7-day rhythm needs you, in the one quiet sentence",
    gb && gb.flow.state === "needs_you" && gb.flow.sentence === "Givebutter hasn't sent a gift in 40 days. Usually about 1 a week."
      && gb.flow.step && gb.flow.step.label === "Check it", gb && gb.flow);
  const qb = by("quickbooks");
  const pend = await api("GET", "/qbo/pending", tok);
  const fig = k => pend.body.standing.figures.find(f => f.key === k), dollars = f => (f.cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
  ok("§1 QuickBooks says what is waiting and the fund that holds it back, from the Pending definition",
    qb && qb.flow.state === "waiting" && pend.status === 200
      // HONEST-4 item 2: the headline is the waiting count and dollars, then each reason, each a link (fixes).
      && qb.flow.head === `${fig("waiting").count} gifts ($${dollars(fig("waiting"))}) waiting. ${fig("needs").count} gift ($${dollars(fig("needs"))}) needs you.`
      // FIX-296 item 6: the gift with no account needs somebody, so it is counted there. Together they are still every gift in Pending.
      && fig("needs").count === 1 && fig("waiting").count + fig("needs").count === pend.body.count && fig("waiting").cents + fig("needs").cents === pend.body.total.cents
      && / 1 fund isn't mapped \(Building\)\./.test(qb.flow.sentence) && (qb.flow.fixes || []).some(f => f.anchor === "qbo-map-open")
      && qb.flow.figure && qb.flow.figure.source && qb.flow.figure.source.key === "qbo-standing", { flow: qb && qb.flow, pending: pend.body && pend.body.count });
  const counts = r.body.flowCounts || {};
  const n = s => cards.filter(c => c.flow.state === s).length;
  ok("§1 the summary is counted from the same flows", counts.working === n("working") && counts.waiting === n("waiting") && counts.needs_you === n("needs_you")
    && /Givebutter/.test(r.body.flowSentence || ""), { counts, flowSentence: r.body.flowSentence });

  // ── §2 · every surface reads flow; none recomputes it ─────────────────────
  const src = f => fs.readFileSync(path.join(ROOT, f), "utf8");
  const conn = src("client/src/components/Connections.jsx");
  const parts = src("client/src/components/connections/flowParts.jsx");
  // HONEST-4 item 3: an example reads as not connected first; otherwise the state is the card's flow.
  ok("§2 the Settings card's state is the card's flow", /const statusOf = c => c\.badge && c\.badge\.state === "example" \? "example" : c\.flow \? c\.flow\.state/.test(conn));
  ok("§2 the detail's badge and sentence are the flow's", /c\.flow \? c\.flow\.label/.test(conn) && /c\.flow \? <FlowSentence flow=\{c\.flow\}/.test(conn));
  // HONEST-1 walk: the line first sat in `hero`, which is the board's surface, so Home never drew it.
  ok("§2 Home (in the Thread, the Home section that cannot be hidden) and Finance draw ConnectionLines, which reads the same GET /connections flows",
    /thread:<><div data-testid="home-connections"><Suspense fallback=\{null\}><ConnectionLines onNavigate=\{onNavigate\}\/>/.test(src("client/src/components/home/sectionStack.jsx")) && /import\("\.\.\/connections\/flowParts"\)/.test(src("client/src/components/home/sectionStack.jsx"))
      && /<ConnectionLines[^>]*providers=\{\["quickbooks"\]\}/.test(src("client/src/components/Finance.jsx"))
      && /apiFetch\("\/connections"\)[\s\S]{0,300}c\.flow && states\.includes\(c\.flow\.state\)/.test(parts));
  // FIX-151: Finance and Home read the line once, when they opened, so an open page kept the old count beside Connections' new one.
  const liveIn = (name, what) => new RegExp(`const (\\w+) = useLiveRev\\("${name}", \\["gift", "fund", "person"\\]\\);[\\s\\S]{0,200}apiFetch\\("/connections"\\)[^\\n]*\\[[^\\]]*\\1[^\\]]*\\]\\);`).test(parts.slice(parts.indexOf(`export function ${what}(`)));
  ok("§2 FIX-151 the lines and the state word are read again when a gift, a fund or a person changes, and so is the Connections card",
    liveIn("connections.lines", "ConnectionLines") && liveIn("connections.word", "FlowWord") && /useLive\("connections\.cards", \["gift", "fund", "person"\]/.test(conn));
  ok("§2 FIX-151 the sentence's figures are parts from the server, never a pattern read off the words",
    /flow\.parts/.test(parts) && !/\.exec\(text\)/.test(parts));

  // ── §3 · one task, scheduled, no email ────────────────────────────────────
  const s1 = await api("POST", "/connections/sweep", tok, { notify: false });
  const s2 = await api("POST", "/connections/sweep", tok, { notify: false });
  const tasks = await q(`SELECT title FROM tasks WHERE org_id=$1`, [ORG]);
  ok("§3 a feed past its usual gap opens exactly one task, in the one quiet sentence, however often the sweep runs",
    // HONEST-4 item 6: the task is stored, so it names the day it went quiet rather than a count that drifts.
    s1.status === 200 && s2.status === 200 && tasks.length === 1
      && tasks[0].title === gb.flow.sentence.replace(/ in \d+ days\./, ` since ${new Date(civil(now - 40 * DAY) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}.`), tasks);
  ok("§3 …and nothing is emailed", s1.body && s1.body.emailed === 0 && s2.body && s2.body.emailed === 0, [s1.body, s2.body]);
  // HONEST-1 walk: on staging every tick failed "sweepQuietConnections is not a function": jobs.js read
  // a name its mount (server/boot/steps-4.js) never handed it. Every name jobs.js reads must be handed over.
  const jobsSrc = src("routes/jobs.js");
  const wants = (jobsSrc.match(/const \{([\s\S]*?)\} = ctx/) || [])[1] || "";
  const steps4 = src("server/boot/steps-4.js");
  const given = (steps4.match(/require\("\.\.\/\.\.\/routes\/jobs"\)\.mount\(\{([\s\S]*?)\}\);/) || [])[1] || "";
  const names = t => new Set(t.replace(/\/\/[^\n]*/g, "").split(/[\s,]+/).map(x => x.trim()).filter(x => /^[A-Za-z_$][\w$]*$/.test(x)));
  const missing = [...names(wants)].filter(n => !names(given).has(n));
  ok("§3 every name routes/jobs.js reads is handed to it by its mount (the sweep included)",
    names(wants).has("sweepQuietConnections") && missing.length === 0, missing);
  // HONEST-3 item 2: and it emails, gated by the admin's "A connection stops working" and the org's staff email.
  ok("§3 the sweep is scheduled, for live orgs, emailing only through notifyUserOnce's gates",
    /every\("sweepQuietConnections"[^\n]*sweepQuietConnections\(\{ live: true, notify: true \}\)/.test(src("routes/jobs.js")));

  // ── §4 · History reads the status's own check ─────────────────────────────
  const log = await api("GET", "/connections/gs_hon_gb/log", tok);
  ok("§4 a source checked with no run kept still shows that check, on the status's day",
    log.status === 200 && log.body.lines.length >= 1 && log.body.lines[0].ok === true && log.body.lines[0].at === civil(now - 2 * DAY), log.body);

  // ── §5 · the ask ──────────────────────────────────────────────────────────
  const a1 = await api("POST", "/connections/ask", tok, { provider: "xero" });
  const a2 = await api("POST", "/connections/ask", tok, { provider: "xero" });
  const bad = await api("POST", "/connections/ask", tok, { provider: "made_up_tool" });
  const asks = await q(`SELECT created_by, created_by_name FROM connection_asks WHERE org_id=$1`, [ORG]);
  ok("§5 the ask is recorded once per org and provider, with its actor, and a made-up provider is refused",
    a1.status === 200 && a1.body.already === false && a2.status === 200 && a2.body.already === true && bad.status === 400
      && asks.length === 1 && asks[0].created_by === "u_c2hon" && asks[0].created_by_name, { a1: a1.body, a2: a2.body, bad: bad.status, rows: asks });

  // ── §6 · FIX-92 item 2: gifts nobody ever sent are never "Nothing is waiting" ──
  // Fleet: 13 posted gifts never sent, auto-sync off, sending from Dec 21: the card said "Nothing is waiting". RED ON MAIN: it still does.
  await q(`UPDATE bookkeeping_connections SET mapping=$2::jsonb WHERE org_id=$1 AND vendor='quickbooks'`, [ORG, JSON.stringify({ qbo: { mode: "salesreceipt", startDate: civil(now + DAY), realmId: "realm_hon",
    bankChosen: true, depositAccount: { id: "4", name: "Undeposited Funds" }, funds: { ff_hon_gen: { accountId: "79", accountName: "Contributions" }, ff_hon_bld: { accountId: "79", accountName: "Contributions" } } } })]);
  const q6 = async () => (((await api("GET", "/connections", tok)).body || {}).cards || []).find(c => c.provider === "quickbooks") || {};
  const u6 = await q6(), all6 = pend.body.count;
  ok("§6 every gift from before the day sending starts is counted as not sent, with auto-sync off and the step",
    all6 > 1 && u6.flow.head === `${all6} gifts haven't been sent.` && / Auto-sync is off\./.test(u6.flow.sentence) && !/Nothing is waiting/.test(u6.flow.sentence) && u6.flow.step && u6.flow.step.label === "Choose the day", u6.flow);
  const rows6 = u6.flow.figure ? await api("GET", `/figures/${u6.flow.figure.source.key}/rows?${new URLSearchParams(u6.flow.figure.source.params)}`, tok) : null;
  ok("§6 the count opens its rows", rows6 && rows6.status === 200 && Number(rows6.body.count ?? rows6.body.total ?? (rows6.body.rows || []).length) === all6, rows6 && rows6.body);

  // ── §7 · FIX-151 item 1: what waits AND what is older, never one instead of the other ──
  // Fleet: Finance "16 gifts haven't been sent", Connections "2 gifts ($30) waiting". One line swapped between the two.
  // RED ON MAIN: with two new gifts on file the older ones are gone from the line.
  const day = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const from = civil(now - DAY);   // every fixture gift is older than this day
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bk_hon_xero',$1,'xero','active','ten_hon','{}'::jsonb,'system:test','honest suite')`, [ORG]);
  const acc = { accountId: "79", accountName: "Contributions" }, xa = { id: "a200", code: "200", name: "Donations" };
  const startFrom = async d => {
    await q(`UPDATE bookkeeping_connections SET mapping=$2::jsonb WHERE org_id=$1 AND vendor='quickbooks'`, [ORG, JSON.stringify({ qbo: { mode: "salesreceipt", startDate: d, realmId: "realm_hon",
      bankChosen: true, depositAccount: { id: "4", name: "Undeposited Funds" }, funds: { ff_hon_gen: acc, ff_hon_bld: acc } } })]);
    await q(`UPDATE bookkeeping_connections SET mapping=$2::jsonb WHERE org_id=$1 AND vendor='xero'`, [ORG, JSON.stringify({ xero: { startDate: d, tenantId: "ten_hon", bankAccount: { id: "b1", code: "090", name: "Checking" }, funds: { ff_hon_gen: xa, ff_hon_bld: xa } } })]);
  };
  const lineOf = async p => (((await api("GET", "/connections", tok)).body || {}).cards || []).find(c => c.provider === p).flow;
  const opens = async f => { const x = await api("GET", `/figures/${f.source.key}/rows?${new URLSearchParams(f.source.params)}`, tok); return x.status === 200 ? { ids: x.body.rows.map(y => y.id), value: x.body.value, measure: x.body.measure, amountKind: x.body.amountKind, said: x.body.definition || x.body.sentence || "" } : { ids: [], said: x.status }; };
  const figs = fl => (fl.parts || []).filter(x => x.figure).map(x => x.figure);
  const joined = fl => (fl.parts || []).map(x => x.text).join("");
  const add = (id, amount) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,created_by,created_by_name) VALUES ($1,$2,'d_hon_1',$3,$4,'check','ff_hon_gen','system:test','honest suite')`, [id, ORG, amount, civil(now)]);
  const old = all6, ids7 = {};
  await startFrom(from);
  for (const [p, label] of [["quickbooks", "QuickBooks"], ["xero", "Xero"]]) {
    const f = await lineOf(p), [one, more] = figs(f), o = one ? await opens(one) : { ids: [] };
    ids7[p] = o.ids;
    ok(`§7 ${label}, only older gifts: the count alone, and it opens them`,
      f.head === `${old} gifts haven't been sent.` && f.sentence.includes(`Sending starts with gifts from ${day(from)}. Change the day to send these.`) && joined(f) === f.head
        && one && !more && one.value === old && o.ids.length === old, { f, n: o.ids.length });
  }
  await add("g_hon_n18", 18); await add("g_hon_n12", 12);
  for (const [p, label] of [["quickbooks", "QuickBooks"], ["xero", "Xero"]]) {
    const f = await lineOf(p), [w, o] = figs(f), rw = w ? await opens(w) : { ids: [] }, ro = o ? await opens(o) : { ids: [], said: "" };
    ok(`§7 ${label}, two new gifts beside them: both counts, in one exact sentence, with the reason`,
      f.head === `2 gifts ($30.00) waiting. ${old} older gifts haven't been sent.`
        && f.sentence.includes(`Sending starts with gifts from ${day(from)}. Change the day to send the older ones.`) && joined(f) === f.head, f);
    ok(`§7 ${label}: each count opens exactly its own rows, and no gift is in both`,
      w && w.value === 30 && rw.ids.length === 2 && rw.ids.every(i => /^g_hon_n1[28]$/.test(i))
        && o && o.value === old && JSON.stringify([...ro.ids].sort()) === JSON.stringify([...ids7[p]].sort()) && !ro.ids.some(i => rw.ids.includes(i))
        && ro.said.startsWith(`Every gift dated before ${day(from)} that has not been sent to ${label}`), { figs: [w, o], rw, ro });
  }
  // A count opens as a count and says what it counts before its "?" (the walk's two rules). RED before: the count opened a sum of
  // money, and "14 ? older gifts" split it from its noun. The walk's organization has both counts; on main it never had one alone.
  for (const p of ["quickbooks", "xero"]) {
    const [w, o] = figs(await lineOf(p)), said = await Promise.all([w, o].map(opens));
    const wrong = [w, o].flatMap((f, i) => require("../lib/units").figureProblems({ label: f.label, kind: f.kind, shown: f.kind === "money" ? "$" + f.value : String(f.value), measure: said[i].measure, amountKind: said[i].amountKind }));
    ok(`§7 ${p}: the money opens as money and the count as a count, each the number on the line, and the count carries its noun`,
      !wrong.length && said[0].value === w.value && said[1].value === o.value && o.unit === "older gifts" && /unit=\{p\.figure\.unit\}/.test(parts), { wrong, said, unit: o.unit });
  }
  // A refused sign-in is said first, and still carries both counts, and a skipped gift is in neither.
  await q(`INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,realm_id,status,created_by,created_by_name) VALUES ('gbs_hon_sk',$1,'g_hon_bld','quickbooks','realm_hon','skipped','system:test','honest suite')`, [ORG]);
  const sk = await lineOf("quickbooks");
  ok("§7 a skipped gift is not an older gift", sk.head === `2 gifts ($30.00) waiting. ${old - 1} older gifts haven't been sent.`, sk);
  await q(`DELETE FROM gift_bookkeeping_syncs WHERE id='gbs_hon_sk'`);
  const F = require("../../server/connections/status").flowOf;
  const base7 = { autoSync: false, pendingCount: 2, pendingCents: 3000, unsent: 14, unsentSince: "1900-01-01", since: "2026-12-21", gapFunds: [], sentEver: true, lastSentAt: null, figureSource: { key: "qbo-pending", params: { since: "2026-12-21" } } };
  const card7 = { kind: "bookkeeping", provider: "quickbooks", label: "QuickBooks", connected: true };
  const sign = F(card7, { today: civil(now), books: { ...base7, signIn: true } });
  ok("§7 a sign-in QuickBooks refused is said first, then both counts", /^Steward couldn't read QuickBooks: it needs signing in again\. 2 gifts \(\$30\.00\) waiting\. 14 older gifts haven't been sent\.$/.test(sign.head) && joined(sign) === sign.head && figs(sign).length === 2, sign);
  const one7 = F(card7, { today: civil(now), books: { ...base7, unsent: 1 } });
  ok("§7 one older gift is said in the singular", /1 older gift hasn't been sent\.$/.test(one7.head), one7.head);
  const demo7 = F(card7, { today: civil(now), demo: true, books: base7 });
  ok("§7 the demo's example line keeps its figures", joined(demo7) === demo7.head && figs(demo7).length === 2, demo7);
  // Only the two new ones: today's words.
  await q(`DELETE FROM gifts WHERE org_id=$1 AND id NOT LIKE 'g_hon_n1%'`, [ORG]);
  for (const p of ["quickbooks", "xero"]) {
    const f = await lineOf(p);
    ok(`§7 ${p}, only new gifts: today's words, with nothing older`, f.head === "2 gifts ($30.00) waiting." && figs(f).length === 1 && !/older|Sending starts/.test(f.sentence), f);
  }
  await q(`DELETE FROM gifts WHERE id='g_hon_n18'`);
  await q(`UPDATE gifts SET date=$1 WHERE id='g_hon_n12'`, [civil(now - 9 * DAY)]);
  await startFrom(civil(now + DAY));
  await q(`UPDATE orgs SET qbo_auto_sync=true WHERE id=$1`, [ORG]);
  const on6 = await q6();
  ok("§6 with auto-sync on, a start day still ahead is not nagged about", /^Nothing is waiting\./.test(on6.flow.sentence), on6.flow);

  await reset(q);
}

module.exports = { run };
