// tests/lib/importedGiftChecks.js · FIX-260, FIX-268, FIX-269. AN IMPORTED GIFT, CHECKED AGAINST WHAT WAS SAVED.
//
// Three parts, each run by the suite that guards its subject. Made-up people, an organization for each case, and the
// import screen's own calls (understand, commit, the job, Undo, the answer to "Same gift?").
//   pledges(t)   tests/pledges3.test.js            a file's gift and the open pledge it pays, by every way in
//   credits(t)   tests/build103-soft-credit.test.js   a credit for a match is never money, and a doubtful row is asked about
//   waiting(t)   tests/fix138-import-receipt.test.js  a gift that waits says so, and "Nothing new" only when it's true
// Dates are days back from the organization's own day, so nothing here turns red with the calendar.
"use strict";
const bcrypt = require("bcryptjs");
const H = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { undoAndWait } = require("./undoWait");
const { CREDIT_TYPES, NOT_CREDIT } = require("../../server/money/creditTypes");
const { q, api, ok } = H;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ago = n => dayOffset(-n);

function same(label, got, want) { ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want }); }

// One organization and the things a person does in it.
async function kit(tag, { tz = "America/New_York", role = "admin" } = {}) {
  const id = `org_imgift_${tag}`, email = `${id}@test.local`;
  await wipe(id);
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Larkfield Community Kitchen',$2,1,'active','team',$3)", [id, id.replace(/_/g, "-"), tz]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Test',$5)", ["u_" + id, id, email, bcrypt.hashSync("loadtest1234", 4), role]);
  const tok = await H.login(email, "loadtest1234"), R = await import("../../shared/sheetRead.js");
  const settle = async () => { await H.drainQueue({ orgId: id }).catch(() => null); };
  const x = { id, tok, last: null, settle, R,
    person: async (name, mail) => { const d = `d_${id}_${name.replace(/\W/g, "")}`; await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test') ON CONFLICT (id) DO NOTHING", [d, id, name, mail]); return d; },
    ann: () => x.person("Ann Lark", "ann@example.test"),
    typed: async (amount, back, more = {}) => { const r = await api("POST", `/donors/${await x.ann()}/gifts`, tok, { amount, date: ago(back), type: "cash", ...more }); if (r.status !== 201) throw new Error(r.text); await settle(); return r.body; },
    // amounts: one for each part, `due` days back and then every 30 days. `made`: the day the pledge was typed.
    pledge: async (amounts, made, due) => {
      const parts = [].concat(amounts), r = await api("POST", `/donors/${await x.ann()}/pledges`, tok, { amount: parts.reduce((a, b) => a + b, 0), dueDate: ago(due),
        ...(parts.length > 1 ? { installments: parts.map((a, i) => ({ amount: a, dueDate: ago(due - i * 30) })) } : {}) });
      if (r.status !== 201) throw new Error(r.text);
      await q("UPDATE pledges SET created_at = NOW() - ($2 || ' days')::interval WHERE id=$1", [r.body.id, String(made)]);
      return r.body.id;
    },
    body: (rows, answers = {}, more = {}) => ({ fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: rows.map(r => r.map(String)) }], answers: { ...answers, ...(x.last ? { importAgain: x.last } : {}) }, ...more }),
    read: async (rows, answers, more) => (await api("POST", "/sheet-import/understand", tok, x.body(rows, answers, more))).body,
    // The import screen: the preview, then Import. → { u, result, status, error }. It waits for the end, which on a slow machine
    // takes 5,201 rows more than half a minute: these checks hold what is saved, not how fast.
    sheet: async (rows, answers, more) => {
      const body = x.body(rows, answers, more), u = (await api("POST", "/sheet-import/understand", tok, body)).body;
      const c = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
      let j = c.body;
      if (c.status === 202) { for (let i = 0; i < 1200; i++) { j = (await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, tok)).body; if (j.status !== "running") break; await sleep(100); } if (j.status === "done") x.last = c.body.importId; }
      await settle();
      return { u, status: j.status || c.status, error: j.error, result: j.result || {} };
    },
    // A workbook's People and Gifts sheets, as its last screen sends them.
    book: async (gifts, more = {}) => {
      const importId = `imp_${id}_${Math.random().toString(36).slice(2, 12)}`; x.last = importId;
      const r = await api("POST", "/donors/import-combined", tok, { importId, identityResolved: true, donors: [{ name: "Ann Lark", email: "ann@example.test" }], gifts: gifts.map(([back, amount]) => ({ donorIndex: 0, amount, date: ago(back) })), ...more });
      if (r.status !== 200 && r.status !== 202) throw new Error(r.text);
      for (let i = 0; i < 100; i++) { await settle(); const [w] = await q("SELECT finished_at FROM import_recent_jobs WHERE import_id=$1", [importId]); if (!w || w.finished_at) break; await sleep(100); }
      await settle();
      return r.body;
    },
    // What the workbook's last screen is told of those gifts and the open pledges, before Import.
    dry: async gifts => (await api("POST", "/donors/import-combined", tok, { dryRun: true, pledgePays: true, identityResolved: true, donors: [{ name: "Ann Lark", email: "ann@example.test" }], gifts: gifts.map(([back, amount, type]) => ({ donorIndex: 0, amount, date: ago(back), ...(type ? { type } : {}) })) })).body.pledgePays,
    // Which gift paid which pledge: [[the pledge's amount, the gift's day]]
    paidBy: async () => (await q("SELECT p.amount::float AS a, LEFT(g.date::text, 10) AS d FROM pledge_installments i JOIN pledges p ON p.id=i.pledge_id JOIN gifts g ON g.id=i.paid_gift_id WHERE i.org_id=$1 ORDER BY 1, 2", [id])).map(r => [r.a, r.d]),
    undo: async () => { const asked = (await api("GET", `/imports/${x.last}/undo-preview`, tok)).body, r = await undoAndWait(H.BASE, tok, x.last); await settle(); x.last = null; return { asked: asked.sentence, said: (r.body || {}).sentence }; },
    answer: async how => { const [z] = await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1 AND status='open' ORDER BY id LIMIT 1", [id]); const r = await api("POST", `/giving-sources/duplicates/${z.id}/${how}`, tok, {}); await settle(); return r; },
    past: async () => (await api("GET", `/imports/${x.last}`, tok)).body.import,
    saved: async () => { const [i] = await q("SELECT gifts_created AS n, summary_json AS s FROM imports WHERE id=$1", [x.last]), s = typeof i.s === "string" ? JSON.parse(i.s) : i.s; return [Number(i.n), (s.receipt || {}).sentence, (s.headline || {}).sentence]; },
    // What is saved: "40 fulfilled 1/1 | 40 on it, 100"
    state: async () => {
      const p = await q(`SELECT p.amount::float AS a, p.status, (SELECT COUNT(paid_gift_id) || '/' || COUNT(*) FROM pledge_installments i WHERE i.pledge_id=p.id) AS parts FROM pledges p WHERE p.org_id=$1 ORDER BY p.id`, [id]);
      const g = await q("SELECT amount::float AS a, pledge_id IS NOT NULL AS paid FROM gifts WHERE org_id=$1 AND deleted_at IS NULL ORDER BY date DESC NULLS LAST, amount", [id]).catch(() => q("SELECT amount::float AS a, pledge_id IS NOT NULL AS paid FROM gifts WHERE org_id=$1 ORDER BY date DESC NULLS LAST, amount", [id]));
      return `${p.map(r => `${r.a} ${r.status} ${r.parts}`).join("; ")} | ${g.map(r => r.a + (r.paid ? " on it" : "")).join(", ")}`;
    },
    // Everybody's money and credits: "Ann Lark 50; Bramble Tools Inc 50 | credit Ann Lark 50 on Bramble Tools Inc"
    money: async () => {
      const t = await q(`SELECT name, total_giving::float AS t, (SELECT COALESCE(SUM(amount),0)::float FROM gifts g WHERE g.donor_id=d.id AND ${NOT_CREDIT("g")}) AS s FROM donors d WHERE org_id=$1 AND deleted_at IS NULL ORDER BY name`, [id]);
      const c = await q("SELECT d.name, s.amount::float AS a, e.name AS on FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id JOIN gifts g ON g.id=s.gift_id JOIN donors e ON e.id=g.donor_id WHERE s.org_id=$1 ORDER BY 1,2", [id]);
      return [t.map(r => `${r.name} ${r.t}${r.t === r.s ? "" : ` (gifts ${r.s})`}`).join("; "), ...c.map(r => `credit ${r.name} ${r.a} on ${r.on}`)].join(" | ");
    },
    open: async () => (await q("SELECT COUNT(*)::int AS n FROM gift_duplicate_questions WHERE org_id=$1 AND status='open'", [id]))[0].n,
    gifts: async () => (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [id]))[0].n,
  };
  return x;
}

