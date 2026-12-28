// server/majorGifts/draftedSteps.js · FIX-167. Which steps of somebody's sequence became a draft while the organization's email was
// off, by step_order (server/outreach/sendsOff.js writes them, keyed on it). Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/enrolledPerson").register(async (q, orgId, enrollmentId) =>
  (await q("SELECT milestone_key FROM milestone_drafts WHERE org_id = ? AND sequence_enrollment_id = ? AND source = 'sequence'", [orgId, enrollmentId]))
    .map(r => parseInt(String(r.milestone_key).split(":").pop(), 10)));
