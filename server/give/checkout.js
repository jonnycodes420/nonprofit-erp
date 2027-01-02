// server/give/checkout.js — the public checkout: the cover-fee rate, held seats, POST /donate, gifts started but not finished, paying on an event page and an auction.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const KEPT = require("../core/keptFund");   // FIX-170
const AC = require("../events/auctionCore");   // PARITY-2 Part 4: the one definition of a winner
const VP = require("../volunteers/volunteerPage");   // VOL-PAGE-1: a volunteer page is a giving_pages row of kind volunteer
const SR = require("./stripeRefusal");   // SAFE-3 item 1: Stripe refusing is a sentence, never a 500
const { unfinishedRefusal } = require("../shared/askRule");   // FIX-159
const SF = require("./startForm");   // FIX-289: one form, one key
const EXP = require("./examplePage");
const { orgTakesGifts } = require("./takesGifts");   // SAFE-3: the one rule, Stripe's answers included
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, donateLimiter, donorFacingOrgName, donorMailDecision, donorSendOpts, escapeHtml,
  express, formConfigMod, orgTime, orgToday, orgTz, publicAppUrl, query, ratesMod, requireAdmin, requireAuth,
  resend, run, stripe, toCents, verifyReconnectToken, withAdvisoryLock, wrap,
} = ctx;

// Donor-covers-fees gross-up (BUILD-08 Phase B): the amount to charge so the
// org nets approximately the intended gift after Stripe's standard card fee
// (2.9% + 30¢): gross = (net + 30) / (1 - 0.029). Standard published rate
// only — orgs on negotiated/nonprofit rates net slightly more, never less.
// The client computes the same number for DISPLAY; this server-side
// derivation is the one that gets charged (client math is never trusted).
// ── GIVE-2 §5 — THE RATE IS THE ORG'S NOW ────────────────────────────────
// It was these two constants, hard-coded to Stripe's published card rate and
// hand-copied into two client files. An org on Stripe's nonprofit rate pays
// 2.2% and was asked to cover 2.9%; an ACH gift pays 0.8% capped at $5 and was
// asked to cover a card rate four times it. `shared/processingRates.js` is now
// the one place, and a NULL column there still answers with these same numbers,
// so no org's arithmetic moved by a cent until somebody typed a rate.
//
// THE GROSS-UP IS ALWAYS AT THE CARD RATE, and that is a decision rather than
// an oversight: with Stripe Checkout the donor picks their payment method on
// Stripe's own page, AFTER the amount has been fixed. The dearer of the two
// rates is the only safe one to ask for — a donor who then pays by bank
// transfer has covered more than the processor took, and the org nets more than
// the gift. Never less. The sentence under the box says so.
const COVER_FEE_RATE_KIND = "card";
async function coverFeesGrossUpCentsFor(org, netCents, kind = COVER_FEE_RATE_KIND) {
  const R = await ratesMod();
  return R.grossUpCents(netCents, R.orgRates(org)[kind]);
}

// ═══════════════════════════════════════════════════════════════════════════
//  EVENTS-2 · A SEAT IS HELD WHILE SOMEBODY PAYS
// ═══════════════════════════════════════════════════════════════════════════
//
// Fifteen minutes. A hold is not a registration, and it never becomes one on
// its own: only the payment webhook confirms a seat. It exists so the last two
// places are not sold three times over in the ninety seconds it takes somebody
// to find their card, and so a checkout that is abandoned gives them back
// without anybody having to do anything.
//
// Capacity is therefore registrations PLUS live holds, computed in one place
// so the page, the checkout and the door can never disagree about what is left.
const EVENT_HOLD_MINUTES = 15;

async function eventSeatsLeft(level) {
  if (level.capacity == null) return Infinity;
  const [t] = await query(
    `SELECT COALESCE(SUM(quantity),0)::int AS n FROM event_attendees
      WHERE level_id=? AND status <> 'cancelled'`, [level.id]);
  const [h] = await query(
    `SELECT COALESCE(SUM(qty),0)::int AS n FROM event_seat_holds
      WHERE level_id=? AND released_at IS NULL AND confirmed_at IS NULL AND expires_at > NOW()`, [level.id]);
  return Math.max(0, Number(level.capacity) - (t?.n || 0) - (h?.n || 0));
}

// THE MEMBER PRICE IS DECIDED BY THE SERVER, from the email, against a
// CURRENT membership in THIS org. Exact email, never a name: the same rule
// everything else in this codebase links a person by.
async function emailHoldsMembership(orgId, email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return false;
  const [m] = await query(
    `SELECT m.id FROM memberships m
       JOIN donors d ON d.id=m.donor_id AND d.org_id=m.org_id AND d.deleted_at IS NULL
      WHERE m.org_id=? AND LOWER(d.email)=? AND m.status IN ('active','grace') LIMIT 1`, [orgId, e]);
  return !!m;
}

