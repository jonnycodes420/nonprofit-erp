// aiClient.js — FIX-12 Part 3. THE ONE DOOR TO A MODEL.
//
// Every model call in Steward (Anthropic for drafting, reading and summing up;
// OpenAI for voice-memo transcription) goes through this file, and this file
// asks the org's AI switch FIRST, on every call. Before FIX-12 the switch was a
// gate some routes remembered to ask: the score rationale, the board-report
// summary, the voice memo and the column mapper never did, so "off" meant
// "mostly off". Now a route cannot reach a model without passing the gate,
// because the SDK and the transcription URL live nowhere else
// (tests/fix12-ai-switch.test.js fails on a `new Anthropic(` or an OpenAI URL
// anywhere outside this file).
//
// Two conditions, and the reason says WHICH (moved here from server.js, BUILD-96):
//   ai_no_key   — no key for that provider. Steward's state, not the org's.
//   ai_disabled — the org turned AI off in Settings. Its choice, per org.
//
// A refused call throws AiOffError. A route that has a non-AI path catches it
// and takes that path; one that does not lets it reach the error handler,
// which answers 403 with AI_OFF_MESSAGE (code "ai_off") instead of a 500.

const Anthropic = require("@anthropic-ai/sdk");
const { query } = require("../../db");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const AI_OFF_MESSAGE = "AI is turned off for your organization";

// SCALE-1 · A DAILY AI BUDGET PER ORG. One org's runaway use (a sequence
// drafting for thousands of people, a script hammering Ask) cannot spend the
// account's rate limit for everybody else. Counted per org per UTC day in
// `ai_usage`, one upsert per call; past the budget the call is refused like
// AI off, so every route's non-AI path answers instead. FIX-63: the one budget,
// its two meters and its one sentence are server/org/aiBudget.js.
const BUDGET = require("../org/aiBudget");
const LIMIT = require("../core/aiLimit");

class AiOffError extends Error {
  constructor(reason, budget = null) {
    super(reason === "ai_disabled" ? AI_OFF_MESSAGE : reason === "ai_budget" ? (budget || BUDGET.stateOf({ calls: Infinity })).sentence : reason === "ai_limit" ? LIMIT.noticeFor(budget && budget.resets) : "AI isn't available on this server.");
    if (reason === "ai_limit") this.resets = (budget && budget.resets) || "";
    this.name = "AiOffError";
    this.code = "ai_off";
    this.reason = reason;
  }
}

const KEYS = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };

async function aiGate(orgId, provider = "anthropic") {
  if (!process.env[KEYS[provider]]) return { ok: false, reason: "ai_no_key" };
  const [org] = await query("SELECT ai_enabled FROM orgs WHERE id=?", [orgId]);
  if (!org) return { ok: false, reason: "org_not_found" };
  // A column added by a migration that has not run yet reads undefined, and
  // undefined must mean ON — the same direction as the DEFAULT.
  if (org.ai_enabled === false) return { ok: false, reason: "ai_disabled" };
  return { ok: true, reason: null };
}

async function requireAi(orgId, provider) {
  const g = await aiGate(orgId, provider);
  if (!g.ok) throw new AiOffError(g.reason);
  await chargeAiBudget(orgId);
}
// Counts the call and refuses it once the org's day is spent.
async function chargeAiBudget(orgId) {
  const rows = await query(
    `INSERT INTO ai_usage (org_id, day, calls) VALUES (?, (NOW() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (org_id, day) DO UPDATE SET calls = ai_usage.calls + 1 RETURNING calls, agent_tokens`, [orgId]);
  if (rows[0] && (Number(rows[0].calls) > BUDGET.DAILY_CALLS() || Number(rows[0].agent_tokens) >= BUDGET.DAILY_TOKENS())) throw new AiOffError("ai_budget", await BUDGET.budget(query, orgId));
}

