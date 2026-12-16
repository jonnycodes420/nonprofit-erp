// shared/numbers/memberRows.js · HONEST-16 item 3. WHOSE MEMBERSHIPS ARE COUNTED, ONCE.
//
// Fleet, 16 Dec: "headline and dialogs read Active 2 / Canceled 8 while the list and levels read Active 4 / Canceled 9."
// Four readers had four rules: the headline and its dialogs left out people in the Trash, the list left out erased
// people, the levels left out nobody, the by-level report left out erased people only. Two active members and one
// canceled one on the walk org are people in the Trash.
//
// One rule: a membership is counted while its person is on file: not in the Trash, not merged away, not erased. The
// headline, its dialogs, the list and its PDF, the level rows, the member reports and the membership page's goal all
// read it. What it leaves out is said under the headline (server/memberships/memberCounts.js), so a restore explains itself.
"use strict";
const { IN_TRASH } = require("./trash");

const STATUSES = ["active", "grace", "lapsed", "cancelled"];
// SQL, `d` the person's donors row, joined:
const ON_FILE = (d = "d") => `(${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL)`;
// SQL, the person by id, for a query with no donors row of its own:
const ON_FILE_ID = id => `EXISTS (SELECT 1 FROM donors mf WHERE mf.id = ${id} AND ${ON_FILE("mf")})`;

// SQL, the person by id is in the Trash: named beside the counts, never in them.
const IN_TRASH_ID = id => `EXISTS (SELECT 1 FROM donors mt WHERE mt.id = ${id} AND ${IN_TRASH("mt")})`;

module.exports = { STATUSES, ON_FILE, ON_FILE_ID, IN_TRASH_ID };
