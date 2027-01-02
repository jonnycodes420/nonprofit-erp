// tests/voice1-tell-steward.test.js · VOICE-1. TALK FOR 30 SECONDS, AND THE PAPERWORK IS DONE.
//
// Donor data, money and email in one suite. A memo goes through one model call
// (a stand-in here, answering with a fixed read) and Steward files it:
//   §1 "Lunch with Margaret, loved the barn tour, wants to give to the new
//      arena, circle back in March" logs one lunch on Margaret, puts a March
//      step on her Thread, notes Arena Fund interest, drafts an email, and
//      sends nothing;
//   §2 a memo with a dollar amount is a confirm card and records no money
//      until the yes; an amount the memo never said is no card at all;
//   §3 a health detail is a flagged suggestion and nothing about it is filed
//      until it is accepted, even when the model puts it in the summary;
//   §4 two Margarets: nothing is written (and no model is asked) until one is
//      picked;
//   §5 with AI off the memo is a note on the chosen person and nothing else;
//   §6 Undo removes everything the memo did;
//   §7 FIX-198: "Undo all of it" takes back what it can and names what is still
//      on file and why, never "Undone" over a gift that stayed.
//
// It boots server.js IN-PROCESS (like capture1-zero-day) because the model is
// a stand-in: ANTHROPIC_BASE_URL points at a local server.
//
// Planted defects that turned this red: the money card recorded as a gift on
// the memo (§2), the sensitive screen returning nothing (§3), the which-check
// removed (§4), the AI-off branch filing a whole conversation (§5), and Undo
// skipping the run's writes (§6). §7 fails on main, and goes red when undoRequest
// (server/atlas/undo.js) ignores a refusal again.
"use strict";

const http = require("http");
const bcrypt = require("bcryptjs");

const PORT = Number(process.env.MATRIX_PORT || 5699);
const MOCK = Number(process.env.CALENDAR_MOCK_PORT || 5618);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_dummy_local";
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || "http://localhost:5602";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
process.env.ANTHROPIC_API_KEY = "sk-ant-voice1-standin";
process.env.ANTHROPIC_BASE_URL = `http://localhost:${MOCK}`;

// Every request this process makes to the outside, so §1 can prove nothing went out.
const OUTBOUND = [];
const realFetch = globalThis.fetch;
let hold = null;   // §7: { path, reached(), go }, one POST kept waiting, so a Record is still under way
globalThis.fetch = async (url, opts) => { const u = String(url && url.url || url); OUTBOUND.push(u); if (hold && opts && opts.method === "POST" && u.endsWith(hold.path)) { const h = hold; hold = null; h.reached(); await h.go; } return realFetch(url, opts); };

let holdQ = null;   // §7: { when(sql, args), reached(), go }, one read whose answer is kept waiting, so its writer works from an old list
const DB = require("../db"), realQuery = DB.query;
DB.query = async (sql, args) => { const r = await realQuery(sql, args); if (holdQ && holdQ.when(sql, args || [])) { const h = holdQ; holdQ = null; h.reached(); await h.go; } return r; };

const { ok, summary, login, api, q, closeDb, civilToday } = require("./helpers");

const ORG = "org_voice1", SLUG = "voice1-test", ADMIN = "voice1-admin@example.org", USER = "u_voice1";
const sys = "'system:test','test'";

// ── THE STAND-IN MODEL ─────────────────────────────────────────────────────
const queued = [], queuedSteps = [];
const sentToModel = [];
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const send = (code, j) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
    if (req.url.startsWith("/v1/messages")) {
      sentToModel.push(body);
      if (body.includes('"atlas_read"')) return send(200, { id: "msg_standin", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "tool_use", id: "tu_1", name: "atlas_read", input: { steps: queuedSteps.shift() || [] } }] });
      return send(200, { id: "msg_standin", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "tool_use",
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "tool_use", id: "tu_1", name: "memo_actions", input: queued.shift() || read({}) }] });
    }
    send(404, {});
  });
});
const read = o => ({ how: "", when: "", summary: "", people: [], follow_ups: [], interests: [], email: { subject: "", body: "" },
  money: [], contact: [], sensitive: [], ...o });

const TABLES = ["voice_memos", "agent_writes", "agent_drafts", "agent_runs", "agent_instructions", "ai_log", "threads", "interactions", "tasks",
  "opportunities", "pledges", "fin_transactions", "gifts", "donors", "user_sessions", "users", "fin_funds", "ai_usage", "ai_fallbacks"];
