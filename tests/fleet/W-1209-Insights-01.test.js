// fleet: "Future-gift Next move copy uses present tense ('your first gift in December 2027 is already at work')."
// fixed by: HONEST-11
// inputs: a person whose only gift is dated a year ahead (a scheduled first gift); GET /insights, the "First gift, no second yet" card
//
// HONEST-11 item 6. The second-gift move thanked a first gift as "already at work" and said "Here's one thing it did"
// for a gift that had not come in. A first gift dated after today now says it is set for that day and has not come in,
// and the words to say thank the donor for it ahead. Red on main: the item read "is already at work".
"use strict";
const { ok, api } = require("../helpers");
const { run, freshOrg, person, give } = require("./lib/org");

const ORG = "org_fleet_w1209in";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Future Gift Org");
  const year = new Date().getUTCFullYear() + 1;
  const ahead = await person(tok, "Fern Futuregift");
  await give(tok, ahead, { amount: 40, date: `${year}-12-01` });
  const past = await person(tok, "Paz Pastgift");
  const d = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
  await give(tok, past, { amount: 30, date: d });

  const r = await api("GET", "/insights", tok);
  const card = ((r.body && r.body.cards) || []).find(c => c.kind === "second_gift");
  const itemOf = id => card && card.items.find(i => (i.ids || []).includes(id) || i.lead === id);
  const f = itemOf(ahead), p = itemOf(past);
  ok("setup: both people are on the First gift, no second yet card", !!f && !!p, card && card.items.map(i => i.name));
  const fSay = f && f.how && f.how.say || "";
  ok("a first gift dated ahead is not 'already at work'", !!f && !/already at work|one thing it did/.test(fSay), fSay);
  ok("it says the gift is set for its month and has not come in", !!f && /set for December \d{4}/.test(fSay) && /hasn't come in yet/.test(f.what), { what: f && f.what, fSay });
  ok("a first gift already in keeps its words", !!p && /already at work/.test(p.how.say) && /Nothing since\./.test(p.what), p && p.how.say);
});
