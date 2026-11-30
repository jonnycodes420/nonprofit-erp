// fleet: "One-time suggested amounts read 25, 50, 999, 250, 500 out of order"
// fixed by: HONEST-2
// inputs: the donation form's One-time amounts typed as 25, 50, 999, 250, 500, saved, then the form read back (made-up data in the test's own org)
//
// GATE-1 backfill. A ladder typed out of order is kept and shown ascending: 25, 50, 250, 500, 999, in the saved draft
// and in what the editor reads back. Before HONEST-2 it was kept in the order typed.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126r02", "Fleet W-1126-Fundraising-02 (test)");
  const put = await api("PUT", "/org-form/page/settings", tok, { settings: { onetimeAmounts: [25, 50, 999, 250, 500] } });
  ok("the ladder saves", put.status === 200, put.body);
  ok("the saved draft holds it ascending: 25, 50, 250, 500, 999", put.body && JSON.stringify(put.body.draftSettings.onetimeAmounts) === "[25,50,250,500,999]", put.body && put.body.draftSettings);
  const back = (await api("GET", "/org-form/page", tok)).body || {};
  const shown = (back.draftSettings || back.settings || {}).onetimeAmounts;
  ok("the form read back shows it ascending too", JSON.stringify(shown) === "[25,50,250,500,999]", { draft: back.draftSettings, settings: back.settings });
});
