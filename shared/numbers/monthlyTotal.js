// shared/numbers/monthlyTotal.js · FIX-292. WHAT THESE PEOPLE'S FILE SAYS THEY GIVE EACH MONTH, in cents.
// Never money received: a promise written in a spreadsheet. The preview, the button and the receipt all add it up here.
const monthlyTotalCents = rows => rows.reduce((n, r) => n + (r.cents || 0), 0);

module.exports = { monthlyTotalCents };
