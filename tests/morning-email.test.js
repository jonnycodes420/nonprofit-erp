// THREAD-4 · The morning email tells her who to call today and why. It guards email.
//
//   §1 the five in the email are Home's five: the same people in the same order as GET /home/five for the same
//      org and the same day. Planted defect: the email ranks its five by a different field (by name) (red).
//   §2 an org whose Kind is Fixture never sends it, whoever presses the button. Planted defect: the fixture check
//      in morningToday.neverSends removed (red).
//   §3 every link in the email survives GET and HEAD with zero writes: no org change, no audit row, her email
//      still on. Every app link lands on a page Steward has (Home, Thank-yous, a profile in the five, Volunteers on
//      Never given, Settings' Your email, the unsubscribe page).
//
// The clock is the suite's own (tests/clock.js), and the email goes to the local Resend sink only. Made-up names.
"use strict";
const http = require("http");
const { ok, summary, api, q, closeDb, drainQueue, BASE, SINK_PORT } = require("./helpers");
const { civilDay } = require("./clock");

const uniq = () => Math.random().toString(36).slice(2, 8);
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));

function startSink(port) {
  const captured = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      let parsed = {}; try { parsed = JSON.parse(b); } catch {}
      captured.push(parsed);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "sunk_" + captured.length }));
    });
  });
  return new Promise(resolve => { srv.on("error", () => resolve(null)); srv.listen(port, () => resolve({ srv, captured })); });
}

async function makeOrg(name, admin) {
  const email = `${admin.toLowerCase().replace(/[^a-z]+/g, ".")}-${uniq()}@test.local`;
  const reg = await fetch(BASE + "/auth/register-org", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: `${name} ${uniq()}`, userName: admin, email, password: "loadtest1234" }),
  }).then(r => r.json());
  const tok = reg.token, orgId = reg.org.id;
  await q("UPDATE orgs SET emails_enabled=true, staff_mail_enabled=true, onboarded_at=NOW(), onboarded_via='test' WHERE id=$1", [orgId]);
  await api("PUT", "/me/notification-prefs", tok, { morningEmail: true, brief: { days: "every_day" } });
  return { tok, orgId, email };
}

