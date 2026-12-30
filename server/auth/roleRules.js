// server/auth/roleRules.js · ACCESS-4. WHAT THE TEAM TABLE SAYS, ENFORCED WHERE THE DATA LIVES.
//
// Settings → Team says what each role can do (shared/roleCan.js ROLE_CAN) and
// which per-person permissions there are (the Major gifts tick, PROSPECT-1).
// The server refuses the data by role; the app only decides what to draw.
//
// TWO RULES, read from the route that matched (its pattern, never the URL a
// person typed), in requireAuth (auth.js), the one door every signed-in
// request passes, after the role and the portfolio are read live:
//
//   billing       every /billing route is an admin's ("Every page but billing").
//                 Two are the app's chrome and are served to everyone, cut down
//                 to what the chrome draws (CHROME below): no price, no records,
//                 no card, no band.
//   majorGifts    the Major Gifts page and what only it shows (the pipeline
//                 board and its figures, portfolios, the Top 100 and care plans,
//                 Room to give, screening, public filings, prospect briefs) are
//                 for admins and staff with the Major gifts tick. A person's own
//                 asks on their profile stay with the profile, and a stage
//                 change (Bulk edit: "Stage and tags") stays with staff.
//
// And Giving strength (donor_scores.generosity and its parts) rides on many
// answers (the Donors list, the profile, Groups, Re-engage); for someone
// without the tick the door takes it out of every JSON answer (scrub), and the
// list refuses a sort by it. Engagement is not part of the permission: the
// Team table gives staff every page but billing, and Engagement is on those
// pages for them.
//
// tests/access4-roles.test.js walks the live router: every route, for each
// role and with and without the tick, serves or refuses as these rules and
// the Team table say. A route added tomorrow is under them tomorrow.
"use strict";

const ADMIN_ONLY = { error: "admin_only", message: "Billing is for admins. Ask an admin on your team about the plan." };
const MAJOR_GIFTS_ONLY = { error: "major_gifts_only",
  message: "Major gifts are for admins and staff with the Major gifts permission. An admin can tick it for you in Settings → Team." };

// The billing reads the app's chrome makes on every page. Served to everyone;
// a non-admin's answer keeps only CHROME_KEEPS (the banners' state).
const CHROME = new Set(["/billing/status", "/billing/donor-band"]);
const CHROME_KEEPS = {
  "/billing/status": ["plan", "planTier", "subscriptionStatus", "trialEndsAt", "trialDaysLeft", "graceUntil", "currentPeriodEnd",
    "accessState", "limits", "planLimits", "isTrial", "trialCanceled", "trialCanceledSentence", "firstChargeAt", "hasSubscription"],
  "/billing/donor-band": ["plan", "planName"],
};

// The Major Gifts page's routes, by the pattern Express matched.
const MG_EXACT = new Set([
  "GET /pipeline", "GET /pipeline/officer-activity", "GET /proposals", "GET /pipeline/stage-top", "POST /pipeline/stage-top",
  "GET /portfolio/unassigned-prospects", "GET /portfolio/:officerId", "PUT /portfolio/:officerId/target",
  "GET /donors/:id/room-to-give", "GET /donors/:id/public-filing", "POST /donors/:id/public-filing/refresh",
  "POST /donors/:id/prospect-brief", "DELETE /donors/:id/screening", "GET /care-templates", "POST /care-templates",
]);
const MG_PREFIX = ["/major-gifts", "/top100", "/prospects", "/screening", "/donors/:id/care-plan"];

// The pattern a request matched: the router's base and the route's own path.
function patternOf(req) {
  if (!req || !req.route) return null;
  const p = req.route.path;
  if (typeof p !== "string") return null;
  return ((req.baseUrl || "") + p).replace(/\/+$/, "") || "/";
}

const under = (pattern, prefix) => pattern === prefix || pattern.startsWith(prefix + "/");

