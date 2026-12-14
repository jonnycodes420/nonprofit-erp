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
  // LANDING-6 (#714) moved /about to front/Inner.jsx (FrontAbout) and says how a price is given on /pricing.
  const read = (...p) => fs.readFileSync(path.join(__dirname, "..", "..", "client", "src", "marketing", ...p), "utf8");
  const about = read("front", "Inner.jsx"), pricing = read("pages", "pricing.jsx");
  ok("/about still draws from front/Inner.jsx", /export function FrontAbout|export const FrontAbout/.test(about) && /What we believe/.test(about));
  ok("/about no longer says prices are on the website", !/Prices on the website/i.test(about));
  ok("/pricing says how a price is given: on the call, in writing before signing", /you see the price in writing before you sign\./.test(pricing));
});
