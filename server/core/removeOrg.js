// server/core/removeOrg.js · FIX-162. WHAT STOPS AN ORGANIZATION BEING DELETED FOR GOOD, AND THE DELETE ITSELF.
//
// One rule and one delete, for both doors: the super admin's console (server/billing/adminOrgs.js) and
// scripts/ci/admin-clean.js. Core, because it reads the orgs table and empties every table that holds an org's rows.
//
// THE STRIPE ACCOUNT. A donor's monthly plan lives on the organization's own Stripe account and charges a card until
// somebody cancels it. Steward finds the plan's organization by that account, so with the organization gone the card is
// still charged, no gift is saved and nobody can cancel. So an organization that ever connected Stripe is only archived.
// The rule reads stripe_account_id, never stripe_connected: Disconnect in Settings clears the second and keeps the first.
"use strict";
const { sql } = require("../db/sql");
const ORG_KIND = require("../orgs/orgKind");

// Read when called: requiring the pool opens it on DATABASE_URL, and admin-clean settles which database that is first.
const queryTx = (client, q) => require("../db/query").queryTx(client, q);
const runTx = (client, q) => require("../db/query").runTx(client, q);
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

// facts: { payments, realDonors, signed }. Each reason finishes "because …"; the Stripe account's is last, it has a clause of its own.
function deleteBlockers(org, facts) {
  const out = [];
  if (org.stripe_subscription_id) out.push("it has a Stripe subscription");
  if (facts.payments > 0) out.push(`it has ${count(facts.payments, "paid Steward invoice")}`);
  if (facts.realDonors > 0) out.push(`it has ${count(facts.realDonors, "real (non-sample) donor")}`);
  if (facts.signed > 0) out.push("it has a signed order or agreement with Steward");
  if (ORG_KIND.isDemoOrg(org)) out.push("its Kind is Demo");
  if (org.stripe_account_id) out.push("it has connected Stripe, and a donor's card could still be charged through it");
  return out;
}

// The same reasons read inside the delete's own transaction, with the org's row held: a Connect Stripe pressed at the same
// moment either is seen here, or waits and finds no organization. null when the org is already gone. `readFacts` is the
// caller's own read of { payments, realDonors } on this client, once the row is held (platform_payments is billing's table).
async function lockAndReadBlockers(client, orgId, readFacts) {
  const [org] = await queryTx(client, sql`SELECT * FROM orgs WHERE id = ${orgId} FOR UPDATE`);
  if (!org) return null;
  return deleteBlockers(org, await readFacts(client, orgId));
}

// What outlives the org: the audit log (seven years, FIX-12); its redacted copies, without which an erased person's name
// would read in it again (ERASE-3); the numbered erasure records, which the database keeps append-only; the sample-data log.
const KEEP_TABLES = new Set(["fin_audit_log", "fin_audit_redactions", "erasure_records", "sample_data_audit"]);
// Rows that hang off a login, carry no org_id, and that no foreign key takes with it.
const LOGIN_TABLES = ["password_reset_tokens", "mfa_email_codes", "mfa_trusted_browsers", "user_devices"];
const STILL_POINTED_AT = new Set(["23503", "23001"]);   // foreign_key_violation, restrict_violation

async function orgTables(client) {
  const rows = await queryTx(client, sql`SELECT c.table_name, c.column_name FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
     WHERE c.column_name IN ('org_id', 'org_key') AND c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
     ORDER BY c.column_name = 'org_key', c.table_name`);   // org_key last: the triggers' own notes
  return rows.filter(r => !KEEP_TABLES.has(r.table_name));
}
const empty = (client, t, orgId) => runTx(client, sql`DELETE FROM ${sql.ident(t.table_name)} WHERE ${sql.ident(t.column_name)} = ${orgId}`);

// Every row of the org, or none: it runs in the CALLER'S transaction and throws when it can't finish, so that rolls back.
// The tables are read from the database, never from a list somebody has to remember, and emptied in passes: one that
// another table still points into waits for the next pass. Any other refusal ends it at once.
async function removeOrg(client, orgId) {
  const tables = await orgTables(client);
  for (const t of LOGIN_TABLES)
    await runTx(client, sql`DELETE FROM ${sql.ident(t)} WHERE user_id IN (SELECT id FROM users WHERE org_id = ${orgId})`);
  let left = tables;
  while (left.length) {
    const next = [];
    for (const t of left) {
      await client.query("SAVEPOINT whole_delete");
      try { await empty(client, t, orgId); }
      catch (e) {
        if (!STILL_POINTED_AT.has(e.code)) throw e;
        await client.query("ROLLBACK TO SAVEPOINT whole_delete");
        next.push(t);
      }
      await client.query("RELEASE SAVEPOINT whole_delete");
    }
    if (next.length === left.length) throw new Error(`something else still points at its rows in ${next.map(t => t.table_name).join(", ")}`);
    left = next;
  }
  await runTx(client, sql`DELETE FROM orgs WHERE id = ${orgId}`);
  // Deleting writes too: triggers note each change in org_changes, the org's own row included, and keep sums up to date.
  // So once more round, the notes last. A table with a foreign key to orgs is empty by now, or that last line had failed.
  for (const t of tables) await empty(client, t, orgId);
}

module.exports = { deleteBlockers, lockAndReadBlockers, removeOrg, KEEP_TABLES, LOGIN_TABLES };
