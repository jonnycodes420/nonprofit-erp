// server/db/changes/2026-12-29-fix199.js · FIX-199. WHAT A MONTHLY GIFT'S PLAN HAS BEEN ASKED TO BECOME, while Stripe is answering.
//
// server/give/planChanges.js writes it before it asks Stripe and clears it with the change. One left over is a question
// nobody heard the answer to: the settle job reads the plan back from Stripe and finishes it, or lets it go.
exports.run = async db => {
  await db.query("ALTER TABLE recurring_subscriptions ADD COLUMN IF NOT EXISTS pending_change JSONB");
};
