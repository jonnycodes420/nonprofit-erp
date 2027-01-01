// tests/fix12-ai-switch.test.js — FIX-12 Part 3. THE ONE GUARD THIS PART EARNED.
// guards: INV-18 (docs/INVARIANTS.md)
//
//     WITH AN ORG'S AI SWITCH OFF, NO ROUTE REACHES ANTHROPIC OR OPENAI.
//
// Two halves, because either alone can be fooled:
//   §1  STATIC. The Anthropic SDK and the OpenAI transcription URL appear
//       nowhere in the server's code but aiClient.js, which asks the switch
//       before every call. A new route cannot reach a model around the gate.
//   §2  LIVE. The suite starts its OWN server with both providers pointed at
//       one stand-in (ANTHROPIC_BASE_URL, OPENAI_BASE_URL) that counts every
//       request, turns the org's AI off, calls every AI route, and asserts the
//       stand-in heard nothing. Then it turns AI back on and asks once more,
//       which MUST reach the stand-in: proof the stand-in is wired, so the zero
//       above is a real zero and not a stub nobody was ever going to call.
//
//   §3  FIX-27 Part 7. A STAND-IN THAT INVENTS A VIDEO. With AI on, the
//       stand-in drafts "I recorded a short video for you" with a watch link.
//       Communications' draft comes back as the template, mentioning no
//       video and no link; the same check passes a draft that claims nothing.
//
//   §4  THE PROVIDER REFUSES (a dead key, a spent account, too many calls). Every
//       AI route is asked again and none passes the provider's own status on:
//       a 401 tells the browser its session is dead, so it signs the person out,
//       comes back, asks again, and never stops (staging, 2026-12-31).
//
// HOW IT WOULD GO RED: a `new Anthropic()` or a fetch to api.openai.com in a
// route (§1); a call site that skips the gate (§2). Proven able to fail:
// removing `await requireAi(orgId)` from anthropicFor's create turns §2 red on
// the score, board report and voice-memo extraction routes.
//
// Standard scratch stack (tests/README.md); the database is the shard's own.

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const ORG = "org_fix12ai";
const freePort = () => new Promise(r => { const s = http.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

function serverFiles() {
  const out = [];
  const walk = d => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (["node_modules", "client", "tests", "scripts", "audit", "docs", ".git", "legal"].includes(f.name)) continue;
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(c|m)?js$/.test(f.name)) out.push(p);
    }
  };
  walk(ROOT);
  return out;
}

