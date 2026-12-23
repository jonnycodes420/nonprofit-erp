// fleet: "Stripe's last gift reads '3 days ago' for a gift made yesterday; 'You own 100 givers' matches neither Mine (86) nor the portfolio (149); 'Today 41' when 41 are overdue and 0 today; '0 of 3 came' while the rows show 2 Attended; '3 payments expected by Oct 1' for a plan that runs to Dec 1; /status 'about every 25 seconds' over checks stored about every 30"
// fixed by: FIX-72
// inputs: an org of its own: one gift dated yesterday; six people owned by one user (four donors, one in the trash, one contact who never gave); an event nine days out with three registered and two marked Attended; a monthly offline plan from Sep 1 with nothing recorded since; two processes storing a check a minute each, 5 seconds apart; a blue signature
//
// Each of these was one fact worded or counted in more than one place. The unit legs are the rule; the API legs are the
// screen's own read; the source legs keep a second copy from coming back. Red on main: every block below.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, ...f.split("/")), "utf8");
const has = f => fs.existsSync(path.join(ROOT, ...f.split("/")));
const ORG = "org_fleet_words1219";
const lib = f => import(require("url").pathToFileURL(path.join(ROOT, ...f.split("/"))).href);

// A relative day written by hand: `${n} days ago`, `${n}d ago`, `${plural(n, "day")} ago`, `${n} day${s} ago`.
const HAND = /\$\{[^}]*\}\s?(?:d|days?)(?:\$\{[^}]*\})? ago|"day"\)\} ago/;
const POLICY = /\$\{[A-Z_.]*DAYS\} days ago/;   // "deleted more than ${KEEP_DAYS} days ago" is a rule, not somebody's date
const handWritten = src => src.split("\n").map((l, i) => [i + 1, l]).filter(([, l]) => HAND.test(l) && !POLICY.test(l) && !/^\s*(\/\/|\*)/.test(l));
function files(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    if (e.isDirectory()) files(dir + "/" + e.name, out); else if (/\.(jsx?|cjs|mjs)$/.test(e.name)) out.push(dir + "/" + e.name);
  }
  return out;
}