// EVENTS-2 — the handler is NAMED so the public event page can reach exactly
// this code, unchanged, rather than growing a second place where a ticket is
// priced. It reads only `params.orgSlug` and `body`, which is all the event
// page hands it.
const donateHandler = async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Stripe not configured" });
  // PARITY-2 Part 4: `let` because an auction win names its payer from the
  // winning bid's own bidder row, never from the request.
  let { firstName, lastName, email } = req.body;
  const { campaignId } = req.body;
  // BUILD-102 Part 2 — `fundId` is a `let` because the FORM's designation
  // replaces whatever the request carried (a fixed form was never asking).
  let { amount, frequency, coverFees, fundId } = req.body;
  // BUILD-102 Part 3 — what the FORM asked, filled in below once its config has
  // been read. Declared here, above every line that reads it: the TDZ class has
  // cost this repo five builds and now fails the pre-push hook.
  let formAsks = null;
  let { givingPageId, peerFundraiserId } = req.body;
  // PARITY-2 Part 3: a plain gift given from an event's public page. It is
  // set ONLY by the POST /e/:slug/give shim below, on the request object it
  // builds itself, never read from a body: which event a gift belongs to is
  // the server's to say. It carries the event's id, slug and campaign.
  const eventGift = req.eventGift && !req.body.eventLevelId && !req.body.membershipLevelId ? req.eventGift : null;
  // GIVE-2 §4 — "remember me", for a plain one-time gift only. A subscription
  // already saves its own method by definition, and a ticket or a membership is
  // a purchase: neither is a reason to keep somebody's card.
  const rememberMe = req.body.rememberMe === true && frequency !== "monthly" && frequency !== "annual"
    && !req.body.eventLevelId && !req.body.membershipLevelId && !req.body.auctionPayToken;
  // THE SAME PERSON IS THE SAME STRIPE CUSTOMER. `donors.stripe_customer_id`
  // already exists on this row for the recurring layer, so a one-time gift that
  // asks to be remembered attaches to THAT customer rather than minting a
  // second one for the same human on the same connected account — which would
  // also overwrite the column another path wrote. Filled in below, once the org
  // is known; declared here, above every line that reads it (the TDZ rule).
  let rememberCustomerId = null;
  // BUILD-98 (switch) Part 4 — a TICKET is priced by the SERVER from the level,
  // never by the amount the page sent. One-time only, and no fee gross-up: the
  // receipt's deductible split is computed on exactly what the level costs.
  const eventLevelId = req.body.eventLevelId ? String(req.body.eventLevelId) : null;
  const eventQty = eventLevelId ? Number(req.body.quantity || 1) : 1;
  if (eventLevelId) {
    if (!Number.isInteger(eventQty) || eventQty < 1 || eventQty > 50) return res.status(400).json({ error: "Choose between 1 and 50 tickets." });
    frequency = "once"; coverFees = false; amount = amount || "1";
  }
  // BUILD-101 Part 4 — a MEMBERSHIP, priced by the SERVER from the level (the
  // page's amount is ignored). One-time, or auto-renewing through the
  // existing recurring path: yearly for a 12-month level, monthly for a
  // one-month level (PARITY-2), checked against the level once it is read.
  const membershipLevelId = !eventLevelId && req.body.membershipLevelId ? String(req.body.membershipLevelId) : null;
  if (membershipLevelId) {
    frequency = frequency === "annual" || frequency === "monthly" ? frequency : "once"; coverFees = false; amount = amount || "1";
  }
  // PARITY-2 Part 4: AN AUCTION WIN, priced by the SERVER from the winning
  // bid that the pay link was signed for (auctionCore.resolvePayToken). The
  // page's amount, fee box, frequency, page and fundraiser are all ignored: a
  // winner pays exactly what they bid, once, to the org that ran the auction.
  const auctionPayToken = !eventLevelId && !membershipLevelId && req.body.auctionPayToken ? String(req.body.auctionPayToken) : null;
  if (auctionPayToken) {
    frequency = "once"; coverFees = false; amount = amount || "1";
    givingPageId = null; peerFundraiserId = null;
  }
  if (!amount || !firstName || !lastName || !email) return res.status(400).json({ error: "All fields required" });

  const orgs = await query(
    // GIVE-2 §5 — the org's own processing rates travel with the row, because
    // the gross-up is computed from them a few lines below and a second query
    // for five numbers on the hot path of a donation is a second thing to fail.
    `SELECT id, name, plan, org_kind, stripe_account_id, stripe_connected, stripe_charges_enabled, stripe_refused_at, cover_fees_enabled,
            fee_rate_card_pct, fee_rate_card_flat_cents,
            fee_rate_ach_pct, fee_rate_ach_flat_cents, fee_rate_ach_cap_cents
       FROM orgs WHERE org_slug = $1`,
    [req.params.orgSlug]
  );
  if (!orgs.length) return res.status(404).json({ error: "Organization not found" });
  const org = orgs[0];
  // FIX-254: a demo takes no card, in the words its own pages use.
  if (require("../orgs/orgKind").isDemoOrg(org)) return res.status(400).json({ error: req.eventGift || eventLevelId ? EXP.EXAMPLE_EVENT : EXP.EXAMPLE });
  if (!org.stripe_connected || !org.stripe_account_id) {
    return res.status(400).json({ error: "This organization is not set up to accept online donations yet." });
  }
  // BUILD-46 S-14: a network (Portal-tier) org is un-giftable until a human
  // approved its application — indistinguishable from a not-set-up org. An
  // auto-delisted org is blocked the same way (portal stays up, new gifts
  // stop). CRM orgs (any other plan) are untouched.
  if (org.plan === "portal") {
    const appRows = await query(`SELECT status FROM network_applications WHERE org_id = ?`, [org.id]);
    if (!appRows.length || appRows[0].status !== "approved") {
      return res.status(400).json({ error: "This organization is not set up to accept online donations yet." });
    }
  }

  if (rememberMe) {
    // Exact email, org-scoped — the one way this codebase links a person.
    const [known] = await query(
      `SELECT stripe_customer_id FROM donors
        WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL
          AND stripe_customer_id IS NOT NULL
        ORDER BY updated_at DESC LIMIT 1`, [org.id, email]);
    rememberCustomerId = known ? known.stripe_customer_id : null;
  }

  let baseCents = toCents(amount);                       // BUILD-73: the money seam
  let eventLevel = null, eventRow = null, eventHoldId = null, eventMemberPriced = false;
  if (eventLevelId) {
    [eventLevel] = await query("SELECT * FROM event_levels WHERE id=? AND org_id=? AND retired_at IS NULL", [eventLevelId, org.id]);
    if (eventLevel) [eventRow] = await query("SELECT * FROM events WHERE id=? AND org_id=? AND status <> 'cancelled'", [eventLevel.event_id, org.id]);
    if (!eventLevel || !eventRow) return res.status(400).json({ error: "This ticket is no longer available." });
    // FIX-192: asked here too, because the tickets page (/give/<org>?event=) and a direct post never pass /e/:slug/checkout.
    const door = await ctx.eventPageOpen(eventRow);
    if (door.closed) return res.status(409).json({ error: door.words });
    // EVENTS-4: a free ticket is registered on the event page, never charged.
    if (require("../events/freeTickets").isFree(eventLevel)) return res.status(400).json({ error: "This ticket is free. Register for it on the event page." });
    // EVENTS-2 — A SEAT IS HELD WHILE SOMEBODY PAYS, and a hold counts against
    // capacity exactly as a registration does. Without it the last two seats
    // are sold three times in the ninety seconds it takes to find a card. The
    // hold is claimed BEFORE the Checkout session exists, so a session that is
    // never completed simply runs out and gives the seat back.
    if (eventLevel.capacity != null) {
      const left = await eventSeatsLeft(eventLevel);
      if (left < eventQty) {
        return res.status(409).json({ error: left <= 0
          ? `${eventLevel.name} is sold out.`
          : `${eventLevel.name} has ${left} place${left === 1 ? "" : "s"} left.` });
      }
    }
    // EVENTS-2 — THE MEMBER PRICE, DECIDED HERE AND NOWHERE ELSE. The page
    // never says which price applies; the server checks whether this email
    // holds a current membership in THIS org and prices from the level. A page
    // that sent "I am a member" would be a page that sets its own price.
    const memberPriceCents = Number(eventLevel.member_price) > 0 ? Math.round(Number(eventLevel.member_price) * 100) : null;
    if (memberPriceCents && await emailHoldsMembership(org.id, email)) eventMemberPriced = true;
    baseCents = (eventMemberPriced ? memberPriceCents : Math.round(Number(eventLevel.price) * 100)) * eventQty;
    // FIX-192: written for a ticket with no limit too. It counts against nothing there, and it is how the thank-you page
    // finds what was paid for.
    eventHoldId = newId("esh");
    await run(`INSERT INTO event_seat_holds (id,org_id,event_id,level_id,qty,email,expires_at)
               VALUES (?,?,?,?,?,?, NOW() + (? || ' minutes')::interval)`,
      [eventHoldId, org.id, eventRow.id, eventLevel.id, eventQty, email, String(EVENT_HOLD_MINUTES)]);
  }
  let memLevel = null;
  if (membershipLevelId) {
    [memLevel] = await query("SELECT * FROM membership_levels WHERE id=? AND org_id=? AND active IS NOT FALSE", [membershipLevelId, org.id]);
    if (!memLevel) return res.status(400).json({ error: "This membership is no longer available." });
    const renewsOn = memLevel.term === "12_months" ? "annual" : memLevel.term === "1_month" ? "monthly" : null;
    if (frequency !== "once" && frequency !== renewsOn) return res.status(400).json({ error: "This membership cannot renew automatically." });
    baseCents = Math.round(Number(memLevel.price) * 100);
  }
  let auctionWin = null;
  if (auctionPayToken) {
    auctionWin = await AC.resolvePayToken(query, auctionPayToken);
    if (!auctionWin || auctionWin.orgId !== org.id) return res.status(400).json({ error: "This pay link is no longer valid. Ask the organization for a new one." });
    if (auctionWin.item.paid_gift_id || auctionWin.item.paid_payment_id) return res.status(409).json({ error: "This item has already been paid for." });
    baseCents = AC.cents(auctionWin.item.high_amount);
    email = auctionWin.item.bidder_email;
    const nm = String(auctionWin.item.bidder_name || "").trim().split(/\s+/);
    firstName = nm[0] || "Bidder"; lastName = nm.slice(1).join(" ") || firstName;
  }
  if (baseCents === null) return res.status(400).json({ error: "Invalid donation amount" });
  if (baseCents < 100) return res.status(400).json({ error: "Minimum donation is $1" });

  // Re-derived server-side from the base amount — the client sends only the
  // boolean, never its own total. The full charged amount IS the donation
  // (gifts + receipts record what was actually charged; no fee itemization).
  const feesCovered = !!coverFees && org.cover_fees_enabled !== false;
  const amountCents = feesCovered ? await coverFeesGrossUpCentsFor(org, baseCents) : baseCents;

  const donorName = `${firstName} ${lastName}`.trim();
  const isRecurring = frequency === "monthly" || frequency === "annual";
  const frontendUrl = publicAppUrl();


  // Peer-fundraiser donations always resolve givingPageId from the
  // fundraiser row itself, not whatever the client sent — the fundraiser
  // record is the source of truth for which campaign it belongs to (see
  // "no such thing as a fundraiser not tied to a campaign" in db.js), so
  // this can never end up with a peer_fundraiser_id/giving_page_id pair
  // that disagree. A fundraiser whose parent page has since been archived
  // is treated as unavailable too — a fundraiser can't outlive its campaign.
  let fundraiserSlug = "";
  let fundraiserName = "";
  if (peerFundraiserId) {
    const fRow = await query(
      `SELECT pf.slug, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.giving_page_id FROM peer_fundraisers pf
       JOIN giving_pages gp ON gp.id = pf.giving_page_id
       WHERE pf.id=? AND pf.status='active' AND gp.org_id=? AND gp.status='active'`,
      [peerFundraiserId, org.id]
    );
    if (!fRow.length) return res.status(400).json({ error: "This fundraiser is no longer available." });
    fundraiserSlug = fRow[0].slug;
    fundraiserName = fRow[0].name;
    givingPageId = fRow[0].giving_page_id;
  } else {
    peerFundraiserId = null;
  }

  // Independent of campaignId (email-campaign attribution) — validated
  // against this org so a stale/foreign givingPageId can't get tagged onto
  // a gift. Determines the return URL (back to the specific giving page,
  // not the org-wide one) as well as the metadata thread.
  let givingPageSlug = "";
  let pageTitle = "";
  let pageCampaignId = null;
  if (givingPageId) {
    const pageRow = await query(`SELECT slug, title, campaign_id FROM giving_pages WHERE id=? AND org_id=? AND status='active' AND ${VP.GIVE_KIND_SQL()}`, [givingPageId, org.id]);
    if (!pageRow.length) return res.status(400).json({ error: "This giving page is no longer available." });
    givingPageSlug = pageRow[0].slug;
    pageTitle = pageRow[0].title;
    pageCampaignId = pageRow[0].campaign_id || null;
  }

  // ── BUILD-102 Part 2 — THE FORM'S CONFIG CONSTRAINS THE CHARGE ───────────
  // The server has always priced the charge; this is the narrower rule the form
  // adds. A form offering four amounts and no box to type in may not be charged
  // $3.17 because somebody edited the request, and the designation is the FORM's
  // rather than the request's (the BUILD-88a rule — which fund is the default is
  // the server's to say — applied to a page a stranger opens from a flyer).
  //
  // It runs ONLY for a gift arriving through a giving page, and only for a plain
  // donation: a ticket and a membership are already priced from their own level
  // above, and running this over them would be a second opinion about a price
  // the server itself just set.
  // FIX-170: a donor whose page was open when its fund was merged asks for the fund it is now, before the form's own list is read
  const away = await KEPT.awayMap(query, org.id);
  fundId = away.get(fundId) || fundId;
  if (givingPageId && !eventLevelId && !membershipLevelId) {
    const F = await formConfigMod();
    const pageCfgRow = await KEPT.rowOnKept(query, org.id, (await query("SELECT form_config, fund_id FROM giving_pages WHERE id=? AND org_id=?", [givingPageId, org.id]))[0], away);
    const cfg = pageCfgRow ? pageCfgRow.form_config : null;
    // DONOR-4 item 2: a page made before the form designation existed names its fund on the row
    // only. Its gifts keep going there: the page's fund is the form's fixed answer.
    const pageFund = pageCfgRow && pageCfgRow.fund_id ? String(pageCfgRow.fund_id) : null;
    const orgFunds = await require("../shared/publicFacts").fundsForDonors(org.id);   // FIX-82 item 3: a choice offers only named funds
    const amountCheck = F.checkRequestedAmount(cfg, baseCents, { funds: orgFunds });
    if (!amountCheck.ok) {
      return res.status(400).json({ error: amountCheck.message, code: amountCheck.code,
                                    amountsCents: amountCheck.amountsCents });
    }
    const undesignated = pageFund && F.normalizeFormConfig(cfg, { orgFundIds: orgFunds.map(f => String(f.id)) }).designation.mode === "none";
    const des = undesignated && orgFunds.some(f => String(f.id) === pageFund)
      ? { fundId: pageFund, from: "page_fund" }
      : F.resolveDesignation(cfg, fundId, { funds: orgFunds });
    if (des.from === "refused") return res.status(400).json({ error: des.message, code: des.code });
    // The form's answer REPLACES whatever the request carried, and `fundName` is
    // re-read from it below rather than from the request's id.
    fundId = des.fundId || null;
    // A FREQUENCY THE FORM DOES NOT OFFER IS REFUSED. A form with monthly
    // switched off must not be able to mint a subscription through a hand-rolled
    // request — that is a recurring charge the org never agreed to take.
    const spec = F.formSpec(cfg, { funds: orgFunds, orgName: "" });
    // GIVE-EDIT-1: a yearly gift is asked about on its own, since a form may
    // now offer one; a form that does not is refused it like monthly.
    const wanted = frequency === "monthly" || frequency === "annual" ? frequency : "once";
    if (!spec.amount.frequencies.includes(wanted)) {
      return res.status(400).json({ error: wanted === "annual" ? "This form does not offer yearly giving." : "This form does not offer monthly giving.", code: "frequency_not_offered" });
    }
    // ── BUILD-102 Part 3 — ONLY WHAT THE FORM ASKED IS KEPT ────────────────
    // A tribute from a form that does not show tribute fields, an employer from
    // a form that does not ask where you work, an answer to a question that is
    // not on the form: each is a field nobody was asked, arriving from a request
    // somebody wrote by hand. Dropped silently rather than refused — the donor
    // did nothing wrong and their gift must still go through — but never stored,
    // because a tribute nobody was asked for becomes a draft letter to a family.
    formAsks = { tributeType: null, tributeName: null, employer: null, answers: {} };
    if (spec.details.tribute && req.body.tributeType) {
      const t = String(req.body.tributeType) === "memory" ? "memory"
        : String(req.body.tributeType) === "honor" ? "honor" : null;
      if (t) {
        formAsks.tributeType = t;
        formAsks.tributeName = String(req.body.tributeName || "").trim().slice(0, 200);
        // WHO SHOULD HEAR ABOUT IT. BUILD-98 writes a tribute notice only when
        // somebody is named to receive one, which is right — a notice with nobody
        // to send it to is a draft nobody will ever open. Optional: a donor may
        // dedicate a gift without telling a family about it.
        formAsks.notifyName = String(req.body.notifyName || "").trim().slice(0, 200);
        formAsks.notifyEmail = String(req.body.notifyEmail || "").trim().slice(0, 200);
      }
    }
    if (spec.details.employerMatch && req.body.employer) {
      formAsks.employer = String(req.body.employer).trim().slice(0, 200);
    }
    const asked = new Map(spec.details.questions.map(q => [q.key, q]));
    const given = req.body.answers && typeof req.body.answers === "object" ? req.body.answers : {};
    for (const [k, v] of Object.entries(given)) {
      const q = asked.get(k);
      if (!q) continue;                               // not on this form
      if (q.type === "yesno") { formAsks.answers[k] = v === true || v === "yes"; continue; }
      const val = String(v == null ? "" : v).trim().slice(0, 480);
      if (!val) continue;
      // A CHOICE MAY ONLY BE ONE OF ITS OWN OPTIONS. Otherwise a hand-rolled
      // answer writes free text into a field the report builder groups by, and
      // the grouping quietly stops meaning anything.
      if (q.type === "choice" && !q.options.includes(val)) continue;
      formAsks.answers[k] = val;
    }
  }

  // Resolved AFTER the form has had its say, so a fixed designation cannot
  // charge one fund and label the gift with the one the request asked for.
  // POLISH-9: the donor reads the fund's public name (server/give/checkoutName.js).
  const fundRow = fundId ? await query("SELECT name, public_name FROM fin_funds WHERE id=$1 AND org_id=$2", [fundId, org.id]) : [];

  // Attribution FIX — a page configured to count toward a campaign stamps that
  // campaign into the charge metadata, so the webhook writes gifts.campaign_id
  // and the thermometer moves with no human touch. The page's own configured
  // campaign WINS over any client-sent campaignId (an email-campaign ref):
  // the admin explicitly declared where this page's money counts. Validated by
  // construction — pageCampaignId was written through the org-scoped
  // POST/PUT /giving-pages validation, never trusted raw from this request.
  const askedCampaign = pageCampaignId || (eventGift && eventGift.campaignId) || campaignId || "";
  const effectiveCampaignId = away.get(askedCampaign) || askedCampaign;   // FIX-170: merged since the page was opened

  // POLISH-9 (W-1110-Fundraising-02X): the public name, never orgs.name.
  const orgPublic = await donorFacingOrgName(org.id, org.name);
  const productName = require("./checkoutName").donationProductName({ orgPublic, auctionWin, memLevel, eventLevel,
    eventQty, eventRow, peerFundraiserId, pageTitle, fundraiserName, givingPageId, fund: fundRow[0] });
  const metadata = {
    donor_email: email,
    donor_name: donorName,
    fund_id: fundId || "",
    frequency,
    campaign_id: effectiveCampaignId,
    giving_page_id: givingPageId || "",
    peer_fundraiser_id: peerFundraiserId || "",
    org_id: org.id,
    // Reference only — the gift/receipt record the full charged amount.
    cover_fees: feesCovered ? "true" : "",
    base_amount_cents: feesCovered ? String(baseCents) : "",
    // BUILD-98 (switch) Part 4 — the webhook writes the ticket's fair-market
    // split and the guest-list row from these, re-reading the level itself.
    event_level_id: eventLevel ? eventLevel.id : "",
    event_qty: eventLevel ? String(eventQty) : "",
    // PARITY-2 Part 3: a gift from the event page with no ticket: the
    // webhook stamps gifts.event_id from this, so the event's raised figure
    // counts it by id, the way a ticket is counted.
    event_gift_id: eventGift ? eventGift.id : "",
    // BUILD-103 — whether this donor chose to let the fundraiser see their
    // first name. Off unless they ticked it, and the webhook writes the
    // column from here: a gift through a friend's page is still a gift to
    // the organisation, and the friend is not entitled to a list of who gave.
    show_name_to_fundraiser: peerFundraiserId && req.body.showNameToFundraiser === true ? "1" : "",
    // CAMPAIGN-2 — whether this donor chose to have their FIRST NAME on the
    // public campaign page. A separate answer from the one above, because they
    // are two different audiences: a donor may be happy for the friend whose
    // page they gave through to know, and not for the internet. Off unless they
    // ticked it, and the webhook writes the column from here.
    show_name_publicly: req.body.showNamePublicly === true ? "1" : "",
    // EVENTS-2 — the hold the webhook consumes, whether the member price was
    // applied (so the receipt's split is computed from the price actually
    // charged), and who is coming on this ticket.
    event_hold_id: eventHoldId || "",
    event_member_price: eventMemberPriced ? "1" : "",
    event_guests: eventLevel ? String(req.body.guests || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 10).join("|").slice(0, 480) : "",
    event_dietary: eventLevel ? String(req.body.dietary || "").trim().slice(0, 200) : "",
    // BUILD-101 Part 4 — the webhook re-reads the level from this id.
    membership_level_id: memLevel ? memLevel.id : "",
    // PARITY-2 Part 4: the webhook re-reads the item and checks this bid is
    // still its winner before it writes the fair-market split.
    auction_item_id: auctionWin ? auctionWin.item.id : "",
    auction_bid_id: auctionWin ? auctionWin.item.bid_id : "",
    // GIVE-2 §4 — the donor ticked "remember me". The webhook reads this to
    // decide whether to store the saved method against their donor record;
    // without it a card is saved on the org's Stripe account and Steward never
    // offers it, which is the honest failure mode of the two.
    remember_me: rememberMe ? "1" : "",
  };
  // ── BUILD-102 Part 3 — WHAT THE FORM ASKED, carried to the webhook ────────
  // One metadata key per thing rather than a JSON blob, because Stripe's own
  // dashboard is where a support question actually gets answered, and a blob is
  // unreadable there. Stripe allows 50 keys of 500 characters; five questions
  // plus a tribute plus an employer fits with room to spare.
  //
  // These are only carried for a gift arriving through a CONFIGURED form: the
  // form is what asked the questions, and a field nobody was asked must not
  // arrive from a hand-rolled request. `formAsks` is set by the Part 2 block.
  // BUILD-102 Part 5 — the UTM tags, carried for EVERY gift through a giving
  // page, not only a configured form: a tagged link to an unconfigured page is
  // still a link somebody sent, and the question "which email brought this in" is
  // the same question. Read through the ONE shared cleaner.
  {
    const F = await formConfigMod();
    const utm = F.utmFrom(req.body.utm && typeof req.body.utm === "object" ? req.body.utm : req.body);
    for (const [k, v] of Object.entries(utm)) metadata[k] = v;
    // BUILD-102 Part 6 — which side of an A/B this gift came through, so the
    // completion lands on the right variant. The page tells us; it has nothing to
    // gain by lying and the only consequence of a wrong value is a wrong count on
    // one side of a test the org is running on itself.
    if (req.body.variant === "a" || req.body.variant === "b") metadata.variant = req.body.variant;
  }
  if (formAsks) {
    if (formAsks.tributeType) {
      metadata.tribute_type = formAsks.tributeType;
      metadata.tribute_name = formAsks.tributeName || "";
      if (formAsks.notifyName) metadata.notify_name = formAsks.notifyName;
      if (formAsks.notifyEmail) metadata.notify_email = formAsks.notifyEmail;
    }
    if (formAsks.employer) metadata.employer = formAsks.employer;
    for (const [k, v] of Object.entries(formAsks.answers || {})) {
      metadata["q_" + k] = typeof v === "boolean" ? (v ? "yes" : "no") : String(v).slice(0, 480);
    }
  }
  // BUILD-77 Part 6 — a valid reconnect token stitches the resulting
  // subscription to the EXISTING donor (webhook reads reconnect_donor_id).
  const reconnectDecoded = req.body.reconnectToken ? verifyReconnectToken(req.body.reconnectToken) : null;
  if (reconnectDecoded && reconnectDecoded.orgId === org.id) metadata.reconnect_donor_id = reconnectDecoded.donorId;

  const returnPath = auctionWin
    ? `/auction/pay/${auctionPayToken}`
    : eventRow && eventRow.public_slug
    ? `/e/${eventRow.public_slug}`
    : eventGift
    ? `/e/${eventGift.slug}`
    : peerFundraiserId
    ? `/give/${req.params.orgSlug}/${givingPageSlug}/${fundraiserSlug}`
    : givingPageId
      ? `/give/${req.params.orgSlug}/${givingPageSlug}`
      : `/give/${req.params.orgSlug}`;

  // ── GIVE-2 §2 — WALLETS AND BANK, DECIDED BY THE ORG'S OWN ACCOUNT ───────
  // `payment_method_types: ["card"]` was here, and it is the reason a donor on
  // an iPhone had to type a sixteen-digit number: it pins Checkout to cards and
  // nothing else, whatever the org's Stripe account supports.
  //
  // OMITTING IT is what turns on Stripe's dynamic payment methods, and that is
  // the whole of the change. Stripe then renders exactly the methods enabled on
  // THE CONNECTED ACCOUNT — Apple Pay, Google Pay, Link, US bank account (ACH),
  // and PayPal where the org has turned it on — in the order Stripe's own
  // conversion data puts them, and renders none that the account cannot take.
  //
  // THAT GUARANTEE IS BY CONSTRUCTION, not by a capability check of ours. The
  // brief asks that nothing be shown the org's account cannot take, and the one
  // way to be certain of it is to let the account itself decide: a list Steward
  // computed could be stale the moment a capability changed. `GET
  // /give-settings/payment-methods` reads the account's capabilities so the org
  // can SEE what will appear, and it is a report, never a gate.
  // TRUTH-3: the donor sees the charity's name on Stripe's page and statement (server/give/checkoutName.js).
  const memBack = memLevel ? require("../memberships/embed").cleanBack(req.body.backTo) : null;   // MEMBERS-3
  const CHECKOUT_ID = require("./checkoutName").checkoutIdentity(orgPublic, { oneTime: !isRecurring });
  const sessionParams = {
    ...CHECKOUT_ID.session,
    mode: isRecurring ? "subscription" : "payment",
    // Stripe refuses `customer` and `customer_email` together.
    ...(rememberMe && rememberCustomerId ? {} : { customer_email: email }),
    line_items: [{
      price_data: {
        currency: "usd",
        product_data: { name: productName },
        unit_amount: amountCents,
        ...(isRecurring && { recurring: { interval: frequency === "annual" ? "year" : "month" } }),
      },
      quantity: 1,
    }],
    metadata,
    success_url: auctionWin
      ? `${frontendUrl}${returnPath}?paid=1`
      : eventRow && eventRow.public_slug
      ? `${frontendUrl}${returnPath}/thanks?s={CHECKOUT_SESSION_ID}`
      : eventGift
      ? `${frontendUrl}${returnPath}?gave=1`
      // SWEEP-6: a membership comes back to a welcome, not to "your gift",
      // and a recurring checkout says so (it has no Stripe receipt_email).
      // MEMBERS-3 item 3: and with the session, so the welcome shows the membership it bought,
      // and the page it was framed on (cleanBack), so the welcome can offer the way back.
      : memLevel
      ? `${frontendUrl}${returnPath}?joined=1${isRecurring ? "&r=1" : ""}&s={CHECKOUT_SESSION_ID}${memBack ? "&back=" + encodeURIComponent(memBack) : ""}`
      : `${frontendUrl}${returnPath}?donated=true${isRecurring ? "&r=1" : ""}${require("./returnFacts").returnFacts(amountCents, isRecurring ? (frequency === "annual" ? "annual" : "monthly") : "once")}&s={CHECKOUT_SESSION_ID}`,   // HONEST-9 item 1: the confirmation finds its gift
    cancel_url: `${frontendUrl}${returnPath}`,
    ...(isRecurring
      ? { subscription_data: { metadata } }
      : {
          payment_intent_data: {
            receipt_email: email,
            metadata,
            ...CHECKOUT_ID.paymentIntent,   // TRUTH-3: a card takes a suffix after the account's prefix
            // ── GIVE-2 §4 — "REMEMBER ME" ────────────────────────────────
            // Saves the payment method on a customer on THE ORG'S OWN Stripe
            // account, so the same donor can give again in one tap from an
            // email sign-in link. Steward never sees a card number: what it
            // stores is Stripe's id for the method, its brand and its last
            // four digits, which is what a person needs to recognise their own
            // card and is not enough to charge it anywhere else.
            //
            // OFF unless the donor ticked the box. A saved card nobody asked
            // to save is the single worst thing a donation form can do.
            ...(rememberMe ? { setup_future_usage: "off_session" } : {}),
          },
          // A customer is created only when there is something to attach to
          // it. Stripe will not accept `setup_future_usage` without one, and it
          // will not accept `customer` and `customer_email` together — so a
          // donor Steward already has a customer for gets that customer, and a
          // donor it does not gets a new one.
          ...(rememberMe && rememberCustomerId ? { customer: rememberCustomerId } : {}),
          ...(rememberMe && !rememberCustomerId ? { customer_creation: "always" } : {}),
        }
    ),
  };

  // FIX-20 Part 1: ONE OPEN CHECKOUT PER AUCTION ITEM. Two taps on Pay (two
  // tabs, two devices) used to open two live Stripe checkouts for one item,
  // and both could be paid. Under a per-item lock, a new checkout first
  // re-reads the item: paid is refused; an earlier checkout that is already
  // complete is refused (its payment is on its way to the webhook); an earlier
  // one still open is expired in Stripe so it can no longer take a card. The
  // webhook's claim is the backstop for anything that slips past this.
  // SAFE-3 item 1: the started gift is recorded BEFORE Stripe is asked, so "Started, not finished"
  // counts a donor whose gift Stripe refuses. A gift only (an auction payment, a ticket or a
  // membership is a purchase). The three-step form's token ties it to its email step's row.
  const startId = !auctionWin && !eventLevel && !memLevel
    ? await recordGiftStart(org.id, {
        token: req.body.startToken, givingPageId: givingPageId || null,
        formName: pageTitle || (eventGift ? eventGift.name || "Event page" : "Giving page"), formPath: returnPath,
        amount: amountCents / 100, frequency, email, firstName, lastName,
        picked: { amount: baseCents / 100, fundId, coverFee: feesCovered },
      }).catch(e => { console.error("[gift-starts] could not record:", e.message); return null; })
    : null;
  if (startId) metadata.gift_start_id = startId;   // FIX-289: Stripe's messages say which record they are about (startOf.js)
  // Stripe has said it can't take a gift for this account (SAFE-2's charges_enabled, or a refusal in
  // the last day): the donor reads why in a sentence, and Stripe is not asked again (stripeRefusal.js).
  if (!orgTakesGifts(org)) return SR.answerRefusal({ run, query, res, orgId: org.id, eventHoldId });
  let session;
  try {
  if (auctionWin) {
    const itemId = auctionWin.item.id, acct = { stripeAccount: org.stripe_account_id };
    const ALL_IN_TIME = work => require("../orgs/oneTurn").within(25000, work);   // FIX-247: up to four questions, with the item held
    const got = await withAdvisoryLock(`auction-checkout:${itemId}`, () => ALL_IN_TIME(async () => {
      const [cur] = await query(`SELECT i.paid_payment_id, i.paid_gift_id, i.checkout_session_id, ${require("../core/itemPaid").PAID_SQL("i")} AS paid FROM auction_items i WHERE i.id=? AND i.org_id=?`, [itemId, org.id]);
      if (!cur || cur.paid_payment_id || cur.paid) return { refused: "This item has already been paid for." };
      if (cur.checkout_session_id) {
        try {
          // FIX-231: closes the earlier page if it is open. One a bank refused, or an earlier winner's, doesn't stand in the way.
          const now = await require("../core/itemPaid").cardPage(stripe, { sessionId: cur.checkout_session_id, account: org.stripe_account_id, bidId: auctionWin.item.bid_id });
          if (now === "paid") return { refused: "A payment for this item is already going through. If it does not show as paid in a few minutes, ask the organization." };
          if (now === "clearing") return { refused: "Your bank payment for this item is on its way. It can take a few days to clear, so there is nothing more to do." };
        } catch (e) {
          console.error(`[auction] could not close the earlier checkout for ${itemId}:`, e.message);
          return { refused: "We could not check on an earlier payment for this item. Try again in a minute." };
        }
      }
      await require("../db/query").lockKept();   // FIX-197: never two open checkouts for one item
      const s = await stripe.checkout.sessions.create(sessionParams, acct);
      // FIX-205: the new page goes on the item only if the item is as it was read. If another one got there first, this one closes.
      const kept = await run(`UPDATE auction_items SET checkout_session_id=? WHERE id=? AND org_id=? AND checkout_session_id IS NOT DISTINCT FROM ?::text AND paid_payment_id IS NULL AND paid_gift_id IS NOT DISTINCT FROM ?::text`,
        [s.id, itemId, org.id, cur.checkout_session_id, cur.paid_gift_id]);
      if (!kept.changes) {
        await stripe.checkout.sessions.expire(s.id, {}, acct).catch(e => console.error(`[auction] could not close the second checkout for ${itemId}:`, e.message));   // nobody was sent to it
        return { refused: "A payment page for this item was just opened somewhere else. Finish it there, or try again in a minute." };
      }
      return { session: s };
    }));
    if (got.refused) return res.status(409).json({ error: got.refused });
    session = got.session;
  } else {
    session = await stripe.checkout.sessions.create(sessionParams, {
      stripeAccount: org.stripe_account_id,
    });
  }
  } catch (e) {   // SAFE-3 item 1: Stripe refusing is never a 500 (stripeRefusal.js answerRefusal)
    if (!SR.fromStripe(e)) throw e;
    return SR.answerRefusal({ run, query, res, orgId: org.id, eventHoldId, error: e });
  }
  await SR.clearRefusal(run, org.id).catch(() => {});   // a checkout opened: Stripe's last refusal no longer stands
  if (eventHoldId) await run(`UPDATE event_seat_holds SET stripe_session_id=? WHERE id=?`, [session.id, eventHoldId]).catch(() => {});
  // PARITY-4 Part 2 · the started gift (recorded above) gets its checkout, the key the webhook finds it by.
  // FIX-289: with a new payment page open, the gift isn't "payment page closed" any more.
  if (startId) await run(`UPDATE gift_starts SET checkout_session_id=?, expired_at=NULL WHERE id=? AND org_id=?`, [session.id, startId, org.id]).catch(e => console.error("[gift-starts] could not link:", e.message));
  res.json({ url: session.url });
};
let app = routers.r1;
app.post("/donate/:orgSlug", donateLimiter, wrap(donateHandler));
require("./confirmation").mount(app, { query, wrap, donateLimiter, stripe });   // HONEST-9 item 1: amount, org and reference
require("./cardChange").mount(app, { wrap, donateLimiter, stripe });   // FIX-235: how a gift stands after a card change

