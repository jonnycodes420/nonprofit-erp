// routes/supporter.js — MEMBERS-2. "YOUR PAGE": ONE PAGE FOR EVERY SUPPORTER.
//
// A member, a ticket buyer, a fundraiser and a volunteer were each heading
// for their own surface with their own link and their own idea of what the
// organisation looks like. There is one page now, at /you/:orgSlug, and the
// person on it sees exactly what they have and nothing else.
//
// WHY IT IS SERVER-RENDERED HTML AND NOT A REACT ROUTE. It wears
// shared/publicPage.js, the same shell the volunteer sign-up and the event
// registration pages wear, so the org's band, its logo, its 16px inputs and
// its 48px buttons are the ones already proven on a phone. It is one request
// and no bundle, which is what "works on a slow connection" means. And it is
// the same renderer the volunteer page already used, so folding that page in
// here is a move, not a rewrite.
//
// HOW SOMEBODY GETS IN. They type their email, and a link arrives. The link
// is CSPRNG, hashed at rest, expires in fifteen minutes and is spent on
// arrival; spending it mints a session in its own cookie. Nobody ever has a
// password, and a link forwarded on, or read out of a mailbox next year,
// opens nothing. Known and unknown emails get the same answer, always.
//
// THE WALL. A session is (org, person). Every query in this file is scoped by
// BOTH, from the session and never from the URL or a form field, so a link
// for one person can only ever draw that person's rows — the one test this
// build earned (tests/members2-isolation.test.js) plants exactly that.
//
// WHAT IT DOES NOT DO. It never moves money on its own. Renewing prices from
// the level through the existing ?membership= path. A regular gift's card, its
// pages and its buttons are giving's (server/give/yourGift.js, handed in as
// `yourGift`), and every change goes through giving's one way to change a plan
// (FIX-199). There is no second money path here and there is not going to be one.
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { MONEY } = require("../shared/numbers/money");
const { donorTotals } = require("../shared/numbers/donorTotals");
const { IN_IMPORT } = require("../shared/numbers/lifetime");
const { withTransaction, queryTx, runTx } = require("../db");
const PERSON = require("../server/core/personHas");
const { DONOR_MAY_SEE } = require("../server/receipts/statementOut");
const OWN = require("../server/volunteers/ownPage");   // FIX-216: cancel, waiver and hours
const { SHIFT_EVENT_OPEN } = require("../server/volunteers/eventClosed");

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, crypto, demoMailNote, donateLimiter, donorFacingOrgName, orgSendingIdentity,
  orgToday, orgTz, publicAppUrl, query, requireAuth, resolveOrgBrandTheme, resend, run,
  sendDonorLifecycleEmail, testMode, uuid, volunteerSummary, wrap,
  brandEmailHeaderHtml, fromWithDisplayName, writeAuditLog, volunteerSignUp, yourGift, orgMaySendEmail, donorMailDecision, stripe,
} = ctx;

// The shell and the two pure modules arrive by dynamic import, exactly as
// every other consumer of shared/ does. Every route awaits READY before it
// reads them: a request landing between boot and resolution would otherwise
// read null, which is the race EVENTS-1 found and fixed the same way.
let PPG = null, SP = null, PASS = null;
const READY = Promise.all([
  import("../shared/publicPage.js").then(m => { PPG = m; }),
  import("../shared/supporterPage.js").then(m => { SP = m; }),
  import("../shared/passCode.js").then(m => { PASS = m; }),
  require("../server/volunteers/ownPage").ready,   // FIX-216
]);

const { buildMemberCard } = require("../server/memberships/memberCard");

const SAID = { 1: "Saved. Thank you." };   // what the page says after a press
let app = routers.r0;

// ── The one cookie, the one hash, the one link life ───────────────────────
const YOU_COOKIE = "steward_you";
const LINK_MINUTES = 15;
const BY_ASKING = "system:your-page";      // who a link was made for: the person who asked. Staff links carry the staff person
const ASKS_A_MINUTE = 1, ASKS_AN_HOUR = 5;  // FIX-199: the most links one person can have sent to them by asking
const PROVED_FOR = "1 hour";                // how long after a one-use link what a card is charged can be changed
const SESSION_DAYS = 30;
const ROWS_SHOWN = 12;   // FIX-188: the newest gifts; the rest open in place
const sha256hex = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const passSecret = () => process.env.JWT_SECRET || "";

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setYouCookie(res, token) {
  res.append("Set-Cookie",
    [`${YOU_COOKIE}=${encodeURIComponent(token)}`, "HttpOnly", "Secure", "SameSite=Lax", "Path=/",
     `Max-Age=${SESSION_DAYS * 24 * 3600}`].join("; "));
}

async function orgBySlug(slug) {
  if (!slug || typeof slug !== "string" || slug.length > 120) return null;
  const [o] = await query(`SELECT id, name, org_slug, timezone, stripe_account_id, stripe_connected,
                                  membership_grace_days FROM orgs WHERE org_slug=?`, [String(slug)]);
  return o || null;
}

async function brandOf(orgId, fallbackName) {
  const b = await resolveOrgBrandTheme(orgId).catch(() => null);
  if (b && b.band) return b;
  const displayName = await donorFacingOrgName(orgId, fallbackName).catch(() => fallbackName || "");
  return { band: "#0d5c3a", bandFg: "#fff", displayName };
}

const youPage = opts => PPG.publicPage({ footer: "Your page, by Steward.", ...opts });

// THE SESSION. (org, person) or nothing. It reads the cookie only: a staff
// JWT in an Authorization header is not a way into anybody's page, and a
// supporter cookie is not a way into the CRM. The two never cross.
async function youSession(req, org) {
  const raw = parseCookies(req)[YOU_COOKIE];
  if (!raw || raw.length > 300) return null;
  const [s] = await query(
    `SELECT id, org_id, person_id, COALESCE(proved_at > NOW() - ?::interval, FALSE) AS proved FROM supporter_sessions
      WHERE token_hash=? AND revoked_at IS NULL AND expires_at > NOW()`, [PROVED_FOR, sha256hex(raw)]);
  if (!s) return null;
  if (org && s.org_id !== org.id) return null;   // one org per session, always
  const [p] = await query(
    `SELECT id, name, email FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL AND erased_at IS NULL`,
    [s.person_id, s.org_id]);
  if (!p) return null;
  return { sessionId: s.id, orgId: s.org_id, person: p, proved: s.proved === true };
}

