// server/core/phone/alerts.js · FIX-119. ALERTS ON THE PHONE: THE BELL'S NOTICES, SENT TO THE STAFF WHO ASKED FOR THEM.
//
// run() is the job, every minute (routes/jobs.js). For each person with a live device it asks what she may see (and sends
// nothing if that can't be read), and for each device it reads the notices the bell draws
// (server/core/bell.js), at her own size and kinds, and sends what is new to her. It never runs inside saving a gift.
//   · NOT TWICE. The notice is taken in notification_sends before it is sent, under "push:" and its id (a meeting's holds its
//     time) and the device's. Two runs at once cannot both take it. A device that is busy lets its own go, to be tried by the
//     next run, whatever her other devices did.
//   · NOT OLD. A notice is sent within two hours of coming in, or not at all, and never one from before she turned it on.
//   · NOT HER OWN DOING, but a large import she started is news to her: the bell's own rule.
//   · QUIET. From 9 PM to 7 AM on the organization's clock only a meeting is sent. At 7 the night is one alert a kind.
//   · NOT ALL AFTERNOON. More than five of a kind in an hour, or waiting, are one, and the next of that kind waits an hour.
//   · A GIFT GIVEN ANONYMOUSLY is never named, whatever she chose: a lock screen is read by others.
//   · ONLY WHAT SHE MAY SEE, asked again as it is sent: her devices, her place in the organization, and the person named.
"use strict";
const { query } = require("../../../db");
const orgTime = require("../../../shared/numbers/orgTime");
const { bellTotalCents } = require("../../../shared/numbers/bellMoney");
const { bellNotices } = require("../bell");
const P = require("../../auth/portfolio");
const D = require("./devices"), DOOR = require("./door"), W = require("./words"), PREFS = require("./prefs");
const { sendTo } = require("./send");

const MIN = 60 * 1000, HOUR = 60 * MIN;
const KEEP_TRYING = 2 * HOUR, MANY = 5, QUIET_FROM = 21, QUIET_TO = 7, EVENING = 19, AT_ONCE = 4, MOST = 5000, TESTS_AN_HOUR = 5;
const KINDS = ["gift", "refund", "card_failed", "import"];
const NO_GIVING = "volunteer_coordinator";   // sees no giving and no donors' pages (server/auth/auth.js), so hears nothing

// One alert to one device: "sent", "busy" or "gone" (deleted). A device that didn't take it waits for the next run. Its service
// is left alone for the rest of this one only when two people have found it down, in two organizations or in this one: nobody's
// own devices, and no other organization's alone, can silence anybody else.
async function toDevice(l, row, key, alert, ttl, down) {
  let device; try { device = await D.open(row); } catch { await D.remove(query, l.org_id, l.user_id, row.id); return "gone"; }
  const host = new URL(device.endpoint).host, saw = down.get(host) || new Map(), orgs = [...saw.values()];
  if (new Set(orgs).size >= 2 || orgs.filter(o => o === l.org_id).length >= 2) return "busy";
  const got = await sendTo(device, alert, { ttl });
  if (got === "sent") { down.delete(host); await D.used(query, row.id); }
  else if (got === "gone") await D.remove(query, l.org_id, l.user_id, row.id);
  else if (got === "down") down.set(host, saw.set(l.user_id, l.org_id));
  return got === "down" ? "busy" : got;
}

// The person an alert is about, as they stand now, or null: gone, in the Trash, erased, or not hers to see.
async function whoNow(l, id) {
  if (!id) return null;
  const v = P.visiblePeople(l.user, l.org_id);
  const [d] = await query(`SELECT d.id, d.name, (COALESCE(d.kind, '') = 'anonymous' OR EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.anonymous IS TRUE)) AS unnamed FROM donors d WHERE d.org_id = ? AND d.id = ? AND d.erased_at IS NULL AND d.deleted_at IS NULL${v ? ` AND ${v.sql("d")}` : ""}`, [l.org_id, id, ...(v ? v.args : [])]);
  return d || null;
}

// Take `keys`, make the alert, send it. Let them go if nothing took it, so the next run tries again.
async function deliver(l, key, down, names, make, ttl) {
  if (l.done) return 0;
  const keys = names.map(k => k.replace(/^push:/, `push:${l.device.id}:`));
  const held = await DOOR.reserve(query, l.org_id, l.user_id, keys);
  const letGo = async () => { if (held.length) await DOOR.release(query, l.org_id, l.user_id, held); return 0; };
  if (held.length !== keys.length) return letGo();   // another run has it
  try {
    const alert = await make();
    if (!alert) return letGo();
    if (l.others > 0) alert.body = `${l.org_name} · ${alert.body}`;
    const [row] = (await D.live(query, l.org_id, l.user_id, key)).filter(d => d.id === l.device.id);   // asked again, as it is sent
    const got = row ? await toDevice(l, row, key, alert, ttl, down) : "gone";
    if (got === "sent") return 1;
    l.done = true;   // nothing more to this device in this run
    return letGo();
  } catch (e) { await letGo(); throw e; }
}

