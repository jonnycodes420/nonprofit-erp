// server/atlas/biggestDonor.js · ATLAS-17 item 2. "BIGGEST DONOR" RANKS PEOPLE AND ORGANIZATIONS ALIKE.
//
// Jarvis (4 to 5 Dec), in the walk org, eight failures of "Who is our biggest donor?": it was read as a person
// named "our biggest donor" ("I couldn't find our biggest donor, add them first") or substituted the Everyone
// count (135), while "Fenwick Holdings, Inc., $146,375 lifetime, 96 gifts" tops the Donors page. In Harborlight,
// whose top giver is a person, it passed.
//
// Read in code before any model, AI on or off, and answered from the screens' own reads, as her:
//   lifetime (no period, "ever", "of all time")   GET /donors?sort=lifetime&dir=desc   the Donors page's Lifetime sort
//   a period ("this year", "last fiscal year", "in 2025")   GET /reports/top-donors   Reports > Top donors
// Neither read filters by kind: a person and an organization are both rows in `donors`, ranked by one figure.
"use strict";
const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
const n = x => Number(x || 0).toLocaleString("en-US");
const { storedCentsOr0 } = require("../money/cents");

const LEAD = /^(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\s]+)?(?:who(?:'s| is| was| are| were)?|which (?:donor|person|supporter|giver|organi[sz]ation) (?:is|was|has been)|name)\s+(?:our|my|the)\s+(?:single\s+)?(?:biggest|largest|top|best|most generous|number one|#1|no\.? ?1)\s+(?:donor|giver|supporter|funder|contributor)\b(.*)$/;
const MOST = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?who\s+(?:has\s+)?(?:given|gave|gives|donated|donates|contributed)\s+(?:us\s+)?(?:the\s+)?most(?:\s+money)?\b(.*)$/;
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

// The period in what is left of her words, or undefined when it is something else (then this reader says nothing).
function periodOf(rest) {
  const r = rest.replace(/^\s*(?:,|to us|for us|of ours|so far|right now|now|currently|overall|in total|by far)\s*/g, "").trim();
  if (!r || /^(?:ever|of all time|all time|all-time|lifetime|in our history|by lifetime giving|by lifetime)$/.test(r)) return null;
  const m = /^(?:in |for |during |over )?(this|last|the last|previous|prior) (?:fiscal )?(?:year|fy)(?: so far)?$/.exec(r);
  if (m) return { kind: "fiscal", which: m[1] === "this" ? 0 : -1 };
  const c = /^(?:in |for |during )?(?:(?:the )?calendar year )?(\d{4})$/.exec(r) || /^(?:in |for |during )?(this|last) calendar year$/.exec(r);
  if (c) return { kind: "calendar", year: c[1] };
  // ATLAS-21 item 3: any other span a total reads ("this month", "in November", "the past month", "since May 1")
  // is a ranking over those days (Jarvis: "Who is our biggest donor this month?" was a person named "our biggest
  // donor this month", "…in November?" a 204-gift list). Its days come from orgTotal.spanOf, the totals' reading.
  const w = require("./orgTotal").periodOfWords(r);
  if (w) return { kind: "span", period: w };
  return undefined;
}

function read(text) {
  const t = tidy(text);
  const m = LEAD.exec(t) || MOST.exec(t);
  if (!m) return null;
  const period = periodOf(m[1] || "");
  if (period === undefined) return null;
  return { kind: "biggest_donor", period, words: String(text || "").trim() };
}

const others = rows => rows.length ? ` Next: ${rows.map(r => `${r.name} (${usd(r.cents)})`).join(", ")}.` : "";

async function run(st, { get, query, orgId }) {
  if (!st.period) {
    const r = await get("/donors?sort=lifetime&dir=desc&limit=3");
    const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
    if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Sort it by Lifetime and the first name is your biggest donor." };
    const rows = list.map(d => ({ id: d.id, name: d.name, cents: storedCentsOr0(d.total_giving), gifts: Number(d.gift_count_live != null ? d.gift_count_live : d.gift_count) || 0 })).filter(x => x.cents > 0);
    if (!rows.length) return { line: "No one has given yet, so there is no biggest donor. The Donors page sorted by Lifetime will show them once gifts are recorded.", link: { tab: "people" } };
    const top = rows[0];
    return {
      line: `Your biggest donor by lifetime giving is ${top.name}: ${usd(top.cents)} across ${n(top.gifts)} ${top.gifts === 1 ? "gift" : "gifts"}.${others(rows.slice(1))} People and organizations are ranked together, the same as the Donors page sorted by Lifetime.`,
      link: { tab: "donor", donorId: top.id, section: "giving" },
      answer: { type: "why", count: rows.length, more: 0, definition: "Lifetime giving, the Donors page's Lifetime sort: people and organizations alike.",
        people: rows.map(x => ({ donorId: x.id, name: x.name, reason: `${usd(x.cents)} lifetime`, cents: x.cents, atStake: null })) },
    };
  }
  // A period: Reports > Top donors over that span, read as her.
  let qs = "scope=period&limit=3";
  if (st.period.kind === "span") {
    const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
    const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today
    const sp = await require("./orgTotal").spanOf(st.period.period, { org: o, today });
    if (sp.cant) return { line: sp.cant.replace("raised in it", "given in it") };
    qs += `&from=${sp.from}&to=${sp.to}`;
  } else if (st.period.kind === "calendar") {
    const y = /^\d{4}$/.test(String(st.period.year)) ? st.period.year : null;
    qs += `&yearMode=calendar${y ? `&year=${y}` : ""}`;
    if (!y && st.period.year === "last") { const cur = await get("/reports/top-donors?scope=period&limit=1&yearMode=calendar"); const yr = cur.body && cur.body.from ? Number(cur.body.from.slice(0, 4)) - 1 : null; if (yr) qs += `&year=${yr}`; }
  } else if (st.period.which === -1) {
    const cur = await get("/reports/top-donors?scope=period&limit=1");
    const b = cur.status < 300 && cur.body;
    if (!b || !b.from) return { line: "I couldn't read Reports > Top donors just now, so I won't guess." };
    const back = d => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
    qs += `&from=${back(b.from)}&to=${back(b.to)}`;
  }
  const r = await get(`/reports/top-donors?${qs}`);
  const b = r.status < 300 && r.body && Array.isArray(r.body.rows) ? r.body : null;
  if (!b) return { line: "I couldn't read Reports > Top donors just now, so I won't guess." };
  const OT = require("../../shared/numbers/orgTime");
  const span = b.from && b.to ? `${OT.formatCivil(b.from)} to ${OT.formatCivil(b.to)}` : "that period";
  const rows = b.rows.map(x => ({ id: x.id, name: x.name, cents: storedCentsOr0(x.total), gifts: Number(x.giftCount) || 0 })).filter(x => x.cents > 0);
  if (!rows.length) return { line: `No one gave from ${span}, so there is no biggest donor for it.`, link: { tab: "reports" } };
  const top = rows[0];
  return {
    line: `Your biggest donor from ${span} is ${top.name}: ${usd(top.cents)} across ${n(top.gifts)} ${top.gifts === 1 ? "gift" : "gifts"} in those days.${others(rows.slice(1))} People and organizations are ranked together, the same as Reports > Top donors for those dates; lifetime giving is a different ranking.`,
    link: { tab: "donor", donorId: top.id, section: "giving" },
    answer: { type: "why", count: rows.length, more: 0, definition: `Given ${span} only, Reports > Top donors: people and organizations alike.`,
      people: rows.map(x => ({ donorId: x.id, name: x.name, reason: `${usd(x.cents)} given ${span}`, cents: x.cents, atStake: null })) },
  };
}

module.exports = { read, run, periodOf };
