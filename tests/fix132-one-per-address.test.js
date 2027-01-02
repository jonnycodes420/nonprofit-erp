// tests/fix132-one-per-address.test.js · FIX-132. ONE CAMPAIGN, ONE EMAIL PER ADDRESS, AND SEND PRESSED AGAIN
// MAILS NOBODY TWICE.
// touches INV-1, INV-2 and INV-12; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people.
//   §1 Send pressed again on a send that was cut off: nobody twice, and the rest are reached
//   §2 two people at one address: the count, the list it opens, the number answered and the emails agree
//      (sent now, scheduled, Campaign emails off, a letter that thanks people for giving)
//   §3 every kind of no, on the older record and on the newer one; one of the two has died; a yes that becomes a no mid-send
//   §4 who the email greets, in the send, the preview, the held copy and the "as sent" page
//   §5 the true reason somebody was left out, and every reason the send can write has its own words
//   §6 a journey writes to an inbox once a week, and Going out lists one
//   §7 to §11 FIX-201: a send that a deploy or a crash cuts off is finished, once each (tests/lib/fix201Checks.js)
//
// HOW IT GOES RED: on main the send walks everybody, so §1 mails people twice and §2 sends three where the button
// said two. Planted: the send walking everybody again while the count stays right (§2, §3).
"use strict";

const http = require("http");
const path = require("path");

const PORT = Number(process.env.MATRIX_PORT || 5698);
const SINK = Number(process.env.SINK_PORT || 5617);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
// FIX-201: a database of its own. §7 to §11 stop and start the only worker there is, and the battery's shared server works the
// queue of the shared one.
const ADMIN_URL = process.env.DATABASE_URL, DB = `steward_f132_${require("crypto").randomBytes(4).toString("hex")}`;
process.env.DATABASE_URL = ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const admin = async sql => { const c = new (require("pg").Client)({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const dropped = () => admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.TEST_MODE = "1";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = "re_dummy_local";
process.env.RESEND_BASE_URL = `http://localhost:${SINK}`;
process.env.DEMO_SMTP_FROM = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("./helpers");
const ROOT = path.join(__dirname, "..");
const run = require("crypto").randomBytes(4).toString("hex");
const sys = "'system:test','test'";
const PW = "loadtest1234";

const MAIL = [];
let onMail = null;   // §3: something that happens while the send is running
// FIX-201: like Resend. The same key with the same words is the first answer again, and nothing is sent; with other words it is
// refused. MAIL is what the service took. ASKED is every time it was asked.
const KEYS = new Map(), ASKED = [];
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", async () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
    const m = { to: [].concat(j.to || []).join(",").trim().toLowerCase(), subject: j.subject || "", html: j.html || "" };
    const k = req.headers["idempotency-key"], had = k && KEYS.get(k), asked = { to: m.to, k, answer: !had ? "new" : had.b === b ? "the same" : "refused" }; ASKED.push(asked);
    const answer = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (had) return had.b === b ? answer(200, { id: had.id }) : answer(409, { statusCode: 409, name: "invalid_idempotent_request", message: "Same idempotency key used with a different request payload." });
    const r = onMail && await onMail(m); if (r && r.status) return answer(r.status, r.body);
    MAIL.push(m); const id = "re_sink_" + MAIL.length; if (k) KEYS.set(k, { to: m.to, b, id });
    if (typeof r === "function") await r();   // taken, and the answer is late
    answer(200, { id }); });
});
const sentTo = (addr, from = 0) => MAIL.slice(from).filter(m => m.to === addr.toLowerCase());
const wait = ms => new Promise(r => setTimeout(r, ms));

