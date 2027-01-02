// routes/email.js — the mail helpers: the donor-mail decision, the unsubscribe
// token and footer, the branded header, the from address, and the senders more
// than one product uses.
//
// FIX-1 split: these functions were moved here VERBATIM from server.js. Nothing
// in them changed. The Resend client itself stays in server.js, and every send
// below still goes through it (tests/mail-block pins that).
//
// server.js imports these functions where they used to be declared and binds
// what they read by calling mount() at the end of boot.
// Tests read this file through readSource("server.js") (scripts/lib/readSource.js).

const mailPolicy = require("../server/mail/mailPolicy");   // MAIL-1: the one mail policy
const mailRefusal = require("../server/mail/mailRefusal"); // FIX-48: refused, waiting or an outage
const { civilLocale } = require("../shared/numbers/orgTime"); // HARDEN-1: a stored date is its own day
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const MAIL_TYPES = require("../server/mail/mailTypes");   // TRUST-1: a campaign follows its type's rule
// FIX-46: what a reminder calls somebody (shared/greeting.js), loaded once.
let GREET = null;
const GREET_READY = import("../shared/greeting.js").then(m => { GREET = m; return m; });
const firstNamesOf = donor => (GREET ? GREET.firstNames(donor) : (donor.name ? donor.name.trim().split(/\s+/)[0] : ""));
const greetIn = (str, donor) => (GREET ? GREET.greetMerge(str || "", GREET.greetingName(donor)) : (str || ""));

// Bound by mount(), which server.js calls at the end of boot. Nothing below runs
// before then: server.js calls these functions only from request handlers and jobs.
let
  DONOR_ACCOUNTS_ENABLED, DONOR_MAIL_ADDR, PORTAL_DEFAULT_THEME, UNSUB_SECRET, buildCardUpdateUrl,
  crypto, displayNameCase, donorAudit, donorFacingOrgName, donorSendOpts, escHtmlWf, escapeHtml,
  foldEmail, givingAccountEntry, isBlockedAddress, orgMailGateCache, orgSendingIdentity,
  publicAppUrl, query, resend, resolveOrgBrandTheme, uuid;

function mount(ctx) {
  ({
    DONOR_ACCOUNTS_ENABLED, DONOR_MAIL_ADDR, PORTAL_DEFAULT_THEME, UNSUB_SECRET, buildCardUpdateUrl,
    crypto, displayNameCase, donorAudit, donorFacingOrgName, donorSendOpts, escHtmlWf, escapeHtml,
    foldEmail, givingAccountEntry, isBlockedAddress, orgMailGateCache, orgSendingIdentity,
    publicAppUrl, query, resend, resolveOrgBrandTheme, uuid,
  } = ctx);
}
// The emailed entry link: from=<slug> for the cosmetic theming, and — when the
// email address is verified-in-context (it received this very email) — the
// existing fragment prefill convention. Everything donor-identifying rides
// the URL FRAGMENT, never the query string (never sent to a server or in a
// Referer).
function givingAccountLink(slug, email) {
  return `${publicAppUrl()}/giving#signup&from=${slug}` + (email ? `&email=${encodeURIComponent(email)}` : "");
}
// BUILD-64 decision (Jonathan may overrule): the giving-account CTA STAYS in the
// org's transactional receipt — but quiet, below a divider, and in the ORG's
// palette, never Steward's emerald. So it reads as a service the org offers, not
// a Steward house ad. `linkColor` is the org's own primary (from the shared
// resolver); it falls back to the neutral portal default, never #0d5c3a.
function givingAccountEmailFooterHtml(slug, email, linkColor) {
  const color = linkColor || PORTAL_DEFAULT_THEME.primary;
  return `<p style="border-top:1px solid #e8e4db;margin-top:22px;padding-top:12px;color:#6b6560;font-size:12px;">
    See all your giving in one place, receipts, recurring gifts, and year-end totals across every organization you support:
    <a href="${givingAccountLink(slug, email)}" style="color:${color};">create your free giving account</a>.</p>`;
}

// YEAREND-1: what the email says, built in one place, so a statement's preview is the email itself.
async function receiptEmailParts(org, donor, snapshot) {
  const dfName = await donorFacingOrgName(org.id, org.name); // W-2 white-label
  const statement = snapshot.type === "year_end" ? require("../server/receipts/statementEmail") : null;
  // Subject names the artifact honestly (a year-end statement is not a
  // "donation receipt") and the cover carries the branded org header like
  // every other donor-facing email — both live-test findings, 2026-08-05.
  const subject = statement ? statement.subject(snapshot, dfName) : `Your donation receipt from ${dfName}`;
  // BUILD-49 entry point (a)+(b): one quiet footer line on the receipt and
  // year-end cover emails, only for listed orgs. BUILD-64: the CTA link is in
  // the org's own palette, never Steward emerald.
  const entry = await givingAccountEntry(org);
  const brand = await resolveOrgBrandTheme(org.id).catch(() => null);
  const html = await brandEmailHeaderHtml(org.id)
    + `<p>${escapeHtml((await import("../shared/greeting.js")).greetingLine(donor, { word: "Hi" }))}</p>
      ` + (statement ? statement.body(snapshot, dfName, v => escapeHtml(String(v))) : `<p>Thank you for your generous gift to <strong>${escapeHtml(dfName)}</strong>. Your official tax receipt is attached.</p>`
    // BUILD-54 §2 — the campaign's own org-authored copy (frozen in the
    // snapshot at issue time); absent when the campaign has no content.
    + (snapshot.campaignNote ? `<p>Your gift supports <strong>${escapeHtml(snapshot.campaignNote.name)}</strong>. ${escapeHtml(snapshot.campaignNote.description)}</p>` : "")
    + `<p style="color:#6b6560;font-size:13px">Receipt #${escapeHtml(snapshot.receiptNumber)}</p>`)
    + (entry ? givingAccountEmailFooterHtml(entry.slug, donor.email, brand && brand.band) : "");
  return { subject, html };
}

// SEND-GATE-1: `extra` carries a staff confirm (`_stewardConfirm`) when a
// person pressed Send or Resend for this receipt.
// FIX-190: `told.unsure` when the mail service was asked and never confirmed it: it may have gone, which is not "it didn't".
async function sendReceiptEmail(org, donor, snapshot, pdfBuffer, filename, extra = {}, told = {}) {
  if (!process.env.RESEND_API_KEY) return false;
  let asked = false;
  try {
    // BUILD-88c C.1 — the org's own identity when their domain is verified,
    // and a Reply-To that reaches a human when it is not. A donor answering a
    // receipt was writing to `noreply@` and the answer went nowhere.
    const ident = await orgSendingIdentity(org.id);
    const from = ident.from;
    const { subject, html } = await receiptEmailParts(org, donor, snapshot);
    // Transactional (not a campaign/sequence send) — deliberately no
    // unsubscribe link/List-Unsubscribe headers, but still skips suppressed
    // addresses (below, before this is ever called) to protect the shared
    // stewardapp.dev sending domain's reputation.
    asked = true;
    const { error } = await resend.emails.send({
      from, ...(ident.replyTo ? { replyTo: ident.replyTo } : {}),
      to: donor.email, subject, html,
      attachments: [{ filename, content: pdfBuffer }],
      // SEND-GATE-1: tagged, so the org switch and the person's automatic-email
      // switch are asked at the client like every other donor send.
      _stewardOrgId: org.id, _stewardKind: snapshot.type === "year_end" ? "year_end" : "receipt", _stewardDonorId: donor.id || null,
      _stewardWhat: snapshot.type === "year_end" ? `Year-end statement for ${snapshot.taxYear}`
        : snapshot.nonCash ? `Receipt for donated property${snapshot.giftDate ? " received " + snapshot.giftDate : ""}`   // RECEIPTS-1: no value stated
        : `Receipt for $${Number(snapshot.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}${snapshot.giftDate ? " on " + snapshot.giftDate : ""}`,
      ...extra,
    });
    if (error) { console.error("[receipts] email send failed:", error.message || JSON.stringify(error)); told.error = error; told.unsure = mailRefusal.mayHaveGone(error); return false; }
    return true;
  } catch (err) {
    console.error("[receipts] email send threw:", err.message);
    told.unsure = asked && mailRefusal.mayHaveGone(err);
    told.error = told.unsure ? err : { name: "not_asked", message: err.message, notAsked: true };
    return false;
  }
}

