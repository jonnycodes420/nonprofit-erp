// tests/atlas-negative-never-writes.test.js · ATLAS-21 item 1. A NEGATIVE BUTTON ON AN ATLAS CARD WRITES NOTHING, EVER.
//
// Invariant: Not now, Discard and Dismiss on any Atlas card write nothing (no row, no audit row), and a yes writes only
// with the card's own token, once, and never after a no.
//
// Jarvis (7 to 8 Dec, staging, org_stagewalk): "Officer framing, tap to record card, tester clicked Not now, Atlas
// recorded it anyway (Pledged $6,070 to $16,070), its Undo did not remove it." The audit trail: POST /atlas at
// 08:16:17, then POST /atlas/actions/<id>/yes at 08:16:23 (no Not now ever reached the server), then the line's Undo
// at 08:16:31, which answered 200 and left the $10,000 pledge on file. Two holes: a pledge was money written on one
// click with no confirm (gifts have one since ATLAS-15), and the yes and the no each read the card and wrote it back
// on their own, so a yes in flight beside a Not now wrote anyway; and Atlas's Undo only knew how to remove a gift.
//
// On an org of its own (made-up people), with a loopback stand-in model reading her words into steps:
//   §1  every card type (pledge, gift, receipt and thank-you, a personal detail kept as a note, the follow-up and
//       draft proposal): Not now / Discard / Dismiss writes no row and no audit row, and a yes sent after it with
//       the card's token writes nothing.
//   §2  double clicks: two Not nows; two yeses (one pledge, never two).
//   §3  a yes racing a Not now, twelve times: never a pledge with a no that was taken, and never two answers.
//   §4  a yes without the card's token, or with another card's, writes nothing; a pledge yes without her confirm
//       writes nothing and shows the confirm step; Do all never records money and does only the cards it was shown.
//   §5  the pledge's Undo removes the pledge it wrote (the fleet's "its Undo did not remove it").
//   §6  the officer (staff): the same card, the same Not now that writes nothing, and her own confirmed Record.
// Planted defects (each turns a section red): cardToken.decide answering { ok: true } every time is §1's "yes after
// Not now" and §3's race; the pledge branch taken out of undoAction (routes/atlas.js) is §5. Sends nothing.
"use strict";
const http = require("http");
const net = require("net");
const bcrypt = require("bcryptjs");

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const ORG = "org_atlas21neg", ADMIN = "atlas21neg-admin@fixture.test", USER = "u_atlas21neg", OFFICER = "atlas21neg-officer@fixture.test";
const sys = "'system:test','test'";

