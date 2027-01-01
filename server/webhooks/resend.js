// server/webhooks/resend.js · Resend's delivery events: a bounce, a complaint.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r0, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const { rateLimit } = require("../auth/rateLimitStore");   // SCALE-1: shared by every replica
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  orgToday, orgTz, query, rateLimitDisabled, rateLimitHandler, run, SvixWebhook,
} = ctx;
let app = routers.r0;

// Resend delivery-event webhook (bounce/complaint) — Svix-signed, must receive
// raw body like the Stripe webhook above, so it's also registered BEFORE express.json().
// ── BUILD-94 Part 4 — resolving the org from what WE verified ──────────────
// Never from the payload. The From address on a Resend event is compared to
// the sending identities this product actually configured: an org's verified
// sending domain, or (on the shared domain) nothing — a shared-domain From
// identifies Steward, not a tenant, and guessing would mark the wrong person.
async function orgIdForVerifiedFrom(rawFrom) {
  const m = /<([^>]+)>\s*$/.exec(String(rawFrom || "").trim());
  const addr = String(m ? m[1] : rawFrom || "").trim().toLowerCase();
  if (!addr || !addr.includes("@")) return null;
  const domain = addr.split("@")[1];
  if (!domain) return null;
  const rows = await query(
    `SELECT id FROM orgs
      WHERE sending_domain_status = 'verified'
        AND LOWER(sending_domain) = ?
        AND LOWER(sending_from_email) = ?
      LIMIT 2`, [domain, addr]).catch(() => []);
  // Exactly one, or nobody. Two orgs claiming one verified address is a
  // configuration fault, and marking a person on a coin flip is worse than
  // marking nobody.
  return rows.length === 1 ? rows[0].id : null;
}

// A hard bounce makes the ADDRESS unreachable, with the date and reason on the
// profile. A complaint makes the PERSON unsubscribed — somebody pressed "this
// is spam", which is the strongest opt-out signal there is. Both write a
// timeline line, because "why did we stop emailing them" has to be answerable.
async function markEmailEvent(orgId, email, reason, event) {
  const rows = await query(
    `SELECT id, name FROM donors WHERE org_id = ? AND LOWER(email) = ? AND deleted_at IS NULL`,
    [orgId, email]);
  if (!rows.length) return 0;
  const detail = String(event?.data?.bounce?.message || event?.data?.reason || "").slice(0, 200) || null;
  for (const d of rows) {
    if (reason === "bounced") {
      await run(
        `UPDATE donors SET email_unreachable = true, email_unreachable_at = NOW(),
                           email_unreachable_reason = ? WHERE id = ?`, [detail, d.id]);
    } else {
      await run(`UPDATE donors SET do_not_email = true WHERE id = ?`, [d.id]);
      await require("../core/ownNo").write(query, orgId, [d.id], "spam", "spam");   // FIX-123: theirs, marked already or not
    }
    await run(
      `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by)
       VALUES (?,?,?,'email',?,?,?)`,
      [newId("i"), orgId, d.id,
       reason === "bounced"
         ? `Email to ${email} hard-bounced and will not be tried again${detail ? ` ${detail}` : ""}`
         : `${email} marked this as spam: removed from every list`,
       orgToday(await orgTz(orgId)), "system:resend-webhook"]);   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
  }
  return rows.length;
}

// FIX-2 F — Resend's delivery events get their OWN ceiling, on the route, not
// a share of the browser budget. server.js's generalLimiter (1000 per IP per
// 15 minutes) used to count them: one large appeal's bounce/complaint events
// arrive from a handful of Svix IPs in a burst, and a 429 there only delays a
// suppression the next send needs. 3000 per IP per minute is far above any
// burst Steward's appeals make and still stops a flood before the signature
// check. The Stripe and billing webhooks stay unlimited (generalLimiter skips
// them, and no limiter here touches them): a 429 must never cost a charge.
const resendWebhookLimiter = rateLimit("resendWebhookLimiter", {
  windowMs: 60 * 1000, limit: 3000, standardHeaders: true, legacyHeaders: false,
  handler: rateLimitHandler, skip: rateLimitDisabled,
});

app.post("/resend/webhook", resendWebhookLimiter, express.raw({ type: "application/json" }), async (req, res) => {
  if (!process.env.RESEND_WEBHOOK_SECRET) return res.status(503).json({ error: "Resend webhook not configured" });

  let event;
  try {
    const wh = new SvixWebhook(process.env.RESEND_WEBHOOK_SECRET);
    event = wh.verify(req.body, {
      "svix-id": req.headers["svix-id"],
      "svix-timestamp": req.headers["svix-timestamp"],
      "svix-signature": req.headers["svix-signature"],
    });
  } catch (err) {
    return res.status(400).json({ error: `Webhook signature verification failed: ${err.message}` });
  }

  try {
    const type = event?.type;
    if (type === "email.bounced" || type === "email.complained") {
      const reason = type === "email.bounced" ? "bounced" : "complained";
      const rawTo = event?.data?.to;
      const recipients = Array.isArray(rawTo) ? rawTo : (rawTo ? [rawTo] : []);
      // COMMS-1: a bounced staff invite says so on Team's Invited row.
      if (reason === "bounced") {
        try { await require("../org/inviteMail").markBounced(query, run, { providerId: event?.data?.email_id || null, email: recipients[0] || null }); }
        catch (e) { console.error("[resend webhook] invite bounce not marked:", e.message); }
      }
      for (const rawEmail of recipients) {
        const email = String(rawEmail).toLowerCase().trim();
        if (!email) continue;
        // Global: a bounce/complaint is a shared-domain reputation issue, not an
        // org-specific preference, so it suppresses sends from every org.
        await run(
          "INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES (?,?,?,?,?)",
          [newId("sup"), null, email, reason, "webhook"]
        );
        // sequence_enrollments only models unsubscribed|bounced (no 'complained'
        // value) — a complaint is functionally "stop sending", so map it to bounced.
        await run(
          `UPDATE sequence_enrollments SET status='bounced', completed_at=NOW()
           WHERE status='active' AND donor_id IN (
             SELECT id FROM donors WHERE email IS NOT NULL AND LOWER(email) = ?
           )`,
          [email]
        );
        // ── BUILD-94 Part 4 — MARK THE PERSON, IN THE RIGHT ORG ────────────
        // THE ORG COMES FROM THE VERIFIED ACCOUNT MAPPING, NEVER THE PAYLOAD
        // (BUILD-37 B9). A webhook body is attacker-shaped input; the only
        // trustworthy org signal in it is the FROM address, and even that is
        // only trustworthy because we look it up against the sending domains
        // WE verified. An unrecognised From marks nobody — a bounce that
        // cannot be attributed is still suppressed globally above, which is
        // the reputation half and is what actually matters.
        const orgIdForEvent = await orgIdForVerifiedFrom(event?.data?.from);
        if (orgIdForEvent) {
          await markEmailEvent(orgIdForEvent, email, reason, event);
        } else {
          console.log(`[resend-webhook] ${type} for ${email} — no verified sender mapping, suppressed globally only`);
        }
        console.log(`[resend-webhook] ${type} for ${email} — suppressed globally${orgIdForEvent ? ` + marked in ${orgIdForEvent}` : ""}`);
      }
    }
    // Other event types (delivered, opened, clicked, etc.) are no-ops for now.
    res.json({ received: true });
  } catch (err) {
    console.error("[resend-webhook] handling error:", err.message);
    res.status(500).json({ error: "Internal error processing webhook" });
  }
});
}

module.exports = {
  routers, mount,
};