// ── EVERYTHING THIS PERSON HAS ───────────────────────────────────────────
// One read, scoped by (orgId, personId) throughout. Nothing in here takes an
// id from the request: the session decides whose rows these are.
async function whatTheyHave(orgId, personId, email) {
  const today = orgToday(await orgTz(orgId));                     // ORG_TZ_SEAM_OK
  const [membership] = await query(
    `SELECT m.id, m.status, m.joined_on, m.starts_on, m.expires_on, m.auto_renew_subscription_id,
            l.id AS level_id, l.name AS level_name, l.term, l.price::float AS price,
            l.fmv::float AS fmv, l.benefits
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
      WHERE m.org_id=? AND m.donor_id=? AND m.status IN ('active','grace','lapsed')
      ORDER BY (m.status IN ('active','grace')) DESC, m.expires_on DESC NULLS FIRST LIMIT 1`,
    [orgId, personId]);
  const tickets = await query(
    `SELECT a.id, a.quantity, a.status, a.checked_in_at, a.guest_of,
            e.id AS event_id, e.name AS event_name, e.date, e.location, e.public_slug,
            l.name AS level_name
       FROM event_attendees a
       JOIN events e ON e.id=a.event_id AND e.org_id=a.org_id
       LEFT JOIN event_levels l ON l.id=a.level_id
      WHERE a.org_id=? AND a.donor_id=? AND a.status <> 'cancelled'
        AND e.status <> 'cancelled' AND e.date >= ?
      ORDER BY e.date`, [orgId, personId, today]);
  const shifts = await query(
    `SELECT su.id AS signup_id, su.status, su.position, su.checked_in_at, o.requires_waiver,
            s.date, s.start_time, s.end_time, o.name AS opp_name, o.location
       FROM volunteer_signups su
       JOIN volunteer_slots s ON s.id=su.slot_id
       JOIN volunteer_opportunities o ON o.id=s.opportunity_id
      WHERE su.org_id=? AND su.person_id=? AND su.status IN ('confirmed','waitlisted')
        AND s.date >= ? AND s.cancelled_at IS NULL
      ORDER BY s.date, s.start_time`, [orgId, personId, today]);
  // A fundraiser is matched by EXACT email, never by name — the same rule the
  // whole codebase links a person by.
  const fundraisers = email ? await query(
    `SELECT f.id, f.name, f.slug, f.personal_goal_amount::float AS goal, f.status,
            gp.slug AS page_slug, gp.title AS page_title,
            (SELECT COALESCE(SUM(${require("../shared/numbers/refunds").KEPT_AMOUNT("g")}),0)::float FROM gifts g WHERE g.peer_fundraiser_id=f.id AND ${require("../shared/numbers/countsInTotals").COUNTS_ALONE("g")}) AS raised
       FROM peer_fundraisers f JOIN giving_pages gp ON gp.id=f.giving_page_id
      WHERE f.org_id=? AND LOWER(f.email)=? AND f.status='active'
      ORDER BY f.created_at DESC`, [orgId, String(email).toLowerCase()]) : [];
  const giving = await whatTheyGave(orgId, personId);
  const vol = shifts.length || (await volunteerSummary(orgId, personId).catch(() => null))?.hundredths
    ? await volunteerSummary(orgId, personId).catch(() => null) : null;
  // PARITY-3 — shifts a volunteer can join from here: published, public,
  // in the next five weeks, and not ones they are already on. Only for
  // somebody who volunteers (a shift, hours, or the Volunteer role).
  const [pt] = await query(`SELECT person_types FROM donors WHERE id=? AND org_id=?`, [personId, orgId]);
  const isVol = !!(vol || shifts.length || (pt && JSON.stringify(pt.person_types || []).includes("volunteer")));
  const openShifts = isVol ? await query(
    `SELECT s.id, s.date, s.start_time, s.end_time, COALESCE(s.name, o.name) AS name, COALESCE(s.venue, o.location) AS venue,
            s.capacity,
            (SELECT COUNT(*) FROM volunteer_signups su WHERE su.slot_id=s.id AND su.status IN ('confirmed','completed'))::int AS taken,
            (SELECT COALESCE(SUM(r.needed),0) FROM volunteer_slot_roles r WHERE r.slot_id=s.id)::int AS role_places,
            (SELECT COUNT(*) FROM volunteer_slot_roles r WHERE r.slot_id=s.id)::int AS role_count
       FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id=s.opportunity_id AND o.org_id=s.org_id
      WHERE s.org_id=? AND s.cancelled_at IS NULL AND s.published IS NOT FALSE AND o.is_public = TRUE AND o.archived_at IS NULL AND ${SHIFT_EVENT_OPEN("s")}
        AND s.date >= ? AND s.date <= to_char(?::date + 35, 'YYYY-MM-DD')
        AND NOT EXISTS (SELECT 1 FROM volunteer_signups su WHERE su.slot_id=s.id AND su.person_id=? AND su.status <> 'cancelled')
      ORDER BY s.date, s.start_time LIMIT 12`, [orgId, today, today, personId]).catch(() => []) : [];
  // PARITY-3 Part 1 — notes a coordinator marked for the volunteer to see.
  // Internal notes never reach this page; the WHERE says so.
  const volNotes = isVol ? await query(
    `SELECT body, created_by_name, created_at FROM volunteer_notes
      WHERE org_id=? AND person_id=? AND visibility='volunteer' ORDER BY created_at DESC LIMIT 5`, [orgId, personId]).catch(() => []) : [];
  return { today, membership, tickets, shifts, fundraisers, giving, vol, openShifts, volNotes };
}

// FIX-188 · WHAT THEY GAVE. The total is the profile's Lifetime (donorTotals.js), and the rows are the gifts it counts:
// refunds in, and nothing unconfirmed, credited to them for somebody else's gift, or dated after today. All of them, with
// no limit, because the page says they add up. Which of them an old total
// already covers is asked of the database, as the total asks it. A receipt is linked only where /receipt/:id.pdf would open it.
async function whatTheyGave(orgId, personId) {
  const [totals, person, rows, receipts] = await Promise.all([
    orgTz(orgId).then(tz => donorTotals(query, { ...tz, id: orgId }, [personId])),
    PERSON.row(orgId, personId),
    query(
      `SELECT g.id, ROUND(g.amount * 100)::bigint AS amount_cents, g.date, ${require("../server/shared/publicFacts").GIFT_FUND_NAME("g")} AS fund_name, ${IN_IMPORT("g")} AS in_import
         FROM gifts g
        WHERE g.org_id=? AND g.donor_id=? AND ${MONEY("g")}
        ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC`, [orgId, personId]),
    query(
      `SELECT id, gift_id FROM receipts
        WHERE org_id=? AND donor_id=? AND gift_id IS NOT NULL AND voided_at IS NULL AND pdf_data IS NOT NULL AND ${DONOR_MAY_SEE("receipts")}
        ORDER BY created_at`, [orgId, personId]),
  ]);
  const receiptOf = new Map(receipts.map(r => [r.gift_id, r.id]));
  const gifts = rows.map(g => ({ ...g, cents: Number(g.amount_cents), receiptId: receiptOf.get(g.id) || null })).filter(g => g.cents);
  const old = person && person.imported_total != null ? SP.earlierRow({
    oldCents: Math.round(Number(person.imported_total) * 100), through: person.imported_through,
    insideCents: gifts.filter(g => g.in_import).reduce((n, g) => n + g.cents, 0) }) : null;
  return { totalCents: Math.round(totals.lifetime * 100), gifts, old };
}

