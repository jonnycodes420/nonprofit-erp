// tests/fix130-gift-words.test.js · FIX-130. A GIFT SAYS WHAT IT IS: THANKED, AND HOW IT WAS PAID.
//
// The one new test, and what it protects is donor trust and the gift path.
//   §1 Home's Recent gifts says Thanked, Receipted or To thank by the one rule, and agrees with the Thank-yous count.
//   §2 a way of paying decides the gift's type, at every door a gift is saved or edited.
//   §3 no total, deposit or books line moves because of it.
//   §4 a check or a card paying an installment keeps the installment's thank-you when its follow-up was interrupted.
//   §5 the repair of gifts already saved: lists by default, never touches a pledge payment or a refund.
//
// Red on main: §1 every row reads "To thank" with no method; §2 every method but Card saves "cash", and an edit or a
// file import misses Card too; §4 the card; §5 the script knows cards only.
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");
const { api, q, ok } = require("./helpers");
const { freshOrg, person, run, cents } = require("./fleet/lib/org");
const { dayOffset } = require("./clock");

const ORG = "org_fleet_fix130", ORG2 = "org_fleet_fix130b";
const ROOT = path.join(__dirname, "..");
const typeOf = async id => ((await q("SELECT type FROM gifts WHERE id=$1", [id]))[0] || {}).type;

