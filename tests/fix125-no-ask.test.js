// tests/fix125-no-ask.test.js · FIX-125. AN EMAIL THAT ASKS FOR A GIFT IS NEVER SENT TO SOMEONE
// MARKED "DO NOT ASK FOR MONEY", UNLESS A PERSON SAYS IT ISN'T AN ASK.
// touches INV-1, INV-2 and INV-12; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people.
//   §1 the reader (shared/asksForGift.js): what is a way to give, what is an asking sentence, and
//      every starter Steward offers
//   §2 an appeal to three people, one marked: two emails, and the third row says why
//   §3 a newsletter to the same three: three emails
//   §4 her answer: No sends it to them too, a way to give added later asks again, Yes leaves them out;
//      a non-admin changing it on an approved campaign needs approval again
//   §5 the count, the list it opens and the emails agree: Campaign emails on and off, sent now and scheduled
//   §6 two people at one address, one marked: no ask goes there, whichever was added first
//   §7 an old plain campaign with a giving link; a held copy is decided again when it is let go
//   §8 a journey step and a sequence email skip an ask, and the sequence carries on
//   §9 a reconnect note and a proposed monthly gift stop at every mark; a pause still arrives (FIX-159)
//   §10 a draft waiting for review that asks isn't sent to them; one a person wrote is (FIX-159)
//   §11 Steward's own drafts, for one person and for a group; §12 the unfinished-gift note; §13 suggested asks
//   §14 a marked person is never "not yet" (FIX-290, tests/lib/fix290Checks.js); §9 also says so when they are picked
//
// HOW IT GOES RED: on main nothing reads do_not_solicit for a campaign, so §2 sends three (§1 has no
// reader to read). Planted: the send loop ignoring the email's asks while the count keeps them (§2, §5).
"use strict";

const http = require("http");
const path = require("path");

const PORT = Number(process.env.MATRIX_PORT || 5698);
const SINK = Number(process.env.SINK_PORT || 5617);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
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
const MODEL = SINK + 1;   // §11: a stand-in for the AI, so nothing leaves and the words are known
process.env.ANTHROPIC_API_KEY = "sk-ant-standin"; process.env.ANTHROPIC_BASE_URL = `http://localhost:${MODEL}`;
process.env.STRIPE_API_BASE = `http://localhost:${process.env.STRIPE_MOCK_PORT || 5603}`;   // §9 pauses a plan
const { ok, summary, aMinuteLater, login, api, q, closeDb, mailTypesOn, STRIPE_MOCK_PORT } = require("./helpers");
const ROOT = path.join(__dirname, "..");
const run = require("crypto").randomBytes(4).toString("hex");
const sys = "'system:test','test'";
const PW = "loadtest1234";

const MAIL = [];
let said279 = "";
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ } MAIL.push([].concat(j.to || []).join(",").toLowerCase());
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); });
});
const sentTo = (addr, from = 0) => MAIL.slice(from).filter(t => t.includes(addr.toLowerCase())).length;
const wait = ms => new Promise(r => setTimeout(r, ms));

// ── the emails ───────────────────────────────────────────────────────────────
const words = (...t) => ({ type: "richtext", blocks: t.map(text => ({ type: "p", text })) });
const frame = (...b) => [{ type: "header" }, ...b, { type: "signature", name: "Wren Halloway", title: "Director" }, { type: "footer" }];
const GIVE = { type: "button", action: "give", label: "Give a spring gift", url: "" };
const APPEAL = frame(words("Hello {{first_name}},", "The garden opens in April."), GIVE);
const NEWS = frame(words("Hello {{first_name}},", "Three short things from the last few weeks.", "The garden opens in April. No ask in this one."));

