// server/webhooks/unsubscribe.js · the unsubscribe link's page and its one write.
//
// SPLIT-7: moved from routes/webhooks.js. FIX-146: the write marks the person too.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const { withTransaction } = require("../../db");
const unsubscribed = require("../core/unsubscribed");   // FIX-146
const { markUnsubscribed } = require("./markUnsubscribed");   // FIX-146

const routers = {
  r1: express.Router(),
};

// INT-3 — set by mount() to the one `recordUnsubscribe` below, so other route
// files can call it without a second copy of the suppression write. TDZ rule:
// declared at module scope, above every line that reads it.
let sharedRecordUnsubscribe = null;

function mount(ctx) {
const {
  crypto, donorFacingOrgName, query, run, UNSUB_SECRET, wrap,
} = ctx;
let app = routers.r1;

function verifyUnsubscribeToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", UNSUB_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig), expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!decoded.email) return null;
    return decoded;
  } catch { return null; }
}

// The address and the person, both or neither (FIX-146, markUnsubscribed.js). If it fails the page never says it is done.
// `also(client, out)`: written with it, in the same transaction. `after: false`: the caller runs the after-change step itself, once for
// everybody it stopped (FIX-208, server/core/emailToolOptOuts.js).
async function recordUnsubscribe(address, orgId, source, { also = null, after = true } = {}) {
  const email = address.toLowerCase(), from = source === "sequence" ? "sequence" : "campaign";
  // No organization on it: the address is stopped everywhere and nobody is marked.
  if (!orgId) return unsubscribed.saveEverywhere(email, from, (await query("SELECT id FROM donors WHERE email IS NOT NULL AND LOWER(email) = ?", [email])).map(d => d.id));
  const save = () => withTransaction(async client => {
    const out = await markUnsubscribed(client, orgId, email);
    await unsubscribed.save(client, orgId, email, from, out.ids, out.changed);
    if (also) await also(client, out);
    return out;
  });
  let out;
  for (let go = 1; !out; go++) {
    try { out = await save(); }
    catch (e) { if (e.code !== "40P01" || go >= 3) throw e; }   // a merge held the same two people the other way round
  }
  if (after) await require("../effects/afterChange").afterChange(orgId, out.marked, { door: "person_flag", recalc: false }).catch(e => console.error("[unsubscribe] after change:", e.message));
  return out;
}
// Published to the other route files, after the declaration it points at.
sharedRecordUnsubscribe = recordUnsubscribe;