// ═══════════════════════════════════════════════════════════════════════════
//  PARITY-4 Part 2 · GIFTS STARTED BUT NOT FINISHED
// ═══════════════════════════════════════════════════════════════════════════
// Steward's own forms only (a connected platform's checkout is not ours to
// see). A row is written when the three-step form passes its email step and
// when a Checkout session is made; the session expiring marks it. It is NOT
// FINISHED while no gift by the same email has landed since it started, it is
// past an hour or its session expired, and nobody set it aside. Finished is
// read from the gifts every time, so any path that records the gift closes it.
// A note to the donor is a DRAFT a person edits and sends: once per person per
// form, and never to someone who gave since.
const START_TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// FIX-289: what they picked, before any card fee, so the note's link opens the form at it. One try's picks, never half of two.
const pickedVals = ({ amount, fundId, coverFee } = {}) => {
  const cents = toCents(amount);
  return cents > 0 && cents < 1000000000 ? [cents / 100, String(fundId || "").slice(0, 80) || null, coverFee == null ? null : !!coverFee] : [null, null, null];
};
const keepPick = c => `${c}=CASE WHEN EXCLUDED.picked_amount IS NULL THEN gift_starts.${c} ELSE EXCLUDED.${c} END`;
async function recordGiftStart(orgId, f) {
  const email = String(f.email || "").trim().slice(0, 254);
  if (!EMAIL_RE.test(email)) return null;
  const amount = Number(f.amount);
  const vals = [f.sessionId || null, f.givingPageId || null, String(f.formName || "").slice(0, 160) || null, String(f.formPath || "").slice(0, 300) || null,
    Number.isFinite(amount) && amount > 0 && amount < 10000000 ? Math.round(amount * 100) / 100 : null,
    ["monthly", "annual", "once", "one-time"].includes(f.frequency) ? f.frequency : null,
    email, String(f.firstName || "").trim().slice(0, 80) || null, String(f.lastName || "").trim().slice(0, 80) || null,
    ...pickedVals(f.picked)];
  const token = START_TOKEN_RE.test(String(f.token || "")) ? String(f.token) : null;
  if (token) {
    const [row] = await query(
      `INSERT INTO gift_starts (id, org_id, start_token, checkout_session_id, giving_page_id, form_name, form_path, amount, frequency, email, first_name, last_name, picked_amount, picked_fund_id, picked_cover_fee, created_by, created_by_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'system:give-form','Giving form')
       ON CONFLICT (org_id, start_token) WHERE start_token IS NOT NULL DO UPDATE SET
         checkout_session_id=COALESCE(EXCLUDED.checkout_session_id, gift_starts.checkout_session_id),
         form_name=COALESCE(EXCLUDED.form_name, gift_starts.form_name), form_path=COALESCE(EXCLUDED.form_path, gift_starts.form_path),
         amount=COALESCE(EXCLUDED.amount, gift_starts.amount), frequency=COALESCE(EXCLUDED.frequency, gift_starts.frequency),
         email=EXCLUDED.email, first_name=COALESCE(EXCLUDED.first_name, gift_starts.first_name), last_name=COALESCE(EXCLUDED.last_name, gift_starts.last_name),
         ${["picked_amount", "picked_fund_id", "picked_cover_fee"].map(keepPick).join(", ")}
       RETURNING id`, [newId("gs"), orgId, token, ...vals]);
    return row ? row.id : null;
  }
  const id = newId("gs");
  await run(`INSERT INTO gift_starts (id, org_id, checkout_session_id, giving_page_id, form_name, form_path, amount, frequency, email, first_name, last_name, picked_amount, picked_fund_id, picked_cover_fee, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'system:give-form','Giving form')`, [id, orgId, ...vals]);
  return id;
}