async function reset() {
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  // Whatever else a write touched (a gift's ledger rows, a score), so a red run leaves nothing for the next one.
  const rest = await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'orgs'`).catch(() => []);
  for (let pass = 0; pass < 2; pass++) for (const r of rest) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}
const count = async (sql, args = [ORG]) => (await q(sql, args))[0].n;

(async () => {
  console.log("voice1-tell-steward (VOICE-1)");
  await new Promise(r => mock.listen(MOCK, r));
  require("../server.js");
  await require("./helpers").untilReady();   // FIX-57: the server says when boot is done
  await reset();

  const pw = bcrypt.hashSync("loadtest1234", 4);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled)
           VALUES ($1,'Voice One Stables',$2,1,'active','team','America/New_York',NOW(),false)`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [USER, ORG, ADMIN, pw]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f_v1_gen',$1,'General Operating',false),('f_v1_arena',$1,'Arena Fund',true)`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name) VALUES
           ('d_v1_marg',$1,'Margaret Hale','margaret@example.org','active','["donor"]'::jsonb,${sys}),
           ('d_v1_james',$1,'James Whitford','james@example.org','active','["donor"]'::jsonb,${sys})`, [ORG]);
  const tok = await login(ADMIN);
  ok("fixture admin signed in", !!tok, tok);
  const today = civilToday();
  const [ty, tm] = today.split("-").map(Number);
  const march = `${tm >= 3 ? ty + 1 : ty}-03-01`;

  // ── §1 the lunch ──────────────────────────────────────────────────────────
  console.log("\n§1 the lunch memo");
  const LUNCH = "Lunch with Margaret, loved the barn tour, wants to give to the new arena, circle back in March";
  queued.push(read({ how: "lunch", summary: "Lunch with Margaret. She loved the barn tour and wants to give to the new arena.", people: ["Margaret"],
    follow_ups: [{ label: "Circle back with Margaret about the arena", when: "in March", quote: "circle back in March" }],
    interests: [{ words: "the new arena", quote: "wants to give to the new arena" }],
    email: { subject: "Thank you for lunch", body: "Dear Margaret, thank you for lunch and for coming out to see the barn. I will be in touch in March about the arena." } }));
  const out0 = OUTBOUND.length;
  const m1 = await api("POST", "/voice/memos", tok, { text: LUNCH, source: "speech" });
  ok("§1 the memo is filed", m1.status === 201 && !!m1.body.memo, m1.status === 201 ? m1.body.memo && m1.body.memo.status : m1.body);
  const memo1 = m1.body.memo || {};
  const lunches = await q(`SELECT id, type, date, note, metadata FROM interactions WHERE org_id=$1 AND donor_id='d_v1_marg' AND type='meeting'`, [ORG]);
  ok("§1 one lunch on Margaret, dated today, with the memo it came from", lunches.length === 1 && String(lunches[0].date).slice(0, 10) === today
    && /^Lunch with Margaret/.test(lunches[0].note) && !/^Lunch\. Lunch/.test(lunches[0].note) && lunches[0].metadata && lunches[0].metadata.memoId === memo1.id && lunches[0].metadata.how === "lunch", lunches);
  const [thr] = await q(`SELECT next_step_label, due_date FROM threads WHERE org_id=$1 AND donor_id='d_v1_marg' AND closed_at IS NULL`, [ORG]);
  ok("§1 a step on her Thread for early March, counted from her words", !!thr && String(thr.due_date).slice(0, 10) === march && /Circle back/.test(thr.next_step_label), { thr, march });
  const [tg] = await q(`SELECT tags FROM donors WHERE id='d_v1_marg'`);
  ok("§1 the new arena is the Arena Fund, noted as her interest", JSON.stringify(tg.tags).includes("Interest: Arena Fund"), tg.tags);
  const drafts1 = await q(`SELECT id, status, subject FROM agent_drafts WHERE org_id=$1 AND donor_id='d_v1_marg'`, [ORG]);
  ok("§1 one email drafted, waiting, and on the yes side of the screen", drafts1.length === 1 && drafts1[0].status === "pending"
    && (memo1.waiting || []).some(c => c.kind === "draft" && c.draftId === drafts1[0].id && c.state === "waiting"), { drafts1, waiting: memo1.waiting });
  const [run1] = await q(`SELECT sent FROM agent_runs WHERE org_id=$1`, [ORG]);
  const outside = OUTBOUND.slice(out0).filter(u => !u.startsWith(process.env.BASE) && !u.startsWith("http://127.0.0.1") && !u.startsWith(process.env.ANTHROPIC_BASE_URL));
  ok("§1 nothing was sent: the run sent 0 and no request left the process", !!run1 && run1.sent === 0 && outside.length === 0, { run1, outside });
  // (Logging a conversation also asks for the wealth score's two sentences, as any logged touch does; that is not the memo.)
  const memoReads = () => sentToModel.filter(b => b.includes('"memo_actions"'));
  ok("§1 one memo read, and it carried the memo", memoReads().length === 1 && memoReads()[0].includes("barn tour"), sentToModel.map(b => b.slice(0, 120)));
  const [vm1] = await q(`SELECT text, source, ai FROM voice_memos WHERE id=$1`, [memo1.id]);
  ok("§1 the memo itself is kept as said, with no audio", !!vm1 && vm1.text === LUNCH && vm1.source === "speech" && vm1.ai === "on", vm1);
  ok("§1 the done list says what was done", (memo1.done || []).length >= 3 && memo1.done.every(d => d.outcome === "done"), memo1.done);
  const [ins1] = await q(`SELECT persona FROM agent_instructions WHERE org_id=$1`, [ORG]);
  ok("§1 planned with the Notes persona", !!ins1 && ins1.persona === "notes", ins1);

  // ── §2 an amount is a card ────────────────────────────────────────────────
  console.log("\n§2 money waits for a yes");
  const COFFEE = "Coffee with James Whitford. He is thinking about $5,000 for the Arena Fund next year.";
  queued.push(read({ how: "coffee", summary: "Coffee with James.", people: ["James Whitford"],
    money: [{ kind: "interest", fund_words: "Arena Fund", quote: "thinking about $5,000 for the Arena Fund" },
            { kind: "gift", fund_words: "", quote: "He gave $900 last week" }] }));   // hostile: never said
  const m2 = await api("POST", "/voice/memos", tok, { text: COFFEE });
  const memo2 = m2.body.memo || {};
  const cards2 = (memo2.waiting || []).filter(c => c.kind === "money");
  ok("§2 one card: Log interest in a $5,000 gift to the Arena Fund", m2.status === 201 && cards2.length === 1 && cards2[0].cents === 500000
    && /\$5,000 gift to the Arena Fund/.test(cards2[0].title), cards2);
  const money0 = await count(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1) + (SELECT COUNT(*) FROM pledges WHERE org_id=$1) + (SELECT COUNT(*) FROM opportunities WHERE org_id=$1) AS n`);
  ok("§2 no money is written before the yes (no gift, pledge or proposal)", Number(money0) === 0, money0);
  const yes = await api("POST", `/voice/memos/${memo2.id}/cards/${cards2[0] && cards2[0].id}/yes`, tok, {});
  const prop = await q(`SELECT id FROM opportunities WHERE org_id=$1 AND donor_id='d_v1_james'`, [ORG]).catch(() => []);
  const note = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_v1_james' AND type='note' AND note LIKE 'Interest in a $5,000%'`, [ORG]);
  ok("§2 her yes logs the interest, and records no gift", yes.status === 200 && (prop.length === 1 || note.length === 1)
    && Number(await count(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`)) === 0, { s: yes.status, b: yes.body && yes.body.error, prop, note });
  const again = await api("POST", `/voice/memos/${memo2.id}/cards/${cards2[0] && cards2[0].id}/yes`, tok, {});
  ok("§2 a second yes does nothing", again.status === 409, again.status);

  // ── §3 a health detail ────────────────────────────────────────────────────
  console.log("\n§3 a personal detail is never filed silently");
  const VISIT = "Visit with James Whitford. His wife is recovering from surgery. He wants to hear about the scholarship program.";
  queued.push(read({ how: "visit", people: ["James Whitford"],
    summary: "Visit with James. His wife is recovering from surgery. He wants to hear about the scholarship program.",   // hostile: the model filed it
    follow_ups: [{ label: "Send James the scholarship update", when: "next week", quote: "He wants to hear about the scholarship program" }],
    email: { subject: "Good to see you", body: "Dear James, I hope your wife is recovering from surgery well. More on the scholarship soon." } }));
  const m3 = await api("POST", "/voice/memos", tok, { text: VISIT });
  const memo3 = m3.body.memo || {};
  const flag = (memo3.waiting || []).find(c => c.kind === "sensitive");
  ok("§3 the detail is a flagged suggestion, worded neutrally", m3.status === 201 && !!flag && flag.state === "waiting" && !/surgery|wife/i.test(flag.neutral) && flag.category === "health", memo3.waiting);
  const leak = await count(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND (note ILIKE '%surgery%' OR metadata::text ILIKE '%surgery%'))
    + (SELECT COUNT(*) FROM agent_drafts WHERE org_id=$1 AND body ILIKE '%surgery%') + (SELECT COUNT(*) FROM threads WHERE org_id=$1 AND next_step_label ILIKE '%surgery%')
    + (SELECT COUNT(*) FROM tasks WHERE org_id=$1 AND title ILIKE '%surgery%') + (SELECT COUNT(*) FROM voice_memos WHERE org_id=$1 AND text ILIKE '%surgery%') AS n`);
  ok("§3 nothing about it is filed: not the conversation, the draft, the Thread or the memo as kept", Number(leak) === 0, leak);
  const [visit] = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_v1_james' AND type='meeting' AND note LIKE 'Visit%'`, [ORG]);
  ok("§3 the rest of the visit is still logged", !!visit && /scholarship/.test(visit.note), visit);
  const keep = await api("POST", `/voice/memos/${memo3.id}/cards/${flag && flag.id}/yes`, tok, {});
  const saved = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_v1_james' AND type='note' AND note=$2`, [ORG, flag && flag.neutral]);
  ok("§3 saved, it is the neutral words on the record, and still never the detail", keep.status === 200 && saved.length === 1
    && Number(await count(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND note ILIKE '%surgery%'`)) === 0
    && !JSON.stringify(keep.body).includes("surgery"), { s: keep.status, saved });

  // ── §4 two Margarets ──────────────────────────────────────────────────────
  console.log("\n§4 two Margarets");
  await q(`INSERT INTO donors (id,org_id,name,stage,created_by,created_by_name) VALUES ('d_v1_marg2',$1,'Margaret Ostrander','active',${sys})`, [ORG]);
  const before4 = await count(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1) + (SELECT COUNT(*) FROM voice_memos WHERE org_id=$1)
    + (SELECT COUNT(*) FROM agent_instructions WHERE org_id=$1) + (SELECT COUNT(*) FROM threads WHERE org_id=$1) AS n`);
  const calls4 = memoReads().length;
  const CALL = "Call with Margaret, she wants the spring newsletter.";
  const w = await api("POST", "/voice/memos", tok, { text: CALL });
  const after4 = await count(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1) + (SELECT COUNT(*) FROM voice_memos WHERE org_id=$1)
    + (SELECT COUNT(*) FROM agent_instructions WHERE org_id=$1) + (SELECT COUNT(*) FROM threads WHERE org_id=$1) AS n`);
  ok("§4 Steward asks which Margaret, with each one's last gift and last contact", w.status === 200 && !!w.body.which && w.body.which.people.length === 2
    && w.body.which.people.every(p => /last contact|no contact logged/.test(p.detail)), w.body);
  ok("§4 nothing was written and no model was asked", Number(before4) === Number(after4) && memoReads().length === calls4, { before4, after4 });
  queued.push(read({ how: "call", summary: "Call with Margaret about the spring newsletter.", people: ["Margaret"] }));
  const picked = await api("POST", "/voice/memos", tok, { text: CALL, picks: ["d_v1_marg2"] });
  const calls = await q(`SELECT donor_id FROM interactions WHERE org_id=$1 AND type='call'`, [ORG]);
  ok("§4 once she picks, it lands on the one she picked", picked.status === 201 && calls.length === 1 && calls[0].donor_id === "d_v1_marg2", { s: picked.status, calls });

  // ── §5 AI off ─────────────────────────────────────────────────────────────
  console.log("\n§5 AI off");
  await q(`UPDATE orgs SET ai_enabled=false WHERE id=$1`, [ORG]);
  const calls5 = sentToModel.length;   // AI off: no call of any kind
  const OFF = "Ran into someone at the feed store, they asked about volunteering at the spring show.";
  const pick = await api("POST", "/voice/memos", tok, { text: OFF });
  ok("§5 with nobody named, Steward asks who, and files nothing", pick.status === 200 && !!pick.body.pick
    && Number(await count(`SELECT COUNT(*)::int AS n FROM voice_memos WHERE org_id=$1 AND ai='off'`)) === 0, pick.body);
  const snap = async () => ({ i: await count(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND type<>'note'`),
    t: await count(`SELECT COUNT(*)::int AS n FROM threads WHERE org_id=$1`), d: await count(`SELECT COUNT(*)::int AS n FROM agent_drafts WHERE org_id=$1`),
    k: await count(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1`), tags: JSON.stringify((await q(`SELECT tags FROM donors WHERE id='d_v1_james'`))[0].tags) });
  const s5 = await snap();
  const off = await api("POST", "/voice/memos", tok, { text: OFF, donorId: "d_v1_james" });
  const offNote = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_v1_james' AND type='note' AND note=$2`, [ORG, OFF]);
  ok("§5 the memo is a note on the person she chose", off.status === 201 && offNote.length === 1 && off.body.memo.ai === "off", { s: off.status, offNote });
  ok("§5 and nothing else happened: no conversation, step, task, tag or draft, and no model call",
    JSON.stringify(await snap()) === JSON.stringify(s5) && sentToModel.length === calls5, { before: s5, after: await snap(), calls: sentToModel.length - calls5 });
  await q(`UPDATE orgs SET ai_enabled=true WHERE id=$1`, [ORG]);

  // ── §6 Undo ───────────────────────────────────────────────────────────────
  console.log("\n§6 Undo");
  const w1 = await q(`SELECT w.entity_table, w.entity_id FROM agent_writes w JOIN voice_memos v ON v.run_ids ? w.run_id WHERE v.id=$1`, [memo1.id]);
  const u = await api("POST", `/voice/memos/${memo1.id}/undo`, tok, {});
  const leftI = await count(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND metadata->>'memoId'=$2`, [ORG, memo1.id]);
  const [thr6] = await q(`SELECT COUNT(*)::int AS n FROM threads WHERE org_id=$1 AND donor_id='d_v1_marg' AND closed_at IS NULL`, [ORG]);
  const [tg6] = await q(`SELECT tags FROM donors WHERE id='d_v1_marg'`);
  const dr6 = await count(`SELECT COUNT(*)::int AS n FROM agent_drafts WHERE org_id=$1 AND donor_id='d_v1_marg'`);
  const tl6 = await count(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND donor_id='d_v1_marg'`);
  ok("§6 Undo answers with every write taken back", u.status === 200 && u.body.undone === w1.length && w1.length >= 5 && u.body.failed.length === 0, { s: u.status, b: u.body && { undone: u.body.undone, failed: u.body.failed }, writes: w1.length });
  ok("§6 the lunch, the Thread step, the interest, the draft and its timeline line are all gone", Number(leftI) === 0 && thr6.n === 0
    && !JSON.stringify(tg6.tags).includes("Interest") && Number(dr6) === 0 && Number(tl6) === 0, { leftI, thr6, tags: tg6.tags, dr6, tl6 });
  const u2 = await api("POST", `/voice/memos/${memo1.id}/undo`, tok, {});
  ok("§6 a second Undo does nothing", u2.status === 409, u2.status);

  // ── §7 UNDO ALL OF IT, OVER WHAT STAYS ────────────────────────────────────
  console.log("\n§7 Undo all of it, over what stays (FIX-198)");
  const step = o => ({ kind: "other", who: "", target: "", amount_words: "", when_words: "", how: "", words: "", ...o });
  const RECEIPT = "A gift with a receipt can't be removed until the receipt is voided, on the person's profile.";
  const tell = async (text, steps) => { queuedSteps.push(steps); return ((await api("POST", "/atlas", tok, { text })).body || {}).request || {}; };
  const record = async (l, amount) => api("POST", `/atlas/actions/${l.id}/yes`, tok, { cardToken: l.token, confirm: { amount, date: today }, confirmFarOutside: true, confirmOnFile: true });
  const undoAll = id => api("POST", `/atlas/${id}/undo`, tok, {});
  const undoneAt = async id => (await q(`SELECT undone_at FROM voice_memos WHERE id=$1`, [id]))[0].undone_at;
  const onFile = async donor => (await q(`SELECT id, amount::float8 AS amount FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY amount`, [ORG, donor]));
  const total = async donor => Number((await q(`SELECT total_giving AS t FROM donors WHERE id=$1`, [donor]))[0].t);
  const receipted = (id, gid) => q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,created_by,created_by_name)
    VALUES ($1,$2,'d_v1_james',$3,'gift',2026,$1,250,250,'{}',${sys})`, [id, ORG, gid]);
  const TWO = await tell("James Whitford gave $250. Margaret Hale gave $400.", [
    step({ kind: "gift", who: "James Whitford", amount_words: "$250", words: "James Whitford gave $250" }),
    step({ kind: "gift", who: "Margaret Hale", amount_words: "$400", words: "Margaret Hale gave $400" })]);
  const gl = (TWO.lines || []).filter(l => l.kind === "gift");
  for (const l of gl) { const r = await record(l, /250/.test(l.line) ? "$250" : "$400"); if (r.status !== 200) ok("§7 fixture: recorded", false, r.body); }
  const [gJ] = await onFile("d_v1_james"), [gM] = await onFile("d_v1_marg");
  ok("§7 fixture: one request recorded two gifts", gl.length === 2 && !!gJ && gJ.amount === 250 && !!gM && gM.amount === 400, { lines: TWO.lines, gJ, gM });
  await receipted("rc_v1_a", gJ.id);
  const a1 = await undoAll(TWO.id);
  const l1 = ((a1.body.request || {}).lines || []).filter(l => l.kind === "gift");
  ok("§7 the sentence names only the gift that stayed, whose it is and why", a1.status === 200
    && a1.body.sentence === `One thing couldn't be undone and is still on file: Recorded the $250 gift from James Whitford. ${RECEIPT}`, a1.body.sentence);
  ok("§7 one gift went, one stayed, and each donor's total is what is on file", (await onFile("d_v1_james")).length === 1 && (await onFile("d_v1_marg")).length === 0
    && await total("d_v1_james") === 250 && await total("d_v1_marg") === 0, { j: await total("d_v1_james"), m: await total("d_v1_marg") });
  ok("§7 the request isn't marked undone, and what stayed keeps its tick and its Undo", !(await undoneAt(TWO.id)) && !a1.body.request.undoneAt
    && l1.filter(l => l.state === "done" && l.undoable).length === 1 && l1.filter(l => l.state === "undone").length === 1, { l1, at: a1.body.request.undoneAt });
  const own = await api("POST", `/atlas/actions/${l1.find(l => l.undoable).id}/undo`, tok, {});
  ok("§7 the line's own Undo gives the same reason", own.status === 409 && own.body.sentence === `That couldn't be undone, so it is still on file. ${RECEIPT}`, own.body);
  const both = await Promise.all([undoAll(TWO.id), undoAll(TWO.id)]);
  ok("§7 pressed twice at once: neither says Undone, and the gift and its receipt are untouched", both.every(r => /still on file|already being undone/.test(r.body.sentence || "") && !(r.body.request || {}).undoneAt)
    && (await onFile("d_v1_james")).length === 1 && !(await q(`SELECT voided_at FROM receipts WHERE id='rc_v1_a'`))[0].voided_at, both.map(r => [r.status, r.body.sentence]));
  await q(`UPDATE voice_memos SET undone_at=NOW(), status='undone' WHERE id=$1`, [TWO.id]);   // as the old Undo left it
  const old = await api("GET", `/atlas/${TWO.id}`, tok);
  ok("§7 a request the old Undo marked over a gift that stayed doesn't read as undone", old.status === 200 && !old.body.request.undoneAt, old.body.request && old.body.request.undoneAt);
  const vd = await api("POST", "/receipts/rc_v1_a/void", tok, { reason: "test" });
  const twice = await Promise.all([undoAll(TWO.id), undoAll(TWO.id)]);
  const removed = await count(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND entity_type='gift' AND action='deleted' AND entity_id=$2`, [ORG, gJ.id]);
  ok("§7 the receipt voided, she presses again (two tabs): it goes, once, and now it is Undone", vd.status === 200 && twice.some(r => r.status === 200 && !r.body.sentence && r.body.request.undoneAt)
    && (await onFile("d_v1_james")).length === 0 && await total("d_v1_james") === 0 && Number(removed) <= 1 && !!(await undoneAt(TWO.id)), { vd: vd.body, twice: twice.map(r => [r.status, r.body.sentence]), removed });
  const third = await undoAll(TWO.id);
  ok("§7 and once more says it was already undone", third.status === 409 && third.body.sentence === "This was already undone.", third.body.sentence);

  // A pledge with a payment, a detail kept as a note, and a change a run made that can't come off.
  const PL = await tell("James Whitford pledged $500. Remind me to call James Whitford on Friday.", [
    step({ kind: "pledge", who: "James Whitford", amount_words: "$500", words: "James Whitford pledged $500" }),
    step({ kind: "reminder", who: "James Whitford", when_words: "on Friday", words: "Remind me to call James Whitford on Friday" })]);
  const PS = PL.proposal && !PL.proposal.savedAt ? (await api("POST", `/atlas/${PL.id}/save`, tok, { proposalId: PL.proposal.id })).body.request : PL;
  const pled = PS.lines.find(l => l.kind === "pledge"), rem = PS.lines.find(l => l.kind === "reminder");
  const yp = await record(pled, "$500");
  const [pRow] = await q(`SELECT id FROM pledges WHERE org_id=$1 AND donor_id='d_v1_james'`, [ORG]);
  const paid = await api("POST", "/donors/d_v1_james/gifts", tok, { amount: 100, date: today, type: "cash", pledgeId: pRow && pRow.id, idempotencyKey: "v1-pay-1" });
  const [remRun] = await q(`SELECT run_id FROM atlas_actions WHERE id=$1`, [rem && rem.id]);
  ok("§7 fixture: a pledge with a payment, and a reminder a run made", yp.status === 200 && !!pRow && paid.status < 300 && !!(remRun && remRun.run_id), { yp: yp.body.error, paid: paid.status, rem });
  // A row of the run whose table can't be taken back by removing it: the refusal undoAction dropped (item 5).
  await q(`INSERT INTO agent_writes SELECT (jsonb_populate_record(w, '{"id":"aw_v1_no","entity_table":"donors","entity_id":"d_v1_james","before_row":null}'::jsonb)).* FROM agent_writes w WHERE w.run_id=$1 LIMIT 1`, [remRun.run_id]);
  const a2 = await undoAll(PL.id), s2 = a2.body.sentence || "";
  ok("§7 two things stayed: the pledge by its own reason, the run's line because part of it did, and no word about a receipt", a2.status === 200 && /^2 things couldn't be undone and are still on file: /.test(s2)
    && s2.includes("Recorded the $500 pledge from James Whitford") && s2.includes("This pledge can't be deleted: it has a payment applied to it") && s2.includes("Part of it came off.") && !/receipt/i.test(s2), s2);
  const s2lines = a2.body.request.lines;
  ok("§7 both keep their Undo, the pledge is on file and the request isn't undone", ["pledge", "reminder"].every(k => s2lines.find(l => l.kind === k).undoable) && !a2.body.request.undoneAt
    && (await q(`SELECT 1 FROM pledges WHERE id=$1`, [pRow.id])).length === 1, s2lines);

  // A personal detail she kept as a note (§3) has no Undo of its own; while it is on file, it stayed.
  await q(`UPDATE voice_memos SET source='atlas' WHERE id=$1`, [memo3.id]);
  await q(`INSERT INTO atlas_actions (id,org_id,request_id,card_id,kind,state,line,donor_id,undoable,actor_id,created_by) VALUES ('aa_v1_kept',$1,$2,$3,'held_back','done','Kept the detail as a note.','d_v1_james',false,$4,$4)`, [ORG, memo3.id, flag.id, USER]);
  const k1 = await undoAll(memo3.id);
  ok("§7 a detail kept as a note is still on file, and it says so", k1.status === 200 && k1.body.sentence === "One thing couldn't be undone and is still on file: Kept the detail as a note. Remove it from the person's profile." && !(await undoneAt(memo3.id)), k1.body.sentence);
  await q(`DELETE FROM interactions WHERE org_id=$1 AND note=$2`, [ORG, flag.neutral]);
  const k2 = await undoAll(memo3.id);
  ok("§7 the note removed on the profile, pressing again says Undone", k2.status === 200 && !k2.body.sentence && !!k2.body.request.undoneAt, k2.body.sentence);

  // A Record already under way in another tab when she presses Undo all (the money review of PR 1037).
  await q(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name) VALUES ('d_v1_wren',$1,'Wren Yates','active','["donor"]'::jsonb,${sys}),('d_v1_zane',$1,'Zane Abbot','active','["donor"]'::jsonb,${sys})`, [ORG]);
  const RC = await tell("Wren Yates gave $250. Zane Abbot gave $400.", [
    step({ kind: "gift", who: "Wren Yates", amount_words: "$250", words: "Wren Yates gave $250" }),
    step({ kind: "gift", who: "Zane Abbot", amount_words: "$400", words: "Zane Abbot gave $400" })]);
  const rcOf = who => RC.lines.find(l => l.kind === "gift" && l.donorId === who);
  await record(rcOf("d_v1_wren"), "$250");
  let release, reached; const got = new Promise(r => { reached = r; });
  hold = { path: "/donors/d_v1_zane/gifts", reached, go: new Promise(r => { release = r; }) };
  const late = record(rcOf("d_v1_zane"), "$400");
  await got;
  const r1 = await undoAll(RC.id);
  release(); const lateR = await late;
  ok("§7 a gift being recorded while she presses: it says so, never Undone", r1.status === 200 && !r1.body.request.undoneAt && r1.body.undone === 1 && r1.body.stayed === 1
    && r1.body.sentence === "A gift from Zane Abbot is being recorded right now, so it isn't undone. Give it a moment, then undo this again.", r1.body.sentence);
  const r2 = ((await api("GET", `/atlas/${RC.id}`, tok)).body || {}).request || {};
  ok("§7 once it lands, it is on file with its tick and its Undo", lateR.status === 200 && (await onFile("d_v1_zane")).length === 1 && r2.lines.some(l => l.donorId === "d_v1_zane" && l.state === "done" && l.undoable), { s: lateR.status, lines: r2.lines });
  const r3 = await undoAll(RC.id);
  ok("§7 and pressing again takes it off", r3.status === 200 && !r3.body.sentence && !!r3.body.request.undoneAt && (await onFile("d_v1_zane")).length === 0 && await total("d_v1_zane") === 0, r3.body.sentence);

  // Two gifts recorded at the same moment keep both their Undos (each card is written on its own, never the whole list back).
  const PR = await tell("Wren Yates gave $60. Zane Abbot gave $70.", [
    step({ kind: "gift", who: "Wren Yates", amount_words: "$60", words: "Wren Yates gave $60" }),
    step({ kind: "gift", who: "Zane Abbot", amount_words: "$70", words: "Zane Abbot gave $70" })]);
  let let2, at2; const got2 = new Promise(r => { at2 = r; });
  hold = { path: "/donors/d_v1_zane/gifts", reached: at2, go: new Promise(r => { let2 = r; }) };
  const z2 = record(PR.lines.find(l => l.donorId === "d_v1_zane"), "$70");
  await got2; await record(PR.lines.find(l => l.donorId === "d_v1_wren"), "$60"); let2(); await z2;
  const both60 = (await onFile("d_v1_wren")).length + (await onFile("d_v1_zane")).length, r4 = await undoAll(PR.id);
  ok("§7 two gifts recorded at the same moment both come off", both60 === 2 && r4.status === 200 && !r4.body.sentence && r4.body.undone === 2 && (await onFile("d_v1_wren")).length === 0 && (await onFile("d_v1_zane")).length === 0, { both60, s: r4.body.sentence });

  // The same, with the first one's thank-you step slow, then with the first typed on the Add Gift form instead.
  for (const [how, first, when] of [
    ["one's thank-you card is being written", l => record(l, "$71"), (s, a) => /^SELECT id, title, source_gift_id/.test(s) && a[1] === "d_v1_zane"],
    ["the other is settled by a gift typed on the form", () => api("POST", "/donors/d_v1_zane/gifts", tok, { amount: 71, date: today, type: "cash", idempotencyKey: "v1-form-71", confirmFarOutside: true, confirmOnFile: true }), s => s.startsWith("SELECT cards FROM voice_memos")]]) {
    const SL = await tell("Zane Abbot gave $71. Wren Yates gave $61.", [
      step({ kind: "gift", who: "Zane Abbot", amount_words: "$71", words: "Zane Abbot gave $71" }), step({ kind: "gift", who: "Wren Yates", amount_words: "$61", words: "Wren Yates gave $61" })]);
    let let3, at3; const got3 = new Promise(r => { at3 = r; });
    holdQ = { when, reached: at3, go: new Promise(r => { let3 = r; }) };
    const z3 = first(SL.lines.find(l => l.donorId === "d_v1_zane"));
    await Promise.race([got3, z3]); holdQ = null;
    const w3 = await record(SL.lines.find(l => l.donorId === "d_v1_wren"), "$61"); let3(); await z3;
    const onW = (await onFile("d_v1_wren")).length, r5 = await undoAll(SL.id);
    ok(`§7 a gift recorded while ${how} keeps its Undo`, w3.status === 200 && onW === 1 && r5.status === 200 && !r5.body.sentence && (await onFile("d_v1_wren")).length === 0, { w: w3.status, onW, s: r5.body.sentence, l: r5.body.request.lines });
    for (const g of [...await onFile("d_v1_zane"), ...await onFile("d_v1_wren")]) await api("DELETE", `/gifts/${g.id}`, tok);
  }

  // A link between two people stays, so it is named; one that was there before isn't this request's.
  const wed = async () => tell("Wren Yates is married to Zane Abbot.", [step({ kind: "link", who: "Wren Yates", target: "Zane Abbot", relation: "spouse", words: "Wren Yates is married to Zane Abbot" })]);
  const LK = await wed(), LK2 = await wed();
  const k3 = await undoAll(LK.id), k4 = await undoAll(LK2.id);
  ok("§7 a link this request made is named, and one already there is not", /^One thing couldn't be undone and is still on file: Linked Wren Yates and Zane Abbot \(.+\)\. Remove it from the person's profile\.$/.test(k3.body.sentence || "") && !k3.body.request.undoneAt
    && LK2.lines.some(l => /already linked/.test(l.line)) && k4.status === 200 && !k4.body.sentence, { a: k3.body.sentence, b: k4.body.sentence, l: LK2.lines });
  await q(`UPDATE atlas_actions SET link = link - 'relationshipId' WHERE request_id=$1`, [LK.id]);   // a line from before the id was kept
  const k5 = await undoAll(LK.id);
  await q(`DELETE FROM donor_relationships WHERE org_id=$1`, [ORG]);
  const k6 = await undoAll(LK.id);
  ok("§7 an older line finds its link too, and once the link is off it is Undone", /Linked Wren Yates/.test(k5.body.sentence || "") && !k6.body.sentence && !!k6.body.request.undoneAt, { a: k5.body.sentence, b: k6.body.sentence });

  // "Undo that", typed: the same door and the same sentence.
  const one = async (who, amt) => { const r = await tell(`${who} gave ${amt}.`, [step({ kind: "gift", who, amount_words: amt, words: `${who} gave ${amt}` })]); await record(r.lines.find(l => l.kind === "gift"), amt); return r; };
  const undoThat = async () => { const r = await tell("undo that", [step({ kind: "undo", words: "undo that" })]); return (r.lines || []).find(l => l.kind === "undo") || { line: JSON.stringify(r) }; };
  const T1 = await one("Wren Yates", "$75"), t1 = await undoThat();
  ok("§7 typing undo that takes an ordinary gift off", t1.state === "done" && t1.line === 'Undid 1 change from "Wren Yates gave $75.".' && (await onFile("d_v1_wren")).length === 0 && !!(await undoneAt(T1.id)), t1);
  const T2 = await one("Wren Yates", "$80"), [g80] = await onFile("d_v1_wren");
  await api("PUT", `/gifts/${g80.id}`, tok, { amount: 90 });
  await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,created_by,created_by_name) VALUES ('rc_v1_b',$1,'d_v1_wren',$2,'gift',2026,'rc_v1_b',90,90,'{}',${sys})`, [ORG, g80.id]);
  const t2 = await undoThat(), t2at = await undoneAt(T2.id);
  ok("§7 typed over a gift with a receipt, it gives the reason and the amount now on file, and marks nothing undone", t2.state === "refused" && !t2at
    && t2.line === `One thing couldn't be undone and is still on file: Recorded the $90 gift from Wren Yates. ${RECEIPT}`, { t2, t2at });
  await api("POST", "/receipts/rc_v1_b/void", tok, { reason: "test" });
  const t3 = await undoThat();
  ok("§7 the receipt voided, typing it again takes the gift off", t3.state === "done" && /^Undid 1 change from "Wren Yates gave \$80/.test(t3.line) && (await onFile("d_v1_wren")).length === 0 && !!(await undoneAt(T2.id)), t3);

  // A refused "undo that" that also recorded something is her last request, so it goes first and the older gift stays.
  await one("Wren Yates", "$85"); const [g85] = await onFile("d_v1_wren");
  await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,created_by,created_by_name) VALUES ('rc_v1_c',$1,'d_v1_wren',$2,'gift',2026,'rc_v1_c',85,85,'{}',${sys})`, [ORG, g85.id]);
  const MX = await tell("Undo that. Zane Abbot gave $50.", [step({ kind: "undo", words: "Undo that" }), step({ kind: "gift", who: "Zane Abbot", amount_words: "$50", words: "Zane Abbot gave $50" })]);
  await record(MX.lines.find(l => l.kind === "gift"), "$50");
  await api("POST", "/receipts/rc_v1_c/void", tok, { reason: "test" });
  const mixed = (await onFile("d_v1_zane")).length, t4 = await undoThat(), left4 = [(await onFile("d_v1_wren")).length, (await onFile("d_v1_zane")).length];
  ok("§7 typing undo that takes back the newest gift, never an older one behind a refused try", MX.lines.some(l => l.kind === "undo" && l.state === "refused") && mixed === 1
    && t4.state === "done" && left4[0] === 1 && left4[1] === 0, { t4, left4, l: MX.lines });

  // The older memo's Undo (POST /voice/memos/:id/undo) tells the same truth.
  queued.push(read({ how: "call", summary: "Called James.", people: ["James Whitford"], money: [{ kind: "pledge", fund_words: "", quote: "he pledged $700" }],
    follow_ups: [{ label: "Ask James about the pledge", when: "in March", quote: "due in March" }] }));   // FIX-246: a pledge is due on a day somebody said
  const vm = ((await api("POST", "/voice/memos", tok, { text: "Called James Whitford, he pledged $700, due in March" })).body || {}).memo || {};
  const vc = (vm.waiting || []).find(c => c.kind === "money");
  await api("POST", `/voice/memos/${vm.id}/cards/${vc && vc.id}/yes`, tok, {});
  const [vp] = await q(`SELECT id FROM pledges WHERE org_id=$1 AND amount=700`, [ORG]);
  const vpaid = await api("POST", "/donors/d_v1_james/gifts", tok, { amount: 50, date: today, type: "cash", pledgeId: vp && vp.id, idempotencyKey: "v1-pay-2" });
  const vu = await api("POST", `/voice/memos/${vm.id}/undo`, tok, {});
  ok("§7 the older memo's Undo names the pledge that stayed and can be pressed again", !!vp && vpaid.status < 300 && vu.status === 200 && !vu.body.memo.undoneAt
    && /still on file: Recorded the \$700 pledge from James Whitford\. This pledge can't be deleted/.test(vu.body.sentence) && (await q(`SELECT 1 FROM pledges WHERE id=$1`, [vp.id])).length === 1, vu.body.sentence);

  // A group plan's lines answer the same way (the route's refusal, never a guess).
  const GA = require("../server/atlas/groupAsk");
  const ran = { journeyId: "j1", journeyMade: "j1", planIds: ["p1"], listAdded: ["a", "b", "c"] };
  const line = (kind, inIt, codes) => GA.undoLine({ orgId: ORG, asHer: async () => ({ status: codes.shift(), body: {} }),
    query: async sql => (/voice_memos/.test(sql) ? [{ read: { atlas: { groupPlan: { ran } } } }] : [{ n: inIt }]) }, { kind, request_id: "x" });
  const g1 = await line("group_journey_new", 1, []), g2 = await line("group_list", 0, [200, 404, 500]), g3 = await line("group_journey", 0, [404]);
  ok("§7 a journey with somebody in it stayed, one of three left on the list stayed, and people already out did not", /people in it/.test((g1.stayed || {}).reason) && g2.undone === 1 && /^1 of them is/.test((g2.stayed || {}).reason) && g3.stayed === null, { g1, g2, g3 });

  await reset();
  mock.close();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error("SUITE ERROR:", e); mock.close(); await reset().catch(() => {}); await closeDb().catch(() => {}); process.exit(1); });