async function wipe(id) {
  const tables = (await q("SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'")).map(r => r.t);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id LIKE $1`, [id]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id LIKE $1", [id]).then(() => true).catch(() => false)) return;
  }
}
// Every case is its own organization, so four go at once and a failure in one says which.
async function cases(label, list) {
  let i = 0;
  await Promise.all([0, 1, 2, 3].map(async () => { while (i < list.length) { const [tag, fn, opt] = list[i++]; await (async () => fn(await kit(tag, opt)))().catch(e => ok(`${label} ${tag} ran to its end`, false, String(e.stack || e).slice(0, 600))); } }));
  await wipe("org\\_imgift\\_%");
}

const HD = ["Name", "Email", "Date", "Amount"];
const ann = (back, amount = 40, ...rest) => ["Ann Lark", "ann@example.test", ago(back), amount, ...rest], bo = ["Bo Moss", "bo@example.test", ago(5), 100];

// ── FIX-269 ──────────────────────────────────────────────────────────────────
async function pledges() {
  console.log("\n— FIX-269 · a file's gift and the pledge it pays —");
  const PAID = "1 gift ($40) paid an open pledge.", OWED = "The $40 it paid on 1 pledge is owed again. Steward sends no reminder about it for 7 days.";
  const remind = async x => { await api("POST", "/pledges/process-reminders", x.tok, {}); const [p] = await q("SELECT first_overdue_at IS NOT NULL AS late, next_reminder_at::date - CURRENT_DATE AS days FROM pledges WHERE org_id=$1", [x.id]); return p; };
  const boxes = u => { const P = u.pledgePays || {}; return [P.pays, P.near].filter(b => b && b.count).map(b => `${b.on ? "[x]" : "[ ]"} ${b.sentence}`); };
  const NEAR = "1 gift ($40) matches an open pledge, but was given before the pledge was added.", FITS = "1 gift ($40) matches an open pledge.";
  // Both ways in must answer alike: each case is a pledge, the gifts of a file, and what is saved after it.
  const BOTH = [
    ["paid", x => x.pledge(40, 60, 10), [[5, 40]], "40 fulfilled 1/1 | 40 on it", [`[x] ${FITS}`]],
    ["older", x => x.pledge(40, 90, 50), [[45, 40]], "40 fulfilled 1/1 | 40 on it", [`[x] ${FITS}`]],                       // a gift older than 30 days pays too
    ["before", x => x.pledge(40, 1, -30), [[25, 40]], "40 open 0/1 | 40", [`[ ] ${NEAR}`]],                              // given before the promise: offered, not done
    ["years", x => x.pledge(40, 60, 10), [[900, 40], [500, 40]], "40 open 0/1 | 40, 40", []],                            // and an old one isn't even offered
    ["future", x => x.pledge(40, 60, 10), [[-20, 40]], "40 open 0/1 | 40", []],
    ["two", x => x.pledge(40, 60, 10), [[5, 40], [8, 40]], "40 fulfilled 1/1 | 40, 40 on it", [`[x] ${FITS}`]],            // one part, two gifts: the older pays it, once
    ["three", x => x.pledge([40, 40, 40], 100, 65), [[60, 40], [30, 40]], "120 open 2/3 | 40 on it, 40 on it", ["[x] 2 gifts ($80) match an open pledge."]],
    ["cents", x => x.pledge([33.34, 33.33, 33.33], 100, 65), [[60, 33.34], [30, 33.33]], "100 open 2/3 | 33.33 on it, 33.34 on it", ["[x] 2 gifts ($66.67) match an open pledge."]],
    ["other", x => x.pledge(40, 60, 10), [[5, 39.99]], "40 open 0/1 | 39.99", []],
  ];
  await cases("FIX-269", [
    ...BOTH.flatMap(([tag, set, gifts, want, box]) => [
      [`s_${tag}`, async x => { await set(x); const r = await x.sheet([HD, ...gifts.map(([b, a]) => ann(b, a))]); same(`FIX-269 one sheet, ${tag}: what is saved`, await x.state(), want); same(`FIX-269 one sheet, ${tag}: what the preview said of it`, boxes(r.u), box); }],
      [`b_${tag}`, async x => { await set(x); const dry = boxes({ pledgePays: await x.dry(gifts) }); await x.book(gifts); same(`FIX-269 workbook, ${tag}: the same is saved`, await x.state(), want); same(`FIX-269 workbook, ${tag}: and its summary said the same`, dry, box); }],
    ]),
    ...reviewed({ boxes, PAID }),
    // The sentence after it, Undo's question and its result, and the reminders that wait a week.
    ...[["undo_s", x => x.sheet([HD, ann(5), bo])], ["undo_b", x => x.book([[5, 40]])]].map(([tag, bring]) => [tag, async x => {
      await x.pledge(40, 60, 10);
      const before = await remind(x), r = await bring(x);
      if (r.result) same("FIX-269 the import's last screen says a pledge was paid", r.result.pledgesPaidSentence, PAID);
      same(`FIX-269 ${tag}: the saved import says it`, [(await x.past()).pledgesPaidSentence, ((await x.past()).pledgesPaidRows || []).length], [PAID, 1]);
      const paid = await remind(x), un = await x.undo(), after = await remind(x);
      ok(`FIX-269 ${tag}: Undo asks and answers that the $40 is owed again`, String(un.asked).includes(OWED) && String(un.said).includes(OWED), un);
      same(`FIX-269 ${tag}: the pledge is open again`, (await x.state()).split(" | ")[0], "40 open 0/1");
      ok(`FIX-269 ${tag}: it was late, a paid one isn't chased, and after Undo nothing goes for 7 days`, before.late && paid.days == null && after.late && after.days >= 6 && after.days <= 7, { before, paid, after });
    }]),
    ["no", async x => { await x.pledge(40, 60, 10); await x.sheet([HD, ann(5)], { payPledges: false }); same("FIX-269 she unticks it: the gift is a gift and the pledge stays open", await x.state(), "40 open 0/1 | 40"); }],
    ["yes", async x => { await x.pledge(40, 1, -30); await x.sheet([HD, ann(12)], { payOlderPledges: true }); same("FIX-269 she ticks the older one: it pays", await x.state(), "40 fulfilled 1/1 | 40 on it"); }],
    ["member", async x => {
      await x.pledge(40, 60, 10); const d = await x.ann();
      await q("INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ($1,$2,'Friend',40,0,'12_months')", ["ml_" + x.id, x.id]);
      await q("INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$5,$6,'active','system:test','test')", ["mb_" + x.id, x.id, d, "ml_" + x.id, ago(360), ago(-5)]);
      await x.sheet([HD, ann(5)]);
      same("FIX-269 a pledge comes before a renewal of the same price", [await x.state(), (await q("SELECT COUNT(*)::int AS n FROM memberships WHERE org_id=$1", [x.id]))[0].n], ["40 fulfilled 1/1 | 40 on it", 1]);
    }],
    // A payment the file ties to its own pledge pays that one, marks its part, and never another.
    ["own", async x => {
      await x.pledge(40, 60, 10); const P = [...HD, "Type", "Pledge ID"];
      await x.sheet([P, ["Ann Lark", "ann@example.test", ago(60), 120, "Pledge", "P-1"], ann(5, 40, "Pledge Payment", "P-1")]);
      const rows = await q("SELECT p.amount::float AS a, p.status, (SELECT COALESCE(SUM(amount),0)::float FROM gifts g WHERE g.pledge_id=p.id) AS paid, (SELECT string_agg(type, ',') FROM gifts g WHERE g.pledge_id=p.id) AS type FROM pledges p WHERE org_id=$1 ORDER BY 1", [x.id]);
      same("FIX-269 a payment the file puts on a pledge stays on that one", rows, [{ a: 40, status: "open", paid: 0, type: null }, { a: 120, status: "open", paid: 40, type: "pledge payment" }]);
    }],
    // "Two gifts": the rule at the moment of the answer, and the receipt moves the row.
    ["answer", async x => {
      await x.typed(40, 4); await x.sheet([HD, ann(5)]); await x.pledge(40, 60, 10);
      await x.answer("keep-both");
      same("FIX-269 \"Two gifts\" pays the pledge that is open when she answers", await x.state(), "40 fulfilled 1/1 | 40, 40 on it");
      same("FIX-269 ...and the import's receipt says 1 gift, none set aside", await x.saved(), [1, "1 row in the file = 1 gift ✓", "1 row: 1 gift $40 in, 0 set aside."]);
    }],
    ["answer1", async x => { await x.pledge(40, 60, 10); await x.typed(40, 4, { applyInstallment: false }); await q("UPDATE gifts SET pledge_id=NULL WHERE org_id=$1", [x.id]); const was = await x.state(); await x.sheet([HD, ann(5)]); await x.answer("same-gift");
      same("FIX-269 \"Same gift\" pays nothing and moves nothing", [await x.state(), ...(await x.saved())], [was, 0, "1 row in the file = 1 set aside ✓", "1 row: 0 gifts $0 in, 1 set aside ($40)."]); }],
    // A workbook's receipt is counts, not rows, and it moves too, for an old gift and for a recent one.
    ...[["answer_b", 45, 46, [0, 1], [1, 0]], ["answer_new", 4, 5, [0, 1], [1, 0]]].map(([tag, was, now, before, after]) => [tag, async x => {
      await x.typed(40, was); const r = await x.book([[now, 40]]), R = r.reconciliation || {}, n = R.rows || {}, d = R.dollars || {};
      const sum = { rowsIn: 1, giftsCreated: n.created, rowsSetAside: n.skipped, dollarsIn: 40, dollarsCreated: d.created };
      await api("POST", "/imports", x.tok, { id: x.last, name: "book.xlsx", sourceFilename: "book.xlsx", shape: "workbook", ...sum, summary: { written: r.written || null, reconciliation: R, ...sum, dollarsSetAside: d.skipped } });
      const counts = async () => { const [i] = await q("SELECT gifts_created AS g, rows_set_aside AS a FROM imports WHERE id=$1", [x.last]); return [Number(i.g), Number(i.a)]; }, c1 = await counts();
      await x.answer("keep-both");
      same(`FIX-269 "Two gifts" on a workbook's gift from ${now} days ago: two gifts, and the receipt counts it once`, [c1, await counts(), await x.gifts()], [before, after, 2]);
    }]),
    // A set-aside row put right pays as the rest of the file did, and taking it out again owes the pledge again.
    ["fixed", async x => {
      await x.pledge(40, 60, 10); const loose = ago(5).replace("0", "O");
      await x.sheet([HD, ["Ann Lark", "ann@example.test", loose, 40], bo]); const was = await x.state();
      const f = await api("POST", `/imports/${x.last}/set-aside/fix`, x.tok, { rows: [{ sheet: "Sheet1", line: 2 }] }); await x.settle(); const paid = await x.state();
      const u = await api("POST", `/imports/${x.last}/set-aside/unfix`, x.tok, { batchId: f.body.batchId }); await x.settle();
      same("FIX-269 a set-aside row she fixes pays the pledge, and its Undo owes it again", [was, f.status, paid, u.status, await x.state()], ["40 open 0/1 | 100", 201, "40 fulfilled 1/1 | 40 on it, 100", 200, "40 open 0/1 | 100"]);
    }],
    // The same file by two people at the same moment.
    ["race", async x => { await x.pledge([40, 40], 60, 40); const body = x.body([HD, ann(5)]);
      await Promise.all([0, 1].map(() => api("POST", "/sheet-import/commit", x.tok, body))); await x.settle();
      const parts = (await q("SELECT COUNT(paid_gift_id)::int AS n, COUNT(DISTINCT paid_gift_id)::int AS gifts FROM pledge_installments WHERE org_id=$1", [x.id]))[0], on = (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND pledge_id IS NOT NULL", [x.id]))[0].n;
      ok("FIX-269 one file pressed twice at once: each part paid once, by its own gift", parts.n === parts.gifts && parts.n === on && parts.n === (await x.gifts()), { parts, on, state: await x.state() }); }],
    // No late thank-you for finishing a pledge with an old gift, or when she asked for none.
    ["thanks", async x => { await x.pledge(40, 90, 50); await x.sheet([HD, ann(45)]); same("FIX-269 a gift from 45 days ago drafts no \"finishing your pledge\"", (await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [x.id]))[0].n, 0); }],
    ["thanks0", async x => { await x.pledge(40, 60, 10); await x.book([[5, 40]], { thanks: { mode: "none" } }); same("FIX-269 \"No thank-yous\" drafts none for the pledge either", (await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [x.id]))[0].n, 0); }],
    // A gift dated today in Los Angeles is not after today there, whatever day it is in Greenwich.
    ["la", async x => { const today = civilDay(undefined, "America/Los_Angeles"); await x.pledge(40, 60, 10); await x.sheet([HD, ["Ann Lark", "ann@example.test", today, 40]]); same("FIX-269 a gift dated today in Los Angeles pays", await x.state(), "40 fulfilled 1/1 | 40 on it"); }, { tz: "America/Los_Angeles" }],
  ]);
}

