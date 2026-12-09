// fleet: "Clicking the $75 on Walk page mwtwyt8w opens a dialog showing only '$75' and the fragment 'page is required.'
// No rows, no total, no CSV."
// fixed by: MONEY-2
// inputs: a giving page with two gifts through it ($50 and $25, made-up donors), Fundraising > Campaigns & pages >
// Giving pages & forms > the page's Raised through this page figure, click the amount
//
// Reproduced on staging (org_stagewalk): GET /figures/page-raised/rows?page=1&pageSize=50 answered 400 "page is
// required." The drawer's rows route keeps `page` for paging, so the source's own `page` param (the page id) never
// reached it. The source's param is `gpage` now, and a source naming `page` or `pageSize` refuses boot.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1207p01";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1207-Pages-01 (test)");
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_fleet_w1207p01',$1,'walk-page','Walk page','active')`, [ORG]);
  for (const [n, amt] of [["Rosalind Featherby", 50], ["Ignatius Hallowell", 25]]) {
    const g = await give(tok, await person(tok, n), { amount: amt, date: "2026-12-06", paymentMethod: "card" });
    await q(`UPDATE gifts SET giving_page_id='gp_fleet_w1207p01' WHERE id=$1 AND org_id=$2`, [g, ORG]);
  }
  const pages = (await api("GET", "/giving-pages", tok)).body;
  const page = (Array.isArray(pages) ? pages : (pages && (pages.pages || pages.rows)) || []).find(p => p.id === "gp_fleet_w1207p01") || {};
  const src = page.raised_source;
  ok("the page's Raised figure names its rows' source", !!src && src.key === "page-raised" && src.params && src.params.gpage === "gp_fleet_w1207p01", src);
  const qs = new URLSearchParams({ ...(src && src.params), page: "1", pageSize: "50" }).toString();
  const rows = await api("GET", `/figures/page-raised/rows?${qs}`, tok);
  const list = (rows.body && rows.body.rows) || [];
  ok("clicking $75 opens its rows: two gifts, $75 in all, never 'page is required.'", rows.status === 200 && list.length === 2
    && Math.round(list.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) === 7500 && !/page is required/.test(JSON.stringify(rows.body)), { status: rows.status, body: JSON.stringify(rows.body).slice(0, 300) });
  const csv = await api("GET", `/figures/page-raised/export.csv?${new URLSearchParams(src && src.params).toString()}`, tok);
  ok("…and its CSV", csv.status === 200 && /Rosalind Featherby/.test(typeof csv.body === "string" ? csv.body : JSON.stringify(csv.body)), csv.status);
});
