// server/give/public.js — the public requests that lived in give.js: request an invitation, the open pixel, request a demo.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const SIG = require("../core/signals");   // SIGNALS-1
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
  r1: express.Router(),
  r1_2: express.Router(),
};

function mount(ctx) {
const {
  invitationLimiter, orgToday, orgTz, query, resend, run, uuid, wrap,
} = ctx;
let app = routers.r0;

// ── Request an invitation (public — invitation pivot, 2026-08-06) ──────────
// The landing/invitation form. No CAPTCHA by design (trust cost on a
// credibility page): a hidden honeypot field + a minimum-fill-time check
// stand in for it. Both bot signals return the SAME success response as a
// real submission — never tip a bot off that it was filtered — they just
// store nothing and email no one.
app.post("/invitation-request", invitationLimiter, wrap(async (req, res) => {
  const { name, email, organization, role, donorBand, hardestPart, website, elapsedMs } = req.body || {};
  const clean = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const n = clean(name, 120), e = clean(email, 200), org = clean(organization, 200);
  if (!n || !e || !org) return res.status(400).json({ error: "name, email, and organization are required" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return res.status(400).json({ error: "That email doesn't look right" });

  // Honeypot: `website` is a visually-hidden field no human sees. Timing: the
  // client reports ms since the form rendered; a sub-3s fill is not a person.
  const isBot = !!clean(website, 500) || (elapsedMs !== undefined && Number(elapsedMs) < 3000);
  if (!isBot) {
    const id = newId("invreq");
    await run(
      `INSERT INTO invitation_requests (id, name, email, organization, role, donor_band, hardest_part)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, n, e, org, clean(role, 120) || null, clean(donorBand, 40) || null, clean(hardestPart, 2000) || null]
    );
    // Notify the founder — fire-and-forget; the stored row is the source of
    // truth, a mail failure must never fail the request.
    if (process.env.RESEND_API_KEY) {
      const founderEmail = process.env.FOUNDER_EMAIL || "jonathan@stewardapp.dev";
      const esc = s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      resend.emails.send({
        from: "Steward <noreply@stewardapp.dev>",
        to: founderEmail,
        replyTo: e,   // BUILD-88c C.1 — the SDK ignores `reply_to`; see donorSendOpts
        subject: `Invitation request · ${org}`,
        html: `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;line-height:1.7;color:#0f1a12">
          <p><strong>${esc(n)}</strong> (${esc(e)})<br/>${esc(org)}${role ? " · " + esc(clean(role, 120)) : ""}</p>
          <p>Donor database: ${esc(clean(donorBand, 40) || "not answered")}</p>
          <p>Hardest part of keeping donors: ${esc(clean(hardestPart, 2000) || "Not set")}</p>
        </div>`,
      }).catch(err => console.error("invitation-request notify failed:", err?.message || err));
    }
  }
  res.json({ received: true });
}));
app = routers.r1;

// ── Tracking pixel (no auth) ───────────────────────────────────────────────
app.get("/track/:recipientId/open.gif", wrap(async (req, res) => {
  const { recipientId } = req.params;
  const wasAlreadyOpen = await query("SELECT opened_at FROM campaign_recipients WHERE id=?", [recipientId]);
  let alreadyOpened = wasAlreadyOpen[0]?.opened_at != null;
  // SIGNALS-1: the first open and its signal, saved together. The picture is always served: a failed save counts nothing
  // this time, and the next load of the picture is the first open again.
  await SIG.together(async () => {
    const [r] = await query("UPDATE campaign_recipients SET opened_at = NOW() WHERE id = ? AND opened_at IS NULL RETURNING id, org_id", [recipientId]);
    if (r && r.org_id) await SIG.tell(r.org_id, "email.opened", r.id, { id: "system:email-open", name: "Email" });
  }).catch(e => { alreadyOpened = true; console.error("[open] not saved:", e.message); });
  // Count UNIQUE opens only — this counter is divided by recipient_count as
  // "open rate" in the UI, so counting every pixel refetch inflated rates
  // (and could push them past 100%). BUILD-06 Phase C fix.
  if (!alreadyOpened) {
    await run(
      `UPDATE campaigns SET open_count = open_count + 1
       WHERE id = (SELECT campaign_id FROM campaign_recipients WHERE id = ?)`,
      [recipientId]
    );
  }

  // Log interaction + engagement intelligence (fire-and-forget)
  if (!alreadyOpened) {
    (async () => {
      try {
        const recRows = await query(
          `SELECT cr.email, cr.donor_id, c.name AS campaign_name, c.org_id
           FROM campaign_recipients cr JOIN campaigns c ON c.id=cr.campaign_id WHERE cr.id=?`,
          [recipientId]
        );
        if (!recRows.length) return;
        const rec = recRows[0];
        const donorId = rec.donor_id || (rec.email
          ? (await require("../core/onlinePerson").liveByEmail(rec.org_id, rec.email))?.id   // FIX-93: exactly this address, and nobody in the Trash
          : null);
        if (!donorId) return;
        const today = orgToday(await orgTz(rec.org_id));   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
        await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date,metadata) VALUES (?,?,?,'email',?,?,?)",
          [newId("i"), rec.org_id, donorId, `Opened campaign: ${rec.campaign_name}`, today, JSON.stringify({ via: "campaign_open", campaign_recipient_id: recipientId })]);
        // Check last 3 email interactions for engagement signals
        const recent = await query(
          "SELECT note FROM interactions WHERE donor_id=? AND org_id=? AND type='email' ORDER BY date DESC NULLS LAST, created_at DESC LIMIT 3",
          [donorId, rec.org_id]
        );
        const opens = recent.filter(r => r.note?.startsWith("Opened"));
        if (opens.length >= 2) {
          await run(`UPDATE donors SET notes = CASE WHEN notes NOT LIKE '%High engagement%'
            THEN TRIM(COALESCE(notes||' | ','') || 'High engagement, opened last 2+ emails')
            ELSE notes END WHERE id=? AND org_id=?`, [donorId, rec.org_id]);
        } else if (opens.length === 0 && recent.length >= 3) {
          await run(`UPDATE donors SET notes = CASE WHEN notes NOT LIKE '%Low email engagement%'
            THEN TRIM(COALESCE(notes||' | ','') || 'Low email engagement, consider phone outreach')
            ELSE notes END WHERE id=? AND org_id=?`, [donorId, rec.org_id]);
        }
      } catch (e) { /* non-critical */ }
    })();
  }

  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  res.setHeader("Content-Type", "image/gif");
  res.setHeader("Cache-Control", "no-cache, no-store");
  res.end(gif);
}));
app = routers.r1_2;

// ── Demo request (no auth — public landing page) ──────────────────────────
app.post("/demo-request", wrap(async (req, res) => {
  const { name, email, orgName, orgSize, challenge } = req.body;
  if (!name || !email) return res.status(400).json({ error: "Name and email required" });

  // Store in DB for reference
  await run(
    `CREATE TABLE IF NOT EXISTS demo_requests (
      id TEXT PRIMARY KEY,
      name TEXT, email TEXT, org_name TEXT,
      org_size TEXT, challenge TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
    )`
  );
  await run(
    `INSERT INTO demo_requests (id, name, email, org_name, org_size, challenge)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [uuid(), name, email, orgName || "", orgSize || "", challenge || ""]
  );

  // Send notification email via Resend HTTP API
  const notifyTo = process.env.DEMO_NOTIFY_EMAIL;
  if (notifyTo && process.env.RESEND_API_KEY) {
    try {
      const from = process.env.DEMO_SMTP_FROM || "onboarding@resend.dev";
      const { error } = await resend.emails.send({
        from,
        to: notifyTo,
        subject: `New Steward demo request · ${name} (${orgName || "unknown org"})`,
        html: `<p><strong>New demo request:</strong></p>
               <p>Name: ${name}<br>Email: ${email}<br>Org: ${orgName}<br>Size: ${orgSize}<br>Challenge: ${challenge}</p>`,
      });
      if (error) throw new Error(error.message);
    } catch (e) {
      console.error("Demo notify email failed:", e.message);
    }
  }

  // SALES-2 item 7: the request lands in Steward's sales CRM AFTER this answer, which is unchanged.
  const INBOUND = require("../admin/sales/inbound");
  res.json(INBOUND.PLANT === "demoresp" ? { success: true, crm: true } : { success: true });   // the planted defect (tests only) changes it
  INBOUND.after(query, run, { source: "demo", name, email, orgName, note: [orgSize && `Size: ${orgSize}`, challenge].filter(Boolean).join(". ") });
}));
}

module.exports = { routers, mount };
