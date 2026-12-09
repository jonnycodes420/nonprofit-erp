// fleet: "The help article calls the profile tab 'Gifts & pledges'; the tab is 'Giving'."
// fixed by: HONEST-10
// inputs: every help article (shared/help/articles.json) and the support agent's committed index (support/index.json), against the donor profile's own tab list (client/src/components/profile/profileShared.jsx PROFILE_TABS)
//
// HONEST-10 item 5. PROFILE-2 folded Gifts & pledges, Funds and Asks & pipeline into one tab, Giving, and the five help
// articles that send a person to record a gift, send a receipt or a statement, or tick Acknowledgement sent still said
// "Gifts & pledges". The donor-profile article listed ten tabs the profile no longer has. Red on main: six passages
// named "Gifts & pledges", and the article's tab list named Overview, Funds and Related.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

run(async () => {
  const src = fs.readFileSync(path.join(ROOT, "client/src/components/profile/profileShared.jsx"), "utf8");
  const block = src.slice(src.indexOf("const PROFILE_TABS = ["), src.indexOf("];", src.indexOf("const PROFILE_TABS = [")));
  const tabs = [...block.matchAll(/\["[a-z]+", "([^"]+)"\]/g)].map(m => m[1]);
  ok("setup: the profile's tabs read from its own list", tabs.includes("Giving") && tabs.length >= 7, tabs);
  const articles = fs.readFileSync(path.join(ROOT, "shared/help/articles.json"), "utf8");
  const index = fs.readFileSync(path.join(ROOT, "support/index.json"), "utf8");
  ok("no help article names the old Gifts & pledges tab", !/Gifts & pledges/i.test(articles), (articles.match(/.{0,60}Gifts & pledges.{0,40}/gi) || []).slice(0, 3));
  ok("nor does the support agent's index, which answers from them", !/Gifts & pledges/i.test(index), (index.match(/.{0,60}Gifts & pledges.{0,40}/gi) || []).slice(0, 3));
  const said = (articles.match(/The tabs are Activity[^.]*\./) || [""])[0];
  const named = said.replace(/^The tabs are /, "").replace(/, with Volunteer.*$/, "").replace(/\.$/, "").split(/, | and /);
  ok("the donor-profile article lists the profile's own tabs, in order", JSON.stringify(named) === JSON.stringify(tabs), { said, tabs });
});
