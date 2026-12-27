// tests/atlas15-same-number.test.js · ATLAS-15. ATLAS SAYS THE SAME NUMBER THE SCREEN SAYS, AND WRITES NOTHING
// WITHOUT A YES. It guards money (a gift written only on a confirm, to the cent; a refund never in a divisor) and the
// numbers a director acts on.
//
//   §1 each count family (item 1): Atlas's number is the screen's own, on the walk-org shape: tasks assigned to a
//      teammate, a task on a deleted person and a done one beside hers (the shape behind 108 vs 75), donors and
//      contacts and an organization, a refund in the fiscal year, gifts waiting to be thanked, a monthly plan. Each
//      answer ends "Same as the <screen>: N" and links to that screen. As the admin and as the officer.
//   §2 a refund is not a gift (item 3): the average gift is the Annual report's (total ÷ gifts), Cornelius's $1,110
//      refunded in full is in neither the total nor the divisor, and he is not a giver this year.
//   §3 a gift only on a confirm (item 2): a bare tap writes nothing and returns the confirm sheet (amount to the cent,
//      date, person, fund, her words); Confirm writes $6,345.50 through recordGift; two look-alike suggestions show
//      as one in the bell and its count, and "They're two gifts" keeps both.
//   §4 "What should I do today?" (item 4): This week's five, then the Thread's Today, names with a reason and a step,
//      each opening the person; nothing written. It is the first suggested question.
//   §5 a follow-up keeps its context (item 5): "And how many in October?" is the November question for October;
//      with nothing before it, one short question back.
//   §6 no invented rate (item 6): under Home's floor of 20 people in either year, retention is "too small to call a trend", with
//      the counts and no percentage.
//   §7 AI on and AI off say the same figures.
//
// HOW IT GOES RED (planted, ATLAS-15 report): on main, §1 tasks/people/unthanked are refused or say another
// definition; askEngine counting `amount > 0` rows puts the refunded gift in §2's divisor ($133.33, not $200);
// voice.js taking `card.cents` from the model's "$6,345" makes §3 record $6,345.00; dropping readConfirm from the
// Atlas yes makes §3's bare tap write a gift.
// Standard scratch stack (tests/README.md), against $BASE. Sends nothing.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, api, civilPlusDays } = require("./helpers");