// ── THE STAND-IN MODEL: her words, read into steps ──────────────────────────
const step = o => ({ kind: "other", who: "", target: "", amount_words: "", when_words: "", how: "", words: "", ...o });
const READS = [
  [/approve a \$10,000 pledge/, { steps: [step({ kind: "pledge", who: "Fenwick Holdings", amount_words: "$10,000", words: "approve a $10,000 pledge from Fenwick Holdings" })] }],
  [/pledged \$(\d+)/, said => ({ steps: [step({ kind: "pledge", who: "Fenwick Holdings", amount_words: "$" + /pledged \$(\d+)/.exec(said)[1], words: said })] })],
  [/^Fenwick gave \$2,500/, { steps: [step({ kind: "gift", who: "Fenwick Holdings", amount_words: "$2,500", words: "Fenwick gave $2,500" }),
    step({ kind: "send_receipt", who: "Fenwick Holdings", words: "send the receipt and thank-you" })] }],
  [/^Fenwick's director/, { steps: [step({ kind: "personal_detail", who: "Fenwick Holdings", words: "Fenwick's director is going through a divorce" })] }],
  [/^Remind me/, { steps: [step({ kind: "reminder", who: "Fenwick Holdings", when_words: "next week", words: "Remind me next week to call Fenwick" })] }],
];

(async () => {
  const PORT = await freePort(), MOCK = await freePort(), SINK = await freePort();
  process.env.PORT = String(PORT);
  process.env.BASE = `http://localhost:${PORT}`;
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
  if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
  process.env.DISABLE_BACKGROUND_TICKS = "1";
  process.env.DISABLE_RATE_LIMIT = "1";
  process.env.SESSION_CACHE_TTL_MS = "0";
  process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
  process.env.RESEND_API_KEY = "re_dummy_local";
  process.env.RESEND_BASE_URL = `http://localhost:${SINK}`;
  process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
  process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
  process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
  process.env.ANTHROPIC_API_KEY = "sk-ant-atlas21-standin";
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${MOCK}`;
  const { ok, summary, login, api, q, closeDb, civilToday, untilReady } = require("./helpers");

  const MAIL = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", () => { MAIL.push(b);
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); }); });
  const mock = http.createServer((req, res) => {
    let body = ""; req.on("data", d => { body += d; });
    req.on("end", () => {
      const send = (code, x) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(x)); };
      if (!req.url.startsWith("/v1/messages")) return send(404, {});
      let x = {}; try { x = JSON.parse(body); } catch { /* empty */ }
      const name = x.tools && x.tools[0] && x.tools[0].name;
      const user = (x.messages || []).map(m => (typeof m.content === "string" ? m.content : (m.content || []).map(c => c.text || "").join("\n"))).join("\n");
      const said = (/What she said: (.*)$/m.exec(user) || [])[1] || "";
      const hit = READS.find(([re]) => re.test(said));
      const input = name === "atlas_read" ? (hit ? (typeof hit[1] === "function" ? hit[1](said) : hit[1]) : { steps: [] }) : {};
      send(200, { id: "msg_standin", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "tool_use",
        usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: "tu_1", name, input }] });
    });
  });
  await new Promise(r => mock.listen(MOCK, r));
  await new Promise(r => sink.listen(SINK, r));
  console.log("atlas-negative-never-writes (ATLAS-21 item 1)");
  require("../server.js");
  await untilReady();

  // ── THE FIXTURE ─────────────────────────────────────────────────────────
  for (const t of ["atlas_card_decisions", "atlas_actions", "voice_memos", "agent_writes", "agent_drafts", "agent_runs", "agent_instructions", "pledges", "receipts", "interactions", "tasks", "gifts"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  const rest = await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name NOT IN ('orgs','fin_audit_log')`).catch(() => []);
  for (let pass = 0; pass < 2; pass++) for (const r of rest) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  const today = civilToday();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled,legal_name,ein,onboarded_at)
           VALUES ($1,'Negative Harbor','atlas21-negative',1,'active','team','America/New_York',NOW(),true,'Negative Harbor Inc','12-3456789',NOW())`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Walk Account','admin'),('u_atlas21neg_off',$2,$5,$4,'Odile Officer','staff')`,
    [USER, ORG, ADMIN, bcrypt.hashSync("loadtest1234", 4), OFFICER]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name) VALUES
           ('d_a21_fen',$1,'Fenwick Holdings, Inc.','fenwick.holdings@fixture.test','active','["donor","organization"]'::jsonb,${sys})`, [ORG]);
  const tok = await login(ADMIN);
  ok("fixture admin signed in", !!tok, tok);
  await api("POST", "/onboarding/complete", tok, {}).catch(() => {});
  const startAudit = (await q(`SELECT COALESCE(MAX(created_at), NOW() - interval '1 day') AS at FROM fin_audit_log WHERE org_id=$1`, [ORG]))[0].at;

  // What the org holds that a card could write, and the audit rows that say a record was made.
  const written = async () => (await q(`SELECT
      (SELECT COUNT(*) FROM pledges WHERE org_id=$1)::int AS pledges,
      (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts,
      (SELECT COUNT(*) FROM receipts WHERE org_id=$1)::int AS receipts,
      (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS notes,
      (SELECT COUNT(*) FROM tasks WHERE org_id=$1)::int AS tasks,
      (SELECT COUNT(*) FROM agent_drafts WHERE org_id=$1)::int AS drafts`, [ORG]))[0];
  const created = async () => (await q(`SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1 AND created_at > $2 AND action='created'
      AND entity_type IN ('pledge','gift','receipt','interaction','task')`, [ORG, startAudit]))[0].n;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ask = async text => { const r = await api("POST", "/atlas", tok, { text }); return (r.body && r.body.request) || {}; };
  const lineOf = (req, kind) => (req.lines || []).find(l => l.kind === kind) || null;
  const yes = (l, extra) => api("POST", `/atlas/actions/${l.id}/yes`, tok, { cardToken: l.token, ...(extra || {}) });
  const no = l => api("POST", `/atlas/actions/${l.id}/no`, tok, {});
  const pledgeConfirm = { confirm: { amount: "$10,000", date: today } };

  // ── §1 EVERY CARD: THE NEGATIVE WRITES NOTHING ──────────────────────────
  console.log("\n§1 every card type: the negative button writes nothing");
  const P = await ask("Acting as the officer for Fenwick Holdings, approve a $10,000 pledge from Fenwick Holdings.");
  const pl = lineOf(P, "pledge");
  ok("§1 the fleet's words make a pledge card that waits, with its own token", !!pl && pl.waits && /^\$10,000 pledge from Fenwick Holdings, Inc\.: tap to record\.$/.test(pl.line) && typeof pl.token === "string" && pl.token.length >= 20, P.lines);
  const w0 = await written(), a0 = await created();
  const n1 = await no(pl);
  ok("§1 pledge: Not now is taken", n1.status === 200, n1.body);
  const y1 = await yes(pl, pledgeConfirm);
  ok("§1 pledge: a yes after Not now (with its token and her confirm) is refused in a sentence", y1.status === 409 && /Not now/.test((y1.body && y1.body.sentence) || ""), y1.body);
  ok("§1 pledge: nothing was written, and no audit row says a record was made", same(await written(), w0) && (await created()) === a0, { now: await written(), w0 });

  const G = await ask("Fenwick gave $2,500. Send the receipt.");
  const gl = lineOf(G, "gift"), rl = lineOf(G, "receipt");
  ok("§1 a gift card and a receipt-and-thank-you card wait", !!gl && gl.waits && !!rl && rl.waits && !!gl.token && !!rl.token, G.lines);
  await no(rl); await no(gl);
  const yg = await yes(gl, { confirm: { amount: "$2,500", date: today } }), yr = await yes(rl);
  ok("§1 gift and thank-you: yeses after Not now are refused", yg.status === 409 && yr.status === 409, { yg: yg.body, yr: yr.body });
  ok("§1 gift and thank-you: no gift, no receipt, nothing mailed, no audit row", same(await written(), w0) && (await created()) === a0 && MAIL.length === 0, { now: await written(), mail: MAIL.length });

  const H = await ask("Fenwick's director is going through a divorce, keep it quiet.");
  const hl = lineOf(H, "held_back");
  ok("§1 a personal detail waits, held back", !!hl && hl.waits && !!hl.token, H.lines);
  const dh = await api("POST", `/atlas/actions/${hl && hl.id}/dismiss`, tok, {});
  const yh = await yes(hl);
  ok("§1 Discard on the held-back detail is taken, and Keep as a note after it is refused", dh.status === 200 && yh.status === 409, { dh: dh.body, yh: yh.body });
  ok("§1 the note: nothing was written", same(await written(), w0) && (await created()) === a0, await written());

  const T = await ask("Remind me next week to call Fenwick.");
  ok("§1 the follow-up waits as a proposal for Save", !!(T.proposal && T.proposal.id) && !T.proposal.savedAt, T.proposal);
  const dt = await api("POST", `/atlas/${T.id}/discard`, tok, {});
  const st = await api("POST", `/atlas/${T.id}/save`, tok, { proposalId: T.proposal && T.proposal.id });
  ok("§1 the task: Discard is taken, and Save after it writes nothing", dt.status === 200 && st.status === 409 && same(await written(), w0) && (await created()) === a0, { dt: dt.status, st: st.body, now: await written() });

  // ── §2 DOUBLE CLICKS ────────────────────────────────────────────────────
  console.log("\n§2 double clicks");
  const P2 = await ask("Fenwick pledged $300 for the spring.");
  const p2 = lineOf(P2, "pledge");
  const [nn1, nn2] = await Promise.all([no(p2), no(p2)]);
  ok("§2 two Not nows at once: one is taken, nothing is written", [nn1.status, nn2.status].includes(200) && same(await written(), w0) && (await created()) === a0, { a: nn1.status, b: nn2.status });
  const P3 = await ask("Fenwick pledged $400 for the spring.");
  const p3 = lineOf(P3, "pledge");
  const [yy1, yy2] = await Promise.all([yes(p3, { confirm: { amount: "$400", date: today } }), yes(p3, { confirm: { amount: "$400", date: today } })]);
  const pledges400 = (await q(`SELECT COUNT(*)::int n FROM pledges WHERE org_id=$1 AND ROUND(amount)=400`, [ORG]))[0].n;
  ok("§2 two Records at once write one pledge, never two", pledges400 === 1 && [yy1.status, yy2.status].filter(s => s === 200).length === 1, { a: yy1.status, b: yy2.status, pledges400 });
  const replay = await yes(p3, { confirm: { amount: "$400", date: today } });
  ok("§2 the same yes sent again later writes nothing", replay.status === 409 && (await q(`SELECT COUNT(*)::int n FROM pledges WHERE org_id=$1 AND ROUND(amount)=400`, [ORG]))[0].n === 1, replay.body);

  // ── §3 A YES RACING A NOT NOW ───────────────────────────────────────────
  console.log("\n§3 a yes racing a Not now");
  const bad = [];
  let yesWon = 0, noWon = 0;
  for (let i = 0; i < 12; i++) {
    const amt = 500 + i;
    const R = await ask(`Fenwick pledged $${amt} for the spring.`);
    const l = lineOf(R, "pledge");
    const order = i % 2 ? [() => no(l), () => yes(l, { confirm: { amount: `$${amt}`, date: today } })] : [() => yes(l, { confirm: { amount: `$${amt}`, date: today } }), () => no(l)];
    const [a, b] = await Promise.all(order.map(f => f()));
    const [ry, rn] = i % 2 ? [b, a] : [a, b];
    const n = (await q(`SELECT COUNT(*)::int n FROM pledges WHERE org_id=$1 AND ROUND(amount)=$2`, [ORG, amt]))[0].n;
    if (rn.status === 200 && n > 0) bad.push({ amt, why: "Not now was taken and a pledge was written", ry: ry.status, rn: rn.status });
    if (ry.status === 200 && rn.status === 200) bad.push({ amt, why: "both answers were taken" });
    if (ry.status === 200 && n !== 1) bad.push({ amt, why: "a yes taken without exactly one pledge", n });
    if (ry.status === 200) yesWon++; if (rn.status === 200) noWon++;
  }
  ok("§3 twelve races: Not now taken never comes with a pledge, and only one answer is ever taken", bad.length === 0 && yesWon + noWon === 12, { bad, yesWon, noWon });

  // ── §4 NO TOKEN, NO CONFIRM, DO ALL ─────────────────────────────────────
  console.log("\n§4 the token, the confirm and Do all");
  const P4 = await ask("Fenwick pledged $700 for the spring.");
  const p4 = lineOf(P4, "pledge");
  const w4 = await written();
  const t0 = await api("POST", `/atlas/actions/${p4.id}/yes`, tok, pledgeConfirm);
  const t1 = await api("POST", `/atlas/actions/${p4.id}/yes`, tok, { cardToken: p2.token, ...pledgeConfirm });
  const t2 = await api("POST", `/voice/memos/${P4.id}/cards/x/yes`, tok, {});
  ok("§4 a yes with no token, or another card's, writes nothing", t0.status === 409 && t1.status === 409 && t2.status === 404 && same(await written(), w4), { t0: t0.body, t1: t1.body });
  const t3 = await yes(p4);
  ok("§4 a pledge yes without her confirm writes nothing and shows the confirm step (amount, due day, person)", t3.status === 409 && same(await written(), w4)
    && t3.body.sheet && t3.body.sheet.kind === "pledge" && t3.body.sheet.amount === "$700" && t3.body.sheet.donor && t3.body.sheet.donor.id === "d_a21_fen", t3.body);
  const t4 = await yes(p4, { confirm: { amount: "$700", date: today } });
  ok("§4 the token is given back after a refused yes, and her confirmed yes records it", t4.status === 200 && (await written()).pledges === w4.pledges + 1, t4.body);
  const G5 = await ask("Fenwick gave $2,500. Send the receipt.");
  const g5 = lineOf(G5, "gift"), r5 = lineOf(G5, "receipt"), w5 = await written();
  const all0 = await api("POST", `/atlas/${G5.id}/all`, tok, {});
  ok("§4 Do all with no cards shown records nothing (money waits for its own confirm; the rest for its token)", all0.status === 200 && same(await written(), w5) && MAIL.length === 0, { all0: all0.body && all0.body.failed, now: await written() });
  await no(r5);
  const all1 = await api("POST", `/atlas/${G5.id}/all`, tok, { tokens: { [g5.id]: g5.token, [r5.id]: r5.token } });
  ok("§4 Do all after Not now on the thank-you, with every token shown, still writes nothing", all1.status === 200 && same(await written(), w5) && MAIL.length === 0, await written());

  // ── §5 THE PLEDGE'S UNDO REMOVES THE PLEDGE ─────────────────────────────
  console.log("\n§5 Undo");
  const P6 = await ask("Acting as the officer for Fenwick Holdings, approve a $10,000 pledge from Fenwick Holdings.");
  const p6 = lineOf(P6, "pledge");
  const y6 = await yes(p6, pledgeConfirm);
  const [made] = await q(`SELECT id, idempotency_key AS key, due_date FROM pledges WHERE org_id=$1 AND ROUND(amount)=10000`, [ORG]);
  const done6 = y6.body && y6.body.request && lineOf(y6.body.request, "pledge");
  ok("§5 her confirmed Record writes the pledge, and its line offers Undo", y6.status === 200 && !!made && !!done6 && done6.undoable, { y6: y6.body, made });
  const u6 = await api("POST", `/atlas/actions/${p6.id}/undo`, tok, {});
  const [left] = await q(`SELECT id FROM pledges WHERE org_id=$1 AND id=$2`, [ORG, made && made.id]);
  ok("§5 the line's Undo removes exactly that pledge", u6.status === 200 && !left, { u6: u6.status, left });

  // FIX-96: the step that runs after a save can reach the line before her tap has marked its card (seen once in CI: the
  // line read "Already recorded" and had no Undo). The same order on purpose: her tap's own pledge, its card still waiting.
  const keyOf = async l => { const [a] = await q(`SELECT request_id, card_id FROM atlas_actions WHERE id=$1`, [l.id]); return `voice:${a.request_id}:${a.card_id}`; };
  ok("§5 her tap's pledge carries its own card's name", !!made && made.key === await keyOf(p6), made);
  const settled = async (text, n, { key, tapped } = {}) => {
    const l = lineOf(await ask(text), "pledge");
    if (tapped) await q(`INSERT INTO atlas_card_decisions (org_id, memo_id, card_id, decision, decided_by) SELECT org_id, request_id, card_id, 'yes', $2 FROM atlas_actions WHERE id=$1`, [l.id, USER]);
    const w = await api("POST", "/donors/d_a21_fen/pledges", tok, { amount: String(n), dueDate: today, ...(key ? { idempotencyKey: await keyOf(l) } : {}) });
    let a = null;
    for (let i = 0; i < 80 && !(a && a.state !== "waiting"); i++) { await new Promise(r => setTimeout(r, 50)); [a] = await q(`SELECT state, undoable, line FROM atlas_actions WHERE id=$1`, [l.id]); }
    return { l, id: w.body && w.body.id, a };
  };
  const own = await settled("Fenwick pledged $4321", 4321, { key: true, tapped: true });
  ok("§5 the step first: the line still says she recorded it, with its Undo", own.a.state === "done" && own.a.undoable === true && own.a.line === "Recorded the $4,321 pledge.", own);
  const uo = await api("POST", `/atlas/actions/${own.l.id}/undo`, tok, {});
  ok("§5 and that Undo removes exactly that pledge", uo.status === 200 && !!own.id && !(await q(`SELECT id FROM pledges WHERE id=$1`, [own.id])).length, uo.body);
  const other = await settled("Fenwick pledged $4322", 4322);
  ok("§5 a pledge somebody typed on the profile is still not this line's to undo", other.a.state === "done" && other.a.undoable === false && /^Already recorded/.test(other.a.line), other);
  const uoth = await api("POST", `/atlas/actions/${other.l.id}/undo`, tok, {});
  ok("§5 and an Undo sent anyway leaves it on file", uoth.status === 409 && (await q(`SELECT id FROM pledges WHERE id=$1`, [other.id])).length === 1, uoth.body);
  const sent = await settled("Fenwick pledged $4323", 4323, { key: true });
  ok("§5 nor is one sent with this card's name by anything but her tap", sent.a.state === "done" && sent.a.undoable === false && /^Already recorded/.test(sent.a.line), sent);
  await q(`DELETE FROM pledges WHERE id = ANY($1)`, [[other.id, sent.id]]);

  // ── §6 THE OFFICER ──────────────────────────────────────────────────────
  console.log("\n§6 the officer");
  const off = await login(OFFICER);
  const askAs = async (t, text) => ((await api("POST", "/atlas", t, { text })).body || {}).request || {};
  const O = await askAs(off, "Acting as the officer for Fenwick Holdings, approve a $10,000 pledge from Fenwick Holdings.");
  const o1 = lineOf(O, "pledge"), w6 = await written();
  const on = await api("POST", `/atlas/actions/${o1 && o1.id}/no`, off, {});
  const oy = await api("POST", `/atlas/actions/${o1 && o1.id}/yes`, off, { cardToken: o1 && o1.token, ...pledgeConfirm });
  ok("§6 officer: the card waits with its token; Not now is taken and the yes after it writes nothing", !!o1 && !!o1.token && on.status === 200 && oy.status === 409 && same(await written(), w6), { on: on.status, oy: oy.body });
  const O2 = await askAs(off, "Fenwick pledged $800 for the spring.");
  const o2 = lineOf(O2, "pledge");
  const oyes = await api("POST", `/atlas/actions/${o2 && o2.id}/yes`, off, { cardToken: o2 && o2.token, confirm: { amount: "$800", date: today } });
  ok("§6 officer: her confirmed Record writes one pledge", oyes.status === 200 && (await written()).pledges === w6.pledges + 1, oyes.body);

  ok("nothing was mailed by any card", MAIL.length === 0, MAIL.length);
  await closeDb();
  mock.close(); sink.close();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