// Which rule a route is under: "billing", "billing_chrome", "majorGifts" or null.
function ruleFor(method, pattern) {
  if (!pattern) return null;
  const m = String(method || "GET").toUpperCase() === "HEAD" ? "GET" : String(method || "GET").toUpperCase();
  if (under(pattern, "/billing")) return CHROME.has(pattern) && m === "GET" ? "billing_chrome" : "billing";
  if (MG_EXACT.has(`${m} ${pattern}`) || MG_PREFIX.some(p => under(pattern, p))) return "majorGifts";
  return null;
}

// What the request's user may: { admin, majorGifts }. Read live by requireAuth.
const isAdmin = user => !!(user && user.role === "admin");
const hasMajorGifts = user => isAdmin(user) || !!(user && user.majorGifts);

// A sort by Giving strength on a list (the Donors list, its ids and file, Groups).
const STRENGTH_SORT = /^(generosity|generosity_score)$/i;
const LIST_ROUTES = new Set(["GET /donors", "GET /donors/ids", "GET /donors/export/csv", "GET /groups/:id/members", "GET /donors/reengage"]);

// The refusal for this request, or null. Synchronous: everything it reads was
// read live by requireAuth (role, the tick).
function refusalFor(req) {
  const pattern = patternOf(req);
  const rule = ruleFor(req.method, pattern);
  const user = req.user || {};
  if (rule === "billing" && !isAdmin(user)) return { status: 403, body: ADMIN_ONLY };
  if (rule === "majorGifts" && !hasMajorGifts(user)) return { status: 403, body: MAJOR_GIFTS_ONLY };
  if (!hasMajorGifts(user) && LIST_ROUTES.has(`${String(req.method).toUpperCase() === "HEAD" ? "GET" : String(req.method).toUpperCase()} ${pattern}`)
      && STRENGTH_SORT.test(String((req.query && req.query.sort) || ""))) return { status: 403, body: MAJOR_GIFTS_ONLY };
  return null;
}

// ── WHAT AN ANSWER TOOK TO READ (FIX-232) ──────────────────────────────────
// A read this file's rules let through says so on its answer, so that whoever keeps what it said (Atlas's lines,
// server/atlas/whose.js) keeps the permission with it. requireAuth says it for a page's own routes; a route whose
// permission is its question's, not its address's, says it itself (Room to give asked in Ask, a Wealth Score).
const TOOK = "X-Steward-Took";
function took(req, ...what) {
  if (!what.length) return;
  req.took = new Set([...(req.took || []), ...what]);
  if (req.res && !req.res.headersSent) req.res.set(TOOK, [...req.took].join(" "));
}
function doorTook(req) {
  const rule = ruleFor(req.method, patternOf(req));
  if (rule === "majorGifts" || rule === "billing") took(req, rule);
}
// The permissions a kept answer can need that this person doesn't have now. A Wealth Score's is its own module's to say
// (server/wealth/access.js registers it); until it has, nobody but its own rule opens it.
let maySeeWealth = async () => false, wealthSays = "Wealth Scores are not open to you.";
const registerWealth = (fn, sentence) => { maySeeWealth = fn; wealthSays = sentence; };
// FIX-253: the sentence that closes something naming the Wealth Score to this person, or null when it is open to them.
const wealthClosed = async (userId, orgId, what) => (!JSON.stringify(what || {}).includes("wealth_score") || (await maySeeWealth(userId, orgId)) ? null : wealthSays);
async function lacks(user) {
  const out = [], mg = hasMajorGifts(user), wealth = !(user.portfolio && user.portfolio.canWealth === false);
  if (!mg) out.push("majorGifts");
  if (!isAdmin(user)) out.push("billing");
  if (!(mg && wealth) && !(await maySeeWealth(user.userId, user.orgId))) out.push("wealth");
  return out;
}
// FIX-253: for a route whose permission is what it is asked for (a figure, a report), not its address. True when it has
// refused, with the sentence the pages use; otherwise it says on the answer what was read.
function needsMajorGifts(req, res) {
  if (hasMajorGifts(req.user)) { took(req, "majorGifts"); return false; }
  res.status(403).json(MAJOR_GIFTS_ONLY);
  return true;
}
// What a read of one of Steward's own routes took, kept for the request that made it.
function alsoTook(req, headers) {
  const what = String(headers.get(TOOK) || "").split(" ").filter(Boolean);
  took(req, ...what);
  return what;
}

