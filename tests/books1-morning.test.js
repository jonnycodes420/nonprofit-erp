// tests/books1-morning.test.js · BOOKS-1. THE MORNING CHECK AND QUICKBOOKS AGREE TO THE CENT, AND IT WRITES NOTHING THERE.
//
// Guards money: a difference nobody is told about, or one that isn't there, is a bookkeeper's wrong entry.
// Driven through the app's own routes, its job and its sign-in, against two stand-in companies (tests/books1/company.js).
//   §1  THREE FIGURES, TO THE CENT, EACH OPENING ITS OWN ROWS. One gift entered as two deposits agrees once; one Steward
//       deposit entered as two lumps agrees; a card payout agrees with its fees named; a refund only in QuickBooks counts
//       as minus and is never offered as a gift; an entry whose amount was changed is on both sides; a skipped gift, an
//       undeposited one and a camp fee are in none. What QuickBooks holds is Agree plus In QuickBooks only, exactly.
//   §2  WHO CAN DO WHAT. Staff see it and can't send; a viewer can't record.
//   §3  RECORD THIS GIFT makes one gift, once, on the person picked, and moves the row to Agree.
//   §4  BEFORE SYNC, EVERY ROW. The total shown is the total sent. If anything changed, nothing is sent.
//   §5  THE NEXT MORNING: what agreed isn't counted again, an edit made in QuickBooks since is.
//   §6  DISCONNECT stops it and says so. ANOTHER COMPANY starts with nothing and the old company's ids match nothing in it.
//       THE SAME COMPANY again has its accounts, its start day and its sent list.
//   §7  AN EXPIRED SIGN-IN says so with Reconnect, and shows no figure.
//   §8  Nothing but the Sync in §4 ever wrote to QuickBooks.
//
// HOW IT GOES RED: see docs/history/BOOKS-1.md (each planted and watched). On main every section fails: there is no check.
// Standard scratch stack (tests/README.md). It boots its own server, so Intuit's sign-in can be the stand-in's.
"use strict";
const net = require("net"), path = require("path"), { spawn } = require("child_process");
const bcrypt = require("bcryptjs");
const BG = require("../shared/numbers/booksGifts");
const C = require("./books1/company");
const { testNow } = require("./clock");
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  const books = await C.start(), port = await freePort();
  process.env.BASE = `http://localhost:${port}`;
  const env = { ...process.env, PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0", SENTRY_DSN: "",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
    STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789",
    INTUIT_API_BASE: `http://localhost:${books}`, OAUTH_TOKEN_BASE: `http://localhost:${books}`, INTUIT_REVOKE_URL: `http://localhost:${books}/revoke`,
    INTUIT_CLIENT_ID: "books1-fake-id", INTUIT_CLIENT_SECRET: "books1-fake-secret", INTUIT_REDIRECT_URI: "https://app.example/oauth/intuit/callback" };
  Object.assign(process.env, { INTUIT_API_BASE: env.INTUIT_API_BASE });
  const { ok, summary, login, api, q, closeDb, civilPlusDays: day, civilToday } = require("./helpers");
  const { assertSurfacesAgree } = require("./lib/surfacesAgree");
  const child = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env, stdio: ["ignore", "ignore", process.env.BOOKS1_DEBUG ? "inherit" : "ignore"] });
  const ORG = "org_books1", { A, B, CONTRIB, FEES, BANK, CLASS, state } = C;
  const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const wipe = async () => {
    for (const t of ["books_check_rows", "books_checks", "qbo_read_lines", "qbo_read_gifts", "qbo_read_runs", "oauth_states", "connection_firsts", "thank_you_drafts", "fin_transactions", "receipts", "gift_bookkeeping_syncs", "bookkeeping_entries", "gift_refund_facts",
      "bookkeeping_customers", "bookkeeping_connections", "interactions", "threads", "tasks", "gifts", "donors", "budgets", "accounts", "fin_funds", "user_sessions", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    await q("DELETE FROM orgs WHERE id=$1", [ORG]).catch(() => {});
  };
  try {
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); up = await fetch(process.env.BASE + "/health").then(r => r.ok).catch(() => false); }
    ok("the app is up beside its two stand-in companies", up); if (!up) return;
    await wipe();
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled) VALUES ($1,'Larkspur Camp','larkspur-camp',1,'active','team',true)", [ORG]);
    for (const [u, role] of [["admin", "admin"], ["staff", "staff"], ["viewer", "viewer"]])
      await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)", [`u_bk_${u}`, ORG, `${u}@books1-fixture.org`, bcrypt.hashSync("loadtest1234", 4), `Books ${u}`, role]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('fnd_bk_gen',$1,'General',false),('fnd_bk_camp',$1,'Camp',true),('fnd_bk_roof',$1,'Roof',true)", [ORG]);
    const people = { ada: "Ada Okafor", ben: "Ben Hollis", cara: "Cara Lin", dee: "Dee Moss", ed: "Ed Park", faye: "Faye Dunn", gil: "Gil Reyes", hana: "Hana Cole", ivo: "Ivo Marsh", jo: "Jo Vance" };
    const gifts = [   // id, person, dollars, given, deposited, fund, extra
      ["ada", "ada", 250, -1, -1, "gen"], ["split", "ben", 500, -2, -1, "gen"], ["ed", "ed", 120.25, -1, -1, "camp"], ["faye", "faye", 60, -1, -1, "gen"], ["skip", "gil", 33, -1, -1, "gen"],
      ["wait", "gil", 999, -1, null, "gen"], ["lump1", "hana", 150, -3, -1, "gen", "sheet:bk"], ["lump2", "ivo", 90, -3, -1, "gen", "sheet:bk"], ["card", "jo", 100, -2, -1, "gen", "po_bk", 3.2], ["roof", "cara", 45, -1, -1, "roof"]];
    for (const [k, n] of Object.entries(people)) {
      const mine = gifts.filter(g => g[1] === k);
      await q("INSERT INTO donors (id,org_id,name,person_types,total_giving,gift_count) VALUES ($1,$2,$3,'[\"donor\"]'::jsonb,$4,$5)", [`d_bk_${k}`, ORG, n, mine.reduce((t, g) => t + g[2], 0), mine.length]);
    }
    for (const [id, who, dollars, given, dep, fund, ref, fee] of gifts)
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,deposited_on,deposit_ref,processor_fee_amount,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'system:test','books1 suite')`,
        [`g_bk_${id}`, ORG, `d_bk_${who}`, dollars, day(given), fee ? "online" : "cash", `fnd_bk_${fund}`, fee ? "card" : "Check", dep === null ? null : day(dep), ref || null, fee || null]);
    const sent = (gift, txn, cents, status = "synced") => q(`INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,realm_id,status,txn_type,qbo_id,amount_cents,synced_at,created_by,created_by_name)
      VALUES ($1,$2,$3,'quickbooks',$4,$5,$6,$7,$8,NOW() - INTERVAL '1 day','system:test','books1 suite')`, [`gbs_bk_${gift}`, ORG, `g_bk_${gift}`, A, status, txn ? "SalesReceipt" : null, txn, cents]);
    await sent("ada", "901", 25000); await sent("faye", "907", 6000); await sent("skip", null, 3300, "skipped");

    // What the bookkeeper's company holds for yesterday.
    state.companies = { [A]: C.company(), [B]: C.company() };
    const old = { at: testNow() - 3 * 3600e3 };
    C.receipt(A, "901", day(-1), 1, 250, old);
    C.deposit(A, "902", day(-1), 300, 2, old); C.deposit(A, "903", day(-1), 200, 2, old);         // one gift, two deposits
    C.receipt(A, "904", day(-1), 3, 40, { kind: "RefundReceipt", ...old });                        // a refund nobody told Steward about
    C.receipt(A, "905", day(-1), 4, 75, old);                                                      // a gift nobody told Steward about
    C.receipt(A, "906", day(-1), 1, 85, { account: FEES, ...old });                                // a camp fee
    C.receipt(A, "907", day(-1), 6, 65, old);                                                      // sent as $60, $65 now
    C.deposit(A, "908", day(-1), 100, null, old); C.deposit(A, "909", day(-1), 140, null, old);    // one deposit here, two lumps there
    C.deposit(A, "910", day(-1), 96.8, null, { vendor: "Stripe", ...old });                        // a payout, net of its fee
    C.receipt(A, "800", day(-30), 7, 12, old);                                                     // long before the window
    const inBooks = 25000 + 30000 + 20000 - 4000 + 7500 + 6500 + 10000 + 14000 + 9680;

    const tok = await login("admin@books1-fixture.org"), staff = await login("staff@books1-fixture.org"), viewer = await login("viewer@books1-fixture.org");
    const card = async (t = tok) => (await api("GET", "/qbo/morning", t)).body;
    const connect = async realm => {
      const s = await api("POST", "/oauth/intuit/start", tok, {});
      // QBO-2: Intuit lands on the address registered with it, which says "quickbooks". It used to answer 404 here.
      return api("POST", "/oauth/quickbooks/complete", tok, { state: new URL(s.body.url).searchParams.get("state"), code: "good", realmId: realm });
    };
    // The job itself, at 6 AM on the org's own clock (the routes module mounted with only what the job uses).
    const job = require("../server/finance/booksMorning"), db = require("../db");
    const pass = (req, res, next) => next();
    job.mount({ accessTokenFor: async () => ({ ok: true, accessToken: "books1-access" }), query: db.query, run: db.run, requireAuth: pass, requireAdmin: pass, checkWriteAccess: pass, wrap: f => f });
    const sixAM = d => { for (const h of [10, 11]) { const t = new Date(`${d}T${h}:00:00Z`); if (Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(t)) === 6) return t; } };
    const morning = (n = 0) => job.processBooksMorning({ now: sixAM(day(n)), onlyOrgId: ORG });
    const checks = () => q("SELECT id, realm_id, status, error FROM books_checks WHERE org_id=$1 ORDER BY started_at", [ORG]);

    console.log("\n§1 three figures, to the cent");
    is("§1 with nothing connected there is no card", (await card()).state, "none");
    const c1 = await connect(A);
    ok("§1 QuickBooks connects through its own sign-in", c1.status === 200, c1.body);
    // FIX-74 item 5: the org's first QuickBooks connection is its moment, said by what is now possible.
    is("§1 FIX-74: the first connection's answer is a first, in QuickBooks's own words", [c1.body.moment?.first, c1.body.moment?.title, c1.body.moment?.line],
      [true, "QuickBooks is connected.", "Your gifts can post to your books now."]);
    is("§1 no account chosen: the card says what is missing, and no check runs", [(await card()).state, (await morning()).orgs.length], ["needs_accounts", 0]);
    const map = { mode: "salesreceipt", bankChosen: true, startDate: day(-20), depositAccount: { id: BANK, name: "Checking" },
      funds: { fnd_bk_gen: { accountId: CONTRIB, accountName: "Contributed income" }, fnd_bk_camp: { accountId: CONTRIB, accountName: "Contributed income", classId: CLASS, className: "Camp" } } };
    const mapped = await api("PUT", "/qbo/mapping", tok, map);
    ok("§1 the mapping saves", mapped.status === 200, mapped.body);
    is("§1 before 5 AM nothing runs", (await job.processBooksMorning({ now: new Date(sixAM(day(0)) - 2 * 3600e3), onlyOrgId: ORG })).orgs, []);
    is("§1 at 6 it runs once", [(await morning()).orgs, (await morning()).orgs], [[ORG], []]);
    const d1 = await card(), F = d1.figures || {}, cents = d => Object.fromEntries(Object.entries(d.figures || {}).map(([k, f]) => [k, f.cents]));
    is("§1 Agree, only in QuickBooks, only in Steward", cents(d1), { agree: 25000 + 50000 + 24000 + 9680, qbo_only: 7500 - 4000 + 6500, steward_only: 12025 + 6000 + 4500 });
    is("§1 Agree plus In QuickBooks only is every cent QuickBooks holds for the day", F.agree.cents + F.qbo_only.cents, inBooks);
    const rowsOf = async (d, k) => { const s = d.figures[k].source, p = new URLSearchParams(s.params); const r = await api("GET", `/figures/${s.key}/rows?${p}`, tok); return r.body.rows || []; };
    for (const k of ["agree", "qbo_only", "steward_only"]) {
      const r = await rowsOf(d1, k);
      is(`§1 ${k} opens rows that add up to it`, [r.length > 0, Math.round(r.reduce((t, x) => t + Number(x.amount) * 100, 0))], [true, F[k].cents]);
    }
    const agreeRows = await rowsOf(d1, "agree");
    is("§1 the gift entered as two deposits is one row, at the whole gift", agreeRows.filter(r => /^Ben/.test(r.name)).map(r => [Number(r.amount), /2 entries/.test(r.detail)]), [[500, true]]);
    is("§1 the payout agrees net, with its fee as its own row", agreeRows.filter(r => /^Jo |fees/.test(r.name)).map(r => Number(r.amount)).sort(), [-3.2, 100]);
    is("§1 the three only in QuickBooks, and only Dee's can be recorded", d1.qboOnly.map(r => [r.name, r.cents, r.recordable]).sort(), [["Cara Lin", -4000, false], ["Dee Moss", 7500, true], ["Faye Dunn", 6500, false]]);
    is("§1 the three only in Steward", d1.stewardOnly.map(r => [r.name, r.cents]).sort(), [["Cara Lin", 4500], ["Ed Park", 12025], ["Faye Dunn", 6000]]);
    ok("§1 the changed amount says both amounts", d1.qboOnly.some(r => /\$65\.00 in QuickBooks, \$60\.00 in Steward/.test(r.reason)), d1.qboOnly);
    ok("§1 it says when it ran, what it can't see, and what it left out", /^Checked at /.test(d1.checked) && /journal entries aren't read/.test(d1.cantSee) && /1 skipped gift left out; 1 QuickBooks line on other accounts/.test(d1.leftOut || ""), d1);
    is("§1 nothing was written to QuickBooks", state.writes, []);

    // The same day read twice: everything that agreed is judged again whole, never left over as money Steward lacks.
    const twice = await api("POST", "/qbo/morning/run", tok, {}), d1b = await card();
    is("§1 Check now on the same day finds the same three figures", [twice.body.ok, cents(d1b)], [true, cents(d1)]);
    is("§1 …and offers to record nothing that agreed a minute ago", d1b.qboOnly.filter(r => r.recordable).map(r => r.name), ["Dee Moss"]);
    is("§1 each figure's count is its rows", await Promise.all(["agree", "qbo_only", "steward_only"].map(async k => (await rowsOf(d1b, k)).length)), ["agree", "qbo_only", "steward_only"].map(k => d1b.figures[k].count));
    Object.assign(d1, d1b);

    console.log("\n§2 who can do what");
    const s1 = await card(staff);
    is("§2 staff see the same figures and no send", [cents(s1), s1.can], [cents(d1), { send: false, record: true }]);
    is("§2 staff can't check, list or send", (await Promise.all([api("POST", "/qbo/morning/run", staff, {}), api("POST", "/qbo/sync/preview", staff, { all: true }), api("POST", "/qbo/sync", staff, { all: true })])).map(r => r.status), [403, 403, 403]);
    const dee = d1.qboOnly.find(r => r.recordable), refund = d1.qboOnly.find(r => r.kind === "refund");
    is("§2 a viewer, who sees no connection, can't read or record", [(await api("GET", "/qbo/morning", viewer)).status, (await api("POST", "/qbo/morning/record", viewer, { rowId: dee.id, donorId: "d_bk_dee" })).status], [403, 403]);

    console.log("\n§3 record this gift");
    is("§3 a refund is refused, and a gift needs a person", [(await api("POST", "/qbo/morning/record", tok, { rowId: refund.id, donorId: "d_bk_cara" })).status, (await api("POST", "/qbo/morning/record", tok, { rowId: dee.id, donorId: "nobody" })).status], [404, 400]);
    const both = await Promise.all([1, 2].map(() => api("POST", "/qbo/morning/record", staff, { rowId: dee.id, donorId: "d_bk_dee" })));
    is("§3 pressed twice at once, one gift", [both.map(r => r.status).sort(), (await q("SELECT amount::float AS a, date, created_by FROM gifts WHERE org_id=$1 AND donor_id='d_bk_dee'", [ORG]))], [[201, 409], [{ a: 75, date: day(-1), created_by: "u_bk_staff" }]]);
    const d2 = await card();
    is("§3 the row moves to Agree and the cents move with it", cents(d2), { agree: F.agree.cents + 7500, qbo_only: 2500, steward_only: F.steward_only.cents });
    await assertSurfacesAgree(ORG, { token: tok, label: "after a gift is recorded from the card" }).then(() => ok("§3 every screen agrees about the new gift", true), e => ok("§3 every screen agrees about the new gift", false, e.message));

    console.log("\n§4 before Sync, every row");
    is("§4 the card offers to send exactly what Sync has waiting", d2.sendIds.slice().sort(), ["g_bk_ed", "g_bk_roof"]);
    const p1 = (await api("POST", "/qbo/sync/preview", tok, { giftIds: d2.sendIds })).body;
    is("§4 each row has its account, class and amount, and they foot", [p1.rows.map(r => [r.name, r.account, r.class, r.cents]), p1.totalCents, p1.total], [[["Ed Park", "Contributed income", "Camp", 12025]], 12025, "$120.25"]);
    ok("§4 the fund with no account stays in Pending with its sentence", p1.held.length === 1 && p1.held[0].giftId === "g_bk_roof" && /Roof/.test(p1.held[0].sentence), p1.held);
    is("§4 looking sends nothing", state.writes, []);
    await q("UPDATE gifts SET amount=130.25 WHERE id='g_bk_ed'");
    const stale = await api("POST", "/qbo/sync", tok, { shown: p1.shown });
    is("§4 the gift was edited after the list was opened: nothing is sent", [stale.status, stale.body.error, state.writes], [409, "changed", []]);
    const all = (await api("POST", "/qbo/sync/preview", tok, { all: true })).body;
    const sum = xs => xs.reduce((t, r) => t + r.cents, 0);
    is("§4 Sync all lists what is waiting and foots", [all.rows.map(r => [r.name, r.cents]).sort(), all.totalCents], [[["Ed Park", 13025], ["Gil Reyes", 99900]], sum(all.rows)]);
    is("§4 what the check found in QuickBooks is held, not sent a second time", all.held.filter(h => /already has this one/.test(h.sentence)).map(h => h.giftId).sort(), ["g_bk_card", "g_bk_lump1", "g_bk_lump2", "g_bk_split"]);
    const go = (await api("POST", "/qbo/sync", tok, { shown: all.shown })).body;
    const posted = state.writes.filter(w => w.kind === "salesreceipt");
    is("§4 what was sent is what was shown, to the cent", [go.sentCents, Math.round(posted.reduce((t, w) => t + w.body.Line.reduce((n, l) => n + l.Amount, 0), 0) * 100), posted.length, go.failed], [all.totalCents, all.totalCents, all.gifts, 0]);
    let writesAfterSync = state.writes.length;
    is("§4 the unmapped gift was not sent", (await q("SELECT status FROM gift_bookkeeping_syncs WHERE gift_id='g_bk_roof' AND status='synced'")).length, 0);

    console.log("\n§5 the next morning");
    C.receipt(A, "904", day(-1), 3, 40, { kind: "RefundReceipt", ...old }); C.receipt(A, "907", day(-1), 6, 60);   // the bookkeeper puts Faye's back to $60
    C.receipt(A, "911", day(0), 7, 18);                                                                            // and enters one for Gil
    is("§5 it runs again the next day", (await morning(1)).orgs, [ORG]);
    const d3 = await card();
    is("§5 Faye's now agrees, Gil's is new, the refund and the roof gift are still open", [d3.qboOnly.map(r => [r.name, r.cents]).sort(), d3.stewardOnly.map(r => [r.name, r.cents])], [[["Cara Lin", -4000], ["Gil Reyes", 1800]], [["Cara Lin", 4500]]]);
    const again = (await rowsOf(d3, "agree")).map(r => r.name);
    ok("§5 yesterday's settled gifts are not counted a second time", !again.some(n => /^(Ben|Hana|Ivo|Jo) /.test(n)) && again.some(n => /^Faye/.test(n)), again);

    // Half of Ben's two-part deposit is edited, long agreed: the pair is judged again together, at today's amounts.
    const half = state.companies[A].Deposit.concat(state.companies[A].SalesReceipt).filter(t => JSON.stringify(t).includes("Ben Hollis"))[0], was = half.TotalAmt, at = half.MetaData;
    const edit = d => { half.TotalAmt = d; half.Line[0].Amount = d; half.MetaData = { LastUpdatedTime: new Date(testNow()).toISOString() }; };
    edit(was); await api("POST", "/qbo/morning/run", tok, {});
    is("§5 a note added to half a split deposit: still one gift in both", [(await rowsOf(await card(), "agree")).filter(r => /^Ben/.test(r.name)).map(r => Number(r.amount)), (await card()).qboOnly.some(r => /^Ben/.test(r.name))], [[500], false]);
    edit(was + 10); await api("POST", "/qbo/morning/run", tok, {});
    const ben = await card();
    is("§5 …its amount changed: both sides show it", [BG.total(ben.qboOnly.filter(r => /^Ben/.test(r.name))), BG.total(ben.stewardOnly.filter(r => /^Ben/.test(r.name)))], [51000, 50000]);
    ok("§5 …and it can't be recorded as a new gift", !ben.qboOnly.some(r => /^Ben/.test(r.name) && r.recordable), ben.qboOnly);
    edit(was); await api("POST", "/qbo/morning/run", tok, {});

    console.log("\n§5b what Steward sent besides gifts: a refund, and a deposit with its fee (QBO-2)");
    const check = async () => { await api("POST", "/qbo/morning/run", tok, {}); return card(); };
    const refundsIn = async d => [d.stewardOnly, await rowsOf(d, "agree"), d.qboOnly].map(l => l.filter(r => r.name === "Ed Park" && (r.cents === undefined ? Math.round(Number(r.amount) * 100) : r.cents) < 0).map(r => (r.cents === undefined ? Math.round(Number(r.amount) * 100) : r.cents)));
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,refund_of,created_by,created_by_name) VALUES ('g_bk_edback',$1,'d_bk_ed',-20.25,$2,'refund','fnd_bk_camp','g_bk_ed','system:test','books1 suite')", [ORG, day(0)]);
    is("§5b a refund of a sent gift, not in QuickBooks yet, is one Steward has alone", await refundsIn(await check()), [[-2025], [], []]);
    const l5 = (await api("POST", "/qbo/sync/preview", tok, { all: true })).body, w5 = state.writes.filter(w => w.kind === "refundreceipt").length;
    await api("POST", "/qbo/sync", tok, { shown: l5.shown.filter(x => /^refund:/.test(x.id)) });
    const made = state.companies[A].RefundReceipt.find(t => /via Steward$/.test(t.PrivateNote || "")) || { Line: [{}] };
    is("§5b Sync sends it as one refund receipt, and the card moves it to Agree", [state.writes.filter(w => w.kind === "refundreceipt").length - w5, await refundsIn(await card())], [1, [[], [-2025], []]]);
    is("§5b the next check finds it by its own id", await refundsIn(await check()), [[], [-2025], []]);
    const size = d => { made.Line[0].Amount = d; made.MetaData = { LastUpdatedTime: new Date(testNow()).toISOString() }; };
    writesAfterSync = state.writes.length;
    size(25); is("§5b changed in QuickBooks, it is a difference", await refundsIn(await check()), [[], [], [-2500]]);
    size(20.25); is("§5b put back, it agrees", await refundsIn(await check()), [[], [-2025], []]);
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,deposited_on,deposit_ref,processor_fee_amount,created_by,created_by_name) VALUES ('g_bk_fee',$1,'d_bk_jo',200,$2,'online','fnd_bk_gen','card',$2,'po_bk2',6.4,'system:test','books1 suite')", [ORG, day(-1)]);
    await q(`INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,realm_id,status,txn_type,qbo_id,amount_cents,gift_cents,fee_cents,bank_cents,synced_at,created_by,created_by_name)
      VALUES ('gbs_bk_fee',$1,'g_bk_fee','quickbooks',$2,'synced','Deposit','950',20000,20000,640,19360,NOW(),'system:test','books1 suite')`, [ORG, A]);
    const dep = C.deposit(A, "950", day(-1), 200, null), fee = d => { dep.Line[1] = { Id: "2", Amount: -d, DetailType: "DepositLineDetail", DepositLineDetail: { AccountRef: { value: "60" } } }; dep.MetaData = { LastUpdatedTime: new Date(testNow()).toISOString() }; };
    const inDep = async () => { const d = await check(); return [(await rowsOf(d, "agree")), d.qboOnly].map(l => l.map(r => (r.cents === undefined ? Math.round(Number(r.amount) * 100) : r.cents)).filter(c => [20000, -640, -900].includes(c)).sort()); };
    fee(6.4); is("§5b a sent deposit agrees with its fee, and adds up to what reached the bank", await inDep(), [[-640, 20000], []]);
    fee(9); is("§5b its fee changed in QuickBooks: the deposit no longer adds up, and says so", await inDep(), [[20000], [-900]]);
    fee(6.4); await q("UPDATE gifts SET amount=150 WHERE id='g_bk_fee'");
    await q("INSERT INTO gift_refund_facts (id,org_id,gift_id,cents,refunded_on,source,created_by) VALUES ('grf_bk',$1,'g_bk_fee',5000,$2,'stripe_refund','system:test')", [ORG, "2020-01-01"]);
    is("§5b Stripe took part of that gift back since: what was sent still agrees", await inDep(), [[-640, 20000], []]);
    // FIX-314: a card gift already sent by itself is then put on its Stripe payout. That is no new difference on either side.
    const open5 = d => [d.qboOnly, d.stewardOnly].map(l => l.map(r => [r.name, r.cents]).sort()), tap = async d => (await rowsOf(d, "agree")).filter(r => Number(r.amount) === 64).length;
    const was5 = open5(await card());
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,stripe_payment_id,processor_fee_amount,created_by,created_by_name) VALUES ('g_bk_tap',$1,'d_bk_gil',64,$2,'online','fnd_bk_gen','card','pi_bk_tap',2.16,'system:test','books1 suite')", [ORG, day(-2)]);
    await sent("tap", "960", 6400); C.receipt(A, "960", day(-2), 7, 64);
    const c5 = await check(), had5 = [open5(c5), await tap(c5)];
    await require("../server/donors/refundFacts").markPaidOut(ORG, new Map([["pi_bk_tap", { ref: "po_bk_tap", day: day(-1) }]]));
    is("§5b a card gift sent on its own receipt agrees, and putting it on its payout afterwards adds no difference on either side", [...had5, open5(await check())], [was5, 1, was5]);
    Object.assign(d3, await card());

    console.log("\n§6 disconnect, another company, the same company");
    const pendingIds = async () => ((await api("GET", "/qbo/pending", tok)).body.rows || []).map(g => g.giftId).sort();
    const waiting = await pendingIds();
    is("§6 disconnect", (await api("POST", "/oauth/intuit/disconnect", tok, {})).status, 200);
    const off = await card(), had = (await checks()).length;
    is("§6 the check has stopped, and the card says so", [off.state, /has stopped/.test(off.sentence), off.figures === undefined, (await morning(2)).orgs, (await checks()).length], ["disconnected", true, true, [], had]);
    C.receipt(B, "901", day(-1), 7, 11, old); C.receipt(B, "907", day(-1), 5, 22, old);   // another company reuses the same ids
    const cB = await connect(B);
    is("§6 FIX-74: another company is a reconnect, never a second first", [cB.body.moment?.first, cB.body.moment?.title], [false, "QuickBooks reconnected."]);
    const b0 = await card();
    is("§6 another company has no mapping, no check and no figure of the first one's", [b0.state, b0.figures === undefined], ["needs_accounts", true]);
    await api("PUT", "/qbo/mapping", tok, map);
    const bPending = await pendingIds();
    ok("§6 its sent list is empty: gifts sent to the first company wait for this one", ["g_bk_ada", "g_bk_ed", "g_bk_faye"].every(id => bPending.includes(id)), bPending);
    is("§6 its first check runs", (await morning()).orgs, [ORG]);
    const b1 = await card();
    is("§6 entries with the old company's ids are judged on their own", [b1.figures.agree.cents, b1.qboOnly.map(r => [r.name, r.cents]).sort()], [0, [["Ed Park", 2200], ["Gil Reyes", 1100]]]);
    ok("§6 no row claims Steward sent them", !JSON.stringify(b1).includes("Steward sent this"), b1.qboOnly);
    await api("POST", "/oauth/intuit/disconnect", tok, {}); const cA = await connect(A);
    is("§6 FIX-74: disconnected and connected again is a reconnect; the first stays one stored row",
      [cA.body.moment?.first, (await q("SELECT COUNT(*)::int AS n FROM connection_firsts WHERE org_id=$1 AND tool='quickbooks'", [ORG]))[0].n], [false, 1]);
    const a2 = await card();
    is("§6 the first company again: its accounts, its last check, and the same gifts waiting", [a2.state, cents(a2), await pendingIds()], ["ok", cents(d3), waiting]);

    console.log("\n§7 an expired sign-in");
    state.deny = true;
    const [held] = await q("SELECT mapping FROM bookkeeping_connections WHERE org_id=$1 AND status <> 'disconnected'", [ORG]);
    const run = await api("POST", "/qbo/morning/run", tok, {}), dead = await card();
    is("§7 one line and a way to reconnect, with no figure", [run.body.ok, dead.state, dead.fix, /signing in again/.test(dead.sentence), dead.figures === undefined], [false, "failed", "reconnect", true, true]);
    // FIX-93 item 6: Connections (and Home and Finance, which draw its flow) read the same answer, over "nothing has moved yet".
    const conns = async () => { const b = (await api("GET", "/connections", tok)).body; return { b, c: b.cards.find(x => x.provider === "quickbooks") }; };
    const { b: cb, c: qc } = await conns();
    is("§7 the QuickBooks card says it needs signing in again, with Reconnect, and is counted as needing her",
      [qc.badge.words, qc.shape.label, qc.flow.state, qc.flow.step.label, dead.sentence.startsWith(qc.flow.sentence.split(/(?<=again\.)/)[0]), cb.header.ids.needs_you.includes(qc.id), /QuickBooks/.test(cb.flowSentence || "")],
      ["Needs signing in again", "Needs signing in again", "needs_you", "Reconnect", true, true, true]);
    // With no accounts chosen yet the sign-in still comes first: choosing them reads QuickBooks.
    await q("UPDATE bookkeeping_connections SET mapping = NULL WHERE org_id=$1 AND status <> 'disconnected'", [ORG]);
    const bare = await card();
    is("§7 and with no accounts chosen, Finance still says it needs signing in again", [bare.state, bare.fix, /signing in again/.test(bare.sentence)], ["failed", "reconnect", true]);
    await q("UPDATE bookkeeping_connections SET mapping = $2 WHERE org_id=$1 AND status <> 'disconnected'", [ORG, held.mapping]);
    state.deny = false;
    await connect(A);
    const fresh = await card();
    is("§7 signed in again: the card stops asking for it", [fresh.state, fresh.fix === undefined, /connected again/.test(fresh.sentence)], ["waiting", true, true]);
    const { c: qc2 } = await conns();
    ok("§7 and so does the card", !/signing in again/i.test(JSON.stringify([qc2.badge, qc2.shape.label, qc2.flow])) && qc2.flow.step?.label !== "Reconnect", qc2);
    const back = await api("POST", "/qbo/morning/run", tok, {});
    is("§7 signed in again, Check now works and says what it looked at", [back.body.ok, (await card()).state], [true, "ok"]);
    is("§8 no check, card, record or reconnect wrote anything to QuickBooks", state.writes.length, writesAfterSync);
    is("no request number was sent to one company twice", state.numbers.repeated, []);
  } catch (e) { ok("the suite ran to the end", false, e.stack); }
  finally { await wipe().catch(() => {}); child.kill(); C.stop(); await closeDb(); await require("../db").pool?.end?.().catch(() => {}); }
  summary();
})();