// ── THE PAGE ─────────────────────────────────────────────────────────────

async function qrDataUri(text) {
  try {
    const QR = require("qrcode");
    return await QR.toDataURL(text, { width: 320, margin: 1, errorCorrectionLevel: "M",
      color: { dark: "#0f1a12", light: "#ffffff" } });
  } catch { return null; }
}

// `cant` is said instead when the organization's mail is off: to everybody alike, so it never says who is on file.
function signInBody(esc, orgSlug, brand, { sent = false, prefill = "", cant = null } = {}) {
  if (cant) return `<div class="card"><h1>Your page.</h1><p class="muted">${esc(cant)}</p></div>`;
  if (sent) {
    return `<div class="card">
      <h1>Check your email.</h1>
      <p class="muted">If we have that address on file, a link to your page is on its way. It works once and lasts ${LINK_MINUTES} minutes.</p>
      <p class="small">Nothing to remember and no password, here or ever.</p>
    </div>`;
  }
  return `<div class="card">
    <h1>Your page.</h1>
    <p class="muted">Your membership, your tickets, your shifts and your giving with ${esc(brand.displayName || "us")}, in one place.</p>
    <form method="post" action="/you/${esc(orgSlug)}/link">
      <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <label for="em">Your email</label>
      <input id="em" name="email" type="email" required autocomplete="email" inputmode="email" value="${esc(prefill)}">
      <button class="btn" type="submit">Send me my link</button>
    </form>
    <p class="small">We send a link rather than asking for a password. There is no password to forget.</p>
  </div>`;
}