const keyOf = i => `push:${i.id.replace(/^bell:/, "")}`;
const centsOf = list => bellTotalCents(list.map(i => i.facts));

// One notice as its own alert, its name read off the person as it is sent.
const own = (l, i) => async () => {
  if (i.kind === "import") return W.imported(i.facts, i.own);
  const who = await whoNow(l, i.facts.donorId);
  if (!who) return null;
  // A declined card has no gift to read, so anybody who has ever given anonymously isn't named there.
  const f = { ...i.facts, name: who.name }, names = l.prefs.names && !(i.kind === "card_failed" ? who.unnamed : f.anonymous);
  return i.kind === "gift" ? W.gift(f, names) : i.kind === "refund" ? W.refund(f, names) : W.card(f, i.link, names);
};

// Which of these this device was already sent.
const wasSent = async (l, keys) => {
  const mark = `push:${l.device.id}:`;
  return new Set([...await DOOR.sent(query, l.org_id, l.user_id, keys.map(k => k.replace(/^push:/, mark)))].map(k => k.replace(mark, "push:")));
};

async function meetings(l, key, down) {
  let n = 0;
  const rows = await DOOR.meetings(query, l.org_id, l.user_id);
  if (!rows.length) return 0;
  const at = m => new Date(m.starts_at), keys = m => `push:meeting:${m.id}:${at(m).toISOString()}`, sent = await wasSent(l, rows.map(keys));
  for (const m of rows.filter(x => !sent.has(keys(x)))) {
    n += await deliver(l, key, down, [keys(m)], async () => {
      let who = null;
      for (const id of m.person_ids || []) if ((who = await whoNow(l, id))) break;
      const c = orgTime.orgClock(l, at(m)), clock = `${c.hour % 12 || 12}:${String(c.minute).padStart(2, "0")} ${c.hour < 12 ? "AM" : "PM"}`;
      return W.meeting(m, who, clock, c.date, l.prefs.names && !(who && who.unnamed));
    }, (at(m) - new Date(l.now)) / 1000);
  }
  return n;
}

async function notices(l, key, down) {
  const now = new Date(l.now).getTime(), clock = orgTime.orgClock(l, new Date(l.now)), day = (d, h) => orgTime.localToInstant(`${d}T${String(h).padStart(2, "0")}:00`, orgTime.normalizeTimezone(l.timezone)).getTime();
  if (clock.hour >= QUIET_FROM || clock.hour < QUIET_TO) return 0;
  const on = { gift: l.prefs.gift, refund: l.prefs.refund, card_failed: l.prefs.card_failed, import: l.prefs.import, import_undone: false };
  if (!KINDS.some(k => on[k])) return 0;
  // One read for all her devices in this run.
  const read = l.read || (l.shared.read = l.read = await bellNotices(query, l.user, { on, floorCents: l.prefs.giftCents, giftPeople: PREFS.giftPeople(l.user, l.prefs), days: 1, limit: MOST }));
  const from = k => Math.max(new Date(l.from_at).getTime(), l.prefs.from[k] ? new Date(l.prefs.from[k]).getTime() : 0);
  const mine = read.items.filter(i => KINDS.includes(i.kind) && i.facts && on[i.kind] && (i.kind === "import" ? i.large && !i.stopped : !i.own) && new Date(i.at).getTime() >= from(i.kind));
  if (!mine.length) return 0;
  const morning = day(clock.date, QUIET_TO), evening = day(orgTime.addDays(clock.date, -1), EVENING), at = i => new Date(i.at).getTime();
  const night = clock.hour < QUIET_TO + KEEP_TRYING / HOUR ? mine.filter(i => at(i) >= evening && at(i) < morning) : [];
  const today = mine.filter(i => at(i) >= morning && at(i) >= now - KEEP_TRYING);
  const sent = await wasSent(l, [...night, ...today].map(keyOf)), fresh = list => list.filter(i => !sent.has(keyOf(i)));
  // The bell would list other gifts than she was told of (her size is under it, or she hears only of her own people's): tapping
  // opens the gifts themselves. A portfolio's rows are closed, and so is everybody else's on its bell, so there it is the bell.
  const { giftCents, bellCents, assigned } = l.prefs;
  const only = kind => (kind === "gift" && (giftCents < bellCents || assigned) && !P.isScoped(l.user) ? { size: giftCents, mine: assigned } : null);
  let n = 0;
  const each = async list => { for (const i of [...list].sort((a, b) => at(a) - at(b))) n += await deliver(l, key, down, [keyOf(i)], own(l, i), KEEP_TRYING / 1000); };
  for (const kind of KINDS) {
    const of = list => list.filter(i => i.kind === kind), left = of(fresh(night)), waiting = of(fresh(today));
    if (kind === "import" || left.length === 1) await each(left);
    else if (left.length) n += await deliver(l, key, down, left.map(keyOf), async () => W.many(kind, left.length, centsOf(left), "overnight", only(kind)), KEEP_TRYING / 1000);
    if (!waiting.length) continue;
    const hour = of(today).filter(i => at(i) >= now - HOUR);
    if (kind === "import" || (hour.length <= MANY && waiting.length <= MANY)) { await each(waiting); continue; }
    if (await DOOR.sentSince(query, l.org_id, l.user_id, `push:${l.device.id}:many:${kind}:`, 60)) continue;
    const all = [...new Set([...hour, ...waiting])], when = all.length === hour.length ? "this hour" : "over the last two hours";
    n += await deliver(l, key, down, [...waiting.map(keyOf), `push:many:${kind}:${waiting[0].id}`], async () => W.many(kind, all.length, centsOf(all), when, only(kind)), KEEP_TRYING / 1000);
  }
  return n;
}

