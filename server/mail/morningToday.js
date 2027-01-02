// server/mail/morningToday.js · THREAD-4. THE MORNING EMAIL TELLS HER WHO TO CALL TODAY AND WHY.
//
// CKRH's morning email listed 21 to 32 items every day and the list never shrank: a backlog email doesn't drive
// calls. Jonathan approved this shape on 20 Dec (_briefs/THREAD-4-mockups): one email, in this order, nothing else.
//
//   the photo        the org's Home photo when she chose one (orgs.home_photo), else one of Steward's landscapes
//                    (server/shared/landscapes.js pickFor, the set Home uses), as a 1200 px JPEG for a 600 px column.
//                    Never a photo of a person unless the org uploaded it: Steward's stock photos are not used here.
//   the greeting     "Good morning, Dana." on ink, and what rides on today in dollars (the five's stakes, added up),
//                    with the days left in the year in December.
//   noticed          ONE computed fact with its comparison, the one with the most dollars behind it, only when it is
//                    true and stands on enough rows. Otherwise the section is left out. It never names a cause.
//   your day         her calendar today (Home's Today, GET /home/cards `meetings`), each with one line from the
//                    person's record. Left out with no calendar items.
//   five calls       Home's This week's five, the same people in the same order (GET /home/five, read in this
//                    process AS HER, so the email and Home cannot disagree), each with the stake, the move's own
//                    one-sentence reason and a button to the profile. Home's rules ride along: nobody is asked while
//                    a gift waits for thanks, and no second ask within 90 days of a first gift (mayAsk.js).
//   worth doing      up to three quick wins, each with a count and, where there is money, its dollars: thank-you
//                    drafts ready (Home's Thank-yous, thankBacklog.js), a match to ask about (one of the five whose
//                    employer matches, matchingGifts.js), volunteers who have never given (the Volunteers list).
//   the button       "Open today in Steward", then one quiet line: last week's calls, gifts and dollars, and how many
//                    older items are waiting (her tasks due or overdue, the number Tasks shows).
//
// Every sentence is a template sentence: no model writes any of it, so AI off changes nothing. Every link is a page
// (a GET that changes nothing): a profile, Home, Home's Thank-yous tab, Volunteers, Settings, and the staff
// Unsubscribe page, whose GET and HEAD write nothing (tests/morning-email.test.js).
"use strict";

const S = () => require("../boot/share").ctx;
const { dollarsLabel } = require("../../shared/numbers/wholeDollars");
const whole = v => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);   // integer cents a route already answered
const money = c => dollarsLabel(whole(c) / 100);
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const plural = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;
const NUM_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countWord = n => NUM_WORDS[n] || String(n);
// "Five calls, most important first" (the HTML and the text part say the same).
const fiveHeading = n => `${countWord(n).replace(/^./, c => c.toUpperCase())} ${n === 1 ? "call" : "calls"}, most important first`;
const firstOf = name => String(name || "").trim().split(/\s+/)[0] || "them";
const possessive = name => /s$/i.test(String(name)) ? `${name}'` : `${name}'s`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number); return `${SHORT[m - 1]} ${dd}, ${y}`; };
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// FIX-172: a volunteer coordinator's morning says nothing about giving. Home's own reads already refuse them; the two
// facts read here directly (what we noticed, last week's gifts) are left out the same way.
const volunteersOnly = u => u.role === "volunteer_coordinator";
const weekLine = p => `Last week: ${plural(p.week.calls, "call", "calls")}${p.week.gifts == null ? "" : `, ${plural(p.week.gifts, "gift", "gifts")}, ${money(p.week.cents)}`}.`;