// ── BUILD-94 Part 4 — A GET NEVER CHANGES STATE ────────────────────────────
// This page used to unsubscribe ON GET. That is the standing rule broken in
// the one place it costs a real person something: every corporate link
// scanner, every mail-client prefetcher and every "check this link is safe"
// proxy follows links in mail, and each one of them was silently unsubscribing
// somebody who had not clicked anything. Gmail's own RFC 8058 one-click POSTs,
// which is why the POST half was already correct — the GET was the leak.
//
// So: GET RENDERS. It says which organisation it is about (a person on four
// nonprofits' lists cannot answer "unsubscribe from what?"), and it carries
// ONE button that POSTs. Three states, one page.
function unsubscribeHtml({ ok, email, orgName, token, done, staff, report }) {
  // STAFF-MAIL-2: `staff` is true (the morning email) or "weekly".
  const which = staff === "weekly" ? "weekly email" : "morning email";
  const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const who = orgName ? `<strong>${esc(orgName)}</strong>` : "this organization";
  const message = ok && staff === "report"
    ? (done ? `<h1>${esc(report)} is stopped</h1><p>${email ? `<strong>${esc(email)}</strong> ` : ""}will not be sent ${esc(report)} on this schedule any more. Nothing else changes.</p>`
      : `<h1>Stop getting ${esc(report)}?</h1><p>${email ? `<strong>${esc(email)}</strong> ` : "You "}will stop getting ${esc(report)} on this schedule. Nothing else changes.</p>
         <form method="POST" action="/unsubscribe?token=${encodeURIComponent(token || "")}"><button type="submit" class="go">Stop it</button></form>`)
    : ok && staff
    ? (done
      ? `<h1>The ${which} is off</h1><p>${email ? `<strong>${esc(email)}</strong> ` : ""}will not get the ${which} any more. Turn it back on in Settings, under Your email.</p>`
      : `<h1>Stop the ${which}?</h1>
         <p>${email ? `<strong>${esc(email)}</strong> ` : "You "}will stop getting Steward's ${staff === "weekly" ? "weekly email about the week ahead and the week just gone" : "morning email with your tasks, meetings and threads"}. Nothing else changes.</p>
         <form method="POST" action="/unsubscribe?token=${encodeURIComponent(token || "")}">
           <button type="submit" class="go">Stop the ${which}</button>
         </form>`)
    : !ok
    ? `<h1>Link expired</h1><p>This unsubscribe link is invalid or has expired. If you're still receiving unwanted emails, reply to any message and ask to be removed.</p>`
    : done
      ? `<h1>You're unsubscribed</h1><p>${email ? `<strong>${esc(email)}</strong> ` : ""}won't receive any more emails from ${who}. It can take a few minutes to fully take effect.</p>`
      : `<h1>Unsubscribe from ${esc(orgName || "these emails")}?</h1>
         <p>${email ? `<strong>${esc(email)}</strong> ` : "You "}will stop receiving emails from ${who}.
            Receipts for gifts you make will still be sent, those are records, not mail.</p>
         <form method="POST" action="/unsubscribe?token=${encodeURIComponent(token || "")}">
           <button type="submit" class="go">Unsubscribe me</button>
         </form>`;
  // FIX-298: the tab says what this page is about. It used to say "Unsubscribed" before anybody had.
  const title = !ok ? "Link expired" : staff === "report" ? (done ? `${report} is stopped` : `Stop getting ${report}`)
    : staff ? (done ? `The ${which} is off` : `Stop the ${which}`)
    : done ? "You're unsubscribed" : `Unsubscribe from ${orgName || "these emails"}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
<style>
  * { box-sizing: border-box; }
  body { margin:0; padding:0; background:#f0ede6; font-family:'DM Sans',Helvetica,Arial,sans-serif; color:#0f1a12; }
  .wrap { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }
  .card { background:#ffffff; border-radius:16px; padding:40px; max-width:440px; width:100%; box-shadow:0 2px 20px rgba(15,26,18,0.08); text-align:center; }
  h1 { font-family:'DM Serif Display',Georgia,serif; font-size:26px; font-weight:400; margin:0 0 12px; letter-spacing:-0.02em; }
  p { font-size:15px; color:#5a554f; line-height:1.6; margin:0; }
  .logo { margin:0 0 20px; line-height:0; }
  form { margin:22px 0 0; }
  .go { font-family:'DM Sans',Helvetica,Arial,sans-serif; font-size:15px; font-weight:700; color:#ffffff;
        background:#0d5c3a; border:none; border-radius:10px; padding:12px 26px; cursor:pointer; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="logo">${require("../shared/stewardLogo").mailLogo("white")}</div>
      ${message}
    </div>
  </div>
</body>
</html>`;
}

// GET — a human clicking the footer link in the email; renders a confirmation page.
// The name to put on the unsubscribe page. The portal display name when the
// org set one (the W-2 white-label rule — a donor sees "CREO Arts", never the
// staff-side "CREO Arts (Demo)"), and the org's own name otherwise. It must
// never come back empty: "unsubscribe from what?" is unanswerable for someone
// on four nonprofits' lists, which is the whole reason the name is here.
async function unsubscribeOrgName(orgId) {
  const [o] = await query("SELECT name FROM orgs WHERE id = ?", [orgId]).catch(() => []);
  return await donorFacingOrgName(orgId, o?.name || "").catch(() => o?.name || "") || o?.name || "";
}
const reportUnsub = (decoded, post) => require("../../routes/crm").reportHooks.scheduleUnsubscribe(decoded, { post });   // REPORTS-6