app.get("/you/:orgSlug", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  const esc = PPG.escapeHtml;
  if (!org) return res.status(404).send(youPage({ title: "Not found",
    brand: { band: "#0d5c3a", bandFg: "#fff", displayName: "" },
    body: `<div class="card"><h1>That page is not here.</h1><p class="muted">Ask the organization for its current link.</p></div>` }));
  const brand = await brandOf(org.id, org.name);
  res.setHeader("Cache-Control", "no-store");
  const manifest = `<link rel="manifest" href="/you/${esc(org.org_slug)}/manifest.webmanifest">`
    + `<meta name="theme-color" content="${esc(brand.band)}">`
    + `<meta name="apple-mobile-web-app-capable" content="yes">`
    + `<meta name="apple-mobile-web-app-title" content="${esc(brand.displayName || "Your page")}">`;

  const sess = await youSession(req, org);
  if (!sess) {
    return res.send(withHead(youPage({ title: `Your page · ${brand.displayName}`, brand,
      body: signInBody(esc, org.org_slug, brand, { sent: req.query.sent === "1", cant: await cantSend(org, brand) }) }), manifest));
  }

  // Opened. Recorded once on the record itself, because "has she opened it?"
  // is the first thing somebody about to chase a lapsed member asks.
  await run(`UPDATE donors SET your_page_opened_at=NOW() WHERE id=? AND org_id=?`, [sess.person.id, org.id]).catch(() => {});
  await run(`UPDATE supporter_sessions SET last_seen_at=NOW() WHERE id=?`, [sess.sessionId]).catch(() => {});

  const [have, regular] = await Promise.all([whatTheyHave(org.id, sess.person.id, sess.person.email),
    yourGift.cards(req, org, brand.displayName || org.name, sess)]);
  const first = require("../shared/spokenName.cjs").spokenFirst(sess.person.name);
  const sections = [];

  // ── Your membership ───────────────────────────────────────────────────
  if (have.membership) {
    const m = have.membership;
    const benefits = Array.isArray(m.benefits) ? m.benefits
      : (() => { try { return JSON.parse(m.benefits || "[]"); } catch { return []; } })();
    const renewal = regular.renewal(m.level_id, m.auto_renew_subscription_id), autoRenew = !!renewal;   // FIX-199: the plan says so, whichever way it is joined to the membership
    const sentence = SP.membershipSentence({ levelName: m.level_name, status: m.status,
      expiresOn: m.expires_on, autoRenew, term: m.term });
    const code = PASS.makePassCode({ kind: "membership", orgId: org.id, id: m.id,
      expiresOn: m.expires_on, secret: passSecret() });
    const qr = await qrDataUri(code);
    const renewHref = `/give/${esc(org.org_slug)}?membership=${esc(m.level_id)}`;
    sections.push(`<h2 style="margin:22px 2px 10px">Your membership</h2>
      <div class="card">
        <h1 style="font-size:22px">${esc(sentence)}</h1>
        ${m.joined_on ? `<p class="muted">${esc(SP.memberSinceSentence(m.joined_on))}</p>` : ""}
        ${benefits.length ? `<ul style="margin:10px 0 0 18px;padding:0">${benefits.slice(0, 12).map(b => `<li class="small">${esc(b)}</li>`).join("")}</ul>` : ""}
      </div>
      <div class="card" style="text-align:center">
        <h2 style="text-align:left">Your member card</h2>
        ${qr ? `<img src="${qr}" alt="Your member code" style="width:190px;height:190px;margin:10px auto;display:block">` : ""}
        <p class="small" style="text-align:left">${esc(SP.CARD_SENTENCE)}</p>
        <a class="btn quiet" href="/you/${esc(org.org_slug)}/card.pdf">Download the card</a>
      </div>
      <div class="card">
        <h2>${m.status === "active" ? "Renew or change it" : "Rejoin"}</h2>
        <p class="small">${m.status === "active"
          ? "Renewing early adds a term to the end of the one you have; it never shortens it."
          : "Rejoining starts a fresh term from the day it is paid."}</p>
        <a class="btn" href="${renewHref}">${m.status === "active" ? "Renew my membership" : "Rejoin"}</a>
        ${m.term === "12_months" || m.term === "1_month" ? (autoRenew
          ? `<p class="small" style="margin-top:12px">It renews itself each ${m.term === "1_month" ? "month" : "year"}. Turning that off leaves the membership you have paid for exactly as it is; it simply will not renew again.</p>${renewal.to ? `
             <a class="btn quiet small" href="${esc(renewal.to)}">Turn off automatic renewal</a>` : ""}`
          : `<p class="small" style="margin-top:12px">This membership does not renew itself. Choose "renew automatically each ${m.term === "1_month" ? "month" : "year"}" when you renew and it will.</p>`) : ""}
      </div>`);
  }

  // ── Your tickets ──────────────────────────────────────────────────────
  if (have.tickets.length) {
    const cards = [];
    for (const t of have.tickets) {
      const code = PASS.makePassCode({ kind: "ticket", orgId: org.id, id: t.id,
        expiresOn: String(t.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(t.date) : t.date).slice(0, 10), secret: passSecret() });
      const qr = await qrDataUri(code);
      cards.push(`<div class="card">
        <div class="row"><h2>${esc(t.event_name)}</h2>${t.checked_in_at ? `<span class="pill open">Checked in</span>` : ""}</div>
        <p class="muted">${esc(SP.dayWordsFull(t.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(t.date) : t.date))}${t.location ? " · " + esc(t.location) : ""}</p>
        <p class="small">${esc(t.level_name || "Ticket")}${Number(t.quantity) > 1 ? ` · ${t.quantity} places` : ""}</p>
        ${qr ? `<img src="${qr}" alt="Your ticket code" style="width:170px;height:170px;display:block;margin:10px auto 4px">` : ""}
        <p class="small" style="text-align:center">Show this at the door.</p>
      </div>`);
    }
    sections.push(`<h2 style="margin:22px 2px 10px">Your tickets</h2>${cards.join("")}`);
  }

  // ── Your shifts (the volunteer page, folded in) ───────────────────────
  // FIX-216: what the last press did. Somebody who gave up their only shift still reads it.
  const SHIFT_SAID = { off: ["ok", "You're off that shift. Thank you for saying so."], in: ["card", "You're already checked in for that shift."],
    hours: ["ok", "Your hours are added. Thank you."], nohours: ["card", "Those hours weren't added. Check the date and the hours."], waiver: ["ok", "Your waiver is signed. Thank you."] }[String(req.query.shift || "")];
  const shiftSaid = SHIFT_SAID ? `<div class="${SHIFT_SAID[0]}">${esc(SHIFT_SAID[1])}</div>` : "";
  if (have.shifts.length || (have.vol && have.vol.totalHours)) {
    const cards = have.shifts.map(s => `<div class="card">
      <div class="row"><h2>${esc(s.opp_name)}</h2>${s.status === "waitlisted"
        ? `<span class="pill full">Waiting list${s.position ? ", number " + s.position : ""}</span>`
        : `<span class="pill open">Confirmed</span>`}</div>
      <p class="muted">${esc(OWN.whenWords(s.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(s.date) : s.date, s.start_time, s.end_time))}</p>
      ${s.location ? `<p class="small">${esc(s.location)}</p>` : ""}
      ${s.checked_in_at ? "" : `<details style="margin-top:6px"><summary class="small" style="cursor:pointer;padding:12px 0;font-weight:600">I can't make this one</summary>
        <p class="small">${s.status === "waitlisted" ? "This takes you off the waiting list." : `This gives up your place, and somebody else may take it. ${esc(brand.displayName || "The organization")} will see that you can't come.`}</p>
        <form method="post" action="/you/${esc(org.org_slug)}/shift-cancel"><input type="hidden" name="signup" value="${esc(s.signup_id)}">
        <button class="btn quiet" type="submit">Take me off this shift</button></form></details>`}
    </div>`).join("");
    const notes = (have.volNotes || []).map(n => `<p class="small">${esc(n.body)}<br><span class="muted">${esc(n.created_by_name || "")}</span></p>`).join("");
    const waiver = await OWN.needsWaiver(org.id, sess.person.id, have.shifts, have.today) ? `<div class="card"><h2>One thing before your shift</h2>
      <p class="small">${esc(brand.displayName || "The organization")} needs a signed waiver first. It takes a minute.</p>
      <a class="btn" href="/you/${esc(org.org_slug)}/waiver">Read and sign the waiver</a></div>` : "";
    const hours = `<div class="card"><details><summary style="cursor:pointer;padding:10px 0;font-weight:600">Add hours you gave</summary>
      <p class="small">If you helped and nobody checked you in, add it here.</p>
      <form method="post" action="/you/${esc(org.org_slug)}/hours">
        <label for="d">Date</label><input id="d" name="date" type="date" required>
        <label for="h">Hours</label><input id="h" name="hours" type="number" step="0.25" min="0.25" max="24" required>
        <label for="r">What you did (optional)</label><input id="r" name="role" maxlength="120">
        <button class="btn" type="submit">Add my hours</button>
      </form></details></div>`;
    sections.push(`<h2 style="margin:22px 2px 10px">Your shifts</h2>${shiftSaid}${waiver}
      ${have.vol && have.vol.totalHours ? `<div class="card"><p class="muted">You have given ${esc(String(have.vol.totalHours))} hours to ${esc(brand.displayName || "us")}.</p></div>` : ""}
      ${notes ? `<div class="card"><h2>A note for you</h2>${notes}</div>` : ""}
      ${cards}${hours}`);
  } else if (shiftSaid) sections.push(shiftSaid);
  // PARITY-3 — shifts they can join, one tap each. The same sign-up path as
  // the public page and the coordinator's screen, so a full shift puts them
  // on the waiting list here exactly as it would there.
  if (have.openShifts && have.openShifts.length) {
    const flash = req.query.joined === "1" ? `<div class="ok">You are on it. Thank you.</div>`
      : req.query.joined === "full" ? `<div class="card">That shift is full.</div>` : req.query.joined === "closed" ? `<div class="card">That shift isn't open any more.</div>`
      : req.query.joined === "w" ? `<div class="ok">That one is full, so you are on the waiting list. If a place frees, the first person waiting takes it.</div>` : "";
    const cards = have.openShifts.map(s => {
      const places = s.role_count ? s.role_places : s.capacity;
      const left = places == null ? null : Math.max(0, Number(places) - Number(s.taken));
      return `<div class="card">
      <div class="row"><h2>${esc(s.name)}</h2><span class="pill ${left === 0 ? "full" : "open"}">${left == null ? "Open" : left === 0 ? "Full" : left + " left"}</span></div>
      <p class="muted">${esc(OWN.whenWords(s.date, s.start_time, s.end_time))}</p>
      ${s.venue ? `<p class="small">${esc(s.venue)}</p>` : ""}
      <form method="post" action="/you/${esc(org.org_slug)}/shift-signup">
        <input type="hidden" name="slot" value="${esc(s.id)}">
        <button class="btn${left === 0 ? " quiet" : ""}" type="submit">${left === 0 ? "Join the waiting list" : "Sign me up"}</button>
      </form>
    </div>`; }).join("");
    sections.push(`<h2 style="margin:22px 2px 10px">Shifts you can join</h2>${flash}${cards}`);
  } else if (req.query.joined === "full" || req.query.joined === "closed") {
    // FIX-216: the only shift there was has filled or closed, and the press is still answered.
    sections.push(`<div class="card">${req.query.joined === "full" ? "That shift is full." : "That shift isn't open any more."}</div>`);
  }

  // ── Your fundraising ──────────────────────────────────────────────────
  if (have.fundraisers.length) {
    const cards = have.fundraisers.map(f => `<div class="card">
      <h2>${esc(f.name)}</h2>
      <p class="muted">${esc(SP.money(Math.round(Number(f.raised || 0) * 100)))} raised${f.goal ? ` of ${esc(SP.money(Math.round(Number(f.goal) * 100)))}` : ""} for ${esc(f.page_title || "")}.</p>
      <p class="small">Raised counts every gift given through your own page, in cents, as it arrives.</p>
      <a class="btn quiet" href="/give/${esc(org.org_slug)}/${esc(f.page_slug)}/${esc(f.slug)}">Open my page</a>
      <form method="post" action="/you/${esc(org.org_slug)}/fundraiser-link">
        <input type="hidden" name="id" value="${esc(f.id)}">
        <p class="small" style="margin-top:12px">Your dashboard, where you edit your story and see who has given, opens with its own link. It is a different link from this page, and it is the one thing on it that has to keep working after your session ends.</p>
        <button class="btn quiet small" type="submit">Email me my dashboard link</button>
      </form>
    </div>`).join("");
    sections.push(`<h2 style="margin:22px 2px 10px">Your fundraising</h2>${cards}`);
  }

  // ── Your giving (the donor portal, folded in) ─────────────────────────
  if (have.giving.gifts.length || have.giving.old || regular.count) {
    const { gifts, old, totalCents } = have.giving;
    const line = 'class="row" style="border-top:1px solid #efece4;padding:9px 0;flex-wrap:nowrap"', sum = 'style="white-space:nowrap"';
    const row = g => `<div ${line}>
      <span>${esc(SP.dayWordsFull(g.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(g.date) : g.date) || "No date")}${g.cents < 0 ? " · refunded to you" : ""}${g.fund_name ? ` · ${esc(g.fund_name)}` : ""}</span>
      <span ${sum}><strong>${esc(SP.money(g.cents))}</strong>${g.receiptId
        ? ` · <a style="color:inherit" href="/you/${esc(org.org_slug)}/receipt/${esc(g.receiptId)}.pdf">receipt</a>` : ""}</span>
    </div>`;
    const more = gifts.slice(ROWS_SHOWN);
    const rows = gifts.slice(0, ROWS_SHOWN).map(row).join("")
      + (more.length ? `<details><summary style="border-top:1px solid #efece4;padding:12px 0;cursor:pointer;font-weight:600">Show ${more.length.toLocaleString("en-US")} more</summary>${more.map(row).join("")}</details>` : "")
      + (old ? `<div ${line}><span>${esc(old.label)}</span><span ${sum}><strong>${esc(SP.money(old.cents))}</strong></span></div>${old.note ? `<p class="small">${esc(old.note)}</p>` : ""}` : "");
    sections.push(`<h2 style="margin:22px 2px 10px">Your giving</h2>
      ${regular.html}
      <div class="card">
        <div class="row"><h2>${esc(SP.money(totalCents))} in all</h2></div>
        <p class="small">${esc(SP.givingSentence({}))}</p>
        ${rows}
      </div>`);
  }

  const body = `
    ${regular.flash}
    ${SAID[req.query.saved] ? `<div class="ok" role="status">${esc(SAID[req.query.saved])}</div>` : ""}
    <div class="card">
      <h1>Hello${first ? `, ${esc(first)}` : ""}.</h1>
      <p class="muted">Everything you have with ${esc(brand.displayName || "us")}, in one place. Nothing here needs a password.</p>
    </div>
    ${sections.length ? sections.join("") : `<div class="card"><p class="muted">${esc(SP.nothingYetLine(brand.displayName))}</p></div>`}
    <form method="post" action="/you/${esc(org.org_slug)}/signout" style="margin-top:22px">
      <button class="btn quiet small" type="submit">Sign out of this device</button>
    </form>`;
  res.send(withHead(youPage({ title: `Your page · ${brand.displayName}`, brand, body }), manifest + regular.head));
}));