// The orgs Steward never sends the morning email for: any org whose Kind somebody SET to Demo or Fixture (orgKind.js):
// the demo and the boot-seed fixture are Kind Demo, and staging's walk org is Kind Fixture (scripts/ops/staging-seed.js).
// ORG-1: a difference between orgs is a setting, never an id in the code. An INFERRED kind does not stop it, so a real
// org whose logins happen to look like test addresses is never silenced by a guess. "Send me a test" still goes, to
// the person's own address only (server/org/morningEmail.js): it is how a walk sees the email.
const NEVER_KINDS = new Set(["demo", "fixture"]);
function neverSends(org) {
  if (!org) return true;
  return NEVER_KINDS.has(String(org.org_kind || ""));
}

// How the insight is chosen: it must stand on at least this many people on each side of the comparison.
const NOTICE_MIN_CALLED = 10;
const NOTICE_MIN_OTHERS = 30;

// Read one of Home's own routes in this process, signed in as `userId` (an internal token that never leaves the
// process, the door orgSummary.js uses). null when the route did not answer 200.
async function readAs(userId, path) {
  const token = await S().signInternalToken(userId);
  if (!token) return null;
  const r = await require("../shared/inProcess").get(path, { headers: { authorization: `Bearer ${token}` } });
  if (r.status !== 200) return null;
  try { return JSON.parse(r.body); } catch { return null; }
}

// This week's five, exactly as Home shows them. A first read for an org whose Insights are still being built waits
// for that build once (the same bounded wait Home's buttons use), then reads again.
async function homeFive(org, u, today) {
  const path = `/home/five${S().testMode && S().testMode() ? `?asOf=${today}` : ""}`;
  let five = await readAs(u.id, path);
  if (five && five.preparing) {
    await require("../insights/store").refreshAndWait(org.id, today).catch(() => null);
    five = await readAs(u.id, path);
  }
  return five && !five.preparing ? five : { open: [], preparing: !!(five && five.preparing) };
}

// The photo at the top: { url, alt, own }.
async function photoFor(org) {
  const L = require("../shared/landscapes");
  const base = require("../shared/publicUrl").publicApiUrl();
  const landscape = p => ({ url: `${base}/landscapes/${encodeURIComponent(p.id)}?w=1200&mail=1`, alt: p.alt, own: false, landscape: p.id });
  const chosen = String(org.home_photo || "");
  if (chosen.startsWith("media:")) {
    const lib = await require("../shared/publicFacts").libraryPhotos(org.id, 500).catch(() => []);
    const mine = lib.find(p => p.id === chosen.slice(6));
    if (mine && mine.url) return { url: mine.url, alt: mine.alt || mine.title || "", own: true };
  }
  if (chosen.startsWith("landscape:") && L.byId(chosen.slice(10))) return landscape(L.byId(chosen.slice(10)));
  const p = L.pickFor(org.id);
  return p ? landscape(p) : null;
}

// Her calendar today, from Home's Today, each with one line from the person's record.
async function yourDay(query, org, meetings) {
  const ids = [...new Set((meetings || []).flatMap(m => (m.people || []).map(p => p.id)))];
  const last = await require("../../shared/numbers/lastGift").lastGifts(query, org.id, ids);   // the profile's own last gift
  const tz = org.timezone || "America/New_York";
  const at = iso => { try { return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(/\s?(AM|PM)$/, m => m.trim().toLowerCase() === "am" ? " am" : " pm"); } catch { return ""; } };
  return (meetings || []).map(m => {
    const p = (m.people || [])[0];
    let line = "";
    if (p) {
      const l = last.get(p.id);
      const parts = [];
      parts.push(`Gave ${money(p.cents)} this year.`);   // Home's Today card, the same figure and the same words
      if (l && whole(l.cents) > 0 && l.date) parts.push(`Last gift ${money(l.cents)} on ${dayWords(l.date)}.`);
      if (!(l && whole(l.cents) > 0)) parts.push(`No gift from ${firstOf(p.name)} on file yet.`);
      line = parts.join(" ");
    }
    const others = (m.people || []).length > 1 ? ` and ${plural((m.people || []).length - 1, "other", "others")}` : "";
    return { time: m.startsAt ? at(m.startsAt) : "Today", title: m.title || (p ? `Meeting with ${p.name}` : "Meeting"),
      withWho: p && m.title && !m.title.includes(p.name) ? `with ${p.name}${others}` : "", line, donorId: p ? p.id : null };
  });
}