(async () => {
  // §1 — the only door.
  const leaks = [];
  for (const f of serverFiles()) {
    if (path.basename(f) === "aiClient.js") continue;
    const src = fs.readFileSync(f, "utf8").split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n");
    if (/new\s+Anthropic\s*\(|@anthropic-ai\/sdk|api\.anthropic\.com|api\.openai\.com/.test(src)) leaks.push(path.relative(ROOT, f));
  }
  ok("no server file but aiClient.js reaches a model directly", leaks.length === 0, leaks.join(", "));

  // §2 — the live zero.
  for (const t of ["agent_runs", "calendar_events", "gifts", "donors", "grants", "user_sessions", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,ai_enabled) VALUES ($1,'Fix Twelve AI Org','fix-twelve-ai',1,'active','team',false)`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix12ai',$1,'staff@fix12ai.local',$2,'AI Switch Staff','admin')`, [ORG, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name) VALUES ('d_fix12ai',$1,'Ottoline Brackwater','ottoline@fix12.invalid','active',500,'system:test','test')`, [ORG]);
  await q(`INSERT INTO grants (id,org_id,funder,amount,status) VALUES ('g_fix12ai',$1,'Tidewater Fund',5000,'active')`, [ORG]).catch(() => {});
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name)
           VALUES ('ce_fix12ai',$1,'u_fix12ai','google','ce_fix12ai','Coffee',NOW() - INTERVAL '2 hours',NOW() - INTERVAL '1 hour',ARRAY['d_fix12ai'],'system:test','test')`, [ORG]);

  const heard = [];
  let inventVideo = true;
  let refuse = null;   // §4: [status, the provider's error type], or the reply is a normal one
  const mock = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      heard.push(req.url);
      if (refuse) {
        res.writeHead(refuse[0], { "Content-Type": "application/json", "x-should-retry": "false" });
        return res.end(JSON.stringify({ type: "error", error: { type: refuse[1], message: "PROVIDER WORDS" } }));
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      // FIX-27: a draft request is answered by a model that invents a video
      // (or, when `inventVideo` is off, by one that claims nothing).
      const draft = b.includes("Write a donor email");
      const draftText = inventVideo
        ? "Subject: A thank you from all of us\n\n<p>Dear {{first_name}},</p><p>I recorded a short video to say thank you. Watch it here: https://example.com/watch?v=thanks</p>"
        : "Subject: Thank you\n\n<p>Dear {{first_name}},</p><p>Thank you for standing with {{org_name}} this year.</p>";
      res.end(req.url.includes("audio")
        ? JSON.stringify({ text: "Ottoline mentioned her garden." })
        : JSON.stringify({ id: "msg_t", type: "message", role: "assistant", model: "x", stop_reason: "end_turn",
            content: [{ type: "text", text: draft ? draftText : "{\"mapping\":{}}" }], usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise(r => mock.listen(0, r));
  const stand = `http://localhost:${mock.address().port}`;
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY: "sk-ant-test-dummy", ANTHROPIC_BASE_URL: stand,
           OPENAI_API_KEY: "sk-openai-test-dummy", OPENAI_BASE_URL: stand,
           DISABLE_BACKGROUND_TICKS: "1", TEST_MODE: "1", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret",
           RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local", SENTRY_DSN: "" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errs = ""; child.stderr.on("data", d => { errs += d; });
  const B = `http://localhost:${port}`;
  let up = false;
  for (let i = 0; i < 90 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); up = await fetch(B + "/health").then(r => r.ok).catch(() => false); }
  ok("the AI-switch server started", up, errs.slice(-300));

  try {
    const login = await (await fetch(B + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "staff@fix12ai.local", password: "loadtest1234" }) })).json();
    const H = { "Content-Type": "application/json", Authorization: "Bearer " + login.token };
    const post = (p, body) => fetch(B + p, { method: "POST", headers: H, body: JSON.stringify(body || {}) })
      .then(async r => ({ status: r.status, body: await r.text() }));
    const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    const CALLS = [
      ["/ai/stream", { userMessage: "Draft a thank-you." }],
      ["/ai/draft-email", { purpose: "campaign", segment: { stage: "active" } }],
      ["/ai/column-map", { headers: ["Name", "Email"], sample: { Name: "A", Email: "a@b.c" } }],
      ["/help/ask", { question: "How do I import my donors from a spreadsheet?", screen: "donors" }],
      ["/agent/instructions", { text: "Draft a thank-you to Ottoline Brackwater." }],
      ["/deposits/read-cheques", { cheques: [{ imageBase64: tinyPng, mimeType: "image/png" }] }],
      ["/donors/d_fix12ai/brief", {}],
      ["/donors/d_fix12ai/score", {}],
      ["/grants/g_fix12ai/report-outline", {}],
      ["/reports/board", { quarter: 1, year: 2026 }],
      ["/calendar/events/ce_fix12ai/suggest", { note: "She pledged $5,000 over two years. Send the gala invite." }],
      ["/voice-memos/transcribe", { donorId: "d_fix12ai", audioBase64: Buffer.from("not really audio").toString("base64"), mimeType: "audio/webm" }],
    ];
    const statuses = [];
    for (const [p, body] of CALLS) {
      const r = await post(p, body);
      statuses.push(`${p} ${r.status}`);
      ok(`AI off: ${p} answers without a 500`, r.status < 500 || r.status === 503, `${r.status} ${r.body.slice(0, 160)}`);
    }
    await new Promise(r => setTimeout(r, 500));   // the score's background recalcs settle
    ok("AI off: the stand-in for Anthropic and OpenAI heard NOTHING across every AI route", heard.length === 0,
      `${heard.length} request(s): ${heard.join(", ")} | ${statuses.join("; ")}`);

    const help = JSON.parse((await post("/help/ask", { question: "How do I import my donors from a spreadsheet?", screen: "donors" })).body);
    ok("AI off: Ask Steward says AI is off and shows the articles instead", /AI is turned off for your organization/.test(help.sentence || "") && (help.articles || []).length > 0, JSON.stringify(help).slice(0, 200));
    const vm = await post("/voice-memos/transcribe", { donorId: "d_fix12ai", audioBase64: "AAAA", mimeType: "audio/webm" });
    ok("AI off: the voice memo says AI is turned off for your organization", vm.status === 403 && /AI is turned off for your organization/.test(vm.body), vm.body.slice(0, 160));
    const chips = JSON.parse((await post("/calendar/events/ce_fix12ai/suggest", { note: "She pledged $5,000 over two years." })).body);
    ok("AI off: after-meeting chips fall back to the simple reader and say AI is off",
      chips.source === "reader" && (chips.suggestions || []).some(c => c.kind === "pledge") && /AI is turned off/.test(chips.sentence || ""), JSON.stringify(chips).slice(0, 200));

    // The positive control: the stand-in is reachable, so the zero above is real.
    await q(`UPDATE orgs SET ai_enabled=true WHERE id=$1`, [ORG]);
    await post("/help/ask", { question: "How do I import my donors from a spreadsheet?", screen: "donors" });
    await post("/voice-memos/transcribe", { donorId: "d_fix12ai", audioBase64: "AAAA", mimeType: "audio/webm" });
    ok("AI on: the same calls DO reach the stand-in (Anthropic and OpenAI)", heard.some(u => u.includes("messages")) && heard.some(u => u.includes("audio")), heard.join(", "));

    // §3 FIX-27: the stand-in invents a video. The draft must not mention one.
    const before = heard.length;
    const invented = JSON.parse((await post("/ai/draft-email", { purpose: "campaign", segment: { stage: "active" } })).body);
    ok("§3 the draft was asked of the model", heard.length === before + 1, `${heard.length} vs ${before}`);
    ok("§3 a draft that invents a video falls back to the template, with no video and no link",
      invented.source === "template" && !/video|record|watch|https?:/i.test(`${invented.subject} ${invented.body}`) && /\{\{first_name\}\}/.test(invented.body),
      JSON.stringify(invented).slice(0, 300));
    inventVideo = false;
    const honest = JSON.parse((await post("/ai/draft-email", { purpose: "campaign", segment: { stage: "active" } })).body);
    ok("§3 …and a draft that claims nothing is kept as the model wrote it", honest.source === "ai" && /standing with/.test(honest.body), JSON.stringify(honest).slice(0, 200));

    // §4 the provider refuses: no route hands its status, or its words, to the browser.
    for (const kind of [[401, "authentication_error"], [400, "invalid_request_error"], [429, "rate_limit_error"]]) {
      refuse = kind;
      const asked = heard.length, bad = [];
      for (const [p, body] of CALLS) {
        const r = await post(p, body);
        if ([401, 400, 429, 500].includes(r.status) || /PROVIDER WORDS/.test(r.body)) bad.push(`${p} ${r.status} ${r.body.slice(0, 80)}`);
      }
      ok(`§4 the provider answers ${kind[0]}: no AI route passes it on (a 401 would sign her out)`, bad.length === 0, bad.join("; "));
      ok(`§4 …and the refusals were really met (${kind[0]})`, heard.length - asked >= 6, `${heard.length - asked} calls`);
      const s = await post("/ai/stream", { userMessage: "Draft a thank-you." });
      ok(`§4 …/ai/stream says AI is unavailable (${kind[0]})`, s.status === 503 && /"ai_unavailable"/.test(s.body), `${s.status} ${s.body.slice(0, 160)}`);
    }
    refuse = null;
    const raw = b => fetch(B + "/ai/stream", { method: "POST", headers: H, body: b }).then(async r => ({ status: r.status, body: await r.text() }));
    const torn = await raw("{not json");
    ok("§4 a body that is not JSON is still the sender's 400", torn.status === 400 && /could not be read/.test(torn.body), `${torn.status} ${torn.body.slice(0, 120)}`);
  } finally {
    child.kill();
    mock.close();
    for (const t of ["agent_runs", "calendar_events", "gifts", "donors", "grants", "user_sessions", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
    await closeDb();
  }
  summary("fix12-ai-switch");
})().catch(async e => { console.error(e); process.exitCode = 1; await closeDb().catch(() => {}); });
