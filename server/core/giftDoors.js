// server/core/giftDoors.js · FIX-118. THE NAME OF THE DOOR A GIFT CAME THROUGH: its giving page, fundraiser or connection.
// Those are Money's records and the bell is Core's, so Money hands over the reader (server/give/giftDoors.js, loaded by
// server/boot/signalReaders.js), as every product does. doorNames(query, orgId, { pages, peers, sources }) → the same three,
// each a Map of id to name, and
// `companies`, a source's id to its company's own name ("PayPal"), since the name of a connection is typed by staff. A name nobody can give is left out, and the bell says less; it never guesses.
"use strict";
let reader = null, loaded = false;
const onDoorNames = fn => { reader = fn; };
const none = () => ({ pages: new Map(), peers: new Map(), sources: new Map(), companies: new Map() });
async function doorNames(query, orgId, ids) {
  if (!ids.pages.length && !ids.peers.length && !ids.sources.length) return none();
  if (!loaded) { loaded = true; require("../boot/signalReaders"); }
  return reader ? reader(query, orgId, ids) : none();
}
module.exports = { onDoorNames, doorNames };
