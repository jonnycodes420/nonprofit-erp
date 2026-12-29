// server/core/emailToolPeople.js · FIX-159. THE NAMES BEHIND A NUMBER ON THE EMAIL TOOL'S SETTINGS.
// Who may go to Mailchimp or Constant Contact is Outreach's to say (server/finance/emailMarketing.js hands its reader over when
// it is mounted), and the figure's rows are Core's (server/figures/mail.js).
"use strict";
let reader = null;
module.exports = { onMarked: fn => { reader = fn; }, markedIn: async (orgId, groups) => (reader ? reader(orgId, groups) : []) };
