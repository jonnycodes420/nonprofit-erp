// tests/lib/fix264Checks.js · FIX-264. TWO FUNDS THAT SHARE A SPLIT GIFT ARE MERGED, AND UNDO SPLITS IT AGAIN.
// Part of truth3-money-truth §5. Each case is an organization of its own, driven through the routes a person's buttons call.
//
// Whole rows are compared (every column of the gifts, their fund lines, their books lines, the funds), never only totals, and
// at every step the books and the gifts agree on each fund.
//
// HOW IT GOES RED (planted, see the PR):
//   · splitFunds.joinParts joining nothing            every merge of a split gift
//   · its largest part not chosen as the gift's own fund   the three-part cases
//   · splitAgain not comparing the amount                  a gift changed since, then Undo
//   · throughMerges doing nothing                          a gift marked Not a gift, then put back
//   · stillFits always true                                Undo, or a merge, half way through while somebody saves
//   · noMergeNow holding nothing                           a merge while a gift is put back
//   · ownFundStays keeping none                            split another way since, then Undo
//   · joinedSince finding none                             two merges into one fund, the first undone first
//   · an Undo not noting which gifts it left               both undone, newest first, the gift changed in between
//   · holdGifts holding nothing                            two gifts of one person at the same moment
"use strict";
const bcrypt = require("bcryptjs");
const FL = require("../../shared/numbers/fundLines");
const pg = s => { let i = 0; return s.replace(/\?(?!\|)/g, () => "$" + (++i)); };