(async () => {
  console.log("fix125-no-ask (FIX-125)");

  // ── §1 the reader ──────────────────────────────────────────────────────────
  console.log("\n§1 what asks for money");
  const L = await import(path.join(ROOT, "shared/emailTemplateLibrary.js"));
  const T = await import(path.join(ROOT, "shared/emailTemplates.js"));
  const A = await import(path.join(ROOT, "shared/asksForGift.js")).catch(() => ({ asksOf: () => { throw new Error("no reader on this build"); } }));
  const asks = e => { try { return A.asksOf(e).length > 0; } catch { return "no reader"; } };
  const says = text => asks({ blocks: [words(text)] });
  const ASKS = ["Would you chip in $25?", "Help us reach our goal by Friday", "Mail a check to the address below", "Can we count on you this year?",
    "Will you give again this year?", "Please consider a year-end gift.", "Donate today", "Give now", "Any amount helps.", "Your gift will be matched until Friday.",
    "A gift before the 31st counts for this tax year.", "If you are able to give once more before December 31, it would help.", "Double your impact today.",
    "We are trying to raise $10,000 by June.", "Become a monthly donor.", "$50 feeds a family for a week.", "Thank you for your gift, and would you consider giving again?",
    "Thank you for considering a gift this year.", "Make your check payable to Saltmarsh Arts.", "We need your support to finish the roof.", "I am writing with one ask.",
    "Would you make a donation?", "You can give online or by mail.", "Will you help us keep the lights on?", "Remember us in your will.", "Renew your membership today.",
    // the review's: common asks an earlier list missed
    "We're counting on you.", "We are counting on your support.", "We can't do this without you.", "Pledge your support today.", "Consider becoming a monthly donor.", "Text GIVE to 41444.",
    "For $25 you can feed a family.", "For just $1 a day, you can change a life.", "Might you be able to help with $50?", "A generous donor will match every gift up to $5,000.", "No gift is too small.",
    "Leave a legacy gift.", "Put the garden in your will.", "Adopt a family for $75.", "We're halfway to our $10,000 goal.", "Please remember us in your year-end giving.", "This Giving Tuesday, choose us.",
    "Remember the garden this Giving Tuesday.", "Invest in our kids.", "Would you kindly renew?", "We would be honored to have your support.", "Join the Sustainers Circle.", "Ask your employer to match your gift.",
    "Be part of the match.", "Stand with us this season.", "Partner with us financially.", "We need 40 more people to give.", "We still need 40 donors by midnight.",
    "Buy a brick for the new garden.", "Donate your car.", "Consider us in your estate plans.", "Let's reach our goal together.", "Venmo us @saltmarsh.", "$100 = one week of camp.", "Click the button to help.",
    "Every dollar you give now is doubled.", "Help us honor her with a gift.", "We are raising $10,000 for the roof.", "All gifts are tax-deductible.",
    // part of it is paid for, and the rest is the ask
    "Half the cost is already covered, will you help with the rest?", "Half the cost is covered and we need to raise the rest by June.", "The first $2,000 is covered, but we are still $3,000 short.",
    "The materials are paid for, but we need funds for the crew.", "Two of the three buses are funded, so please help us fund the last one.", "The roof is paid for, will you help us with the boiler?",
    "Our summer is funded, and every dollar now goes to the fall.", "Lunch is covered, so please help us buy the books.", "$50 pays for a week of lunches, and only half are covered, so we need you.",
    "The van is already covered. Can you help with fuel?", "Give yourself the joy of giving $50.", "Help us plan for next year with a gift.", "The first half is covered, but we need $5,000 more.", "The match is funded, so your gift is doubled.", "Half is covered. Will you cover the rest?"];
  const NOT = ["You give every month", "We are asking for volunteers", "Any gift you bring to the toy drive", "Thank you for your gift", "There is no ask on the night", "No ask in this one",
    "Thank you for giving.", "Your gift of $50 arrived on Tuesday.", "Can you give an hour on Saturday?", "Give us a call if you need a ride.", "The people who count on us came back.",
    "We raised $4,000 at the spring fair.", "Thank you for every month you gave.", "You chose to give your time here.", "We are not asking for money.", "Give thanks with us on Thursday.",
    "Would you like to volunteer in May?", "Please bring a coat to the coat drive.", "The gift shop opens at noon.", "Nothing is needed from you.",
    // the review's: news that read as an ask
    "Help us welcome our new director.", "Please help us welcome our new director.", "Every dollar you gave last year went to students.", "Every dollar was spent on the students.",
    "Your donation is tax-deductible to the extent allowed by law.", "Can you cover the front desk on Friday?", "$4,000 pays for the summer program, and it is covered.", "Help us plan: take the survey.", "Please help yourself to a program.",
    "Give yourself a break this summer.", "We are raising the curtain on a new season.", "We are raising chickens this year.", "Because of your support, 40 kids went to camp.", "Your support made this possible.",
    "We couldn't have done it without you.", "Thank you for becoming a monthly donor.", "Join the reading circle on Tuesday.", "Invest in yourself this winter.", "Your support means the world to us.", "Watch what your gift makes possible.",
    // a thank-you has nowhere to answer No in a journey
    "Thank you! Your support helps so much.", "Your support keeps our doors open.", "Your support keeps our doors open, and we are grateful.", "For $20 you get dinner and a show.", "We need you at the park on Saturday to plant bulbs.",
    "We're counting on you to have a great summer!", "Stand with us at the parade on Saturday.", "Text SPRING to 12345 for event reminders.", "We are halfway to our goal of reading 1,000 books.", "The new roof is paid for."];
  const missed = ASKS.filter(s => says(s) !== true), wrong = NOT.filter(s => says(s) !== false);
  ok(`§1 all ${ASKS.length} asking sentences read as an ask`, !missed.length, missed);
  ok(`§1 none of the ${NOT.length} others does`, !wrong.length, wrong);
  ok("§1 in the subject, a headline, the preview line and a list too", asks({ blocks: NEWS, subject: "Would you chip in $25?" }) === true && asks({ blocks: NEWS, preheader: "Help us reach our goal by Friday" }) === true
    && asks({ blocks: [{ type: "hero", heading: "Can we count on you this year?", sub: "" }] }) === true
    && asks({ blocks: [{ type: "richtext", blocks: [{ type: "ul", items: ["Mail a check to the address below"] }] }] }) === true);
  const page = "https://www.stewardapp.dev/give/saltmarsh/spring", P2P = page + "/ana-runs";
  const ways = { "Give button": GIVE, "giving page block": { type: "givingpage", givingPageId: "gp1" }, "button to a giving page": { type: "button", action: "readmore", label: "See more", url: page },
    "button to a fundraiser's page": { type: "button", action: "readmore", label: "Ana's run", url: P2P }, "photo in a column": { type: "columns", columns: [{ items: [{ type: "image", href: page }] }, { items: [] }] },
    "button in a column": { type: "columns", columns: [{ items: [{ type: "button", action: "give", label: "Give", url: "" }] }] }, "button in a box": { type: "box", children: [GIVE] },
    "photo that is a link": { type: "image", image: "x", link: page }, "Code block": { type: "code", html: `<table><tr><td><a href='${page}'>Spring</a></td></tr></table>` },
    "link typed in the text": words("More at " + page), "the giving link field": words("More at {{give_link}}") };
  const unseen = Object.keys(ways).filter(k => asks({ blocks: frame(ways[k]) }) !== true);
  ok("§1 every way to give is seen, wherever it sits", !unseen.length, unseen);
  // the review's: links on any site that say what they are, and giving systems' own forms
  const under = (host, list) => list.map(x => host + x), other = "https://saltmarsh.example/";
  const GIVES = [...under(other, ["donate-now", "donate.html", "donate.php", "donate-today", "donatenow", "give-today", "give.html", "make-a-gift", "make-a-donation", "donation-form", "online-giving", "support-us", "ways-to-give/stock", "#donate", "?donate=1"]),
    ...under("https://", ["gofund.me/abc", "pledge.to/x", "www.paypal.com/ncp/payment/X", "www.paypal.com/fundraiser/charity/1", "interland3.donorperfect.net/weblink/x", "crm.bloomerang.co/HostedDonation?ApiKey=x", "secure.qgiv.com/for/x",
      "x.kindful.com/", "secure.lglforms.com/form_engine/s/x", "app.etapestry.com/onlineforms/x", "host.nxt.blackbaud.com/donor-form/x", "fundraise.givesmart.com/f/1", "x.betterworld.org/x", "x.givecloud.co/x", "x.funraise.org/",
      "x.harnessgiving.org/", "pushpay.com/g/x", "x.salsalabs.org/x", "www.stewardapp.dev/embed/saltmarsh/spring"])];
  const PLAIN_LINKS = [...under(other, ["", "news/giving-back-recap", "volunteer", "events/spring?ref=mail", "support-group", "about/donors"]), "https://www.youtube.com/embed/abc", "https://www.paypal.com/us/home"];
  const giving = u => { try { return A.isGivingLink(u); } catch { return "no reader"; } };
  const linkMissed = GIVES.filter(u => giving(u) !== true), linkWrong = PLAIN_LINKS.filter(u => giving(u) !== false);
  ok(`§1 all ${GIVES.length} links to a place to give are ways to give, and none of the ${PLAIN_LINKS.length} others is`, !linkMissed.length && !linkWrong.length, { linkMissed, linkWrong });
  const button = label => asks({ blocks: frame({ type: "button", action: "readmore", label, url: "https://saltmarsh.example/x" }) });
  const ASK_LABELS = ["Support", "Sponsor", "Pledge now", "Renew now", "Make my gift", "Complete my gift", "Double my gift", "Match my gift", "Join the match", "Yes, I'll give", "Yes, I'll help", "$50", "Buy a brick"];
  const OTHER_LABELS = ["Help center", "Read more", "Support group times", "Get help", "Give us feedback", "Watch the video", "Support services", "Our donors", "See your impact"];
  const labelMissed = ASK_LABELS.filter(l => button(l) !== true), labelWrong = OTHER_LABELS.filter(l => button(l) !== false);
  ok(`§1 all ${ASK_LABELS.length} asking buttons read as an ask, whatever they link to, and none of the ${OTHER_LABELS.length} others does`, !labelMissed.length && !labelWrong.length, { labelMissed, labelWrong });
  const t0 = performance.now();
  for (const body of ["<".repeat(200000), "<!--".repeat(50000), "<script".repeat(30000), "href=\"".repeat(30000), "a.".repeat(100000), "would you ".repeat(20000), `<a href="https://${"a.".repeat(50000)}x">hi</a>`]) asks({ body });
  ok("§1 a huge or broken body is read in a moment, not on the server's time", performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)} ms`);
  ok("§1 and what is after a comment nobody closed is still read", asks({ body: "<p>News</p><!-- <p><a href='https://saltmarsh.example/donate'>x</a></p>" }) === true && asks({ body: "<p>News</p><!-- <a href='https://saltmarsh.example/donate'>x</a> -->" }) === false);
  ok("§1 a hidden block and a hidden paragraph don't count", asks({ blocks: frame({ ...GIVE, hidden: true }, { type: "box", hidden: true, children: [GIVE] },
    { type: "richtext", blocks: [{ type: "p", text: "Would you chip in $25?", hidden: true }] }) }) === false);
  ok("§1 an RSVP, a volunteer button and the org's website are not ways to give", asks({ blocks: frame({ type: "button", action: "rsvp", label: "Save my place", url: "https://www.stewardapp.dev/e/spring" },
    { type: "button", action: "volunteer", label: "See upcoming shifts", url: "" }, { type: "button", action: "readmore", label: "Read the full update", url: "https://saltmarsh.example/news" }) }) === false);
  const STARTER_ASKS = new Set(["year_end_appeal", "spring_appeal", "failed_card", "p2p_share", "membership_renewal"]);
  const wrongStarter = L.EMAIL_STARTERS.filter(s => asks(s) !== STARTER_ASKS.has(s.key)).map(s => s.key);
  ok(`§1 each of the ${L.EMAIL_STARTERS.length} email starters reads as a person would`, L.EMAIL_STARTERS.length > 10 && !wrongStarter.length, wrongStarter);
  const PLAIN_ASKS = new Set(["appeal", "monthly_appeal", "year_end"]);
  const plain = T.emailTemplates({ orgName: "Saltmarsh Arts" });
  const wrongPlain = plain.filter(s => asks({ subject: s.subject, body: s.body }) !== PLAIN_ASKS.has(s.key)
    || asks({ subject: s.subject, blocks: L.campaignBlocksFromHtml(s.key, s.body) }) !== PLAIN_ASKS.has(s.key)).map(s => s.key);
  ok(`§1 and each of the ${plain.length} campaign starters, plain or as blocks`, plain.length > 5 && !wrongPlain.length, wrongPlain);

  // ── the org and its people ────────────────────────────────────────────────
  await new Promise(r => sink.listen(SINK, r));
  require("../server.js");
  await require("./helpers").untilReady();
  const S = () => require("../server/boot/share").ctx;
  const ORG = `org_fix125_${run}`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
           VALUES ($1,'Fix One Two Five Arts',$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Arts Inc','12-3456781','Wren Halloway','Director')`, [ORG]);
  const mail = who => `${who}-${run}@fix125.invalid`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Halloway','admin'),($5,$2,$6,$4,'Priya Raman','member')`,
    [`u1_${run}`, ORG, mail("wren"), bcrypt.hashSync(PW, 4), `u2_${run}`, mail("priya")]);
  await q(`UPDATE orgs SET campaign_approval_first=true WHERE id=$1`, [ORG]);   // FIX-322: an admin approves first
  const tok = await login(mail("wren"), PW), tokMember = await login(mail("priya"), PW);
  const D = id => `d_f125_${run}_${id}`;
  const person = (id, name, { marked = false, email = mail(id), at = "NOW()" } = {}) => q(
    `INSERT INTO donors (id,org_id,name,email,stage,person_types,do_not_solicit,total_giving,gift_count,created_at,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,$5,100,1,${at},${sys})`, [D(id), ORG, name, email, marked]);
  await person("ada", "Ada Okafor"); await person("ben", "Ben Ruiz"); await person("mara", "Mara Quill", { marked: true });
  await mailTypesOn(ORG, "everyone");
  const typeOn = on => q(`UPDATE org_mail_types SET is_on=$2 WHERE org_id=$1 AND type_key='campaign'`, [ORG, on]);
  const three = { mode: "manual", donorIds: ["ada", "ben", "mara"].map(D) };

  const make = async (name, blocks, segment = three, extra = {}) => (await api("POST", "/campaigns", tok, { name, subject: "News from the garden", segment, emailBlocks: blocks, body: "", ...extra })).body;
  const settle = async (id) => { for (let i = 0; i < 80; i++) { const [c] = await q(`SELECT status FROM campaigns WHERE id=$1`, [id]); if (["sent", "failed"].includes(c.status)) break; await wait(100); }
    return new Map((await q(`SELECT donor_id, sent_at, failure_reason FROM campaign_recipients WHERE campaign_id=$1`, [id])).map(r => [r.donor_id, r])); };
  const send = async id => { const from = MAIL.length, r = await api("POST", `/campaigns/${id}/send`, tok, {}); const rows = await settle(id); return { count: r.body.recipientCount, status: r.status, rows, from, emails: MAIL.length - from }; };
  const sendDue = async id => { const from = MAIL.length; await q(`UPDATE campaigns SET status='scheduled', scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [id]);
    await require("../routes/jobs").processScheduledCampaigns(); return { rows: await settle(id), from, emails: MAIL.length - from }; };
  const WHY = "suppressed: do_not_ask";
  // What the editor asks: the count for these words and this answer.
  const count = async (segment, blocks) => (await api("POST", "/campaigns/segment-preview", tok, { segment, asksForGift: A.readAsk ? A.readAsk({ blocks, segment }).asks : undefined })).body;
  const opened = async (source, part) => { const p = new URLSearchParams({ part, pageSize: "100" }); for (const [k, v] of Object.entries(source)) if (k !== "key" && v !== false) p.set(k, typeof v === "string" ? v : JSON.stringify(v));
    const r = await api("GET", `/figures/${source.key}/rows?${p}`, tok); return r.body && r.body.rows ? r.body.rows : r; };

  // ── §2 the appeal ──────────────────────────────────────────────────────────
  console.log("\n§2 an appeal to three, one marked");
  const appeal = await make("Spring appeal", APPEAL);
  const a = await send(appeal.id);
  ok("§2 two emails go, and the answer said two", a.emails === 2 && a.count === 2 && !sentTo(mail("mara"), a.from), { emails: a.emails, count: a.count });
  ok("§2 the third keeps a row that says why", a.rows.size === 3 && (a.rows.get(D("mara")) || {}).failure_reason === WHY && !(a.rows.get(D("mara")) || {}).sent_at, [...a.rows.values()]);
  const seen = await api("GET", `/campaigns/${appeal.id}`, tok);
  ok("§2 in plain words on the campaign: Marked do not ask for money", JSON.stringify(seen.body.delivery || seen.body).includes("Marked do not ask for money"), seen.body && seen.body.delivery);

  // ── §3 the newsletter ──────────────────────────────────────────────────────
  console.log("\n§3 a newsletter to the same three");
  const news = await make("Garden news", NEWS), n = await send(news.id);
  ok("§3 three emails go", n.emails === 3 && n.count === 3 && sentTo(mail("mara"), n.from) === 1, { emails: n.emails, count: n.count });

  // ── §4 her answer ──────────────────────────────────────────────────────────
  console.log("\n§4 what she says");
  const answer = (blocks, says) => (A.answerFor ? { ...three, asks: A.answerFor({ blocks, subject: "News from the garden" }, says) } : three);
  const read = (blocks, segment) => (A.readAsk ? A.readAsk({ blocks, segment, subject: "News from the garden" }) : {});
  const no = answer(APPEAL, "no");
  const saidNo = await make("Garden news with a button", APPEAL, no), s1 = await send(saidNo.id);
  ok("§4 her No sends all three", s1.emails === 3 && sentTo(mail("mara"), s1.from) === 1, s1.emails);
  ok("§4 and the box says so: \"You said it doesn't, though it has a “Give a spring gift” button.\"", (read(APPEAL, no).why || "") === "You said it doesn't, though it has a “Give a spring gift” button.", read(APPEAL, no).why);
  const newsNo = answer(NEWS, "no"), plusGive = frame(...NEWS.slice(1, -2), GIVE);
  const later = await make("Garden news, then a button", NEWS, newsNo);
  const put = await api("PUT", `/campaigns/${later.id}`, tok, { name: later.name, subject: later.subject, body: "", segment: newsNo, status: "draft", emailBlocks: plusGive });
  const s2 = await send(later.id);
  ok("§4 a Give button added after her No: back to two", put.status === 200 && s2.emails === 2 && (s2.rows.get(D("mara")) || {}).failure_reason === WHY, { put: put.status, emails: s2.emails });
  ok("§4 and the question is asked again", read(plusGive, newsNo).answered === null && read(plusGive, newsNo).asks === true && read(plusGive, newsNo).why === "It looks like it does: it has a “Give a spring gift” button.", read(plusGive, newsNo));
  const moreWords = frame(words("Hello {{first_name}},", "The garden opens in April, and the gate is painted."), GIVE);
  ok("§4 a word changed elsewhere keeps her No; a new asking sentence, or a second button, does not", read(moreWords, no).asks === false
    && read(frame(...moreWords.slice(1, -2), words("Would you chip in $25?")), no).asks === true && read(frame(GIVE, GIVE), no).asks === true);
  const yes = answer(NEWS, "yes"), saidYes = await make("Garden news, an ask", NEWS, yes), s3 = await send(saidYes.id);
  ok("§4 her Yes on an email with nothing found sends two", s3.emails === 2 && s3.count === 2, s3.emails);
  const appr = await make("Approved news", APPEAL, three);
  await q(`UPDATE campaigns SET approved_at=NOW(), approved_by='x', approved_by_name='Wren Halloway' WHERE id=$1`, [appr.id]);
  const same = await api("PUT", `/campaigns/${appr.id}`, tokMember, { name: appr.name, subject: appr.subject, body: "", segment: three, status: "draft" });
  const chg = await api("PUT", `/campaigns/${appr.id}`, tokMember, { name: appr.name, subject: appr.subject, body: "", segment: no, status: "draft" });
  ok("§4 a non-admin changing the answer on an approved campaign needs approval again", same.body.status === "draft" && chg.body.status === "awaiting_approval" && !chg.body.approved_at, { same: same.body.status, chg: chg.body.status });
  const copyOf = await api("POST", "/campaigns", tok, { name: "Copy", subject: "x", segment: JSON.parse(chg.body.segment), body: "" });
  ok("§4 a copy keeps it", copyOf.status === 201 && JSON.stringify(JSON.parse(copyOf.body.segment).asks) === JSON.stringify(no.asks) && !!no.asks, copyOf.body && copyOf.body.segment);

  // ── §5 the count, the list and the emails ──────────────────────────────────
  console.log("\n§5 one answer: the count, the list it opens, the emails");
  for (const on of [true, false]) {
    await typeOn(on);
    for (const how of ["now", "scheduled"]) for (const [what, blocks, segment] of [["appeal", APPEAL, three], ["news", NEWS, three], ["appeal she said isn't", APPEAL, no]]) {
      const c = await count(segment, blocks), g = ((c.audience || {}).groups || []).find(x => x.reason === "do_not_ask");
      const reach = await opened(c.whoSource || {}, "reach"), cannot = await opened(c.whoSource || {}, "cannot");
      const e = await make(`${what} ${how} ${on}`, blocks, segment), r = how === "now" ? await send(e.id) : await sendDue(e.id);
      const want = on ? (what === "appeal" ? 2 : 3) : 0, left = what === "appeal" ? 1 : 0;
      const row = r.rows.get(D("mara")) || {};
      ok(`§5 ${what}, ${how}, Campaign emails ${on ? "on" : "off"}: ${want} counted, ${want} listed, ${want} sent, ${left} left out as marked`,
        c.count === want && c.audience.sendable === want && c.audience.total === 3 && (g ? g.count : 0) === left && c.markedNoAsk === 1 && reach.length === want && cannot.length === 3 - want
          && r.emails === want && (left ? row.failure_reason === WHY : row.failure_reason !== WHY),
        { count: c.count, group: g, marked: c.markedNoAsk, reach: reach.length, cannot: cannot.length, emails: r.emails, row });
      if (g) ok(`§5 and the line says "1 marked do not ask for money", with the name`, g.sentence === "1 marked do not ask for money" && g.people[0].name === "Mara Quill", g);
    }
  }
  const heldAsk = await q(`SELECT 1 FROM mail_blocked WHERE org_id=$1 AND donor_id=$2 AND subject='News from the garden' AND payload::text LIKE '%Give a spring gift%'`, [ORG, D("mara")]);
  ok("§5 with Campaign emails off, only the ones she said aren't asks are held for the marked person", heldAsk.length <= 2, heldAsk.length);

  // ── §7b a held copy, let go after the person was marked ─────────────────────
  const [benHeld] = await q(`SELECT id FROM mail_blocked WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND payload::text LIKE '%Give a spring gift%' ORDER BY created_at LIMIT 1`, [ORG, D("ben")]);
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("ben")]);
  const from7 = MAIL.length, let7 = await api("POST", `/going-out/held/${benHeld && benHeld.id}/send`, tok, { confirm: true });
  const [still] = await q(`SELECT sent_at FROM mail_blocked WHERE id=$1`, [benHeld && benHeld.id]);
  ok("§7 a held appeal is decided again when it is let go: marked since, so it isn't sent, and says why", let7.status === 409 && /do not ask for money/.test((let7.body || {}).sentence || "") && MAIL.length === from7 && still && !still.sent_at, { status: let7.status, body: let7.body });
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("ben")]);
  const let7b = await api("POST", `/going-out/held/${benHeld && benHeld.id}/send`, tok, { confirm: true });
  ok("§7 and with the mark gone it goes, by hand", let7b.status === 200 && sentTo(mail("ben"), from7) === 1, let7b.body);
  await typeOn(true);

  // ── §6 one address, two people ─────────────────────────────────────────────
  console.log("\n§6 two people at one address");
  for (const [k, first] of [["one", "the marked one first"], ["two", "the marked one second"]]) {
    const home = mail("home-" + k), older = "NOW() - INTERVAL '2 days'";
    await person(`m${k}`, "Marked Lane", { marked: true, email: home, at: k === "one" ? older : "NOW()" });
    await person(`u${k}`, "Other Lane", { email: home, at: k === "one" ? "NOW()" : older });
    const seg = { mode: "manual", donorIds: [D(`m${k}`), D(`u${k}`), D("ada")] };
    const e = await make("Home " + k, APPEAL, seg), r = await send(e.id);
    ok(`§6 ${first}: no ask goes to that address, and the count said so`, sentTo(home, r.from) === 0 && r.emails === 1 && r.count === 1, { emails: r.emails, count: r.count });
  }

  // ── §7 an old plain campaign ───────────────────────────────────────────────
  console.log("\n§7 an old plain campaign");
  const old = await make("Old plain one", undefined, three, { body: `<p>Hello {{first_name}},</p><p>The garden opens in April.</p><p><a href="${page}">Spring at the garden</a></p>` });
  const o = await send(old.id);
  ok("§7 a giving link in an old plain campaign is a way to give: two emails", o.emails === 2 && (o.rows.get(D("mara")) || {}).failure_reason === WHY, o.emails);

  // ── §7c a held journey or sequence email, let go after the person was marked ──
  await typeOn(false);
  const heldRow = async (k, subject, kind = "sequence") => { const id = `mb_f125_${run}_${k}`; const [src] = await q(`SELECT payload FROM mail_blocked WHERE id=$1`, [benHeld.id]);
    const p = typeof src.payload === "string" ? JSON.parse(src.payload) : src.payload;
    await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$1)`,
      [id, ORG, D("ben"), kind, "Sequence email", subject, JSON.stringify({ ...p, to: mail("ben"), subject, html: `<p>Hello Ben,</p><p>${subject}</p>`, text: undefined })]); return id; };
  for (const [mark, subject, word] of [["do_not_solicit", "Would you chip in $25 this spring?", /do not ask for money/], ["do_not_email", "The garden opens in April.", /unsubscribed/], ["do_not_contact", "The garden opens in April.", /do not contact/]]) {
    const id = await heldRow(mark, subject);
    await q(`UPDATE donors SET ${mark}=true WHERE id=$1`, [D("ben")]);
    const f = MAIL.length, r = await api("POST", `/going-out/held/${id}/send`, tok, { confirm: true });
    ok(`§7 a held sequence email to someone marked ${mark} since isn't sent, and says why`, r.status === 409 && word.test((r.body || {}).sentence || "") && MAIL.length === f, { status: r.status, body: r.body });
    await q(`UPDATE donors SET ${mark}=false WHERE id=$1`, [D("ben")]);
    const r2 = await api("POST", `/going-out/held/${id}/send`, tok, { confirm: true });
    ok(`§7 and with the mark gone it goes, by hand`, r2.status === 200 && sentTo(mail("ben"), f) === 1, r2.body);
  }
  await typeOn(true);

  // ── §8 journeys and sequences ──────────────────────────────────────────────
  console.log("\n§8 a journey step and a sequence");
  const tplOf = async (key, subject) => { const m = await api("POST", "/email-templates", tok, { starterKey: key }); const id = (m.body.template || m.body).id; await api("PUT", `/email-templates/${id}`, tok, { subject, publish: true }); return id; };
  const askT = await tplOf("spring_appeal", "Something is growing"), plainT = await tplOf("event_invitation", "Come and be with us");
  const day = "2031-03-04";   // a Tuesday
  const at = `${day}T14:30:00Z`;   // 9:30 AM in New York
  await person("nell", "Nell Frost", { marked: true });
  const step = async (ct, tid) => {
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Spring notes',$3::jsonb,'by_hand',true,true,${sys})`,
      [ct, ORG, JSON.stringify([{ type: "send", label: "Send the note", offsetDays: 0, draft: `template:${tid}` }])]);
    const on = await api("POST", `/journeys/${ct}/steps/0/auto`, tok, { on: true, confirm: true });
    const ap = await api("POST", `/journeys/${ct}/apply`, tok, { donorIds: ct.startsWith("ct_ask") ? [D("mara"), D("ada")] : [D("nell")] });
    await q(`UPDATE journey_sends SET send_on=$2 WHERE org_id=$1 AND template_id=$3`, [ORG, day, ct]);
    return on.status + "/" + ap.status;
  };
  await q(`UPDATE donors SET last_gift_amount=100, last_gift_date='2025-01-05' WHERE org_id=$1`, [ORG]);
  for (const w of ["mara", "ada", "nell"]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,'2025-01-05','cash',${sys})`, [`g_${w}_${run}`, ORG, D(w)]);
  const ctAsk = `ct_ask_${run}`, ctNote = `ct_note_${run}`;
  const st = [await step(ctAsk, askT)];
  const from8 = MAIL.length;
  await api("POST", "/journey-sends/run", tok, { now: at });
  const js = new Map((await q(`SELECT donor_id, status, reason, step_id FROM journey_sends WHERE org_id=$1 AND template_id=$2`, [ORG, ctAsk])).map(r => [r.donor_id, r]));
  const m8 = js.get(D("mara")) || {};
  const [open8] = await q(`SELECT status FROM cultivation_plan_steps WHERE id=$1`, [m8.step_id || "none"]);
  const [note8] = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Journey email not sent automatically:%'`, [ORG, D("mara")]);
  ok("§8 a journey step that asks skips the marked person and goes to the other", (js.get(D("ada")) || {}).status === "sent" && m8.status === "skipped" && m8.reason === "do_not_ask" && !sentTo(mail("mara"), from8) && sentTo(mail("ada"), from8) === 1, { st, js: [...js.values()] });
  ok("§8 the step stays for a person, and the timeline says why", open8 && open8.status === "open" && /they are marked do not ask for money, and this email asks/.test((note8 || {}).note || ""), { open8, note8 });
  st.push(await step(ctNote, plainT));
  await api("POST", "/journey-sends/run", tok, { now: at });
  ok("§8 a step that doesn't ask still goes to someone marked", sentTo(mail("nell"), from8) === 1, { st, rows: await q(`SELECT donor_id,status,reason FROM journey_sends WHERE template_id=$1`, [ctNote]) });

  for (const tracked of [true, false]) {
    const sid = `seq_f125_${run}_${tracked}`, key = tracked ? "all" : null, name = tracked ? "a tracked sequence" : "an older sequence";
    await q(`INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ($1,$2,'Notes','manual','active')`, [sid, ORG]);
    await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body,track_key) VALUES ($1,$2,0,0,'A short ask','Would you chip in $25 this spring?',$3),($4,$2,1,0,'Garden news','The garden opens in April.',$3)`, [sid + "a", sid, key, sid + "b"]);
    await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,next_send_at,track_key,enrolled_at) VALUES ($1,$2,$3,$4,0,'active',NOW() - INTERVAL '1 hour',$5,NOW() - INTERVAL '1 day')`, [sid + "e", sid, ORG, D("mara"), key]);
    const go = async () => { await q(`UPDATE sequence_enrollments SET next_send_at=NOW() - INTERVAL '1 hour' WHERE id=$1`, [sid + "e"]);
      await api("POST", tracked ? "/sequences/tracked/run" : "/sequences/process", tok, { now: at }); return (await q(`SELECT status, current_step FROM sequence_enrollments WHERE id=$1`, [sid + "e"]))[0]; };
    const f = MAIL.length, e1 = await go(), sent1 = sentTo(mail("mara"), f), e2 = await go();
    ok(`§8 ${name} skips the ask, not the person: still active, on the next email`, sent1 === 0 && e1.status === "active" && Number(e1.current_step) === 1, { sent1, e1 });
    ok(`§8 and the next one, which doesn't ask, goes`, sentTo(mail("mara"), f) === 1 && e2.status === "completed", e2);
  }

  // ── §9 reconnecting a monthly gift, and proposing one ───────────────────────
  // FIX-159 item 4. Both are asks a person presses Send on, so every mark stops them. What changes about a gift
  // somebody already has (a pause, a lower amount, a new card) is about their own money and still arrives.
  console.log("\n§9 reconnect notes and proposed monthly gifts");
  const FOUR = { nora: ["Nora Vale", "do_not_solicit", "do not ask for money"], otis: ["Otis Penn", null, ""], cleo: ["Cleo Marsh", "do_not_contact", "do not contact"], dru: ["Dru Hale", "do_not_email", "unsubscribed"] };
  // It says how the plan stands, as Stripe does: Steward saves a pause only once Stripe shows it (FIX-199).
  const held = new Set();
  const stripeFake = http.createServer((req, res) => {
    let b = ""; req.on("data", d => { b += d; }); req.on("end", () => {
      const id = req.url.split("?")[0].split("/")[3];
      if (/pause_collection/.test(decodeURIComponent(b))) held.add(id);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(req.url.startsWith("/v1/invoices") ? { object: "list", data: [] } : { id, object: "subscription", status: "active", pause_collection: held.has(id) ? { behavior: "void" } : null, items: { data: [] } }));
    });
  });
  await new Promise(r => stripeFake.listen(STRIPE_MOCK_PORT, r));
  await q(`UPDATE orgs SET stripe_account_id=$2 WHERE id=$1`, [ORG, `acct_f125_${run}`]);
  for (const [k, [name, mark]] of Object.entries(FOUR)) {
    await person(k, name);
    await q(`UPDATE donors SET imported_sustainer=true, imported_sustainer_amount=25, imported_sustainer_last_gift='2026-01-05'${mark ? `, ${mark}=true` : ""} WHERE id=$1`, [D(k)]);
    await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ($1,$2,$3,$4,25,'month','active')`, [`rs_${k}_${run}`, ORG, D(k), `sub_${k}_${run}`]);
  }
  const keys = Object.keys(FOUR), got = (k, f) => sentTo(mail(k), f), settleMail = () => wait(150);
  const reconnect = k => api("POST", "/recurring/unlinked/send-reconnect", tok, { donorIds: [D(k)] });
  const propose = (k, body) => api("POST", "/recurring/proposals", tok, { donorId: D(k), subId: `rs_${k}_${run}`, ...body });
  const START = { kind: "create", amountCents: 2500, interval: "month" };
  const pending = async k => (await q(`SELECT id FROM recurring_proposals WHERE org_id=$1 AND donor_id=$2 AND status='pending'`, [ORG, D(k)])).length;
  const says409 = (r, k) => r.status === 409 && String((r.body || {}).message || "").startsWith(FOUR[k][0]) && String(r.body.message).includes(FOUR[k][2]);

  for (const on of [true, false]) {
    await q(`UPDATE org_mail_types SET is_on=$2 WHERE org_id=$1`, [ORG, on]); await aMinuteLater(ORG);
    const w = `with the Automatic email switches ${on ? "on" : "off"}`;
    let f = MAIL.length; const rec = {}; for (const k of keys) rec[k] = await reconnect(k); await settleMail();
    ok(`§9 a reconnect note goes to one of the four, ${w}`, got("otis", f) === 1 && MAIL.length - f === 1 && rec.otis.body.sent === 1, { emails: MAIL.length - f, rec });
    ok("§9 and each no says who and why", ["nora", "cleo", "dru"].every(k => says409(rec[k], k)), rec);
    f = MAIL.length; const pr = {}; for (const k of keys) pr[k] = await propose(k, START); await settleMail();
    // A proposal follows the "Monthly gift changed" switch, as it did before: off, Otis's waits. A reconnect note never did.
    ok(`§9 a proposed monthly gift goes to ${on ? "one" : "none"} of the four, ${w}`, got("otis", f) === (on ? 1 : 0) && MAIL.length - f === (on ? 1 : 0) && pr.otis.status === 201 && pr.otis.body.delivered === on, { emails: MAIL.length - f, pr });
    ok("§9 and a refused one says why and leaves nothing pending", ["nora", "cleo", "dru"].every(k => says409(pr[k], k)) && !(await pending("nora") + await pending("cleo") + await pending("dru")), pr);
  }
  await q(`UPDATE org_mail_types SET is_on=true WHERE org_id=$1`, [ORG]);

  await require("./lib/fix290Checks").saidWhenPicked({ ok, api, q, org: ORG, tok, D, run, mails: () => MAIL.length });   // FIX-290 item 2

  // the list of several
  const planOf = async () => (await api("POST", "/send-plans", tok, { kind: "reconnect", ids: keys.map(D) })).body;
  let plan = await planOf(), whyOf = n => ((plan.refused || []).find(r => r.name === n) || {}).why;
  ok("§9 a list of four: one goes, three won't, each with its reason", plan.count === 1 && plan.recipients[0].name === "Otis Penn" && whyOf("Nora Vale") === "Marked do not ask for money." && whyOf("Cleo Marsh") === "Marked do not contact." && whyOf("Dru Hale") === "Unsubscribed from email.", plan);
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("otis")]);
  let f9 = MAIL.length; const late = await api("POST", `/send-plans/${plan.planId}/commit`, tok, {}); await settleMail();
  ok("§9 marked after she looked at the list: skipped, and named", late.body.sent === 0 && (late.body.skipped || []).length === 1 && /Otis Penn: .*do not ask for money/.test(late.body.message || "") && MAIL.length === f9, late.body);

  // the reminder of a proposal sent before the mark
  const [inv] = await q(`SELECT id, token_hash FROM recurring_proposals WHERE org_id=$1 AND donor_id=$2 AND status='pending'`, [ORG, D("otis")]);
  f9 = MAIL.length; const again = await api("POST", `/recurring/proposals/${inv.id}/resend`, tok, {}); await settleMail();
  const [kept] = await q(`SELECT token_hash, resend_count FROM recurring_proposals WHERE id=$1`, [inv.id]);
  ok("§9 a reminder about a proposal isn't sent to somebody marked since, and the first link still works", again.status === 409 && /^Otis Penn is marked do not ask for money/.test((again.body || {}).message || "") && MAIL.length === f9 && kept.token_hash === inv.token_hash && Number(kept.resend_count) === 0, { again: again.body, kept });
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("otis")]);
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [D("otis")]);
  f9 = MAIL.length; const trashed = await api("POST", `/recurring/proposals/${inv.id}/resend`, tok, {}); await settleMail();
  ok("§9 nor to somebody in the Trash, whose marks nothing reads", trashed.status === 409 && MAIL.length === f9, trashed.body);
  await q(`UPDATE donors SET deleted_at=NULL WHERE id=$1`, [D("otis")]);

  // more in a year is an ask; the same, less, or a new card isn't
  const rows9 = [["amount to $30 a month", { kind: "amount", amountCents: 3000 }, 0], ["amount to $20 a month", { kind: "amount", amountCents: 2000 }, 1], ["the same amount", { kind: "amount", amountCents: 2500 }, 1],
    ["$25 a month to $25 a year", { kind: "frequency", interval: "year" }, 1], ["a new card", { kind: "card_update" }, 1]];
  for (const [what, body, want] of rows9) {
    f9 = MAIL.length; const r = await propose("nora", body); await settleMail();
    ok(`§9 ${what}: ${want ? "about their own gift, so it goes" : "takes more in a year, so it doesn't"}`, got("nora", f9) === want && r.status === (want ? 201 : 409), { status: r.status, body: r.body });
  }
  await q(`UPDATE recurring_subscriptions SET interval='year' WHERE id=$1`, [`rs_nora_${run}`]);
  f9 = MAIL.length; const yearly = await propose("nora", { kind: "frequency", interval: "month" }); await settleMail();
  ok("§9 $25 a year to $25 a month takes more, so it doesn't go", yearly.status === 409 && MAIL.length === f9, yearly.body);
  await q(`UPDATE recurring_subscriptions SET interval='month' WHERE id=$1`, [`rs_nora_${run}`]);

  // one address, two people; and a note that waited
  const pair = mail("pair9"); await person("pa9", "Pia Lund", { email: pair }); await person("pb9", "Bo Lund", { email: pair, marked: true });
  await q(`UPDATE donors SET imported_sustainer=true WHERE id=$1`, [D("pa9")]);
  f9 = MAIL.length; const shared = await reconnect("pa9"); await settleMail();
  ok("§9 the mark covers the address, and the words don't pin it on the partner", shared.status === 409 && MAIL.length === f9 && /^Someone at Pia Lund's email address is marked/.test((shared.body || {}).message || ""), shared.body);
  const waits = await q(   // Otis's proposal, from when the switches were off
    `SELECT id, kind FROM mail_blocked WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND kind='recurring_proposal'`, [ORG, D("otis")]);
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("otis")]);
  waits.push({ id: await heldRow("rec9", "Reconnect your monthly gift", "reconnect"), kind: "reconnect" });   // a note the provider refused, kept for a person to let go
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("ben")]);
  f9 = MAIL.length; const freed = []; for (const h of waits) freed.push([h.kind, (await api("POST", `/going-out/held/${h.id}/send`, tok, { confirm: true })).body.error]);
  await settleMail();
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("ben")]);
  ok("§9 one that waited is decided again when somebody lets it go", MAIL.length === f9 && freed.length >= 2 && freed.every(x => x[1] === "do_not_ask"), freed);
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("otis")]);

  // Review of PR 981: a proposal that waited is decided by who the person is now, not by the address it was written to
  const letGo = async id => { const f = MAIL.length, r = await api("POST", `/going-out/held/${id}/send`, tok, { confirm: true }); await settleMail(); return { went: MAIL.length - f, status: r.status, error: (r.body || {}).error, sentence: (r.body || {}).sentence }; };
  const heldOf = async k => ((await q(`SELECT id FROM mail_blocked WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL ORDER BY created_at DESC LIMIT 1`, [ORG, D(k)]))[0] || {}).id;
  const W9 = { w1: "Tess Rowe", w2: "Mia Holt", w3: "Ada Crane", w4: "Lou Marsh", w5: "Ned Frost", w6: "Eli Snow", w7: "Kit Lowe", w8: "Gus Reed", w9: "Roy Pike", wa: "Ivy Lunt" };
  await q(`UPDATE org_mail_types SET is_on=false WHERE org_id=$1`, [ORG]);
  for (const [k, name] of Object.entries(W9)) {
    await person(k, name);
    await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ($1,$2,$3,$4,25,'month','active')`, [`rs_${k}_${run}`, ORG, D(k), `sub_${k}_${run}`]);
    await propose(k, k === "w7" ? { kind: "amount", amountCents: 1000 } : START);
  }
  await settleMail();
  const held9 = {}; for (const k of Object.keys(W9)) held9[k] = await heldOf(k);
  ok("§9 with the switch off, all ten proposals wait", Object.values(held9).every(Boolean), held9);
  await q(`UPDATE donors SET do_not_solicit=true, deleted_at=NOW() WHERE id=$1`, [D("w1")]);
  await person("w2keep", "Mia Holt-Reyes", { marked: true });
  const joined = await api("POST", "/data-health/merge", tok, { keptId: D("w2keep"), mergedId: D("w2") });
  await q(`UPDATE donors SET email=$2, do_not_solicit=true WHERE id=$1`, [D("w3"), mail("w3.new")]);
  await q(`UPDATE donors SET email=$2 WHERE id=$1`, [D("w9"), mail("w9.new")]);
  await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ($1,$2,$3,'unsubscribed','test')`, [`es_w9_${run}`, ORG, mail("w9.new")]);
  await q(`UPDATE donors SET email=NULL, do_not_solicit=true WHERE id=$1`, [D("wa")]);
  const gone = { trash: await letGo(held9.w1), merged: await letGo(held9.w2), moved: await letGo(held9.w3), stopped: await letGo(held9.w9), cleared: await letGo(held9.wa) };
  ok("§9 a waiting proposal doesn't go to somebody in the Trash", gone.trash.went === 0 && gone.trash.status === 409 && gone.trash.error === "in_trash", gone.trash);
  ok("§9 nor to somebody merged into a person marked do not ask", joined.status === 201 && gone.merged.went === 0 && gone.merged.error === "do_not_ask" && /^Mia Holt-Reyes is marked/.test(gone.merged.sentence || ""), { joined: joined.status, ...gone.merged });
  ok("§9 nor to somebody marked after a change of address", gone.moved.went === 0 && gone.moved.error === "do_not_ask", gone.moved);
  ok("§9 nor to somebody whose new address unsubscribed", gone.stopped.went === 0 && gone.stopped.status === 409, gone.stopped);
  ok("§9 nor to somebody marked whose address was taken off", gone.cleared.went === 0 && gone.cleared.error === "do_not_ask", gone.cleared);
  await q(`UPDATE mail_blocked SET donor_id=NULL, payload=jsonb_set(payload::jsonb, '{to}', to_jsonb($2::text)) WHERE id=$1`, [held9.w8, mail("nobody9")]);
  const nobody = await letGo(held9.w8);
  ok("§9 nor when Steward can't find who it was for", nobody.went === 0 && nobody.status === 409, nobody);

  // and a campaign, journey or sequence email that waited is decided by the person too (review of PR 981)
  const heldFor9 = async (k, kind, html) => { const id = `mb_f125_${run}_${kind}_${k}_${/chip/.test(html) ? "ask" : "news"}`;
    await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key) VALUES ($1,$2,$3,$4,'Email','The garden',$5,$1)`, [id, ORG, D(k), kind, JSON.stringify({ to: mail(k), subject: "The garden", html })]); return id; };
  const ASK9 = "<p>Would you chip in $25 this spring?</p>", NEWS9 = "<p>The garden opens in April.</p>";
  for (const kind of ["campaign", "sequence"]) {
    const no = {}; for (const [k, why] of [["w1", "in_trash"], ["w2", "do_not_ask"], ["w3", "do_not_ask"], ["w9", "unsubscribed"]]) { const r = await letGo(await heldFor9(k, kind, ASK9)); no[k] = [r.went, r.error === why || r.error]; }
    ok(`§9 a waiting ${kind} email that asks follows the person: the Trash, a merge, a new address, its unsubscribe`, Object.values(no).every(([went, right]) => went === 0 && right === true), no);
    const news = await letGo(await heldFor9("w3", kind, NEWS9)), ask4 = await letGo(await heldFor9("w4", kind, ASK9)), bin = await letGo(await heldFor9("w1", kind, NEWS9));
    ok(`§9 its news still reaches somebody marked only do not ask, the ask reaches somebody unmarked, and nothing goes to the Trash`, news.went === 1 && ask4.went === 1 && bin.went === 0, { news, ask4, bin });
  }
  await person("wd", "Una Beck"); await propose("wd", START); await settleMail();
  const dead9 = await heldOf("wd"); await q(`UPDATE recurring_proposals SET status='canceled' WHERE donor_id=$1`, [D("wd")]);
  const deadLink = await letGo(dead9);
  ok("§9 a proposal canceled while it waited isn't sent with a link that no longer works", !!dead9 && deadLink.went === 0 && deadLink.error === "link_ended", deadLink);

  // held before FIX-159 shipped: the same email, kept under the pause's name
  await q(`UPDATE mail_blocked SET kind='recurring_change', what='Recurring gift notice' WHERE id = ANY($1)`, [[held9.w5, held9.w6, held9.w7]]);
  await q(`UPDATE donors SET do_not_solicit=true, do_not_contact=true WHERE id = ANY($1)`, [[D("w5"), D("w6"), D("w7")]]);
  await q(`DELETE FROM recurring_proposals WHERE donor_id=$1`, [D("w6")]);
  const old5 = await letGo(held9.w5), old6 = await letGo(held9.w6), old7 = await letGo(held9.w7);
  ok("§9 a proposal held before this rule existed is checked too", old5.went === 0 && old5.status === 409 && /marked do not/.test(old5.sentence || ""), old5);
  ok("§9 and one Steward can't look up counts as an ask", old6.went === 0 && old6.status === 409, old6);
  ok("§9 one that lowers their gift still goes", old7.went === 1 && old7.status === 200, old7);
  const free9 = await letGo(held9.w4);
  ok("§9 and so does a proposal to somebody with no mark", free9.went === 1 && free9.status === 200, free9);
  await q(`UPDATE org_mail_types SET is_on=true WHERE org_id=$1`, [ORG]);
  const canCall = (await propose("w3", START)).body.message;
  await q(`UPDATE donors SET do_not_call=true WHERE id=$1`, [D("w3")]);
  const noCall = (await propose("w3", START)).body.message;
  ok("§9 \"You can still call them\" is never said of somebody marked do not call", /You can still call them\.$/.test(canCall || "") && /so Steward didn't send this\.$/.test(noCall || ""), { canCall, noCall });

  // what is about their own gift still reaches everybody
  f9 = MAIL.length; const paused = {}; for (const k of keys) paused[k] = (await api("POST", `/recurring/subs/rs_${k}_${run}/pause`, tok, {})).status;
  await settleMail();
  ok("§9 a pause still reaches all four", keys.every(k => got(k, f9) === 1) && keys.every(k => paused[k] === 200), { paused, emails: MAIL.length - f9 });
  stripeFake.close();

  // ── FIX-159 items 1, 2, 3 and 5 ───────────────────────────────────────────
  // Four people who gave in 2024 and since, all thanked: one marked, one not, one do not contact, one unsubscribed.
  // Hana is marked and Jude, in her household, isn't.
  await mailTypesOn(ORG, "everyone");
  const ago = n => require("./clock").dayOffset(-n);
  const NEW = { vera: ["Vera Stone", "do_not_solicit"], omar: ["Omar Finch", null], cass: ["Cass Webb", "do_not_contact"], dell: ["Dell Hart", "do_not_email"], hana: ["Hana Birch", "do_not_solicit"], jude: ["Jude Birch", null] };
  const home = `hh_f125_${run}`;
  await q(`INSERT INTO households (id,org_id,name) VALUES ($1,$2,'The Birch household')`, [home, ORG]);
  for (const [k, [name, mark]] of Object.entries(NEW)) {
    await person(k, name);
    if (mark) await q(`UPDATE donors SET ${mark}=true WHERE id=$1`, [D(k)]);
    if (["hana", "jude"].includes(k)) await q(`UPDATE donors SET household_id=$2 WHERE id=$1`, [D(k), home]);
    for (const [i, d] of (["hana", "jude"].includes(k) ? [ago(1100), ago(720), ago(330)] : ["2024-03-01", ago(500), ago(300)]).entries())
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,acknowledgement_sent,acknowledgement_sent_at,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',true,NOW(),NOW(),${sys})`, [`g9_${k}_${i}_${run}`, ORG, D(k), d]);
    await q(`UPDATE donors SET total_giving=300, gift_count=3, last_gift_amount=100, last_gift_date=$2 WHERE id=$1`, [D(k), ago(300)]);
  }
  const ASK_BODY = "Dear friend, would you consider a year-end gift this December?", NEWS_BODY = "Dear friend, the garden opens in April and the gate is painted.";

  console.log("\n§10 a draft waiting for review");
  const drafted = async (k, source, body, key = source, reviewed = false) => { const id = `md_${k}_${require("crypto").randomBytes(4).toString("hex")}`;
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,reviewed_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'A note from the garden',$5,'pending_review',$6,${reviewed ? "NOW()" : "NULL"},${sys})`, [id, ORG, D(k), `${key}:${id}`, body, source]); return id; };
  const pressSend = async id => { const f = MAIL.length, r = await api("POST", `/milestone-drafts/${id}/send`, tok, {}); const [d] = await q(`SELECT status FROM milestone_drafts WHERE id=$1`, [id]); return { status: r.status, body: r.body, emails: MAIL.length - f, kept: d.status }; };
  const NO_SEND = "Vera Stone is marked do not ask for money, and this email asks. Take the ask out, or write to them yourself.";
  for (const src of ["workflow:reengage", "journey", "template", "sequence", null]) {
    const r = await pressSend(await drafted("vera", src, ASK_BODY, src || "at_risk"));
    ok(`§10 ${src || "a check-in"} that asks isn't sent to somebody marked, says why, and is kept`, r.status === 409 && r.body.error === NO_SEND && r.emails === 0 && r.kept === "pending_review", r);
  }
  const fixable = await drafted("vera", "journey", ASK_BODY); await pressSend(fixable);
  await q(`UPDATE milestone_drafts SET body=$2 WHERE id=$1`, [fixable, NEWS_BODY]);
  const fixed = await pressSend(fixable), hers = await pressSend(await drafted("vera", "task", ASK_BODY)), plain10 = await pressSend(await drafted("omar", "journey", ASK_BODY));
  ok("§10 with the ask taken out it goes; an email a person wrote goes; and somebody unmarked gets the ask", [fixed, hers, plain10].every(r => r.status === 200 && r.emails === 1), { fixed, hers, plain10 });
  await drafted("vera", "journey", ASK_BODY, "journey", true); await drafted("omar", "journey", ASK_BODY, "journey", true); await drafted("vera", "journey", NEWS_BODY, "journey", true);
  const all10 = (await api("POST", "/send-plans", tok, { kind: "milestone_reviewed", ids: [] })).body, f10 = MAIL.length;
  const sent10 = await api("POST", `/send-plans/${all10.planId}/commit`, tok, {}); await settleMail();
  ok("§10 Send all reviewed names the one that won't go, and sends the rest", all10.count === 2 && (all10.refused || []).length === 1 && all10.refused[0].name === "Vera Stone" && all10.refused[0].why === "Marked do not ask for money, and this email asks." && sent10.body.sent === 2 && MAIL.length - f10 === 2, { all10, sent: sent10.body });

  console.log("\n§11 what Steward writes");
  let words11 = ASK_BODY, lookFor = []; const PROMPTS = [];
  const model = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", () => {
    const j = JSON.parse(b || "{}"), name = j.tools && j.tools[0] && j.tools[0].name;
    const user = (j.messages || []).map(m => typeof m.content === "string" ? m.content : (m.content || []).map(c => c.text || "").join("\n")).join("\n"); PROMPTS.push(user);
    const ppl = [...user.matchAll(/^ {2}(d_f125_\w+) \| ([^|]+) \|/gm)].filter(m => ["Vera Stone", "Hana Birch", "Omar Finch", "Cass Webb", "Dell Hart"].includes(m[2].trim())).map(m => ({ donorId: m[1], subject: "A note from the garden", body: words11.replace("friend", m[2].split(" ")[0]) }));
    const said = user.match(/Draft (?:an email|a thank-you) to ([A-Z]\w+ [A-Z]\w+)[^\n"]*/) || ["", ""];
    const input = name === "drafts" ? { drafts: ppl } : name === "plan" ? { steps: ppl.map(p => ({ ...p, tool: "draft_note", citesRows: [p.donorId], purpose: "" })), sends: 0, headline: "Draft an email", cannot: "" }
      : j.tools && j.tools.some(t => t.name === "reply") ? (!lookFor.length ? { reason: "x" } : /tool_result/.test(JSON.stringify(j.messages))
        ? { sentence: "Here are the people you asked about.", person_ids: lookFor, figure_refs: [], next_step: { kind: "draft", person_ids: lookFor, about: "a year-end gift" }, question: { ask: "", choices: [] } }
        : { filters: [{ field: "added", op: "after", value: "2000-01-01" }], purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50 })
      : name === "atlas_read" ? { steps: [{ kind: "draft_email", who: said[1], target: "", amount_words: "", when_words: "", how: "", words: said[0] }] }
      : name === "atlas_draft" && said279 ? { subject: "Thank you", body: said279 } : name === "atlas_draft" ? { subject: "A note from the garden", body: `Dear ${said[1].split(" ")[0] || (user.match(/\b(Vera|Jude|Omar)\b/) || [])[0] || "friend"},\n\n${words11.replace(/^Dear friend, /, "")}\n\nWith gratitude,` } : {};
    if (!name && said279) { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: j.model, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ subject: "Thank you", body: said279 }) }] })); }
    const use = { type: "tool_use", id: "t", name: j.tools && j.tools.some(t => t.name === "reply") ? (!lookFor.length ? "hand_back" : input.sentence ? "reply" : "find_people") : name || "x", input };
    if (!j.stream) { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: j.model, stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 }, content: [use] })); }
    res.writeHead(200, { "Content-Type": "text/event-stream" }); const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    ev("content_block_start", { index: 0, content_block: { ...use, input: {} } }); ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }); ev("content_block_stop", { index: 0 });
    ev("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } }); ev("message_stop", {}); res.end();
  }); });
  await new Promise(r => model.listen(MODEL, r));
  const onFile = async k => (await q(`SELECT COUNT(*)::int AS n FROM agent_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, D(k)]))[0].n;
  const atlas = async text => { const b = (await api("POST", "/atlas", tok, { text })).body, r = b.request || {}; return { id: r.id, line: (r.lines || []).map(l => l.line).join(" | "), pid: (r.proposal || {}).id, items: ((r.proposal || {}).items || []), raw: JSON.stringify(b).slice(0, 900) }; };
  const NO_DRAFT = "Vera Stone is marked do not ask for money, so Steward didn't draft an email that asks for a gift. It can draft a thank-you or some news instead.";
  const one = await atlas("Draft an email to Vera Stone asking for a year-end gift");
  ok("§11 asked to write an ask to somebody marked, Steward says why and offers no draft", one.line === NO_DRAFT && !one.items.length, one);
  words11 = NEWS_BODY; const soft = await atlas("Draft an email to Vera Stone about the garden");
  ok("§11 some news for them still drafts", soft.items.length === 1 && soft.items[0].kind === "draft", soft);
  words11 = "Dear friend, thank you for your gift. It is already at work."; const thx = await atlas("Draft a thank-you to Vera Stone");
  ok("§11 and so does a thank-you", thx.items.length === 1 && thx.items[0].kind === "draft", thx);
  words11 = ASK_BODY; const toOmar = await atlas("Draft an email to Omar Finch asking for a year-end gift");
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("omar")]);
  const saved = await api("POST", `/atlas/${toOmar.id}/save`, tok, { proposalId: toOmar.pid });
  ok("§11 marked between the draft and Save: nothing is saved, and it says why", toOmar.items.length === 1 && /marked do not ask for money/.test(JSON.stringify(saved.body)) && (await onFile("omar")) === 0, { toOmar, saved: JSON.stringify(saved.body).slice(0, 500) });
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("omar")]);

  const plan11 = async text => { const b = (await api("POST", "/agent/instructions", tok, { text })).body || {}; const i = b.instruction || b, p = i.plan || b.plan || {}; return { id: i.id || b.id, who: (p.steps || []).map(s => s.donorId), cannot: p.cannot || (b.cannot || {}).sentence || "", raw: JSON.stringify(b).slice(0, 700) }; };
  const group = await plan11("Draft an email asking everyone who gave in 2024 for a year-end gift");
  ok("§11 a group: the others are drafted, and each person left out is accounted for", group.who.length === 1 && group.who[0] === D("omar") && group.cannot === "2 people are marked do not ask for money, so Steward didn't draft an email that asks them for a gift. Dell Hart is unsubscribed or marked do not email, so Steward didn't draft an email to them.", group);
  ok("§11 the AI is never told about the mark", PROMPTS.length > 3 && !PROMPTS.some(p => /Vera Stone[^\n]*(do not (ask|solicit)|do_not_solicit)/i.test(p)));
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [D("omar")]);
  const ran = await api("POST", `/agent/instructions/${group.id}/confirm`, tok, {});
  ok("§11 marked between the plan and Do it: nothing is saved, and the run says why", (await onFile("omar")) === 0 && /marked do not ask for money/.test(JSON.stringify(ran.body)), ran.body);
  await q(`UPDATE donors SET do_not_solicit=false WHERE id=$1`, [D("omar")]);
  // Her question answered by looking through the records, with "write to each" as the next step (orgs.atlas_agent).
  await q(`UPDATE orgs SET atlas_agent=true WHERE id=$1`, [ORG]); lookFor = [D("vera"), D("jude"), D("omar")];
  await q(`UPDATE donors SET email=$2 WHERE id=$1`, [D("jude"), mail("hana")]);
  const look = await api("POST", "/atlas", tok, { text: "Who has given the most, and should I write them for a year-end gift?" }), rq = (look.body || {}).request || {};
  const lookSaid = JSON.stringify([rq.lines, rq.answer, rq.answers]), lookTo = ((rq.proposal || {}).items || []).map(i => i.donorId);
  ok("§11 a look-up that offers to write to them drafts only the ones who can be asked, and names the others", lookTo.length === 1 && lookTo[0] === D("omar")
    && lookSaid.includes("Left off the drafts: Vera Stone (marked do not ask for money), Jude Birch (someone at their email address is marked do not ask for money)."), { lookTo, bodies: ((rq.proposal || {}).items || []).map(i => i.body), said: (lookSaid.match(/Left o[^"\\]*/g) || lookSaid.slice(-600)) });
  await q(`UPDATE orgs SET atlas_agent=NULL WHERE id=$1`, [ORG]); lookFor = [];
  await q(`UPDATE donors SET email=$2 WHERE id=$1`, [D("jude"), mail("jude")]);
  // FIX-279: what each writer saves of the AI's words, through the real routes and jobs.
  await require("./lib/fix279Checks").writers({ tok, ORG, run, today: ago(0), aiSays: w => { said279 = w; }, C: require("../server/boot/share").ctx,
    atlas: async name => { const r = await atlas(`Draft a thank-you to ${name}`); return api("POST", `/atlas/${r.id}/save`, tok, { proposalId: r.pid }); } });
  said279 = "";
  model.close();

  console.log("\n§12 the note about a gift they didn't finish");
  const four = ["vera", "omar", "cass", "dell"];
  for (const k of four) await q(`INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,frequency,email,first_name,started_at,created_by,created_by_name) VALUES ($1,$2,'Year-End','/give/x/year-end',100,'once',$3,$4,NOW()-INTERVAL '2 days',${sys})`, [`gs_${k}_${run}`, ORG, mail(k), NEW[k][0].split(" ")[0]]);
  await require("../server/give/giftStartSteps").sweep(ORG);
  const steps12 = (await q(`SELECT donor_id FROM tasks WHERE org_id=$1 AND gift_start_id IS NOT NULL`, [ORG])).map(r => r.donor_id);
  ok("§12 Steward opens no step to follow up with somebody marked", !steps12.includes(D("vera")) && steps12.includes(D("omar")), steps12);
  const list12 = (await api("GET", "/gift-starts", tok)).body;
  ok("§12 they stay on the list, so its total still adds up", four.every(k => list12.rows.some(r => r.id === `gs_${k}_${run}`)) && list12.open.listed === 4, list12.open);
  const WHY12 = { vera: "They are marked do not ask for money, and this note asks them to finish a gift, so Steward won't send it. You can still call or write to them yourself.", cass: /marked do not contact/, dell: /unsubscribed/ };
  for (const k of four) {
    const d = (await api("GET", `/gift-starts/gs_${k}_${run}/draft`, tok)).body, f = MAIL.length, s = await api("POST", `/gift-starts/gs_${k}_${run}/send`, tok, { subject: "The garden", body: NEWS_BODY });
    const why = WHY12[k], says = t => (why instanceof RegExp ? why.test(t || "") : t === why);
    ok(`§12 ${NEW[k][0]}: ${why ? "the draft says why before anybody types, and Send refuses whatever the words" : "one email"}`, why ? says(d.refused) && s.status === 409 && says(s.body.sentence) && MAIL.length === f : d.refused === null && s.status === 201 && sentTo(mail(k), f) === 1, { refused: d.refused, status: s.status, body: s.body });
  }

  // The person who started it, wherever their record is now. NOTE: [the start's email, who a declined card named, what happened, why]
  const MOVED12 = { merged: { marked: true, merge: true }, declmerged: { named: true, marked: true, merge: true }, newaddr: { named: true, newEmail: true }, newaddr2: { newEmail: true }, trashmarked: { trash: true, mark: true }, trash: { trash: true }, mergedok: { merge: true }, matednc: { mate: true } };
  const who12 = (k, x = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,do_not_solicit,do_not_contact,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]',$5,$6,${sys})`, [`d12_${k}_${run}`, ORG, `Twelve ${k}`, x.email || `t12.${k}.${run}@f125-fixture.org`, !!x.dns, !!x.dnc]);
  for (const [k, c] of Object.entries(MOVED12)) {
    const id = `d12_${k}_${run}`, em = `t12.${k}.${run}@f125-fixture.org`;
    await who12(k);
    await q(`INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,frequency,email,first_name,started_at,donor_id,created_by,created_by_name) VALUES ($1,$2,'Year-End','/give/x/year-end',100,'once',$3,'Pat',NOW()-INTERVAL '2 days',$4,${sys})`, [`gs12_${k}_${run}`, ORG, em, c.named ? id : null]);
    if (c.merge) { await who12(`${k}kept`, { dns: c.marked }); const m = await api("POST", "/data-health/merge", tok, { keptId: `d12_${k}kept_${run}`, mergedId: id }); if (m.status !== 201) ok(`§12 ${k} merged`, false, m.body); }
    if (c.newEmail) { const u = await api("PUT", `/donors/${id}`, tok, { name: `Twelve ${k}`, email: `moved.${em}` }); await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [id]); if (u.status !== 200) ok(`§12 ${k} moved`, false, u.body); }
    if (c.mark) await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [id]);
    if (c.trash) await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [id]);
    if (c.mate) await who12(`${k}mate`, { email: em, dns: true, dnc: true });
  }
  await require("../server/give/giftStartSteps").sweep(ORG);
  const moved12 = {};
  for (const k of Object.keys(MOVED12)) {
    const d = (await api("GET", `/gift-starts/gs12_${k}_${run}/draft`, tok)).body, f = MAIL.length, s = await api("POST", `/gift-starts/gs12_${k}_${run}/send`, tok, { subject: "The garden", body: NEWS_BODY });
    moved12[k] = [(d.refused || "goes").slice(0, 60), d.refused ? (s.body.sentence === d.refused && s.status === 409) : s.status === 201, MAIL.length - f, (await q(`SELECT 1 FROM tasks WHERE gift_start_id=$1`, [`gs12_${k}_${run}`])).length];
  }
  const ASKS12 = ["They are marked do not ask for money, and this note asks them to finish a gift".slice(0, 60), true, 0, 0], want12 = { merged: ASKS12, declmerged: ASKS12, newaddr: ASKS12, newaddr2: ASKS12, trashmarked: ASKS12, trash: ["They are in the Trash, so Steward won't send this. Bring them back".slice(0, 60), true, 0, 0], mergedok: ["goes", true, 1, 0], matednc: ["They are marked do not contact. Steward will not email this address.".slice(0, 60), true, 0, 0] };
  ok("§12 decided by who started it: merged into somebody marked, given a new address, in the Trash, or beside somebody marked; and no step is opened", JSON.stringify(moved12) === JSON.stringify(want12), moved12);

  console.log("\n§13 what the profile suggests");
  const profile = async k => { const [n, a, w] = await Promise.all([api("GET", `/donors/${D(k)}/status`, tok), api("GET", `/donors/${D(k)}/scores`, tok), api("GET", `/donors/${D(k)}/fund-affinity`, tok)]); return { next: JSON.stringify(n.body), text: ((n.body || {}).next || n.body || {}).text || "", scores: JSON.stringify(a.body), may: w.body.ask.may }; };
  const seen13 = p => ({ may: p.may, says: (p.next + p.scores).match(/(?:Nothing is due|Next:|No ask)[^"]*|"(?:cents|askCents)":[1-9]\d*/g) });
  const pv = await profile("vera"), pj = await profile("jude"), po = await profile("omar");
  const amount = p => /"ask":\{[^}]*"cents":[1-9]|"askCents":[1-9]|Suggested (?:one-time )?ask: \$/.test(p.next + p.scores);
  ok("§13 somebody marked gets no amount, and the line says why", !amount(pv) && !pv.may && pv.next.includes("Nothing is due now. When you are next in touch, share some news or thank them. No ask: they are marked do not ask for money."), seen13(pv));
  ok("§13 nor does anybody in their household, and the words don't pin it on the partner", !amount(pj) && !pj.may && pj.next.includes("No ask: someone in their household is marked do not ask for money.") && !/they are marked/i.test(pj.next), seen13(pj));
  ok("§13 somebody unmarked is still suggested one", amount(po) && po.may, seen13(po));
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'open',${sys})`, [`pl13_${run}`, ORG, D("vera"), ago(10)]);
  await api("GET", "/insights", tok); let col = {};
  for (let i = 0; i < 40 && !/500/.test(JSON.stringify(col)); i++) { await wait(250); col = ((await api("GET", `/donors/${D("vera")}/status`, tok)).body || {}).next || {}; }
  const tab13 = ((await api("GET", `/donors/${D("vera")}/scores`, tok)).body || {}).suggestedAsk || {};
  ok("§13 a pledge already made is collected from somebody marked, and isn't called an ask", / Collect \$500: the pledge as promised\.$/.test(col.text || "") && !/ask:/i.test(col.text) && tab13.collect === true, { text: col.text, tab13 });
  // The staging walk: the profile's Next move put "Ask: " in front of it.
  const { saysOwnStep } = await import("../shared/askWords.js"), card13 = require("fs").readFileSync(require("path").join(__dirname, "../client/src/components/Insights.jsx"), "utf8");
  ok("§13 …nor on the Next move card, which adds \"Ask:\" only to words that don't say their own step", saysOwnStep("Collect $500: the pledge as promised.") && saysOwnStep("Ask $20,000") && !saysOwnStep("$250 this spring")
    && (card13.match(/saysOwnStep\((?:how|m)\.ask\.words\)/g) || []).length === 4 && !/\^Ask/.test(card13), {});
  const brief13 = (await require("../server/atlas/briefOpen").openItems(require("../db").query, ORG, D("vera"), { first: "Vera" })).find(l => l.kind === "thank_first");
  ok("§13 her brief says why there is no ask", !!brief13 && brief13.line === "Don't ask for money. Vera is marked do not ask for money.", brief13);
  const askOf = async k => (await require("../server/insights/engagement").suggestedAsk(require("../db").query, ORG, D(k))) || {};
  const [av, ao] = [await askOf("vera"), await askOf("omar")];
  ok("§13 the one that sizes an ask gives them none", av.noAsk === true && av.askCents === null && ao.askCents > 0, { av, ao });
  const MA = require("../shared/numbers/mayAsk"), today13 = ago(0);
  ok("§13 checking, thanking and a gift on its way still come first; waiting and an earlier ask don't", MA.askHold({ marked: true, unconfirmed: 1 }, today13) === "check" && MA.askHold({ marked: true, waiting: 1 }, today13) === "thank" && MA.askHold({ marked: true, coming: today13 }, today13) === "coming"
    && MA.askHold({ marked: true, gifts: 1, firstGift: ago(5), lastAsk: ago(3) }, today13) === "marked");
  const TF13 = require("../server/insights/thankFirst");
  ok("§13 an open pledge is still collected, and nothing else that asks stands", TF13.allowed("pledges", "marked") && ["second_gift", "drift", "major", "planned"].every(k => !TF13.allowed(k, "marked")));

  await require("./lib/fix290Checks").neverYet({ ok, api, q, org: ORG, tok, id: D, day: ago });   // FIX-290 item 1
  await require("./lib/fix290Checks").whoeverItNames({ ok, api, q, run, day: ago });

  await q(`DELETE FROM org_mail_types WHERE org_id=$1`, [ORG]);
  sink.close();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
