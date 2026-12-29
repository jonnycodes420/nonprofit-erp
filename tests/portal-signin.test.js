// tests/portal-signin.test.js · A DONOR'S EMAILED LINK OPENS THE DONOR PORTAL.
//
// FIX-199 (PR 1060) took `portalTimeline` out of server/give/portal.js's list of shared names, and two routes still used
// it. The sign-in used up the link, set the cookie, then answered 500, so the page said "Link expired"; opening an impact
// update answered 500 too. No suite went through the real sign-in. A video on a donor page had the same fault since the
// file was split (`parseVideoRef`, server/give/helpers.js).
//
//   §1 the link signs a donor in, once, with one line on their timeline; the session opens the portal
//   §2 opening an impact update is written down
//   §3 a YouTube or Vimeo link is kept on a giving page, and any other address is refused with its sentence
//
// HOW IT GOES RED: on main at 673c7a9 §1, §2 and §3 do. The whole class (a name used and never defined) is
// scripts/ci/undef-scan.js, in the quick checks.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, BASE } = require("./helpers");

const T = crypto.randomBytes(5).toString("hex"), ORG = "org_psign" + T, SLUG = "psign" + T, DON = "d_psign" + T;
const WHO = `ada.${T}@psign-fixture.org`, STAFF = `staff.${T}@psign-fixture.org`;
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const post = (path, body, cookie) => fetch(`${BASE}/portal/${SLUG}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})), cookie: (r.headers.get("set-cookie") || "").split(";")[0] }));
const lines = async () => (await q("SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at, id", [ORG, DON])).map(r => r.note);

(async () => {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Portal Sign-in Test',$2,1,'active','team','America/New_York')`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Staff Test','admin')`, ["u_psign" + T, ORG, STAFF, await bcrypt.hash("loadtest1234", 4)]);
  await q(`INSERT INTO portal_settings (org_id,enabled) VALUES ($1,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email) VALUES ($1,$2,'Ada Test',$3)`, [DON, ORG, WHO]);
  await q(`INSERT INTO impact_updates (id,org_id,title,body) VALUES ($1,$2,'Forty new desks','They arrived.')`, ["iu_" + T, ORG]);
  const token = crypto.randomBytes(32).toString("base64url");
  await q(`INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,purpose) VALUES ($1,$2,$3,$4,NOW()+INTERVAL '15 minutes','portal')`, ["pml_" + T, ORG, WHO, sha(token)]);

  // ═══ §1 ═══
  const a = await post("verify", { token });
  ok("§1 the emailed link signs the donor in", a.status === 200 && a.body.ok === true && !!a.cookie, [a.status, a.body]);
  const s = await fetch(`${BASE}/portal/${SLUG}/session`, { headers: { Cookie: a.cookie } }), who = await s.json().catch(() => ({}));
  ok("§1 and that session opens the portal as them", s.status === 200 && who.email === WHO, [s.status, who]);
  ok("§1 their timeline says so once", (await lines()).filter(n => n === "Portal: donor signed in").length === 1, await lines());
  const again = await post("verify", { token });
  ok("§1 the same link works only once", again.status === 400 && !again.cookie, [again.status, again.body]);

  // ═══ §2 ═══
  const v = await post(`impact/iu_${T}/viewed`, {}, a.cookie);
  ok("§2 opening an impact update is written down, once", v.status === 200 && (await lines()).filter(n => /viewed impact update/.test(n)).length === 1, [v.status, v.body, await lines()]);

  // ═══ §3 ═══
  const tok = (await login(STAFF)).token || await login(STAFF);
  const pg = await api("POST", "/giving-pages", tok, { title: "Desks " + T, slug: "desks-" + T });
  const id = pg.body && (pg.body.id || (pg.body.page && pg.body.page.id));
  const save = url => api("PUT", `/giving-pages/${id}/page/draft`, tok, { widgets: [{ id: "w1", type: "video", url }] });
  const kept = async () => JSON.stringify((await q("SELECT draft FROM giving_pages WHERE id=$1", [id]))[0]);
  for (const [url, vid] of [["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"], ["https://vimeo.com/76979871", "76979871"]]) {
    const r = await save(url); ok(`§3 ${new URL(url).host} is kept on a giving page`, r.status === 200 && (await kept()).includes(vid), [pg.status, r.status, r.body]);
  }
  const no = await save("https://example.com/film"); ok("§3 any other address is refused in a sentence", no.status === 400 && /YouTube or Vimeo link/.test(no.body.message || ""), [no.status, no.body]);

  await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
