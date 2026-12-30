// server/core/planTold.js · FIX-151, FIX-161. WILL STEWARD EMAIL THEM THAT THEIR PLAN IS CANCELED?
//
// Said by the confirm before the press, on Recurring, in the Trash and in the box that erases somebody, and asked again by the
// cancel itself. The mail gates read only people on file, so the person's own marks are read here; the gates still decide after.
"use strict";
const offFile = r => !!(r.in_trash || r.erased);
const mayTell = r => !!r.donor_email && !r.erased && !r.is_sample && !r.deceased && !r.email_unreachable && !r.auto_email_never;

// The send's own gate is Outreach's: server/mail/sendPlan.js registers it here.
let SEND = null;
const onSend = s => { SEND = s; };
// Would the send gate let this one go now? { orgId, kind, to }
const wouldGo = async o => { if (!SEND) require("../boot/signalReaders"); return SEND.wouldGo(o); };

// `rows`: plans or people, each with an id, donor_id, donor_email and the person's marks. The ids of those who would be emailed.
async function whoIsTold(orgId, rows, mailDecision) {
  const told = new Set();
  await Promise.all(rows.filter(mayTell).map(async r => {
    if ((await mailDecision("recurring_change", r.donor_email, orgId, { donorId: r.donor_id })).send && await wouldGo({ orgId, kind: "recurring_change", to: r.donor_email })) told.add(r.id);
  }));
  return told;
}

module.exports = { offFile, mayTell, onSend, wouldGo, whoIsTold };
