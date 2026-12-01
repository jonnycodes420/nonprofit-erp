// fleet: "/about claims 'Prices on the website' in its Honest by default section"
// fixed by: HONEST-6
// inputs: the public /about page's "What we believe" section, read as a buyer reads it (the page's own source, which the prerender serves)
//
// HONEST-6 item 1. /pricing publishes no price, by Jonathan's decision of 23 Nov (every visit ends in a call with him), so
// "Prices on the website" was a claim the product doesn't back. The belief now says how a price is given. Red on main: the
// sentence was there.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "client", "src", "marketing", "pages", "why.jsx"), "utf8");
  ok("/about no longer says prices are on the website", !/Prices on the website/i.test(src));
  ok("/about's Honest by default says how a price is given: one call, in writing before signing", /Your price comes from one call with the founder, in writing before you sign\./.test(src));
});