// The three-step form's email step. Public, rate-limited, and it writes one
// row keyed by the page's own token, so pressing Continue twice is one row.
app.post("/give/:orgSlug/started", donateLimiter, wrap(async (req, res) => {
  const [org] = await query("SELECT id FROM orgs WHERE org_slug=? LIMIT 1", [String(req.params.orgSlug || "")]);
  if (!org) return res.status(404).json({ error: "Not found" });
  const b = req.body || {};
  if (!START_TOKEN_RE.test(String(b.startToken || "")) || !EMAIL_RE.test(String(b.email || "").trim())) return res.status(400).json({ error: "bad_request" });
  let formName = "Giving page", formPath = `/give/${req.params.orgSlug}`, pageId = null;
  if (b.givingPageId) {
    const [pg] = await query(`SELECT id, slug, title FROM giving_pages WHERE id=? AND org_id=? AND status='active' AND ${VP.GIVE_KIND_SQL()}`, [String(b.givingPageId), org.id]);
    if (!pg) return res.status(400).json({ error: "bad_request" });
    pageId = pg.id; formName = pg.title || formName; formPath = `/give/${req.params.orgSlug}/${pg.slug}`;
  }
  await recordGiftStart(org.id, { token: b.startToken, givingPageId: pageId, formName, formPath,
    amount: b.amount, frequency: b.frequency, email: b.email, firstName: b.firstName, lastName: b.lastName,
    picked: { amount: b.amount, fundId: b.fundId } });
  res.status(201).json({ ok: true });
}));

