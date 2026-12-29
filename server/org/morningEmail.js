// server/org/morningEmail.js · TIDY-1. THE MORNING EMAIL CAN BE SEEN AND TESTED.
//
// Settings → Your email had a switch and no way to see what it sends. Here:
//   GET  /me/morning-email           today's email for the signed-in person,
//                                    rendered by the one builder the morning
//                                    tick sends from (THREAD-4: server/mail/morningToday.js),
//                                    whether today's tick would send it and why
//                                    not, and the last one sent (time, items).
//   POST /me/morning-email/test      that email, subject marked [Test], to the
//                                    signed-in person's OWN address and nobody
//                                    else. At most 3 a day (the digest ledger,
//                                    `morning_test`, three slots a day).
// A GET changes nothing. The test send reserves no morning ledger, so the real
// email still goes tomorrow (or today, if it hasn't yet).
"use strict";
const express = require("express");
const MT = require("../mail/morningToday");
const WNS = require("../core/whyNotSent");   // FIX-90 item 2

const TESTS_A_DAY = 3;
const routers = { r1: express.Router() };
const S = () => require("../boot/share").ctx;

// Why today's tick would not send it, in her words.
const WHY = {
  opted_out: "Your morning email is off, so nothing goes out. This is what it would say.",
  not_today: "Your morning email comes on weekdays, so none goes out today.",
  empty: "Nobody to call, nothing on your calendar and nothing quick to do today, so no email goes out this morning.",
  fixture_org: "This is a demo or test organization, so the morning email never goes out from it. This is what it would say.",
};

// FIX-172: the morning email is only ever made for a person's home organization, so that is the one shown and tested,
// whichever they are working in. Steward's support sees nobody's.
async function todaysEmail(query, user) {
  const [u] = user.support ? [] : await query(`SELECT id, org_id, name, email, role, notify_thread_nudge, brief_sections, brief_hour, brief_days FROM users WHERE id=?`, [user.userId]);
  if (!u) return null;
  const orgId = u.org_id;
  const [org] = await query(`SELECT id, name, legal_name, timezone, receipt_address, thread_nudge_weekends, org_kind, home_photo FROM orgs WHERE id=?`, [orgId]);
  if (!org) return null;
  const today = S().orgToday(org);   // ORG_TZ_SEAM_OK: the morning tick's own day
  const p = await MT.composeToday(org, u, today);
  const b = S().briefSettings(u);
  const mail = { subject: MT.subjectFor(p, org), html: MT.renderHtml(org, u, p, { emailOn: b.on }), text: MT.renderText(org, u, p, { emailOn: b.on }) };
  let why = null;
  if (!b.on) why = "opted_out";
  else if (MT.neverSends(org)) why = "fixture_org";
  else if (p.empty) why = "empty";
  else if (S().briefDueNow(b, today, null, false) === "not_today") why = "not_today";
  return { org, u, today, p, b, mail, why };
}

// The last real morning email: the newest day either of its two ledgers
// reserved for her, and the items it carried that day.
async function lastSent(query, orgId, userId) {
  const rows = await query(
    `SELECT period_key, MAX(created_at) AS at,
            SUM(COALESCE((meta->>'count')::int, 0) + CASE WHEN meta->'five' IS NOT NULL THEN 0 ELSE COALESCE((meta->>'readouts')::int, 0) + COALESCE((meta->>'meetings')::int, 0) END)::int AS items   -- THREAD-4: count is the whole email
       FROM digest_sends WHERE org_id=? AND recipient_user_id=? AND digest_type IN ('thread_nudge', 'daily_tasks')
      GROUP BY period_key ORDER BY MAX(created_at) DESC LIMIT 1`, [orgId, userId]);
  return rows[0] ? { at: rows[0].at, items: rows[0].items } : null;
}

async function testsUsed(query, orgId, userId, today) {
  const [r] = await query(`SELECT COUNT(*)::int AS n FROM digest_sends WHERE org_id=? AND recipient_user_id=? AND digest_type='morning_test' AND period_key LIKE ?`,
    [orgId, userId, `day:${today}#%`]);
  return r ? r.n : 0;
}

function mount(ctx) {
  const { query, requireAuth, wrap } = ctx;
  const app = routers.r1;

  app.get("/me/morning-email", requireAuth, wrap(async (req, res) => {
    const t = await todaysEmail(query, req.user);
    if (!t) return res.status(404).json({ error: "Not found" });
    const used = await testsUsed(query, t.org.id, t.u.id, t.today);
    res.json({
      // THREAD-4: the whole email as it lands, byte for byte (the Resend client adds the type faces to every send).
      today: t.today, subject: t.mail.subject, html: require("../shared/staffType").withFaces(t.mail.html), text: t.mail.text, items: MT.itemCount(t.p),
      older: { total: t.p.older },   // the quiet line's count: the number Tasks shows as due or overdue
      wouldSend: !t.why, why: t.why, whyWords: t.why ? WHY[t.why] : null,
      to: t.u.email, lastSent: await lastSent(query, t.org.id, t.u.id),
      testsLeft: Math.max(0, TESTS_A_DAY - used), testsADay: TESTS_A_DAY,
    });
  }));

  app.post("/me/morning-email/test", requireAuth, wrap(async (req, res) => {
    const t = await todaysEmail(query, req.user);
    if (!t) return res.status(404).json({ error: "Not found" });
    // Her own sign-in address, read from her row: never a body field, never anyone else.
    const to = t.u.email;
    if (!to) return res.status(400).json({ error: "Your account has no email address to send to." });
    let slot = null;
    for (let n = 1; n <= TESTS_A_DAY && !slot; n++)
      slot = await S().reserveDigest(t.org.id, "morning_test", `day:${t.today}#${n}`, t.u.id, to, "user", { items: MT.itemCount(t.p) });
    if (!slot) return res.status(429).json({ error: `You've sent ${TESTS_A_DAY} tests today. You can send more tomorrow.`, testsLeft: 0 });
    // A test is hers to ask for from any org, a demo's included: it goes only to her own sign-in address.
    const told = {};
    const sent = await MT.send(t.org, to, `[Test] ${t.mail.subject}`, t.mail.html, t.mail.text, told);
    if (!sent) {
      await query(`DELETE FROM digest_sends WHERE id=?`, [slot]);   // it never went: the slot is hers again
      return res.status(502).json({ error: WNS.notSentSentence("The test", told), reason: WNS.whyNotSent(told).reason });
    }
    res.json({ sent: true, to, subject: `[Test] ${t.mail.subject}`, testsLeft: Math.max(0, TESTS_A_DAY - await testsUsed(query, t.org.id, t.u.id, t.today)) });
  }));
}

module.exports = { routers, mount, TESTS_A_DAY };
