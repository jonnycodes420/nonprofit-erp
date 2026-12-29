// tests/lib/unconfirmedNowhere.js · FIX-70 item 5, §F70 of tests/real-shaped.test.js. A GIFT NOBODY HAS CONFIRMED COUNTS,
// RANKS AND SUGGESTS NOTHING, ANYWHERE.
//
// Fleet, 18 Dec: a $9,999,999 unconfirmed gift was out of Lifetime and still in the profile's Highlights, the wealth
// suggestion and Next step. So this asks every GET route Steward has (the live router's own inventory, so a route added
// tomorrow is asked tomorrow), and every figure source, about one org where every other gift is under $300. An answer
// holding a number in the millions has read the gift. The only answers allowed to say it are the ones that LIST the gift
// with its "not confirmed" mark, or are the waiting line itself (MAY_SAY, each with its reason).
// Then "The amount is right" is pressed and the same surfaces must say it: a gift left out for good is as wrong.
"use strict";

// Answers allowed to hold a number in the millions: [route, which of its fields, why]. Everything else must say nothing.
const MAY_SAY = [
  [/^\/billing\/status/, /[sS]eats$/, "a plan's seat limit, not money"],
  [/^\/onboarding\/setup\/voice|^\/settings\/giving-levels|^\/insights|\/status$|\/profile$/, /^majorC|[mM]ajorCents$|majorLine\.cents$|majorChoices/, "the major-gift line ($10,000 in cents), a setting"],
  [/^\/settings\/gift-check/, /^lineCents$/, "the line above which a gift is asked about, a setting"],
  [/\/form$/, /^limits\./, "the most a form takes, a setting"],
  [/^\/org\/export|\/export-data$/, /^(transactions|gifts|tables\.(gifts|fin_transactions|events_outbox|person_signals|gift_day_holds|gift_soft_credits))\[/, "the org's own rows, whole; the gift row carries amount_asked_at and the export foots by the counts rule"],
  [/^\/org\/export/, /^tables\.donor_gift_summary\[\d+\]\.touched$/, "SPEED-6: the id of the transaction that last changed the person's gifts, not money (their money there leaves the gift out)"],
  [/^\/org\/export/, /^tables\.donor_drift\[\d+\]\.gifts_seen$/, "FIX-140: the snapshot a Drift answer was worked out from, transaction ids and not money (the answer beside it is still read)"],
  [/\/history$|^\/audit\/log/, /^/, "what somebody did: they recorded a $9,999,999 gift"],
  [/^\/donors\/[^/]+(\/profile)?$/, /gift_history_head\.notCounted/, "the gifts table's own line for what is not counted"],
  [/^\/gifts\/[^/]+\/refunds/, /^(gift|left)Cents$/, "the gift itself, opened"],
  [/^\/gifts\/[^/]+\/extras/, /^softCredits\[/, "the gift itself, opened: who it is credited to"],
  [/^\/finance\/summary/, /^waitingToConfirm\./, "Finance's line for what waits to be confirmed"],
  [/^\/figures\/gifts-unconfirmed\//, /./, "the list of gifts that wait to be confirmed"],
  [/\/brief-rows$/, /^groundedValues/, "digits read out of row ids; the rows themselves are read"],
];
const leaks = x => x.hits.filter(([field]) => !MAY_SAY.some(([route, f]) => route.test(x.path.replace(/\?.*/, "")) && f.test(field)));

// Where the gift must show once its amount is confirmed: each read it before, so silence now would be the gift lost.
const MUST_SAY = ["/donors/:id", "/donors/:id/status", "/donors/:id/wealth-score", "/donors/:id/rail", "/donors/:id/room-to-give", "/donors/:id/relationship",
  "/donors/:id/by-year", "/donors/:id/brief-rows", "/donors", "/thank-yous", "/acknowledgments/backlog", "/home/cards", "/home/calls", "/home/lead", "/dashboard/today",
  "/threads", "/board-deck", "/board-pack", "/your-dashboard", "/insights", "/receipts/year-end/ready", "/annual-fund", "/fundraising/overview", "/fundraising/campaigns",
  "/giving-pages", "/public-pages", "/public-pages/templates", "/finance/overview", "/finance/summary", "/events", "/top100/suggested", "/pipeline",
  ...["gifts", "gifts-all", "page-raised", "page-givers", "fundraiser-gifts", "event-raised", "goal-raised", "donor-lifetime", "donor-last-gift", "donor-largest-gift", "thanks-ready"].map(k => `/figures/${k}/rows`)];

// §F70 itself: unconfirmed, then confirmed.
async function unconfirmedNowhere({ ok, api, q, freshOrg, surfaces }) {
  console.log("\n— §F70 · a gift nobody has confirmed counts, ranks and suggests nothing, on every surface —");
  const ORG = "org_rsf70", s = await seed({ api, q, freshOrg, ORG });
  const rows = async sql => q(sql, [ORG]);
  const settled = async (sql, want) => { for (let i = 0; i < 60; i++) { const r = await rows(sql); if (want(r)) return r; await new Promise(f => setTimeout(f, 250)); } return rows(sql); };
  const DRAFTS = "SELECT body FROM thank_you_drafts WHERE org_id=$1 AND body LIKE '%9,999,999%'";
  await settled("SELECT handler FROM gift_day_holds WHERE org_id=$1", r => r.length >= 2);
  const before = await ask({ api, ORG, s });
  ok("§F70 the sweep really asked (hundreds of reads, figure sources among them)", before.filter(x => x.status === 200).length > 400 && before.some(x => /^\/figures\//.test(x.path) && x.status === 200), before.length);
  const zipOf = files => { const z = new (require("jszip"))(); for (const [n, t] of Object.entries(files)) z.file(n, t); return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }); };
  const mark = require("../../shared/numbers/exportFooting").GIFT_KIND_LABEL.unconfirmed, found = async files => bigNumbers(insideOf(await zipOf(files))).map(h => h[0]).join();
  ok("§F70 a download is read by what is inside it: the gift is found in a zip, and only a row marked unconfirmed may list it",
    await found({ "donors.csv": "Name,Lifetime\nRex,9999999.00" }) === "donors.csv[1]" && await found({ "gifts.csv": "Rex,9999999.00,Posted" }) === "gifts.csv[0]" && await found({ "gifts.csv": `Rex,9999999.00,${mark}` }) === "" && isFile("PK\u0003\u0004\u0000$3M\u0000"));
  const said = before.filter(x => leaks(x).length).map(x => [x.path.replace(/\?.*/, ""), leaks(x).slice(0, 2)]);
  ok("§F70 nothing counts, ranks or suggests from a $9,999,999 gift nobody has confirmed", said.length === 0, said);
  const st = JSON.stringify((await api("GET", `/donors/${s.rex}/status`, s.tok)).body || {}), w = (await api("GET", `/donors/${s.rex}/wealth-score`, s.tok)).body || {};
  ok("§F70 the profile's Highlights still say his real gifts", /\$60/.test(st) && !/9,999,999/.test(st), st.slice(0, 400));
  // A level is a word, not a dollar figure, so the sweep above cannot see it: the chip said Major donor on $150 of giving.
  const level = async () => { const t = (await api("GET", `/donors/${s.rex}/status`, s.tok)).body || {}; return (t.tags || []).filter(x => x.kind === "level").map(x => x.key).join(); };
  ok("§F70 and he is not tagged a Major donor for it", await level() !== "major", await level());
  ok("§F70 and the wealth read is the one his $40, $50 and $60 make", w.suggestion ? Number(w.suggestion.cents) <= 15000 : w.score != null, w);
  ok("§F70 no thank-you is drafted for an amount nobody has confirmed", (await rows(DRAFTS)).length === 0);
  const head = ((await api("GET", `/donors/${s.rex}`, s.tok)).body || {}).gift_history_head || {};
  ok("§F70 the gifts table calls it not confirmed, never refunded", (head.notCounted || []).map(x => x.reason).join() === "unconfirmed", head.notCounted);
  const credit = async () => (await api("GET", `/figures/donor-soft-credit/rows?donor=${s.ada}`, s.tok)).body.value;
  ok("§F70 nobody is credited with it yet", Number(await credit() || 0) === 0);
  if (surfaces) await surfaces(ORG, { token: s.tok, step: "F70 unconfirmed" });
  const yes = await api("POST", `/gifts/${s.big}/confirm-amount`, s.tok, {});
  ok("§F70 The amount is right answers", yes.status === 200 && yes.body.confirmed === true, yes.body);
  ok("§F70 and the thank-you that waited is drafted now, once", (await settled(DRAFTS, r => r.length > 0)).length === 1);
  const after = new Set((await ask({ api, ORG, s })).filter(x => x.hits.length).map(x => x.path.replace(/\?.*/, "").replace(s.rex, ":id")));
  ok("§F70 and the person credited with it is credited now", Number(await credit()) === 9999999);
  ok("§F70 and he is a Major donor once it is confirmed", await level() === "major", await level());
  const silent = MUST_SAY.filter(p => !after.has(p));
  ok("§F70 once confirmed it counts on all of them", silent.length === 0, silent);
  // reports6 left out here only: the deck's PDF drops ".00" at ten million dollars, and that check compares the two as typed.
  if (surfaces) await surfaces(ORG, { token: s.tok, step: "F70 confirmed", skip: ["reports6"] });
}

// Every number in an answer that only the big gift can make: dollars or cents in the millions, as a number or as words.
// Ids, dates and timestamps are not money, so strings are read only where they say "$" or are a bare decimal.
function bigNumbers(body) {
  const found = [];
  const big = n => Math.abs(n) >= 1e6 && Math.abs(n) < 1e11;
  const walk = (v, path, parent) => {
    if (v == null) return;
    if (typeof v === "number") { if (big(v) && !/(at|ms|time|bytes|version|seq|uptime)$/i.test(path)) found.push([path, v]); return; }
    if (typeof v === "string") {
      if (/^-?\d+(\.\d+)?$/.test(v)) { if (big(Number(v)) && !/(phone|id|ein|number|zip|version)$/i.test(path)) found.push([path, v]); return; }
      const m = v.match(/\$\s?\d{1,3}(,\d{3}){2,}(\.\d+)?|\$\s?\d{7,}|\$\s?\d+(\.\d+)?M\b|9,?999,?999/);
      if (m) found.push([path, v.slice(Math.max(0, m.index - 60), m.index + 60)]);
      return;
    }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, v)); return; }
    // a row that carries its own mark says what it is
    if (v.unconfirmed === true || (v.amount_asked_at && !v.amount_confirmed_at)) return;
    for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k, v);
  };
  walk(body, "", null);
  return found;
}