// SOMETHING WE NOTICED. Each candidate is a computed fact with its comparison and the dollars behind it; the one with
// the most dollars is said. A candidate that is not true, or stands on too few people, is not a candidate.
async function noticed(query, org, u, today, cards) {
  const cands = [];
  // 1. The people she called last month against everyone else who gave in the last two years: how many of each have
  //    given since the first of this month. A count of what followed, never a claim that the call caused it.
  try {
    const [y, m] = today.split("-").map(Number);
    const thisFrom = `${y}-${String(m).padStart(2, "0")}-01`;
    const lastFrom = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
    const lastTo = addDays(thisFrom, -1);
    const called = (await require("../../shared/numbers/contacted").callsBy(query, org.id, u.id, { from: lastFrom, to: lastTo })).people;
    if (called.length >= NOTICE_MIN_CALLED) {
      // Since the first of this month, by givingBetween's rule (money.js counts); against everyone who gave in the two
      // years before, by retention's one count (gave in both spans).
      const [gave, ret] = await Promise.all([
        require("../../shared/numbers/givingBetween").givingBetweenOfTotal(query, org.id, { from: thisFrom, to: today, today, donorIds: called }),
        require("../../shared/numbers/retained").retention(query, org.id, { from: thisFrom, to: today }, { from: addDays(thisFrom, -730), to: lastTo }),
      ]);
      const calledGave = gave.givers, cents = gave.cents;
      if (calledGave > 0 && ret.prior >= NOTICE_MIN_OTHERS) {
        const inTen = Math.round((ret.retained / ret.prior) * 10);
        const ofAll = inTen === 0 ? "fewer than 1 in 10 have" : `${inTen} in 10 have`;
        cands.push({ key: "calls", cents,
          text: `Of the ${called.length} people you called in ${MONTHS[Number(lastFrom.slice(5, 7)) - 1]}, ${calledGave} ${calledGave === 1 ? "has" : "have"} given since ${MONTHS[m - 1]} 1. Of everyone who gave in the two years before, ${ofAll}.` });
      }
    }
  } catch (e) { console.error("[morning-today] noticed calls:", e.message); }
  // 2. Year-end so far against last year by the same date (Home's Year-end card, the same two figures).
  const ye = cards && cards.yearEnd;
  if (ye && ye.inSeason && whole(ye.cents) > 0 && whole(ye.lastCents) > 0 && ye.cents !== ye.lastCents) {
    const diff = whole(ye.cents) - whole(ye.lastCents);
    cands.push({ key: "year_end", cents: Math.abs(diff),
      text: `Since November 1 your organization has raised ${money(ye.cents)}, ${money(Math.abs(diff))} ${diff > 0 ? "ahead of" : "behind"} last year by this date (${money(ye.lastCents)}).` });
  }
  cands.sort((a, b) => b.cents - a.cents);
  return cands[0] || null;
}

