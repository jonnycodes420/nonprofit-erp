// LANDING-6 item 6 · SITE PARTNERS: "In their words" on the website, set on /ops.
//
// Guards security (the build's one new suite): the only door that writes the public site's partner
// quote and logos is super-admin only, a logo upload is a cream PNG with the original kept and never
// served, and the public read carries what the site draws and nothing else (no file names, no who
// uploaded). Also: emptied, the public read says empty, so the section hides on every page.
//
// HOW IT GOES RED (planted and seen): drop `opsOnly` from the PUT in server/site/sitePartnerRoutes.js
// and §1 fails (a staff admin writes the site); serve `original` in logoPng and §3 fails (the bytes
// are the upload's, not cream); add original_name to publicView's logos and §2 fails.
//
// Made-up names only. Never a customer's name, words or logo.
const bcrypt = require("bcryptjs");
const sharp = require("sharp");
const { ok, summary, login, api, q, closeDb, BASE } = require("./helpers");

const ORG = "org_l6sp", PASS = "loadtest1234";
const SUPER = "l6sp-super@example.org", STAFF = "l6sp-staff@example.org";
const WORDS = "We found a friend we had lost. One call later, it was a $5,000 gift.";
const GOLD = "One call later, it was a $5,000 gift.";

(async () => {
  for (const sql of [`DELETE FROM users WHERE org_id = $1`, `DELETE FROM orgs WHERE id = $1`]) await q(sql, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Made-up Site Org','l6sp-org',1,'active','team')`, [ORG]);
  const hash = bcrypt.hashSync(PASS, 10);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_l6sp_super',$1,$2,$3,'Site Super','admin',true), ('u_l6sp_staff',$1,$4,$3,'Site Staff','admin',false)`, [ORG, SUPER, hash, STAFF]);
  const sup = await login(SUPER), staff = await login(STAFF);
  // Start empty, whatever an earlier run left.
  const before = await api("GET", "/ops/site-partners", sup);
  await api("PUT", "/ops/site-partners/quote", sup, { words: "", gold: "", who: "", figure: "" });
  for (const l of (before.body && before.body.logos) || []) await api("DELETE", "/ops/site-partners/logos/" + l.id, sup);

  console.log("\n— §1 · only a super-admin writes the site —");
  {
    const reads = await api("GET", "/ops/site-partners", staff);
    const put = await api("PUT", "/ops/site-partners/quote", staff, { words: WORDS, gold: GOLD, who: "Pat Example" });
    const post = await api("POST", "/ops/site-partners/logos", staff, { file: "data:image/png;base64,iVBORw0KGgo=", name: "x.png", alt: "Made-up" });
    const anon = await fetch(BASE + "/ops/site-partners/quote", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ words: WORDS, who: "x" }) });
    ok("§1 a staff admin gets 404 on read, quote and upload; no sign-in is refused too", reads.status === 404 && put.status === 404 && post.status === 404 && anon.status >= 401, [reads.status, put.status, post.status, anon.status]);
    const pub = await (await fetch(BASE + "/public/site-partners")).json();
    ok("§1 …and nothing reached the public read", pub.quote === null && pub.logos.length === 0, pub);
  }

  console.log("\n— §2 · the quote: gold ends it, the figure is in it, the public read carries only what the site draws —");
  {
    const badGold = await api("PUT", "/ops/site-partners/quote", sup, { words: WORDS, gold: "a friend", who: "Pat Example" });
    const badFig = await api("PUT", "/ops/site-partners/quote", sup, { words: WORDS, gold: GOLD, who: "Pat Example", figure: "$9,000" });
    const noWho = await api("PUT", "/ops/site-partners/quote", sup, { words: WORDS, gold: GOLD, who: "" });
    ok("§2 gold that is not the ending, a figure not in the quote, and no attribution are each refused", badGold.status === 400 && badFig.status === 400 && noWho.status === 400, [badGold.body, badFig.body, noWho.body]);
    const good = await api("PUT", "/ops/site-partners/quote", sup, { words: WORDS, gold: GOLD, who: "Pat Example, Made-up Food Bank", figure: "$5,000" });
    ok("§2 a good quote saves", good.status === 200, good.body);
  }

  console.log("\n— §3 · a logo is turned cream, the original is kept and never served —");
  let logoId = null;
  {
    const ink = await sharp({ create: { width: 240, height: 80, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } })
      .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect x="20" y="20" width="200" height="40" fill="#123456"/></svg>`) }]).png().toBuffer();
    const up = await api("POST", "/ops/site-partners/logos", sup, { file: "data:image/png;base64," + ink.toString("base64"), name: "madeup-logo.png", alt: "Made-up Food Bank" });
    logoId = up.body && up.body.id;
    const short = await api("POST", "/ops/site-partners/logos", sup, { file: "data:image/png;base64," + ink.toString("base64"), name: "x.png", alt: "x" });
    const html = await api("POST", "/ops/site-partners/logos", sup, { file: "data:text/html;base64," + Buffer.from("<b>x</b>").toString("base64"), name: "x.html", alt: "Made-up" });
    ok("§3 the upload saves; alt under 3 letters and a non-image are refused", up.status < 300 && !!logoId && short.status === 400 && html.status === 400, [up.status, short.body, html.body]);
    const row = (await q(`SELECT original, cream FROM site_partner_logos WHERE id = $1`, [logoId]))[0];
    ok("§3 the original is kept, byte for byte", row && Buffer.compare(row.original, ink) === 0);
    const r = await fetch(BASE + `/public/site-partners/logos/${logoId}.png`);
    const served = Buffer.from(await r.arrayBuffer());
    const { data, info } = await sharp(served).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
    let dark = 0, shown = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) { shown++; if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) dark++; }
    ok("§3 what the site serves is cream on clear (no ink pixel), not the upload", r.status === 200 && r.headers.get("content-type") === "image/png" && shown > 0 && dark === 0 && Buffer.compare(served, ink) !== 0, { status: r.status, shown, dark, w: info.width });
    const bogus = await fetch(BASE + "/public/site-partners/logos/..%2F..%2Fetc.png");
    ok("§3 a logo path that is not an id is a 404", bogus.status === 404);
  }

  console.log("\n— §4 · the public read: what the site draws, and nothing else —");
  {
    const pub = await (await fetch(BASE + "/public/site-partners")).json();
    const l = pub.logos[0] || {};
    ok("§4 the quote is split lead/gold, with the figure to count", pub.quote && pub.quote.gold === GOLD && pub.quote.figure && pub.quote.figure.to === 5000 && pub.quote.figure.pre === "$", pub.quote);
    ok("§4 a logo carries id, alt, size and src only (no file name, no uploader)", JSON.stringify(Object.keys(l).sort()) === JSON.stringify(["alt", "height", "id", "src", "width"]), Object.keys(l));
  }

  console.log("\n— §5 · emptied, the site shows nothing —");
  {
    await api("PUT", "/ops/site-partners/quote", sup, { words: "", gold: "", who: "", figure: "" });
    await api("DELETE", "/ops/site-partners/logos/" + logoId, sup);
    const pub = await (await fetch(BASE + "/public/site-partners")).json();
    ok("§5 no quote and no logo: the section has nothing to draw", pub.quote === null && pub.logos.length === 0, pub);
    const kept = await q(`SELECT removed_at IS NOT NULL AS gone FROM site_partner_logos WHERE id = $1`, [logoId]);
    ok("§5 …and the removed logo's row stays, marked removed", kept[0] && kept[0].gone);
  }

  await q(`DELETE FROM site_partner_logos WHERE created_by = 'u_l6sp_super'`).catch(() => {});
  await q(`DELETE FROM users WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id = $1`, [ORG]).catch(() => {});
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