// ── GIVING STRENGTH, TAKEN OUT OF EVERY ANSWER ─────────────────────────────
const STRENGTH_KEYS = new Set(["generosity", "generosity_score", "generosity_parts", "generosityParts", "generosityScore"]);
// A copy without them, never an edit: an answer may be a shared, cached or
// frozen object, and someone else's next answer reads it.
function strip(v, depth = 0) {
  if (!v || typeof v !== "object" || depth > 12) return v;
  if (v instanceof Date || Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) return v.map(x => strip(x, depth + 1));
  if (typeof v.toJSON === "function") return strip(v.toJSON(), depth + 1);
  const out = {};
  for (const k of Object.keys(v)) if (!STRENGTH_KEYS.has(k)) out[k] = strip(v[k], depth + 1);
  return out;
}

// Cuts a chrome read down for a non-admin, and takes Giving strength out of
// every answer for someone without the tick. Wraps res.json once.
function shapeAnswers(req, res) {
  const user = req.user || {};
  const chrome = !isAdmin(user) && ruleFor(req.method, patternOf(req)) === "billing_chrome" ? CHROME_KEEPS[patternOf(req)] : null;
  const scrub = !hasMajorGifts(user);
  if (!chrome && !scrub) return;
  const json = res.json.bind(res);
  res.json = body => {
    let out = body;
    if (chrome && out && typeof out === "object" && !Array.isArray(out) && res.statusCode < 300) {
      out = Object.fromEntries(chrome.filter(k => k in out).map(k => [k, out[k]]));
    }
    if (scrub) out = strip(out);
    return json(out);
  };
}

// ── ATLAS ──────────────────────────────────────────────────────────────────
// Atlas answers only from pages the asker can open. A question about one it
// can't is refused in one sentence, before any read or model.
const ATLAS_BILLING = /\b(billing|our subscription|steward'?s? (plan|price|bill|invoices?|subscription)|what (do we pay|does steward cost)|how much (do we pay|does steward cost)|setup fee|our plan('?s)? price)\b/i;
// Not "wealth" (an admin can open Wealth Scores to the team: WEALTH-1 answers those) and not "portfolio" (ACCESS-3's own card).
const ATLAS_MG = /\b(pipeline|open asks?|major gifts? (page|pipeline|dashboard|card)|moves management|room to give|screening results?|prospect briefs?|giving strength|generosity scores?|care plans?)\b/i;
const MAJOR_GIFTS_LINE = "That's on the Major Gifts page, which is for admins and staff with the Major gifts permission, so I can't answer it for you. An admin can tick it for you in Settings → Team.";
function atlasRefusal(text, user) {
  const t = String(text || "");
  if (!isAdmin(user) && ATLAS_BILLING.test(t)) return "Billing is for admins, so I can't answer that for you. Ask an admin on your team about the plan.";
  if (!hasMajorGifts(user) && ATLAS_MG.test(t))
    return MAJOR_GIFTS_LINE;
  return null;
}

module.exports = { ADMIN_ONLY, MAJOR_GIFTS_ONLY, CHROME, CHROME_KEEPS, STRENGTH_KEYS, patternOf, ruleFor, refusalFor, shapeAnswers, strip,
  hasMajorGifts, isAdmin, atlasRefusal, MAJOR_GIFTS_LINE, took, needsMajorGifts, doorTook, alsoTook, lacks, registerWealth, wealthClosed };
