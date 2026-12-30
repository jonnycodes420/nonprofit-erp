// server/connections/custom/card.js · FIX-111. ONE CARD FOR EACH COMPANY PEOPLE CONNECTED.
//
// Built beside the companies Steward knows (server/connections/cards.js), from the same figures by the same rules. What is
// its own is `custom`: where its setup stands, whether it is paused or its address has stopped, and what waits.
"use strict";
const { configOf } = require("../setup");
const { isCustom, LIMIT } = require("./store");
const { waitsOf, waitWords, day } = require("./waits");
const OT = require("../../../shared/numbers/orgTime.js");

const n = x => Number(x).toLocaleString("en-US");
const plural = (k, one, many = one + "s") => `${n(k)} ${k === 1 ? one : many}`;

// Where each open connection stands. Map id -> facts.
async function factsOf(query, orgId, sources, tz) {
  const mine = sources.filter(s => isCustom(s.provider) && s.status !== "disconnected"), ids = mine.map(s => s.id), out = new Map();
  if (!ids.length) return out;
  const addresses = new Map((await query("SELECT source_id, hint, created_at, stopped_at, signing_sealed IS NOT NULL AS signed FROM source_addresses WHERE org_id=? AND source_id = ANY(?::text[]) AND closed_at IS NULL", [orgId, ids])).map(a => [a.source_id, a]));
  const kept = new Map((await query("SELECT source_id, COUNT(*) FILTER (WHERE state='new')::int AS fresh, COUNT(*)::int AS total, MAX(received_at) AS last FROM source_messages WHERE org_id=? AND source_id = ANY(?::text[]) GROUP BY 1", [orgId, ids])).map(k => [k.source_id, k]));
  const mapped = new Set((await query("SELECT DISTINCT source_id FROM source_mappings WHERE org_id=? AND source_id = ANY(?::text[])", [orgId, ids])).map(m => m.source_id));
  const waits = await waitsOf(query, orgId, ids);
  for (const s of mine) {
    const c = configOf(s), a = addresses.get(s.id) || {}, k = kept.get(s.id) || { fresh: 0, total: 0, last: null }, on = d => (d ? OT.orgDayOf(d, { timezone: tz }) : null);
    out.set(s.id, { onAt: c.onAt || null, paused: c.paused ? { byName: c.paused.byName, on: on(c.paused.at) } : null, hint: a.hint || null, madeOn: on(a.created_at), stoppedAt: a.stopped_at || null, signed: a.signed === true,
      fresh: k.fresh, total: k.total, lastOn: on(k.last), mapped: mapped.has(s.id), waits: waitWords(waits.filter(w => w.sourceId === s.id)) });
  }
  return out;
}

async function customCards({ query, C, today, tz, bucket, asking, connectionState }, orgId, sources) {
  const facts = await factsOf(query, orgId, sources, tz), empty = { dates: [], gifts30: 0, cents30: 0, last: null };
  return sources.filter(s => facts.has(s.id)).map(s => {
    const f = facts.get(s.id), b = bucket.get(s.id) || empty;
    const state = connectionState(C.assessConnection({ connected: true, lastError: s.last_error, lastGiftDate: b.last, giftDates: b.dates, today, fallbackDays: C.QUIET_FALLBACK_DAYS }));
    // Nothing is late from a connection that isn't on.
    if (state.status === "quiet" && (!f.onAt || f.paused || f.stoppedAt)) state.status = "healthy";
    return { id: s.id, kind: "source", provider: s.provider, label: s.display_name, mode: "message", custom: f,
      subtitle: "Sends each gift to your private address.", connected: true, canDisconnect: true, credentialHeld: null, action: null, actionLabel: null, oauthProvider: null,
      lastSyncedAt: s.last_synced_at, lastTriedAt: s.last_tried_at || null, ...state,
      gifts30: b.gifts30, dollars30Cents: b.cents30, lastGiftDate: b.last, figureSource: { key: "connection-gifts", params: { connection: s.id } },
      needsLocations: false, firstRead: null, questions: asking.get(s.id) || 0, waiting: f.onAt && !f.paused && (f.waits.needsYou || f.waits.pending) ? f.waits : null };
  });
}

// Its flow, for what only a connection like this can be. null: the words any giving source has.
function flowOf(card, out, step) {
  const f = card.custom, to = { section: "connections", focus: card.provider };
  if (f.stoppedAt) return out("needs_you", `More than ${n(LIMIT)} messages came in an hour, so Steward stopped taking them. If this wasn't you, make a new address.`, { step: step("Make a new address", to), unreadable: true });
  if (f.paused) return out("waiting", `${f.paused.byName} paused this on ${day(f.paused.on)}. ${f.fresh ? `${plural(f.fresh, "message")} ${f.fresh === 1 ? "is" : "are"} kept and ${f.fresh === 1 ? "comes" : "come"} in when you turn it back on.` : "Messages are kept until you turn it back on."}`, { step: step("Turn it back on", to), paused: true });
  if (!f.onAt && !f.total) return out("waiting", `No message has arrived since you made the address on ${day(f.madeOn)}. Check that it is pasted in ${card.label}.`, { step: step("Finish setting it up", to) });
  if (!f.onAt) return out("needs_you", `${plural(f.total, "message")} arrived. ${f.mapped ? "Look at the gift it makes, then turn it on." : "Say which field is which, then turn it on."}`, { step: step("Finish setting it up", to) });
  return null;
}
// What stops it from moving, for the badge.
function reasonsOf(card) {
  const f = card.custom, r = [];
  if (f.stoppedAt) r.push("too many messages");
  if (f.paused) r.push("paused");
  if (!f.onAt) r.push("not turned on yet");
  if (f.onAt && !f.paused && f.waits.needsYou) r.push(f.waits.short);
  return r;
}
const PAUSED = { label: "Paused", definition: "Somebody paused it. Messages are kept, and come in when it is turned back on." };

module.exports = { factsOf, customCards, flowOf, reasonsOf, PAUSED };
