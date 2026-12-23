// tests/fix84-thanks-name-gift.test.js · FIX-84 item 1. A THANK-YOU ATLAS DRAFTS NAMES THE GIFT, WHEN SHE NAMES ONLY THE DONOR.
//
// Fleet (21 to 22 Dec, staging): "Draft a thank-you to <donor>" made a draft, "but states no amount in the draft text".
// server/atlas/draftGift.js checked the amount and date only when she typed an amount. Now, when she names only the
// donor, the draft is about their newest gift still waiting for a thank-you (the gift Home and the profile wait on,
// mayAsk.js OWED), and says its amount and its date:
//   §1 one gift waits: the draft says $750 and its day, with the model on (whose own draft left both out, so the
//      template is used) and with AI off;
//   §2 three gifts wait: the newest is named, and Atlas says how many others wait;
//   §3 nothing waits: Atlas says so, and the draft is a plain note that thanks for no gift;
//   §4 nothing is sent: Atlas drafts, a person reviews and sends.
// Guards donor email. Against main §1 and §2 fail (no amount, no date) and §3 fails (no line, a "thank you" draft).
"use strict";

const http = require("http");
const bcrypt = require("bcryptjs");

const PORT = Number(process.env.MATRIX_PORT || 5698);
const MOCK = Number(process.env.CALENDAR_MOCK_PORT || 5619);
const SINK = Number(process.env.SINK_PORT || 5617);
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
process.env.ANTHROPIC_API_KEY = "sk-ant-fix84-standin";
process.env.ANTHROPIC_BASE_URL = `http://localhost:${MOCK}`;

const { ok, summary, login, api, q, closeDb, civilToday } = require("./helpers");

const ORG = "org_fix84_thanks", SLUG = "fix84-thanks-test", ADMIN = "fix84-thanks-admin@example.org", USER = "u_fix84_thanks";
const sys = "'system:test','test'";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const MAIL = [];
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => { MAIL.push(b); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); });
});

// ── THE STAND-IN MODEL: reads her words as one draft step, and writes Jarvis's draft (no amount, no date) ──
const step = o => ({ kind: "other", who: "", target: "", amount_words: "", when_words: "", how: "", words: "", ...o });
const DRAFTS = [];
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const send = (code, x) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(x)); };
    if (!req.url.startsWith("/v1/messages")) return send(404, {});
    let x = {}; try { x = JSON.parse(body); } catch { /* empty */ }
    const name = x.tools && x.tools[0] && x.tools[0].name;
    const user = (x.messages || []).map(m => (typeof m.content === "string" ? m.content : (m.content || []).map(c => c.text || "").join("\n"))).join("\n");
    const said = (/What she said: (.*)$/m.exec(user) || [])[1] || "";
    const who = (/^Draft a thank-you (?:note )?to (.+?)\.?$/.exec(said) || [])[1];
    let input = {};
    if (name === "atlas_read") input = who ? { steps: [step({ kind: "draft_email", who, words: said })] } : { steps: [] };
    else if (name === "atlas_draft") { DRAFTS.push(user); const first = ["Leopold", "Marguerite", "Ignatius"].find(n => user.includes(n)) || "friend";
      input = { subject: "Thank you", body: `Dear ${first},\n\nThank you for your generous gift. It means a great deal to all of us.\n\nWith gratitude,` }; }
    const msg = { id: "msg_standin", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "tool_use", stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: "tu_1", name, input }] };
    if (!x.stream) return send(200, msg);
    // Atlas streams a draft (SPEED-3): the same answer, as the API's events.
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const ev = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
    ev("message_start", { message: { ...msg, content: [], stop_reason: null } });
    ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: "tu_1", name, input: {} } });
    ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
    ev("content_block_stop", { index: 0 });
    ev("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } });
    ev("message_stop", {});
    res.end();
  });
});