// WORTH DOING TODAY: up to three, each with a count and its dollars where there are dollars.
async function quickWins(query, org, u, five, cards) {
  const out = [];
  const base = require("../shared/publicUrl").publicAppUrl();
  const ty = cards && cards.thankYous;
  if (ty && Number(ty.ready) > 0) {
    out.push({ key: "thanks", lead: `Send ${plural(ty.ready, "thank-you", "thank-yous")}.`,
      rest: `The ${ty.ready === 1 ? "draft is" : "drafts are"} written. ${plural(ty.n, "gift", "gifts")}, ${money(ty.cents)}, ${ty.n === 1 ? "is" : "are"} waiting to be thanked.`,
      url: `${base}/dashboard?panel=thanks`, cents: whole(ty.cents) });
  }
  // A match to ask about: the first of the five whose employer matches gifts (the curated list the profile reads).
  try {
    const { lookupMatchingGift } = require("../money/matchingGifts");
    for (const r of five || []) {
      const d = r.employer ? { id: r.donorId, name: r.name, employer: r.employer } : null;
      const m = d && lookupMatchingGift(d.employer);
      if (!m) continue;
      const [a, b] = String(m.ratio || "1:1").split(":").map(Number);
      const times = a > 0 && b > 0 ? a / b : 1;
      const stake = whole(r.stakeCents);
      out.push({ key: "match", lead: `Ask ${firstOf(d.name)} about a match.`,
        rest: `${m.companyName} matches employee gifts ${m.ratio}.${stake > 0 ? ` ${firstOf(d.name)}'s ${money(stake)} could be ${money(stake + stake * times)}.` : ""}`,
        url: `${base}/donors/${encodeURIComponent(d.id)}`, cents: Math.round(stake * times) });
      break;
    }
  } catch (e) { console.error("[morning-today] match:", e.message); }
  // Volunteers who have never given (the Volunteers list's own filter), with their hours this year.
  try {
    const v = await readAs(u.id, "/volunteer-hub/list?given=never");
    const rows = (v && v.rows) || [];
    if (rows.length) {
      const hours = Math.round(rows.reduce((n, r) => n + (Number(r.rangeHours) || 0), 0));
      out.push({ key: "volunteers", lead: `Invite ${plural(rows.length, "volunteer", "volunteers")} to give.`,
        rest: `They have never given${hours > 0 ? `, and served ${plural(hours, "hour", "hours")} this year` : ""}.`,
        url: `${base}/app/volunteers?giving=never`, cents: 0 });
    }
  } catch (e) { console.error("[morning-today] volunteers:", e.message); }
  return out.slice(0, 3);
}

// Last week (Monday to Sunday before this one, in the org's days): her calls, and the org's gifts and dollars.
async function lastWeek(query, org, u, today, mail) {
  const W = require("../insights/weekFive");
  const from = addDays(W.weekStartOf(today), -7), to = addDays(from, 6);
  const [c, g] = await Promise.all([
    require("../../shared/numbers/contacted").callsBy(query, org.id, u.id, { from, to }),
    volunteersOnly(u) ? null : require("../../shared/numbers/givingBetween").givingBetween(query, org.id, { from, to, today, visible: mail.visible("d") }),
  ]);
  return { from, to, calls: c.calls, gifts: g ? g.gifts || 0 : null, cents: g ? g.cents || 0 : null };
}

// What is still open for her beyond today's email: her tasks due or overdue, the number Tasks shows, read from Tasks' own
// count as her. FIX-81 item 5 (fleet: "130 waiting on you" while Tasks showed 120): her Thread steps were added to it, and
// a due step is already a task (FIX-31), so one thank-you counted twice.
async function tasksWaiting(u) {
  const c = await readAs(u.id, "/tasks/counts?scope=mine").catch(() => null);
  return c ? (Number(c.today) || 0) + (Number(c.overdue) || 0) : 0;
}

// Their calendar today, as Home's Today reads it: a meeting with nobody of theirs is its title and time.
async function ownDay(query, org, u, today, mail) {
  const rows = await require("../reports/homeCards").todayMeetings(query, org.id, u.id, await S().orgTz(org.id), today);   // ORG_TZ_SEAM_OK
  return { meetings: (await mail.meetings(rows)).filter(m => m.people.length || m.title) };
}