// What the money review of this build found: each of these was wrong once.
function reviewed({ boxes, PAID }) {
  const T = [...HD, "Type"], ID = [...T, "Gift ID"], open40 = x => x.pledge(40, 60, 10), others = Array.from({ length: 150 }, (_, i) => [`Pat N${i}`, `pat${i}@example.test`, ago(20), 10]);
  const sheetCase = (tag, what, rows, want, box, answers) => [tag, async x => { await open40(x); const r = await x.sheet(rows, answers); same(`FIX-269 ${what}`, [boxes(r.u), r.status, await x.state()], [box, "done", want]); }];
  const notMoney = (tag, type, back) => [tag, async x => { await x.pledge(40, 90, 50); const u = boxes({ pledgePays: await x.dry([[back, 40, type]]) }); await x.book([], { gifts: [{ donorIndex: 0, amount: 40, date: ago(back), type }] });
    same(`FIX-269 a workbook's "${type}" from ${back} days ago pays no pledge, and its summary offers none`, [u, (await x.state()).split(" | ")[0]], [[], "40 open 0/1"]); }];
  return [
    // Given back in the same file: nothing was kept, so nothing is paid.
    sheetCase("back", "a gift and its refund in one file leave the pledge open", [T, ann(5, 40, "Donation"), ann(4, -40, "Refund")], "40 open 0/1 | -40, 40", []),
    sheetCase("back_yes", "a gift the file marks refunded leaves the pledge open", [[...HD, "Is Refunded"], ann(5, 40, "Yes")], "40 open 0/1 | -40, 40", []),
    sheetCase("back_part", "$15 of $40 given back: the pledge is owed the $15", [[...HD, "Amount Refunded"], ann(5, 40, 15)], "40 open 1/1 | -15 on it, 40 on it", ["[x] 1 gift ($40) matches an open pledge."]),
    ["back_later", async x => {
      await open40(x); await x.sheet([ID, ann(5, 40, "Donation", "G1")]); const paid = await x.state();
      await x.sheet([ID, ann(5, 40, "Donation", "G1"), ann(4, -40, "Refund", "G2")]); const back = await x.state(); await x.undo();
      same("FIX-269 its refund in a later file opens the pledge again, and that file's Undo closes it", [paid, back, await x.state()], ["40 fulfilled 1/1 | 40 on it", "40 open 1/1 | -40 on it, 40 on it", "40 fulfilled 1/1 | 40 on it"]);
    }],
    // A file is written 100 gifts at a time, and its preview is of the whole file.
    ["far", async x => { await x.pledge([40, 1], 90, 50); await x.pledge(40, 20, 10); const r = await x.sheet([HD, ann(5), ...others, ann(45)]);
      same("FIX-269 two gifts 150 rows apart pay the two pledges the preview named", [boxes(r.u), await x.paidBy()], [["[x] 2 gifts ($80) match 2 open pledges."], [[40, ago(5)], [41, ago(45)]]]); }],
    ["far_near", async x => { await x.pledge(40, 20, -5); await x.sheet([HD, ann(25), ...others, ann(4)], { payOlderPledges: true });
      same("FIX-269 both boxes ticked: the gift given since the pledge pays it, not the older one 150 rows above", await x.paidBy(), [[40, ago(4)]]); }],
    // A workbook's gift that will wait for an answer pays nothing yet.
    ["waits_b", async x => { await x.typed(40, 9); await open40(x); const dry = await x.dry([[10, 40]]); await x.book([[10, 40]]); same("FIX-269 a workbook whose one gift waits offers no pledge", [boxes({ pledgePays: dry }), await x.state(), await x.open()], [[], "40 open 0/1 | 40", 1]); }],
    ["waits_b2", async x => { await x.typed(40, 9); await open40(x); const dry = await x.dry([[10, 40], [3, 40]]); await x.book([[10, 40], [3, 40]]);
      same("FIX-269 one waits and one doesn't: the summary names the one that pays", [((dry || {}).pays || { rows: [] }).rows.map(r => r.date), await x.paidBy()], [[ago(3)], [[40, ago(3)]]]); }],
    notMoney("credit_b", "Soft Credit", 5), notMoney("credit_b45", "Soft Credit", 45), notMoney("kind_b", "In-Kind", 5),
    sheetCase("kind_s", "a gift in kind pays no cash pledge", [T, ann(5, 40, "In-Kind")], "40 open 0/1 | 40", []),
    // Her "no" holds for a gift that waited, and for a row she put right afterwards.
    ["no_waits", async x => { await x.typed(40, 44); await x.pledge(40, 90, 50); await x.book([[45, 40]], { payPledges: false }); await x.answer("keep-both"); same("FIX-269 unticked on a workbook, then \"Two gifts\": the pledge stays open", await x.state(), "40 open 0/1 | 40, 40"); }],
    ["no_fixed", async x => { await open40(x); await x.sheet([HD, ["Ann Lark", "ann@example.test", ago(5).replace("0", "O"), 40], bo], { payPledges: false });
      const f = await api("POST", `/imports/${x.last}/set-aside/fix`, x.tok, { rows: [{ sheet: "Sheet1", line: 2 }] }); await x.settle(); same("FIX-269 unticked, then a set-aside row put right: the pledge stays open", [f.status, (await x.state()).split(" | ")[0]], [201, "40 open 0/1"]); }],
    ["off", async x => { await x.pledge([40, 40], 60, 40); await x.sheet([HD, ann(5)]); await q("UPDATE pledges SET status='written_off' WHERE org_id=$1", [x.id]); const u = await x.undo(); ok("FIX-269 Undo says nothing is owed again on a pledge that was written off", !/owed again/.test(u.asked + u.said) && /1 gift/.test(u.said), u); }],
    ["whose", async x => { await open40(x); await q("UPDATE donors SET external_donor_id='A1' WHERE org_id=$1", [x.id]); await x.person("Bo Moss", "bo@example.test"); const r = await x.sheet([["Donor ID", ...HD], ["A1", "", "bo@example.test", ago(5), 40]]);
      ok("FIX-269 a row with no name: the preview's line names the person whose pledge it is", /Ann Lark, \$40/.test((((r.u.pledgePays || {}).pays || { rows: [{}] }).rows[0] || {}).sentence) && r.result.pledgesPaidSentence === PAID, r.u.pledgePays); }],
  ];
}