// A download is read by what is inside it: a zip's files line by line, a PDF's words. Its compressed bytes say nothing, and
// now and then spell "$3M" by chance, which failed a CI run (28 Dec) while a gift inside the zip would never have been seen.
const isFile = body => typeof body === "string" && /^(?:PK\u0003\u0004|%PDF-)/.test(body);
function insideOf(buf) {
  if (buf.slice(0, 5).toString("latin1") === "%PDF-") return { pdf: [].concat(require("./reports6Checks").pdfText(buf)).join("\n").split("\n") };
  // As a row in an answer: the org's own list of gifts may hold the gift only on a row that calls it unconfirmed.
  const mark = require("../../shared/numbers/exportFooting").GIFT_KIND_LABEL.unconfirmed;
  return Object.fromEntries(Object.entries(require("./readXlsx").unzip(buf)).map(([name, text]) =>
    [name, text.split("\n").filter(l => !(name === "gifts.csv" && l.includes(mark)))]));
}
async function inside(path, tok) {
  const r = await fetch(require("../helpers").BASE + path, { headers: { Authorization: "Bearer " + tok } });
  return insideOf(Buffer.from(await r.arrayBuffer()));
}

async function seed({ api, q, freshOrg, ORG }) {
  const tok = await freshOrg(ORG, "Larkspur Pantry (test)");
  await q(`UPDATE orgs SET stripe_connected=true, stripe_account_id=$2, stripe_charges_enabled=true WHERE id=$1`, [ORG, "acct_" + ORG]);
  const ov = (await api("GET", "/finance/overview", tok)).body || {};
  const today = String(ov.today).slice(0, 10), y = Number(today.slice(0, 4)), md = today.slice(4) === "-02-29" ? "-02-28" : today.slice(4);
  const mk = async name => (await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}@${ORG.replace(/_/g, "-")}.invalid`, phone: "555-0100" })).body.id;
  const rex = await mk("Rex Calloway"), ada = await mk("Ada Pemberton");
  const day = new Date(Date.parse(today + "T12:00:00Z") - 86400e3).toISOString().slice(0, 10);
  const gift = async (who, amount, date, extra = {}) => { const r = await api("POST", `/donors/${who}/gifts`, tok, { amount, date, type: "cash", payment_method: "Check", confirmFarOutside: true, ...extra }); return r.body && r.body.gift && r.body.gift.id; };
  await q(`INSERT INTO campaigns (id,org_id,name,goal_amount,status) VALUES ($1,$2,'Winter Shelves',5000,'active')`, [ORG + "_c", ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,goal_amount,campaign_id,status,p2p_enabled) VALUES ($1,$2,'winter','Winter Shelves',5000,NULL,'active',true)`, [ORG + "_p", ORG]);
  await q(`INSERT INTO events (id,org_id,name,date,event_type) VALUES ($1,$2,'Soup Supper',$3,'dinner')`, [ORG + "_e", ORG, day]);
  await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,personal_goal_amount,person_id) VALUES ($1,$2,$3,'Ada Pemberton','ada.p@x.invalid','ada',500,$4)`, [ORG + "_f", ORG, ORG + "_p", ada]);
  const tag = id => q(`UPDATE gifts SET campaign_id=$2, giving_page_id=$3, event_id=$4, peer_fundraiser_id=$5 WHERE id=$1`, [id, ORG + "_c", ORG + "_p", ORG + "_e", ORG + "_f"]);
  await gift(rex, "40.00", `${y - 2}${md}`); await gift(rex, "50.00", `${y - 1}${md}`);
  await tag(await gift(rex, "60.00", day));
  await gift(ada, "250.00", `${y - 1}${md}`); await tag(await gift(ada, "25.00", day));
  const big = await gift(rex, "9999999.00", today, { markUnconfirmed: true });
  await tag(big);
  // Ada is credited with his big gift: recognition of a gift nobody has confirmed is not recognition yet.
  await q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount,pct,role) VALUES ($1,$2,$3,$4,9999999,100,'solicitor')`, [ORG + "_sc", ORG, big, ada]);
  return { tok, rex, ada, big, today, day, year: y };
}