// Everything one person's email carries today.
async function composeToday(org, u, today) {
  const c = S(), query = c.query;
  const b = c.briefSettings(u);
  // FIX-232: what this person may see, read before a word is written. Somebody who sees only their own people has no Home
  // cards to read, so their calendar is read here, with only their people named, and nothing is said about everybody's giving.
  const mail = await require("../auth/portfolioMail").mailFor(org.id, u.id).catch(e => { e.tryAgain = true; throw e; });
  const [five, cards] = await Promise.all([homeFive(org, u, today), mail.limited ? ownDay(query, org, u, today, mail) : readAs(u.id, "/home/cards")]);
  const open = (five.open || []).slice(0, 5);
  // An organisation is named in full on its button; a person by first name (the mockup's "Open Margaret's profile").
  const ids = open.map(r => r.donorId).filter(Boolean);
  const facts = await require("../../shared/numbers/contacted").callFacts(query, org.id, ids);
  const { isOrganization } = require("../../shared/numbers/isOrganization");
  for (const r of open) { const f = facts.get(r.donorId); r.callName = f && isOrganization(f) ? String(r.name || "").trim() : firstOf(r.name); r.employer = f ? f.employer : null; }
  const [photo, day, notice, wins, week, older] = await Promise.all([
    photoFor(org),
    b.sections.meetings ? yourDay(query, org, (cards && cards.meetings) || []) : [],
    volunteersOnly(u) || mail.limited ? null : noticed(query, org, u, today, cards),
    quickWins(query, org, u, open, cards),
    lastWeek(query, org, u, today, mail),
    tasksWaiting(u),
  ]);
  const ye = require("../reports/homeCards").yearEndSpan(today);
  const stakeCents = require("../../shared/numbers/atStake").stakeTotal(open);
  return { b, today, photo, five: open, day, notice, wins, week, older, stakeCents, preparing: !!five.preparing,
    december: today.slice(5, 7) === "12", daysLeft: ye.daysLeft,
    empty: open.length === 0 && day.length === 0 && wins.length === 0 };
}