async function reset() {
  const first = ["atlas_actions", "voice_memos", "agent_writes", "agent_drafts", "agent_runs", "agent_instructions", "thank_you_drafts", "receipts", "tasks", "gifts", "donors", "user_sessions", "users"];
  for (const t of first) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  const rest = await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'orgs'`).catch(() => []);
  for (let pass = 0; pass < 2; pass++) for (const r of rest) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

(async () => {
  console.log("fix84-thanks-name-gift (FIX-84 item 1)");
  await new Promise(r => mock.listen(MOCK, r));
  await new Promise(r => sink.listen(SINK, r));
  require("../server.js");
  await require("./helpers").untilReady();
  await reset();
  const today = civilToday();
  const plus = d => { const t = new Date(today + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  const day = d => new RegExp(`\\b${MON[+d.slice(5, 7) - 1]}[a-z]*\\.? ${+d.slice(8, 10)}\\b`);
  const pw = bcrypt.hashSync("loadtest1234", 4);
  // The org started with Steward a year ago, so every gift below is one Steward waits to see thanked until it is.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled,legal_name,ein,onboarded_at,created_at)
           VALUES ($1,'Fix Eighty-Four Harbor',$2,1,'active','team','America/New_York',NOW(),true,'Fix Eighty-Four Harbor Inc','12-3456789',NOW() - interval '400 days',NOW() - interval '400 days')`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [USER, ORG, ADMIN, pw]);
  const tok = await login(ADMIN);
  ok("fixture admin signed in", !!tok, tok);
  await api("POST", "/onboarding/complete", tok, {}).catch(() => {});
  await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name) VALUES
           ('d_f84_one',$1,'Leopold Varnish','leopold@example.org','active','["donor"]'::jsonb,${sys}),
           ('d_f84_three',$1,'Marguerite Okonkwo-Hale','marguerite@example.org','active','["donor"]'::jsonb,${sys}),
           ('d_f84_none',$1,'Ignatius Bellweather','ignatius@example.org','active','["donor"]'::jsonb,${sys})`, [ORG]);
  const give = async (donor, k, amount, ago) => (await api("POST", `/donors/${donor}/gifts`, tok, { amount, date: plus(-ago), type: "one-time", payment_method: "check", confirmFarOutside: true, idempotencyKey: `f84_${donor}_${k}` })).status;
  // Leopold: a $1,200 gift sixty days ago, thanked; a $750 gift four days ago still to thank.
  // Marguerite: three gifts to thank, the newest $310 nine days ago. Ignatius: one gift, thanked.
  const st = [await give("d_f84_one", "a", 1200, 60), await give("d_f84_one", "b", 750, 4), await give("d_f84_three", "a", 90, 40), await give("d_f84_three", "b", 125, 25),
    await give("d_f84_three", "c", 310, 9), await give("d_f84_none", "a", 400, 30)];
  ok("fixture gifts recorded through the one gift path", st.every(s => s === 200 || s === 201), st);
  await q(`UPDATE gifts SET thanked_at = NOW() WHERE org_id=$1 AND ((donor_id='d_f84_one' AND amount=1200) OR donor_id='d_f84_none')`, [ORG]);

  const draftOf = async text => {
    const r = (await api("POST", "/atlas", tok, { text })).body.request || {};
    const items = ((r.proposal || {}).items || []).filter(i => i.kind === "draft");
    return { r, items, lines: (r.lines || []).map(l => l.line).join(" "), dr: items[0] || null };
  };

  for (const ai of [true, false]) {
    const mode = ai ? "AI on" : "AI off";
    await q(`UPDATE orgs SET ai_enabled=$2 WHERE id=$1`, [ORG, ai]);
    DRAFTS.length = 0;

    console.log(`\n§1 one gift waits (${mode})`);
    const one = await draftOf("Draft a thank-you to Leopold Varnish");
    ok(`§1 ${mode}: one draft, to Leopold`, one.items.length === 1 && one.dr.donorId === "d_f84_one", one.r.lines || one.r);
    ok(`§1 ${mode}: the draft says the $750 gift and its date`, !!one.dr && one.dr.body.includes("$750") && day(plus(-4)).test(one.dr.body), one.dr && one.dr.body);
    ok(`§1 ${mode}: and never the older, thanked $1,200`, !!one.dr && !one.dr.body.includes("$1,200"), one.dr && one.dr.body);
    if (ai) ok("§1 AI on: the model was told the gift, and its draft without the amount was not used", DRAFTS.some(u => u.includes("$750")) && !one.dr.body.includes("generous gift. It means"), DRAFTS.slice(-1));

    console.log(`\n§2 three gifts wait (${mode})`);
    const three = await draftOf("Draft a thank-you to Marguerite Okonkwo-Hale");
    ok(`§2 ${mode}: the draft names the newest gift, $310, and its date`, !!three.dr && three.dr.body.includes("$310") && day(plus(-9)).test(three.dr.body), three.dr && three.dr.body);
    ok(`§2 ${mode}: Atlas says which gift, and that 2 others wait`, /\$310/.test(three.lines) && /\b2 other gifts\b/.test(three.lines), three.lines);

    console.log(`\n§3 nothing waits (${mode})`);
    const none = await draftOf("Draft a thank-you to Ignatius Bellweather");
    ok(`§3 ${mode}: Atlas says no gift of theirs waits for a thank-you`, /no gift (?:of theirs )?(?:that )?waits? for a thank-you/i.test(none.lines), none.lines);
    ok(`§3 ${mode}: and offers a plain note, which thanks for no gift and states no amount`, !!none.dr && !/\$\d/.test(none.dr.body) && !/your (?:generous )?gift/i.test(none.dr.body), none.dr && none.dr.body);
  }

  console.log("\n§4 nothing sent");
  ok("§4 Atlas drafted; nothing went to anyone", MAIL.length === 0, MAIL.length);
  mock.close(); sink.close();
  await reset();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error("SUITE ERROR:", e); mock.close(); sink.close(); await reset().catch(() => {}); await closeDb().catch(() => {}); process.exit(1); });
