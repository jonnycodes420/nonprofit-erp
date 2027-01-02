// server/give/driftAlert.js · BUILD-45 §6.3, on its own since FIX-199. A DONOR STOPPED OR PAUSED THEIR OWN GIFT, SO SOMEBODY CALLS TODAY.
//
// One task due today for whoever looks after them, and one email to that person on staff. The donor portal and Your page both
// call it. A skip of one gift doesn't. The email is once for each change (`key`), so a second pause months later is told too.
"use strict";
const ItemRefs = require("../donors/itemRefs");   // THREAD-2: names in staff email are links
require("../auth/portfolio").registerRecord("recurringplan", { people: `SELECT donor_id AS p FROM recurring_subscriptions WHERE id = ? AND org_id = ?` });   // FIX-232: whose a plan is
const CALL = require("../core/cardFailed");   // Outreach owns the task (server/tasks/cardFailedTask.js)
const { storedCents } = require("../money/cents");
const { orgToday } = require("../../shared/numbers/orgTime");

let T = {};
const mount = tools => { T = tools; };
const PORTAL = { by: ["system:portal-drift", "Donor portal"], where: "from the donor portal", verbs: { stop: "canceled", pause: "paused" },
  title: (name, verb, amt) => `${name} ${verb} their ${amt} recurring gift: reach out today` };
const PAGE = { by: ["system:your-page", "Your page"], where: "on their own page", verbs: { stop: "stopped", pause: "paused" },
  title: (name, verb, amt, note) => `${name} ${verb} their ${amt} gift, on their own page. ${note ? "They wrote a note. " : ""}A call to say thank you is a good next step.` };

//   change  { action: "stop" | "pause", key, detail, amount: the gift in words, note: did they write one }
async function tell(org, donor, sub, { action, key, detail = null, amount = null, note = false }, door = PORTAL) {
  try {
    // FIX-172: an owner who may not hear about giving counts as none, so the task and the email reach an admin who can act.
    const officer = await require("../auth/access").hearsGiving(donor.assigned_to, org.id);
    if (!officer) return;
    const verb = door.verbs[action], amt = amount || (sub.amount != null ? `$${(storedCents(sub.amount) / 100).toLocaleString()}/${sub.interval || "month"}` : "a recurring gift");
    // Due today on the ORG's calendar, because /dashboard/today asks for it that way: on the server's (UTC) a stop in the
    // evening was tomorrow's, and the day view didn't show it when it mattered. Guarded in tests/date-seam.js §7.
    await CALL.changedIt(org.id, { title: door.title(donor.name, verb, amt, note), today: orgToday(org), donorId: donor.id, officer, by: door.by });   // ORG_TZ_SEAM_OK
    // THREAD-2: the person and the monthly gift are links, one button opens them.
    const L = await ItemRefs.links(), base = T.publicAppUrl(), person = { kind: "person", id: donor.id, name: donor.name, email: donor.email };
    const gift = L.refLinkHtml({ kind: "plan", id: sub.id, donorId: donor.id }, base, { label: amt });
    await T.notifyUserOnce({ org, userId: officer.id, email: officer.email, eventKey: `portal:recurring_${action}:${sub.id}:${key}`, channel: "portal_drift", prefKind: "portfolio_gifts",
      subject: `${donor.name} ${verb} their recurring gift`,
      bodyHtml: `<p><strong>${L.refLinkHtml(person, base)}</strong> just ${verb} their ${gift} recurring gift ${door.where}${detail ? " (" + T.escHtmlWf(detail) + ")" : ""}.</p>`
        + "<p>A cancellation the org learns about in minutes is a save opportunity. Suggested next step: a personal call or note today, thank them for their giving, ask nothing, and learn what changed.</p>"
        + L.refButtonHtml(person, base) });
  } catch (e) { console.error("[drift alert]", e.message); }
}

module.exports = { mount, tell, PORTAL, PAGE };