// The shell renders one <head>; the manifest and theme colour go in without
// forking it, because a second copy of that shell is how two public surfaces
// end up wearing different versions of one brand.
function withHead(html, extra) {
  return html.replace("</head>", extra + "</head>");
}

// ── Asking for a link ────────────────────────────────────────────────────
// Identical answer for a known and an unknown address, every time: the page
// that comes back says the same words whether or not anybody was found.
app.post("/you/:orgSlug/link", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 320);
  res.redirect(303, `/you/${encodeURIComponent(org.org_slug)}?sent=1`);
  if (String(req.body?.website || "").trim()) return;              // the honeypot
  if (!email || !email.includes("@")) return;
  (async () => {
    const people = await query(
      `SELECT id, name, email FROM donors WHERE org_id=? AND LOWER(email)=? AND deleted_at IS NULL
        ORDER BY created_at ASC LIMIT 1`, [org.id, email]);
    if (!people.length) return;
    await askForLink(org, people[0]);
  })().catch(e => console.error("[you] link request failed:", e.message));
}));

// Can this organization email a link at all? Donor mail off, or a demonstration: no, whoever asks.
const canEmail = async orgId => (await orgMaySendEmail(orgId, undefined, "your_page_link")).send === true;
const cantSend = async (org, brand) => (await canEmail(org.id) ? null : yourGift.cantEmailLine(org, brand.displayName || org.name));

// THE PERSON ASKED FOR IT, on the sign-in page or before changing their gift. `to` is the gift's page it comes back to.
// -> true when a link is on its way to them (the one from a moment ago counts), false when none is.
async function askForLink(org, person, to = null) {
  const r = await issueAndSend(org, person, { who: { id: BY_ASKING, name: "The person, from their own page" }, to });
  return r.enough ? lastOneWent(org.id, person.id) : r.sent;
}
// Did the link they asked for a moment ago go? One being sent this second is waited for; no answer is never a yes.
async function lastOneWent(orgId, personId) {
  for (let i = 0; i < 20; i++) {
    if (i) await new Promise(r => setTimeout(r, 250));
    const [l] = await query("SELECT went FROM supporter_links WHERE org_id=? AND person_id=? AND created_by=? ORDER BY created_at DESC LIMIT 1", [orgId, personId, BY_ASKING]);   // LOOP_QUERY_OK: one person's wait, five seconds at most
    if (!l || l.went !== null) return !!l && l.went;
  }
  return false;
}