// Three people, each with a gift in the last fortnight that nobody has thanked: Home's five has them all. Dated from before
// this week's Monday (FIX-88): a gift since Monday is done for the week's five (weekFive.js doneBy), so "3 days ago" left one
// person out from Thursday to Sunday, and the suite was red on those days.
async function givers(tok, today) {
  const sinceMonday = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
  const day = n => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - sinceMonday - n); return d.toISOString().slice(0, 10); };
  for (const [name, amount, ago] of [["Odile Farrow", 2500, 1], ["Benedikt Orme", 900, 4], ["Wilhelmina Strand", 4200, 7]]) {
    const d = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}-${uniq()}@test.local`, stage: "donor" });
    await api("POST", `/donors/${d.body.id}/gifts`, tok, { amount, date: day(ago), type: "check" });
  }
}

const hrefs = html => [...new Set([...String(html).matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, "&")))];

(async () => {
  console.log("morning-email (THREAD-4)");
  const sink = await startSink(SINK_PORT);
  if (!sink) { console.error(`could not bind the sink on :${SINK_PORT}`); process.exit(1); }
  const { captured } = sink;
  const to = addr => captured.filter(m => (Array.isArray(m.to) ? m.to : [m.to]).includes(addr));
  const today = civilDay();
  try {
    const A = await makeOrg("Larkspur Commons", "Wren Ashdown");
    await givers(A.tok, today);

    // ── §1 the email's five are Home's five ────────────────────────────────
    let html = "";
    {
      captured.length = 0;
      const run = await api("POST", "/nudges/run", A.tok, { today, force: true });
      await settle();
      const got = to(A.email);
      html = (got[0] && got[0].html) || "";
      ok("§1 the morning run sent her one email", got.length === 1 && (run.body?.sent || []).some(s => s.email === A.email),
        { sent: run.body?.sent, skipped: run.body?.skipped, n: got.length });
      ok("§1 with a plain-text part", got[0] && typeof got[0].text === "string" && /Good morning, Wren\./.test(got[0].text), got[0] && String(got[0].text).slice(0, 120));
      const home = await api("GET", `/home/five?asOf=${today}`, A.tok);
      const homeIds = (home.body?.open || []).slice(0, 5).map(r => r.donorId);
      const mailIds = [...html.matchAll(/data-five="([^"]+)"/g)].map(m => m[1]);
      ok("§1 Home's five has people in it to compare", homeIds.length >= 3, home.body);
      ok("§1 the email's five are Home's five, in Home's order", mailIds.length === homeIds.length && mailIds.every((id, i) => id === homeIds[i]),
        { mail: mailIds, home: homeIds });
      const pv = await api("GET", "/me/morning-email", A.tok);
      ok("§1 the preview is the sent email, byte for byte", pv.status === 200 && pv.body?.html === html && pv.body?.subject === got[0]?.subject,
        { previewLen: pv.body?.html?.length, sentLen: html.length });
    }

    // ── §2 a fixture org never sends ───────────────────────────────────────
    {
      const F = await makeOrg("Quillon Test Works", "Ansel Merrow");
      await givers(F.tok, today);
      await q("UPDATE orgs SET org_kind='fixture' WHERE id=$1", [F.orgId]);
      captured.length = 0;
      const run = await api("POST", "/nudges/run", F.tok, { today, force: true });
      await settle();
      ok("§2 a Kind Fixture org sends nobody the morning email", to(F.email).length === 0 && captured.length === 0 && !(run.body?.sent || []).length,
        { captured: captured.map(m => m.to), sent: run.body?.sent });
      ok("§2 …and says why", (run.body?.skipped || []).some(s => s.reason === "fixture_org"), run.body?.skipped);
      const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM digest_sends WHERE org_id=$1 AND digest_type='thread_nudge'`, [F.orgId]);
      ok("§2 …and reserves no morning ledger", n === 0, n);
    }

    // ── §3 every link survives GET and HEAD, with zero writes ──────────────
    {
      const links = hrefs(html);
      const fiveIds = new Set([...html.matchAll(/data-five="([^"]+)"/g)].map(m => m[1]));
      const app = (await api("GET", "/health")).body?.appUrl;
      const pages = [
        /^\/dashboard$/, /^\/dashboard\?panel=thanks$/, /^\/app\/volunteers\?giving=never$/, /^\/app\/settings\?section=myemail$/,
        /^\/unsubscribe\?token=[\w-]+\.[\w-]+$/, /^\/donors\/([^/?#]+)$/,
      ];
      const pathOf = u => { const x = new URL(u); return x.pathname + x.search; };
      const unknown = links.filter(u => !/\/landscapes\//.test(u) && !pages.some(p => p.test(pathOf(u))));
      ok("§3 the email has links to follow", links.length >= 5, links);
      ok("§3 every app link opens a page Steward has", unknown.length === 0, unknown);
      const profiles = links.map(u => (/^\/donors\/([^/?#]+)$/.exec(pathOf(u)) || [])[1]).filter(Boolean).map(decodeURIComponent);
      ok("§3 every profile button opens one of the five", profiles.length === fiveIds.size && profiles.every(id => fiveIds.has(id)), { profiles, five: [...fiveIds] });
      if (app) ok("§3 app links are on the app's own address", links.filter(u => !/\/landscapes\//.test(u)).every(u => u.startsWith(app)), { app, links });

      const writes = async () => {
        const [c] = await q(`SELECT COUNT(*)::int AS n FROM org_changes WHERE org_key=$1`, [A.orgId]);
        const [a] = await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1`, [A.orgId]);
        const [u] = await q(`SELECT notify_thread_nudge, notify_daily_tasks FROM users WHERE email=$1`, [A.email]);
        return JSON.stringify([c.n, a.n, u]);
      };
      // The run's own audit row lands on the response's "finish": wait for the counts to hold still.
      // FIX-88: and the scores a gift leaves for a few seconds later are not a link's write: let them land first.
      await drainQueue({ orgId: A.orgId, scores: true });
      let before = await writes();
      for (let i = 0; i < 20; i++) { await settle(150); const n = await writes(); if (n === before) break; before = n; }
      const answers = [];
      for (const u of links) {
        // An app page is served by the app; its server-side half (the photo, the unsubscribe page) is the API's.
        const url = /\/landscapes\//.test(u) ? u : /\/unsubscribe\?/.test(u) ? BASE + pathOf(u) : null;
        if (!url) continue;
        const g = await fetch(url, { redirect: "manual" }), h = await fetch(url, { method: "HEAD", redirect: "manual" });
        answers.push([pathOf(url), g.status, h.status, g.headers.get("content-type")]);
      }
      await settle(400);
      const after = await writes();
      ok("§3 the photo and the unsubscribe page answer GET and HEAD", answers.length >= 2 && answers.every(a => a[1] === 200 && a[2] === 200), answers);
      ok("§3 the photo is a JPEG every mail app can draw", answers.some(a => /\/landscapes\//.test(a[0]) && /image\/jpeg/.test(a[3] || "")), answers);
      ok("§3 following every link wrote nothing", after === before, { before, after });
    }
  } finally {
    await new Promise(res => sink.srv.close(() => res()));
    await closeDb().catch(() => {});
  }
  summary();
})().catch(e => { console.error(e); process.exit(1); });