// ── The staff side ─────────────────────────────────────────────────────────
const GS = () => require("../figures");
// JOURNEYS-5: an unfinished gift becomes a step on the person's Thread after a day (hourly sweep).
const GSS = require("./giftStartSteps");
app.post("/gift-starts/sweep", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.json(await GSS.sweep(req.user.orgId));
}));
async function giftStartRow(orgId, id) {
  const [r] = await query(
    `SELECT s.*, ${SF.formNameSql("s")} AS form_name, ${GS().giftStartFinishedSql("s")} AS finished_gift_id, (${GS().giftStartOpenSql("s")}) AS is_open
       FROM gift_starts s WHERE s.id=? AND s.org_id=?`, [id, orgId]);
  return r || null;
}
async function alreadyNoted(orgId, r) {
  const [n] = await query(
    `SELECT n.id FROM gift_starts n JOIN gift_starts s ON s.org_id = n.org_id AND s.id=?
      WHERE n.org_id=? AND LOWER(n.email)=LOWER(s.email) AND ${SF.formKeySql("n")} = ${SF.formKeySql("s")} AND n.note_sent_at IS NOT NULL LIMIT 1`,
    [r.id, orgId]);
  return !!n;
}
async function giftStartDraft(req, r) {
  const orgId = req.user.orgId;
  const [org] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const orgName = await donorFacingOrgName(orgId, org ? org.name : "");
  const [me] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
  const signer = String((me && me.name) || "").trim();
  const first = String(r.first_name || "").trim();
  const path = await require("./finishLink").finishLink(orgId, r);   // FIX-289: worked out now, never what was saved
  const link = path ? `${publicAppUrl()}${path}` : null;
  const amount = r.amount ? ` of $${Number(r.amount).toLocaleString("en-US", { minimumFractionDigits: Number(r.amount) % 1 ? 2 : 0, maximumFractionDigits: 2 })}` : "";
  return {
    to: r.email,
    subject: `Your gift to ${orgName}`,
    body: `${first ? `Hi ${first},` : "Hello,"}\n\nIt looks like your gift${amount} to ${orgName} didn't go through.${link ? ` Here's the link if you'd like to finish:\n${link}` : ""}\n\nIf you meant to stop, that's completely fine, and you won't hear about it again.\n\nThank you,\n${signer && !signer.includes("@") ? signer.split(" ")[0] : orgName}\n${orgName}`,
    link,
  };
}

