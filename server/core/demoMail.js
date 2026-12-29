// server/core/demoMail.js · FIX-252. WHO A DEMONSTRATION ORGANIZATION'S ACCOUNT MAIL MAY REACH (rule 5 of
// server/mail/mailPolicy.js, which asks this at the one mail gate; server/org/inviteMail.js, server/give/portal.js and
// routes/setup.js ask it first, so their screens can say nothing was sent). In core because three products ask it.
"use strict";
const { isDemoOrg, isInternalEmail } = require("../orgs/orgKind");

// A closed list: mail whose words nobody in the organization can change. Any other kind, one added later included, goes
// only to Steward's own people. An address that isn't plainly one address, or no address at all, is a no.
const OPEN_KINDS = new Set(["password_reset", "two_factor", "mail_test"]);
const ONE_ADDRESS = /^(?:[^<>@,;]*<([^\s<>@,;"]+@[^\s<>@,;"]+)>|([^\s<>@,;"]+@[^\s<>@,;"]+))$/;

function demoMayEmail(kind, to) {
  if (OPEN_KINDS.has(String(kind || ""))) return true;
  const list = [to].flat().map(a => String(a == null ? "" : a).trim()).filter(Boolean);
  return list.length > 0 && list.every(a => { const m = ONE_ADDRESS.exec(a); return !!m && isInternalEmail(m[1] || m[2]); });
}
// True when `org` is a demonstration organization and this message may not leave it.
const demoHolds = (org, kind, to) => isDemoOrg(org) && !demoMayEmail(kind, to);
// Everybody a message would reach: To, Cc and Bcc.
const recipientsOf = opts => (opts ? [opts.to, opts.cc, opts.bcc].flat().filter(Boolean) : []);

module.exports = { demoMayEmail, demoHolds, recipientsOf };