// The one place a link is minted, and the only sender of `your_page_link` (FIX-199: tests/send-gate-2.test.js holds it to
// the two callers, the person asking and a person on staff). A fresh request supersedes any live one, so the newest link in
// somebody's inbox is the only one that opens. Somebody asking again inside the minute gets no second email, and the link
// they were just sent still works.
async function issueAndSend(org, person, { who, to = null, press = null }) {
  // Who they are comes first: Donor mail off, a blocked or bounced address, somebody who died, the Trash. Nothing is made, and
  // a link they already have is left alone.
  const may = await donorMailDecision("your_page_link", person.email, org.id, { donorId: person.id });
  if (!may.send) return { sent: false, told: { reason: may.reason } };
  const token = crypto.randomBytes(32).toString("base64url"), id = newId("sl"), asked = who.id === BY_ASKING;
  const made = await withTransaction(async c => {
    await queryTx(c, "SELECT pg_advisory_xact_lock(hashtext(?))", [`your-page-link:${org.id}:${person.id}`]);
    if (asked) {
      const [n] = await queryTx(c, `SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 minute')::int AS minute, COUNT(*)::int AS hour
          FROM supporter_links WHERE org_id=? AND person_id=? AND created_by=? AND created_at > NOW() - INTERVAL '1 hour'`, [org.id, person.id, BY_ASKING]);
      if (n.minute >= ASKS_A_MINUTE || n.hour >= ASKS_AN_HOUR) return false;
    }
    await runTx(c, `UPDATE supporter_links SET superseded_at=NOW()
                     WHERE org_id=? AND person_id=? AND used_at IS NULL AND superseded_at IS NULL`, [org.id, person.id]);
    await runTx(c,
      `INSERT INTO supporter_links (id,org_id,person_id,email,token_hash,expires_at,created_by,created_by_name)
       VALUES (?,?,?,?,?, NOW() + (? || ' minutes')::interval, ?,?)`,
      [id, org.id, person.id, person.email || null, sha256hex(token), String(LINK_MINUTES), who.id, who.name]);
    return true;
  });
  if (!made) return { sent: false, enough: true, told: {} };
  const brand = await brandOf(org.id, org.name);
  // The fragment, not the query string: a fragment is never sent in a Referer
  // header and never lands in a server log (the same rule the portal's link
  // and every giving-account entry point follow).
  const link = `${publicAppUrl()}/you/${encodeURIComponent(org.org_slug)}/enter#t=${token}${to ? `&to=${encodeURIComponent(to)}` : ""}`;
  const esc = PPG.escapeHtml;
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>Here is the link to your page with ${esc(brand.displayName || org.name)}.</p>
      <p style="text-align:center;margin:28px 0;">
        <a href="${link}" style="background:${esc(brand.band)};color:${esc(brand.bandFg)};text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Open my page</a>
      </p>
      <p style="font-size:13px;color:#555;">The link works once and expires in ${LINK_MINUTES} minutes. Once you are in, the page stays open on this device for ${SESSION_DAYS} days, and you can add it to your home screen. To change a monthly gift after the first hour, ask for a new link.</p>
      <p style="font-size:13px;color:#555;">If you did not ask for this, you can ignore it.</p>
    </div>`;
  // FIX-15 Part 3: the provider's answer. A refused send is queued for retry
  // by the lifecycle helper, and the record is not stamped as sent.
  const told = {};   // FIX-90 item 2: why it did not go
  const sent = await sendDonorLifecycleEmail("your_page_link", person.email,
    `Your page at ${brand.displayName || org.name}`,
    html, null, org.id, null, told, person.id, press);   // FIX-65: the org's sender, by sendRawEmail
  await run("UPDATE supporter_links SET went=? WHERE id=? AND org_id=?", [sent === true, id, org.id]).catch(e => console.error("[you] did the link go:", e.message));
  if (sent) await run(`UPDATE donors SET your_page_sent_at=NOW() WHERE id=? AND org_id=?`, [person.id, org.id]).catch(() => {});
  return { link, sent, told };
}

// ── Spending the link ────────────────────────────────────────────────────
// THE GET WRITES NOTHING. Mail clients and link scanners fetch links, and a
// scanner that could spend somebody's link would lock them out of their own
// page. The token lives in the fragment, which never reaches this server; the
// page reads it and POSTs it, and the POST is what consumes it.
app.get("/you/:orgSlug/enter", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const brand = await brandOf(org.id, org.name);
  const esc = PPG.escapeHtml;
  res.setHeader("Cache-Control", "no-store");
  res.send(youPage({ title: `Opening your page · ${brand.displayName}`, brand, body: `
    <div class="card">
      <h1>Opening your page.</h1>
      <p class="muted">One moment.</p>
      <form method="post" action="/you/${esc(org.org_slug)}/enter" id="f">
        <input type="hidden" name="t" id="t"><input type="hidden" name="to" id="to">
        <button class="btn" type="submit">Open my page</button>
      </form>
      <p class="small" id="bad" style="display:none">That link is missing its code. Ask for a fresh one.</p>
    </div>
    <script>
      (function(){
        var h = String(location.hash || "").replace(/^#/, "");
        var m = /(?:^|&)t=([^&]+)/.exec(h);
        if (!m) { document.getElementById("bad").style.display = "block"; return; }
        document.getElementById("t").value = decodeURIComponent(m[1]);
        var to = /(?:^|&)to=([^&]+)/.exec(h); if (to) document.getElementById("to").value = decodeURIComponent(to[1]);
        history.replaceState(null, "", location.pathname);
        document.getElementById("f").submit();
      })();
    </script>` }));
}));

app.post("/you/:orgSlug/enter", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const brand = await brandOf(org.id, org.name);
  const token = String(req.body?.t || "");
  const esc = PPG.escapeHtml;
  const cant = await cantSend(org, brand);
  const dead = () => res.status(400).send(youPage({ title: "Link expired", brand, body:
    `<div class="card"><h1>That link has expired.</h1>
      <p class="muted">A link works once and lasts ${LINK_MINUTES} minutes. Ask for a fresh one and it will arrive in a moment.</p>
      ${signInBody(esc, org.org_slug, brand, { cant })}</div>` }));
  if (!token || token.length > 300) return dead();
  // Atomic consume: UPDATE … RETURNING wins exactly once, even if the same
  // link is opened twice in the same second.
  const rows = await query(
    `UPDATE supporter_links SET used_at=NOW()
      WHERE token_hash=? AND org_id=? AND used_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
      RETURNING person_id`, [sha256hex(token), org.id]);
  if (!rows.length) return dead();
  const [person] = await query(`SELECT id FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL`,
    [rows[0].person_id, org.id]);
  if (!person) return dead();
  setYouCookie(res, await mintSupporterSession(org.id, person.id, { proved: true }));
  // Back to the gift they were changing, when that is where the link was asked for. Only ever a page under this one.
  const to = /^[A-Za-z0-9_-]{1,80}\/[a-z]{4,6}$/.test(String(req.body?.to || "")) ? `/gift/${req.body.to}` : "";
  res.redirect(303, `/you/${encodeURIComponent(org.org_slug)}${to}`);
}));

app.post("/you/:orgSlug/signout", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const raw = parseCookies(req)[YOU_COOKIE];
  if (raw) await run(`UPDATE supporter_sessions SET revoked_at=NOW() WHERE token_hash=?`, [sha256hex(raw)]).catch(() => {});
  res.append("Set-Cookie", `${YOU_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.redirect(303, `/you/${encodeURIComponent(req.params.orgSlug)}`);
}));

