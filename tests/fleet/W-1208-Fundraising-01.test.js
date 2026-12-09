// fleet: "Fundraising overview says 'Live giving pages 1' while 2 pages are live."
// fixed by: HONEST-10
// inputs: an org that can take gifts, with one published giving page, one archived giving page, one Draft and one published volunteer page; the overview's "Live giving pages" tile (GET /fundraising/overview, givingPages) beside the Giving pages list's Live badges (GET /giving-pages, is_live)
//
// HONEST-10 item 3. The tile counted giving pages with status 'active' for an org that can take a gift. The list drew
// "Live" on every page that was not a Draft, so an archived page (whose public address answers "This form is closed.")
// read as live beside a tile that left it out. Both now read one rule (server/give/pageLive.js isLivePage), and the tile
// carries the sentence that says what it counts. Red on main: no is_live on the list, and no definition on the tile.
"use strict";
const { ok, api, q } = require("../helpers");
const { run, freshOrg } = require("./lib/org");

const ORG = "org_fleet_w1208fr01";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Live Pages Org", {
    sql: "UPDATE orgs SET stripe_connected = true, stripe_account_id = 'acct_fleet_w1208fr01', stripe_charges_enabled = true WHERE id = $1" });
  const page = (id, status, kind, published) => q(`INSERT INTO giving_pages (id,org_id,slug,title,status,page_kind,published_at,created_by,created_by_name)
    VALUES ($1,$2,$3,$4,$5,$6,${published ? "NOW()" : "NULL"},'system:test:fleet','Fleet test')`, [id, ORG, id.replace(/_/g, "-"), `Page ${id}`, status, kind]);
  await page("gp_w1208_live", "active", "give", true);
  await page("gp_w1208_arch", "archived", "give", true);
  await page("gp_w1208_draft", "draft", "give", false);
  await page("gp_w1208_vol", "active", "volunteer", true);

  const ov = await api("GET", "/fundraising/overview", tok);
  const gp = ov.body && ov.body.givingPages || {};
  const list = await api("GET", "/giving-pages", tok);
  const liveIds = (list.body || []).filter(p => p.is_live === true).map(p => p.id);
  ok("the list marks exactly one page Live: the published giving page", list.status === 200 && JSON.stringify(liveIds) === JSON.stringify(["gp_w1208_live"]), (list.body || []).map(p => [p.id, p.status, p.is_live]));
  ok("an archived page is not Live in the list", (list.body || []).some(p => p.id === "gp_w1208_arch" && p.is_live === false), (list.body || []).map(p => [p.id, p.is_live]));
  ok("the tile counts the same pages the list marks Live", ov.status === 200 && gp.count === liveIds.length, { count: gp.count, liveIds });
  ok("the tile says what it counts", /^Giving pages that are published and can take a gift now\./.test(gp.definition || ""), gp.definition);
});