// ── the emails ───────────────────────────────────────────────────────────────
const words = (...t) => ({ type: "richtext", blocks: t.map(text => ({ type: "p", text })) });
const frame = (...b) => [{ type: "header" }, ...b, { type: "signature", name: "Wren Halloway", title: "Director" }, { type: "footer" }];
const NEWS = frame(words("Hello {{first_name}},", "The garden opens in April."));
const APPEAL = frame(words("Hello {{first_name}},", "The garden opens in April."), { type: "button", action: "give", label: "Give a spring gift", url: "" });
const THANKS = frame(words("Hello {{first_name}},", "Thank you for your gift last year. The garden opens in April."));
const hello = m => ((/Hello ([^,<]+),/.exec(((m || {}).html || (m || {}).body || "").replace(/<[^>]+>/g, " ")) || [])[1] || "").trim();

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  console.log("fix132-one-per-address (FIX-132)");
  await new Promise(r => sink.listen(SINK, r));
  require("../server.js");
  await require("./helpers").untilReady();
  const ORG = `org_fix132_${run}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
           VALUES ($1,'Fix One Three Two Arts',$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Arts Inc','12-3456782','Wren Halloway','Director')`, [ORG]);
  const mail = who => `${who}-${run}@fix132.invalid`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Halloway','admin')`, [`u1_${run}`, ORG, mail("wren"), bcrypt.hashSync(PW, 4)]);
  const tok = await login(mail("wren"), PW);
  const D = id => `d_f132_${run}_${id}`;
  let clock = 1000;   // everybody is added a minute after the one before, unless a test says otherwise
  const person = async (id, name, { email = mail(id), house = null, gave = true, set = {}, at = clock-- } = {}) => {
    if (house) await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,$3,${sys}) ON CONFLICT DO NOTHING`, [`h_${run}_${house}`, ORG, house]);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,household_id,created_at,created_by,created_by_name)
       VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,$5,$6,$7,NOW() - $8 * INTERVAL '1 minute',${sys})`, [D(id), ORG, name, email, gave ? 100 : 0, gave ? 1 : 0, house ? `h_${run}_${house}` : null, at]);
    if (gave) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,'2025-01-05','cash',${sys})`, [`g_${run}_${id}`, ORG, D(id)]);
    for (const [k, v] of Object.entries(set)) await q(`UPDATE donors SET ${k}=$2 WHERE id=$1`, [D(id), v]);
    return D(id);
  };
  await mailTypesOn(ORG, "everyone");
  const typeOn = on => q(`UPDATE org_mail_types SET is_on=$2 WHERE org_id=$1 AND type_key='campaign'`, [ORG, on]);
  const people = (...ids) => ({ mode: "manual", donorIds: ids.map(D) });

  const make = async (name, blocks, segment, extra = {}) => (await api("POST", "/campaigns", tok, { name, subject: "News from the garden", segment, emailBlocks: blocks, body: "", ...extra })).body;
  const rowsOf = async id => { const m = new Map(); for (const r of await q(`SELECT * FROM campaign_recipients WHERE campaign_id=$1 ORDER BY created_at, id`, [id])) m.set(r.donor_id, [...(m.get(r.donor_id) || []), r]); return m; };
  const settle = async id => { for (let i = 0; i < 600; i++) { const [c] = await q(`SELECT status FROM campaigns WHERE id=$1`, [id]); if (["sent", "failed"].includes(c.status)) break; await wait(100); } return rowsOf(id); };
  const send = async id => { const from = MAIL.length, r = await api("POST", `/campaigns/${id}/send`, tok, {}); const rows = await settle(id); return { count: r.body.recipientCount, status: r.status, rows, from, emails: MAIL.length - from }; };
  const sendDue = async id => { const from = MAIL.length; await q(`UPDATE campaigns SET status='scheduled', scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [id]);
    await require("../routes/jobs").processScheduledCampaigns(); return { rows: await settle(id), from, emails: MAIL.length - from }; };
  const why = (r, id) => ((r.rows.get(D(id)) || [])[0] || {}).failure_reason || null;
  const PG = await import("../shared/pastGiving.js"), A = await import("../shared/asksForGift.js");
  const count = async (segment, blocks) => (await api("POST", "/campaigns/segment-preview", tok, { segment, asksForGift: A.readAsk({ blocks, segment }).asks, donorOnlyCopy: PG.openClaims ? PG.openClaims(blocks).length > 0 : false })).body;
  const opened = async (source, part) => { const p = new URLSearchParams({ part, pageSize: "100" }); for (const [k, v] of Object.entries(source || {})) if (k !== "key" && v !== false) p.set(k, typeof v === "string" ? v : JSON.stringify(v));
    const r = await api("GET", `/figures/campaign-audience/rows?${p}`, tok); return ((r.body && r.body.rows) || []).map(x => x.donor_id || x.id); };
  const preview = async (as, segment, blocks = NEWS) => (await api("POST", "/email-preview", tok, { blocks, subject: "News", as: D(as), campaign: true, segment })).body;
  const cutOff = id => q(`UPDATE campaigns SET status='sending', updated_at=NOW() - INTERVAL '16 minutes' WHERE id=$1`, [id]);
  const result = async id => (await api("GET", `/campaigns/${id}`, tok)).body.delivery || {};

  // ── §1 Send pressed again ──────────────────────────────────────────────────
  console.log("\n§1 Send pressed again on a send that was cut off");
  const CREW = ["ada", "ben", "cleo", "dev", "eve", "finn", "gia"];
  for (const id of CREW) await person(id, id[0].toUpperCase() + id.slice(1) + " Marsh");
  await person("gus", "Gus Marsh", { email: mail("ada").toUpperCase() });   // at Ada's address, added after her
  const stuck = await make("Garden news", NEWS, people(...CREW, "gus"));
  const put = (who, sent, reason, email = mail(who)) => q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,sent_at,failure_reason) VALUES ($1,$2,$3,$4,$5,${sent ? "NOW()" : "NULL"},$6)`,
    [`cr_${run}_${who}`, ORG, stuck.id, D(who), email, reason]);
  await put("ada", true, null); await put("ben", false, null);   // went; and cut off between the row and the answer
  await put("cleo", false, "auto_email_off: campaign emails are off for your organization");   // held
  await put("dev", false, "suppressed: unsubscribed");   // left out then, and has asked to hear again since
  await put("eve", false, "You can only send emails from a verified domain");   // refused, so it never went
  await cutOff(stuck.id);
  const s1 = await send(stuck.id);
  ok("§1 nobody it went to, may have gone to, or is held for is mailed again", !["ada", "ben", "cleo"].some(w => sentTo(mail(w), s1.from).length), s1);
  ok("§1 and everybody who hadn't been reached gets it, once", ["dev", "eve", "finn", "gia"].every(w => sentTo(mail(w), s1.from).length === 1) && s1.emails === 4 && s1.count === 4, { emails: s1.emails, count: s1.count });
  ok("§1 one row for each person, and the one who shares Ada's address says so", [...s1.rows.values()].every(r => r.length === 1) && s1.rows.size === 8 && why(s1, "gus") === "suppressed: same_address", [...s1.rows].map(([k, v]) => [k, v.length, v[0].failure_reason]));
  const res1 = await result(stuck.id);
  ok("§1 the result counts everybody it went to, both times, and says one may have gone", res1.sentence === "Sent to 5 of 8 · 3 not sent" && (res1.reasons || []).some(r => r.n === 1 && /^May have gone/.test(r.reason)), res1);
  const [c1] = await q(`SELECT recipient_count FROM campaigns WHERE id=$1`, [stuck.id]);
  ok("§1 and so does the campaign's own number", Number(c1.recipient_count) === 5, c1);
  await cutOff(stuck.id);
  const s1b = await send(stuck.id);
  ok("§1 pressed a third time, nothing goes", s1b.emails === 0 && s1b.count === 0 && (await result(stuck.id)).sentence === res1.sentence, s1b.emails);

  // The server stops while the provider has the email: the answer never comes back. FIX-201: it is asked for twice more, always
  // with the key it was first asked for with, and after that never again.
  const keysOf = (who, from) => ASKED.slice(from).filter(a => a.to === mail(who)).map(a => a.k);
  const thrice = k => k.length === 3 && new Set(k).size === 1 && !!k[0];
  let a0 = ASKED.length;
  const lost = await make("Garden news, a lost answer", NEWS, people("finn", "gia"));
  onMail = async m => (m.to === mail("finn") ? { status: 500, body: { name: "application_error", message: "Internal server error" } } : null);
  await send(lost.id); onMail = null;
  await cutOff(lost.id);
  const s1c = await send(lost.id);
  ok("§1 an email the provider never answered for was asked for three times with one key", thrice(keysOf("finn", a0)), keysOf("finn", a0));
  ok("§1 an email the provider never answered for may have gone, so it isn't sent again", s1c.emails === 0 && (await result(lost.id)).reasons.some(r => /^May have gone/.test(r.reason)), { emails: s1c.emails, rows: [...s1c.rows.values()].flat().map(r => r.failure_reason) });
  // An error with a name and no status isn't a refusal; one with a status in the 400s is, and may go later.
  for (const [what, status, body, again] of [["a named error with no status", 503, { name: "service_unavailable", message: "Service unavailable" }, 0], ["a refusal", 422, { name: "validation_error", statusCode: 422, message: "Not now" }, 1]]) {
    a0 = ASKED.length; const e = await make("Garden news, " + what, NEWS, people("gia")); onMail = async () => ({ status, body }); await send(e.id); onMail = null; await cutOff(e.id);
    const r = await send(e.id); ok(`§1 ${what}: pressed again, ${again} go`, r.emails === again, r.emails);
    ok(`§1 ${what}: ${again ? "asked for again with a new key, because it surely didn't go" : "asked for with one key only"}`, again ? new Set(keysOf("gia", a0)).size === 2 : thrice(keysOf("gia", a0)), keysOf("gia", a0));
  }
  // Cut off before this build, pressed after it: the count and the list under it give one reason.
  await person("ola", "Ola Dean", { email: mail("dean") }); await person("oz", "Oz Dean", { email: mail("dean") });
  const older = await make("Garden news, from before", NEWS, people("ola", "oz", "gia"));
  await q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,sent_at) VALUES ($1,$2,$3,$4,$5,NOW())`, [`cr_${run}_ola`, ORG, older.id, D("ola"), mail("dean").toUpperCase()]);
  await cutOff(older.id); await send(older.id);
  const said1 = (await api("GET", `/campaigns/${older.id}`, tok)).body, listed1 = said1.recipients.filter(r => r.why).map(r => r.why);
  ok("§1 a row from before this build counts as somebody who got it", JSON.stringify(said1.delivery.reasons) === JSON.stringify([{ reason: "Shares an address with someone who got it", n: 1 }]) && listed1.length === 1 && listed1[0] === said1.delivery.reasons[0].reason, [said1.delivery.reasons, listed1]);
  // Two sends of one campaign at the same moment, whatever let the second one in.
  const two = await make("Garden news, twice at once", NEWS, people(...CREW));
  const [row2] = await q(`SELECT * FROM campaigns WHERE id=$1`, [two.id]), [org2] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
  const S = require("../server/boot/share").ctx, f2 = MAIL.length;
  await Promise.all([S.runCampaignSend(row2, org2), S.runCampaignSend(row2, org2)].map(p => p.catch(() => {})));
  ok("§1 two sends running at once still mail nobody twice", CREW.every(w => sentTo(mail(w), f2).length === 1), CREW.map(w => sentTo(mail(w), f2).length));
  // A long send says it is still running.
  const long = await make("Garden news, slowly", NEWS, people("ada", "ben"));
  let fresh = null;
  onMail = async m => { if (m.to === mail("ada")) await q(`UPDATE campaigns SET updated_at=NOW() - INTERVAL '14 minutes' WHERE id=$1`, [long.id]);
    else [fresh] = await q(`SELECT updated_at > NOW() - INTERVAL '1 minute' AS yes FROM campaigns WHERE id=$1`, [long.id]); return null; };
  const { BEAT } = require("../server/outreach/onePerAddress"), beat = BEAT.everyMs; BEAT.everyMs = 0;
  await send(long.id); onMail = null; BEAT.everyMs = beat;
  ok("§1 a send that is still running keeps saying so, so it isn't taken for a dead one", !!fresh && fresh.yes === true, fresh);

  // ── §2 one address, one email ──────────────────────────────────────────────
  console.log("\n§2 the count, the list, the answer and the emails");
  const HOME = mail("home");
  await person("pat", "Pat Lane", { email: HOME, house: "Lane" }); await person("sam", "Sam Lane", { email: HOME, house: "Lane" });
  const trio = people("ada", "pat", "sam");
  const same = a => ((a.audience || {}).groups || []).find(g => g.reason === "same_address") || {};
  for (const how of ["now", "scheduled"]) {
    const c = await count(trio, NEWS), reach = await opened(c.whoSource, "reach"), cannot = await opened(c.whoSource, "cannot");
    const e = await make("Garden news " + how, NEWS, trio), r = how === "now" ? await send(e.id) : await sendDue(e.id);
    ok(`§2 ${how}: 2 counted, 2 listed, 2 sent, and the third says why`, c.count === 2 && c.audience.sendable === 2 && reach.length === 2 && cannot.length === 1 && cannot[0] === D("sam")
      && r.emails === 2 && (how === "scheduled" || r.count === 2) && sentTo(HOME, r.from).length === 1 && r.rows.size === 3 && why(r, "sam") === "suppressed: same_address", { count: c.count, reach, cannot, emails: r.emails, answered: r.count, sam: why(r, "sam") });
    ok("§2 the audience line says the email goes once", same(c).sentence === "1 shares an address with someone already in it, so the email goes once", same(c));
    const lines = await q(`SELECT donor_id FROM interactions WHERE org_id=$1 AND metadata::text LIKE $2`, [ORG, `%${e.id}%`]);
    ok("§2 and the timeline line is only on the record it went to", lines.length === 2 && !lines.some(l => l.donor_id === D("sam")), lines);
  }
  await typeOn(false);
  const off = await count(trio, NEWS), heldC = await make("Garden news, held", NEWS, trio), h2 = await send(heldC.id);
  const heldCopies = async id => (await q(`SELECT b.* FROM mail_blocked b WHERE b.org_id=$1 AND EXISTS (SELECT 1 FROM campaign_recipients r WHERE r.campaign_id=$2 AND POSITION(r.id IN b.payload::text) > 0) ORDER BY b.created_at`, [ORG, id]));
  const copies = await heldCopies(heldC.id);
  ok("§2 Campaign emails off: 2 wait, 1 shares an address, and one copy is held for it", off.count === 0 && ((off.audience.groups.find(g => g.reason === "type_off")) || {}).sentence === "2 wait until Campaign emails are on"
    && same(off).count === 1 && h2.emails === 0 && copies.length === 2 && copies.filter(b => b.donor_id === D("pat")).length === 1 && why(h2, "sam") === "suppressed: same_address", { groups: off.audience.groups.map(g => g.sentence), copies: copies.map(b => b.donor_id) });
  const f3 = MAIL.length;
  for (const b of copies) await api("POST", `/going-out/held/${b.id}/send`, tok, { confirm: true });
  ok("§2 let go by hand, one email arrives at the address", sentTo(HOME, f3).length === 1 && MAIL.length - f3 === 2, MAIL.length - f3);
  await typeOn(true);
  const pressed = await send(heldC.id);
  ok("§2 and turned on and pressed again, nobody who has a copy waiting or sent gets another", pressed.emails === 0, pressed.emails);

  await person("nev", "Nev Dale", { email: mail("dale"), gave: false }); await person("oli", "Oli Dale", { email: mail("dale") });
  const dale = people("nev", "oli", "ada"), cT = await count(dale, THANKS), eT = await make("Thank you all", THANKS, dale), rT = await send(eT.id);
  ok("§2 a letter that thanks people for giving: the one who never gave doesn't cost the other theirs", cT.count === 2 && rT.count === 2 && rT.emails === 2 && sentTo(mail("dale"), rT.from).length === 1
    && !!((rT.rows.get(D("oli")) || [])[0] || {}).sent_at && why(rT, "nev") === "suppressed: no_first_gift_version", { count: cT.count, emails: rT.emails, nev: why(rT, "nev"), oli: why(rT, "oli") });

  await person("cap", "Cap Reed", { email: mail("REED") }); await person("spa", "Spa Reed", { email: ` ${mail("reed")} ` });
  const reed = people("cap", "spa"), cR = await count(reed, NEWS), rR = await send((await make("Reeds", NEWS, reed)).id);
  ok("§2 capitals and a stray space don't make a second address", cR.count === 1 && rR.count === 1 && rR.emails === 1, { count: cR.count, emails: rR.emails });
  // The order the rows come back in never decides.
  await person("yan", "Yan Voss", { email: mail("voss"), at: 1 }); await person("zed", "Zed Voss", { email: mail("voss"), at: 900 });
  const voss = await send((await make("Voss", NEWS, people("yan", "zed"))).id);
  ok("§2 it goes to the one added first, whichever row comes back first", voss.emails === 1 && !!((voss.rows.get(D("zed")) || [])[0] || {}).sent_at && why(voss, "yan") === "suppressed: same_address", [...voss.rows.values()].flat().map(r => r.failure_reason));

  // ── §3 every kind of no ────────────────────────────────────────────────────
  console.log("\n§3 a no from either covers the address");
  const supp = email => q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ($1,$2,$3,'unsubscribed','test')`, [`es_${run}_${email.slice(0, 12)}`, ORG, email.toLowerCase()]);
  const NOES = { "do not email": { do_not_email: true }, "do not contact": { do_not_contact: true }, bounced: { email_unreachable: true }, Never: { auto_email_never: true }, "do not ask": { do_not_solicit: true }, unsubscribed: null };
  let k = 0;
  for (const [what, set] of Object.entries(NOES)) for (const older of [true, false]) {
    const a = `no${k}a`, b = `no${k}b`, addr = mail(`no${k++}`);
    await person(a, "Ari Holt", { email: addr, house: a, set: older && set ? set : {} }); await person(b, "Bo Holt", { email: addr, house: a, set: !older && set ? set : {} });
    if (!set) await supp(addr);
    const seg = people(a, b, "ada"), blocks = what === "do not ask" ? APPEAL : NEWS, c = await count(seg, blocks), r = await send((await make(`No ${k}`, blocks, seg)).id);
    ok(`§3 ${what}, on the ${older ? "older" : "newer"} record: nothing goes to the address`, c.count === 1 && r.count === 1 && r.emails === 1 && !sentTo(addr, r.from).length, { count: c.count, emails: r.emails, a: why(r, a), b: why(r, b) });
  }
  for (const older of [true, false]) {
    const a = `gone${older}a`, b = `gone${older}b`, addr = mail(`gone${older}`), left = older ? "Bo" : "Ari";
    await person(a, "Ari Holt", { email: addr, house: a, set: older ? { deceased: true } : {} }); await person(b, "Bo Holt", { email: addr, house: a, set: older ? {} : { deceased: true } });
    const seg = people(a, b), c = await count(seg, NEWS), r = await send((await make("Gone " + older, NEWS, seg)).id), m = sentTo(addr, r.from);
    ok(`§3 the ${older ? "older" : "newer"} one has died: one email, greeting only ${left}`, c.count === 1 && r.emails === 1 && hello(m[0]) === left && why(r, older ? a : b) === "suppressed: deceased", { count: c.count, emails: r.emails, hello: hello(m[0]) });
    const heldAs = await q(`SELECT donor_id FROM auto_mail_sent WHERE org_id=$1 AND subject='News from the garden' AND donor_id = ANY($2)`, [ORG, [D(a), D(b)]]);
    ok("§3 and Going out's Sent names the person it went to", heldAs.length === 1 && heldAs[0].donor_id === D(older ? b : a), heldAs);
  }
  await person("ivy", "Ivy Cole", { email: mail("cole"), house: "Cole" }); await person("jon", "Jon Cole", { email: mail("cole"), house: "Cole" });
  for (const [what, set, n] of [["one of them unsubscribes", "do_not_email", 0], ["the one it goes to dies", "deceased", 1]]) {
    const mid = await make("Mid-send: " + what, NEWS, people("ada", "ivy", "jon"));
    onMail = async m => { if (m.to === mail("ada")) await q(`UPDATE donors SET ${set}=true WHERE id=$1`, [D("ivy")]); return null; };
    const r = await send(mid.id); onMail = null;
    const got = sentTo(mail("cole"), r.from);
    ok(`§3 after the send starts, ${what}: ${n} to that address${n ? ", and it greets the other" : ""}`, sentTo(mail("ada"), r.from).length === 1 && got.length === n && (!n || hello(got[0]) === "Jon"), { got: got.map(hello), ivy: why(r, "ivy"), jon: why(r, "jon") });
    await q(`UPDATE donors SET ${set}=false WHERE id=$1`, [D("ivy")]);
  }

  // A record removed for good while the send runs: its own row can't be written, and everybody else still gets theirs.
  await person("w1", "Fay Reed", { email: mail("reed"), house: "Reed" }); await person("w2", "Gil Reed", { email: mail("reed"), house: "Reed" }); await person("w3", "Hal Voss"); await person("w4", "Ida Voss");
  for (const [who, gone] of [["the one who shares the address", "w2"], ["the one it was going to", "w1"], ["somebody on their own", "w3"]]) {
    const e = await make("Removed: " + who, NEWS, people("ada", "w1", "w2", "w3", "w4")), kept = await q(`SELECT * FROM donors WHERE id=$1`, [D(gone)]);
    onMail = async m => { if (m.to === mail("ada")) { for (const t of ["gifts", "interactions", "campaign_recipients"]) await q(`DELETE FROM ${t} WHERE donor_id=$1`, [D(gone)]); await q(`DELETE FROM donors WHERE id=$1`, [D(gone)]); } return null; };
    const r = await send(e.id); onMail = null;
    const want = ["ada", "reed", "w3", "w4"].filter(w => w !== gone);
    ok(`§3 ${who} is removed for good mid-send: everybody else still gets theirs, once`, want.every(w => sentTo(mail(w), r.from).length === 1) && r.emails === want.length, { got: MAIL.slice(r.from).map(m => m.to), rows: [...r.rows.values()].flat().map(x => x.failure_reason) });
    const k = kept[0]; await person(gone, k.name, { email: k.email, house: k.household_id ? "Reed" : null });
  }

  // ── §4 who it greets ───────────────────────────────────────────────────────
  console.log("\n§4 who the email greets");
  await person("kit", "Kit Moss", { email: mail("moss"), house: "Moss" }); await person("lee", "Lee Moss", { email: mail("moss"), house: "Moss" });
  await person("str1", "Rae Finch", { email: mail("desk") }); await person("str2", "Tom Birch", { email: mail("desk") });
  for (const [i, n] of ["Una", "Vic", "Wes"].entries()) await person("t" + i, n + " Hale", { email: mail("hale"), house: "Hale" });
  await person("og1", "Redshaw Family Foundation", { email: mail("found"), house: "Found", set: { kind: "organisation" } }); await person("og2", "Mae Redshaw", { email: mail("found"), house: "Found" });
  await person("sal1", "Nan Pike", { email: mail("pike"), house: "Pike", set: { salutation: "Dr. Pike" } }); await person("sal2", "Abe Pike", { email: mail("pike"), house: "Pike" });
  await person("sp1", "Jo Webb", { email: mail("webb"), house: "Webb", set: { spouse_name: "Cal Webb" } }); await person("sp2", "Cal Webb", { email: null, house: "Webb", set: { deceased: true } });
  await person("sp3", "Kay Nash", { set: { spouse_name: "Lou" } });
  await person("ng1", "Bea Ford", { email: mail("ford"), house: "Ford" }); await person("ng2", "Ned Ford", { email: mail("ford"), house: "Ford", gave: false });
  await person("ty1", "Jo Tarn", { email: mail("tarn"), house: "Tarn", set: { spouse_name: "Cal Tarn" } }); await person("ty2", "Cal Tarn", { email: mail("tarn"), house: "Tarn", gave: false });
  await person("tz1", "Mo Birk", { house: "Birk", set: { spouse_name: "Ray" } }); await person("tz2", "Ray Birk", { email: null, house: "Birk", gave: false });
  const DEAR = frame(words("Hello {{full_name}},", "The garden opens in April."));
  const GREETS = [["a couple in one household", ["kit", "lee"], "Kit and Lee"], ["two strangers", ["str1", "str2"], "Rae"], ["three people", ["t0", "t1", "t2"], "Una"], ["an organization and a person", ["og1", "og2"], null],
    ["one of the couple isn't in it", ["kit"], "Kit"], ["a typed salutation", ["sal1", "sal2"], "Dr. Pike", DEAR], ["a typed spouse whose own record is marked deceased", ["sp1"], "Jo"], ["a typed spouse with no record", ["sp3"], "Kay and Lou"],
    ["the other has never given, and the letter thanks them", ["ng1", "ng2"], "Bea", THANKS],
    ["and is typed as the spouse too", ["ty1", "ty2"], "Jo", THANKS], ["the same two, in a letter that thanks nobody", ["ty1", "ty2"], "Jo and Cal"], ["a typed spouse with no address, who never gave", ["tz1"], "Mo", THANKS]];
  for (const [what, ids, want, blocks = NEWS] of GREETS) {
    const seg = people(...ids), e = await make("Greets " + what, blocks, seg), before = (await api("POST", `/campaigns/${e.id}/preview`, tok, {})).body, live = await preview(ids[0], seg, blocks);
    const r = await send(e.id), m = MAIL[r.from], after = (await api("GET", `/campaigns/${e.id}/as-sent`, tok)).body.example || {};
    const said = [m, before, live, after].map(hello);
    ok(`§4 ${what}: ${want ? `“Hello ${want},”` : "one of them, never both"}, in the email, both previews and the page that shows it as sent`, r.emails === 1 && said.every(s => s === said[0]) && (want ? said[0] === want : !/Mae/.test(said[0]) || !/Foundation/.test(said[0])), said);
  }
  const both = await make("Greets later", NEWS, people("kit", "lee")); await send(both.id);
  const asSent = async () => hello((await api("GET", `/campaigns/${both.id}/as-sent`, tok)).body.example);
  await q(`UPDATE donors SET household_id=NULL, email=$2 WHERE id=$1`, [D("lee"), mail("lee")]);
  const mine = await api("GET", `/donors/${D("kit")}/emails-received/campaign/${both.id}`, tok);
  ok("§4 the page says who was greeted that day, though they have left the household since", await asSent() === "Kit and Lee" && hello((mine.body || {}).example) === "Kit and Lee", [await asSent(), hello((mine.body || {}).example)]);
  await q(`UPDATE donors SET household_id=$3, email=$2 WHERE id=$1`, [D("lee"), mail("moss"), `h_${run}_Moss`]);
  await typeOn(false);
  const heldBoth = await make("Greets, held", NEWS, people("kit", "lee")); await send(heldBoth.id);
  const heldRows = await heldCopies(heldBoth.id);
  ok("§4 and the copy that is held greets both", heldRows.length === 1 && hello(typeof heldRows[0].payload === "string" ? JSON.parse(heldRows[0].payload) : heldRows[0].payload) === "Kit and Lee", heldRows.length);
  const plainHeld = await result(heldBoth.id);
  await typeOn(true);
  // One of them has died since it was written: it isn't let go, and says why.
  const letGo = async () => { const from = MAIL.length, r = await api("POST", `/going-out/held/${heldRows[0].id}/send`, tok, { confirm: true }); return { status: r.status, sentence: (r.body || {}).sentence, emails: MAIL.length - from }; };
  await q(`UPDATE donors SET deceased=true WHERE id=$1`, [D("lee")]);
  const refused = await letGo(); await q(`UPDATE donors SET deceased=false WHERE id=$1`, [D("lee")]);
  ok("§4 a held copy that greets somebody who has died since isn't let go", refused.status === 409 && refused.emails === 0 && refused.sentence === "This email also greets Lee Moss, who is marked deceased. Nothing was sent. Write a new one to Kit Moss alone.", refused);
  const freed = await letGo(); ok("§4 and it still waits, so it can go when that was a mistake", freed.status === 200 && freed.emails === 1, freed);
  const oldOne = await make("Plain words", undefined, people("kit", "lee"), { body: "<p>Hello {{first_name}},</p><p>The garden opens in April.</p>" }), rOld = await send(oldOne.id);
  ok("§4 a plain campaign greets both too", rOld.emails === 1 && hello(MAIL[rOld.from]) === "Kit and Lee", hello(MAIL[rOld.from]));

  // ── §5 the reasons ─────────────────────────────────────────────────────────
  console.log("\n§5 the true reason");
  ok("§5 held for Campaign emails being off says that, and nobody else got it", (plainHeld.reasons || []).some(r => r.reason === "Held: Campaign emails were off" && r.n === 1)
    && (plainHeld.reasons || []).some(r => /^Shares an address/.test(r.reason) && !/got it/.test(r.reason)), plainHeld);
  const heldPage = (await api("GET", `/campaigns/${heldBoth.id}/as-sent`, tok)).body;
  ok("§5 and it is counted as not sent, never as bounced", heldPage.counts.bounced === 0 && heldPage.recipients.every(r => r.status === "not sent"), heldPage.counts);
  await person("dc", "Dee Clay", { set: { do_not_contact: true } }); await person("nv", "Nia Vane", { set: { auto_email_never: true } }); await person("dd", "Del Dunn", { set: { deceased: true } }); await person("sm", "Sal Mint", { set: { is_sample: true } });
  const mixed = await make("Everybody", THANKS, people("ada", "kit", "lee", "dc", "nv", "dd", "nev")); await send(mixed.id);
  const said5 = Object.fromEntries(((await result(mixed.id)).reasons || []).map(r => [r.reason, r.n]));
  ok("§5 each left-out person is under the reason that is true of them", JSON.stringify(Object.entries(said5).sort()) === JSON.stringify(Object.entries({ "Shares an address with someone who got it": 1, "Marked deceased": 1, "Marked do not contact": 1, "Set to Never": 1,
    "Has never given, and this letter thanks them for giving": 1 }).sort()), said5);
  const { reasonWord } = require("../server/mail/campaignDelivery");
  // The list a click on "did not go" opens says the same words, person by person, and never Steward's own code for them.
  const listed = async id => (await api("GET", `/campaigns/${id}`, tok)).body.recipients.filter(r => !r.sent_at).map(r => r.why);
  const tally = l => JSON.stringify(Object.entries(l.reduce((m, w) => ({ ...m, [w]: (m[w] || 0) + 1 }), {})).sort());
  for (const [what, id] of [["a mixed campaign", mixed.id], ["a held one", heldBoth.id], ["one that was cut off", lost.id]])
    ok(`§5 the people who did not get ${what} each say the reason the result counts`, tally(await listed(id)) === JSON.stringify(((await result(id)).reasons || []).map(r => [r.reason, r.n]).sort()), await listed(id));
  const WORDS = { same_address: "Shares an address with someone who got it", deceased: "Marked deceased", do_not_contact: "Marked do not contact", donor_never: "Set to Never", no_first_gift_version: "Has never given, and this letter thanks them for giving",
    blocked_address: "On the list Steward never mails", sample_donor: "A sample record, not a real person", do_not_ask: "Marked do not ask for money", unsubscribed: "Unsubscribed", bounced: "Bounced before", complained: "Marked as spam before" };
  const wrong = Object.entries(WORDS).filter(([r, w]) => reasonWord("suppressed: " + r) !== w).map(([r]) => [r, reasonWord("suppressed: " + r)]);
  ok("§5 the words are the ones agreed", !wrong.length, wrong);
  ok("§5 a reason nobody has written words for says Left out, never the do-not-email list", reasonWord("suppressed: something_new") === "Left out", reasonWord("suppressed: something_new"));
  // Every reason the send can write, read from the code that decides it, so one added later goes red here.
  const { readSource } = require("../scripts/lib/readSource");
  const bodyOf = (file, start, end) => { const s = readSource(file), a = s.indexOf(start); if (a < 0) throw new Error(`${start} is not in ${file}`); return s.slice(a, s.indexOf(end, a)); };
  const literal = s => [...s.matchAll(/(?:reason: |return )"([a-z_]+)"/g)].map(m => m[1]);
  const every = [...new Set([...literal(bodyOf("routes/email.js", "async function donorMailDecision(", "\n}\n")), ...literal(bodyOf("server/mail/mailTypes.js", "function holdReason", "\n}\n")), ...literal(readSource("server/mail/mailPolicy.js")),
    "no_first_gift_version", "same_address", "unsubscribed", "bounced", "complained", "org_gate_unreadable", "no_org"])]
    .filter(r => !["no_email", "onboarding_sequence_off", "billing_mail_off", "not_a_customer", "staff_mail_off"].includes(r));   // nobody with no address has a row, and the rest are for mail that isn't to donors
  const silent = every.filter(r => ["Left out", "Refused by the email provider", "On your do-not-email list"].includes(reasonWord("suppressed: " + r)));
  ok(`§5 each of the ${every.length} reasons the send can write has its own words`, every.length >= 14 && !silent.length, { every, silent });

  // ── §6 a journey ───────────────────────────────────────────────────────────
  console.log("\n§6 a journey step");
  const m6 = await api("POST", "/email-templates", tok, { starterKey: "event_invitation" }), tid = (m6.body.template || m6.body).id;
  await api("PUT", `/email-templates/${tid}`, tok, { subject: "Come and be with us", publish: true });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(require("./clock").testNow());
  const day = "2031-03-04", ct = `ct_f132_${run}`;   // a Tuesday
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Spring notes',$3::jsonb,'by_hand',true,true,${sys})`,
    [ct, ORG, JSON.stringify([{ type: "send", label: "Send the note", offsetDays: 0, draft: `template:${tid}` }])]);
  await api("POST", `/journeys/${ct}/steps/0/auto`, tok, { on: true, confirm: true });
  await api("POST", `/journeys/${ct}/apply`, tok, { donorIds: ["pat", "sam", "finn"].map(D) });
  await q(`UPDATE journey_sends SET send_on=$2 WHERE org_id=$1`, [ORG, today]);
  const planned = (((await api("GET", "/going-out", tok)).body.next || {}).groups || []).find(g => g.typeKey === "journey_steps") || { people: [] };
  ok("§6 Going out lists one of two people due at one address", planned.count === 2 && planned.people.length === 2 && planned.people.filter(p => [D("pat"), D("sam")].includes(p.donorId)).length === 1, planned.people.map(p => p.name));
  await q(`UPDATE journey_sends SET send_on=$2 WHERE org_id=$1`, [ORG, day]);
  const f6 = MAIL.length;
  await api("POST", "/journey-sends/run", tok, { now: `${day}T14:30:00Z` });
  const js = await q(`SELECT donor_id, status, reason, step_id FROM journey_sends WHERE org_id=$1 AND template_id=$2`, [ORG, ct]), skipped = js.find(j => j.status === "skipped") || {};
  ok("§6 one email arrives at the address, and the other person's step is skipped", sentTo(HOME, f6).length === 1 && sentTo(mail("finn"), f6).length === 1 && js.filter(j => j.status === "skipped").length === 1 && [D("pat"), D("sam")].includes(skipped.donor_id), js);
  ok("§6 and the one Going out listed is the one it went to", planned.people.some(p => p.donorId === (js.find(j => j.status === "sent" && j.donor_id !== D("finn")) || {}).donor_id), js);
  const [open6] = await q(`SELECT status FROM cultivation_plan_steps WHERE id=$1`, [skipped.step_id || "none"]);
  const [note6] = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Journey email not sent automatically:%'`, [ORG, skipped.donor_id || "none"]);
  ok("§6 the step stays for a person, and the timeline says why", open6 && open6.status === "open" && /someone at the same address had a journey email this week/.test((note6 || {}).note || ""), { open6, note6 });
  const later = await api("GET", "/going-out", tok);
  ok("§6 and Going out agrees afterwards", !((((later.body.next || {}).groups || []).find(g => g.typeKey === "journey_steps") || { people: [] }).people.length), later.body.next && later.body.next.groups);

  await q(`DELETE FROM org_mail_types WHERE org_id=$1`, [ORG]);
  // ── §7 to §11 a send that was cut off (FIX-201). Last: it stops this process's own queue.
  await require("./lib/fix201Checks").server({ ok, api, login, q, wait, mailTypesOn, MAIL, KEYS, ASKED, setHook: fn => { onMail = fn; }, NEWS, run, sys, PW });
  sink.close();
  await closeDb();
  await dropped();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); await dropped(); process.exit(1); });