async function run() {
  const key = D.vapid();
  if (!key) return { detail: "no key pair", orgs: [] };
  await D.purge(query, key);
  const list = (await D.listeners(query, key)).filter(l => l.role && l.role !== NO_GIVING);
  const down = new Map(), orgs = new Set();
  let sent = 0, failed = 0;
  const lane = async () => {
    for (let l = list.shift(); l; l = list.shift()) {
      try {
        l.user = { userId: l.user_id, orgId: l.org_id, role: l.role, portfolio: await P.accessFor(l.user_id, l.org_id, { strict: true }) };
        l.prefs = await PREFS.prefsFor(query, l.org_id, l.user_id);
        const shared = {};
        let n = 0;
        for (const device of await D.live(query, l.org_id, l.user_id, key)) {
          const one = { ...l, device, from_at: device.added_at, shared, read: shared.read };
          n += (l.prefs.meeting ? await meetings(one, key, down) : 0) + await notices(one, key, down);
        }
        if (n) { sent += n; orgs.add(l.org_id); }
      } catch (e) { failed++; console.error("[phone alerts] one person's alerts failed:", e.message); }   // hers alone; the next run tries again
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, lane));
  return { detail: `${sent} sent${failed ? `, ${failed} failed` : ""}`, orgs: [...orgs], summary: "Sent staff the phone alerts they turned on" };
}

// "Send me a test alert": { status, sentence }. The five slots of the hour are taken like any alert, so no two presses share one.
async function sendTest(user) {
  const key = D.vapid(), l = { org_id: user.orgId, user_id: user.userId, others: 0 }, rows = await D.live(query, user.orgId, user.userId, key);
  if (!rows.length) return { status: 409, sentence: "Alerts aren't on for any phone yet. Turn them on first." };
  const [{ now }] = await query("SELECT NOW() AS now"), hour = new Date(now).toISOString().slice(0, 13);
  let slot = null;
  for (let i = 1; i <= TESTS_AN_HOUR && !slot; i++) [slot] = await DOOR.reserve(query, user.orgId, user.userId, [`push:test:${hour}:${i}`]);
  if (!slot) return { status: 429, sentence: `That's ${TESTS_AN_HOUR} test alerts this hour. Try again in an hour.` };
  const told = { sent: [], busy: 0 };
  for (const row of rows) { const got = await toDevice(l, row, key, W.test(), 600, new Map()); if (got === "sent") told.sent.push(row); else if (got === "busy") told.busy++; }
  if (!told.sent.length) return told.busy ? { status: 502, sentence: "The phone's alert service didn't answer. Try again in a minute." }
    : { status: 410, sentence: "That phone no longer takes alerts from Steward, so it was removed. Turn alerts on again on it." };
  const n = k => told.sent.filter(d => d.kind === k).length, say = (c, w) => (c ? `${c} ${w}${c === 1 ? "" : "s"}` : "");
  return { status: 200, sentence: `Sent to ${[say(n("phone"), "phone"), say(n("computer"), "computer")].filter(Boolean).join(" and ")}.` };
}
module.exports = { run, sendTest };
