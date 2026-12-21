// server/onboard/cardStep.js · ORDER-3 items 3 and 4. A SIGNER IS NEVER LOCKED OUT, AND NEVER SEES
// "Internal server error".
//
// Item 3. The order link shared the sign-up limiter: 5 requests an hour per IP, and loading the
// page counted. The fleet, 30 Nov: "A few reloads plus a retry got a 429: 'try again in 46
// minutes'." Now a page load (GET) never counts (the app-wide per-IP ceiling still applies to
// it), and the sign / card-step POST is limited per ORDER (its token), 20 an hour. When it is
// hit, the page says in one sentence when to try again, and that her signature is saved when it is.
//
// Item 4. When the card step fails after she has signed (Stripe down, a price or product
// missing, anything), she reads: "Your signature is saved. We couldn't open the card step just
// now. Try again, or Jonathan will follow up today." Her page offers Try again; her signature
// stays and is never asked for again. Jonathan gets an /ops row (Onboarding → Stuck, from
// start_links.card_step_failed_at) and an email to him only (opsAlert, FOUNDER_EMAIL), naming the
// order and the reason. The customer is never mailed about it.
//
// THE PLANTED DEFECT (ORDER3_PLANT=getlimit, TEST_MODE=1): the page load is limited again, 5 an
// hour per IP, as before ORDER-3 (tests/order3-billing-ready.test.js §3).
"use strict";
const { rateLimit } = require("../auth/rateLimitStore");
const SL = require("./startLink");

const CARD_FAILED = "Your signature is saved. We couldn't open the card step just now. Try again, or Steward will follow up today.";
// PAYCHECK-1: the same failure for a signer paying by check.
const CHECK_FAILED = "Your signature is saved. We couldn't finish setting up your invoice just now. Try again, or Steward will follow up today.";
const PER_ORDER_PER_HOUR = 20;
const plant = () => (process.env.TEST_MODE === "1" ? process.env.ORDER3_PLANT || "" : "");
// The battery turns limits off; a suite that tests one asks for it with this header (as /why/ask's does).
const off = req => (process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1") && !req.headers["x-test-enforce-limits"];

function waitWords(sec) {
  if (sec <= 60) return "in a minute";
  const min = Math.ceil(sec / 60);
  return min >= 60 ? "in about an hour" : `in ${min} minutes`;
}

// The sentence for a signer who hit the per-order limit. `signed`: her signature is on file.
const limitSentence = (sec, signed) => signed
  ? `Your signature is saved. This order has had a lot of tries in the last hour, so try again ${waitWords(sec)}.`
  : `This order has had a lot of tries in the last hour. Try again ${waitWords(sec)}; nothing is signed or charged yet.`;

function limiters({ query }) {
  const orderKey = req => "order:" + SL.sha256("start:" + String(req.params.token || ""));
  const cardLimiter = rateLimit("orderCardLimiter", {
    windowMs: 60 * 60 * 1000, limit: PER_ORDER_PER_HOUR, standardHeaders: true, legacyHeaders: false,
    keyGenerator: orderKey, skip: off,
    handler: async (req, res) => {
      const resetMs = req.rateLimit && req.rateLimit.resetTime ? req.rateLimit.resetTime.getTime() - Date.now() : 60000;
      const sec = Math.max(1, Math.ceil(resetMs / 1000));
      let signed = false;
      try {
        const [l] = await query(`SELECT signed_at FROM start_links WHERE token_hash = ?`, [SL.sha256("start:" + String(req.params.token || ""))]);
        signed = !!(l && l.signed_at);
      } catch { /* the sentence without the signature line is still true */ }
      res.set("Retry-After", String(sec));
      res.status(429).json({ error: "rate_limited", retryAfter: sec, signed, message: limitSentence(sec, signed) });
    },
  });
  // The defect: every request to the link, page loads too, on 5 an hour per IP.
  const pagePlant = plant() === "getlimit" ? rateLimit("orderPagePlant", { windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, skip: off,
    handler: (req, res) => res.status(429).json({ error: "rate_limited", message: "Steward has had a lot of requests from you in a short time. Please try again in 46 minutes." }) }) : null;
  const page = pagePlant || ((req, res, next) => next());
  return { cardLimiter, page };
}

// The reason, short and plain, for Jonathan (never shown to her).
function reasonOf(err) {
  const raw = err && (err.raw || {});
  const msg = String((err && err.message) || raw.message || err || "unknown error").replace(/\s+/g, " ").trim();
  const code = (err && (err.code || raw.code || err.type)) || null;
  return (code ? `${code}: ` : "") + msg.slice(0, 300);
}

// She signed and the card step failed. Mark the order, tell Jonathan, answer her page.
async function failed({ run, opsAlert, req, res, link, orgName, err, body = {} }) {
  const reason = reasonOf(err), byCheck = link.pay_by === "check", said = byCheck ? CHECK_FAILED : CARD_FAILED, step = byCheck ? "check step" : "card step";
  console.error(`[order] ${link.order_number || link.id}: the ${step} failed: ${reason}`);
  await run(`UPDATE start_links SET card_step_failed_at = NOW(), card_step_error = ? WHERE id = ?`, [reason, link.id]).catch(e => console.error("[order] could not mark the card step:", e.message));
  if (opsAlert) {
    const what = link.order_number ? `Order ${link.order_number}` : "A start link";
    opsAlert(`card_step:${link.id}`, `${what} for ${orgName || "an org"}: the ${step} failed`,
      `${what} for ${orgName || link.org_id} is signed, and the ${step} failed: ${reason}\n\nHer page told her: "${said}"\nHer signature is saved; she can press Try again. /ops → Onboarding lists it under Stuck.`).catch(() => {});
  }
  if (req.audit) req.audit.summary = `${link.order_number ? `Order ${link.order_number}` : "Start link"}: the ${step} failed after signing (${reason.slice(0, 120)})`;
  return res.status(503).json({ error: "card_step_failed", message: said, retry: true, state: "signed", ...body });
}

// Stripe answered: the card step works again for this order.
const cleared = (run, linkId) => run(`UPDATE start_links SET card_step_failed_at = NULL, card_step_error = NULL WHERE id = ? AND card_step_failed_at IS NOT NULL`, [linkId]).catch(() => {});

module.exports = { limiters, failed, cleared, reasonOf, limitSentence, CARD_FAILED, CHECK_FAILED, PER_ORDER_PER_HOUR };