// ── FIX-268 ──────────────────────────────────────────────────────────────────
async function credits() {
  console.log("\n— FIX-268 · a credit in a file is never money —");
  const T = [...HD, "Type"], own = ann(300, 50, "Donation"), co = (type, ...rest) => ["Bramble Tools Inc", "giving@bramble.example", ago(260), 50, type, ...rest], hers = type => ann(260, 50, type);
  const COMPANY = "Ann Lark 50; Bramble Tools Inc 50", CREDIT = `${COMPANY} | credit Ann Lark 50 on Bramble Tools Inc`;
  const ASKED = "Ann Lark's row says \"Matching Gift\", $50. Is it money you received, or credit for what the company paid?";
  const file = (want, rows, answers) => async x => { const r = await x.sheet([T, own, ...rows], answers); same(`FIX-268 ${rows.map(z => `${z[0]}: ${z[4]}`).join(" + ")}${answers ? ` (${Object.values(answers)})` : ""}`, [r.status, await x.money()], ["done", want]); return r; };
  const LGL = ["LGL Constituent ID", "LGL Gift ID", "Parent Gift ID", "Constituent Name", "First Name", "Last Name", "Organization", "Gift Type", "Gift Date", "Gift Amount", "Payment Type", "Fund", "Deductible Amount"];
  const lgl = (type, a, b) => [LGL, ["11", "9001", "", "Ann Lark", "Ann", "Lark", "", "Gift", ago(300), "50", "Check", "General", "50"], ["12", "9002", "", "Bramble Tools Inc", "", "", "Bramble Tools Inc", "Gift", ago(260), "500", "Check", "General", "500"],
    ["11", "9003", "9002", "Ann Lark", "Ann", "Lark", "", type, ago(260), a, "", "General", "0"], ...(b ? [["11", "9004", "9002", "Ann Lark", "Ann", "Lark", "", type, ago(260), b, "", "General", "0"]] : [])];
  await cases("FIX-268", [
    ["credit", file(CREDIT, [hers("Matching Gift Credit"), co("Matching Gift")])],
    ["soft", file(CREDIT, [hers("Soft Credit"), co("Matching Gift")])],
    ["alone", file("Ann Lark 50", [hers("Matching Gift Credit")])],
    ["potential", file("Ann Lark 50", [hers("Potential Match")])],
    ["writeoff", file("Ann Lark 50", [co("MG Write Off")])],
    // What must stay money.
    ["paid", file(COMPANY, [co("Matching Gift")])],
    ["card", file(COMPANY, [co("Matching gift - credit card")])],
    ["approach", async x => { await x.sheet([[...HD, "Approach"], ann(300, 50, "Matching Gifts"), ann(260, 50, "")]); same("FIX-268 her own gift whose Approach says Matching Gifts is her money", await x.money(), "Ann Lark 100"); }],
    // It could be either: asked, nothing written until she answers.
    ["asks", async x => {
      const r = await x.sheet([T, own, hers("Matching Gift"), co("Matching Gift")]);
      same("FIX-268 \"Matching Gift\" on a person's row is asked about, and nothing is saved before the answer", [(r.u.questions || []).filter(k => !k.optional).map(k => k.text).includes(ASKED), r.status, await x.money()], [true, "failed", ""]);
    }],
    ["asmoney", file("Ann Lark 100", [hers("Matching Gift")], { matchRows: "money" })],
    ["ascredit", file(CREDIT, [hers("Matching Gift"), co("Check")], { matchRows: "credit" })],
    ["later", async x => { await x.sheet([T, own, co("Matching Gift")]); await x.sheet([T, hers("Matching Gift Credit")]); await x.sheet([T, hers("Matching Gift Credit")]); same("FIX-268 the credit in a later file, brought in twice, lands once on the company's gift", await x.money(), CREDIT); }],
    ["lgl", async x => { await x.sheet(lgl("Soft Credit", "50", "25")); same("FIX-268 two credits to one person on one gift are added together", await x.money(), "Ann Lark 50; Bramble Tools Inc 500 | credit Ann Lark 75 on Bramble Tools Inc"); }],
    // The company's check is in Steward already: what credits it is never more than it.
    ["over", async x => { await x.sheet([T, co("Matching Gift")]); await x.sheet([T, hers("Matching Gift Credit"), hers("Soft Credit")]); same("FIX-268 two credit rows on a $50 check already in Steward credit her $50", await x.money(), "Ann Lark 0; Bramble Tools Inc 50 | credit Ann Lark 50 on Bramble Tools Inc"); }],
    ["over_lgl", async x => { const all = lgl("Soft Credit", "400", "200"); await x.sheet([LGL, all[2]]); await x.sheet([LGL, all[3], all[4]]); same("FIX-268 and the same by the gift's own ID", await x.money(), "Ann Lark 0; Bramble Tools Inc 500 | credit Ann Lark 500 on Bramble Tools Inc"); }],
    ["over_one", async x => { const all = lgl("Soft Credit", "600"); await x.sheet([LGL, all[2]]); const r = await x.sheet([LGL, all[3]]);
      same("FIX-268 one $600 credit row on a $500 check already in Steward: $500 is credited, and the preview said $500", [(r.u.softCreditLines || []).map(l => [l.cents, /\$500/.test(l.sentence) && !/\$600/.test(l.sentence)]), await x.money()], [[[50000, true]], "Ann Lark 0; Bramble Tools Inc 500 | credit Ann Lark 500 on Bramble Tools Inc"]); }],
    // The gift-history and workbook doors, which have no question to ask: a credit and an unpaid match are left out of the money.
    ["doors", async x => {
      await x.ann();
      const gifts = [["Matching Gift Credit", 50], ["Potential Match", 50], ["Donation", 25]].map(([type, amount], i) => ({ donorIndex: 0, amount, date: ago(260 + i), type, rawType: type }));
      await x.book([], { gifts }); same("FIX-268 a workbook's credit and its unpaid match add no money", (await x.money()).split(" | ")[0], "Ann Lark 25");
    }],
  ]);
  // One list of credit words: what the reader calls a credit, the money rule calls one too.
  const { kindOfWords } = await import("../../shared/importRowKind.js");
  const WORDS = { gift: ["Matching Gift - Navy Federal Credit Union", "Matching gift, credit to account", "Matching Gift via Credit", "Expected match received", "Matching Gift - Submitted online", "Matching gift pending deposit", "Requested matching gift, paid"],
    match_unpaid: ["Expected match", "Match submitted", "Matching gift pending", "Match not yet received", "Matching gift to be paid", "Match requested, never paid"], soft_credit: ["Matching Gift Credit", "Match Credit", "MG Credit"] };
  for (const [kind, list] of Object.entries(WORDS)) same(`FIX-268 words read as ${kind}`, list.filter(w => kindOfWords(w).kind !== kind), []);
  const off = CREDIT_TYPES.filter(w => !["soft_credit", "reversal"].includes(kindOfWords(w).kind));
  ok("FIX-268 every word Steward saves as a credit is read as one in a file, never as a gift", CREDIT_TYPES.length > 4 && !off.length, off);
}

