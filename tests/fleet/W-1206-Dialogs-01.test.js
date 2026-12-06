// fleet: "Fundraising > Campaigns > New campaign: with ANY unsaved change, Cancel, the Close button, Escape and a backdrop click all do nothing and no unsaved changes prompt appears."
// fixed by: SAFE-5
// inputs: the New campaign dialog's code and the shared Modal's (the browser check is smoke-walk's dialog leg, tests/lib/dialogLeave.js)
//
// The campaign dialog asked with window.confirm, which a blocked or automated browser answers "no" unseen, so every way
// out did nothing. Now the shared Modal asks "Leave without saving?" in Steward's own dialog for every dialog
// (client/src/lib/modalGuard.js). Red on main: CampaignModal calls window.confirm and Modal has no guard.
"use strict";
const fs = require("fs"), path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

const SRC = f => fs.readFileSync(path.join(__dirname, "../../client/src", f), "utf8");
run(async () => {
  const fr = SRC("components/Fundraising.jsx"), sh = SRC("components/shared.jsx"), mg = SRC("lib/modalGuard.js"), hook = SRC("lib/useModalGuard.js");
  const campaign = fr.slice(fr.indexOf("function CampaignModal"), fr.indexOf("function CampaignModal") + 6000);
  ok("the New campaign dialog no longer asks through window.confirm", campaign.length > 100 && !/window\.confirm\(/.test(campaign), null);
  ok("the shared Modal routes Escape, the backdrop, the ✕ and Cancel/Close through the leave question",
    /useModalGuard/.test(sh) && /makeModalGuard/.test(hook) && /requestClose\(\)/.test(sh) && /onClickCapture/.test(sh) && /askLeave/.test(mg) && /cancel\|close/.test(mg), null);
});