// The one line under the greeting: what today holds, and what rides on it.
function todayLine(p) {
  const parts = [];
  if (p.day.length) parts.push(p.day.length === 1 ? "One thing on your calendar" : `${countWord(p.day.length).replace(/^./, s => s.toUpperCase())} things on your calendar`);
  if (p.five.length) parts.push(`${parts.length ? countWord(p.five.length) : countWord(p.five.length).replace(/^./, s => s.toUpperCase())} ${p.five.length === 1 ? "call" : "calls"}`);
  if (p.wins.length) parts.push(`${parts.length ? countWord(p.wins.length) : countWord(p.wins.length).replace(/^./, s => s.toUpperCase())} quick ${p.wins.length === 1 ? "win" : "wins"}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] || "";
  const year = p.december ? (p.daysLeft > 0 ? `, with ${plural(p.daysLeft, "day", "days")} left in the year` : ", on the last day of the year") : "";
  const rides = p.stakeCents > 0 ? `${money(p.stakeCents)} rides on today${year}.` : (year ? `${year.slice(2).replace(/^./, s => s.toUpperCase())}.` : "");
  return [list ? `${list}.` : "", rides].filter(Boolean).join(" ");
}

const waitingLine = n => (n > 0 ? ` ${plural(n, "task is", "tasks are")} due or overdue in Tasks, whenever you have a minute.` : "");

function subjectFor(p, org) {
  const n = p.five.length;
  if (n) return `${countWord(n).replace(/^./, s => s.toUpperCase())} ${n === 1 ? "call" : "calls"} today${p.stakeCents > 0 ? `, ${money(p.stakeCents)} at stake` : ""}`;
  if (p.day.length) return `Your day at ${org.name}`;
  if (p.wins.length) return `${p.wins.length === 1 ? "One thing" : `${countWord(p.wins.length).replace(/^./, s => s.toUpperCase())} things`} worth doing today`;
  return `Nobody to call today at ${org.name}`;   // the preview's subject only: an empty morning sends nothing
}

const INK = "#0F1A12", EMERALD = "#0D5C3A", BRASS = "#C9A84C", CREAM = "#F0EDE6", WHITE = "#FFFFFF";
const SOFT = "#5B665D", RULE = "#E6E1D5", LABEL = "#8A7430", ON_INK = "#D1CABD", PAGE = "#E9E6DE", CARD = "#FBFAF6";
const SANS = "'Jost',Helvetica,Arial,sans-serif", SERIF = "'Besley',Georgia,serif";

// The email as HTML: tables, inline styles and an <img> for the photo (Outlook on Windows draws no CSS background,
// which is how a hard black band appeared where the photo should have been on 20 Dec). The photo sits on top and the
// greeting on ink below it, as the mockup does. Dark mode: every band names its own background (bgcolor too), so a
// mail app that inverts colours inverts the whole band, never the text alone.
function renderHtml(org, u, p, { emailOn = true } = {}) {
  const base = require("../shared/publicUrl").publicAppUrl();
  const first = firstOf(u.name);
  const dateLine = `${esc(org.name)} · ${esc(S().orgTime.civilLocale(p.today, { weekday: "long", month: "long", day: "numeric" }))}`;
  const section = label => `<div style="font-family:${SANS};font-size:14px;color:${LABEL};font-weight:500;margin:0 0 6px;">${esc(label)}</div>`;
  const pad = (inner, extra = "") => `<tr><td class="pad" style="padding:0 40px;${extra}">${inner}</td></tr>`;

  const photo = p.photo ? `<tr><td style="padding:0;line-height:0;font-size:0;" bgcolor="${INK}"><img src="${esc(p.photo.url)}" width="600" alt="${esc(p.photo.alt || "")}" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;" /></td></tr>` : "";
  const greeting = `<tr><td class="pad" bgcolor="${INK}" style="background:${INK};padding:30px 40px 32px;">
    <div style="font-family:${SANS};font-size:14px;color:${BRASS};font-weight:400;">${dateLine}</div>
    <div class="hi" style="font-family:${SERIF};font-weight:400;font-size:42px;line-height:1.1;color:${WHITE};margin-top:10px;">Good morning, ${esc(first)}.</div>
    ${todayLine(p) ? `<div style="font-family:${SANS};font-size:16.5px;line-height:1.6;color:${ON_INK};margin-top:10px;">${esc(todayLine(p))}</div>` : ""}
  </td></tr>`;

  const notice = p.notice ? pad(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${INK}" style="background:${INK};border-radius:10px;padding:18px 20px;" data-section="noticed">
      <div style="font-family:${SANS};font-size:11px;color:${BRASS};font-weight:500;">Something we noticed</div>
      <div style="font-family:${SERIF};font-weight:400;font-size:18px;line-height:1.45;color:${CREAM};margin-top:8px;">${esc(p.notice.text)}</div>
    </td></tr></table>`, "padding-top:26px;") : "";

  const dayRows = p.day.map((d, i) => `<tr><td style="padding:14px 0;${i < p.day.length - 1 ? `border-bottom:1px solid ${RULE};` : ""}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="72" valign="top" style="font-family:${SANS};font-size:14px;color:${EMERALD};font-weight:600;padding-top:2px;">${esc(d.time)}</td>
      <td valign="top"><div style="font-family:${SANS};font-size:16px;color:${INK};font-weight:600;">${d.donorId ? `<a href="${base}/donors/${encodeURIComponent(d.donorId)}" style="color:${INK};text-decoration:none;">${esc(d.title)}</a>` : esc(d.title)}${d.withWho ? ` <span style="font-weight:400;color:${SOFT};">${esc(d.withWho)}</span>` : ""}</div>
        ${d.line ? `<div style="font-family:${SANS};font-size:14px;line-height:1.5;color:${SOFT};margin-top:3px;">${esc(d.line)}</div>` : ""}</td></tr></table></td></tr>`).join("");
  const day = p.day.length ? pad(`${section("Your day")}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-section="day">${dayRows}</table>`, "padding-top:28px;") : "";

  const fiveRows = p.five.map((r, i) => {
    const url = `${base}/donors/${encodeURIComponent(r.donorId)}`;
    return `<tr><td style="padding:20px 0;${i < p.five.length - 1 ? `border-bottom:1px solid ${RULE};` : ""}" data-five="${esc(r.donorId)}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="30" valign="top" style="font-family:${SERIF};font-weight:400;font-size:26px;line-height:1;color:${BRASS};">${i + 1}</td>
      <td valign="top"><div style="font-family:${SERIF};font-weight:400;font-size:21px;color:${INK};"><a href="${url}" style="color:${INK};text-decoration:none;">${esc(r.name)}</a>${whole(r.stakeCents) > 0 ? ` <span style="font-family:${SANS};color:${EMERALD};font-size:17px;white-space:nowrap;">&nbsp;${esc(money(r.stakeCents))}</span>` : ""}</div>
        ${r.what ? `<div style="font-family:${SANS};font-size:14.5px;line-height:1.55;color:${SOFT};margin-top:6px;">${esc(r.what)}</div>` : ""}
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;"><tr><td style="border:1px solid ${EMERALD};border-radius:999px;padding:7px 16px;">
          <a href="${url}" style="font-family:${SANS};font-size:13.5px;color:${EMERALD};text-decoration:none;">Open ${esc(possessive(r.callName || firstOf(r.name)))} profile &rarr;</a></td></tr></table>
      </td></tr></table></td></tr>`;
  }).join("");
  const five = p.five.length ? pad(`${section(fiveHeading(p.five.length))}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-section="five">${fiveRows}</table>`, "padding-top:28px;") : "";

  const winRows = p.wins.map(w => `<tr><td style="padding:8px 0;font-family:${SANS};font-size:15px;line-height:1.55;color:${SOFT};" data-win="${esc(w.key)}">
      <span style="color:${EMERALD};">&#10003;</span>&nbsp; <a href="${esc(w.url)}" style="color:${INK};font-weight:600;text-decoration:none;">${esc(w.lead)}</a> ${esc(w.rest)}</td></tr>`).join("");
  const wins = p.wins.length ? pad(`${section("Worth doing today")}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-section="wins">${winRows}</table>`, "padding-top:28px;") : "";

  const button = pad(`<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr><td bgcolor="${EMERALD}" style="background:${EMERALD};border-radius:999px;padding:15px 36px;">
      <a href="${base}/dashboard" data-email-button style="font-family:${SANS};font-size:16px;color:${WHITE};text-decoration:none;">Open today in Steward</a></td></tr></table>`, "padding-top:32px;padding-bottom:36px;text-align:center;");

  const quiet = `${weekLine(p)}${waitingLine(p.older)}`;
  const settings = `${base}/app/settings?section=myemail`;
  const foot = emailOn
    ? `You get this because the morning email is on. <a href="${settings}" style="color:${SOFT};text-decoration:underline;">Morning email settings</a> · <a href="${esc(S().staffUnsubscribeUrl(u, org.id))}" style="color:${SOFT};text-decoration:underline;">Unsubscribe</a>`
    : `<span data-footer="email-off">This is a preview. Your morning email is off in <a href="${settings}" style="color:${SOFT};text-decoration:underline;">Settings</a>, so nothing goes out.</span>`;
  const footer = `<tr><td class="pad" bgcolor="${CREAM}" style="background:${CREAM};padding:18px 40px 22px;font-family:${SANS};font-size:12px;line-height:1.6;color:${SOFT};" data-section="quiet">
      <div>${esc(quiet)}</div><div>${foot}</div></td></tr>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subjectFor(p, org))}</title>
<style>body{margin:0;padding:0;} .pad{padding-left:40px;padding-right:40px;}
@media (max-width:480px){.pad{padding-left:22px!important;padding-right:22px!important;} .hi{font-size:32px!important;} .wrap{border-radius:0!important;}}</style></head>
<body style="margin:0;padding:0;background:${PAGE};" bgcolor="${PAGE}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE};"><tr><td align="center" style="padding:28px 0;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${CARD}" style="width:100%;max-width:600px;background:${CARD};border-radius:6px;overflow:hidden;" data-morning="thread4">
${photo}${greeting}${notice}${day}${five}${wins}${button}${footer}
</table></td></tr></table></body></html>`;
}

// The plain-text part: the same words, in the same order, with each link written out.
function renderText(org, u, p, { emailOn = true } = {}) {
  const base = require("../shared/publicUrl").publicAppUrl();
  const L = [`Good morning, ${firstOf(u.name)}.`];
  if (todayLine(p)) L.push(todayLine(p));
  if (p.notice) L.push("", "SOMETHING WE NOTICED", p.notice.text);
  if (p.day.length) { L.push("", "YOUR DAY"); for (const d of p.day) L.push(`${d.time}  ${d.title}${d.withWho ? ` ${d.withWho}` : ""}${d.line ? `\n       ${d.line}` : ""}`); }
  if (p.five.length) {
    L.push("", fiveHeading(p.five.length).toUpperCase());
    p.five.forEach((r, i) => L.push(`${i + 1}. ${r.name}${whole(r.stakeCents) > 0 ? `  ${money(r.stakeCents)}` : ""}`, ...(r.what ? [`   ${r.what}`] : []), `   Open ${possessive(r.callName || firstOf(r.name))} profile: ${base}/donors/${encodeURIComponent(r.donorId)}`));
  }
  if (p.wins.length) { L.push("", "WORTH DOING TODAY"); for (const w of p.wins) L.push(`- ${w.lead} ${w.rest}`, `  ${w.url}`); }
  L.push("", `Open today in Steward: ${base}/dashboard`, "",
    `${weekLine(p)}${waitingLine(p.older)}`,
    emailOn ? `You get this because the morning email is on.\nMorning email settings: ${base}/app/settings?section=myemail\nUnsubscribe: ${S().staffUnsubscribeUrl(u, org.id)}` : "This is a preview. Your morning email is off in Settings, so nothing goes out.");
  return L.join("\n");
}

// The items an email carries, as "Last sent" counts them.
const itemCount = p => p.five.length + p.day.length + p.wins.length + (p.notice ? 1 : 0);

// Send it from the org's own sender (orgSendingIdentity: a verified person at its domain, else its name over
// Steward's shared address), to her own address, with both parts. The org's Staff mail switch still decides first.
async function send(org, to, subject, html, text, told = {}) {   // FIX-90 item 2: `told` carries why it did not go
  const c = S();
  if (!to) return false;
  const gate = await c.orgMaySendEmail(org.id, c.mailPolicy.CATEGORY.STAFF);
  if (!gate.send) { console.log(`[morning-today] not sending to ${to} (${gate.reason})`); told.reason = gate.reason; return false; }
  if (!process.env.RESEND_API_KEY) { told.reason = "no_provider"; return false; }
  const ident = await c.orgSendingIdentity(org.id).catch(() => null);
  const from = (ident && ident.from) || process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  try {
    const { error } = await c.resend.emails.send({ from, to, subject, html, text, _stewardOrgId: org.id, _stewardKind: "digest" });
    if (error) { console.error("[morning-today] email error:", error.message); told.error = error; return false; }
  } catch (e) { console.error("[morning-today] email threw:", e.message); told.error = e; return false; }
  return true;
}

module.exports = { composeToday, renderHtml, renderText, subjectFor, todayLine, itemCount, send, neverSends, NEVER_KINDS, photoFor, noticed, NOTICE_MIN_CALLED, NOTICE_MIN_OTHERS };
