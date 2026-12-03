// fleet: "Headcounts: people 132 vs 130, donors 73 vs 72 ... fiscal year givers 57 vs 56 ... a contacts question answered with the people count (132 vs 58). Unthanked gifts 267 vs the queue's 198 / $26,360.70."
// fixed by: ATLAS-15
// inputs: Atlas prompts: "How many people do we have?", "How many donors do we have?", "How many contacts do we have?", "How many people gave this fiscal year?", "How many gifts are waiting to be thanked?" (made-up people in the test's own org)
//
// Each count is now the screen's own: Everyone, Donors and Contacts (GET /donors?roleCounts=1), the Annual report's
// givers, Acknowledgments' backlog with its dollars. Each answer names the screen it matches.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1202a02";
const first = s => { const m = /([\d,]+)/.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1202-Atlas-02 (test)");
  const d1 = await person(tok, "Esme Calloway", { personTypes: ["donor"] });
  const d2 = await person(tok, "Jasper Wilde", { personTypes: ["donor"] });
  await person(tok, "Marta Contact", { personTypes: ["contact"] });
  const g = await give(tok, d1, { amount: 120, date: new Date().toISOString().slice(0, 10) });
  await give(tok, d2, { amount: 80.5, date: new Date().toISOString().slice(0, 10) });
  await api("POST", `/gifts/${g}/refund`, tok, { amount: 120, reason: "Returned (test)" });
  const rc = (await api("GET", "/donors?roleCounts=1&limit=1", tok)).body.roleCounts;
  const say = async t => (((await askAtlas(tok, t)).lines || [])[0] || {}).line || "";
  const people = await say("How many people do we have?"), donors = await say("How many donors do we have?"), contacts = await say("How many contacts do we have?");
  ok(`people, donors and contacts are the screens' ${rc.everyone}, ${rc.donors}, ${rc.contacts}`, first(people) === rc.everyone && first(donors) === rc.donors && first(contacts) === rc.contacts
    && /Same as the Contacts tab/.test(contacts), { rc, people, donors, contacts });
  const annual = (await api("GET", "/reports/annual?yearMode=fiscal", tok)).body;
  const givers = await say("How many people gave this fiscal year?");
  ok(`fiscal-year givers are the Annual report's ${annual.uniqueDonors} (a gift refunded in full makes nobody a giver)`, annual.uniqueDonors === 1 && first(givers) === 1 && /Same as the Annual report/.test(givers), { givers, annual: annual.uniqueDonors });
  const bk = (await api("GET", "/acknowledgments/backlog", tok)).body.waiting;
  const thanks = await say("How many gifts are waiting to be thanked?");
  ok(`unthanked is Acknowledgments' ${bk.n}, with its dollars`, first(thanks) === bk.n && /\$80\.50/.test(thanks) && /Same as Acknowledgments/.test(thanks), { thanks, bk });
});
