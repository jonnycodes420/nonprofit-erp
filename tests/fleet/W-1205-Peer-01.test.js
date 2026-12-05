// fleet: "'Turn it on' enables P2P immediately with no confirmation, and no disable control exists anywhere afterward."
// fixed by: SAFE-4
// inputs: a made-up giving page with peer-to-peer on and two supporter pages; Turn off, Undo; then a gift through one page and Turn off again
//
// SAFE-4 item 3. Turn off unpublishes the supporter pages and stops the page being peer-to-peer, Undo puts each
// back, and Turn off refuses (saying how many) while a supporter page has a gift. Red on main: the route is a 404.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1205pp";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Peer-01 (test)");
  const pg = await api("POST", "/giving-pages", tok, { title: "Walk page for supporters", p2pEnabled: true });
  const pageId = pg.body && (pg.body.id || (pg.body.page && pg.body.page.id));
  await q(`UPDATE giving_pages SET status='active' WHERE id=$1`, [pageId]);
  const f1 = await api("POST", `/giving-pages/${pageId}/fundraisers`, tok, { name: "Bryony Castell", email: "bryony.castell@fleet.invalid" });
  const f2 = await api("POST", `/giving-pages/${pageId}/fundraisers`, tok, { name: "Cato Meldrum", email: "cato.meldrum@fleet.invalid" });
  const fid = r => r.body && (r.body.id || (r.body.fundraiser && r.body.fundraiser.id));
  ok("a peer-to-peer page with two supporter pages", !!pageId && !!fid(f1) && !!fid(f2), { pg: pg.body, f1: f1.body });
  const st = async () => (await q(`SELECT p2p_enabled FROM giving_pages WHERE id=$1`, [pageId]))[0].p2p_enabled;
  const live = async () => (await q(`SELECT COUNT(*)::int AS n FROM peer_fundraisers WHERE giving_page_id=$1 AND status='active'`, [pageId]))[0].n;

  const off = await api("POST", `/giving-pages/${pageId}/p2p/off`, tok);
  ok("Turn off: not peer-to-peer, both supporter pages unpublished, with Undo", off.status === 200 && (await st()) === false && (await live()) === 0 && !!off.body.undo, off.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "effect_p2p_off");
  ok("Recent changes lists it with Undo", rc.length === 1 && /Turned off peer-to-peer for Walk page for supporters and unpublished 2 supporter pages/.test(rc[0].sentence), rc);
  const un = await api("POST", off.body.undo.path, tok, {});
  ok("Undo: peer-to-peer on again and both pages published", un.status === 200 && (await st()) === true && (await live()) === 2, un.body);

  const d = await person(tok, "Dorcas Velland");
  const g = await give(tok, d, { amount: 40, date: require("../clock").civilDay(undefined, "America/New_York") });
  await q(`UPDATE gifts SET peer_fundraiser_id=$1, giving_page_id=$2 WHERE id=$3`, [fid(f1), pageId, g]);
  const off2 = await api("POST", `/giving-pages/${pageId}/p2p/off`, tok);
  ok("with a gift through a supporter page, Turn off refuses and says how many", off2.status === 409 && off2.body.pages === 1 && off2.body.gifts === 1
    && /1 supporter page has 1 gift/.test(off2.body.sentence || "") && (await st()) === true && (await live()) === 2, off2.body);
});