const LISTED = 300;   // the open ones the list draws; past it the screen says how many there are
app.get("/gift-starts", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  // FIX-70 item 6: one window for the total, the count, the Thread's step and these rows (unfinishedGifts), so the dollars
  // above the list are the list's. The header said "this month" over sixty days of rows.
  const open = await require("../numbers/screenTotals").unfinishedGifts(orgId, orgToday(await orgTz(orgId)));   // ORG_TZ_SEAM_OK
  const COLS = `s.id, ${SF.formNameSql("s")} AS form_name, s.form_path, s.giving_page_id, s.amount, s.frequency, s.email, s.first_name, s.last_name,
            s.started_at, s.expired_at, s.dismissed_at, s.note_sent_at, s.note_sent_by_name,
            (SELECT d.id FROM donors d WHERE d.org_id=s.org_id AND LOWER(d.email)=LOWER(s.email) AND d.deleted_at IS NULL ORDER BY d.created_at LIMIT 1) AS donor_id,
            EXISTS (SELECT 1 FROM gift_starts o WHERE o.org_id=s.org_id AND LOWER(o.email)=LOWER(s.email)
                      AND ${SF.formKeySql("o")} = ${SF.formKeySql("s")} AND o.note_sent_at IS NOT NULL) AS noted`;
  const IN_WINDOW = GS().inOrgDays("s.started_at", "s", "?", "?");
  // Asked for separately, each newest first: 300 finished ones can't push an open one off the list.
  const [waiting, done] = await Promise.all([
    query(`SELECT ${COLS}, NULL::text AS finished_gift_id FROM gift_starts s
            WHERE s.org_id=? AND ${IN_WINDOW} AND ${GS().giftStartOpenSql("s")} ORDER BY s.started_at DESC, s.id LIMIT ${LISTED}`, [orgId, open.from, open.to]),
    query(`SELECT * FROM (SELECT ${COLS}, ${GS().giftStartFinishedSql("s")} AS finished_gift_id FROM gift_starts s
            WHERE s.org_id=? AND ${IN_WINDOW}) f WHERE f.finished_gift_id IS NOT NULL ORDER BY f.started_at DESC, f.id LIMIT 50`, [orgId, open.from, open.to]),
  ]);
  const rows = [...waiting, ...done];
  const out = rows.map(r => ({
    id: r.id, form: r.form_name || "Giving page", amount: r.amount == null ? null : Number(r.amount), frequency: r.frequency,
    email: r.email, name: [r.first_name, r.last_name].filter(Boolean).join(" ") || null, donorId: r.donor_id,
    startedAt: r.started_at, expired: !!r.expired_at,
    status: r.finished_gift_id ? "finished" : "open", giftId: r.finished_gift_id || null,
    noteSentAt: r.note_sent_at, noteSentBy: r.note_sent_by_name, noted: !!r.noted,
  }));
  res.json({
    open: { ...open, listed: waiting.length },
    rows: out,
    connectedNote: "Only Steward's own giving forms are counted. A gift started on a connected platform (PayPal, Givebutter and the others) is not seen here.",
  });
}));