// GET RENDERS AND CHANGES NOTHING (BUILD-94 Part 4). One click, on the page,
// POSTs. No login: a person who wants out must not have to make an account.
app.get("/unsubscribe", wrap(async (req, res) => {
  const decoded = verifyUnsubscribeToken(req.query.token);
  res.set("Content-Type", "text/html");
  if (!decoded) return res.status(400).send(unsubscribeHtml({ ok: false }));
  if (decoded.staff === "morning_brief" || decoded.staff === "weekly") return res.send(unsubscribeHtml({ ok: true, staff: decoded.staff === "weekly" ? "weekly" : true, email: decoded.email, token: req.query.token, done: false }));
  // REPORTS-6: a scheduled report's own link names the report and writes nothing here.
  if (decoded.staff === "report_schedule") { const r = await reportUnsub(decoded, false); return res.status(r.ok ? 200 : 400).send(unsubscribeHtml(r.ok ? { ok: true, staff: "report", report: r.title, email: decoded.email, token: req.query.token, done: false } : { ok: false })); }
  const orgName = await unsubscribeOrgName(decoded.orgId);
  res.send(unsubscribeHtml({ ok: true, email: decoded.email, orgName, token: req.query.token, done: false }));
}));

// POST — the one click, and RFC 8058's one-click too: Gmail/Outlook POST here
// silently when the recipient taps the native unsubscribe button. Both land on
// the same line, which is why there is only one of them.
app.post("/unsubscribe", wrap(async (req, res) => {
  const decoded = verifyUnsubscribeToken(req.query.token);
  if (!decoded) return res.status(400).end();
  // REPORTS-6 · a scheduled report's link: that one schedule, for that one address.
  if (decoded.staff === "report_schedule") {
    const r = await reportUnsub(decoded, true);
    if (!/text\/html/.test(String(req.headers.accept || ""))) return res.status(r.ok ? 200 : 400).end();
    res.set("Content-Type", "text/html");
    return res.send(unsubscribeHtml(r.ok ? { ok: true, staff: "report", report: r.title, email: decoded.email, done: true } : { ok: false }));
  }
  // STAFF-MAIL-2 · the weekly email's link: that one setting, nothing else.
  if (decoded.staff === "weekly") {
    await run("UPDATE users SET notify_weekly=false WHERE id=? AND org_id=?", [String(decoded.userId || ""), decoded.orgId]);
    if (!/text\/html/.test(String(req.headers.accept || ""))) return res.status(200).end();
    res.set("Content-Type", "text/html");
    return res.send(unsubscribeHtml({ ok: true, staff: "weekly", email: decoded.email, done: true }));
  }
  // FIX-34 · a staff member's morning email: her own two settings, nothing else.
  if (decoded.staff === "morning_brief") {
    await run("UPDATE users SET notify_daily_tasks=false, notify_thread_nudge=false WHERE id=? AND org_id=?", [String(decoded.userId || ""), decoded.orgId]);
    if (!/text\/html/.test(String(req.headers.accept || ""))) return res.status(200).end();
    res.set("Content-Type", "text/html");
    return res.send(unsubscribeHtml({ ok: true, staff: true, email: decoded.email, done: true }));
  }
  await recordUnsubscribe(decoded.email, decoded.orgId, decoded.source);
  // A mail client's one-click POST wants a bare 200; a person who pressed the
  // button on the page wants to be told it worked.
  if (!/text\/html/.test(String(req.headers.accept || ""))) return res.status(200).end();
  const orgName = await unsubscribeOrgName(decoded.orgId);
  res.set("Content-Type", "text/html");
  res.send(unsubscribeHtml({ ok: true, email: decoded.email, orgName, done: true }));
}));
return { recordUnsubscribe };
}

module.exports = {
  routers, mount,
  // INT-3: published through a late-bound wrapper, never copied. A second writer of
  // `email_suppressions` is how two systems end up disagreeing about who asked to stop.
  recordUnsubscribe: (...args) => {
    if (!sharedRecordUnsubscribe) throw new Error("recordUnsubscribe called before routes/webhooks mount()");
    return sharedRecordUnsubscribe(...args);
  },
};