// ── FIX-260 ──────────────────────────────────────────────────────────────────
async function waiting() {
  console.log("\n— FIX-260 · a gift that waits for an answer says so —");
  const NEW = "Nothing new: every row in this file was already here.", NO = "No new gifts or people were added: ", W = "1 gift waits for an answer";
  const row = ann(30, 65), typed = x => x.typed(65, 29);
  // [tag, set up, rows, last sentence, gifts in Steward, questions open]: the sentence is held to what was saved.
  const says = (what, rows, want, gifts, open, before = async () => {}) => async x => { await before(x); const r = await x.sheet(rows); same(`FIX-260 ${what}`, [r.result.sentence, await x.gifts(), await x.open(), (r.result.waiting || {}).count || 0], [want, gifts, open, open]); return r; };
  const nothing = (what, rows, before = async () => {}) => async x => { await before(x); const was = await x.gifts(), r = await x.sheet(rows);
    same(`FIX-260 ${what}: nothing to import, and the server says the same`, [(r.u.button || {}).text, r.u.ready, r.status, /^Nothing was imported, because every row in this file is set aside\./.test(r.error || ""), await x.gifts()], ["Nothing to import", false, "failed", true, was]); };
  await cases("FIX-260", [
    ["only", says("a file whose one gift waits", [HD, row], `${NO}${W}.`, 1, 1, typed)],
    ["new", says("one waits and one is new", [HD, row, bo], "Imported 1 gift ($100), 1 new person.", 2, 1, typed)],
    ["here", says("one waits and one is here", [HD, row, bo], `${NO}1 row was already here and ${W}.`, 2, 1, async x => { await x.sheet([HD, bo]); await typed(x); })],
    ["still", says("the same file while it still waits", [HD, row], `${NO}${W}.`, 1, 1, async x => { await typed(x); await x.sheet([HD, row]); })],
    ["same", says("the same file after \"Same gift\"", [HD, row], NEW, 1, 0, async x => { await typed(x); await x.sheet([HD, row]); await x.answer("same-gift"); })],
    ["two", says("the same file after \"Two gifts\"", [HD, row], NEW, 2, 0, async x => { await typed(x); await x.sheet([HD, row]); await x.answer("keep-both"); })],
    ["again", says("the same file twice", [HD, row, bo], NEW, 2, 0, x => x.sheet([HD, row, bo]))],
    ["facts", says("a person already here whose phone is new", [["Name", "Email", "Phone"], ["Ann Lark", "ann@example.test", "555-201-3344"]], `${NO}1 person already here was updated.`, 0, 0, x => x.ann())],
    ["trash", nothing("only somebody in the trash", [HD, row], async x => { await typed(x); await q("UPDATE donors SET deleted_at=NOW() WHERE org_id=$1", [x.id]); })],
    ["baddate", nothing("only a date nobody can read", [HD, ["Ann Lark", "ann@example.test", "sometime", 65]])],
    ["zero", nothing("only a $0 row", [HD, ann(30, 0)], x => x.ann())],
    // The receipt under Settings, Imports counts what waits now, and the line goes with the last answer.
    ["receipt", async x => {
      await typed(x); const u = (await x.sheet([HD, row, bo])).u, a = (await x.past()).waiting, home = (await api("GET", "/home/cards", x.tok)).body;
      await x.answer("same-gift"); const b = (await x.past()).waiting;
      same("FIX-260 the past import says 1 waits, and nothing once it's answered", [a, b], [{ count: 1, cents: 6500 }, null]);
      ok("FIX-260 the preview counts it before Import is pressed", (u.aside || []).filter(z => z.waits || z.sameGift).length === 1 && !!home, u.aside);
    }],
    ["staff", says("a staff member is told the same", [HD, row], `${NO}${W}.`, 1, 1, typed), { role: "staff" }],
    ["big", async x => {
      await typed(x);
      const r = await x.sheet([HD, row, ...Array.from({ length: 5200 }, (_, i) => [`Pat N${i}`, `pat${i}@example.test`, ago(40 + (i % 300)), 10 + (i % 7)])]);
      same("FIX-260 a file of 5,201 rows: one waits and every other gift is in", [r.status, (r.result.waiting || {}).count, await x.gifts(), await x.open()], ["done", 1, 5201, 1]);
    }],
  ]);
}

