// server/boot/families.js · FIX-173. LOADS THE JOBS THAT MOVED OUT OF helpers-N.js INTO FILES NAMED FOR WHAT THEY DO.
// Wiring only, one require a line (docs/architecture/products.json "wiring"). server.js loads it after the helpers and
// before steps-1, so every function exists before the first statement runs. Each file is server.js's own text, in marked
// blocks: see server/boot/share.js.
require("../reports/metricSnapshots");
require("../shared/auctionPhoto");
require("../mail/mailboxSync");
require("../mail/calendarSync");
require("../billing/orgAccess");
require("../billing/recordBands");
require("../pledges/reminderJob");