function signUnsubscribeToken(email, orgId, source) {
  const payload = Buffer.from(JSON.stringify({
    email: String(email).toLowerCase(),
    orgId: orgId || null,
    source: source === "sequence" ? "sequence" : "campaign",
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", UNSUB_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function buildUnsubscribeUrl(email, orgId, source) {
  // The canonical domain, NOT the raw API host: /unsubscribe is proxied to
  // this server by the vercel.json rewrite, so the link a donor sees (and
  // hovers) is stewardapp.dev. Same rule as every other email link.
  return `${publicAppUrl()}/unsubscribe?token=${signUnsubscribeToken(email, orgId, source)}`;
}

// FIX-34 · THE MORNING EMAIL'S OWN UNSUBSCRIBE LINE. A staff member's token
// carries her user id and kind "morning_brief"; the same /unsubscribe page
// renders on GET (and HEAD) and changes nothing, and its one POST turns off
// the morning email's two settings (Settings > Account, notify_daily_tasks and
// notify_thread_nudge). It never touches the donor suppression list.
// STAFF-MAIL-2: `kind` "weekly" is the weekly email's own link, which turns
// off only notify_weekly.
function staffUnsubscribeUrl(user, orgId, kind = "morning_brief") {
  const payload = Buffer.from(JSON.stringify({
    email: String(user.email || "").toLowerCase(), orgId: orgId || null, staff: kind === "weekly" ? "weekly" : "morning_brief", userId: user.id,
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", UNSUB_SECRET).update(payload).digest("base64url");
  return `${publicAppUrl()}/unsubscribe?token=${payload}.${sig}`;
}

async function unsubscribeEmailFooterHtml(email, orgId, source) {
  const url = buildUnsubscribeUrl(email, orgId, source);
  let addressLine = "";
  const orgRows = await query("SELECT name, legal_name, receipt_address FROM orgs WHERE id = ?", [orgId]);
  const org = orgRows[0];
  if (org?.receipt_address) {
    const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const address = esc(org.receipt_address).replace(/\r?\n+/g, ", ");
    addressLine = `<div style="margin-bottom:6px;">${esc(org.legal_name || org.name || "")} · ${address}</div>`;
  }
  return `<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e0d5;font-family:'DM Sans',Helvetica,Arial,sans-serif;font-size:12px;color:#6b6560;">
    ${addressLine}<a href="${url}" style="color:#6b6560;text-decoration:underline;">Unsubscribe</a> from these emails.
  </div>`;
}

async function donorFromAddress(orgId) {
  return (await orgSendingIdentity(orgId)).from;
}

// Branded email header band (BUILD-13 Part 2, rewired in BUILD-64) — the org's
// logo + white-label name on its OWN primary color (from the shared resolver
// above), above the message body. Tasteful: one slim band, still inside
// Steward's typographic frame. Falls back to a plain org-name band (the
// designed-neutral portal default) when no theme is set, and to nothing if the
// org can't be resolved. async (a DB lookup) — every caller awaits.
// TYPE-1: `staff` is for Steward's own mail to a team member, set in Jost; a donor's keeps its type.
async function brandEmailHeaderHtml(orgId, { staff = false } = {}) {
  const theme = await resolveOrgBrandTheme(orgId).catch(() => null);
  if (!theme) return "";
  // FIX-2 F — the name also lands inside alt="…", so quotes are escaped too
  // (an org called Smith "Friends" broke out of the attribute before); the
  // logo URL is escaped the same way, since it sits inside src="…".
  const esc = s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const name = esc(theme.displayName);
  const src = esc(theme.logoDataUri || theme.logoAbsUrl);
  const logo = src
    ? `<img src="${src}" alt="${name}" height="34" style="height:34px;max-width:150px;vertical-align:middle;border:0;display:inline-block;margin-right:10px;" />`
    : "";
  return `<div style="background:${theme.band};padding:16px 22px;border-radius:12px 12px 0 0;font-family:${staff ? "'Jost'" : "'DM Sans'"},Helvetica,Arial,sans-serif;">
    <span style="display:inline-block;vertical-align:middle;">${logo}</span><span style="color:${theme.bandFg};font-size:17px;font-weight:700;vertical-align:middle;">${name}</span>
  </div>`;
}

// List-Unsubscribe headers (RFC 8058) so Gmail/Outlook render a native
// one-click unsubscribe button. The mailto: address isn't monitored/processed —
// it's included only to satisfy the two-part format some older clients expect;
// modern one-click support (Gmail/Outlook) relies on the https: URL + POST below.
// BUILD-88c C.1 — the mailto half of this header carries a DOMAIN, and on a
// verified org it must be theirs: it is one of the four things an inbox will
// show a curious recipient. `identity` is `orgSendingIdentity`'s result; with
// none (a legacy caller) the shared address stands, which is today's behaviour.
function unsubscribeHeaders(email, orgId, source, identity = null) {
  const url = buildUnsubscribeUrl(email, orgId, source);
  const mailto = identity && identity.verified ? `unsubscribe@${identity.domain}` : "unsubscribe@stewardapp.dev";
  return {
    "List-Unsubscribe": `<mailto:${mailto}>, <${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

// Returns the suppression reason ('unsubscribed'|'bounced'|'complained') if this
// address is suppressed for this org — either a global row (org_id IS NULL,
// from a bounce/complaint) or an org-scoped row (that org's own unsubscribe).
async function getSuppressionReason(email, orgId) {
  if (!email) return null;
  return (await suppressionReasonsFor([email], orgId)).get(String(email).toLowerCase()) || null;
}

// FIX-26: the same read for many addresses in one query: lower(email) -> one
// reason. FLOWS-7: by a stated priority, not by which row is newest: a bounce,
// then a complaint, then the most recent other reason (an unsubscribe). An
// address that both bounced and unsubscribed is "bounced" on every screen, and
// a receipt is never sent to it because its unsubscribe happened to be newer. The single-address probe above is this with one address,
// so there is still one reading of the suppression list.
async function suppressionReasonsFor(emails, orgId) {
  const list = [...new Set((emails || []).filter(Boolean).map(e => String(e).toLowerCase()))];
  const out = new Map();
  if (!list.length) return out;
  const rows = await query(
    `SELECT DISTINCT ON (LOWER(email)) LOWER(email) AS e, reason FROM email_suppressions
     WHERE LOWER(email) = ANY(?::text[]) AND (org_id IS NULL OR org_id = ?)
     ORDER BY LOWER(email), CASE reason WHEN 'bounced' THEN 0 WHEN 'complained' THEN 1 ELSE 2 END, created_at DESC`,
    [list, orgId || null]
  );
  for (const r of rows) out.set(r.e, r.reason);
  return out;
}

const DONOR_MAIL_POLICY = {
  campaign:           "marketing",
  sequence:           "marketing",
  workflow:           "marketing",      // org-authored thank-you / re-engage recipes
  milestone:          "marketing",      // staff-reviewed milestone drafts
  pledge_reminder:    "marketing",      // a reminder to give is solicitation
  dunning:            "transactional",  // failed-card recovery (W-4's instance)
  recovered_thankyou: "transactional",  // "your card worked" confirmation
  receipt:            "transactional",  // legal acknowledgment of a gift
  year_end:           "transactional",  // year-end giving statement
  recurring_change:   "transactional",  // changes to a recurring gift somebody already has
  card_expiring:      "transactional",  // "your card expires soon" — the pre-failure half of dunning
  // FIX-14 Part 4 — VOLUNTEER MAIL. A volunteer is a row in donors (one
  // person record), so the per-person facts apply to them exactly as to a
  // donor: deceased, bounced/complained, email_unreachable and is_sample all
  // refuse, above the block list, org switch and demo refusal. Service mail
  // about a shift she signed up for, or a link somebody asked for, so the
  // marketing opt-out does not silence it. Shift reminders are an automatic
  // send (org opt-in, off by default): Jonathan confirmed it on 2026-10-02.
  volunteer_reminder: "transactional",  // "Tomorrow: <shift>", the day before, once each
  volunteer_link:     "transactional",  // a staff member sends a volunteer their own page link
  express_link:       "transactional",  // GIVE-2 §4 — the sign-in link a donor asked for, seconds ago
  your_page_link:     "transactional",  // FIX-199: the link to their own page, asked for by them or sent by a person on staff
  // FIX-20 Parts 5 and 6, by Jonathan's brief. A winner's pay link is sent by
  // a person pressing Send; a bidder's sign-in link is one they asked for.
  auction_winner:     "transactional",  // the pay link for an item they won
  auction_signin:     "transactional",  // the sign-in link a bidder asked for, seconds ago
  // PARITY-4 Part 2, the note that a gift did not go through, with its link.
  // A person edits and sends it; it asks for a gift, so the opt-out stops it.
  gift_unfinished:    "marketing",
  // FIX-159 item 4: a person presses Send on both, and both ask for money not yet given, so every mark stops them.
  reconnect:          "marketing",      // "Reconnect your monthly gift", to somebody whose card did not move with them
  recurring_proposal: "marketing",      // a new recurring gift, or one that takes more in a year
};
// ── INCIDENT 2026-09-22 — ONE ORG-LEVEL GATE, READ BY EVERY SEAM ──────────
// Three different kinds of mail escaped that night — a donor reminder, a
// founder drip and a staff digest — and they escaped through three different
// functions. Any fix that lived in one of them would have left the other two
// open, which is exactly how the night happened in the first place.
//
// So the org-level answer is asked HERE, once, and every seam calls it:
// donorMailDecision (all donor mail), runDigestsForOrg (Week in Review and
// the monthly officer report) and sendOnboardingSequence (the founder drip).
//
// Fails CLOSED. If the org row cannot be read, nothing is sent — the opposite
// of the convention elsewhere in this file, and deliberate: every other
// fail-open default in the mail path is about not losing a real message to a
// real person, and this gate exists precisely because the recipients may not
// be real people at all.
// A campaign send asks this ONCE PER RECIPIENT, so on a 5,000-donor appeal an
// uncached gate is 5,000 extra round trips bolted onto the send loop. That is
// not theoretical: adding this check slowed the bulk path enough to expose a
// latent race in build94-bulk on the first CI run after it landed.
//
// Five seconds, because the thing being cached is a KILL SWITCH. Long enough
// that a bulk send pays for one query instead of thousands; short enough that
// "I turned this org off" is true almost immediately — and the switch route
// drops the entry outright, so an operator flip is instant rather than
// eventually-consistent.
const ORG_MAIL_GATE_TTL_MS = 5000;

// MAIL-1: the answer is now mailPolicy.js's, per family of mail. Every caller
// that passes no category is asking about staff or donor mail, which is what
// each of them sends; the client proxy passes the family of the kind it holds.
async function orgMaySendEmail(orgId, category = mailPolicy.CATEGORY.DONOR, kind = null, to = undefined) {
  if (category === mailPolicy.CATEGORY.ONBOARDING || category === mailPolicy.CATEGORY.JONATHAN) {
    return mailPolicy.orgMailDecision(null, category);
  }
  if (!orgId) return { send: false, reason: "no_org" };
  let org;
  const hit = orgMailGateCache.get(orgId);
  if (hit && Date.now() - hit.at < ORG_MAIL_GATE_TTL_MS) org = hit.org;
  else {
    try {
      [org] = await query(
        "SELECT id, name, emails_enabled, staff_mail_enabled, billing_mail_enabled, onboarded_at, org_kind FROM orgs WHERE id = ?", [orgId]);
      org = org || null;
      orgMailGateCache.set(orgId, { at: Date.now(), org });
    } catch (err) {
      // NOT cached. A refusal caused by a database blip must not be remembered
      // for five seconds, and (more importantly) must not be remembered as an
      // ALLOW either. Every retry re-asks.
      console.error("[mail-gate] could not read org", orgId, err.message, ": refusing to send");
      return { send: false, reason: "org_gate_unreadable" };
    }
  }
  return mailPolicy.orgMailDecision(org, category, kind, to);
}

// ── FIX-7 Part 6.2 · WHAT WOULD HAVE BEEN SENT, AND TO WHOM ───────────────
// The demonstration organisation mails nobody, which is right and is not going
// to change. What was wrong was the SILENCE: on a demo, somebody pressed
// "Offer a place" or "Send their page link" and the screen either said "Sent"
// (untrue) or said nothing at all (unexplained). This returns the one sentence
// those screens now show. It is COPY. It performs no send, reads no mailbox,
// and returns null for every org that is not the demonstration one, so a real
// org's screens are byte-identical to what they were.
async function demoMailNote(orgId, { what, to }) {
  const gate = await orgMaySendEmail(orgId);
  if (gate.send || gate.reason !== "demo_org") return null;
  return `Nothing was sent: this is the demonstration organization. In a real organization, ${what} would have gone to ${to}.`;
}

// `pre` is only ever passed by donorMailDecisions below: the person's flags and
// suppression reason, already read for a whole list in two queries, so a
// campaign's count and its send are decided by these same lines. `personOnly`
// answers "would this PERSON get it" when the organisation itself is not
// sending (the demonstration org); the org gate is still read, and its refusal
// is reported separately by the caller, never hidden.
// PEOPLE-1 · DECEASED IS A PERSON, NOT AN ADDRESS. `pre.donorId` names the
// person the mail is addressed to: they are refused when THEY are deceased,
// whoever else shares the address. With no person on record (a sign-in link, an
// unfinished gift), the address is refused only when everyone at it is deceased.
// The other flags stay the address's (do not contact, unsubscribed, bounced).
//
// FIX-125 · `pre.asks` is true when this email asks for a gift (server/shared/askRule.js reads
// it). A person marked do not ask for money is then refused, `do_not_ask`, by address like the
// other marks. It comes before the campaign switch, so nobody marked is ever held and mailed
// later. `noAsk` rides on the answer either way: they are marked, and this email would be
// refused if it asked, so the editor can count them before she says whether it does.
//
// FIX-169 · DECIDED BY THE PERSON, NOT ONLY THE ADDRESS. The marks are read by address among people on file, so somebody in the
// Trash has none there, and every mark of theirs read as empty. With a `pre.donorId` the person is looked up first: in the Trash
// or nobody found, nothing goes; merged since, the kept person decides. These four still go to somebody in the Trash: they are
// about a payment just taken or a change to their own monthly gift, or a sign-in link they asked for seconds ago.
const GOES_FROM_TRASH = new Set(["receipt", "recurring_change", "express_link", "auction_signin"]);
async function donorMailDecision(kind, email, orgId, pre = null) {
  // MAIL-1: the onboarding sequence is off for good, for every org.
  if (mailPolicy.categoryOf(kind) === mailPolicy.CATEGORY.ONBOARDING) {
    console.log(`[mail-policy] refused ${kind}: the onboarding sequence is off for good (MAIL-1)`);
    return { send: false, reason: "onboarding_sequence_off" };
  }
  const cls = DONOR_MAIL_POLICY[kind];
  if (!cls) return { send: false, reason: "unclassified_kind:" + kind };
  if (!email) return { send: false, reason: "no_email" };
  // The permanent block (mailBlock.js) outranks everything, the org switch
  // included: it is not a fact about an org or a person's preference.
  if (isBlockedAddress(email)) {
    console.warn(`[mail-block] donorMailDecision refused a blocked address (kind=${kind}, org=${orgId || "none"})`);
    return { send: false, reason: "blocked_address" };
  }
  // The org-level switch outranks every per-person consideration below it:
  // if this organisation is not sending mail, who the person is does not
  // arise. Checked FIRST so a disabled org costs one query, not five.
  const orgGate = await orgMaySendEmail(orgId);
  if (!orgGate.send && !(pre && pre.personOnly)) return { send: false, reason: orgGate.reason };
  // BUILD-94 Part 4 — UNSUBSCRIBED IS ONE FLAG ON THE PERSON, and it is read
  // HERE, in the one place that decides whether anything may be sent.
  // `do_not_email` existed as a column since BUILD-77 and nothing consulted
  // it: an import that carried a DNE column wrote a flag that changed nothing,
  // which is worse than not having it. `email_unreachable` is the other half
  // — a hard bounce is a fact about the address, not a preference.
  const donorId = pre && pre.donorId ? String(pre.donorId) : null;
  // FIX-169. A whole list (`pre.flags`) was read among people on file by its caller. Never caught: if it can't be read, nothing goes.
  if (donorId && !(pre && "flags" in pre) && !GOES_FROM_TRASH.has(kind)) {
    const HELD = require("../server/shared/heldGiftAsk");
    if (!(await HELD.onFile(query, orgId, donorId))) {
      const as = (to, id) => donorMailDecision(kind, to, orgId, { ...pre, donorId: id });
      // Marketing is refused by the kept person's own marks too, and by those at the address they have now.
      const now = cls === "marketing" ? await HELD.heldMailRefusal(query, orgId, { donorId, to: email, asks: pre.asks === true, decide: async (to, id) => { const r = await as(to, id); return r.send ? null : r; } })
        : await HELD.heldWho(query, orgId, donorId);
      return now.person ? as(email, now.person.id) : { send: false, reason: now.reason };
    }
  }
  let [flags] = pre && "flags" in pre ? [pre.flags] : await query(
    `SELECT ${donorId ? "bool_or(deceased) FILTER (WHERE id = ?)" : "bool_and(deceased)"} AS deceased, bool_or(do_not_contact) AS dnc,
            bool_or(do_not_email) AS dne, bool_or(do_not_solicit) AS dns, bool_or(email_unreachable) AS unreachable,
            bool_or(is_sample) AS sample, bool_or(auto_email) AS auto, bool_or(auto_email_never) AS never_, COUNT(*)::int AS on_file
       FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL`,
    donorId ? [donorId, orgId, email] : [orgId, email]
  ).catch(() => [null]);
  // FIX-189: nobody on file has this address, but a list she imported said "do not" about it. Never caught: if it can't be read, nothing goes.
  if (!flags ? !(pre && "flags" in pre) : flags.on_file === 0) flags = { ...flags, ...(await require("../server/core/keptAddresses").keptFlags(query, orgId, [email])).get(String(email).trim().toLowerCase()) };
  // The person by id, when the address has no row for them (an address typed on the gift, an old address).
  if (donorId && flags && flags.deceased == null) {
    const [me] = await query(`SELECT deceased, is_sample, email_unreachable AND LOWER(email) = LOWER(?) AS unreachable FROM donors WHERE id = ? AND org_id = ?`, [email, donorId, orgId]).catch(() => []);
    if (me && me.deceased === true) flags.deceased = true;
    if (me && me.is_sample === true) flags.sample = true;           // FIX-169: in the Trash the address has no row, so these read as empty too
    if (me && me.unreachable === true) flags.unreachable = true;    // a fact about this address, not about another one of theirs
  }

  // ── INCIDENT 2026-09-22 — A MADE-UP PERSON HAS NO MAILBOX ────────────────
  // On 22 September a seeded donor received a real pledge reminder at a real
  // yahoo.com address, because the loop that sends them JOINs donors with no
  // is_sample filter. Patching that loop would have been the wrong fix: there
  // are a dozen send paths and only one of them had been audited.
  //
  // This function is the ONE gate every donor-facing send passes through, and
  // it already knows how to say no on behalf of the person (deceased,
  // bounced, unsubscribed, do-not-contact). It simply had no concept of a
  // person who does not exist. It does now, and it refuses for EVERY kind —
  // transactional included, because a receipt to an invented donor is not a
  // legal acknowledgment, it is mail to a stranger who happens to own the
  // address somebody invented.
  //
  // The rule this encodes is one the product already believed: `getDraftFor`
  // has carried "demo fiction never generates work" since BUILD-83. Fiction
  // must not generate MAIL either.
  if (flags?.sample) return { send: false, reason: "sample_donor" };

  if (flags?.deceased) return { send: false, reason: "deceased" };
  // An address that hard-bounced cannot receive anything, transactional
  // included — a receipt to a dead mailbox is not a receipt, it is a bounce.
  if (flags?.unreachable) return { send: false, reason: "bounced" };
  const suppressReason = pre && "suppressReason" in pre ? pre.suppressReason : await getSuppressionReason(email, orgId);
  const noAsk = cls === "marketing" && flags?.dns === true ? { noAsk: true } : {};
  if (cls === "marketing") {
    if (flags?.dnc) return { send: false, reason: "do_not_contact" };
    if (flags?.dne) return { send: false, reason: "unsubscribed" };
    if (suppressReason) return { send: false, reason: suppressReason };
    if (noAsk.noAsk && pre && pre.asks === true) return { send: false, reason: "do_not_ask", ...noAsk };
    // TRUST-1 (Jonathan, 27 Oct): a campaign is a send someone clicks, not
    // automatic mail, so the "automatic email" switch (auto_email) does not
    // govern it. It follows SEND-GATE-2's rule for its type, the same
    // mailTypes.holdReason the client's send gate (sendGate.decide) asks:
    // Campaign emails on, and for Everyone anyone not set to Never; for Only
    // donors I choose, those set to Always include. Decided here, for the whole
    // list, so the builder's count and the send are one answer.
    if (kind === "campaign") {
      const type = pre && "campaignType" in pre ? pre.campaignType : await campaignTypeRow(orgId);
      const mode = MAIL_TYPES.modeOf({ auto_email: flags?.auto === true, auto_email_never: flags?.never_ === true });
      const skipped = pre && "skipped" in pre ? pre.skipped : await campaignSkipped(orgId, email);
      const held = MAIL_TYPES.holdReason({ mailOn: true, type, mode, skipped });
      if (held) return { send: false, reason: held, ...noAsk };
    }
  } else {
    // Transactional ignores the donor's marketing OPT-OUT ("unsubscribed") —
    // that's the W-4 rule — but still honors DELIVERABILITY suppressions:
    // a hard-bounced address can't receive anything, and mailing a
    // complainer damages the shared sending domain for every org.
    if (suppressReason === "bounced" || suppressReason === "complained") return { send: false, reason: suppressReason };
  }
  return { send: true, reason: null, ...noAsk };
}

// TRUST-1: the org's Campaign emails switch (org_mail_types), as sendGate reads it.
async function campaignTypeRow(orgId) {
  const [r] = await query(`SELECT is_on, audience FROM org_mail_types WHERE org_id = ? AND type_key = 'campaign'`, [orgId]);
  return r ? { on: r.is_on === true, audience: r.audience } : null;
}
async function campaignSkipped(orgId, email) {
  const [r] = await query(
    `SELECT 1 FROM mail_skips s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
      WHERE s.org_id = ? AND s.type_key = 'campaign' AND s.until > NOW() AND LOWER(d.email) = LOWER(?) AND d.deleted_at IS NULL LIMIT 1`,
    [orgId, email]);
  return !!r;
}

// FIX-26: THE DECISION FOR A WHOLE LIST. A campaign's builder shows how many
// people it will reach, and the send then decides person by person. Those two
// must be one answer, so this does not restate a single rule: it reads the
// flags and the suppression list for every address in two queries and hands
// each person to donorMailDecision above. Returns Map(person id -> decision).
async function donorMailDecisions(kind, people, orgId, { personOnly = false, asks = false, asIfOn = false } = {}) {
  const emails = [...new Set(people.map(p => p.email).filter(Boolean).map(e => String(e).toLowerCase()))];
  const flagRows = emails.length ? await query(
    `SELECT LOWER(email) AS e, array_agg(id) FILTER (WHERE deceased) AS dead_ids, bool_or(do_not_contact) AS dnc,
            bool_or(do_not_email) AS dne, bool_or(do_not_solicit) AS dns, bool_or(email_unreachable) AS unreachable,
            bool_or(is_sample) AS sample, bool_or(auto_email) AS auto, bool_or(auto_email_never) AS never_,
            array_agg(id) AS ids
       FROM donors WHERE org_id = ? AND LOWER(email) = ANY(?::text[]) AND deleted_at IS NULL
      GROUP BY LOWER(email)`,
    [orgId, emails]
  ) : [];
  const flagsBy = new Map(flagRows.map(r => [r.e, r]));
  for (const [e, f] of await require("../server/core/keptAddresses").keptFlags(query, orgId, emails.filter(e => !flagsBy.has(e)))) flagsBy.set(e, f);   // FIX-189
  const supBy = await suppressionReasonsFor(emails, orgId);
  // TRUST-1: a campaign's type switch and skips, read once for the list.
  const campaignExtra = {};
  let skippedIds = null;
  if (kind === "campaign") {
    const type = await campaignTypeRow(orgId);
    // FIX-322: `asIfOn` counts who would get it once an admin's Send turns the switch on. Only a count: the send never passes it.
    campaignExtra.campaignType = asIfOn ? { on: true, audience: (type && type.audience) || "everyone" } : type;
    const allIds = flagRows.flatMap(r => r.ids || []);
    skippedIds = new Set(allIds.length ? (await query(
      `SELECT donor_id FROM mail_skips WHERE org_id = ? AND type_key = 'campaign' AND until > NOW() AND donor_id = ANY(?::text[])`,
      [orgId, allIds])).map(r => r.donor_id) : []);
  }
  const out = new Map();
  for (const p of people) {
    const e = p.email ? String(p.email).toLowerCase() : "";
    const f = flagsBy.get(e) || null;
    const extra = skippedIds ? { ...campaignExtra, skipped: !!(f && (f.ids || []).some(id => skippedIds.has(id))) } : {};
    // PEOPLE-1: deceased is this person's own flag, never a housemate's.
    const pf = f ? { ...f, deceased: (f.dead_ids || []).includes(p.id) } : null;
    out.set(p.id, await donorMailDecision(kind, p.email, orgId,
      { flags: pf, suppressReason: supBy.get(e) || null, personOnly, asks, donorId: p.id, ...extra }));
  }
  return out;
}

const DEFAULT_DUNNING_SUBJECT = "A quick fix to keep your support going";
// {{donor_name}}/{{first_name}}/{{org_name}}/{{amount}}/{{update_url}} tokens,
// same replacement convention as campaign/sequence bodies. Deliberately no
// "tier"/"level"/"badge"/"leaderboard" language anywhere — this is a
// stewardship touch, not a collections notice (see CLAUDE.md "Strategic pivot").
const DEFAULT_DUNNING_BODY = `<p>Hi {{first_name}},</p>
<p>Thank you again for your ongoing gift of {{amount}} to {{org_name}}, support like yours is what makes our work possible.</p>
<p>We tried to process your latest gift and the card on file didn't go through. This happens most often when a card has expired or been reissued, and it only takes a minute to fix.</p>
<p style="text-align:center;margin:28px 0;"><a href="{{update_url}}" style="background:#1a6b4a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Update my card</a></p>
<p>If you have any questions, just reply to this email, we're glad to help.</p>
<p>With gratitude,<br/>{{org_name}}</p>`;

function applyDunningTokens(str, { donor, org, amount, updateUrl }) {
  const firstName = donor.name ? firstNamesOf(donor) || "friend" : "";
  return greetIn(str, donor)
    .replace(/{{donor_name}}/g, donor.name || "")
    .replace(/{{first_name}}/g, firstName)
    .replace(/{{org_name}}/g, displayNameCase(org.name) || "")
    .replace(/{{amount}}/g, amount != null ? `$${Number(amount).toLocaleString()}` : "your gift")
    .replace(/{{update_url}}/g, updateUrl);
}

// Sends the failed-card recovery email. TRANSACTIONAL (W-4): the marketing
// suppression list does NOT apply — a donor who unsubscribed from campaigns
// has not opted out of being told their card failed. Only the policy's hard
// blocks (deceased, no email) refuse. The recurring_dunning_enabled org-level
// kill switch is checked by callers (processDunning / the manual resend
// route), not here, since a manual staff resend should still work even if an
// org has paused the automatic cadence.
// Returns { sent, refused }: refused = a permanent policy refusal (don't
// retry); sent:false with refused:null = provider failure (retry later).
// Callers log `dunning_sent` ONLY when sent is true — the log never lies.
async function sendDunningEmail(org, donor, subscriptionRow, extra = {}, asking = null) {   // SEND-GATE-1: `extra` = a staff confirm
  await GREET_READY;
  const decision = await donorMailDecision("dunning", donor.email, org.id, { donorId: donor.id || (subscriptionRow && subscriptionRow.donor_id) });
  if (!decision.send) {
    console.log(`[dunning] refused for ${donor.email} (${decision.reason})`);
    return { sent: false, refused: decision.reason };
  }
  const updateUrl = buildCardUpdateUrl(subscriptionRow.stripe_subscription_id, org.id);
  // W-2 white-label: {{org_name}} renders the donor-facing display name.
  const tokenCtx = { donor, org: { ...org, name: await donorFacingOrgName(org.id, org.name) }, amount: subscriptionRow.amount, updateUrl };
  const subject = applyDunningTokens(org.recurring_dunning_subject || DEFAULT_DUNNING_SUBJECT, tokenCtx);
  // BUILD-45 §6.3 — when the org's donor portal is enabled, the recovery email
  // also links the donor into their portal (magic-link sign-in — no staff, no
  // password) so they can fix the card or manage the gift themselves.
  let portalLine = "";
  try {
    const [ps] = await query(`SELECT ps.enabled, o.org_slug FROM portal_settings ps JOIN orgs o ON o.id = ps.org_id WHERE ps.org_id = ?`, [org.id]);
    if (ps && ps.enabled === true && ps.org_slug) {
      portalLine = `<p style="font-size:13px;color:#555;text-align:center;">Prefer to manage everything yourself? <a href="${publicAppUrl()}/portal/${ps.org_slug}">Sign in to your donor portal</a> no password needed.</p>`;
    }
  } catch { /* portal line is optional */ }
  const bodyHtml = await brandEmailHeaderHtml(org.id)
    + applyDunningTokens(org.recurring_dunning_body || DEFAULT_DUNNING_BODY, tokenCtx)
    + portalLine
    + await unsubscribeEmailFooterHtml(donor.email, org.id, "campaign");
  const smtpFrom = await donorFromAddress(org.id); // BUILD-64: the org's name in the inbox
  const opts = await donorSendOpts(org.id, donor.email, "campaign");
  // FIX-190: `asking` saves the place, once everything else is ready. False: another worker has it, or it isn't due any more.
  if (asking && !await asking()) return { sent: false, refused: null, taken: true };
  if (process.env.RESEND_API_KEY) {
    try {
      const { error: sendErr } = await resend.emails.send({
        ...opts,
        to: donor.email, subject, html: bodyHtml,
        _stewardKind: "dunning", _stewardWhat: "Failed-payment notice", _stewardDonorId: donor.id || subscriptionRow.donor_id || null, ...extra,   // FIX-169: whose it is, when two people share the address
      });
      if (sendErr) {
        // W-4 log honesty: a provider rejection is a FAILED send — callers
        // must not log dunning_sent for it. refused stays null (retryable).
        // FIX-48: unless the provider refused THIS message for good (a 4xx
        // about the address or the message). That is a skipped step with its
        // reason, never a retry on every hourly tick.
        console.error("[dunning] send error:", sendErr.message);
        if (mailRefusal.classifyProviderError(sendErr) === "permanent") return { sent: false, refused: "provider_refused: " + mailRefusal.reasonText(sendErr) };
        return { sent: false, refused: null, unsure: mailRefusal.mayHaveGone(sendErr), error: sendErr };
      }
    } catch (e) { console.error("[dunning] resend error:", e.message); return { sent: false, refused: null, unsure: mailRefusal.mayHaveGone(e), error: e }; }
  }
  return { sent: true, refused: null };
}

async function sendDigestEmail(org, toEmail, subject, bodyHtml) {
  if (!toEmail) return false;
  // INCIDENT 2026-09-22 — a Week in Review composed entirely from invented
  // gifts was delivered to a real prospect's inbox four minutes after her org
  // was provisioned. The gate is checked HERE as well as in runDigestsForOrg
  // because this function is reachable on its own and a digest is the one
  // piece of mail whose whole content is a claim about the org's real week.
  const digestGate = await orgMaySendEmail(org && org.id, mailPolicy.CATEGORY.STAFF);
  if (!digestGate.send) {
    console.log(`[digest] not sending to ${toEmail} (${digestGate.reason})`);
    return false;
  }
  const html = await brandEmailHeaderHtml(org.id, { staff: true }) + bodyHtml; // internal staff mail — no donor unsubscribe footer
  const from = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  // FIX-15 Part 3 — HONEST "SENT". This returned true after logging the
  // provider's refusal, so every caller reported a digest as sent that the
  // provider had turned away. It now returns what the provider said.
  if (!process.env.RESEND_API_KEY) return false;
  try {
    const { error } = await resend.emails.send({ from, to: toEmail, subject, html,
      _stewardOrgId: org.id, _stewardKind: "digest" });
    if (error) { console.error("[digest] email error:", error.message); return false; }
  } catch (e) { console.error("[digest] email threw:", e.message); return false; }
  return true;
}

// The notice itself. TRANSACTIONAL, like dunning: it is about the payment
// instrument on an agreement the donor already made, not a new ask.
async function sendCardExpiringEmail(org, donor, rs, asking = null) {
  const decision = await donorMailDecision("card_expiring", donor.email, org.id, { donorId: donor.id || (rs && rs.donor_id) });
  if (!decision.send) return { sent: false, refused: decision.reason };
  const dfName = await donorFacingOrgName(org.id, org.name);
  const hi = (await import("../shared/greeting.js")).greetingLine(donor, { word: "Hi" });   // POLISH-4: the one opening line
  const updateUrl = buildCardUpdateUrl(rs.stripe_subscription_id, org.id);
  const last4 = rs.card_last4 ? ` ending ${escHtmlWf(String(rs.card_last4))}` : "";
  const amountStr = rs.amount != null ? `$${Number(rs.amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "your";
  const per = rs.interval === "year" ? "yearly" : "monthly";
  const expLabel = `${String(rs.card_exp_month).padStart(2, "0")}/${String(rs.card_exp_year).slice(-2)}`;
  const subject = `Your card${last4} expires soon`;
  // Nothing has gone wrong, and the copy must not imply it has. It states the
  // date, the gift it protects, and the one thing to do.
  const bodyHtml = await brandEmailHeaderHtml(org.id)
    + `<div style="padding:22px;font-family:'DM Sans',Helvetica,Arial,sans-serif;color:#0f1a12;">
        <p>${escHtmlWf(hi)}</p>
        <p>The card on your ${escHtmlWf(amountStr)} ${per} gift to ${escHtmlWf(dfName)}${last4} expires ${escHtmlWf(expLabel)}.
           Nothing has gone wrong, we wanted to let you know before your next gift, so it does not
           get interrupted.</p>
        <p style="text-align:center;margin:28px 0;"><a href="${updateUrl}" style="background:#1a6b4a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Update my card</a></p>
        <p style="font-size:13px;color:#555;">It takes a minute, and ${escHtmlWf(dfName)} never sees your card details, Stripe handles it.</p>
        <p style="font-size:13px;color:#555;">Thank you for giving, month after month.</p>
      </div>`
    + await unsubscribeEmailFooterHtml(donor.email, org.id, "campaign");
  const smtpFrom = await donorFromAddress(org.id);
  const opts = await donorSendOpts(org.id, donor.email, "campaign");
  if (asking && !await asking()) return { sent: false, refused: null, taken: true };   // FIX-190
  if (process.env.RESEND_API_KEY) {
    try {
      const { error: sendErr } = await resend.emails.send({
        ...opts,
        to: donor.email, subject, html: bodyHtml,
        _stewardKind: "card_expiring", _stewardWhat: "Card-expiring notice", _stewardDonorId: donor.id || rs.donor_id || null,   // SEND-GATE-2: its own switch, not Campaigns'
      });
      if (sendErr) { console.error("[card-expiry] send error:", sendErr.message); return { sent: false, refused: null, unsure: mailRefusal.mayHaveGone(sendErr) }; }
    } catch (e) { console.error("[card-expiry] resend error:", e.message); return { sent: false, refused: null, unsure: mailRefusal.mayHaveGone(e) }; }
  }
  return { sent: true, refused: null };
}

// Send a branded one-off workflow email (thank-you / re-engagement). Reuses the
// BUILD-13 branded header + the CAN-SPAM footer, and honors suppression. No-ops
// cleanly without RESEND_API_KEY (local tests) — the run is still logged.
async function sendWorkflowEmail(org, donor, subject, bodyHtml) {
  if (!donor?.email) return false;
  // W-4: workflow recipe mail is MARKETING — suppression + donor flags apply
  // through the one policy.
  const decision = await donorMailDecision("workflow", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) return false;
  const html = await brandEmailHeaderHtml(org.id) + bodyHtml + await unsubscribeEmailFooterHtml(donor.email, org.id, "campaign");
  const from = await donorFromAddress(org.id); // BUILD-64: the org's name in the inbox
  if (process.env.RESEND_API_KEY) {
    try {
      const { error } = await resend.emails.send({ ...(await donorSendOpts(org.id, donor.email, "campaign")), to: donor.email, subject, html, _stewardDonorId: donor.id || null });
      if (error) { console.error("[workflow] email error:", error.message); return false; }
    } catch (e) { console.error("[workflow] email threw:", e.message); return false; }
  }
  return true;
}

// Internal staff notification (BUILD-16 Part 3) — a gift-alert email to a team
// member (ED / assigned officer), NOT the donor. So it carries the branded
// header but never the donor unsubscribe/CAN-SPAM footer (that's for donor
// mail). No-ops cleanly without RESEND_API_KEY; the run is still logged.
// Returns TRUE only when the send actually succeeded (BUILD-45 / F-2 fix — it
// used to swallow every provider error and always return true, so callers
// could never tell a delivery failed). No RESEND_API_KEY configured = "nothing
// to deliver" is a success (don't queue retries in an env with no email).
async function sendGiftAlertEmail(org, toEmail, subject, bodyHtml, told = {}) {   // FIX-190: `told.unsure` when it may have gone, so the caller keeps its row
  if (!toEmail) return false;
  const html = await brandEmailHeaderHtml(org.id, { staff: true }) + bodyHtml;
  const from = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  if (!process.env.RESEND_API_KEY) return true; // email not configured — no failure to record
  try {
    // MAIL-1: tagged, so the client applies the staff-mail policy (onboarded, switch, demo).
    const { error } = await resend.emails.send({ from, to: toEmail, subject, html,
      _stewardOrgId: org.id, _stewardKind: "staff_notice" });
    if (error) { console.error("[notify] gift-alert email error:", error.message); told.unsure = mailRefusal.mayHaveGone(error); return false; }
    return true;
  } catch (e) { console.error("[notify] gift-alert email threw:", e.message); told.unsure = mailRefusal.mayHaveGone(e); return false; }
}

// ── REPORTS-3 — THE BOARD PACK, AS A FILE ────────────────────────────────────
// Staff and board mail, exactly like sendGiftAlertEmail: the org's branded
// header, and NO donor unsubscribe/CAN-SPAM footer, because this never reaches
// a donor. It is the one sender in this file that carries an attachment.
//
// It is not a donor send and does not touch donorMailDecision — that gate
// takes a donor and asks whether THAT PERSON may be mailed, and there is no
// donor here. What governs the recipients is the caller: the org's own
// board_pack_emails list, checked against the mail block, and nothing else.
//
// Returns TRUE only when the provider accepted it (FIX-15 Part 3's honest
// "sent"): a scheduled send releases its ledger row on false, so a pack that
// did not go out can go out on the next tick.
async function sendBoardPackEmail(org, toEmail, subject, bodyHtml, pdf, filename, told = {}) {   // FIX-90: `told.error` is why it did not go
  if (!toEmail) return false;
  // mailBlock.js, from any org, for any reason — the same wall every other
  // send in this file is behind.
  if (isBlockedAddress(toEmail)) { console.error("[board-pack] refused a blocked address"); told.error = { name: "blocked_address" }; return false; }
  const html = await brandEmailHeaderHtml(org.id, { staff: true }) + bodyHtml;
  const from = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  if (!process.env.RESEND_API_KEY) return true; // email not configured — nothing to deliver
  try {
    const { error } = await resend.emails.send({
      from, to: toEmail, subject, html, _stewardOrgId: org.id, _stewardKind: "board_pack",
      attachments: pdf && pdf.length
        ? [{ filename: filename || "board-pack.pdf", content: pdf.toString("base64") }]
        : undefined,
    });
    if (error) { console.error("[board-pack] email error:", error.message); told.error = error; return false; }
    return true;
  } catch (e) { console.error("[board-pack] email threw:", e.message); told.error = e; return false; }
}

// ── BUILD-36 A4: internal-notification dedup + per-user email toggles ────────
// prefKind → the users.notify_* column.
//
// STAFF-MAIL-1 (Jonathan, 30 Oct 2026): THE MORNING EMAIL IS THE ONLY STAFF
// EMAIL STEWARD SENDS WITHOUT BEING ASKED. `thread_nudge` is that email's own
// switch and NULL means on, but only people added before STAFF-MAIL-2 have
// NULL: the column defaults to false, so a new person starts with it off until
// they turn it on (Jonathan, 31 Oct 2026). Every other kind is a switch the person flips for
// themselves: NULL means OFF, and a kind with no column here never sends at
// all (fail closed, so a new alert can't go out before it has a switch).
const NOTIFY_PREF_COLUMN = {
  thread_nudge: "notify_thread_nudge",   // the morning email (BUILD-81); off for anyone added from STAFF-MAIL-2 until they turn it on
  portfolio_gifts: "notify_portfolio_gifts",
  task_assignments: "notify_task_assignments",
  step_reminder: "notify_step_reminder", // BUILD-84 — a step with a time on it
  meeting_brief: "notify_meeting_brief", // FIX-12 Part 7a — its own email, apart from the morning one
  week_in_review: "notify_week_in_review",
  monthly_report: "notify_monthly_report",
  connection_alerts: "notify_connection_alerts",
  weekly: "notify_weekly",               // STAFF-MAIL-2 — "Your week"; on for a new person, NULL (before) reads off
};
const NOTIFY_ON_UNLESS_OFF = new Set(["thread_nudge"]);
async function userWantsEmail(userId, prefKind) {
  const col = NOTIFY_PREF_COLUMN[prefKind];
  if (!col) return false;
  const rows = await query(`SELECT ${col} AS p FROM users WHERE id=?`, [userId]);
  if (!rows.length) return false;
  return NOTIFY_ON_UNLESS_OFF.has(prefKind) ? rows[0].p !== false : rows[0].p === true;
}

// STAFF-MAIL-1 · what goes in one person's morning email, and when. NULL in
// any column is the default: every section in, 6 AM org-local (the hour the
// old 6-to-noon window opened), weekdays.
const BRIEF_SECTIONS = ["steps", "tasks", "meetings", "readouts", "team"];
const BRIEF_DEFAULT_HOUR = 6;
function briefSettings(row) {
  const s = (row && row.brief_sections && typeof row.brief_sections === "object") ? row.brief_sections : {};
  const sections = {};
  for (const k of BRIEF_SECTIONS) sections[k] = s[k] !== false;
  const h = row && row.brief_hour != null ? Number(row.brief_hour) : BRIEF_DEFAULT_HOUR;
  return {
    on: !row || row.notify_thread_nudge !== false,
    hour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : BRIEF_DEFAULT_HOUR,
    days: row && row.brief_days === "every_day" ? "every_day" : "weekdays",
    sections,
  };
}
// MAIL-1: `tag` ({ orgId, kind }) is passed by every org-to-supporter caller
// (event ticket, waitlist offer, reconnect, page links) so the client applies
// the org's mail policy. Sign-in and account mail passes none and always goes.
async function sendRawEmail(toEmail, subject, html, fromOverride, tag = null) {
  if (!toEmail) return false;
  if (!process.env.RESEND_API_KEY) return true; // no email configured — nothing to deliver
  // FIX-65 · AN ORG'S MAIL GOES OUT UNDER THE ORG'S SENDER. Mail sent for an org (`tag.orgId`: a ticket, a waitlist
  // offer, a page link, and its retry) takes its From and Reply-To from orgSendingIdentity, the one place that knows
  // whether the org's own domain is verified, never from a constant a caller passes. A caller reading a constant
  // here (DONOR_MAIL_ADDR in server/events/routes.js) was undefined, and the waitlist offer threw before it sent.
  const ident = tag && tag.orgId ? await orgSendingIdentity(tag.orgId).catch(() => null) : null;
  const from = (ident && ident.from) || fromOverride || DONOR_MAIL_ADDR(); // BUILD-64: org-named From when caller supplies one
  try {
    const { error } = await resend.emails.send({ from, to: toEmail, subject, html,
      ...(ident && ident.replyTo ? { replyTo: ident.replyTo } : {}),
      ...(tag && tag.orgId ? { _stewardOrgId: tag.orgId, _stewardKind: tag.kind || "supporter", _stewardDonorId: tag.donorId || null } : {}),
      ...(tag && tag.confirm ? { _stewardConfirm: tag.confirm } : {}), ...(tag && tag.press ? { _stewardPress: tag.press } : {}) });   // SEND-GATE-2: a staff press, for one message
    if (error) {
      console.error("[donor-email] send error:", error.message);
      if (tag && mailRefusal.mayHaveGone(error)) tag.unsure = error;   // FIX-190: it may have gone
      else if (tag && mailRefusal.classifyProviderError(error) !== "transient") tag.refused = error.name;   // SEND-GATE-1
      else if (tag) tag.failed = error;   // FIX-308
      return false;
    }
    return true;
  } catch (e) { console.error("[donor-email] send threw:", e.message); if (tag && mailRefusal.mayHaveGone(e)) tag.unsure = e; return false; }
}

const DEFAULT_PLEDGE_REMINDER_SUBJECT = "A quick reminder about your pledge to {{org_name}}";
// {{donor_name}}/{{first_name}}/{{org_name}}/{{amount}}/{{due_date}}/{{give_url}}
// tokens, same replacement convention as the dunning templates. No "Update
// my card" CTA here — a pledge has no payment method on file to fix, so the
// call to action is simply the org's existing public donation page.
const DEFAULT_PLEDGE_REMINDER_BODY = `<p>Hi {{first_name}},</p>
<p>Thank you again for your generous pledge of {{amount}} to {{org_name}}. We wanted to check in, that pledge was due {{due_date}}, and we don't show a matching gift yet.</p>
<p>If you've already sent it, thank you, please disregard this note, it may have just crossed paths with your gift. If not, you can fulfill your pledge here:</p>
<p style="text-align:center;margin:28px 0;"><a href="{{give_url}}" style="background:#1a6b4a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">Fulfill my pledge</a></p>
<p>If you have any questions, just reply to this email, we're glad to help.</p>
<p>With gratitude,<br/>{{org_name}}</p>`;

function applyPledgeReminderTokens(str, { donor, org, amount, dueDate, giveUrl }) {
  const firstName = donor.name ? firstNamesOf(donor) || "friend" : "";
  return greetIn(str, donor)
    .replace(/{{donor_name}}/g, donor.name || "")
    .replace(/{{first_name}}/g, firstName)
    .replace(/{{org_name}}/g, displayNameCase(org.name) || "")
    .replace(/{{amount}}/g, amount != null ? `$${Number(amount).toLocaleString()}` : "your pledge")
    .replace(/{{due_date}}/g, dueDate ? civilLocale(dueDate, { month: "long", day: "numeric", year: "numeric" }) : "")
    .replace(/{{give_url}}/g, giveUrl);
}

// FIX-48: returns { sent, refused, error }, not a bare boolean, so the sweep
// can tell a person who will never get it (`refused`, the decision's reason)
// and a message the provider refused (`error`) from an outage.
async function sendPledgeReminderEmail(org, donor, pledgeRow, extra = {}, asking = null) {   // SEND-GATE-1: `extra` = a staff confirm
  await GREET_READY;
  // W-4: a reminder to give is solicitation — MARKETING in the policy.
  const decision = await donorMailDecision("pledge_reminder", donor.email, org.id, { donorId: donor.id || (pledgeRow && pledgeRow.donor_id) });
  if (!decision.send) {
    console.log(`[pledge-reminder] skipping ${donor.email} (${decision.reason})`);
    return { sent: false, refused: decision.reason, error: null };
  }
  const frontendUrl = publicAppUrl();
  const giveUrl = `${frontendUrl}/give/${org.org_slug}`;
  const tokenCtx = { donor, org, amount: pledgeRow.amount, dueDate: pledgeRow.due_date, giveUrl };
  const subject = applyPledgeReminderTokens(org.pledge_reminder_subject || DEFAULT_PLEDGE_REMINDER_SUBJECT, tokenCtx);
  const bodyHtml = applyPledgeReminderTokens(org.pledge_reminder_body || DEFAULT_PLEDGE_REMINDER_BODY, tokenCtx)
    + await unsubscribeEmailFooterHtml(donor.email, org.id, "campaign");
  const smtpFrom = await donorFromAddress(org.id); // BUILD-64: org name in the inbox
  // FIX-15 Part 3 — the provider's answer, not an assumed success.
  if (!process.env.RESEND_API_KEY) return { sent: false, refused: null, error: { name: "no_provider", message: "No mail provider is configured" } };
  const opts = await donorSendOpts(org.id, donor.email, "campaign");
  if (asking && !await asking()) return { sent: false, refused: null, taken: true, error: null };   // FIX-190: counted before it is sent; false = another worker has it, or it isn't due any more
  try {
    const { error: sendErr } = await resend.emails.send({
      ...opts,
      to: donor.email, subject, html: bodyHtml,
      _stewardKind: "pledge_reminder", _stewardDonorId: pledgeRow.donor_id || null,
      _stewardWhat: `Pledge reminder for $${Number(pledgeRow.amount || 0).toLocaleString("en-US")}${pledgeRow.due_date ? " due " + new Date(pledgeRow.due_date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : ""}`,
      ...extra,
    });
    if (sendErr) { console.error("[pledge-reminder] send error:", sendErr.message); return { sent: false, refused: null, error: sendErr }; }
  } catch (e) { console.error("[pledge-reminder] resend error:", e.message); return { sent: false, refused: null, error: e }; }
  return { sent: true, refused: null, error: null };
}

// ── The seven-day reminder ─────────────────────────────────────────────────
// One email, once, from Jonathan's address. `trial_reminder_sent_at` is what
// makes "once" true — a tick that runs every six hours across seven days must
// not send fourteen warnings.
// PAYCHECK-1: an org that pays by check gets an invoice that day, so it is never told a charge "goes to" a card.
function trialReminderEmailHtml({ orgName, sentence, cardBrand, cardLast4, cancelUrl, payBy }) {
  const byCheck = payBy === "check";
  const card = cardLast4
    ? `${cardBrand ? displayNameCase(cardBrand) + " " : ""}ending ${cardLast4}`
    : "the card on file";
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f0ede6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede6;padding:40px 16px;">
    <tr><td align="center"><table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
      <tr><td style="padding-bottom:24px;text-align:center;">
        ${require("../server/shared/stewardLogo").mailLogo()}
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:16px;padding:40px 40px 36px;box-shadow:0 2px 20px rgba(15,26,18,0.08);">
        <h1 style="margin:0 0 14px;font-size:24px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;line-height:1.25;">A week before your first ${byCheck ? "invoice" : "charge"}</h1>
        <p style="margin:0 0 18px;font-size:15px;color:#0f1a12;line-height:1.6;"><strong>${byCheck ? sentence.replace(/^Your first charge/, "Your first invoice") : sentence}</strong> ${byCheck ? "You're paying by check, so no card is charged." : `It goes to ${card}.`}</p>
        <p style="margin:0 0 26px;font-size:15px;color:#5A554F;line-height:1.6;">Nothing has been charged yet. If ${orgName ? displayNameCase(orgName) : "your organization"} is not going to keep using Steward, cancel before then and you pay nothing, one click, no phone call.</p>
        <table cellpadding="0" cellspacing="0" style="margin-bottom:26px;"><tr><td style="border-radius:10px;border:1px solid #E8E4DB;">
          <a href="${cancelUrl}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#0f1a12;text-decoration:none;">Cancel my subscription</a>
        </td></tr></table>
        <p style="margin:0 0 18px;font-size:14px;color:#5A554F;line-height:1.6;">${require("../shared/billing/payByCheck").CHECK_LINE}</p>
        <p style="margin:0;font-size:14px;color:#5A554F;line-height:1.6;">If you are staying, there is nothing to do. Reply to this email with any question, it reaches us.</p>
        <p style="margin:18px 0 0;font-size:14px;color:#5A554F;line-height:1.6;">Steward</p>
      </td></tr>
      <tr><td style="padding-top:20px;text-align:center;font-size:12px;color:#8a857f;">Steward &middot; stewardgives.com</td></tr>
    </table></td></tr>
  </table>
</body></html>`;
}

// Minimal consumer-branded email shell (Steward's logo, no org header — these
// are Steward's emails, not an org's). No emoji.
function consumerEmailHtml(bodyHtml) {
  return `<div style="background:#0f1a12;padding:16px 22px;border-radius:12px 12px 0 0;">
      ${require("../server/shared/stewardLogo").mailLogo("ink", 128)}
      <span style="color:#c9beac;font-family:Helvetica,Arial,sans-serif;font-size:12px;margin-left:10px;line-height:34px;vertical-align:top;">Your Giving</span>
    </div>
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">${bodyHtml}</div>`;
}

// ── §1.2 the linking job — exact match on VERIFIED emails, nothing else ────
// Idempotent by construction (unique (account_id, donor_id) + ON CONFLICT DO
// NOTHING). An unlinked row (unlinked_at set) is NEVER silently re-linked —
// the conflict target keeps it exactly as the donor left it. Matches only
// portal-ENABLED orgs (the network's population); listing (network_listed)
// gates display, not linking, so an org that lists later appears instantly.
async function linkAccountEmail(accountId, email) {
  const em = foldEmail(email);
  if (!em) return 0;
  const rows = await query(
    `SELECT d.id AS donor_id, d.org_id FROM donors d
     JOIN portal_settings ps ON ps.org_id = d.org_id AND ps.enabled = true
     WHERE LOWER(d.email) = ? AND d.deleted_at IS NULL`, [em]);
  let linked = 0;
  for (const r of rows) {
    const ins = await query(
      `INSERT INTO donor_account_links (id,account_id,org_id,donor_id,via_email)
       VALUES (?,?,?,?,?) ON CONFLICT (account_id, donor_id) DO NOTHING RETURNING id`,
      [newId("dal"), accountId, r.org_id, r.donor_id, em]);
    if (ins.length) { linked++; await donorAudit(accountId, em, "link_created", null, { orgId: r.org_id, donorId: r.donor_id }); }
  }
  return linked;
}
// Reverse direction — "runs on gift-create and on org-joins-network": given an
// org+email that just gained a donor record/gift, attach it to any verified
// account holding that email. Fire-and-forget at call sites.
async function linkEmailToAccounts(orgId, email) {
  const em = foldEmail(email);
  if (!em || !DONOR_ACCOUNTS_ENABLED) return;
  const accts = await query(
    `SELECT id FROM donor_accounts WHERE email = ? AND email_verified_at IS NOT NULL
     UNION SELECT account_id AS id FROM donor_account_aliases WHERE email = ? AND verified_at IS NOT NULL`,
    [em, em]);
  for (const a of accts) await linkAccountEmail(a.id, em);
}

module.exports = {
  mount,
  brandEmailHeaderHtml, consumerEmailHtml, donorFromAddress, donorMailDecision, linkAccountEmail,
  demoMailNote, donorMailDecisions,
  linkEmailToAccounts, orgMaySendEmail, sendCardExpiringEmail, sendDigestEmail, sendDunningEmail,
  sendBoardPackEmail,
  sendGiftAlertEmail, sendPledgeReminderEmail, sendRawEmail, sendReceiptEmail, receiptEmailParts, sendWorkflowEmail,
  trialReminderEmailHtml, unsubscribeEmailFooterHtml, unsubscribeHeaders, userWantsEmail, NOTIFY_PREF_COLUMN, briefSettings, BRIEF_SECTIONS, staffUnsubscribeUrl,
};
