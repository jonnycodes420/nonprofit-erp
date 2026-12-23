// server/qbo/companyName.js · FIX-86 item 3. WHICH QUICKBOOKS COMPANY THIS IS, BY NAME.
//
// Steward held the company's number and read its name only when somebody pressed "Read from QuickBooks", so the card and
// the sync window said "QuickBooks" and never whose. The name is read once when the company is connected, again by the
// daily check, a sync or that button while it is not known, and kept on the connection. It is only ever read from
// QuickBooks. A company that can't be asked leaves it empty, and never stops the connect or the sync.
"use strict";
const { query, run } = require("../../db");

async function save(orgId, realmId, name) {
  if (!name) return;
  await run("UPDATE bookkeeping_connections SET company_name=?, updated_at=NOW() WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected' AND realm_id=? AND company_name IS DISTINCT FROM ?",
    [String(name).slice(0, 200), orgId, String(realmId), String(name).slice(0, 200)]);
}
async function remember(orgId) {
  try {
    const [c] = await query("SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected' LIMIT 1", [orgId]);
    if (!c || !c.realm_id || !c.credentials_sealed || c.company_name) return (c && c.company_name) || null;
    const token = force => require("../../routes/finance").accessTokenFor(orgId, c, "intuit", { force });
    const name = await require("./qboSync").fetchCompanyName({ orgId, realmId: String(c.realm_id), token });
    await save(orgId, c.realm_id, name);
    return name;
  } catch (e) { console.error("[qbo] company name:", e.message); return null; }
}
require("../core/accountNames").register(remember);
module.exports = { remember, save };
