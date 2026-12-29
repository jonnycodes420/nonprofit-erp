// server/webhooks/mailchimp.js · Mailchimp's unsubscribes, as they happen, IF Mailchimp has been given this address.
//
// FIX-208: nothing in Steward gives it to Mailchimp. Unless somebody typed it in there by hand no message ever comes, and the
// nightly read (server/finance/emailMarketing.js) is the only way in.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js (the tests that read the source look for this line). Changed since by FIX-208.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r0, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const { rateLimit } = require("../auth/rateLimitStore");   // SCALE-1: shared by every replica
const { saveOptOuts } = require("../core/emailToolOptOuts");   // FIX-208

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  crypto, orgTz, query, rateLimitDisabled, rateLimitHandler, recordUnsubscribe,
} = ctx;
let app = routers.r0;

// ── INT-3 · MAILCHIMP'S UNSUBSCRIBE AND CLEANED EVENTS ─────────────────────
//
// THE SECRET IS IN THE URL BECAUSE THAT IS THE ONLY VERIFICATION MAILCHIMP
// OFFERS. It signs nothing and sends no shared-secret header, so the standard
// practice, and Mailchimp's own documented advice, is an unguessable path. The
// secret is 24 random bytes, per org and per connection, minted when the
// connection is made, never returned to the browser and never logged.
//
// WHAT THIS ROUTE MAY DO IS DELIBERATELY TINY. It can mark somebody opted out.
// It cannot re-subscribe anybody, cannot write a gift and cannot read a donor
// out to the caller: a request with a wrong secret gets the same flat 200 an
// accepted one does, so the path cannot be probed for which org it belongs to.
//
// Mailchimp POSTs form-encoded, not JSON, which is why this one route parses
// urlencoded where its neighbours take raw JSON.
const mailchimpWebhookLimiter = rateLimit("mailchimpWebhookLimiter", {
  windowMs: 60_000, max: 300, standardHeaders: true, legacyHeaders: false,
  skip: () => rateLimitDisabled(), handler: rateLimitHandler,
});

// Mailchimp checks a webhook URL with a GET before it will save it. It must
// answer 200 and it writes nothing, which is the standing GET rule anyway.
app.get("/mailchimp/webhook/:secret", mailchimpWebhookLimiter, (req, res) => res.status(200).send("ok"));

app.post("/mailchimp/webhook/:secret", mailchimpWebhookLimiter,
  express.urlencoded({ extended: false }), async (req, res) => {
  // Answered the same way whatever happens, so the URL tells a prober nothing.
  const done = () => res.status(200).json({ received: true });
  try {
    const secret = String(req.params.secret || "");
    if (secret.length < 16) return done();
    // SECURE-2: found by the secret's fingerprint, then compared in constant
    // time (lengths first), never by a plain string match on the secret.
    const fp = crypto.createHash("sha256").update(secret).digest("hex");
    const rows = await query(
      `SELECT id, org_id, provider, webhook_secret FROM email_marketing_connections
        WHERE encode(sha256(convert_to(webhook_secret,'UTF8')),'hex')=? AND provider='mailchimp' AND status <> 'disconnected' LIMIT 1`, [fp]);
    const a = Buffer.from(secret), b = Buffer.from(String((rows[0] && rows[0].webhook_secret) || ""));
    if (!rows.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return done();
    const conn = rows[0];
    const type = String(req.body?.type || "");
    const email = String(req.body?.["data[email]"] || req.body?.data?.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) return done();

    const EM = await import("../../shared/emailMarketing.js");
    // `unsubscribe` and `cleaned` are the only two types this route acts on.
    // Mailchimp also pushes `subscribe` and `profile`, and acting on a
    // `subscribe` would be Steward re-subscribing somebody on a third party's
    // word, which the more-restrictive rule forbids.
    const status = type === "cleaned" ? "cleaned" : type === "unsubscribe" ? "unsubscribed" : null;
    const decision = status ? EM.optOutFromStatus(status) : { optOut: false };
    if (!decision.optOut) return done();

    // A BOUNCE IS NOT AN UNSUBSCRIBE: `cleaned` is a mailbox that stopped working, and writing it as an unsubscribe would put "she
    // asked to stop" on somebody who asked for nothing. The nightly read's own function keeps the two apart, and says who an
    // address is, so the two can't differ (FIX-208). Mailchimp's message has no time in it, so it is dated today.
    await saveOptOuts({ orgId: conn.org_id, org: await orgTz(conn.org_id), tool: { key: "mailchimp", label: "Mailchimp" },   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
      rows: [{ email, kind: decision.kind }], record: recordUnsubscribe });
    // A webhook NUDGES; it never becomes the only record. The next daily pull
    // reads the whole list, whether or not a message came.
    return done();
  } catch (e) {
    console.error("[mailchimp:webhook] failed:", e.message);
    return done();
  }
});
}

module.exports = {
  routers, mount,
};