// Every GET the router has, and every figure source, asked as her. [{ path, hits }]
async function ask({ api, ORG, s }) {
  const inv = require("./routeInventoryFile").load().routes;
  const skip = /^\/(admin|auth|ops|internal|unsubscribe|stripe|webhook|oauth|t\/|e\/)|stream|export-all/i;
  const ids = p => /^\/(campaigns|appeals)\//.test(p) ? ORG + "_c" : /^\/giving-pages\//.test(p) ? ORG + "_p" : /^\/events\//.test(p) ? ORG + "_e"
    : /^\/gifts\//.test(p) ? s.big : /^\/(p2p|peer-fundraisers|fundraisers)\//.test(p) ? ORG + "_f" : s.rex;
  const paths = [...new Set(inv.filter(r => r.method === "GET" && !skip.test(r.path)).map(r => r.path.replace(/:(\w+)(\([^)]*\))?\??/g,
    (_, k) => /org_?slug|^slug$/i.test(k) ? ORG.replace(/_/g, "-") : /page_?slug/i.test(k) ? "winter" : /year/i.test(k) ? String(s.year) : ids(r.path))))];
  const FS = require("../../server/figures");
  for (const key of Object.keys(FS.SOURCES || {}))
    paths.push(`/figures/${key}/rows?donor=${s.rex}&campaign=${ORG}_c&page=${ORG}_p&gpage=${ORG}_p&event=${ORG}_e&fundraiser=${ORG}_f&from=${s.year - 3}-01-01&to=${s.today}`);
  paths.push(`/receipts/year-end/ready?year=${s.year}`);   // asked with no year early in January, it reads last year's
  const out = [];
  const lane = async () => { for (let p = paths.shift(); p; p = paths.shift()) { const r = await api("GET", p, s.tok).catch(() => null); if (r) out.push({ path: p, status: r.status, hits: isFile(r.body) ? bigNumbers(await inside(p, s.tok)) : typeof r.body === "object" ? bigNumbers(r.body) : bigNumbers(String(r.body || "").slice(0, 2e6)) }); } };
  await Promise.all(Array.from({ length: 6 }, lane));
  return out;
}

module.exports = { unconfirmedNowhere, seed, ask, bigNumbers, leaks, MAY_SAY, MUST_SAY };