const ORG = "org_atl15";
const PW = "atlas15-pass-1";
const ADMIN = "wren@atl15.test", OFFICER = "osric@atl15.test";
const num = s => { const m = /([\d,]+(?:\.\d+)?)/.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

async function seed() {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,ai_enabled)
           VALUES ($1,'Atlas Fifteen Trust (test)','atl15',1,'active','team','America/New_York',NOW(),false)`, [ORG]);
  const hash = bcrypt.hashSync(PW, 4);
  for (const [id, email, name, role] of [["u_atl15_wren", ADMIN, "Wren Ashdown", "admin"], ["u_atl15_osric", OFFICER, "Osric Penhallow", "staff"]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [id, ORG, email, hash, name, role]);
}

(async () => {
  console.log("ATLAS-15: the same number as the screen, and nothing written without a yes\n");
  await seed();
  const login = async email => (await api("POST", "/auth/login", null, { email, password: PW })).body.token;
  const admin = await login(ADMIN), officer = await login(OFFICER);
  ok("the admin and the officer sign in", !!admin && !!officer);
  const ask = async (tok, text, followsId) => ((await api("POST", "/atlas", tok, { text, ...(followsId ? { followsId } : {}) })).body || {}).request || {};
  const line0 = R => ((R.lines || [])[0]) || {};
  const person = async (name, extra = {}) => (await api("POST", "/donors", admin, { name, email: `${name.split(" ")[0].toLowerCase()}@atl15.invalid`, ...extra })).body;
  const idOf = b => b && (b.id || (b.donor && b.donor.id));
  const give = async (donorId, amount, date) => { const r = await api("POST", `/donors/${donorId}/gifts`, admin, { amount, date, type: "cash" }); return r.body && (r.body.gift || r.body); };

  // ── the walk-org shape ───────────────────────────────────────────────────
  const today = civilPlusDays(0);
  const ida = idOf(await person("Ida Thornbury", { personTypes: ["donor"] }));
  const bram = idOf(await person("Bram Okonkwo-Hale", { personTypes: ["donor"] }));
  const corn = idOf(await person("Cornelius Wexford", { personTypes: ["donor"] }));
  const gone = idOf(await person("Petra Gone-Away", { personTypes: ["donor"] }));
  const cont = idOf(await person("Lark Contactson", { personTypes: ["contact"] }));
  ok("the people are made", ![ida, bram, corn, gone, cont].some(x => !x), { ida, bram, corn, gone, cont });
  await give(ida, 100, today);
  await give(bram, 300, civilPlusDays(-2));
  const cg = await give(corn, 1110, civilPlusDays(-3));
  const rf = await api("POST", `/gifts/${cg && cg.id}/refund`, admin, { amount: 1110, reason: "Card dispute (test)" });
  ok("Cornelius's $1,110 is refunded in full", rf.status < 300, rf.body);
  // Tasks: hers overdue (2), a teammate's overdue (1), a deleted person's overdue (1), done overdue (1), hers today (1).
  const task = async (body, tok = admin) => (await api("POST", "/tasks", tok, { type: "call", ...body })).body;
  await task({ title: "Call Ida about the spring visit", due: civilPlusDays(-4), donorId: ida });
  await task({ title: "Write to Bram", due: civilPlusDays(-1), donorId: bram });
  await task({ title: "Osric's call", due: civilPlusDays(-2), donorId: bram, assignedTo: "u_atl15_osric" });
  await task({ title: "Call Petra", due: civilPlusDays(-5), donorId: gone });
  const done = await task({ title: "Already done", due: civilPlusDays(-6), donorId: ida });
  const doneId = done && (done.id || (done.task && done.task.id));
  await api("POST", `/tasks/${doneId}/complete`, admin, {});
  await task({ title: "Thank Ida today", due: today, donorId: ida });
  await api("DELETE", `/donors/${gone}`, admin);

  // ── §1 EACH COUNT FAMILY ─────────────────────────────────────────────────
  console.log("§1 each count is the screen's");
  for (const [role, tok] of [["admin", admin], ["officer", officer]]) {
    const counts = (await api("GET", "/tasks/counts?scope=mine", tok)).body || {};
    const R1 = await ask(tok, "How many tasks are overdue?");
    const L1 = line0(R1);
    ok(`§1 ${role}: overdue tasks are the Tasks page's (${counts.overdue}), said with the screen and linked`,
      num(L1.line) === counts.overdue && new RegExp(`Same as the Tasks page: ${counts.overdue} overdue`).test(L1.line) && L1.link && L1.link.tab === "tasks", { line: L1.line, link: L1.link, counts });
    const R2 = await ask(tok, "How many tasks are due today?");
    ok(`§1 ${role}: today's tasks are the Tasks page's (${counts.today})`, num(line0(R2).line) === counts.today && /Same as the Tasks page/.test(line0(R2).line), line0(R2).line);
    if (role === "admin") ok("§1 the old count (any owner, deleted people, done) is not what Atlas says: the page's 2 overdue, not 4", counts.overdue === 2 && num(L1.line) === 2, { counts, line: L1.line });
    const rc = ((await api("GET", "/donors?roleCounts=1&limit=1", tok)).body || {}).roleCounts || {};
    for (const [text, key, screen] of [["How many people do we have?", "everyone", "Everyone"], ["How many donors do we have?", "donors", "Donors"], ["How many contacts do we have?", "contacts", "Contacts"]]) {
      const L = line0(await ask(tok, text));
      ok(`§1 ${role}: "${text}" is the ${screen} tab's ${rc[key]}`, num(L.line) === rc[key] && new RegExp(`Same as the ${screen} tab: ${rc[key]}`).test(L.line) && L.link && L.link.tab === "people", { line: L.line, rc });
    }
    const annual = (await api("GET", "/reports/annual?yearMode=fiscal", tok)).body || {};
    const Lg = line0(await ask(tok, "How many people gave this fiscal year?"));
    ok(`§1 ${role}: fiscal-year givers are the Annual report's ${annual.uniqueDonors}`, num(Lg.line) === annual.uniqueDonors && /Annual report/.test(Lg.line), { line: Lg.line, uniqueDonors: annual.uniqueDonors });
    const bk = ((await api("GET", "/acknowledgments/backlog", tok)).body || {}).waiting || {};
    const Lu = line0(await ask(tok, "How many gifts are waiting to be thanked?"));
    ok(`§1 ${role}: unthanked gifts are Acknowledgments' ${bk.n}, with its dollars`, num(Lu.line) === bk.n && /Acknowledgments/.test(Lu.line) && Lu.line.includes(require("../server/money/cents").formatCentsPlain(Number(bk.cents))), { line: Lu.line, bk });
    const hl = ((await api("GET", "/recurring/movement", tok)).body || {}).headline || {};
    const Lr = line0(await ask(tok, "How many recurring donors do we have?"));
    ok(`§1 ${role}: recurring plans are the Recurring headline's ${hl.plans}`, num(Lr.line) === Number(hl.plans || 0) && /Recurring/.test(Lr.line), { line: Lr.line, hl });
  }
  const La = line0(await ask(admin, "How many lapsed donors do we have?"));
  // ATLAS-16 item 3: "lapsed" is the Fundraising page's LYBUNT in the fiscal year, and the rolling list is named apart.
  ok("§1 lapsed says which definition, by its on-screen name", /^Lapsed, the way the Fundraising page and Reports count it, is LYBUNT\./.test(La.line) && /fiscal year/.test(La.line) && /The Donors list's Lapsed filter is a different list/.test(La.line), La.line);

  // ── §2 A REFUND IS NOT A GIFT ────────────────────────────────────────────
  console.log("\n§2 a refund never enters a divisor");
  const annual = (await api("GET", "/reports/annual?yearMode=fiscal", admin)).body || {};
  const Lavg = line0(await ask(admin, "What is our average gift this fiscal year?"));
  ok("§2 the Annual report's average is total ÷ gifts: $400 ÷ 2 = $200 (Cornelius's refunded $1,110 in neither)", Number(annual.avgGift) === 200, { avgGift: annual.avgGift, total: annual.total, giftCount: annual.giftCount });
  ok("§2 Atlas's average gift is the report's $200, not $133.33 (the refunded gift in the divisor)", /\$200(?:\.00)?\b/.test(Lavg.line), Lavg.line);
  ok("§2 Cornelius is not a giver this year (2 givers, not 3)", Number(annual.uniqueDonors) === 2, annual.uniqueDonors);

  // ── §3 A GIFT ONLY ON A CONFIRM ──────────────────────────────────────────
  console.log("\n§3 a gift only on a confirm, to the cent");
  // With AI on the card's amount came from the model's words ("$6,345"); her own words hold the cents (giftConfirm.exactCents).
  let GC = null; try { GC = require("../server/atlas/giftConfirm"); } catch (e) { /* main: no such module */ }
  ok("§3 the model's \"$6,345\" is read back to her own $6,345.50 (the AI-on path that dropped the cents)", !!GC && GC.exactCents(634500, "Bram Okonkwo-Hale gave $6,345.50 today") === 634550
    && GC.exactCents(500000, "she gave $5,000") === 500000 && GC.exactCents(700000, "she gave $6,345.50") === 700000, GC && GC.exactCents(634500, "gave $6,345.50 today"));
  const gifts = async () => (await q(`SELECT amount::text a, date::text d FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at`, [ORG, bram])).map(r => [r.a, r.d]);
  const before = (await gifts()).length;
  const R3 = await ask(admin, "Bram Okonkwo-Hale gave $6,345.50 today");
  const g3 = (R3.lines || []).find(l => l.kind === "gift");
  ok("§3 Atlas readies the gift as $6,345.50 and waits", !!g3 && g3.waits && /6,345\.50/.test(g3.line), R3.lines);
  const bare = await api("POST", `/atlas/actions/${g3 && g3.id}/yes`, admin, {});
  ok("§3 a bare tap writes nothing and answers with the confirm step", bare.status === 409 && (await gifts()).length === before && bare.body.sheet
    && bare.body.sheet.amount === "$6,345.50" && bare.body.sheet.cents === 634550 && bare.body.sheet.date === today && bare.body.sheet.donor.id === bram
    && !!bare.body.sheet.fund && /6,345\.50/.test(bare.body.sheet.source), bare.body);
  const bad = await api("POST", `/atlas/actions/${g3 && g3.id}/yes`, admin, { cardToken: g3 && g3.token, confirm: { amount: "six thousand-ish", date: today } });
  ok("§3 an amount that isn't money is refused, nothing written", bad.status === 400 && bad.body.error === "bad_amount" && (await gifts()).length === before, bad.body);
  const late = await api("POST", `/atlas/actions/${g3 && g3.id}/yes`, admin, { cardToken: g3 && g3.token, confirm: { amount: "$6,345.50", date: civilPlusDays(1) } });
  ok("§3 a date after today is refused", late.status === 400 && late.body.error === "future_date", late.body);
  const yes = await api("POST", `/atlas/actions/${g3 && g3.id}/yes`, admin, { cardToken: g3 && g3.token, confirm: { amount: "$6,345.50", date: civilPlusDays(-1) } });
  const after = await gifts();
  ok("§3 Confirm writes exactly $6,345.50 on the day she chose, once", yes.status === 200 && after.length === before + 1 && after[after.length - 1][0] === "6345.50" && after[after.length - 1][1].slice(0, 10) === civilPlusDays(-1), { status: yes.status, after });
  const [via] = await q(`SELECT idempotency_key, created_by FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at DESC LIMIT 1`, [ORG, bram]);
  ok("§3 through the Add Gift route (recordGift), stamped with her", !!via && /^voice:/.test(via.idempotency_key || "") && via.created_by === "u_atl15_wren", via);
  // The same gift suggested again after it was recorded: the confirm step says so when it opens, and writes nothing.
  const again = (((await ask(officer, "Bram Okonkwo-Hale gave $6,345.50 yesterday")).lines) || []).find(l => l.kind === "gift");
  const sh2 = again ? await api("GET", `/atlas/actions/${again.id}/confirm`, officer) : { status: 0, body: {} };
  ok("§3 a suggestion of a gift already recorded says so when its confirm step opens", !!again && (sh2.status === 409 && /already recorded/.test(sh2.body.sentence || "") && (await gifts()).length === before + 1), { again: again && again.line, sh2: sh2.body });
  // Look-alikes: the same person, the same dollars, within three days.
  const T1 = await ask(admin, "Ida Thornbury gave $250 today");
  const T2 = await ask(admin, "Ida Thornbury gave $250.40 today");
  const t1 = (T1.lines || []).find(l => l.kind === "gift"), t2 = (T2.lines || []).find(l => l.kind === "gift");
  const bell = (await api("GET", "/atlas/activity", admin)).body || {};
  const shown = (bell.items || []).filter(i => i.kind === "gift" && i.waits);
  ok("§3 two look-alike suggestions show as one, saying another looks like it", shown.length === 1 && shown[0].id === (t1 && t1.id) && /Another suggestion looks like this one/.test(shown[0].alikeLine || ""), shown);
  ok("§3 the bell's count is the panel's list", bell.waiting === (bell.items || []).filter(i => i.waits).length, { waiting: bell.waiting, items: (bell.items || []).filter(i => i.waits).map(i => i.line) });
  const sh = (await api("GET", `/atlas/actions/${t1 && t1.id}/confirm`, admin)).body || {};
  ok("§3 the confirm step names the look-alike", sh.sheet && sh.sheet.alike.length === 1 && sh.sheet.alike[0].id === (t2 && t2.id), sh);
  const sep = await api("POST", `/atlas/actions/${t2 && t2.id}/separate`, admin, {});
  const bell2 = (await api("GET", "/atlas/activity", admin)).body || {};
  ok("§3 \"They're two gifts\" keeps both, each waiting for its own confirm", sep.status === 200 && (bell2.items || []).filter(i => i.kind === "gift" && i.waits).length === 2, bell2.items && bell2.items.map(i => i.line));
  const all = await api("POST", `/atlas/${T2.id}/all`, admin, {});
  ok("§3 Do all leaves a gift waiting for its confirm", all.status < 300 && (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount IN (250, 250.40)`, [ORG, ida]))[0].n === 0, all.body && all.body.request && all.body.request.lines);

  // ── §4 WHAT SHOULD I DO TODAY? ───────────────────────────────────────────
  console.log("\n§4 what should I do today");
  const wrote = async () => (await q(`SELECT (SELECT COUNT(*) FROM tasks WHERE org_id=$1) + (SELECT COUNT(*) FROM gifts WHERE org_id=$1) + (SELECT COUNT(*) FROM interactions WHERE org_id=$1) AS n`, [ORG]))[0].n;
  const w0 = await wrote();
  const [five, threads] = await Promise.all([api("GET", "/home/five", admin), api("GET", "/threads?scope=mine", admin)]);
  const R4 = await ask(admin, "What should I do today?");
  const L4 = line0(R4), ppl = (L4.answer && L4.answer.people) || [];
  const fiveIds = ((five.body || {}).open || []).map(f => f.donorId);
  const threadIds = ((threads.body || {}).list || []).filter(t => ["overdue", "today"].includes(t.band)).map(t => t.donorId);
  ok("§4 answered, never refused", L4.kind === "answer" && L4.state === "done" && ppl.length > 0, L4);
  ok("§4 This week's five first, then the Thread's Today", ppl.every((p, i) => i < fiveIds.length ? fiveIds.includes(p.donorId) : threadIds.includes(p.donorId)), { ppl: ppl.map(p => p.donorId), fiveIds, threadIds });
  ok("§4 each is a name, with a reason and a step, and opens the person", ppl.every(p => p.name && p.donorId && /\. .+\./.test(p.reason || "")), ppl);
  ok("§4 Atlas proposes; it wrote nothing", (await wrote()) === w0, { w0, now: await wrote() });
  // The fleet asked in Home's Ask box: its chip posts to /ask, which said "Steward can't answer \"should\" yet".
  const H4 = (await api("POST", "/ask", admin, { text: "What should I do today?" })).body || {};
  ok("§4 Home's Ask box answers it too, with the same people, writing nothing", H4.answered === true && !H4.refused
    && JSON.stringify((H4.who || []).map(w => w.donorId)) === JSON.stringify(ppl.map(p => p.donorId)) && (await wrote()) === w0, { H4: { answered: H4.answered, sentence: H4.sentence }, ppl: ppl.map(p => p.donorId) });
  const AT = await import("../shared/atlas.js");
  const HL = await import("../shared/homeLead.js");
  ok("§4 it is the first suggested question, in Atlas and in Home's Ask box (in and out of season)", AT.SUGGESTED_QUESTIONS && AT.SUGGESTED_QUESTIONS[0] === "What should I do today?"
    && HL.tries({})[0] === "What should I do today?" && HL.tries({ season: true })[0] === "What should I do today?", { atlas: AT.SUGGESTED_QUESTIONS, home: HL.tries({}) });

  // ── §5 A FOLLOW-UP KEEPS ITS CONTEXT ─────────────────────────────────────
  console.log("\n§5 follow-ups");
  const Rn = await ask(admin, "How much did we raise in November 2026?");
  const Ro = await ask(admin, "And in October 2026?", Rn.id);
  const direct = await ask(admin, "How much did we raise in October 2026?");
  ok("§5 \"And in October?\" is the November question for October", line0(Ro).kind === "answer" && line0(Ro).line === line0(direct).line, { follow: line0(Ro).line, direct: line0(direct).line });
  const Rq = await ask(admin, "And in October?");
  ok("§5 with nothing before it, one short question back, never a refusal", /\?/.test(line0(Rq).line) && !/can't read that/.test(line0(Rq).line), line0(Rq).line);

  // ── §6 NO INVENTED RATE ──────────────────────────────────────────────────
  console.log("\n§6 too small to call a trend");
  const L6 = line0(await ask(admin, "Why did retention change this year?"));
  ok("§6 under 20 people: too small to call a trend, the counts and no percentage", /too small to call a trend/.test(L6.line) && !/\d+(?:\.\d+)?%/.test(L6.line) && /of the \d+ (?:person|people) who gave/.test(L6.line), L6.line);

  // The fleet's repro came from Home's follow-up chip, "Why did retention change this year?" (POST /why/ask, retention).
  const W6 = (await api("POST", "/why/ask", admin, { key: "retention" })).body || {};
  ok("§6 Home's Why answer says the same: too small to call a trend, no percentage anywhere", /too small to call a trend/.test(W6.sentence || "")
    && !/\d+(?:\.\d+)?%/.test(JSON.stringify({ s: W6.sentence, r: W6.reasons, c: W6.cantSee })), { sentence: W6.sentence, reasons: W6.reasons });

  // FIX-92 item 5 (fleet, 25 Dec): Home said "1 of 9" while Atlas couldn't work retention out and put it at 0%. Red on main:
  // the agent's figure read value "not enough on file to say" with 0% behind it, its reasons gave a rate of the Why
  // engine's own, and code's answer had other words than Home's.
  const fyStart = (() => { const t = civilPlusDays(0), y = Number(t.slice(0, 4)); return Number(t.slice(5, 7)) >= 7 ? y : y - 1; })();
  for (let i = 0; i < 9; i++) {
    await q(`INSERT INTO donors (id,org_id,name,created_by) VALUES ($1,$2,$3,'system:test')`, [`d_atl15_ly${i}`, ORG, `Lastyear Giver ${i}`]);
    for (const d of [`${fyStart}-02-10`, ...(i ? [] : [civilPlusDays(0)])]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by) VALUES ($1,$2,$3,40,$4,'cash','system:test')`, [`g_atl15_${i}_${d}`, ORG, `d_atl15_ly${i}`, d]);
  }
  const card = ((await api("GET", "/home/cards", admin)).body || {}).retention || {};
  const PCT = /\d+(?:\.\d+)?\s?(?:%|percent\b)/;
  const Lr = line0(await ask(admin, "What's our retention rate?"));
  ok("§6 Home gives the counts and no percent", card.thin === true && card.rate === null && card.prior === 9 && card.retained === 1 && card.sentence && !PCT.test(card.sentence + card.floorWhy), card);
  ok("§6 Atlas says Home's sentence and Home's reason, word for word, and no percent", String(Lr.line).includes(card.sentence) && Lr.line.includes(card.floorWhy) && !PCT.test(Lr.line), { line: Lr.line, card });
  const user = JSON.parse(Buffer.from(admin.split(".")[1], "base64url").toString());
  const cx = () => ({ req: { user, headers: { authorization: `Bearer ${admin}` } }, query: require("../db").query, orgId: ORG, today: civilPlusDays(0), me: { id: "u_atl15_wren", name: "Wren Ashdown", role: "admin" },
    get: async p => { const r = await api("GET", p, admin); return { status: r.status, body: r.body }; }, figureDeps: {}, privacy: { on: false, clientIds: new Set() }, screen: {}, figures: { n: 0, by: new Map() }, people: new Map(), lists: [], lastList: null });
  const { runTool } = require("../server/atlas/agent/tools");
  for (const [tool, input] of [["figure", { name: "retention_rate", period: "this_year" }], ["reasons", { topic: "retention" }]]) {
    const c = cx(), r = (await runTool(tool, input, c)).result, kept = [...c.figures.by.values()];
    ok(`§6 the agent's ${tool} hands over Home's two counts and words, and no percent`, String(r.retention).startsWith(card.sentence) && r.retention.includes(card.floorWhy)
      && kept.some(f => f.count === card.retained) && kept.some(f => f.count === card.prior) && !kept.some(f => f.kind === "percent") && !PCT.test(JSON.stringify(r)), { r, kept });
  }

  // ── §7 AI ON SAYS THE SAME ───────────────────────────────────────────────
  console.log("\n§7 AI on, the same figures");
  const offLines = [];
  for (const t of ["How many tasks are overdue?", "How many donors do we have?", "How many gifts are waiting to be thanked?"]) offLines.push(line0(await ask(admin, t)).line);
  await q(`UPDATE orgs SET ai_enabled=true WHERE id=$1`, [ORG]);
  const onLines = [];
  for (const t of ["How many tasks are overdue?", "How many donors do we have?", "How many gifts are waiting to be thanked?"]) onLines.push(line0(await ask(admin, t)).line);
  await q(`UPDATE orgs SET ai_enabled=false WHERE id=$1`, [ORG]);
  ok("§7 the figures are the same with AI on and off", onLines.every((l, i) => num(l) === num(offLines[i]) && num(l) != null), { offLines, onLines });

  await closeDb().catch(() => {});
  summary();
})().catch(async e => { ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false); await closeDb().catch(() => {}); summary(); });
