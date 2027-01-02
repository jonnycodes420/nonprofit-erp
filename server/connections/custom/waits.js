// server/connections/custom/waits.js · FIX-111. WHAT WAITS FOR HER, IN WORDS, AND THE ANSWERS SHE CAN GIVE.
//
// Nothing here is lost and none of it is counted. Messages with the same thing wrong are one line and take one answer
// (`problem`, from fields.js and drain.js). An answer is one of:
//
//   about the fields   "Use total.value", "Paid", a fund, dollars or cents: saved as a new version of what she chose, so the
//                      next message is read the same way
//   about this gift    "Never a gift", "Keep it as it is", "Given back": kept on the gift's own line
//
// The rows are read here for the card, its list, and the alert. No name is stored on a row: it is read off the message.
"use strict";
const { sinceWords } = require("../../../shared/connectionWords.js");
const { pathText } = require("./message");
const F = require("./fields");

const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
const n = x => Number(x).toLocaleString("en-US");
const usd = c => "$" + (c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
const exact = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = d => sinceWords(d).replace(/, \d{4}$/, "");
const plural = (k, one, many = one + "s") => `${n(k)} ${k === 1 ? one : many}`;
const monthDay = iso => day(iso);

// Every gift that waits, for these sources: one round trip. A refund held back until its gift arrives, and a message the
// database refused, settle by themselves and need nobody.
const BY_ITSELF = ["refund_unknown", "not_saved"];
async function waitsOf(query, orgId, sourceIds) {
  if (!sourceIds.length) return [];
  return (await query(
    `SELECT g.source_id, g.message_id, g.n, g.payment_id, g.reason, g.problem, g.detail, g.cents::float8 AS cents, g.made_on::text AS on, m.seq::float8 AS seq, m.received_at
       FROM source_message_gifts g JOIN source_messages m ON m.id = g.message_id
      WHERE g.org_id=? AND g.source_id = ANY(?::text[]) AND g.state='waiting' ORDER BY m.seq, g.n`, [orgId, sourceIds]))
    .map(r => ({ sourceId: r.source_id, messageId: r.message_id, n: r.n, paymentId: r.payment_id, reason: r.reason, problem: r.problem, detail: parse(r.detail), cents: r.cents, on: r.on, receivedAt: r.received_at }));
}

const LEAVE = { do: "leave_out", label: "Never a gift" };
const FIELDS = { do: "fields", label: "Change the fields" };
// One line of the list: { title, sentence, options }. `label` is the company, `who` the gift in words ("Leo Marsh, $40, Dec 27").
function lineOf(g, label, who) {
  const d = g.detail, one = g.rows.length === 1, many = one ? "" : ` ${plural(g.rows.length, "message")} ${g.rows.length === 1 ? "waits" : "wait"} on this answer.`;
  const about = one && who ? `${who}. ` : "";
  switch (g.reason) {
    case "missing": {
      const what = { amount: "amount", date: "date", paymentId: "payment ID", email: "donor", donor: "donor", status: "status" }[d.field] || "field";
      // Said about a payment that is a gift already, it may be news of it (money given back, say), so she is told which.
      const leave = d.here ? { ...LEAVE, label: "Leave the gift as it is" } : LEAVE, already = d.here ? ` ${one ? "This payment is" : "These payments are"} already in Steward.` : "";
      const worth = d.cents ? `, which is ${exact(d.cents)}` : d.field === "amount" ? ". Steward will ask whether it is dollars or cents" : "";
      const has = d.was ? `${label} used to send “${d.was}”.` : `This message doesn't say the ${what}.`;
      return d.to ? { title: `The ${what} moved`, sentence: `${has} ${one ? "This message has" : `${plural(g.rows.length, "message")} have`} “${d.to}” instead${one && d.value ? `: ${d.value}${worth}` : ""}.${already}`, options: [{ do: "use_field", label: one && d.cents ? `Use ${d.to}, ${exact(d.cents)}` : `Use ${d.to}` }, ...(d.here ? [leave] : [])] }
        : { title: `The ${what} is missing`, sentence: `${about}${has}${already}${many}`, options: [FIELDS, leave] };
    }
    case "status_new": return { title: "A status Steward hasn't seen", sentence: `${about}${label} says “${d.value}”. Is this money you have?${many}`,
      options: [{ do: "status", value: "paid", label: "Paid" }, { do: "status", value: "not_yet", label: "Not yet" }, { do: "status", value: "never", label: "Never a gift" }, { do: "status", value: "given_back", label: "Given back" }] };
    case "word_new": return { title: "Is this money you have?", sentence: `${about}${label} says “${d.field}: ${d.value}”.${many}`,
      options: [{ do: "word", value: "paid", label: "Paid" }, { do: "word", value: "not_yet", label: "Not yet" }, { do: "word", value: "never", label: "Never a gift" }, { do: "word", value: "given_back", label: "Given back" }] };
    case "refund_which": return { title: "Which gift was given back?", sentence: `${label} says ${d.cents ? `${usd(d.cents)} of ` : ""}payment ${g.rows[0].paymentId} was given back, and more than one gift has that payment ID.${d.open ? " One of them still waits for your answer below." : ""}`,
      options: [...d.gifts.map((x, i) => ({ do: "which", value: x.id, label: `${x.name || `Gift ${i + 1}`}, ${usd(x.cents)}` })), ...(d.all ? [{ do: "which", value: "all", label: `All of them, ${usd(d.all)}` }] : []), { do: "leave_out", label: "I recorded it" }] };
    case "fund_new": return { title: "A fund Steward hasn't seen", sentence: `${about}${label} says “${d.value}”. Which of your funds is it?${many}`, options: [{ do: "fund", label: "Choose the fund" }] };
    case "unit": { const v = Number(d.value); return { title: "Dollars or cents?", sentence: `${about}${label} says ${d.value}.${many}`,
      options: [{ do: "unit", value: "dollars", label: Number.isFinite(v) ? exact(v * 100) : "Dollars" }, { do: "unit", value: "cents", label: Number.isFinite(v) ? exact(v) : "Cents" }] }; }
    case "date_order": return { title: "Which day is it?", sentence: `${about}${label} says ${d.value}.${many}`, options: [{ do: "date_order", value: "mdy", label: monthDay(d.a) }, { do: "date_order", value: "dmy", label: monthDay(d.b) }] };
    case "bad_amount": case "bad_date": { const amount = g.reason === "bad_amount"; return { title: `The ${amount ? "amount" : "day"} can't be read`, sentence: `${about}${label} says “${d.value}”.${d.here ? " This payment is already in Steward." : ""}`, options: [FIELDS, d.here ? { ...LEAVE, label: "Leave the gift as it is" } : LEAVE] }; }
    case "currency": return { title: "Not in US dollars", sentence: `${about}${label} says “${d.value}”. Steward keeps gifts in US dollars, so log ${one ? "this one" : "these"} by hand.`, options: [LEAVE] };
    case "negative": return { title: "An amount below zero", sentence: `${about}${label} says ${d.value}. Was this money given back?`, options: [{ do: "given_back", label: "Given back" }, LEAVE] };
    case "fee": return { title: "The fee doesn't fit", sentence: `${about}${label} says ${d.value}, which can't be the fee on this gift.`, options: [FIELDS, LEAVE] };
    case "no_list": return { title: "The list of gifts moved", sentence: `${label} used to send its gifts in “${d.was}”, and ${one ? "this message doesn't" : "these messages don't"} have it.`, options: [FIELDS, LEAVE] };
    case "refund_no_id": return { title: "Money given back, with no payment ID", sentence: `${about}Steward can't tell which gift it was. Record it on the gift by hand.`, options: [FIELDS, { do: "leave_out", label: "I recorded it" }] };
    case "refund_unknown": return { title: "Money given back on a payment Steward doesn't have", sentence: `${one ? `Payment ${g.rows[0].paymentId}${d.cents ? `, ${usd(d.cents)}` : ""}.` : `${plural(g.rows.length, "payment")}.`} ${one ? "It waits" : "They wait"} until the gift arrives, then ${one ? "it is" : "they are"} recorded on it.`, options: [{ do: "leave_out", label: "Stop waiting" }], itself: true };
    case "refund_part": return { title: "Was only part of it given back?", sentence: `${label} says ${usd(d.cents)} on a ${usd(d.of)} gift that was given back.`, options: [{ do: "part", label: `${usd(d.cents)} back` }, { do: "all", label: `All ${usd(d.of)} back` }] };
    case "refund_more": return { title: "More given back?", sentence: `${usd(d.before)} of this ${usd(d.of)} gift was already given back. ${label} now says ${usd(d.cents)}.`, options: [{ do: "more", label: `${usd(d.cents)} more` }, { do: "in_all", label: `${usd(d.cents)} in all` }] };
    case "refund_over": return { title: "More given back than was given", sentence: `${label} says ${usd(d.cents)} was given back on a ${usd(d.of)} gift. Look at the gift, and record what is right by hand.`, options: [{ do: "leave_out", label: "I looked at it" }] };
    case "same_id": return { title: "Two gifts with one payment ID", sentence: `${about}${label} sent it in one message with another gift, and both say payment ID ${g.rows[0].paymentId}. Is it a gift of its own?`, options: [{ do: "another", label: "A gift of its own" }, { do: "leave_out", label: "The same gift" }] };
    case "says_back": return { title: "Was this money given back?", sentence: `${about}${label} ${d.here ? "sent this payment again, and it" : "sent a payment that"} says “${d.field}: ${d.value}”.`,
      options: d.here ? [...(d.cents && d.cents < d.of ? [{ do: "part", label: `${usd(d.cents)} back` }] : []), { do: "all", label: `All ${usd(d.of)} back` }, { do: "keep", label: "Leave the gift as it is" }, FIELDS] : [{ do: "a_gift", label: "It is a gift" }, LEAVE, FIELDS] };
    case "changed": return { title: "A payment that changed", options: [{ do: "keep", label: "Keep the gift as it is" }],
      sentence: d.what === "amount" ? `This payment was ${usd(d.was)} and now says ${usd(d.now)}.` : d.what === "date" ? `This payment was on ${day(d.wasOn)} and now says ${day(d.on)}.`
        : d.what === "who" ? "This payment now names another donor." : d.what === "fund" ? "This payment now names another fund." : "This payment is a gift in Steward, and now says it isn't one." };
    default: return { title: "Not saved yet", sentence: "Steward couldn't save this one. It tries again by itself.", options: [LEAVE], itself: true };
  }
}

function groups(rows) {
  const by = new Map();
  for (const r of rows) { const k = `${r.sourceId}|${r.problem}`; if (!by.has(k)) by.set(k, { ...r, rows: [] }); by.get(k).rows.push(r); }
  return [...by.values()];
}

// What the card and the alert say. { needsYou, messages, words, itself }
function waitWords(rows) {
  const hers = rows.filter(r => !BY_ITSELF.includes(r.reason)), itself = rows.length - hers.length;
  const messages = new Set(hers.map(r => r.messageId)).size;
  return { needsYou: messages > 0, messages, short: messages ? `${plural(messages, "message")} waiting` : "",
    unreadWords: messages ? `${plural(messages, "message")} ${messages === 1 ? "waits" : "wait"} for your answer. ${messages === 1 ? "It isn't" : "None of them is"} counted yet.` : "",
    pendingWords: itself ? `${plural(itself, "message")} ${itself === 1 ? "waits" : "wait"} for a gift that hasn't come yet.` : "", unread: messages, pending: itself, found: 0, foundCents: 0, foundWords: "" };
}

const nameIn = (body, mapping, at) => {
  const e = body == null ? null : (F.entriesOf(body, mapping.list) || [])[at];
  if (!e) return "";
  return mapping.donorName.map(p => F.pull(e, p)).filter(F.has).join(" ").trim().slice(0, 80) || String((mapping.email && F.pull(e, mapping.email)) || "").slice(0, 120);
};
// FIX-273: the payments that wait here, each with the name its message gives, for "is this month's gift already here?".
async function namedWaits(query, orgId, sourceIds) {
  const rows = (await waitsOf(query, orgId, sourceIds)).filter(r => !r.reason.startsWith("refund_")), out = [];
  if (!rows.length) return out;
  const maps = new Map();
  for (const id of new Set(rows.map(r => r.sourceId))) maps.set(id, await require("./drain").mappingOf(orgId, id));
  const bodies = new Map((await query("SELECT id, body FROM source_messages WHERE org_id=? AND id = ANY(?::text[])", [orgId, [...new Set(rows.map(r => r.messageId))]])).map(m => [m.id, m.body == null ? null : parse(m.body)]));
  for (const r of rows) { const m = maps.get(r.sourceId), who = m && nameIn(bodies.get(r.messageId), m.mapping, r.n); if (who) out.push({ sourceId: r.sourceId, who, cents: r.cents, since: r.on }); }
  return out;
}
// What each of these has sent by itself: { on: the last day of a message Steward could read, unread: something newer can't be or
// hasn't been, stopped: when its address stopped taking messages }.
async function heardOn(query, orgId, sourceIds, tz) {
  if (!sourceIds.length) return new Map();
  const rows = await query(
    `SELECT s.id, a.stopped_at, m.good, m.bad FROM unnest(?::text[]) AS s(id)
       LEFT JOIN LATERAL (SELECT stopped_at FROM source_addresses WHERE source_id = s.id AND org_id = ? AND closed_at IS NULL AND stopped_at IS NOT NULL LIMIT 1) a ON TRUE
       LEFT JOIN LATERAL (SELECT MAX(x.received_at) FILTER (WHERE x.ok AND NOT x.pasted) AS good, MAX(x.received_at) FILTER (WHERE NOT x.ok) AS bad FROM (
              SELECT m.received_at, m.pasted, m.state <> 'new' AND NOT EXISTS (SELECT 1 FROM source_message_gifts g WHERE g.message_id = m.id AND g.state = 'waiting' AND NOT g.reason = ANY(?::text[])) AS ok
                FROM source_messages m WHERE m.org_id = ? AND m.source_id = s.id) x) m ON TRUE`, [sourceIds, orgId, BY_ITSELF, orgId]);
  const day = at => (at ? require("../../../shared/numbers/orgTime").orgToday({ timezone: tz }, new Date(at)) : null);   // ORG_TZ_SEAM_OK
  return new Map(rows.map(r => [r.id, { on: day(r.good), unread: !!r.bad && !(r.good && new Date(r.good) >= new Date(r.bad)), stopped: r.stopped_at || null }]));
}
// The list the card opens: one line for each problem.
async function listOf(query, orgId, source, mapping) {
  const rows = await waitsOf(query, orgId, [source.id]), gs = groups(rows).slice(0, 100);
  const bodies = new Map((await query("SELECT id, body FROM source_messages WHERE org_id=? AND id = ANY(?::text[])", [orgId, gs.map(g => g.messageId)])).map(m => [m.id, m.body == null ? null : typeof m.body === "string" ? JSON.parse(m.body) : m.body]));
  const twins = gs.filter(g => g.reason === "refund_which").flatMap(g => g.detail.gifts.map(x => x.giftId)).filter(Boolean);
  const names = new Map(twins.length ? (await query("SELECT g.id, d.name FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id=? AND g.id = ANY(?::text[]) AND d.erased_at IS NULL", [orgId, twins])).map(x => [x.id, x.name]) : []);
  return gs.map(g => {
    const r = g.rows[0], who = [nameIn(bodies.get(r.messageId), mapping, r.n), r.cents != null && usd(Math.abs(r.cents)), r.on && day(r.on)].filter(Boolean).join(", ");
    // A field that holds somebody's email is read off the message here: no email is kept on the line.
    if (g.detail.field === "email" && g.detail.path) { const e = (F.entriesOf(bodies.get(r.messageId) || {}, mapping.list) || [])[r.n], v = e && F.pull(e, g.detail.path); if (F.has(v)) g.detail = { ...g.detail, value: String(v).slice(0, 80) }; }
    if (g.reason === "refund_which") g.detail = { ...g.detail, gifts: g.detail.gifts.map(x => ({ ...x, name: names.get(x.giftId) || null })) };
    return { problem: g.problem, reason: g.reason, messages: new Set(g.rows.map(x => x.messageId)).size, messageId: g.messageId, ...lineOf(g, source.display_name, who) };
  });
}

// The alert for a connection's office task and email (server/boot/helpers-1.js sweepQuietConnections).
async function unreadOf(query, orgId, source) { return waitWords(await waitsOf(query, orgId, [source.id])); }

// ── HER ANSWER ─────────────────────────────────────────────────────────────
// The mapping after it, or null when the answer is about the gift and not the fields.
function mappingAfter(mapping, g, { how, value }, funds) {
  const m = { ...mapping, funds: { ...mapping.funds }, statuses: { ...mapping.statuses }, instead: { ...mapping.instead } }, key = String(g.detail.value || "").trim().toLowerCase().slice(0, 300);
  if (how === "use_field" && g.detail.path && F.FIELDS.includes(g.detail.field)) { m.instead[g.detail.field] = [...(m.instead[g.detail.field] || []), g.detail.path].slice(-10); return m; }
  if (how === "status" && g.reason === "status_new" && F.STATUS_ANSWERS.includes(value)) { m.statuses[key] = value; return m; }
  if (how === "word" && g.reason === "word_new" && F.STATUS_ANSWERS.includes(value)) { const k = F.pathKey(g.detail.path), w = String(g.detail.value).toLowerCase(); m.words = { ...mapping.words, [k]: { ...(mapping.words || {})[k], [w]: value } }; return m; }
  if (how === "fund" && g.reason === "fund_new" && (value === "none" || funds.some(f => f.id === value && !f.retired))) { m.funds[key] = value; return m; }
  if (how === "unit" && g.reason === "unit" && ["dollars", "cents"].includes(value)) { m.units = { ...mapping.units, [F.pathKey(g.detail.path || m.amount)]: value }; return m; }
  if (how === "date_order" && g.reason === "date_order" && ["mdy", "dmy"].includes(value)) { m.dateOrder = value; return m; }
  return null;
}
const ABOUT_THE_GIFT = { leave_out: null, keep: ["changed", "says_back"], a_gift: ["says_back"], another: ["same_id"], which: ["refund_which"], given_back: ["negative"], part: ["refund_part", "says_back"], all: ["refund_part", "says_back"], more: ["refund_more"], in_all: ["refund_more"] };
const aboutTheGift = (g, how, value) => Object.hasOwn(ABOUT_THE_GIFT, how) && (how !== "which" || (value === "all" ? !!g.detail.all : (g.detail.gifts || []).some(x => x.id === value))) && (!ABOUT_THE_GIFT[how] || ABOUT_THE_GIFT[how].includes(g.reason)) && !(how === "leave_out" && g.reason === "changed");

module.exports = { waitsOf, lineOf, groups, waitWords, listOf, unreadOf, namedWaits, heardOn, mappingAfter, aboutTheGift, usd, day, pathText };
