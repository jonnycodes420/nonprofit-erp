// server/core/accountNames.js · FIX-86 item 3. WHOSE ACCOUNT A CONNECTION IS, BY NAME.
//
// Connecting, and the daily check, ask here for the names not known yet. The product that owns the connection reads its
// own (server/qbo/companyName.js registers itself). One that can't be read never stops the connect or the check.
"use strict";
const READERS = [];
const register = fn => { READERS.push(fn); };
async function learn(orgId) {
  if (!READERS.length) require("../boot/signalReaders");
  for (const read of READERS) await Promise.resolve(read(orgId)).catch(e => console.error("[account name]", e.message));
}
module.exports = { register, learn };