// ── The old links, still working ─────────────────────────────────────────
// A volunteer link is a durable thirty-day token somebody has in an email
// from September for a shift in October, and it keeps working: VOL-1's
// /volunteer/me exchanges it for a session here rather than opening a page of
// its own. That route stays where it has always been — one path, one handler —
// and calls this to mint the session.
// `proved` is only for a one-use Your page link just spent (FIX-199). A volunteer's link is good for thirty days and can be
// passed on, so its session looks and signs up for shifts, and never changes what a card is charged.
async function mintSupporterSession(orgId, personId, { proved = false } = {}) {
  const token = crypto.randomBytes(32).toString("base64url");
  await run(
    `INSERT INTO supporter_sessions (id,org_id,person_id,token_hash,expires_at,proved_at)
     VALUES (?,?,?,?, NOW() + (? || ' days')::interval, ${proved === true ? "NOW()" : "NULL"})`,
    [newId("ss"), orgId, personId, sha256hex(token), String(SESSION_DAYS)]);
  return token;
}
ctx.registerSupporterSession({ mint: (orgId, personId) => mintSupporterSession(orgId, personId), setCookie: setYouCookie });

// FIX-199: what they give each month, and changing it. Giving's own pages, on this page's session.
yourGift.mount(app, { words: () => import("../shared/supporterPage.js"), stripe, wrap, limiter: donateLimiter, form: express.urlencoded({ extended: false }), publicAppUrl, brandOf, orgBySlug,
  session: youSession, page: ({ head, ...opts }) => withHead(youPage(opts), head || ""), askForLink, canEmail });

// ── BUILD-103 — the fundraiser's dashboard link, re-sent ─────────────────
// The manage link is hashed at rest, so nobody can be handed the one they had:
// this mints a FRESH one and the old one stops working, which is the right way
// round. It goes to the address on the fundraiser record and nowhere else, and
// the token never reaches this page.
// PARITY-3 — a volunteer joins a published shift from their own page. The
// session says who; the shift must be this org's, published and public; the
// one sign-up path decides confirmed or waiting. A GET never gets here.
app.post("/you/:orgSlug/shift-signup", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const sess = await youSession(req, org);
  const back = `/you/${encodeURIComponent(req.params.orgSlug)}`;
  if (!sess) return res.redirect(303, back);
  const [slot] = await query(
    `SELECT s.id FROM volunteer_slots s JOIN volunteer_opportunities o ON o.id=s.opportunity_id AND o.org_id=s.org_id
      WHERE s.id=? AND s.org_id=? AND s.cancelled_at IS NULL AND s.published IS NOT FALSE AND o.is_public = TRUE AND o.archived_at IS NULL AND ${SHIFT_EVENT_OPEN("s")}`,
    [String(req.body?.slot || ""), org.id]);
  if (!slot) return res.redirect(303, `${back}?joined=closed#shifts`);
  const r = await volunteerSignUp(org.id, slot.id, sess.person.id,
    { source: "self", who: { id: "system:your-page", name: "The volunteer, from Your page" } });
  // FIX-216: "You are on it" only when they are.
  const joined = r && r.status === "waitlisted" ? "w" : r && r.status ? "1" : r && r.error === "full" ? "full" : "closed";
  res.redirect(303, `${back}?joined=${joined}#shifts`);
}));

// FIX-216 item 1 — the three things /volunteer/me did, on Your page. The session says who; the form never does.
const ownForm = express.urlencoded({ extended: false });
const ownPost = handle => wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const sess = await youSession(req, org);
  const back = `/you/${encodeURIComponent(req.params.orgSlug)}`;
  if (!sess) return res.redirect(303, back);
  await handle({ req, res, org, sess, back });
});
app.post("/you/:orgSlug/shift-cancel", donateLimiter, ownForm, ownPost(async ({ req, res, org, sess, back }) => {
  const did = await OWN.giveUp(org.id, sess.person.id, req.body?.signup);
  res.redirect(303, did ? `${back}?shift=${did === "off" ? "off" : "in"}` : back);
}));
app.post("/you/:orgSlug/hours", donateLimiter, ownForm, ownPost(async ({ req, res, org, sess, back }) => {
  res.redirect(303, `${back}?shift=${await OWN.addHours(org.id, sess.person.id, req.body) ? "hours" : "nohours"}`);
}));
app.get("/you/:orgSlug/waiver", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const back = `/you/${encodeURIComponent(req.params.orgSlug)}`;
  if (!(await youSession(req, org))) return res.redirect(303, back);
  res.setHeader("Cache-Control", "no-store");
  res.send(youPage({ title: "Waiver", brand: await brandOf(org.id, org.name),
    body: await OWN.waiverCard(org.id, { esc: PPG.escapeHtml, action: `/you/${org.org_slug}/waiver` }) }));
}));
app.post("/you/:orgSlug/waiver", donateLimiter, ownForm, ownPost(async ({ req, res, org, sess, back }) => {
  res.redirect(303, await OWN.signWaiver(org.id, sess.person.id, req.body?.signature, req.ip) ? `${back}?shift=waiver` : `${back}/waiver`);
}));

app.post("/you/:orgSlug/fundraiser-link", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const sess = await youSession(req, org);
  if (!sess) return res.redirect(303, `/you/${encodeURIComponent(req.params.orgSlug)}`);
  // Scoped by the SESSION's email, so a fundraiser id from somebody else's
  // page finds nothing rather than being refused by a check.
  const [f] = await query(
    `SELECT pf.id, pf.name, pf.email, gp.title AS page_title
       FROM peer_fundraisers pf JOIN giving_pages gp ON gp.id = pf.giving_page_id
      WHERE pf.id=? AND pf.org_id=? AND LOWER(pf.email)=? AND pf.status='active'`,
    [String(req.body?.id || ""), org.id, String(sess.person.email || "").toLowerCase()]);
  if (f) {
    const token = crypto.randomBytes(32).toString("hex");
    await run(`UPDATE peer_fundraisers SET edit_token_hash=?, edit_token=NULL, updated_at=NOW() WHERE id=?`,
      [sha256hex(token), f.id]);
    const brand = await brandOf(org.id, org.name);
    const link = `${publicAppUrl()}/fundraiser/manage/${token}`;
    const esc = PPG.escapeHtml;
    const html = await brandEmailHeaderHtml(org.id) + `
      <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
        <p>Here is the link to your fundraiser dashboard for <strong>${esc(f.page_title || "")}</strong>.</p>
        <p style="text-align:center;margin:28px 0;">
          <a href="${link}" style="background:${esc(brand.band)};color:${esc(brand.bandFg)};text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Open my dashboard</a>
        </p>
        <p style="font-size:13px;color:#555;">Keep it. It is how you get back in, and there is no password. Any older dashboard link you had has stopped working.</p>
      </div>`;
    await sendDonorLifecycleEmail("fundraiser_manage_link", f.email,
      `Your fundraiser dashboard at ${brand.displayName || org.name}`,
      html, null, org.id);   // FIX-65: the org's sender, by sendRawEmail
  }
  res.redirect(303, `/you/${encodeURIComponent(org.org_slug)}?saved=1`);
}));