run(async () => {
  const tok = await freshOrg(ORG, "FIX-130 gift words (test)");
  const save = async (t, donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, t, { secondGift: true, ...body });
    const g = r.body && (r.body.gift || r.body);
    if (!g || !g.id) throw new Error("gift not saved: " + JSON.stringify(r.body).slice(0, 200));
    return g.id;
  };

  // §1 ─ Home
  const yesterday = dayOffset(-1), who = {}, g = {};
  for (const [k, name] of [["thanked", "Odalys Fenwick"], ["waiting", "Tobias Renn"], ["receipted", "Marisol Quade"], ["aside", "Ingram Voss"],
    ["refunded", "Petra Lindqvist"], ["monthly", "Caspian Rook"], ["offline", "Bettany Marsh"], ["nomethod", "Hollis Grange"], ["erased", "Wendeline Ash"]]) {
    who[k] = await person(tok, name);
    g[k] = await save(tok, who[k], { amount: 40, date: yesterday, ...(k === "nomethod" ? {} : { paymentMethod: k === "waiting" ? "ach" : "Check" }) });
  }
  await q("UPDATE gifts SET thanked_at=NOW() WHERE id=$1", [g.thanked]);
  await q("INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot) VALUES ('rc_fix130',$1,$2,$3,'gift',2026,'F130-1',40,40,'{}')", [ORG, who.receipted, g.receipted]);
  await q("UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=NOW() WHERE id=$1", [g.receipted]);
  await q("UPDATE thank_you_drafts SET skipped_at=NOW() WHERE gift_id=$1", [g.aside]);
  const rf = await api("POST", `/gifts/${g.refunded}/refund`, tok, { amount: 40, date: yesterday, reason: "Sent twice" });
  ok("§1 (setup) the gift is refunded in full", rf.status < 300, rf.body);
  await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ('rs_fix130',$1,$2,'sub_fix130',40,'month','active')", [ORG, who.monthly]);
  await q("UPDATE gifts SET recurring_subscription_id='rs_fix130' WHERE id=$1", [g.monthly]);
  await q("UPDATE gifts SET offline_plan_id='op_fix130' WHERE id=$1", [g.offline]);
  await q("UPDATE donors SET created_at = NOW() - INTERVAL '60 days' WHERE id=$1", [who.thanked]);   // the day this org started with Steward
  await q("UPDATE donors SET erased_at=NOW(), deleted_at=NOW() WHERE id=$1", [who.erased]);
  const cards = (await api("GET", "/home/cards", tok)).body || {};
  const rows = (cards.recentGifts && cards.recentGifts.rows) || [], at = k => rows.find(r => r.id === g[k]) || {};
  ok("§1 a thanked gift says Thanked", at("thanked").status === "Thanked", at("thanked"));
  ok("§1 a gift nobody thanked says To thank", at("waiting").status === "To thank", at("waiting"));
  ok("§1 a gift with only a receipt says Receipted", at("receipted").status === "Receipted", at("receipted"));
  ok("§1 a gift whose draft was set aside still waits: To thank", at("aside").status === "To thank", at("aside"));
  ok("§1 a gift refunded in full never says To thank or Thanked", !at("refunded").status, at("refunded"));
  ok("§1 an erased person's gift has no status", !at("erased").status, at("erased"));
  ok("§1 how it was paid, by its one name", at("thanked").how === "Check" && at("waiting").how === "Bank transfer (ACH)", [at("thanked").how, at("waiting").how]);
  ok("§1 no method, none shown", at("nomethod").id && at("nomethod").how === null, at("nomethod"));
  ok("§1 a card plan's and an offline plan's gift say Monthly", at("monthly").how === "Monthly" && at("offline").how === "Monthly", [at("monthly").how, at("offline").how]);
  const count = cards.thankYous && cards.thankYous.n, said = rows.filter(r => r.status === "To thank" || r.status === "Receipted");
  const listed = new Set(((cards.thankYous && cards.thankYous.rows) || []).map(r => r.id));
  ok("§1 the gifts not yet thanked are the ones Thank-yous counts, one for one", count === 6 && said.length === count && said.every(r => listed.has(r.id)), { count, said: said.map(r => [r.name, r.status]) });

  const FIG = require("../server/figures"), real = FIG.figure, err = console.error;
  FIG.figure = async () => ({ rows: [{ id: "g_x", donorId: "d_x", name: "Odalys Fenwick", date: yesterday, amount: 40 }], totalRows: 1, value: 40 });
  let logged = ""; console.error = (...a) => { logged += a.join(" "); };
  const blind = await require("../server/reports/homeCards").recentGifts(async () => { throw new Error("column does not exist"); }, ORG, dayOffset(0), dayOffset(-60)).finally(() => { FIG.figure = real; console.error = err; });
  ok("§1 when Steward can't read the status it says none, and logs why", blind.rows.length === 1 && blind.rows[0].status === null && /column does not exist/.test(logged), blind.rows);

  // §2 ─ type, at every door
  const t2 = await freshOrg(ORG2, "FIX-130 methods (test)");
  const d = await person(t2, "Rosalind Pembrook"), made = {};
  const TABLE = [["Check", "check"], ["Card", "card"], ["Bank transfer (ACH)", "ach"], ["ACH", "ach"], ["Wire", "wire"], ["DAF", "daf"], ["Online", "online"],
    ["Cash", "cash"], ["Other", "cash"], [undefined, "cash"], ["Stock", "cash"]];
  const got = [];
  for (const [i, [m, want]] of TABLE.entries()) {
    const id = made[m || "none"] = await save(t2, d, { amount: 11 + i, date: dayOffset(-2), type: "cash", ...(m ? { paymentMethod: m } : {}) });
    got.push([m || "none", await typeOf(id), want]);
  }
  ok("§2 a new gift's type is the way it was paid", got.every(x => x[1] === x[2]), got.filter(x => x[1] !== x[2]));
  for (const type of ["in_kind", "stock", "matching", "auction", "one-time", "recurring", "other", "Heirloom quilt"]) {
    const id = await save(t2, d, { amount: 60 + type.length, date: dayOffset(-3), type, paymentMethod: "Check", ...(type === "in_kind" ? { property_description: "Six folding tables" } : {}) });
    ok(`§2 a type that is not a way of paying is kept: ${type}`, (await typeOf(id)) === type, await typeOf(id));
    if (type === "in_kind") {
      await api("PUT", `/gifts/${id}`, t2, { payment_method: "Card" });
      ok("§2 and an edit of its method keeps it", (await typeOf(id)) === "in_kind", await typeOf(id));
    }
  }
  const edit = async (id, body) => { const r = await api("PUT", `/gifts/${id}`, t2, body); return [r.status, await typeOf(id)]; };
  const life = async () => cents((await q("SELECT total_giving FROM donors WHERE id=$1", [d]))[0].total_giving), life0 = await life();
  const a = await edit(made.Cash, { type: "cash", payment_method: "Check" }), b = await edit(made.Check, { type: "check", payment_method: "Card" });
  ok("§2 an edit from Cash to Check makes it a check", a[0] === 200 && a[1] === "check", a);
  ok("§2 an edit from Check to Card makes it a card gift", b[0] === 200 && b[1] === "card", b);
  ok("§2 and Lifetime doesn't change", (await life()) === life0);

  // the gift form: Type follows Method, and Type and Method never name two ways of paying (client/src/lib/giftForm.js, plain JS)
  const F = await import("../client/src/lib/giftForm.js"), cash = { type: "cash", payment_method: "" }, chk = F.withMethod && F.withMethod(cash, "Check");
  ok("§2 in the form, picking Check moves Type to Check, and Not set moves it back", !!chk && chk.type === "check" && F.withMethod(chk, "").type === "cash", chk);
  ok("§2 in the form, a stock gift stays a stock gift", !!F.withMethod && F.withMethod({ type: "stock", payment_method: "" }, "Check").type === "stock");
  ok("§2 in the form, picking Type Cash on a check moves Method too", !!F.withType && F.withType(chk, "cash").payment_method === "Cash" && F.withType(chk, "in_kind").payment_method === "Check");

  // file imports: the combined file, the gift history file and the one reader, each with an old gift and one from this week
  const words = [["Check", "check"], ["Credit Card", "card"], ["ACH", "ach"]], old = dayOffset(-400), recent = dayOffset(-2);
  const typesOf = async imp => (await q("SELECT payment_method AS m, type, LEFT(date,10) AS day FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG2, imp]));
  const right = list => list.length === 6 && list.every(r => words.some(([m, t]) => (String(r.m).toLowerCase().includes(m.toLowerCase().replace("credit ", ""))) && r.type === t));
  const both = f => words.flatMap(([m], i) => [f(m, old, 500 + i), f(m, recent, 700 + i)]);
  const c = await api("POST", "/donors/import-combined", t2, { importId: "imp_fix130comb01", donors: [{ name: "Leopold Crane", email: "leopold@fix130.invalid" }],
    gifts: both((paymentMethod, date, amount) => ({ donorIndex: 0, amount, date, type: "cash", paymentMethod })) });
  const cl = await typesOf("imp_fix130comb01");
  ok("§2 a file of people and gifts: each gift's type matches its method, old and recent", c.status < 300 && right(cl), cl);
  const h = await api("POST", "/gifts/import-history", t2, { importId: "imp_fix130hist01", gifts: both((paymentMethod, date, amount) => ({ donorId: d, amount: amount + 50, date, type: "cash", paymentMethod })) });
  const hl = await typesOf("imp_fix130hist01");
  ok("§2 a gift history file: the same", h.status < 300 && right(hl), hl);
  const grid = [["Name", "Email", "Gift Date", "Gift Amount", "Payment Method"], ...both((m, date, amount) => ["Isolde Barrow", "isolde@fix130.invalid", date, String(amount + 100), m])];
  const s = await api("POST", "/sheet-import/commit", t2, { fileName: "fix130.csv", sheets: [{ name: "Gifts", grid }], answers: {}, previewOrgId: ORG2 });
  const sl = await typesOf(s.body && s.body.importId);
  ok("§2 the one reader's file: the same", s.status < 300 && right(sl), { status: s.status, rows: sl, said: sl.length ? undefined : s.body });

  // her file's own spelling, taught once: the type follows the method as it is stored, not as the file spells it
  const taught = await api("POST", "/import/value-mappings", t2, { mappings: [{ field: "paymentMethod", raw: "CK", value: "Check" }] });
  if (taught.status >= 300) await q("INSERT INTO import_value_mappings (id,org_id,field,raw_norm,raw,value,created_by) VALUES ('ivm_fix130',$1,'paymentMethod','ck','CK','Check','system:test')", [ORG2]);
  const ck = f => [f(old, 811), f(recent, 812)];
  await api("POST", "/gifts/import-history", t2, { importId: "imp_fix130hist02", gifts: ck((date, amount) => ({ donorId: d, amount, date, type: "cash", paymentMethod: "CK" })) });
  await api("POST", "/donors/import-combined", t2, { importId: "imp_fix130comb02", donors: [{ name: "Lionel Shaw", email: "lionel@fix130.invalid" }], gifts: ck((date, amount) => ({ donorIndex: 0, amount: amount + 10, date, type: "cash", paymentMethod: "CK" })) });
  for (const imp of ["imp_fix130hist02", "imp_fix130comb02"]) {
    const l = await typesOf(imp);
    ok(`§2 a spelling she taught Steward (CK) is a check, old and recent: ${imp.slice(10, 14)}`, l.length === 2 && l.every(r => r.m === "Check" && r.type === "check"), l);
  }

  // an older check, thanked or saved untouched: its type is put right, and the timeline never says she changed it
  const lines = async id => (await q("SELECT metadata->'changed' AS c FROM interactions WHERE org_id=$1 AND metadata->>'via'='gift_edit' AND metadata->>'gift_id'=$2 ORDER BY created_at, id", [ORG2, id])).map(r => r.c);
  const was = await save(t2, d, { amount: 52, date: dayOffset(-6), paymentMethod: "Check" });
  await q("UPDATE gifts SET type='cash' WHERE id=$1", [was]);
  await edit(was, { type: "check", payment_method: "Check" });
  ok("§2 a Save that only put an old type right writes no edit line", (await typeOf(was)) === "check" && (await lines(was)).length === 0, await lines(was));
  await q("UPDATE gifts SET type='cash' WHERE id=$1", [was]);
  await edit(was, { thanked: true });
  ok("§2 thanking an older check says thanked changed, not its type", JSON.stringify(await lines(was)) === '[["thanked"]]', await lines(was));
  await edit(was, { type: "in_kind", property_description: "Six folding tables" });
  await edit(was, { type: "cash", payment_method: "Card" });
  const said2 = await lines(was);
  ok("§2 and an edit she made to the type is still said", said2.length === 3 && said2[1].includes("type") && said2[2].includes("type") && said2[2].includes("method"), said2);

  // §3 ─ the money: with the rule's types, and with every one of them "cash" as before
  const two = [made.Cash, await save(t2, d, { amount: 45, date: dayOffset(-1), paymentMethod: "Check" })], sum = (await q("SELECT SUM(ROUND(amount*100))::int AS c FROM gifts WHERE id = ANY($1)", [two]))[0].c;
  const dep = await api("POST", "/finance/deposits/record", t2, { giftIds: two, cents: sum, depositedOn: dayOffset(0) });
  ok("§3 (setup) two of them are on a deposit", dep.status === 201 && dep.body.cents === sum, dep.body);
  const money = async () => {
    const out = {};
    for (const p of ["/finance/overview", "/finance/summary", "/finance/deposits", "/finance/deposits/open", "/finance/funds", "/finance/transactions", `/donors/${d}`]) {
      const r = await api("GET", p, t2);
      const strip = v => (Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "type" && !/(_at|At|asOf|ms)$/.test(k)).map(([k, x]) => [k, strip(x)])) : v);
      out[p] = { status: r.status, body: JSON.stringify(strip(r.body)) };
    }
    const DEP = require("../server/finance/depositsFile");
    out.kept = JSON.stringify((await q("SELECT id, type FROM gifts WHERE org_id=$1 ORDER BY id", [ORG2])).filter(x => !DEP.isNonCash(x)).map(x => x.id));
    out.books = JSON.stringify(await q("SELECT gift_id, amount, account_id, fund_id FROM fin_transactions WHERE org_id=$1 ORDER BY id", [ORG2]));
    return out;
  };
  const withRule = await money();
  const kept = await q("SELECT id, type FROM gifts WHERE org_id=$1 AND type IN ('check','card','ach','wire','daf','online')", [ORG2]);
  await q("UPDATE gifts SET type='cash' WHERE id = ANY($1)", [kept.map(x => x.id)]);
  const before = await money();
  const moved = Object.keys(before).filter(k => (before[k].body || before[k]) !== (withRule[k].body || withRule[k]));
  ok("§3 totals, deposits and books lines are the same with the rule and without it", kept.length > 20 && moved.length === 0 && Object.values(before).every(x => !x.status || x.status === 200), { kept: kept.length, moved, status: Object.entries(before).map(([k, x]) => [k, x.status]) });

  // §5 ─ the repair, on the rows just put back to "cash"
  const p5 = await person(t2, "Anselm Thorne");
  const five = await save(t2, p5, { amount: 31, date: dayOffset(-5), paymentMethod: "Check" });
  await api("POST", `/gifts/${five}/refund`, t2, { amount: 5, date: dayOffset(-4), reason: "Overpaid" });
  const [pl] = await q("INSERT INTO pledges (id,org_id,donor_id,amount,status) VALUES ('pl_fix130r',$1,$2,90,'open') RETURNING id", [ORG2, p5]);
  const paid = await save(t2, p5, { amount: 32, date: dayOffset(-5), paymentMethod: "Check" });
  await q("UPDATE gifts SET type='cash' WHERE id = ANY($1)", [[five, paid]]);
  await q("UPDATE gifts SET pledge_id=$1 WHERE id=$2", [pl.id, paid]);
  const script = args => execFileSync(process.execPath, [path.join(ROOT, "scripts/ops/money3-card-type-repair.js"), "--org", ORG2, ...args], { encoding: "utf8", env: process.env });
  const dry = script([]);
  ok("§5 it lists by organization with counts, and names nobody", new RegExp(`${ORG2}: \\d+`).test(dry) && !/Pembrook|Crane|Barrow|Thorne/.test(dry), dry);
  ok("§5 and changes nothing without --apply", (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE id = ANY($1) AND type='cash'", [kept.map(x => x.id)]))[0].n === kept.length);
  const said5 = script(["--apply"]);
  const now = new Map((await q("SELECT id, type FROM gifts WHERE org_id=$1", [ORG2])).map(x => [x.id, x.type]));
  ok("§5 with --apply every one has the type the rule gives it", kept.every(x => now.get(x.id) === x.type), { said5, wrong: kept.filter(x => now.get(x.id) !== x.type).slice(0, 5) });
  const SIGN = require("../server/imports/migrations/signed"), move = (type, cents = 5000) => ({ runs: [{ id: "imp" }], reports: [], signatures: [],
    ledger: { gifts: [{ id: "a", import_id: "imp", cents, day: "2025-03-01", fund_id: null, donor_id: "d", type, payment_method: "Check", live: true, full_refund: false }] } });
  const sig = { gift_state: SIGN.stateText(SIGN.giftState(move("cash"))), state_key: SIGN.stateKey(move("cash")) };
  ok("§5 a signed migration still reads as signed once its checks are typed Check, and an amount changed since still shows",
    !SIGN.anyChange(SIGN.changedSince(sig, move("check"))) && SIGN.readsAsSignedBefore({ ...move("check"), signatures: [sig] })
    && SIGN.changedSince(sig, move("check", 6000)).edited.length === 1 && SIGN.changedSince(sig, move("in_kind")).edited.length === 1);
  ok("§5 a gift on a pledge and a gift with a refund are left alone", now.get(five) === "cash" && now.get(paid) === "cash", [now.get(five), now.get(paid)]);
  ok("§5 a second run finds nothing", /none/.test(script([])));

  // §4 ─ an installment paid by check or card, its follow-up interrupted
  const OUTBOX = require("../server/shared/outbox"), DB = require("../db");
  require("../server/outreach/handlers/thankYouDraft");
  const { giftFacts } = require("../server/outreach/handlers/giftFacts");
  let asked = null;
  OUTBOX.configure({ query: DB.query, orgToday: () => dayOffset(0), orgTz: async () => ({ timezone: "America/New_York" }), queueThankYouDraft: async (org, o) => { asked = o; } });
  for (const method of ["Check", "Card"]) {
    const p = await person(t2, `Quillon ${method}er`), pid = `pl_fix130_${method}`;
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,status) VALUES ($1,$2,$3,100,'open')", [pid, ORG2, p]);
    await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,50),($5,$2,$3,2,$6,50)", [pid + "1", ORG2, pid, dayOffset(-1), pid + "2", dayOffset(60)]);
    const id = await save(t2, p, { amount: 50, date: dayOffset(0), pledgeId: pid, paymentMethod: method });
    ok(`§4 the ${method.toLowerCase()} pays the installment and keeps its own type`, (await typeOf(id)) === method.toLowerCase()
      && (await q("SELECT 1 FROM pledge_installments WHERE paid_gift_id=$1", [id])).length === 1, await typeOf(id));
    const [ev] = await q("UPDATE events_outbox SET ready=false WHERE org_id=$1 AND payload->>'giftId'=$2 RETURNING id", [ORG2, id]);
    asked = null;
    await OUTBOX.runNow(ev.id, "thankYouDraft");
    ok(`§4 interrupted, a ${method.toLowerCase()} installment still gets the installment thank-you`, !!asked && asked.type === "pledge payment", asked);
    const f = await giftFacts({ giftId: id, donorId: p, orgId: ORG2, ready: false }, { query: DB.query });
    ok("§4 and its journeys and sequences are told it paid an installment", !!f && f.appliedInstallment === true, f);
  }
  const plain = await save(t2, d, { amount: 77, date: dayOffset(0), paymentMethod: "Check" });
  const [ev] = await q("UPDATE events_outbox SET ready=false WHERE org_id=$1 AND payload->>'giftId'=$2 RETURNING id", [ORG2, plain]);
  asked = null;
  await OUTBOX.runNow(ev.id, "thankYouDraft");
  ok("§4 a check that paid no installment is thanked as a gift", !!asked && asked.type === "check", asked);
});
