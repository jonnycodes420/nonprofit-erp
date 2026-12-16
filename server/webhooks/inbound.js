// server/webhooks/inbound.js · mail people send or BCC to their org's Steward address.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  crypto, INBOUND_EMAIL_DOMAIN, INBOUND_EMAIL_ENABLED, inboundMod, orgToday, orgTz, query, requireFlag,
  run, SvixWebhook, wrap,
} = ctx;
let app = routers.r1;

// The provider posts with this shared secret. Configuring it is part of
// turning the flag on: with the surface enabled and no secret set, the route
// answers 503 rather than accepting unauthenticated writes (the
// RESEND_WEBHOOK_SECRET precedent above).
function inboundSecretOk(req) {
  const want = process.env.INBOUND_EMAIL_SECRET || "";
  if (!want) return null; // unconfigured
  const got = String(req.headers["x-inbound-secret"] || req.query.secret || "");
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// FIX-11 Part 5 — A SIGNATURE WHERE THERE IS ONE, THE SHARED SECRET WHERE
// THERE IS NOT.
//
// The shared secret is what is wired live (the webhook URL carries
// `?secret=…`), and it works, and it puts the secret in every proxy log
// between Resend and here. Resend signs with Svix, over the exact bytes, and
// `RESEND_WEBHOOK_SECRET` is already set for the delivery webhook — so a
// signed request is verified properly and an unsigned one still gets in on the
// secret. Nothing that is working stops working, and the better door opens.
//
// Returns: true (authenticated), false (refused), null (not configured at all).
function inboundAuthOk(req) {
  const signed = req.headers["svix-signature"] || req.headers["svix-id"];
  if (signed && process.env.RESEND_WEBHOOK_SECRET && req.rawInbound) {
    try {
      new SvixWebhook(process.env.RESEND_WEBHOOK_SECRET).verify(req.rawInbound, {
        "svix-id": req.headers["svix-id"],
        "svix-timestamp": req.headers["svix-timestamp"],
        "svix-signature": req.headers["svix-signature"],
      });
      return true;
    } catch (e) {
      // A request that CLAIMS to be signed and is not is refused outright. It
      // must never fall through to the shared secret: that would let anybody
      // who learned the URL bypass the signature by sending a bad one.
      console.error("[inbound-email] a signed request failed verification:", e.message);
      return false;
    }
  }
  return inboundSecretOk(req);
}

async function recordInboundDrop(orgId, reason) {
  try {
    await run("INSERT INTO inbound_email_drops (id, org_id, reason) VALUES (?,?,?)",
      [newId("ied"), orgId || null, reason]);
  } catch (e) { console.error("[inbound-email] drop count:", e.message); }
}

// POST /inbound-email — the provider-agnostic webhook.
// Body: { to, from, subject, text, html, date } (cc / envelopeTo / recipient
// are also read when a provider sends them — a BCC is invisible in the headers,
// so the logging address usually arrives only as an envelope recipient).
app.post("/inbound-email", requireFlag(INBOUND_EMAIL_ENABLED), wrap(async (req, res) => {
  const authed = inboundAuthOk(req);
  if (authed === null) return res.status(503).json({ error: "Inbound email not configured" });
  if (!authed) return res.status(401).json({ error: "Unauthorized" });
  if (!INBOUND_EMAIL_DOMAIN) return res.status(503).json({ error: "Inbound email not configured" });

  const IE = await inboundMod();
  let payload = req.body || {};

  // ── THE RESEND ADAPTER ──────────────────────────────────────────────────
  // Resend nests everything under `data` and sends NO BODY: only metadata and
  // an `email_id`. Without this, `orgSlugFromPayload` finds no recipient on a
  // real Resend payload, every message is dropped as "no_org", and the drop
  // counter is the only trace. Proven in tests/fix11-inbound-resend.test.js by
  // asking the unadapted payload for its org and getting null.
  if (IE.isResendInbound(payload)) {
    const adapted = IE.adaptResendInbound(payload);
    let body = null;
    if (adapted.providerEmailId && process.env.RESEND_API_KEY) {
      try {
        const r = await fetch(
          // RESEND_RECEIVING_BASE_URL, not RESEND_BASE_URL. Sending and
          // receiving are two different APIs, and a suite needs to stand in
          // for one without standing in for the other: RESEND_BASE_URL
          // already points every outbound call at the local mail sink, which
          // knows nothing about /emails/receiving. Falls back to
          // RESEND_BASE_URL and then to Resend itself, so nothing already
          // configured has to change.
          IE.resendReceivedUrl(adapted.providerEmailId,
            process.env.RESEND_RECEIVING_BASE_URL || process.env.RESEND_BASE_URL),
          { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
        if (r.ok) body = await r.json();
        else console.error("[inbound-email] Resend would not give us the body:", r.status);
      } catch (e) {
        console.error("[inbound-email] could not fetch the body from Resend:", e.message);
      }
    }
    payload = IE.mergeResendBody(adapted, body);
    // A MESSAGE WITH NO BODY IS NOT STORED. Resend's webhook arrives before
    // the body is fetchable, or the fetch failed, or the key is missing: in
    // every one of those cases logging a subject with an empty note would put
    // a half-record on a donor's timeline that nobody can tell from a donor
    // who wrote nothing. It is counted as a drop and said out loud.
    if (!body) {
      await recordInboundDrop(null, "empty");
      console.error("[inbound-email] Resend sent metadata and the body could not be fetched; nothing stored");
      return res.json({ received: true, action: "drop", reason: "no_body" });
    }
  }

  // CAPTURE-1 · capture+<slug>@: forward anything (a scan, a letter, a photo)
  // and it lands in To confirm. Only the org's own staff; anybody else is a
  // drop with nothing stored. Never logged as a conversation.
  { const K = require("../money/capture");
    const capSlug = K.captureSlug(IE.recipientAddresses(payload), INBOUND_EMAIL_DOMAIN);
    if (capSlug) {
      const [corg] = await query("SELECT id FROM orgs WHERE org_slug = ?", [capSlug]);
      if (!corg) { await recordInboundDrop(null, "unknown_org"); return res.json({ received: true, action: "drop" }); }
      const cfrom = IE.normalizeEmail(payload.from);
      const [sender] = cfrom ? await query("SELECT id, name FROM users WHERE org_id = ? AND LOWER(email) = ?", [corg.id, cfrom]) : [];
      if (!sender) { await recordInboundDrop(corg.id, "sender_not_user"); return res.json({ received: true, action: "drop" }); }
      const GMc = require("../../routes/grantMail");
      const load = GMc.bccAttachmentLoader(payload, {
        receivingBase: process.env.RESEND_RECEIVING_BASE_URL || process.env.RESEND_BASE_URL, apiKey: process.env.RESEND_API_KEY });
      const atts = (await load()) || [];
      const msgId = GMc.bccMessageId(payload);
      let cards = 0;
      const refused = [];
      for (const [i, a] of atts.entries()) {
        if (!a || !a.buffer) { refused.push(a && a.fileName || "attachment"); continue; }
        const r = await K.cardsFromFile(corg.id, a.buffer, a.fileName || "attachment", {
          source: "forward", receivedAt: payload.date || new Date(), sourceRef: `fwd:${msgId}:${i}`,
          actorId: "system:capture-forward", actorName: sender.name || cfrom });
        if (r.refused) refused.push(a.fileName || "attachment");
        cards += (r.cards || []).length;
      }
      return res.json({ received: true, action: "capture", cards, refused: refused.length });
    } }

  // 1 · the org, from the plus-address only.
  const slug = IE.orgSlugFromPayload(payload, INBOUND_EMAIL_DOMAIN);
  if (!slug) { await recordInboundDrop(null, "no_org"); return res.json({ received: true, action: "drop" }); }
  const orgRows = await query(
    "SELECT id, org_slug, inbound_email_enabled FROM orgs WHERE org_slug = ?", [slug]);
  if (!orgRows.length) { await recordInboundDrop(null, "unknown_org"); return res.json({ received: true, action: "drop" }); }
  const org = orgRows[0];
  // FIX-11 Part 5 — AND THIS ORGANISATION HAS TO WANT IT. The env flag is the
  // deployment's gate; this is the org's. It is how the demo org, whose people
  // are fictional and whose screens strangers look at, receives nothing.
  if (org.inbound_email_enabled === false) {
    await recordInboundDrop(org.id, "unknown_org");
    return res.json({ received: true, action: "drop", reason: "org_off" });
  }

  // 2 · the sender must be a user of THAT org. Scoped by org_id in the query
  //     itself, so org B's staff mailing org A's address never even resolves.
  const from = IE.normalizeEmail(payload.from);
  const senderRows = from
    ? await query("SELECT id, name FROM users WHERE org_id = ? AND LOWER(email) = ?", [org.id, from])
    : [];
  if (!senderRows.length) { await recordInboundDrop(org.id, "sender_not_user"); return res.json({ received: true, action: "drop" }); }

  const userRows = await query("SELECT email FROM users WHERE org_id = ?", [org.id]);
  // CLIENT-SAFE-1: a message with somebody marked as a client on it is
  // dropped whole, before anything of it is read into a row.
  const CSV = require("../shared/clientSafe");
  const privacy = await CSV.privacyFor(org.id);
  if (privacy.on && IE.recipientAddresses(payload).some(a => privacy.clientEmails.has(String(a || "").trim().toLowerCase()))) {
    await recordInboundDrop(org.id, "client");
    return res.json({ received: true, action: "drop" });
  }
  const donorRows = (await query(
    "SELECT id, name, email FROM donors WHERE org_id = ? AND deleted_at IS NULL AND email IS NOT NULL AND email <> ''",
    [org.id])).filter(d => !privacy.clientIds.has(d.id));

  const inboundTzOrg = await orgTz(org.id);
  const decision = IE.classifyInbound(payload, {
    domain: INBOUND_EMAIL_DOMAIN,
    today: orgToday(inboundTzOrg),   // ORG_TZ_SEAM_OK
    tz: inboundTzOrg.timezone,       // FIX-14 Part 1 — a sent-at time is dated in the org's zone
    orgSlug: org.org_slug,
    senderIsUser: true,
    donors: donorRows,
    userEmails: userRows.map(u => u.email),
  });

  if (decision.action === "drop") {
    await recordInboundDrop(org.id, decision.reason);
    return res.json({ received: true, action: "drop" });
  }
  // CLIENT-SAFE-1: health sentences held back before the row is written.
  const screened = await CSV.screenForStore(org.id, { subject: decision.subject, body: decision.body }, privacy);
  decision.subject = screened.subject; decision.body = screened.body;

  // 3 · exactly one donor → an `email` activity on that donor, now. Synchronous
  //     on the webhook, no queue: the director who BCCs a test wants to see it
  //     on the screen a minute later, and a background pass cannot promise that.
  //     The actor is the SYSTEM path that wrote it (BUILD-75 C.1) and the
  //     display name is the staff member whose mail it was.
  // GRANTS-1 · A MESSAGE TO A FUNDER CONTACT ALSO LANDS ON THE FUNDER AND
  // ITS GRANT, through the same function the mailbox sync uses
  // (routes/grantMail.js). Run for a logged or a held message alike: which
  // donor a held message belongs to is a human's question, but which funder it
  // went to is not. Anybody else on the message writes nothing on any grant.
  const GM = require("../../routes/grantMail");
  const bccId = GM.bccMessageId(payload);
  const routeGrant = note => GM.routeToFunderGrant({
    orgId: org.id, source: "bcc", provider: payload.provider || "inbound", actorId: "system:inbound-email",
    actorName: senderRows[0].name || from, ownerAddress: from, staffEmails: userRows.map(u => u.email),
    note, attachmentCount: Number(payload.attachmentCount) || (Array.isArray(payload.attachments) ? payload.attachments.length : 0),
    message: { id: bccId, from, to: IE.recipientAddresses(payload).filter(a => !IE.isLoggingAddress(a, INBOUND_EMAIL_DOMAIN)),
               cc: [], subject: decision.subject, sentOn: decision.date },
    loadAttachments: GM.bccAttachmentLoader(payload, {
      receivingBase: process.env.RESEND_RECEIVING_BASE_URL || process.env.RESEND_BASE_URL, apiKey: process.env.RESEND_API_KEY }),
  }).then(r => r && {
    funders: r.funders.length,
    documents: r.funders.reduce((n, f) => n + f.documents, 0),
    ...(r.funders.some(f => f.attachmentsUnavailable)
      ? { attachments: "The attachments on this email were not available through the BCC address, so they are not on the grant." } : {}),
  }).catch(e => { console.error("[inbound-email] grant routing:", e.message); return null; });

  if (decision.action === "log") {
    const id = newId("int");
    const note = decision.subject + (decision.body ? "\n\n" + decision.body : "");
    await run(
      "INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata) VALUES (?,?,?,?,?,?,?,?,?)",
      [id, org.id, decision.donorId, "email", note, decision.date,
       "system:inbound-email", senderRows[0].name || from,
       JSON.stringify({ via: "inbound_email", from, to: decision.to, subject: decision.subject, direction: "outbound",
                        message_id: bccId, ...(screened.held ? { held_back: "health" } : {}), ...(screened.metadataOnly ? { metadata_only: true } : {}) })]
    );
    if (screened.held) await CSV.recordHold(org.id, { donorIds: [decision.donorId], interactionId: id, source: "bcc", actorId: "system:inbound-email" });
    const grant = await routeGrant(note);
    return res.json({ received: true, action: "log", donorId: decision.donorId, ...(grant ? { grant } : {}) });
  }

  // 4 · zero or several matches → held for a human. NEVER a new donor.
  const uid = newId("iem");
  await run(
    `INSERT INTO inbound_email_unmatched (id,org_id,kind,from_email,to_emails,subject,body,message_date,candidates,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [uid, org.id, decision.kind, from, decision.to, decision.subject, decision.body, decision.date,
     JSON.stringify(decision.candidates || []), "system:inbound-email", senderRows[0].name || from]
  );
  const grant = await routeGrant(decision.subject + (decision.body ? "\n\n" + decision.body : ""));
  res.json({ received: true, action: "hold", kind: decision.kind, ...(grant ? { grant } : {}) });
}));
}

module.exports = {
  routers, mount,
};