// ── The member card, as a file ───────────────────────────────────────────
app.get("/you/:orgSlug/card.pdf", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const sess = await youSession(req, org);
  if (!sess) return res.status(404).send("Not found");
  const [m] = await query(
    `SELECT m.id, m.status, m.joined_on, m.expires_on, l.name AS level_name
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
      WHERE m.org_id=? AND m.donor_id=? AND m.status IN ('active','grace') LIMIT 1`,
    [org.id, sess.person.id]);
  if (!m) return res.status(404).send("Not found");
  const pdf = await buildMemberCard({ orgId: org.id, orgName: org.name, m, memberName: sess.person.name, brandTheme: resolveOrgBrandTheme });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="member-card.pdf"`);
  res.send(pdf);
}));

// ── A receipt, as a file ─────────────────────────────────────────────────
// The receipt PDF that was already rendered and stored when the gift was
// receipted. Nothing is re-rendered here: the person downloads the same bytes
// the organisation has, which is what makes it a receipt.
app.get("/you/:orgSlug/receipt/:receiptId.pdf", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const sess = await youSession(req, org);
  if (!sess) return res.status(404).send("Not found");
  const [r] = await query(
    `SELECT id, receipt_number, pdf_data FROM receipts
      WHERE id=? AND org_id=? AND donor_id=? AND voided_at IS NULL AND ${DONOR_MAY_SEE("receipts")}`,
    [String(req.params.receiptId), org.id, sess.person.id]);
  if (!r || !r.pdf_data) return res.status(404).send("Not found");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="receipt-${r.receipt_number}.pdf"`);
  res.send(Buffer.from(r.pdf_data, "base64"));
}));

// ── Automatic renewal, off ───────────────────────────────────────────────
// FIX-199: the plan's own stop page asks and does it, as for any regular gift. A page left open from before posts here, and is
// taken to that page. Nothing is changed by this.
app.post("/you/:orgSlug/auto-renew", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const back = `/you/${encodeURIComponent(org.org_slug)}`, sess = await youSession(req, org);
  if (!sess) return res.redirect(303, back);
  const [m] = await query("SELECT level_id, auto_renew_subscription_id FROM memberships WHERE org_id=? AND donor_id=? AND status IN ('active','grace') LIMIT 1", [org.id, sess.person.id]);
  const gifts = m && await yourGift.cards(req, org, org.name, sess);
  res.redirect(303, ((gifts && gifts.renewal(m.level_id, m.auto_renew_subscription_id)) || {}).to || back);
}));

// ── Installable to a home screen ─────────────────────────────────────────
// A manifest per org, because the thing on the home screen is the org's, not
// Steward's: its name, its colour, its logo. `standalone` is what removes the
// browser chrome and makes it read as an app.
app.get("/you/:orgSlug/manifest.webmanifest", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const brand = await brandOf(org.id, org.name);
  const start = `/you/${encodeURIComponent(org.org_slug)}`;
  res.setHeader("Content-Type", "application/manifest+json");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({
    name: brand.displayName || org.name,
    short_name: String(brand.displayName || org.name).slice(0, 12),
    description: `Your membership, tickets, shifts and giving with ${brand.displayName || org.name}.`,
    start_url: start,
    scope: start,
    display: "standalone",
    orientation: "portrait",
    background_color: "#f0ede6",
    theme_color: brand.band || "#0d5c3a",
    // ONE icon, and it is an SVG, so there is exactly one file and it is
    // sharp at every size a home screen asks for. Declaring "192x192" for a
    // logo whose real dimensions nobody checked is how an installed app ends
    // up with a blurred or rejected tile.
    icons: [
      { src: `${start}/icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: `${start}/icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
  });
}));

// THE ICON. A square tile in the org's band colour with its logo on it, or
// its initial when it has none: one SVG, sharp at every size, and never a
// home screen with a broken image on it. Maskable too, so a phone that crops
// icons to its own shape crops the tile and not the logo.
app.get("/you/:orgSlug/icon.svg", donateLimiter, wrap(async (req, res) => {
  await READY;
  const org = await orgBySlug(req.params.orgSlug);
  if (!org) return res.status(404).send("Not found");
  const brand = await brandOf(org.id, org.name);
  const esc = PPG.escapeHtml;
  const logo = /^data:image\/(png|jpe?g|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(brand.logoDataUri || ""))
    ? brand.logoDataUri : null;
  const letter = esc(String(brand.displayName || org.name || "?").trim().charAt(0).toUpperCase() || "?");
  const inner = logo
    // Inside the safe area a maskable icon is allowed to keep: 80% of the
    // tile, centred, so a circular crop never takes a bite out of the logo.
    ? `<image href="${esc(logo)}" x="51" y="51" width="410" height="410" preserveAspectRatio="xMidYMid meet"/>`
    : `<text x="256" y="345" font-family="Georgia,serif" font-size="260" fill="${esc(brand.bandFg || "#fff")}" text-anchor="middle">${letter}</text>`;
  res.setHeader("Content-Type", "image/svg+xml");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${esc(brand.band || "#0d5c3a")}"/>
  ${inner}
</svg>`);
}));

// ── The staff side: send somebody their link ─────────────────────────────
// A person clicks it, the email goes out through the normal path, and the
// link it carries is the same single-use link the person would have asked
// for themselves. Staff never see the token.
app.post("/donors/:id/your-page-link", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const [org] = await query(`SELECT id, name, org_slug FROM orgs WHERE id=?`, [orgId]);
  const [person] = await query(
    `SELECT id, name, email FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL`, [req.params.id, orgId]);
  if (!org || !person) return res.status(404).json({ error: "Not found" });
  if (!person.email) return res.status(400).json({ error: "no_email", message: `${person.name} has no email address on file, so there is nowhere to send the link.` });
  const who = actor(req);
  // FIX-308: asked before the new link is made, because making one ends the last one, which is in the email that just went.
  const ONCE = require("../server/core/oneSend");
  const press = await ONCE.recordPress({ orgId, to: person.email, what: "Your-page link", by: who, about: `your-page:${person.id}` });
  const { link, sent, told } = await issueAndSend(org, person, { who, press }).finally(() => ONCE.letGo(press));
  if (sent) await writeAuditLog(orgId, who.id, who.name, "your_page_link_sent", "donor", person.id, {}).catch(() => {});
  // The link itself comes back ONLY under TEST_MODE. On any real deployment
  // the token reaches one place, the person's own mailbox: a staff member who
  // could read it could open somebody else's page, and the whole point of
  // this page is that they cannot.
  // FIX-7 Part 6.2 — on the demonstration org nothing leaves the building, and
  // the screen says so instead of claiming a send that did not happen.
  const demo = await demoMailNote(orgId, { what: "a link to their own page", to: person.email });
  res.json({ ok: true, sent, ...(testMode() ? { link } : {}), demo: !!demo,
    message: demo
      || (sent
        ? `Sent to ${person.email}. The link works once and lasts ${LINK_MINUTES} minutes; their page then stays open on that device for ${SESSION_DAYS} days.`
        : told.reason || told.error ? require("../server/core/whyNotSent").notSentSentence(`The link for ${person.email}`, told)
        : `The link for ${person.email} was not sent. Try again in a minute.`) });
}));
}

module.exports = { routers, mount };
