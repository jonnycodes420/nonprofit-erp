// server/core/phone/words.js · FIX-119. WHAT AN ALERT SAYS, AND WHAT A STRANGER MAY READ OFF IT.
//
// A phone on a table shows an alert to anybody, so names start off, and then no line names a person: not the donor, not a
// page called after one, never a meeting's title. Nothing else goes in: no email, phone number, address, note, history or
// wealth. Every alert is { title, body, url } and shows.
"use strict";
const { formatCentsPlain: usd } = require("../../money/cents");
const enc = encodeURIComponent, N = x => Number(x || 0).toLocaleString("en-US");
// "A $1,500 gift", "An $800 gift": the word before an amount goes by how the amount is said.
const a = cents => { const first = Math.floor(cents / 100).toLocaleString("en-US").split(",")[0]; return `${/^8|^(11|18)$/.test(first) ? "An" : "A"} ${usd(cents)}`; };
const BELL = "/dashboard?bell=1";
const count = (n, one, many) => `${N(n)} ${n === 1 ? one : many}`;
const person = (id, anchor) => `/donors/${enc(id)}${anchor ? `#${enc(anchor)}` : ""}`;

// A page's title is typed by staff, and "Team Whitfield" can't be told from "Team Harbor" by looking. So with names off a title
// is said only when the whole of it is one of these ordinary phrases ("Winter Drive", "Annual Fund 2027"), and any other page is
// just "Online." A season goes with a drive, an appeal or a campaign, never with a fund: "The Winter Fund" can be a family's.
const ORDINARY = /^(our |the )?((winter|spring|summer|fall|autumn|holiday|year[- ]end|end of year|annual|monthly|general|emergency) (drive|appeal|campaign)|(annual|general|operating|emergency) fund|(annual|monthly) giving|giving tuesday|general donations?)( 20\d\d)?$/i;
const pageToSay = g => (g.page && !g.peer && ORDINARY.test(g.page.trim()) ? g.page.trim() : null);

function gift(g, names) {
  const page = names ? g.page : pageToSay(g), source = names ? g.source : g.company;   // a connection's name is typed too: names off says the company's own ("PayPal")
  const how = g.online ? (page ? `Online, to ${page}. ` : "Online. ") : source ? `From ${source}. ` : "";
  return { title: names && g.name ? `${g.name} gave ${usd(g.cents)}` : `${a(g.cents)} gift came in`, body: `${how}Tap to open it.`, url: person(g.donorId, `gift-${g.giftId}`) };
}
const refund = (g, names) => ({ title: names && g.name ? `${usd(g.cents)} was refunded to ${g.name}` : `${a(g.cents)} refund was made`, body: "Tap to open the gift.", url: person(g.donorId, `gift-${g.giftId}`) });
const card = (f, link, names) => ({ title: names && f.name ? `${f.name}’s monthly gift was declined` : "A monthly gift was declined", body: `${f.cents > 0 ? `${usd(f.cents)} a month. ` : ""}Tap to open the plan.`, url: person(f.donorId, link && link.anchor) });
const imported = (i, own) => {
  const people = i.people ? count(i.people, "person", "people") : "", gifts = i.gifts ? count(i.gifts, "gift", "gifts") : "";
  return { title: own ? "Your import finished" : "An import finished", body: people || gifts ? `${[people, gifts].filter(Boolean).join(" and ")} added.` : "No new people or gifts.", url: `/app/settings?section=imports&import=${enc(i.importId)}` };
};
const meeting = (m, who, clock, day, names) => ({ title: `${names && who ? who.name : "A meeting"} at ${clock}`, body: who ? "Tap for the brief." : "Tap to open it.", url: who ? `/donors/${enc(who.id)}?brief=1` : `/app/calendar?day=${enc(day)}` });
// Several of a kind as one. `when` is "overnight", "this hour" or "over the last two hours"; `list` is her gift
// size, and whether only her own people's gifts count, when the bell itself would list other gifts than these.
const MANY = { gift: ["gift came in", "gifts came in"], refund: ["refund was made", "refunds were made"], card_failed: ["monthly gift was declined", "monthly gifts were declined"] };
const many = (kind, n, cents, when, list) => ({ title: `${count(n, ...MANY[kind])} ${when}`, body: `${kind === "card_failed" ? "" : `${usd(cents)} in all. `}Tap to see them.`, url: list ? `${BELL}&size=${list.size}${list.mine ? "&mine=1" : ""}` : BELL });
const test = () => ({ title: "Alerts are working", body: "This is a test from Steward.", url: "/app/settings?section=preferences&subtab=notifications" });

module.exports = { gift, refund, card, imported, meeting, many, test, pageToSay };
