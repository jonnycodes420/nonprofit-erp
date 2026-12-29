// shared/ownAccount.cjs · FIX-172. A PERSON'S OWN ACCOUNT AND SESSION, NAMED ONCE.
//
// What anybody signed in may do for themselves, whatever their role: sign out, switch organization, accept an
// invitation, and keep their own password, profile, two-factor, sessions, notices, bell, morning email, layouts and look.
// Three rules read it: a volunteer coordinator's (server/auth/auth.js), a viewer's (shared/viewOnly.js) and that of staff
// who see only their own people (server/auth/portfolioRoutes.js). Each used to keep its own list, and they disagreed.
//
// Exact method and whole path, never a prefix; ":id" is one path segment. Nothing here may read or change anything but the
// person's own account: a route that does is declared in those three files, not here. A new /me route is refused to a
// coordinator and to a portfolio user until it is added (tests/access1-roles.test.js names it).
// CommonJS (.cjs: shared/ is ES modules): the server requires it, Vite converts it for the browser (client/vite.config.js).
"use strict";

const OWN_ACCOUNT = [
  "POST /auth/logout", "POST /auth/switch-org", "POST /auth/invite/accept",
  "GET /me", "GET /me/orgs", "GET /me/portfolio-routes",
  "GET /me/profile", "PUT /me/profile", "POST /me/password",
  "GET /me/mfa", "POST /me/mfa/setup", "POST /me/mfa/enable", "POST /me/mfa/email-code", "POST /me/mfa/disable", "POST /me/mfa/recovery-codes",
  "GET /me/sessions", "POST /me/sessions/:id/sign-out", "POST /me/sessions/sign-out-others",
  "PUT /me/notification-prefs", "GET /me/bell-prefs", "PUT /me/bell-prefs", "POST /me/bell-seen",
  "GET /me/morning-email", "POST /me/morning-email/test",
  "GET /me/home-layout", "PUT /me/home-layout", "DELETE /me/home-layout",
  "GET /me/nav-layout", "PUT /me/nav-layout", "DELETE /me/nav-layout", "PUT /me/appearance",
  "GET /me/phone-alerts", "PUT /me/phone-alerts", "POST /me/phone-alerts/devices", "POST /me/phone-alerts/here",
  "DELETE /me/phone-alerts/devices/:id", "POST /me/phone-alerts/test",
  "POST /perf/page-ready",   // how long a page took: its name and milliseconds
];

// FIX-119: phone alerts are about gifts, so a volunteer coordinator has none. They may read that there are none, and a
// browser they sign in on still says so, which ends the alerts of whoever used it before.
const NOT_FOR_COORDINATOR = new Set(["PUT /me/phone-alerts", "POST /me/phone-alerts/devices", "DELETE /me/phone-alerts/devices/:id", "POST /me/phone-alerts/test"]);

// "METHOD /path/:id" lines as one question: does this method and path match a line, whole?
function matcher(lines) {
  const rules = lines.map(l => { const [m, p] = l.split(" "); return [m, new RegExp("^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-z]+/gi, "[^/?#\\\\]+") + "$")]; });
  return (method, path) => {
    const m = String(method || "GET").toUpperCase(), p = String(path || "").split("?")[0].replace(/\/+$/, "");
    return rules.some(([rm, re]) => rm === (m === "HEAD" ? "GET" : m) && re.test(p));
  };
}
const isOwnAccount = matcher(OWN_ACCOUNT);
const isCoordinatorsOwn = matcher(OWN_ACCOUNT.filter(l => !NOT_FOR_COORDINATOR.has(l)));

module.exports = { OWN_ACCOUNT, matcher, isOwnAccount, isCoordinatorsOwn };
