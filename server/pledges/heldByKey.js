// server/pledges/heldByKey.js · FIX-152. The pledges already written under these import keys, and whose they are.
"use strict";
require("../core/atOneEmail").register((query, orgId, keys) =>
  query("SELECT idempotency_key AS k, donor_id FROM pledges WHERE org_id=? AND idempotency_key = ANY(?::text[])", [orgId, keys]));
