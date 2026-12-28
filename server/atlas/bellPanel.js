// server/atlas/bellPanel.js · FIX-118. WHAT THE NOTIFICATIONS PANEL DRAWS, AND THE NUMBER ON THE BELL.
//
// GET /atlas/activity hands every line it lists through here, so the number and the list are one set. Each line gets what the
// panel draws (client/src/components/atlas/BellPanel.jsx) and nothing works out twice:
//   title    the fact, in one short sentence      detail   how it came, and when, in the org's time zone (INV-7)
//   day      the org's day it came in             opens    a request of hers to open: a suggestion or a question that waits
//                                                          opens itself (older rows still hold a link to Tasks), and so
//                                                          does a line with no page of its own
// { today, yesterday, from, days: { "2026-12-24": "December 24" }, news, failed, newest }: `news` is how many lines are new
// to her; the bell's number is that plus what waits. `newest` is the time she posts when she opens it (POST /me/bell-seen).
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const { DAYS } = require("../core/bell");

// "Marked Undine's call done" is something Steward did, so it says so; anything else keeps its own words.
const DID = /^(Marked|Added|Drafted|Logged|Noted|Took|Recorded|Sent|Kept|Undid|Saved)\b/;
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
const plain = s => String(s || "").replace(/([^.])\.$/, "$1");

function drawn(i, org, today) {
  const at = new Date(i.at), day = orgTime.orgToday(org, at);
  const clock = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: orgTime.normalizeTimezone(org && org.timezone) }).replace(/\u202f/g, " ");
  const on = day === today ? "" : orgTime.civilLocale(day, { month: "long", day: "numeric" });
  const line = String(i.line || "");
  const title = i.title || (i.kind === "mention" ? `${i.by || "Somebody"} ${line}` : DID.test(line) ? `Steward ${lower(line)}` : line);
  const when = i.allDay ? "" : i.waits && on ? `${on}, ${clock}` : clock;   // what waits has no day above it
  const ended = i.state === "undone" || i.allUndone ? "undone" : i.state === "discarded" ? "discarded" : "";
  const detail = i.kind === "question" ? `Steward asked ${on ? `on ${on} ` : ""}at ${clock}` : i.kind === "more" ? "" : [plain(i.detail), when, ended].filter(Boolean).join(" · ");
  const opens = i.requestId && ((i.waits && (i.kind === "proposal" || i.kind === "question")) || !(i.link && i.link.tab)) ? i.requestId : null;
  return { ...i, title: plain(title), detail, day, ...(opens ? { opens } : {}) };
}

async function panel(query, orgId, items, failed) {
  const [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const today = orgTime.orgToday(org), out = items.map(i => drawn(i, org, today));
  const days = {};
  for (const i of out) if (!days[i.day]) days[i.day] = orgTime.civilLocale(i.day, { month: "long", day: "numeric", ...(i.day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  const notices = out.filter(i => i.fresh !== undefined), times = notices.map(i => new Date(i.at).getTime());
  return { items: out, news: notices.filter(i => i.fresh).length, failed, newest: times.length ? new Date(Math.max(...times)).toISOString() : null,
    today, yesterday: orgTime.addDays(today, -1), from: orgTime.addDays(today, -DAYS), days };
}

module.exports = { panel };