// ── IMPORT-15 ────────────────────────────────────────────────────────────────
// A gift comes in once whichever door it came by, and on the person its row names.
async function again() {
  console.log("\n— IMPORT-15 · one gift by two doors, somebody else's ID, and \"Match Eligible\" —");
  const I = ["Donor ID", ...HD], T = [...HD, "Gift Type"], n = async x => `${await x.gifts()} here, ${await x.open()} asked`;
  const g = (amount, back, more = {}) => ({ donorIndex: 0, amount, date: ago(back), type: "cash", ...more });
  const people = async (x, ...l) => { for (const [id, name, mail] of l) { const d = await x.person(name, mail); if (id) await q("UPDATE donors SET external_donor_id=$2 WHERE id=$1", [d, id]); } };
  const who = async x => (await q("SELECT d.name, (SELECT COUNT(*)::int FROM gifts g WHERE g.donor_id=d.id) AS n FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL ORDER BY d.name, d.id", [x.id])).map(r => `${r.name} ${r.n}`).join("; ");
  const A = ["1001", "Ann Lark", "ann@example.test"], B = ["", "Bo Moss", "bo@example.test"];
  // [tag, what, who is here, the row's ID, name and email, who has the gift afterwards, the person questions the preview asks]
  const ids = [
    ["bo", "Bo's own name and email beside Ann's ID", [A, B], ["1001", "Bo Moss", "bo@example.test"], "Ann Lark 0; Bo Moss 1", 0],
    ["name", "Bo's name beside Ann's ID, and no email", [A, B], ["1001", "Bo Moss", ""], "Ann Lark 0; Bo Moss 1", 0],
    ["nobody", "somebody new beside Ann's ID", [A], ["1001", "Bo Moss", "bo@example.test"], "Ann Lark 0; Bo Moss 1", 1],
    ["mail", "Ann with a new email", [A], ["1001", "Ann Lark", "lark@new.test"], "Ann Lark 1", 0],
    ["reed", "Ann with a new surname at her old email", [A], ["1001", "Ann Reed", "ann@example.test"], "Ann Lark 1", 0],
    ["close", "a new surname and no email", [A], ["1001", "Ann Reed", ""], "Ann Lark 1", 1],
    ["other", "the same when an Ann Reed is here", [A, ["", "Ann Reed", "reed@example.test"]], ["1001", "Ann Reed", ""], "Ann Lark 0; Ann Reed 1", 0],
    ["nick", "a nickname", [["1001", "William Lark", "w@example.test"]], ["1001", "Bill Lark", "b@new.test"], "William Lark 1", 0],
    ["two", "an ID two people have, told apart by name", [A, ["1001", "Bo Moss", "bo@example.test"]], ["1001", "Bo Moss", ""], "Ann Lark 0; Bo Moss 1", 0],
  ];
  await cases("IMPORT-15", [
    ...[5, 60].flatMap(back => [
      [`sb${back}`, async x => { await x.sheet([HD, ann(back)]); const r = await x.book([[back, 40]]); same(`IMPORT-15 a gift of ${back} days ago by one sheet and then by a workbook is there once, and the receipt says it was here`, [await n(x), ((r.reconciliation || {}).skippedReasons || {}).gift_already_here], ["1 here, 0 asked", { rows: 1, dollars: 40 }]); }],
      [`sh${back}`, async x => { await x.sheet([HD, ann(back)]); await api("POST", "/gifts/import-history", x.tok, { importId: `imp_${x.id}_hist0001`, gifts: [{ donorId: (await q("SELECT id FROM donors WHERE org_id=$1", [x.id]))[0].id, amount: 40, date: ago(back) }] }); await x.settle(); same(`IMPORT-15 and by gift history (${back} days)`, await n(x), "1 here, 0 asked"); }],
      [`bs${back}`, async x => { await x.book([[back, 40]]); await x.sheet([HD, ann(back)]); same(`IMPORT-15 a workbook and then one sheet (${back} days)`, await n(x), "1 here, 0 asked"); }],
    ]),
    ["three", async x => { await x.book([[5, 40], [5, 40]]); await x.book([[5, 40], [5, 40], [5, 40]]); same("IMPORT-15 two equal gifts are two, and three in a later workbook add one", await n(x), "3 here, 0 asked"); }],
    ["back", async x => { const l = [g(40, 60), g(-40, 50)]; await x.book([], { gifts: l }); await x.book([], { gifts: l }); same("IMPORT-15 a gift and its refund, brought in twice", await n(x), "2 here, 0 asked"); }],
    ["credit", async x => { await x.sheet([HD, ann(60)]); await x.book([], { gifts: [g(40, 60, { type: "Soft Credit" })] }); same("IMPORT-15 a credit is not taken for the gift of the same amount and day", await n(x), "2 here, 0 asked"); }],
    ["undone", async x => { await x.sheet([HD, ann(60)]); await x.undo(); await x.book([[60, 40]]); same("IMPORT-15 an undone file's gift comes in", await n(x), "1 here, 0 asked"); }],
    ["typed", async x => { await x.typed(40, 5); await x.book([[5, 40]]); same("IMPORT-15 a typed gift is still asked about", await n(x), "1 here, 1 asked"); }],
    ...ids.flatMap(([tag, what, here, row, want, asks]) => [
      [`s_${tag}`, async x => { await people(x, ...here); const r = await x.sheet([I, [...row, ago(40), 30]]); same(`IMPORT-15 one sheet, ${what}`, [await who(x), (r.u.questions || []).filter(k => k.kind === "person").length], [want, asks]); }],
      [`b_${tag}`, async x => { await people(x, ...here); await x.book([], { donors: [{ externalDonorId: row[0], name: row[1], email: row[2] }], gifts: [g(30, 40)] }); same(`IMPORT-15 workbook, ${what}`, await who(x), want); }],
    ]),
    ["alone", async x => { await people(x, A, B); await x.book([], { donors: [], linkToExisting: true, gifts: [{ donorExternalId: "1001", name: "Bo Moss", email: "", amount: 30, date: ago(40), type: "cash" }, { donorExternalId: "1001", amount: 31, date: ago(40), type: "cash" }] }); same("IMPORT-15 a sheet of gifts alone: a name goes by the name, and an ID alone by the ID", await who(x), "Ann Lark 1; Bo Moss 1"); }],
    ["asked", async x => { await people(x, A); await x.sheet([I, ["1001", "Bo Moss", "bo@example.test", ago(40), 30]], { people: { "id:1001|Bo Moss": (await x.person("Ann Lark", "ann@example.test")) } }); same("IMPORT-15 \"the same person\" puts it on Ann", await who(x), "Ann Lark 1"); }],
    ["teach", async x => { await people(x, A, B); await x.sheet([I, ["1001", "Bo Moss", "bo@example.test", ago(40), 30]]); same("IMPORT-15 Bo is not given Ann's ID", (await q("SELECT external_donor_id AS e FROM donors WHERE org_id=$1 ORDER BY name", [x.id])).map(r => r.e), ["1001", null]); }],
    ["eligible", async x => { await x.sheet([T, [...ann(40), "Match Eligible"], ["Bramble Tools Inc", "", ago(40), 50, "Match Eligible"]]); same("IMPORT-15 \"Match Eligible\" on a person is their own money, and on a company a match nobody has paid", await x.money(), "Ann Lark 40"); }],
    ["eligible_b", async x => { await x.book([], { donors: [{ name: "Ann Lark", email: "ann@example.test" }, { name: "Bramble Tools Inc" }], gifts: [g(40, 60, { type: "Match Eligible" }), { ...g(50, 60, { type: "Match Eligible" }), donorIndex: 1 }] }); same("IMPORT-15 and in a workbook", (await x.money()).split(" | ")[0], "Ann Lark 40; Bramble Tools Inc 0"); }],
    // Staff change the record, and the file goes on saying what it said
    ...[["wed", "a new name and email", { name: "Ann Reed", email: "reed@example.test" }], ["whole", "a whole new name", { name: "Theo Park", email: "theo@example.test" }]].flatMap(([tag, what, put]) => [["s", "one sheet"], ["b", "workbook"]].map(([door, by]) =>
      [`${door}_ch_${tag}`, async x => {
        const rows = [I, [...A, ago(60), 40]], more = [...rows, [...A, ago(40), 41]];
        await x.sheet(rows); const [d] = await q("SELECT id FROM donors WHERE org_id=$1", [x.id]), r = await api("PUT", `/donors/${d.id}`, x.tok, put);
        if (door === "s") await x.sheet(more); else await x.book([[60, 40], [40, 41]], { donors: [{ externalDonorId: A[0], name: A[1], email: A[2] }] });
        await x.sheet([[...I, "Type"], [...A, ago(30), 100, "Pledge"]]);
        same(`IMPORT-15 ${by}, ${what} given in Steward: the next file finds them, and so does its pledge`, [r.status, await who(x), (await q("SELECT donor_id FROM pledges WHERE org_id=$1", [x.id])).map(p => p.donor_id === d.id)], [200, `${put.name} 2`, [true]]);
      }])),
    ...[["s", "one sheet"], ["b", "workbook"]].map(([door, by]) => [`${door}_free`, async x => {
      await people(x, A);
      if (door === "s") await x.sheet([I, ["1001", "Bo Moss", "", ago(40), 30]]); else await x.book([], { donors: [{ externalDonorId: "1001", externalDonorIds: ["1001", "77"], name: "Bo Moss", email: "" }], gifts: [g(30, 40)] });
      await x.book([], { donors: [], linkToExisting: true, gifts: [{ donorExternalId: "1001", amount: 31, date: ago(40), type: "cash" }] });
      same(`IMPORT-15 ${by}, somebody new is not given an ID somebody here has, so a row with that ID alone is still Ann's`, await who(x), "Ann Lark 1; Bo Moss 1");
    }]),
    ...[["s", "one sheet"], ["b", "workbook"]].flatMap(([door, by]) => {
      const F = [...HD, "Fund"], C = [...HD, "Campaign"], next = (x, h, v, key) => (door === "s" ? x.sheet([h, ann(60, 40, ...(v ? [v] : []))]) : x.book([], { gifts: [g(40, 60, key ? { [key]: v } : {})] }));
      const fundsOf = async x => (await q("SELECT f.name FROM gifts g LEFT JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=$1 ORDER BY 1", [x.id])).map(r => r.name);
      return [
        [`${door}_goods`, async x => { await x.sheet([[...HD, "Type"], ann(60, 40, "In-Kind")]); await next(x, [...HD, "Method"], "Check", "paymentMethod"); same(`IMPORT-15 ${by}, $40 of goods and a $40 check are two gifts`, await n(x), "2 here, 0 asked"); }],
        // The type in one column and the method in another, left blank or "Other": one door saves it as goods, the other as "Other" with a note
        [`${door}_kinds`, async x => {
          const M = [...HD, "Payment Method", "Gift Type"], rows = [["", "In-Kind"], ["Check", "Donation"], ["", "Stock"], ["Other", "In-Kind"]], s = () => x.sheet([M, ...rows.map(([m, t], i) => ann(60 + i, 50 + i, m, t))]), b = () => x.book([], { gifts: rows.map(([m, t], i) => g(50 + i, 60 + i, { type: t, ...(m ? { paymentMethod: m } : {}) })) });
          await (door === "s" ? b : s)(); await (door === "s" ? s : b)(); const other = await n(x); await (door === "s" ? s : b)();
          same(`IMPORT-15 ${by}, the same goods, stock and money brought in by the other way first are here`, [other, await n(x)], ["4 here, 0 asked", "4 here, 0 asked"]);
        }],
        [`${door}_bare`, async x => { await x.sheet([[...HD, "Type"], ann(60, 40, "In-Kind")]); await next(x, HD); same(`IMPORT-15 ${by}, goods here and a row that doesn't say what it was: asked`, await n(x), "1 here, 1 asked"); }],
        [`${door}_moved`, async x => {
          await x.sheet([F, ann(60, 40, "Roof"), ann(61, 40, "Garden")]); const [r, k] = await q("SELECT id, fund_id AS f FROM gifts WHERE org_id=$1 ORDER BY date DESC", [x.id]), put = await api("PUT", `/gifts/${r.id}`, x.tok, { fundId: k.f }); await sleep(300);
          await next(x, F, "Roof", "fund"); same(`IMPORT-15 ${by}, a gift moved to another fund in Steward is still the file's gift`, [put.status, await n(x), await fundsOf(x)], [200, "2 here, 0 asked", ["Garden", "Garden"]]);
        }],
        [`${door}_goods2`, async x => { const l = [g(40, 60, { type: "In-Kind" })]; await x.sheet([[...HD, "Type"], ann(60, 40, "In-Kind")]); if (door === "s") await next(x, [...HD, "Type"], "In-Kind"); else await x.book([], { gifts: l }); same(`IMPORT-15 ${by}, the same goods twice are one`, await n(x), "1 here, 0 asked"); }],
        [`${door}_fund`, async x => {
          await x.sheet([F, ann(60, 40, "Roof")]); await next(x, F, "Garden", "fund");
          const asked = await n(x); await next(x, F, "Garden", "fund"); const again = await n(x);
          await x.answer("keep-both"); await next(x, F, "Garden", "fund"); await next(x, F, "roof", "fund");
          same(`IMPORT-15 ${by}, the same gift to another fund is asked about once, "Two gifts" brings it in to its own fund, and both files are known after that`, [asked, again, await n(x), await fundsOf(x)], ["1 here, 1 asked", "1 here, 1 asked", "2 here, 0 asked", ["Garden", "Roof"]]);
        }],
        [`${door}_camp`, async x => { await x.sheet([C, ann(60, 40, "Spring Drive")]); await next(x, C, "Fall Gala", "campaign"); same(`IMPORT-15 ${by}, and to another campaign`, await n(x), "1 here, 1 asked"); }],
        [`${door}_nofund`, async x => { await x.sheet([F, ann(60, 40, "Roof")]); if (door === "s") await x.sheet([HD, ann(60)]); else await next(x); same(`IMPORT-15 ${by}, a row that names no fund is the gift that is here`, await n(x), "1 here, 0 asked"); }],
        [`${door}_renamed`, async x => {
          await x.sheet([F, ann(60, 40, "Roof")]); const [f] = await q("SELECT fund_id AS id FROM gifts WHERE org_id=$1", [x.id]), r = await api("PUT", `/finance/funds/${f.id}`, x.tok, { name: "Building" });
          await next(x, F, "Roof", "fund"); same(`IMPORT-15 ${by}, a fund renamed in Steward is the same fund`, [r.status, (await q("SELECT name FROM fin_funds WHERE id=$1", [f.id]))[0].name, await n(x)], [200, "Building", "1 here, 0 asked"]);
        }],
        [`${door}_more`, async x => { await x.sheet([F, ann(60, 40, "Roof")]); if (door === "s") await x.sheet([F, ann(60, 40, "Garden"), ann(60, 40, "Roof")]); else await x.book([], { gifts: [g(40, 60, { fund: "Garden" }), g(40, 60, { fund: "Roof" })] }); same(`IMPORT-15 ${by}, one gift more, to another fund and written first, comes in`, [await n(x), await fundsOf(x)], ["2 here, 0 asked", ["Garden", "Roof"]]); }],
        [`${door}_swap`, async x => { await x.sheet([F, ann(60, 40, "Roof"), ann(60, 40, "Garden")]); if (door === "s") await x.sheet([F, ann(60, 40, "Garden"), ann(60, 40, "Roof")]); else await x.book([], { gifts: [g(40, 60, { fund: "Garden" }), g(40, 60, { fund: "Roof" })] }); same(`IMPORT-15 ${by}, two gifts to two funds, in the other order`, await n(x), "2 here, 0 asked"); }],
      ];
    }),
    ...[["donors/import-combined", "workbook"], ["gifts/import-history", "gift history"]].map(([path, by], k) => [`parts${k}`, async x => {
      await x.sheet([HD, ann(60)]); const [d] = await q("SELECT id FROM donors WHERE org_id=$1", [x.id]), importId = `imp_${x.id}_part0001`, sent = [];
      const part = line => api("POST", `/${path}`, x.tok, k ? { importId, gifts: [{ donorId: d.id, amount: 40, date: ago(60), line }] } : { importId, identityResolved: true, donors: [{ name: A[1], email: A[2] }], gifts: [g(40, 60, { line })] });
      for (const line of [2, 3, 4, 4]) sent.push((await part(line)).status);
      await x.settle(); same(`IMPORT-15 ${by} sent in parts: three equal rows when one is here add two, and a part that comes twice adds nothing`, [sent, await n(x)], [[200, 200, 200, 200], "3 here, 0 asked"]);
    }]),
  ]);
}

module.exports = { pledges, credits, waiting, again };
