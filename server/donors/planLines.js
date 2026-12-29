// server/donors/planLines.js · FIX-199. WHAT A CHANGE TO A MONTHLY GIFT LEAVES ON THE PERSON.
//
// server/give/planChanges.js owns the plan. The person and their timeline are Core's, so it writes them
// here, on the change's own transaction: the plan's row and its line are saved together, or neither is.
//   record(client, …)   the line, and the person's stored plan status
//   who(orgId, id)      the person a change is about
//   onTerm({ named, unhook })   a membership's own part: does this plan renew one, and let go of it (server/memberships/planTerm.js)
"use strict";
const { query, queryTx, runTx } = require("../../db");
const { orgToday } = require("../../shared/numbers/orgTime");
const { newId } = require("../shared/newId");

let TERM = null;
const onTerm = t => { TERM = t; };
const term = () => { if (!TERM) require("../boot/signalReaders"); return TERM; };

async function record(client, { orgId, donorId, status = null, line = null }) {
  if (!donorId) return;
  if (status) await runTx(client, "UPDATE donors SET stripe_subscription_status = ?, updated_at = NOW() WHERE id = ? AND org_id = ?", [status, donorId, orgId]);
  if (line) {
    const [o] = await queryTx(client, "SELECT timezone FROM orgs WHERE id = ?", [orgId]);
    await runTx(client, `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata) VALUES (?,?,?,'note',?,?,?,?,?)`,
      [newId("i"), orgId, donorId, line.note, orgToday({ timezone: o && o.timezone }), line.by.id, line.by.name, line.meta ? JSON.stringify(line.meta) : null]);
  }
}

const who = async (orgId, donorId) => (await query("SELECT id, name, email, assigned_to FROM donors WHERE id = ? AND org_id = ?", [donorId, orgId]))[0] || null;
const stripeOrg = async orgId => (await query("SELECT id, name, org_slug, timezone, stripe_account_id FROM orgs WHERE id = ?", [orgId]))[0] || null;

module.exports = { record, who, stripeOrg, onTerm, term };