app.get("/gift-starts/:id/draft", requireAuth, wrap(async (req, res) => {
  const r = await giftStartRow(req.user.orgId, req.params.id);
  if (!r) return res.status(404).json({ error: "Not found" });
  const draft = await giftStartDraft(req, r);
  const why = r.finished_gift_id ? "They have given since, so there is nothing to send."
    : await alreadyNoted(req.user.orgId, r) ? "A note about this form already went to this person, and Steward sends one at most."
    : !r.is_open ? "This one is not waiting on anybody."
    : (await unfinishedRefusal(query, req.user.orgId, r.email, r.donor_id) || {}).sentence || null;   // FIX-159: every mark, before anybody types
  res.json({ ...draft, refused: why });
}));

app.post("/gift-starts/:id/send", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const r = await giftStartRow(orgId, req.params.id);
  if (!r) return res.status(404).json({ error: "Not found" });
  if (r.finished_gift_id) return res.status(409).json({ error: "gave_since", sentence: "They have given since, so nothing was sent." });
  if (!r.is_open) return res.status(409).json({ error: "not_open", sentence: "This one is not waiting on anybody, so nothing was sent." });
  if (await alreadyNoted(orgId, r)) return res.status(409).json({ error: "already_noted", sentence: "A note about this form already went to this person. Steward sends one at most." });
  const subject = String(req.body?.subject || "").trim().slice(0, 200);
  const body = String(req.body?.body || "").trim().slice(0, 5000);
  if (!subject || !body) return res.status(400).json({ error: "Write a subject and a message first." });
  const no = await unfinishedRefusal(query, orgId, r.email, r.donor_id);   // FIX-159: the draft route's own answer, whatever was typed
  if (no) return res.status(409).json({ error: "mail_refused", reason: no.reason, sentence: no.sentence });
  const decision = await donorMailDecision("gift_unfinished", r.email, orgId, { asks: true });
  if (!decision.send) return res.status(409).json({ error: "mail_refused", reason: decision.reason,
    sentence: decision.reason === "demo_org" || (decision.reason === "org_emails_disabled" && require("../orgs/orgKind").isDemoOrg((await query("SELECT org_kind FROM orgs WHERE id=?", [orgId]))[0]))
      ? "This is a demonstration organization, so Steward emails nobody. On a real account this note would go to them now."
      : decision.reason === "org_emails_disabled" ? "Email is turned off for your organization, so nothing was sent. An admin can turn it on in Settings."
      : decision.reason === "not_onboarded" ? "Nothing was sent. Email turns on once your donor file is in."
      : "Nothing was sent: Steward will not email this address." });
  // Claim it before sending, so two presses cannot send two notes.
  const me = actor(req);
  const claimed = await run(`UPDATE gift_starts SET note_sent_at=NOW(), note_sent_by=?, note_sent_by_name=? WHERE id=? AND org_id=? AND note_sent_at IS NULL`, [me.id, me.name, r.id, orgId]);
  if (!claimed.changes) return res.status(409).json({ error: "already_noted", sentence: "A note about this form already went to this person." });
  if (process.env.RESEND_API_KEY) {
    const html = `<p>${escapeHtml(body).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}">${u}</a>`).replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br>")}</p>`
      + await require("../../routes/email").unsubscribeEmailFooterHtml(r.email, orgId, "campaign");
    try {
      const from = await donorSendOpts(orgId, r.email, "campaign");
      // SEND-GATE-1: she wrote it and pressed Send; that press is the confirm for this one note.
      const confirm = await require("../mail/sendGate").recordStaffConfirm({ orgId, to: r.email, what: subject, by: me, about: `gift-start:${r.id}` });
      const { error } = await resend.emails.send({ ...from, to: r.email, subject, html, _stewardConfirm: confirm,
        _stewardKind: "gift_unfinished", _stewardDonorId: r.donor_id || null });   // SEND-GATE-2: named for what it is
      if (error) throw Object.assign(new Error(error.message), error);   // FIX-190: whole, so a refusal is told from no answer
    } catch (e) {
      await run("UPDATE gift_starts SET note_sent_at=NULL, note_sent_by=NULL, note_sent_by_name=NULL WHERE id=? AND org_id=?", [r.id, orgId]);
      if (require("../core/oneSend").isOnce(e)) throw e;   // FIX-308: its own sentence
      return res.status(502).json({ error: "send_failed", sentence: require("../core/whyNotSent").notSentSentence("The note", { error: e }) });
    }
  }
  const [donor] = await query("SELECT id FROM donors WHERE org_id=? AND LOWER(email)=LOWER(?) AND deleted_at IS NULL ORDER BY created_at LIMIT 1", [orgId, r.email]);
  if (donor) {
    await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
      [newId("int"), orgId, donor.id, "email", `Email: ${subject} (their gift on ${r.form_name || "a giving form"} did not go through)`,
       String(orgToday(await orgTz(orgId))), me.id, me.name]);   // ORG_TZ_SEAM_OK
  }
  await require("./giftStartSteps").markSent(orgId, r.id, me);   // JOURNEYS-5: the Thread's step is done
  res.status(201).json({ sent: true });
}));