// FIX-150: the account's usage limit, and only that, becomes "AI is unavailable until ...". Every other error is itself.
async function limitOr(orgId, err) {
  if (!LIMIT.isLimit(err)) return err;
  const [org] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]).catch(() => []);
  return new AiOffError("ai_limit", { resets: LIMIT.backWords(err.message, org && org.timezone) });
}
// A stream can be refused while it is read, not when it opens.
function guardStream(orgId, stream) {
  const final = stream.finalMessage.bind(stream), iterate = stream[Symbol.asyncIterator].bind(stream);
  stream.finalMessage = () => final().catch(async e => { throw await limitOr(orgId, e); });
  stream[Symbol.asyncIterator] = async function* () {
    try { yield* { [Symbol.asyncIterator]: iterate }; }
    catch (e) { throw await limitOr(orgId, e); }
  };
  return stream;
}

// An Anthropic client for ONE org. Each messages.create / messages.stream asks
// the gate again, so a client held across a long plan still stops the moment
// the switch goes off. `stream` is async here (the SDK's is sync): await it.
function anthropicFor(orgId) {
  if (!orgId) throw new Error("anthropicFor needs the org it is calling for");
  let real = null;
  const sdk = () => (real = real || new Anthropic());
  return {
    messages: {
      create: async (args, opts) => { await requireAi(orgId); try { return await sdk().messages.create(args, opts); } catch (e) { throw await limitOr(orgId, e); } },
      stream: async (args, opts) => { await requireAi(orgId); return guardStream(orgId, sdk().messages.stream(args, opts)); },
    },
  };
}

// THE PROVIDER REFUSED, OR COULD NOT BE REACHED (a dead key, a spent account, a
// rate limit). That is Steward's trouble, never the reader's: the SDK's error
// carries the provider's own status, and a 401 passed on would tell her browser
// that HER session is dead. The error handler asks this and answers one 503.
const isProviderError = err => err instanceof Anthropic.APIError;

// DEPLOY-1: a boot need (bootGate). With a key set, the SDK is loaded and a
// client is built once before the process says it is ready, so a bad or
// missing install fails the boot's readiness, not the first person's Ask.
// With no key there is nothing to configure: every AI route has its non-AI path.
async function warm() {
  if (process.env[KEYS.anthropic]) new Anthropic();
  return true;
}

// Voice-memo transcription (OpenAI Whisper). Receives the recording and
// nothing else: no donor name, no org name. OPENAI_BASE_URL exists for tests.
async function transcribeAudio(orgId, { audioBuffer, mimeType, ext }) {
  await requireAi(orgId, "openai");
  const form = new FormData();
  form.append("file", new Blob([audioBuffer], { type: mimeType || "audio/webm" }), `memo.${ext}`);
  form.append("model", "whisper-1");
  const base = process.env.OPENAI_BASE_URL || "https://api.openai.com";
  return fetch(`${base}/v1/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
  });
}

// AGENT-3 · NO SILENT FALLBACKS. FIX-29 found the Show me model path had
// failed quietly since PARITY-4 behind a bare catch. Every place an AI call
// gives way to the non-AI path calls this: one log line, one counted row.
// It never throws into the caller; the answer the person reads does not wait
// on it beyond one insert.
function fallbackReason(err) {
  if (!err) return "unknown";
  if (typeof err === "string") return err.slice(0, 120);
  if (err.code === "ai_off") return err.reason === "ai_limit" ? "ai_limit" : "ai_off";
  return String(err.status || err.code || err.message || "error").slice(0, 120);
}
async function recordAiFallback(orgId, surface, err) {
  const reason = fallbackReason(err);
  if (reason !== "ai_off") console.warn(`[ai-fallback] ${surface} org=${orgId || "none"} reason=${reason}`);
  try {
    await query("INSERT INTO ai_fallbacks (id, org_id, surface, reason) VALUES (?,?,?,?)",
      [newId("aif"), orgId || null, String(surface).slice(0, 80), reason]);
  } catch (e) { console.error("[ai-fallback] could not count it:", e.message); }
  return reason;
}

module.exports = { warm, AI_OFF_MESSAGE, AiOffError, chargeAiBudget, aiGate, requireAi, anthropicFor, transcribeAudio, isProviderError, recordAiFallback, fallbackReason };
