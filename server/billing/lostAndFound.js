// server/billing/lostAndFound.js · Lost & Found's leads and benchmarks.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its router sits inside routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  query, registerLimiter, requireAuth, requireSuperAdmin, resend, run, wrap,
} = ctx;
let app = routers.r1;

// ═══════════════════════════════════════════════════════════════════════════
//  LOST & FOUND · THE ONLY TWO THINGS THAT REACH A SERVER
// ═══════════════════════════════════════════════════════════════════════════
//
// The audit runs in the visitor's browser and the donor file never leaves
// it. These two routes are the COMPLETE list of what Lost & Found sends,
// and both of them are written to be read at a glance:
//
//   POST /lost-and-found/lead       three fields the visitor typed, plus ?ref=
//                                   (Book a demo adds two: orgSize, currentSystem)
//   POST /lost-and-found/benchmark  four aggregate numbers, opt-in
//
// Neither accepts anything else. Every field is picked OUT of the body by
// name — never a spread, never a whitelist filter over an object somebody
// else built — so a page that started sending more would find the extra
// silently dropped rather than quietly stored.

const LF_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post("/lost-and-found/lead", registerLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim().slice(0, 200);
  const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
  const organization = String(b.organization || "").trim().slice(0, 200);
  const ref = String(b.ref || "").trim().slice(0, 120) || null;
  // FIX-13 · Book a demo's two extra answers. Optional, picked out by name
  // like the rest, and stored as the words she chose.
  const orgSize = String(b.orgSize || "").trim().slice(0, 60) || null;
  const currentSystem = String(b.currentSystem || "").trim().slice(0, 300) || null;
  const isDemo = ref === "book-a-demo";

  if (!name) return res.status(400).json({ error: "name_required", message: "Your name, so we know who to write back to." });
  if (!LF_EMAIL.test(email)) return res.status(400).json({ error: "email_invalid", message: "A working email address, so we can send the report." });
  if (!organization) return res.status(400).json({ error: "org_required", message: "Your organization's name." });

  const id = newId("lf");
  await run(
    `INSERT INTO lost_and_found_leads (id, name, email, organization, ref, org_size, current_system, user_agent, ip)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [id, name, email, organization, ref, orgSize, currentSystem,
     String(req.get("user-agent") || "").slice(0, 300), String(req.ip || "").slice(0, 60)]);

  // Jonathan hears about every one. Not a digest: a nonprofit running a
  // donor audit at 11pm is somebody to write to in the morning, and a
  // deduped alert would hide the second one.
  const to = process.env.FOUNDER_EMAIL || "jonathan@stewardapp.dev";
  if (to && process.env.RESEND_API_KEY) {
    resend.emails.send({
      from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", to, replyTo: email,
      // FIX-13: a demo request is named one, in the subject and the body.
      // It used to arrive as "Lost & Found", which read as an audit download.
      subject: isDemo ? `Demo request: ${organization}` : `Lost & Found: ${organization}`,
      html: `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;font-size:15px;color:#0f1a12;line-height:1.7">`
        + (isDemo
          ? [`Demo request from ${organization}`, `${name} · ${email}`,
             `Active donors: ${orgSize || "not given"}`, `Where their donors are today: ${currentSystem || "not given"}`,
             "Source: book-a-demo. They asked for a demo on stewardgives.com/demo. Reply to pick a time."]
          : [organization, `${name} · ${email}`, ref ? `Came from: ${ref}` : "No referrer.",
             "They ran the audit and downloaded the report. Their donor file never reached us."])
            .map(l => `<div>${String(l).replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</div>`).join("")
        + `</div>`,
    }).catch(e => console.error("[lost-and-found] founder notification failed:", e.message));
  } else {
    console.warn("[lost-and-found] FOUNDER_EMAIL or RESEND_API_KEY unset — nobody was told about", id);
  }
  console.log(`[lost-and-found] lead ${id} — ${organization} (${email})${ref ? ` via ${ref}` : ""}`);
  res.status(201).json({ ok: true, id,
    message: isDemo ? "Thank you. Steward will email you within one business day to pick a time."
      : "Thank you. Your report is downloading, and nothing about your donors left your computer." });
  require("../admin/sales/inbound").after(query, run, { source: isDemo ? "demo" : "lostfound", name, email, orgName: organization, note: [orgSize && `Size: ${orgSize}`, currentSystem && `Uses: ${currentSystem}`].filter(Boolean).join(". ") }); // SALES-2 item 7
}));

// THE BENCHMARK. Four numbers, and the route REFUSES anything that is not
// one of them rather than ignoring it: a page that started sending a fifth
// field should fail loudly here, in a test, not succeed quietly in
// production. `donorBand` is a band and not a count, because a count plus a
// city is a fingerprint.
const LF_BANDS = new Set(["under 250", "250 to 1,000", "1,000 to 5,000", "5,000 to 25,000", "more than 25,000"]);
const LF_BENCH_KEYS = ["donorBand", "retentionPct", "shareLapsedPct", "shareDriftingPct"];

app.post("/lost-and-found/benchmark", registerLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  const extra = Object.keys(b).filter(k => !LF_BENCH_KEYS.includes(k));
  if (extra.length) {
    console.error(`[lost-and-found] benchmark REFUSED: it carried ${extra.join(", ")}, which is not one of the four aggregates.`);
    return res.status(400).json({ error: "unexpected_fields",
      message: "The benchmark takes four aggregate numbers and nothing else." });
  }
  if (!LF_BANDS.has(String(b.donorBand || ""))) {
    return res.status(400).json({ error: "band_invalid", message: "That is not a donor band." });
  }
  const pct = v => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
  };
  const id = newId("lfb");
  await run(
    `INSERT INTO lost_and_found_benchmarks (id, donor_band, retention_pct, share_lapsed_pct, share_drifting_pct)
     VALUES (?,?,?,?,?)`,
    [id, String(b.donorBand), pct(b.retentionPct), pct(b.shareLapsedPct), pct(b.shareDriftingPct)]);
  res.status(201).json({ ok: true,
    message: "Added to the benchmark. Four numbers, no names." });
}));

// The leads, for the super admin. Newest first, with the referrer, because
// the one question Jonathan asks this list is "who came from where".
app.get("/admin/lost-and-found", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const leads = await query(
    `SELECT id, name, email, organization, ref, org_size, current_system, created_at FROM lost_and_found_leads
      ORDER BY created_at DESC LIMIT 500`, []);
  const byRef = await query(
    `SELECT COALESCE(ref, 'direct') AS ref, COUNT(*)::int AS n FROM lost_and_found_leads
      GROUP BY 1 ORDER BY 2 DESC`, []);
  const bench = await query(
    `SELECT donor_band, COUNT(*)::int AS n,
            ROUND(AVG(retention_pct))::int AS retention,
            ROUND(AVG(share_lapsed_pct))::int AS lapsed,
            ROUND(AVG(share_drifting_pct))::int AS drifting
       FROM lost_and_found_benchmarks GROUP BY 1 ORDER BY 1`, []);
  res.json({
    leads, byRef, benchmarks: bench,
    sentence: leads.length
      ? `${leads.length} ${leads.length === 1 ? "person has" : "people have"} downloaded a Lost & Found report.`
      : "Nobody has downloaded a report yet.",
    note: "A lead is the three fields they typed. No donor file, and nothing derived from one, ever reaches this server.",
  });
}));
}

module.exports = {
  routers, mount,
};
