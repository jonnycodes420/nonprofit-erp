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

// A page that is for or about somebody, or named for them.
const ABOUT_SOMEBODY = /\b(memor(y|ial|iam)|honou?r(ing|s)?|tribute|remember(ing)?|celebrat\w*|birthday|wedding|anniversary|funeral|legacy|love of|life of|mr|mrs|ms|dr|rev)\b|['’]s?\b/i;
// Words that name nobody.
const SMALL = new Set("the a an and of for to in on at our your fund drive gift gifts giving general annual winter spring summer fall autumn year end".split(" "));
// The page's name when names are off, or null: not a person's own fundraiser, nothing that says it is for somebody, and no
// word in it that is part of the name of anybody on file.
async function pageToSay(query, orgId, gift) {
  if (!gift.page || gift.peer || ABOUT_SOMEBODY.test(gift.page)) return null;
  const words = [...new Set(gift.page.toLowerCase().split(/[^\p{L}]+/u).filter(w => w.length > 1 && !SMALL.has(w)))];
  if (!words.length) return gift.page;
  const [hit] = await query(`SELECT 1 FROM donors d WHERE d.org_id = ?
      AND regexp_split_to_array(LOWER(COALESCE(d.name, '')), '[^[:alpha:]]+') && ?::text[] LIMIT 1`, [orgId, words]);
  return hit ? null : gift.page;
}

async function gift(query, orgId, g, names) {
  const page = names ? g.page : await pageToSay(query, orgId, g);
  const how = g.online ? (page ? `Online, to ${page}. ` : "Online. ") : g.source ? `From ${g.source}. ` : "";
  return { title: names && g.name ? `${g.name} gave ${usd(g.cents)}` : `${a(g.cents)} gift came in`, body: `${how}Tap to open it.`, url: person(g.donorId, `gift-${g.giftId}`) };
}
const refund = (g, names) => ({ title: names && g.name ? `${usd(g.cents)} was refunded to ${g.name}` : `${a(g.cents)} refund was made`, body: "Tap to open the gift.", url: person(g.donorId, `gift-${g.giftId}`) });
const card = (f, link, names) => ({ title: names && f.name ? `${f.name}’s monthly gift was declined` : "A monthly gift was declined", body: `${f.cents > 0 ? `${usd(f.cents)} a month. ` : ""}Tap to open the plan.`, url: person(f.donorId, link && link.anchor) });
const imported = (i, own) => {
  const people = i.people ? count(i.people, "person", "people") : "", gifts = i.gifts ? count(i.gifts, "gift", "gifts") : "";
  return { title: own ? "Your import finished" : "An import finished", body: people || gifts ? `${[people, gifts].filter(Boolean).join(" and ")} added.` : "No new people or gifts.", url: `/app/settings?section=imports&import=${enc(i.importId)}` };
};
const meeting = (m, who, clock, day, names) => ({ title: `${names && who ? who.name : "A meeting"} at ${clock}`, body: who ? "Tap for the brief." : "Tap to open it.", url: who ? `/donors/${enc(who.id)}?brief=1` : `/app/calendar?day=${enc(day)}` });
// Several of a kind as one. `when` is "overnight" or "this hour"; `size` her gift size, when the bell lists fewer.
const MANY = { gift: ["gift came in", "gifts came in"], refund: ["refund was made", "refunds were made"], card_failed: ["monthly gift was declined", "monthly gifts were declined"] };
const many = (kind, n, cents, when, size) => ({ title: `${count(n, ...MANY[kind])} ${when}`, body: `${kind === "card_failed" ? "" : `${usd(cents)} in all. `}Tap to see them.`, url: size ? `${BELL}&size=${size}` : BELL });
const test = () => ({ title: "Alerts are working", body: "This is a test from Steward.", url: "/app/settings?section=preferences&subtab=notifications" });

module.exports = { gift, refund, card, imported, meeting, many, test, pageToSay };
