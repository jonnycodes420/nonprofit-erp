// server/core/namesOnFile.js · FIX-277. THE NAMES ON FILE AN EMAIL CAN CARRY: the person's, the organization's, and any campaign, fund or
// event whose name has a mark in it that a field could have ("Gala [Event]"). server/shared/emailLeft.js asks which words are a name.
"use strict";
const FILE_NAMES = `SELECT 'person' AS kind, d.name, d.salutation AS other FROM donors d WHERE d.org_id = ? AND d.id = ?
  UNION ALL SELECT 'org', name, legal_name FROM orgs WHERE id = ?
  UNION ALL SELECT 'other', name, NULL FROM campaigns WHERE org_id = ? AND name ~ '[]{}«»<>*%[]'
  UNION ALL SELECT 'other', name, NULL FROM funds WHERE org_id = ? AND name ~ '[]{}«»<>*%[]'
  UNION ALL SELECT 'other', name, NULL FROM events WHERE org_id = ? AND name ~ '[]{}«»<>*%[]'`;
const namesOnFile = (query, orgId, donorId) => query(FILE_NAMES, [orgId, donorId || "", orgId, orgId, orgId, orgId]);

module.exports = { namesOnFile };