run(async () => {
  // ── item 1: one way to say a day ───────────────────────────────────────────
  ok("item 1: the one relative-day file exists", has("shared/numbers/ago.js"));
  if (has("shared/numbers/ago.js")) {
    const { agoWords, agoLabel } = require(path.join(ROOT, "shared", "numbers", "ago.js"));
    ok("item 1: today, yesterday, N days ago, and nothing for no date",
      JSON.stringify([0, 1, 2, 1200, null].map(agoWords)) === JSON.stringify(["today", "yesterday", "2 days ago", "1,200 days ago", ""]) && agoLabel(1) === "Yesterday", [0, 1, 2, 1200, null].map(agoWords));
  }
  const strays = ["client/src", "server", "routes", "shared"].flatMap(d => files(d)).filter(f => f !== "shared/numbers/ago.js")
    .flatMap(f => handWritten(read(f)).map(([n, l]) => `${f}:${n} ${l.trim().slice(0, 90)}`));
  ok("item 1: no surface writes its own 'N days ago'", strays.length === 0, strays.slice(0, 8));
  ok("item 1: the guard can fail (a planted '1 days ago')", handWritten("const w = `${n} days ago`;\nconst x = `${plural(n, \"day\")} ago`;\nconst y = `${n}d ago`;").length === 3);
  const C = await lib("shared/connections.js");
  const { settleStripeCard } = require(path.join(ROOT, "server", "give", "stripeCard.js"));
  const card = settleStripeCard({ key: "stripe", lastGiftDate: "2026-12-16", parts: [{ key: "pages" }, { key: "history", connected: true }] },
    { org: { timezone: "America/New_York" }, C, ownDates: ["2026-12-16"], historyDates: ["2026-12-18"], today: "2026-12-19" });
  ok("item 1: Stripe's card dates its last gift by the newest one either half brought in", card.lastGiftDate === "2026-12-18", card.lastGiftDate);

  // ── item 2: a label is what it counts ──────────────────────────────────────
  const tok = await freshOrg(ORG, "Larkspur Commons");
  const uid = "u_" + ORG;
  const today = (await api("GET", "/donors/list-pins", tok)).body.today;
  const add = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const names = ["Wren Alder", "Moss Birch", "Fern Cedar", "Reed Dogwood", "Sage Elm", "Ivy Fir"];
  const ids = [];
  for (const n of names) ids.push(await person(tok, n));
  for (const id of ids.slice(0, 5)) await give(tok, id, { amount: 40, date: add(today, -1) });
  await q(`UPDATE donors SET assigned_to=$1 WHERE org_id=$2`, [uid, ORG]);
  await api("DELETE", "/donors/" + ids[4], tok);
  await q(`UPDATE donors SET status='archived', archived_at=NOW() WHERE id=$1`, [ids[3]]).catch(() => {});
  const own = (await api("GET", "/home/owners", tok)).body || {};
  const pins = (await api("GET", "/donors/list-pins", tok)).body || {};
  ok("item 2: how many are hers is the Mine tab's own count", pins.counts && own.mine === pins.counts.mine, { own: own.mine, pins: pins.counts });
  ok("item 2: and the card carries the sentence that defines it", /Mine tab/.test(own.mineSentence || ""), own);
  for (const f of ["client/src/components/HomeRail.jsx", "client/src/components/home/HomeCards.jsx"])
    ok(`item 2: ${f.split("/").pop()} says Overdue, not Today, when only overdue tasks are counted`, /\? "Overdue" : "Today"/.test(read(f)));

  const K = await lib("shared/campaignKind.js");
  const camp = { status: "sent", recipient_count: 0, open_count: 3, delivery: { sent: 12 } };
  ok("item 2: a campaign's sent number is its history's, not the stored copy", K.sentCount && K.sentCount(camp) === 12 && K.sentCount({ recipient_count: 7 }) === 7 && K.openRateOf(camp) === 25);
  const copies = ["client/src/components/Communications.jsx", "client/src/components/CommsOpens.jsx", "client/src/components/communications/SendingPanel.jsx"]
    .filter(f => /recipient_count/.test(read(f).replace(/\/\/.*$/gm, "")));
  ok("item 2: no Communications screen reads the stored copy", copies.length === 0, copies);

  const day = add(today, 9);
  const ev = await api("POST", "/events", tok, { name: "Lantern Walk", date: day, eventType: "other" });
  const evId = ev.body && (ev.body.id || (ev.body.event && ev.body.event.id));
  await api("POST", `/events/${evId}/attendees`, tok, { donorIds: ids.slice(0, 3) });
  await q(`UPDATE event_attendees SET status='registered' WHERE event_id=$1`, [evId]);
  await q(`UPDATE event_attendees SET status='attended' WHERE event_id=$1 AND donor_id = ANY($2)`, [evId, ids.slice(0, 2)]);
  const rep = (await api("GET", `/events/${evId}/report`, tok)).body || {};
  const line = rep.attendance && rep.attendance.sentence;
  ok("item 2: an event still to come never says '0 of 3 came' over rows marked Attended",
    /^3 registered\. Who came is counted from the day, /.test(line || "") && /2 already marked Attended count then\.$/.test(line || ""), line);

  const { planState } = require(path.join(ROOT, "server", "donors", "offlinePlans.js"));
  await new Promise(r => setTimeout(r, 300));   // its date words are an ES module, loaded on the side
  const P = (n, until) => planState({ amount: 50, frequency: "monthly", start_date: "2026-09-01", status: "active" }, Array.from({ length: n }, () => ({ amount: 50 })), until).sentence;
  ok("item 2: three missed payments are dated first to last, not all by the first", /3 payments expected from Oct 1(, 2026)? to Dec 1(, 2026)? have not been recorded/.test(P(1, "2026-12-19")), P(1, "2026-12-19"));
  ok("item 2: one missed payment keeps its one date", /a payment expected Dec 1(, 2026)? has not been recorded/.test(P(3, "2026-12-19")), P(3, "2026-12-19"));

  // ── item 3: public pages say one thing ─────────────────────────────────────
  const S = require(path.join(ROOT, "server", "admin", "statusCadence.js"));
  const two = (off, n = 100) => Array.from({ length: n }, (_, i) => new Date(Date.parse("2026-12-17T00:00:00Z") + i * 60000)).flatMap(d => [d, new Date(+d + off * 1000)]).map(d => d.toISOString());
  ok("item 3: two processes each storing one a minute is about every 30 seconds wherever they fall",
    [5, 12, 25, 30, 48].every(o => S.cadenceWords(S.cadenceOf(two(o))) === "about every 30 seconds" && S.cadenceWords(S.cadenceOf(two(o).slice(1))) === "about every 30 seconds"), [5, 12, 25, 30, 48].map(o => S.cadenceOf(two(o))));
  const typed = files("client/src/marketing").filter(f => /[Tt]wenty minutes on Google|20[- ]minutes? (call|on)|[Ii]n 20 minutes/.test(read(f)));
  ok("item 3: the call is half an hour everywhere it is offered", typed.length === 0 && /Half an hour on Google Meet/.test(read("client/src/marketing/pages/book.jsx")), typed);

  // ── items 4 and 5: cards and controls ──────────────────────────────────────
  ok("item 4: a giving source's first screen says it only reads", /data-testid="gs-read-only"/.test(read("client/src/components/settings/GivingSourcesManager.jsx")));
  ok("item 4: a card and its manage page draw one read", /if \(onRead\) onRead\(r\)/.test(read("client/src/components/Connections.jsx")) && /onRead=\{setD\}/.test(read("client/src/components/Connections.jsx")));
  // FIX-88 item 4 (fleet: "55 in all, and the kinds add up to 59").
  const PT = await import("../../shared/publicTemplates.js"), both = [{ section: "thanks", also: "letters" }, { section: "giving" }];
  const over = es => Object.values(PT.sectionCounts(es)).reduce((n, c) => n + c, 0) - es.length;
  ok("FIX-88 item 4: Templates says how many sit under two kinds, by exactly what the kinds add up over All", over(both) === 1 && /^1 is listed under two kinds, so the kinds add up to 1 more than All\.$/.test(PT.inTwoSentence(both)) && PT.inTwoSentence([both[1]]) === ""
    && /pp-in-two/.test(read("client/src/components/publicPages/TemplatesView.jsx")), [over(both), PT.inTwoSentence(both)]);
  ok("item 5: a template that can't open says so on the button that was pressed", /data-testid="my-template-said"/.test(read("client/src/components/Communications.jsx")) && ["client/src/components/EmailTemplates.jsx", "client/src/components/publicPages/TemplatesView.jsx"].every(f => /data-testid="template-refused"/.test(read(f))));
  ok("item 5: Finance never draws one basis's figures under the other's name", /basisReady \? fmt\(summary\.ytdRevenue\)/.test(read("client/src/components/Finance.jsx")));

  // ── item 6: ink, and nothing under Atlas ───────────────────────────────────
  const sharp = require("sharp");
  const w = 60, h = 20, flat = Buffer.alloc(w * h * 4, 255);
  for (let x = 10; x < 50; x++) { const i = (10 * w + x) * 4; flat[i] = 20; flat[i + 1] = 40; flat[i + 2] = 200; }
  const blue = "data:image/png;base64," + (await sharp(flat, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()).toString("base64");
  const inkFile = path.join(ROOT, "server", "receipts", "inkSignature.js");
  ok("item 6: the ink step exists", fs.existsSync(inkFile));
  if (fs.existsSync(inkFile)) {
    const out = await require(inkFile).inkSignature(blue);
    const { data } = await sharp(Buffer.from(out.split(",")[1], "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const solid = []; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 20) solid.push([data[i], data[i + 1], data[i + 2]].join());
    ok("item 6: a blue signature prints in ink, and its paper is clear", solid.length === 40 && solid.every(c => c === "15,26,18"), [solid.length, [...new Set(solid)]]);
    await api("PUT", "/letters/signatures/org", tok, { image: blue });
    const shown = (await api("GET", "/letters/signatures", tok)).body;
    ok("item 6: the preview is what prints", shown && shown.org && shown.org.image === out);
  }
  for (const f of ["letterPdf.js", "letterWord.js"]) ok(`item 6: ${f} prints the ink signature`, /signature = await inkSignature\(signature\)/.test(read("server/receipts/" + f)));
  ok("item 6: Lost & Found draws no stray 0 and no padlock", !/\{picking && /.test(read("client/src/pages/LostAndFound.jsx")) && !/LockGlyph/.test(read("client/src/pages/LostAndFound.jsx")));
  ok("item 6: a page with the Atlas button reserves its corner", /\.app-main\[data-atlas\]\{--page-r:64px/.test(read("client/src/components/shared.jsx")) && /var\(--page-r,32px\)/.test(read("client/src/App.jsx")));
  // FIX-72b: the profile's column is 24px narrower beside the corner, so its tabs sit 18 apart ("Files" read "Fil" at 1440).
  ok("item 6: the profile's tabs fit beside the corner", /data-testid="dp-tabs" style=\{\{[^\n]*gap:18\}\}/.test(read("client/src/components/profile/ProfileTabsRow.jsx")));
  ok("item 6: Start a journey is white on green", /background:T\.greenDk[^;]*?padding:"9px 30px 9px 12px",color:T\.onFill/s.test(read("client/src/components/profile/RailJourneys.jsx")));
});