module.exports = async function fix264({ api, q, ok, run: RUN }) {
  let made = 0;
  const org = async () => {
    const key = `${RUN}${++made}`, O = `org_f264_${key}`, U = `u_f264_${key}`, mail = `wren-${key}@f264.invalid`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,onboarded_at) VALUES ($1,'Saltmarsh Commons',$1,1,'active','team','America/New_York',NOW())`, [O]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Hale','admin')`, [U, O, mail, bcrypt.hashSync("loadtest1234", 4)]);
    const t = (await api("POST", "/auth/login", null, { email: mail, password: "loadtest1234" })).body.token, id = {}, name = {};
    for (const n of ["Garden", "Choir", "Meals", "Boat"]) { id[n] = (await api("POST", "/finance/funds", t, { name: n })).body.id; name[id[n]] = n; }
    const person = async n => { const b = (await api("POST", "/donors", t, { name: n, email: `${n.split(" ")[0].toLowerCase()}-${key}@f264.invalid` })).body; return b.id || b.donor.id; };
    const D = await person("Dana Whitlow");
    const gift = async parts => {
      const lines = Object.entries(parts).map(([n, a]) => ({ fundId: id[n], amount: a })), amount = Math.round(lines.reduce((s, l) => s + l.amount * 100, 0)) / 100;
      const r = await api("POST", `/donors/${D}/gifts`, t, { amount, date: "2026-12-20", ...(lines.length > 1 ? { fundLines: lines } : { fund_id: lines[0].fundId }) });
      if (r.status > 299) throw new Error(`gift: ${r.status} ${r.text}`);
      return (r.body.gift || r.body).id;
    };
    const rows = async () => { const out = [];
      for (const s of ["SELECT * FROM gifts", "SELECT * FROM gift_fund_lines", "SELECT * FROM fin_transactions", "SELECT id, retired_at, aliases FROM fin_funds", "SELECT * FROM receipts"]) out.push(await q(`${s} WHERE org_id=$1 ORDER BY id`, [O]));
      return JSON.stringify(out).replace(/"updated_at":"[^"]*"/g, ""); };
    const by = async (sql, a) => (await q(pg(sql), a)).filter(r => Number(r.c)).map(r => `${name[r.f] || r.f} ${Number(r.c) / 100}`).sort().join(", ");
    // The gifts by fund, or what is wrong: the books say otherwise, a split of one part, parts that don't add up,
    // a gift not on its largest part's fund, another total.
    const funds = async () => {
      const g = await by(`SELECT gf.fund_id AS f, SUM(ROUND(gf.amount*100)) AS c FROM gifts g JOIN ${FL.GIFT_FUND_ROWS("g")} gf ON gf.gift_id=g.id WHERE g.org_id=? GROUP BY 1`, [O]);
      const b = await by(`SELECT x.fund_id AS f, SUM(ROUND(x.amount*100)) AS c FROM ${FL.LEDGER_FUND_ROWS()} x WHERE x.type='income' GROUP BY 1`, [O, O]);
      const odd = await q(`SELECT g.id FROM gifts g JOIN gift_fund_lines l ON l.gift_id=g.id WHERE g.org_id=$1 GROUP BY g.id HAVING COUNT(*) = 1 OR SUM(l.amount) <> g.amount`, [O]);
      const own = await q(`SELECT g.id FROM gifts g JOIN fin_transactions f ON f.gift_id=g.id AND f.org_id=g.org_id WHERE g.org_id=$1 AND f.fund_id IS DISTINCT FROM g.fund_id`, [O]);
      const top = await q(`SELECT g.id FROM gifts g JOIN gift_fund_lines l ON l.gift_id=g.id WHERE g.org_id=$1 GROUP BY g.id, g.fund_id HAVING MAX(l.amount) IS DISTINCT FROM MAX(l.amount) FILTER (WHERE l.fund_id=g.fund_id)`, [O]);
      const [s] = await q(`SELECT (SELECT SUM(total_giving) FROM donors WHERE org_id=$1)::float AS d, (SELECT COALESCE(SUM(amount),0) FROM gifts WHERE org_id=$1)::float AS g`, [O]);
      return g !== b ? `gifts ${g} but books ${b}` : odd.length ? `${odd.length} gifts whose split isn't one` : own.length ? `${own.length} gifts on another fund than their books line` : top.length ? `${top.length} split gifts not on their largest part's fund` : s.d !== s.g ? `donor ${s.d}, gifts ${s.g}` : g;
    };
    const body = (keep, gone) => ({ keeperId: id[keep], mergeIds: [].concat(gone).map(n => id[n]) });
    return { O, t, D, id, person, gift, rows, funds,
      look: (k, g) => api("POST", "/finance/funds/merge/preview", t, body(k, g)), merge: (k, g) => api("POST", "/finance/funds/merge", t, body(k, g)),
      undo: m => api("POST", `/finance/funds/merge/${m.body.mergeId}/undo`, t, {}), put: (g, b) => api("PUT", `/gifts/${g}`, t, b) };
  };
  // How many rows each table holds for the organization: what a merge or an Undo added or took anywhere.
  const TABLES = (await q(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x ON x.table_schema=c.table_schema AND x.table_name=c.table_name AND x.table_type='BASE TABLE'
                            WHERE c.table_schema='public' AND c.column_name='org_id' ORDER BY 1`)).map(r => r.t);
  const census = async O => new Map((await q(TABLES.map(t => `SELECT '${t}' AS t, COUNT(*)::int AS n FROM "${t}" WHERE org_id='${O}'`).join(" UNION ALL "))).map(r => [r.t, r.n]));
  // Before: once the setup's own audit rows and background work are done. After: every table at once, but a request's audit
  // row is saved after its answer, so that count alone waits for the row it is owed (at most 15 s) and until none has come for 0.7 s.
  const audits = async (O, owed) => {
    const read = async () => (await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1`, [O]))[0].n;
    let n = await read(), quiet = 0;
    for (let i = 0; i < 150 && (n < owed || quiet < 7); i++) { await new Promise(r => setTimeout(r, 100)); const now = await read(); quiet = now === n ? quiet + 1 : 0; n = now; }
    return n;
  };
  const before = async O => { await audits(O, 0); await require("./drainQueue").drainQueue(q, { orgId: O, scores: true }); return census(O); };
  const after1 = async (O, was) => { const all = await census(O); return all.set("fin_audit_log", await audits(O, was.get("fin_audit_log") + 1)); };
  const grew = (a, b) => [...b].filter(([t, n]) => n !== a.get(t)).map(([t, n]) => `${t} ${n - a.get(t) > 0 ? "+" : ""}${n - a.get(t)}`).sort().join(", ");

  // ── There and back: every column ────────────────────────────────────────
  const other = await org(); await other.gift({ Garden: 60, Choir: 40 });
  const theirs = await other.rows();
  for (const [what, parts, keep, gone, after, refund] of [
    ["the larger part kept", { Garden: 60, Choir: 40 }, "Garden", "Choir", "Garden 100"],
    ["the smaller part kept", { Garden: 40, Choir: 60 }, "Garden", "Choir", "Garden 100"],
    ["both merged into a third", { Choir: 60, Meals: 40 }, "Garden", ["Choir", "Meals"], "Garden 100"],
    ["three parts, two joined into the largest", { Meals: 40, Garden: 30, Choir: 30 }, "Garden", "Choir", "Garden 60, Meals 40"],
    ["three parts, all one", { Meals: 40, Garden: 30, Choir: 30 }, "Garden", ["Choir", "Meals"], "Garden 100"],
    ["cents", { Garden: 33.33, Choir: 33.34, Meals: 33.33 }, "Garden", "Choir", "Garden 66.67, Meals 33.33"],
    ["split with only one of the two", { Meals: 60, Choir: 40 }, "Garden", "Choir", "Garden 40, Meals 60"],
    ["$10 refunded before", { Garden: 40, Choir: 60 }, "Garden", "Choir", "Garden 90", 10],
  ]) {
    const k = await org(), g = await k.gift(parts), counts = what === "the larger part kept";
    if (refund) await api("POST", `/gifts/${g}/refund`, k.t, { amount: refund, date: "2026-12-21", reason: "asked" });
    const start = await k.rows(), was = await k.funds(), n0 = counts && await before(k.O);
    const m = await k.merge(keep, gone), now = await k.funds(), n1 = counts && await after1(k.O, n0), n1b = counts && await before(k.O);
    const u = m.status === 200 ? await k.undo(m) : {}, n2 = counts && await after1(k.O, n1b), same = (await k.rows()) === start;
    ok(`§5 a split gift, ${what}: merged to ${after}, and Undo restores every column`, m.status === 200 && now === after && u.status === 200 && same && (await k.funds()) === was,
      { merge: [m.status, m.body], now, undo: u.body, same });
    if (counts) ok("§5 …the merge and its Undo each write one audit row, and nothing else anywhere: nobody is emailed and nothing is queued",
      grew(n0, n1) === "fin_audit_log +1, fund_merges +1, gift_fund_lines -2" && grew(n1b, n2) === "fin_audit_log +1, gift_fund_lines +2", { merge: grew(n0, n1), undo: grew(n1b, n2) });
  }
  ok("§5 another organization's split gift, on funds with the same names, is untouched", (await other.rows()) === theirs);

  // ── What changed in between is kept ─────────────────────────────────────
  for (const [what, change, stays, after] of [
    ["its amount", (k, g) => k.put(g, { amount: 120 }), 1, "Garden 120"],
    ["its fund", (k, g) => k.put(g, { fund_id: k.id.Meals }), 1, "Meals 100"],
    ["its split", (k, g) => k.put(g, { fundLines: [{ fundId: k.id.Garden, amount: 70 }, { fundId: k.id.Boat, amount: 30 }] }), 1, "Boat 30, Garden 70"],
    ["only a note", (k, g) => k.put(g, { notes: "By hand", fund_id: k.id.Garden, fundLines: null }), 0, "Choir 40, Garden 60"],
    ["a $10 refund", (k, g) => api("POST", `/gifts/${g}/refund`, k.t, { amount: 10, date: "2026-12-21", reason: "asked" }), 0, "Choir 36, Garden 54"],
    ["gone: deleted", (k, g) => api("DELETE", `/gifts/${g}`, k.t), 0, ""],
  ]) {
    const k = await org(), g = await k.gift({ Garden: 60, Choir: 40 }), m = await k.merge("Garden", "Choir"), c = await change(k, g);
    const u = m.status === 200 ? await k.undo(m) : { body: {} }, now = await k.funds();
    ok(`§5 the gift changed after the merge (${what}): Undo ${stays ? "leaves it and says so" : "still takes back the merge"}`, m.status === 200 && c.status < 300 && now === after
      && u.body.sentence === (stays ? "Undone: Choir is back. 1 gift that was split between them has changed since, so it stays as it is." : "Undone: Choir is back, with every row that moved."), { m: m.status, c: c.status, u: u.body, now });
  }

  // ── What she reads, with several; two merges in a row ───────────────────
  {
    const k = await org(), g = [await k.gift({ Garden: 60, Choir: 40 })], one = (await k.look("Garden", "Choir")).body.sentence;
    g.push(await k.gift({ Garden: 10, Choir: 20 }), await k.gift({ Garden: 1, Choir: 2, Meals: 3 }), await k.gift({ Choir: 5 }));
    const look = (await k.look("Garden", "Choir")).body, none = (await k.look("Garden", "Boat")).body;
    ok("§5 See what moves says how many gifts are split between them, and nothing when none is", one === "Choir will merge into Garden: 1 gift line will move. 1 gift is split between them; its parts become one. You can undo it."
      && / will move\. 3 gifts are split between them; each one's parts become one\. You can undo it\.$/.test(look.sentence) && look.splitGifts === 3 && !/split/.test(none.sentence), [one, look.sentence, none.sentence]);
    const m = await k.merge("Garden", "Choir");
    for (const x of g.slice(0, 2)) await k.put(x, { amount: 200 });
    const u = m.status === 200 ? await k.undo(m) : { body: {} };
    ok("§5 …and Undo counts the ones that changed", u.body.sentence === "Undone: Choir is back. 2 gifts that were split between them have changed since, so they stay as they are." && (await k.funds()) === "Choir 7, Garden 401, Meals 3", [u.body, await k.funds()]);
  }
  {
    const k = await org(); await k.gift({ Garden: 50, Choir: 30, Meals: 20 });
    const start = await k.rows(), steps = [];
    const a = await k.merge("Garden", "Choir"); steps.push(await k.funds());
    const b = await k.merge("Meals", "Garden"); steps.push(await k.funds());
    if (b.status === 200) await k.undo(b); steps.push(await k.funds());
    if (a.status === 200) await k.undo(a);
    ok("§5 two merges in a row, undone newest first: the split is back at each step", JSON.stringify(steps) === JSON.stringify(["Garden 80, Meals 20", "Meals 100", "Garden 80, Meals 20"]) && (await k.rows()) === start, steps);
  }

  // ── Not a gift, then merged, then put back ──────────────────────────────
  for (const [parts, merges, mid] of [
    [{ Garden: 60, Choir: 40 }, [["Garden", "Choir"]], "Garden 100"], [{ Garden: 50, Choir: 30, Meals: 20 }, [["Garden", "Choir"], ["Meals", "Garden"]], "Meals 100"],
    [{ Meals: 40, Garden: 30, Choir: 30 }, [["Garden", "Choir"], ["Boat", "Meals"]], "Boat 40, Garden 60"],
  ]) {
    const k = await org(), g = await k.gift(parts), start = await k.funds();
    // what a typed gift opens (a thank-you, a task) would keep it from being decided
    await q("DELETE FROM threads WHERE org_id=$1", [k.O]); await q("UPDATE tasks SET voided_at=NOW() WHERE org_id=$1", [k.O]); await q("DELETE FROM receipts WHERE org_id=$1", [k.O]);
    const rows = await k.rows(), no = await api("POST", `/insights/review/${g}`, k.t, { decision: "not_gift" }), done = [];
    for (const [keep, gone] of merges) done.push(await k.merge(keep, gone));
    const back = await api("POST", `/insights/review/${g}/undo`, k.t, {}), now = await k.funds(), note = await k.put(g, { notes: "Hello" });
    for (const m of done.reverse()) if (m.status === 200) await k.undo(m);
    const end = await k.funds(); await q("UPDATE gifts SET notes=(SELECT x->>'notes' FROM jsonb_array_elements($2::jsonb->0) x WHERE x->>'id'=gifts.id) WHERE id=$1", [g, rows]);
    ok(`§5 a gift split ${Object.values(parts).join(", ")} marked Not a gift, ${merges.length} merge${merges.length > 1 ? "s" : ""}, then put back: ${mid}, it can be edited, and undoing the merges gives every part back`,
      no.status === 200 && back.status === 200 && now === mid && note.status === 200 && end === start && (await k.rows()) === rows, { no: no.body, back: back.body, now, note: [note.status, note.body && note.body.error], end });
  }
  {
    const k = await org(), g = await k.gift({ Garden: 60, Choir: 40 });   // as main left one: a single line, on another fund than the gift's own
    await q("DELETE FROM gift_fund_lines WHERE gift_id=$1 AND fund_id=$2", [g, k.id.Garden]); await q("UPDATE gift_fund_lines SET amount=100 WHERE gift_id=$1", [g]);
    const F = await import("../../client/src/lib/fundChoice.js"), form = F.fundFromGift({ fund_id: k.id.Garden, fund_lines: [{ fundId: k.id.Choir, amount: 100 }] });
    const e = await k.put(g, { notes: "Hello" });
    ok("§5 a gift already left with one line is an ordinary gift on that fund: it can be edited, and the save clears the line", e.status === 200 && (await k.funds()) === "Choir 100" && form.split === false && form.fund_id === k.id.Choir, [e.status, e.body && e.body.error, await k.funds(), form]);
    const two = await k.gift({ Garden: 60, Choir: 41 }), no = await k.put(two, { amount: 120 });
    ok("§5 …and a real split still has to add up", no.status === 400 && /must match/.test(no.body.error), no.body);
  }

  // ── Two budgets, two open asks: it says which, and stops ────────────────
  {
    const k = await org(); await k.gift({ Garden: 5 });
    await q("UPDATE orgs SET fiscal_year_start_month=7 WHERE id=$1", [k.O]).catch(() => null);
    const acct = (await q("SELECT id, name FROM accounts WHERE org_id=$1 AND active=TRUE AND type='expense' ORDER BY name LIMIT 2", [k.O]));
    const budget = (f, a, year, basis = null) => q("INSERT INTO budgets (id,org_id,account_id,year,amount,fund_id,basis) VALUES ($1,$2,$3,$4,100,$5,$6)", [`b_${f}_${year}_${basis}_${a}_${k.O}`, k.O, acct[a].id, year, k.id[f], basis]);
    const both = async (keep, gone) => { const a = await k.look(keep, gone), b = await k.merge(keep, gone); return a.status === 409 && b.status === 409 && a.body.sentence === b.body.sentence ? a.body.sentence : JSON.stringify([a.status, a.body, b.status, b.body]); };
    await budget("Garden", 0, 2026); await budget("Choir", 0, 2026, "calendar"); await budget("Choir", 1, 2026, "fiscal");
    const s1 = await both("Garden", "Choir");
    ok("§5 two budgets for one account and year: See what moves and Merge both say why not", s1 === `These can't be merged yet. Choir and Garden each have a 2026 budget for ${acct[0].name}. Remove one of the two, then merge.`, s1);
    await budget("Garden", 1, 2026, "fiscal"); const s2 = await both("Garden", "Choir");
    await budget("Garden", 1, 2025); await budget("Choir", 1, 2025); const s3 = await both("Garden", "Choir");
    ok("§5 …and how many more there are", s2.endsWith("then merge. There is 1 more like this.") && s3.endsWith("then merge. There are 2 more like this."), [s2, s3]);
    await q("DELETE FROM budgets WHERE org_id=$1 AND (basis IS DISTINCT FROM 'fiscal')", [k.O]); const s4 = await both("Garden", "Choir");
    const r = await api("GET", "/finance/budgets?basis=fiscal&year=2026&shape=page", k.t), page = r.body.yearName;
    ok("§5 …a fiscal year is named as the budget page names it", s4 === `These can't be merged yet. Choir and Garden each have an ${page} budget for ${acct[1].name}. Remove one of the two, then merge.` && /^FY/.test(page), [s4, r.status, page, r.text.slice(0, 300)]);
    await q("DELETE FROM budgets WHERE org_id=$1 AND fund_id=$2", [k.O, k.id.Choir]); await budget("Choir", 1, 2026, "calendar");
    ok("§5 …a fiscal year and a calendar year don't meet, so nothing stops it", (await k.look("Garden", "Choir")).status === 200);

    const ask = (d, f, stage = "asked") => q("INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,fund_id) VALUES ($1,$2,$3,'Ask',100,$4,$5)", [`o_${d}_${f}_${stage}`, k.O, d, stage, k.id[f]]);
    await ask(k.D, "Garden", "declined"); await ask(k.D, "Garden"); await ask(k.D, "Choir", "cultivating"); const a1 = await both("Garden", "Choir");
    ok("§5 two open asks to one person: it says who, and which funds", a1 === "These can't be merged yet. Dana Whitlow has an open ask for Choir and another for Garden. Close one of the two, then merge.", a1);
    const E = await k.person("Eli Marsh"); await ask(E, "Garden"); await ask(E, "Choir"); const a2 = await both("Garden", "Choir");
    ok("§5 …with one more", a2 === `${a1} There is 1 more like this.`, a2);
    const S = (() => { try { return require("../../server/finance/fundMergeSplits"); } catch { return { blocked: async () => "not built" }; } })(), L = { orgId: k.O, keeper: { id: k.id.Garden, name: "Garden" }, merged: [{ id: k.id.Choir, name: "Choir" }], keeperId: k.id.Garden, mergeIds: [k.id.Choir] };
    const a3 = await S.blocked((s, a) => q(pg(s), a), L, { seesAsks: false });
    ok("§5 …and without the Major gifts permission, no name", a3 === "These can't be merged yet. One person has an open ask for each of these funds. Close one of the two, then merge. There is 1 more like this.", a3);
    await q("DELETE FROM opportunities WHERE donor_id=$1", [k.D]); await api("DELETE", `/donors/${E}`, k.t); const a4 = await both("Garden", "Choir");
    ok("§5 …and somebody in the Trash, whose asks no screen shows, says so", a4 === "These can't be merged yet. Eli Marsh, who is in the Trash, has an open ask for Choir and another for Garden. Restore them, close one of the two, then merge.", a4);
    await q("UPDATE donors SET name='Erased', erased_at=NOW() WHERE id=$1", [E]); const a5 = await both("Garden", "Choir");
    ok("§5 …and somebody whose record was erased is never named, nor is she told to close what nobody can open", a5 === "These can't be merged. One person whose record was erased has an open ask for each of these funds.", a5);
  }

  // ── At the same moment ──────────────────────────────────────────────────
  {
    const k = await org(), g = await k.gift({ Garden: 60, Choir: 40 }), start = await k.rows(), { Client } = require("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
    try {
      const [acct] = await q("SELECT id, name FROM accounts WHERE org_id=$1 LIMIT 1", [k.O]);
      const add = f => c.query("INSERT INTO budgets (id,org_id,account_id,year,amount,fund_id) VALUES ($1,$2,$3,2026,100,$4)", [`b_${f}_${k.O}`, k.O, acct.id, k.id[f]]);
      await add("Choir"); await c.query("BEGIN"); await add("Garden");   // a colleague's budget, not saved yet
      const p = k.merge("Garden", "Choir"); await new Promise(r => setTimeout(r, 600)); await c.query("COMMIT");
      const m = await p;
      ok("§5 a budget added at that very moment: it says why, never a server error, and nothing is half merged", m.status === 409 && /each have a 2026 budget/.test(m.body.sentence) && (await k.rows()) === start, [m.status, m.body]);
      await c.query("DELETE FROM budgets WHERE org_id=$1", [k.O]);
      await c.query("SELECT pg_advisory_lock(hashtext($1))", [`gift:${g}`]);   // somebody's edit of the split gift, half way through
      const b = await k.merge("Garden", "Choir"), same = (await k.rows()) === start; await c.query("SELECT pg_advisory_unlock_all()");
      ok("§5 the split gift is being changed right now: nothing is merged, and it says to try again", b.status === 409 && same && b.body.sentence === "Somebody is changing a gift, a budget or an ask in these funds right now, so nothing was changed. Try again in a moment.", [b.status, b.body, same]);
      const two = await Promise.all([k.merge("Garden", "Choir"), k.merge("Garden", "Choir")]), good = two.find(x => x.status === 200);
      const [n] = await q("SELECT COUNT(*)::int AS n FROM fund_merges WHERE org_id=$1", [k.O]);
      const un = good ? await Promise.all([k.undo(good), k.undo(good)]) : [];
      ok("§5 Merge pressed twice at once merges once, and Undo pressed twice undoes once", two.map(x => x.status).sort().join() === "200,404" && n.n === 1 && un.map(x => x.status).sort().join() === "200,409" && (await k.rows()) === start, [two.map(x => [x.status, x.body]), n, un.map(x => x.body)]);
    } finally { await c.end(); }
  }

  // ── Half way through: a merge or its Undo is held on a budget line while somebody else saves (found by the money review) ──
  {
    const { Client } = require("pg"), c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const halfway = async (parts, first, then, before = async () => null) => {
      const k = await org(), g = await k.gift(parts), [a] = await q("SELECT id FROM accounts WHERE org_id=$1 ORDER BY id LIMIT 1", [k.O]);
      await q("INSERT INTO budgets (id,org_id,account_id,year,amount,fund_id) VALUES ($1,$2,$3,2026,5,$4)", [`bh_${k.O}`, k.O, a.id, k.id.Choir]);
      const m = await before(k, g);
      await c.query("BEGIN"); await c.query("SELECT 1 FROM budgets WHERE org_id=$1 FOR UPDATE", [k.O]);
      const x = first(k, m); await wait(350); const y = then(k, g); await wait(350); await c.query("COMMIT");
      const [one, two] = await Promise.all([x, y]);
      const put = await q("SELECT 1 FROM gifts g JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=$1 AND f.retired_at IS NOT NULL UNION ALL SELECT 1 FROM gift_fund_lines l JOIN fin_funds f ON f.id=l.fund_id WHERE l.org_id=$1 AND f.retired_at IS NOT NULL", [k.O]);
      return { k, g, one, two, now: `${await k.funds()}${put.length ? ", on a fund that was put away" : ""}` };
    };
    const CHANGED = "This gift changed while you were editing it. Open it again to see it as it is now.";
    const says = r => [r.one.status, r.two.status, r.two.body && (r.two.body.message || r.two.body.error), r.now];
    try {
      const undo = (k, m) => k.undo(m), merge = k => k.merge("Garden", "Choir"), merged = k => k.merge("Garden", "Choir");
      const a = await halfway({ Garden: 60, Choir: 40 }, undo, (k, g) => k.put(g, { amount: 120 }), merged);
      ok("§5 Undo while somebody changes the gift to $120: the gift is split again, and the edit is told to open it again", a.one.status === 200 && a.two.status === 409 && a.two.body.message === CHANGED && a.now === "Choir 40, Garden 60", says(a));
      for (const parts of [{ Garden: 40, Choir: 60 }, { Choir: 50 }]) {
        const b = await halfway(parts, merge, (k, g) => k.put(g, { notes: "Hello" })), n = Object.keys(parts).length;
        ok(`§5 a merge while a note is saved on ${n > 1 ? "the split" : "a plain"} gift: it never goes back to the fund that was put away`, b.one.status === 200 && b.two.status === 409 && b.now === `Garden ${n > 1 ? 100 : 50}`, says(b));
      }
      for (const parts of [{ Garden: 60, Choir: 40 }, { Garden: 40, Choir: 60 }]) {
        const d = await halfway(parts, merge, (k, g) => api("POST", `/insights/review/${g}/undo`, k.t, {}), async (k, g) => {
          await q("DELETE FROM threads WHERE org_id=$1", [k.O]); await q("UPDATE tasks SET voided_at=NOW() WHERE org_id=$1", [k.O]); await q("DELETE FROM receipts WHERE org_id=$1", [k.O]);
          const r = await api("POST", `/insights/review/${g}`, k.t, { decision: "not_gift" }); if (r.status !== 200) throw new Error(r.text); });
        const end = d.one.status === 200 ? (await d.k.undo(d.one), await d.k.funds()) : "";
        ok(`§5 a merge while a gift split ${Object.values(parts).join(", ")} is put back: it follows the merge, and undoing the merge splits it`, d.one.status === 200 && d.two.status === 200 && d.now === "Garden 100" && end === Object.entries(parts).map(([n, v]) => `${n} ${v}`).sort().join(", "), [...says(d), end]);
      }
      const e = await halfway({ Garden: 50 }, (k, m) => k.put(m, { fund_id: k.id.Meals }), (k, g) => k.put(g, { fund_id: k.id.Meals }), async (k, g) => g);
      const f = await org(), fg = await f.gift({ Garden: 50 }), body = { fundLines: [{ fundId: f.id.Meals, amount: 30 }, { fundId: f.id.Boat, amount: 20 }] };
      const twice = await Promise.all([f.put(fg, body), f.put(fg, body), f.put(fg, body)]);
      ok("§5 the same save pressed twice, moving or splitting the gift, is never refused", e.one.status === 200 && e.two.status === 200 && e.now === "Meals 50" && twice.every(x => x.status === 200) && (await f.funds()) === "Boat 20, Meals 30", [says(e), twice.map(x => x.status), await f.funds()]);
    } finally { await c.query("ROLLBACK").catch(() => null); await c.end(); }
  }

  // ── What Undo leaves, and what it says ──────────────────────────────────
  for (const parts of [{ Garden: 40, Choir: 60 }, { Garden: 60, Choir: 40 }]) {
    const k = await org(), g = await k.gift(parts), fund = async () => (await q("SELECT fund_id, amount::float AS a FROM fin_transactions WHERE org_id=$1", [k.O])).map(r => `${Object.keys(k.id).find(n => k.id[n] === r.fund_id)} ${r.a}`).join(", ");
    await q("DELETE FROM threads WHERE org_id=$1", [k.O]); await q("UPDATE tasks SET voided_at=NOW() WHERE org_id=$1", [k.O]); await q("DELETE FROM receipts WHERE org_id=$1", [k.O]);
    const m = await k.merge("Garden", "Choir"), no = await api("POST", `/insights/review/${g}`, k.t, { decision: "not_gift" }), u = m.status === 200 ? await k.undo(m) : {}, was = parts.Choir > 50 ? "Choir 100" : "Garden 100", line = await fund();
    const back = await api("POST", `/insights/review/${g}/undo`, k.t, {}), now = await k.funds();
    ok(`§5 marked Not a gift after the merge (${parts.Garden}, ${parts.Choir}), then Undo: its books line goes back to the fund it was on, and the gift can still be put back`, no.status === 200 && u.status === 200 && line === was && back.status === 200 && /^Garden 100$|^Choir 100$/.test(now), [u.body, line, back.body, now]);
  }
  for (const [lines, after] of [[{ Garden: 70, Meals: 30 }, "Garden 70, Meals 30"], [{ Garden: 30, Meals: 70 }, "Garden 30, Meals 70"]]) {
    const k = await org(), g = await k.gift({ Choir: 60, Meals: 40 }), m = await k.merge("Garden", "Choir");
    await k.put(g, { fundLines: Object.entries(lines).map(([n, amount]) => ({ fundId: k.id[n], amount })) });
    const u = m.status === 200 ? await k.undo(m) : { body: {} }, now = await k.funds();
    ok(`§5 split with a third fund, and split another way since (${after}): Undo leaves the gift on its own parts`, u.status === 200 && now === after
      && (lines.Garden < 50 || u.body.sentence === "Undone: Choir is back. 1 split gift has changed since, so it stays as it is."), [u.body, now]);
  }

  // ── A second merge into the same fund, and the first one undone (found by the money review, round two) ──
  const SINCE = "1 split gift has changed since, so it stays as it is.", KEPT = "1 gift that was split between them has changed since, so it stays as it is.";
  const aside = async k => { await q("DELETE FROM threads WHERE org_id=$1", [k.O]); await q("UPDATE tasks SET voided_at=NOW() WHERE org_id=$1", [k.O]); await q("DELETE FROM receipts WHERE org_id=$1", [k.O]); };
  const not = (k, g) => api("POST", `/insights/review/${g}`, k.t, { decision: "not_gift" }), putBack = (k, g) => api("POST", `/insights/review/${g}/undo`, k.t, {});
  const line = async k => (await q("SELECT f.fund_id, f.amount::float AS a, u.retired_at FROM fin_transactions f LEFT JOIN fin_funds u ON u.id=f.fund_id WHERE f.org_id=$1", [k.O])).map(r => `${Object.keys(k.id).find(n => k.id[n] === r.fund_id)} ${r.a}${r.retired_at ? ", put away" : ""}`).join(", ");
  for (const [parts, second, mid, says, end] of [
    [{ Choir: 40, Boat: 30 }, ["Garden", "Boat"], "Garden 70", SINCE, "Boat 30, Garden 40"], [{ Choir: 30, Boat: 40 }, ["Garden", "Boat"], "Garden 70", SINCE, "Boat 40, Garden 30"],
    [{ Choir: 40, Boat: 30, Meals: 20 }, ["Garden", "Boat"], "Garden 70, Meals 20", SINCE, "Boat 30, Garden 40, Meals 20"], [{ Choir: 30, Boat: 40, Meals: 20 }, ["Garden", "Boat"], "Garden 70, Meals 20", SINCE, "Boat 40, Garden 30, Meals 20"],
    [{ Choir: 40, Boat: 30, Garden: 20 }, ["Garden", "Boat"], "Garden 90", KEPT, "Boat 30, Garden 60"],
  ]) {
    const k = await org(), g = await k.gift(parts), plain = await k.gift({ Choir: 5 }), whole = async () => (await k.funds()), a = await k.merge("Garden", "Choir"), b = await k.merge(...second);
    await api("DELETE", `/gifts/${plain}`, k.t);
    const u = await k.undo(a), now = await whole(), v = await k.undo(b), last = await whole();
    ok(`§5 split ${Object.entries(parts).map(([n, v]) => `${n} ${v}`).join(", ")}, two merges, the first undone first: the money of the second stays with it, she is told, and undoing the second gives it back`,
      [a, b, u, v].every(r => r.status === 200) && now === mid && u.body.sentence === `Undone: Choir is back. ${says}` && last === end && (await k.put(g, { notes: "Hello" })).status === 200, [u.body, now, v.body, last]);
  }
  // FIX-170: the kept fund was itself merged later. Its own merge comes off first: the older Undo says so, and changes nothing until then.
  for (const [what, gone, chain] of [["the kept fund was merged later", ["Choir"], ["Boat", "Garden"]], ["two merges, then a third merge still standing", ["Choir", "Boat"], ["Meals", "Garden"]]]) {
    const k = await org(); await k.gift({ Choir: 40, Boat: 30 }); await k.gift({ Choir: 5 }); const start = await k.rows(), done = [];
    for (const n of gone) done.push(await k.merge("Garden", n));
    const last = await k.merge(...chain), were = await k.rows(), no = [];
    for (const m of done) no.push(await k.undo(m));
    const same = (await k.rows()) === were, all = [await k.undo(last)]; for (const m of done.reverse()) all.push(await k.undo(m));
    ok(`§5 ${what}: an older merge can't be undone before it, she is told which one, nothing changes, and newest first gives every column back`,
      no.every(r => r.status === 409 && r.body.sentence === `Garden was merged into ${chain[0]} after this. Undo that merge first.`) && same && all.every(r => r.status === 200 && /with every row that moved\.$/.test(r.body.sentence)) && (await k.rows()) === start, [no.map(r => r.body), same, all.map(r => r.body)]);
  }
  // the second merge is undone first, as it should be, but couldn't split the gift: the part still holds the money of both
  for (const [what, parts, between, mid] of [
    ["its amount changed", { Choir: 40, Boat: 30 }, (k, g) => k.put(g, { amount: 80 }), "Garden 80"], ["its amount changed, Boat's the larger part", { Choir: 30, Boat: 40 }, (k, g) => k.put(g, { amount: 80 }), "Garden 80"],
    ["its amount changed, with a third part", { Choir: 40, Boat: 30, Meals: 10 }, (k, g) => k.put(g, { amount: 90, fundLines: [{ fundId: k.id.Garden, amount: 80 }, { fundId: k.id.Meals, amount: 10 }] }), "Garden 80, Meals 10"],
  ]) {
    const k = await org(), g = await k.gift(parts), a = await k.merge("Garden", "Choir"), b = await k.merge("Garden", "Boat"), c = await between(k, g), v = await k.undo(b);
    const at = await k.funds(), u = await k.undo(a), now = await k.funds();
    ok(`§5 two merges, then ${what}, and the second one's Undo has to leave the gift: the first one's leaves it too, and both say so`, [a, b, c, v, u].every(r => r.status === 200) && at === mid && now === mid
      && v.body.sentence === `Undone: Boat is back. ${KEPT}` && u.body.sentence === `Undone: Choir is back. ${SINCE}`, [v.body, at, u.body, now]);
  }
  {
    const k = await org(), g = await k.gift({ Choir: 40, Boat: 30 }), a = await k.merge("Garden", "Choir"); await k.merge("Garden", "Boat"); await api("DELETE", `/gifts/${g}`, k.t);
    const u = await k.undo(a); ok("§5 …and a gift that was deleted since is never counted as one that stayed", u.status === 200 && u.body.sentence === "Undone: Choir is back, with every row that moved.", u.body);
  }
  {
    const k = await org(), g = await k.gift({ Choir: 5 }); await k.merge("Garden", "Choir").then(async a => { await k.merge("Garden", "Boat"); const u = await k.undo(a);
      ok("§5 …a gift that was never split goes back whole, whatever was merged after it", (await k.funds()) === "Choir 5" && u.body.sentence === "Undone: Choir is back, with every row that moved.", [g, u.body, await k.funds()]); });
  }
  {
    const k = await org(), g = await k.gift({ Choir: 40, Boat: 30 }); await aside(k);
    const a = await k.merge("Garden", "Choir"), b = await k.merge("Garden", "Boat"), n = await not(k, g), u = await k.undo(a), l = await line(k), v = await k.undo(b), back = await putBack(k, g);
    ok("§5 …and marked Not a gift in between: its books line stays too, and the gift can still be put back", n.status === 200 && u.status === 200 && l === "Garden 70" && v.status === 200 && back.status === 200 && (await k.funds()) === "Garden 70", [u.body, l, await line(k), await k.funds()]);
  }
  {
    const k = await org(), g = await k.gift({ Boat: 40, Choir: 30, Garden: 30 }); await aside(k);
    const a = await k.merge("Garden", "Choir"), n = await not(k, g), b = await k.merge("Meals", "Boat"), u = await k.undo(a), l = await line(k);
    ok("§5 a books line left behind never goes back to a fund that was put away since, and she is told it stayed", [n, b, u].every(r => r.status === 200) && l === "Garden 100" && u.body.sentence === `Undone: Choir is back. ${KEPT}`, [u.body, l]);
  }
  for (const parts of [{ Choir: 50 }, { Garden: 40, Choir: 60 }]) {
    const k = await org(), g = await k.gift(parts); await aside(k);
    const a = await k.merge("Garden", "Choir"), n = await not(k, g), u = await k.undo(a), b = await k.merge("Garden", "Choir"), back = await putBack(k, g), v = await k.undo(b), now = await k.funds();
    ok(`§5 ${parts.Garden ? "a split" : "a plain"} gift, merged, marked Not a gift, the merge undone and made again, put back, undone: the gift and its books line are on one fund`, [n, u, back, v].every(r => r.status === 200) && now === `Garden ${parts.Garden ? 100 : 50}`, [u.body, v.body, now]);
  }
  // Two gifts of one person: a merge, or its Undo, has changed one and waits for the other, which somebody is saving. Each held what the other needed.
  {
    const { Client } = require("pg"), c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
    const wait = ms => new Promise(r => setTimeout(r, ms));
    try {
      for (const what of ["a merge", "its Undo"]) {
        const k = await org(); await k.gift({ Garden: 40, Choir: 60 }); const g = await k.gift({ Choir: 25 }), m = what === "a merge" ? null : await k.merge("Garden", "Choir");
        await q("INSERT INTO donor_drift (org_id, donor_id, assessment, computed_for) VALUES ($1,$2,'{}','2026-12-29') ON CONFLICT DO NOTHING", [k.O, k.D]);
        await c.query("BEGIN"); await c.query("SELECT 1 FROM gifts WHERE id=$1 FOR UPDATE", [g]);
        const p = m ? k.undo(m) : k.merge("Garden", "Choir"); await wait(1500);
        const saved = await c.query("UPDATE gifts SET notes='Hello' WHERE id=$1", [g]).then(() => "saved", e => e.message); await c.query("COMMIT");
        const r = await p; ok(`§5 a gift is saved while ${what} moves another gift of the same person: both go through`, saved === "saved" && r.status === 200, [saved, r.status, r.body]);
      }
    } finally { await c.query("ROLLBACK").catch(() => null); await c.end(); }
  }
};