app.post("/gift-starts/:id/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await run("UPDATE gift_starts SET dismissed_at=NOW() WHERE id=? AND org_id=? AND dismissed_at IS NULL", [req.params.id, req.user.orgId]);
  if (!r.changes) return res.status(404).json({ error: "Not found" });
  await require("./giftStartSteps").markDismissed(req.user.orgId, req.params.id);   // JOURNEYS-5: and its Thread step
  res.json({ ok: true });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  EVENTS-2 · PAYING ON THE PUBLIC EVENT PAGE
// ═══════════════════════════════════════════════════════════════════════════
//
// It lives here, beside the donation checkout, because it IS the donation
// checkout: the same `donateHandler`, the same server-side pricing, the same
// Connect account, the same metadata, the same webhook. A ticket bought at
// /e/:slug and a ticket bought anywhere else are one code path, so there is no
// second place a price can be decided or a gift can be written.
//
// It is a PLAIN FORM POST that answers with a 303 to Stripe, so the page needs
// no JavaScript to take a card. The handler answers JSON; this shim turns its
// one success shape into a redirect and its failures into the event page's own
// words on the event page's own brand.
app.post("/e/:slug/checkout", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  // FIX-7 Part 2 — the same refusal as publicEvent(): an address claimed by two
  // organisations names neither, and never the one the planner returned first.
  const evRows = await query(`SELECT e.*, o.org_slug FROM events e JOIN orgs o ON o.id=e.org_id
                             WHERE e.public_slug=? AND e.status <> 'cancelled' LIMIT 2`, [String(req.params.slug || "")]);
  const ev = evRows.length === 1 ? evRows[0] : null;
  if (!ev) return res.status(404).send("Not found");
  // The honeypot, the same field the registration form carries.
  if (String(req.body?.website || "").trim()) return res.redirect(303, `/e/${encodeURIComponent(ev.public_slug)}?thanks=1`);
  const name = String(req.body?.name || "").trim().slice(0, 200);
  const email = String(req.body?.email || "").trim().slice(0, 320);
  const parts = name.split(/\s+/);
  const back = msg => res.redirect(303, `/e/${encodeURIComponent(ev.public_slug)}?problem=${encodeURIComponent(String(msg).slice(0, 200))}`);
  const door = await ctx.eventPageOpen(ev);   // FIX-192: before Stripe is asked for anything
  if (door.closed) return back(door.words);
  if (!name || !email.includes("@")) return back("A name and an email, so they know who is coming and how to reach you.");
  // DONOR-2: a look's form names its ticket as q_<level id>; Classic's as levelId (server/events/ticketPick.js).
  const pick = require("../events/ticketPick").pickTicket(req.body);
  if (pick.error) return back(pick.error);
  // FIX-7 Part 2 — THE LEVEL MUST BELONG TO THE EVENT IN THE SLUG. donateHandler
  // scopes a ticket level to the ORG, which is the tenancy wall and holds; but
  // the page somebody is standing on names ONE event, and a level id from
  // another of the org's events would have been sold through it. Scoped here,
  // the same way POST /e/:slug/register and /e/:slug/waitlist already do it.
  const [lvl] = await query("SELECT id, kind, price FROM event_levels WHERE id=? AND event_id=? AND org_id=? AND retired_at IS NULL",
    [pick.levelId, ev.id, ev.org_id]);
  if (!lvl) return back("That option is no longer available.");
  // EVENTS-4: a free ticket has nothing to pay; it registers (307 keeps the form).
  if (require("../events/freeTickets").isFree(lvl)) return res.redirect(307, `/e/${encodeURIComponent(ev.public_slug)}/register`);

  const inner = {
    params: { orgSlug: ev.org_slug },
    body: {
      firstName: parts[0], lastName: parts.slice(1).join(" ") || parts[0], email,
      amount: "1", frequency: "once", coverFees: false,
      eventLevelId: pick.levelId,
      quantity: pick.quantity,
      guests: String(req.body?.guests || ""),
      dietary: String(req.body?.dietary || ""),
    },
  };
  let answered = false;
  const shim = {
    status(code) { this._code = code; return this; },
    json(payload) {
      if (answered) return;
      answered = true;
      if (payload && payload.url) return res.redirect(303, payload.url);
      return back(payload && payload.error ? payload.error : "That did not go through. Try again in a moment.");
    },
  };
  await donateHandler(inner, shim);
  if (!answered) back("That did not go through. Try again in a moment.");
}));

// PARITY-2 Part 3: GIVE FROM THE EVENT PAGE, for somebody who cannot come.
// The same donation checkout as everything else on this page: donateHandler,
// priced by the amount the donor typed, to the org's own connected account,
// recorded by the webhook through recordGift. The only thing this adds is
// WHICH EVENT, and that is read from the slug, never from the form.
app.post("/e/:slug/give", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const evRows = await query(`SELECT e.*, o.org_slug FROM events e JOIN orgs o ON o.id=e.org_id
                             WHERE e.public_slug=? AND e.status <> 'cancelled' LIMIT 2`, [String(req.params.slug || "")]);
  const ev = evRows.length === 1 ? evRows[0] : null;
  if (!ev) return res.status(404).send("Not found");
  if (String(req.body?.website || "").trim()) return res.redirect(303, `/e/${encodeURIComponent(ev.public_slug)}`);
  const name = String(req.body?.name || "").trim().slice(0, 200);
  const email = String(req.body?.email || "").trim().slice(0, 320);
  const parts = name.split(/\s+/);
  const back = msg => res.redirect(303, `/e/${encodeURIComponent(ev.public_slug)}?problem=${encodeURIComponent(String(msg).slice(0, 200))}`);
  const door = await ctx.eventPageOpen(ev);   // FIX-192: a gift on an event that has happened still goes through
  if (door.archived) return back(door.closedWords);
  if (!name || !email.includes("@")) return back("A name and an email, so your receipt reaches you.");
  const amount = String(req.body?.amount || "").trim();
  if (!(Number(amount) >= 1)) return back("An amount of at least one dollar.");
  const inner = {
    params: { orgSlug: ev.org_slug },
    eventGift: { id: ev.id, slug: ev.public_slug, campaignId: ev.campaign_id || "" },
    body: { firstName: parts[0], lastName: parts.slice(1).join(" ") || parts[0], email,
            amount, frequency: "once", coverFees: false },
  };
  let answered = false;
  const shim = {
    status(code) { this._code = code; return this; },
    json(payload) {
      if (answered) return;
      answered = true;
      if (payload && payload.url) return res.redirect(303, payload.url);
      return back(payload && payload.error ? payload.error : "That did not go through. Try again in a moment.");
    },
  };
  await donateHandler(inner, shim);
  if (!answered) back("That did not go through. Try again in a moment.");
}));

// PARITY-2 Part 4: A WINNER PAYS. The same shim as the event page: a plain
// form POST from the pay page, the same `donateHandler`, the same Connect
// account and webhook. The pay token is the only thing the page sends; the
// handler finds the item, the winning bid and the winner from it.
app.post("/auction/pay/:token", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const win = await AC.resolvePayToken(query, req.params.token);
  if (!win) return res.status(404).send("Not found");
  const [org] = await query(`SELECT org_slug FROM orgs WHERE id=?`, [win.orgId]);
  const back = (m) => res.redirect(303, `/auction/pay/${encodeURIComponent(req.params.token)}${m ? `?m=${m}` : ""}`);
  const inner = { params: { orgSlug: org.org_slug },
    body: { firstName: "Bidder", lastName: "Bidder", email: "winner@auction.invalid", amount: "1", frequency: "once",
            coverFees: false, auctionPayToken: String(req.params.token) } };
  let answered = false;
  const shim = {
    status() { return this; },
    json(payload) {
      if (answered) return;
      answered = true;
      if (payload && payload.url) return res.redirect(303, payload.url);
      console.error("[auction] pay checkout refused:", payload && payload.error);
      // FIX-20 Part 1: the refusals a winner can act on, said on the pay page.
      const why = String(payload && payload.error || "");
      return back(/already been paid/.test(why) ? "paid_already" : /already going through/.test(why) ? "pay_in_progress" : /few days to clear/.test(why) ? "pay_clearing"
        : /just opened somewhere else/.test(why) ? "pay_open_elsewhere" : /Try again in a minute/.test(why) ? "pay_try_again" : why === SR.UNREACHED ? "pay_unreached" : "");
    },
  };
  await donateHandler(inner, shim);
  if (!answered) back();
}));
}

module.exports = { routers, mount };
