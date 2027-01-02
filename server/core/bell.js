// server/core/bell.js · FIX-77 item 4, FIX-118. THE BELL RINGS FOR MONEY.
//
// Five kinds of notice, each a line in the bell (GET /atlas/activity) that opens its record:
//   gift           a gift of the org's big-gift size or more (orgs.call_gift_floor_cents, Home's Calls to make size,
//                  $250 until somebody changes it) that came in by a person or a processor, not a file
//   refund         a refund, any size                       → the gift it refunds, on the donor's page
//   card_failed    a monthly gift's card declined            → the plan, on the donor's page
//   import         an import that finished                    → the import, in Settings > Imports
//   import_undone  an import that was undone                  → the same
// Each person turns each kind off or on in Settings > Notifications (users.bell_prefs; a kind not named is on). The
// notices are not stored: each is read off its own row as it stands now (shared/numbers/bellMoney.js, the imports
// table, the recurring.failed signal), so a gift deleted, a refund undone or a person erased is gone from the bell too.
//
// FIX-118:
//   · `fresh` on a line: it came in since she last opened the bell (bell_seen_at) and it isn't her own doing. The number
//     on the bell counts these lines, so it never counts one she can't see. A large import or undo is the exception: she
//     was waiting for it. POST /me/bell-seen moves the time to the newest line she was shown, and only ever forward.
//   · each kind has its own limit, and says how many more there are ("more", opening them)
//   · each kind is read on its own: one that fails is named in `failed` and the others still show
//   · `line` is the fact, `detail` how it came. The panel adds the time.
// Nothing here sends an email: the bell is read when the page asks.
"use strict";
const { BELL_LIMIT, bellGifts, giftFloorCents: floorOf } = require("../../shared/numbers/bellMoney");
const { formatCentsPlain: usd } = require("../money/cents");
const orgTime = require("../../shared/numbers/orgTime");

const KINDS = ["gift", "refund", "card_failed", "import", "import_undone"];
const DAYS = 14;                       // a notice stays in the bell this long
const NAMES = { gift: "Gifts", refund: "Refunds", card_failed: "Monthly cards", import: "Imports" };   // what a failed read is called

// The kinds this person has on: { gift: true, … } from users.bell_prefs.
const prefsOf = row => { const p = (row && row.bell_prefs) || {}; return Object.fromEntries(KINDS.map(k => [k, p[k] !== false])); };

const N = x => Number(x || 0).toLocaleString("en-US");
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const parts = list => cap(list.filter(Boolean).join(" · "));   // a part nobody knows is left out, never guessed
const line = (kind, at, text, link, id, more = {}) => ({ id: `bell:${kind}:${id}`, kind, by: "Steward", state: "done", waits: false, undoable: false, line: text, at, link, ...more });
const dayWords = (day, today) => orgTime.civilLocale(day, { month: "long", day: "numeric", ...(String(day).slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
const isSystem = id => /^system:/.test(String(id || ""));

// How a gift came: "Online, Winter Drive", "From QuickBooks", "Recorded by you".
function cameBy(g, me) {
  if (g.source) return `from ${g.source}`;
  if (g.online) return g.page ? `online, ${g.page}` : "online";
  if (/^system:api\//.test(String(g.byId))) return g.byName ? `from ${g.byName.replace(/^API key:\s*/, "")}` : null;
  if (!g.byId || isSystem(g.byId)) return null;
  return g.byId === me ? "recorded by you" : g.byName ? `recorded by ${g.byName}` : null;
}
function giftDetail(g, me, org) {
  const today = orgTime.orgToday(org), typed = orgTime.orgToday(org, new Date(g.typedAt)), dated = g.day && g.day !== typed ? `dated ${dayWords(g.day, today)}` : null;
  if (g.how === "day") return parts([`dated ${dayWords(g.day, today)}, counted from ${orgTime.orgToday(org, new Date(g.at)) === today ? "today" : "that day"}`, cameBy(g, me)]);
  if (g.how === "confirmed") return parts([dated, g.confirmedById === me ? "you confirmed the amount" : g.confirmedByName ? `${g.confirmedByName} confirmed the amount` : "the amount was confirmed"]);
  return parts([dated, cameBy(g, me)]);
}

// ── ONE READER A KIND ───────────────────────────────────────────────────────
// Each answers { lines, more }: more is how many past the limit, and what its last line says and opens.
const moreLine = (kind, n, words, link, at) => line("more", at, `${N(n)} more ${words} in the last ${DAYS} days`, link, kind, { of: kind });
// The rows past the bell's limit (server/core/bellSources.js "bell-gifts"). A portfolio's drawers are closed, so no link there.
const giftRows = (kind, scoped) => (scoped ? null : { tab: "figure", source: { key: "bell-gifts", params: { kind } } });

async function giftLines(c) {
  const { rows, total } = await bellGifts(c.query, c.orgId, { kind: "gift", floorCents: c.floor, tz: c.org.timezone, days: c.days, limit: c.limit, people: c.giftPeople });
  const out = rows.map(g => line("gift", g.at, `${g.name || "Somebody"} gave ${usd(g.cents)}`, { tab: "donor", donorId: g.donorId, anchor: `gift-${g.giftId}` }, g.rowId,
    { detail: giftDetail(g, c.me, c.org), own: (g.how === "confirmed" ? g.confirmedById : g.byId) === c.me, facts: g, ...(g.how === "day" ? { allDay: true } : {}) }));
  if (total > rows.length) out.push(moreLine("gift", total - rows.length, `${total - rows.length === 1 ? "gift" : "gifts"} of ${usd(c.floor)} or more`, giftRows("gift", c.scoped), rows[rows.length - 1].at));
  return out;
}
async function refundLines(c) {
  const { rows, total } = await bellGifts(c.query, c.orgId, { kind: "refund", tz: c.org.timezone, days: c.days, limit: c.limit, people: c.people });
  const out = rows.map(g => line("refund", g.at, g.lost ? `The bank took back ${usd(g.cents)} from ${g.name ? `${g.name}’s` : "a"} gift` : `${usd(g.cents)} was refunded to ${g.name || "somebody"}`, { tab: "donor", donorId: g.donorId, anchor: `gift-${g.giftId}` }, g.rowId,
    { detail: parts([g.source ? `from ${g.source}` : g.byId === c.me ? "by you" : g.byId && !isSystem(g.byId) && g.byName ? `by ${g.byName}` : null]), own: g.byId === c.me, facts: g }));
  if (total > rows.length) out.push(moreLine("refund", total - rows.length, total - rows.length === 1 ? "refund" : "refunds", giftRows("refund", c.scoped), rows[rows.length - 1].at));
  return out;
}
async function cardLines(c) {
  const from = Date.now() - c.days * 864e5, since = orgTime.addDays(orgTime.orgToday(c.org), -c.days);
  const failed = (await require("./signals").recentSignals(c.orgId, { kinds: ["recurring.failed"], since, live: true, rowsOnly: true, q: c.query })).filter(s => s.facts.monthly && new Date(s.at).getTime() >= from);
  if (!failed.length) return [];
  const hidden = c.people ? new Set(await require("../auth/portfolio").hiddenOf(c.user, c.orgId, failed.map(s => s.personId))) : new Set();
  const names = new Map((await c.query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [c.orgId, [...new Set(failed.map(s => s.personId))]])).map(d => [d.id, d.name]));
  const all = failed.filter(s => !hidden.has(s.personId) && names.has(s.personId)).sort((a, b) => new Date(b.at) - new Date(a.at));
  const out = all.slice(0, c.limit).map(s => line("card_failed", s.at, `${names.get(s.personId)}’s ${s.facts.cents > 0 ? `${usd(s.facts.cents)} ` : ""}monthly gift was declined`,
    s.ref && s.ref.kind === "plan" ? { tab: "donor", donorId: s.personId, anchor: `plan-${s.ref.id}` } : { tab: "donor", donorId: s.personId }, s.sourceId, { detail: "The card was refused", facts: { donorId: s.personId, name: names.get(s.personId), cents: s.facts.cents } }));
  const n = all.length - out.length;
  if (n > 0) out.push(moreLine("card_failed", n, n === 1 ? "declined monthly card" : "declined monthly cards", c.scoped ? null : { tab: "fundraising", section: "recurring" }, out[out.length - 1].at));
  return out;
}

// An import and an undo of any size. A large one (server/core/bigJobs.js) is the same line, at the time its job ended.
async function importLines(c) {
  if (c.scoped || !(c.on.import || c.on.import_undone)) return [];   // imports are closed to someone who sees only their own people
  const BJ = require("./bigJobs");
  const [jobs, notices] = await Promise.all([BJ.bellLines(c.query, c.orgId, { days: c.days }), BJ.noticeLines(c.query, c.orgId, { days: c.days })]);
  const big = new Map(jobs.map(j => [`${j.link.importId}|${j.of}`, j])), out = [];
  // An undo's row keeps only the name of who pressed it. It is hers when it is her name and nobody else here has it.
  const mine = i => (i.byId ? i.byId === c.me : !!i.by && i.by === c.myName && c.nameIsMine);
  const facts = i => {
    const who = mine(i) ? "you" : i.by, file = i.file ? `“${i.file}”` : null, large = big.has(`${i.importId}|${i.kind}`);
    const j = big.get(`${i.importId}|${i.kind}`);
    if (i.kind === "import") {
      const added = i.gifts && i.people ? `${N(i.people)} ${i.people === 1 ? "person" : "people"} and ${N(i.gifts)} ${i.gifts === 1 ? "gift" : "gifts"} (${usd(i.cents)}) added`
        : i.gifts ? `${N(i.gifts)} ${i.gifts === 1 ? "gift" : "gifts"} (${usd(i.cents)}) added` : i.people ? `${N(i.people)} ${i.people === 1 ? "person" : "people"} added, no gifts` : "no new people or gifts";
      return { large, j, title: who === "you" ? `Your ${large ? "large " : ""}import finished` : who ? `${who}’s import finished` : "An import finished", detail: file ? `${file}: ${added}` : cap(added) };
    }
    return { large, j, title: file ? `${file} was undone` : "An import was undone", detail: [who && `By ${who}`, i.said].filter(Boolean).join(". ") };
  };
  const total = {};
  for (const i of notices) {
    if (!c.on[i.kind]) continue;
    total[i.kind] = (total[i.kind] || 0) + 1;
    if (total[i.kind] > c.limit) continue;
    const f = facts(i), link = { tab: "imports", importId: i.importId };
    out.push(f.j ? { ...f.j, title: f.title, detail: f.detail, own: mine(i), large: true, facts: i } : line(i.kind, i.at, f.title, link, i.importId, { detail: f.detail, own: mine(i) }));
  }
  for (const j of jobs) if (j.stopped && c.on[j.of]) out.push({ ...j, large: true });   // one that stopped left no notice of its own
  for (const [kind, n] of Object.entries(total)) {
    const past = n - c.limit;
    if (past > 0) out.push(moreLine(kind, past, `${past === 1 ? "import" : "imports"} ${kind === "import" ? "finished" : "undone"}`, { tab: "imports" }, out.filter(x => x.kind === kind || x.of === kind).pop().at));
  }
  return out;
}

const READERS = { gift: giftLines, refund: refundLines, card_failed: cardLines, import: importLines };

// Every notice this person's bell shows, newest first: { items, failed, org } (org: its time zone). `user` is req.user (its portfolio decides whose
// gifts she sees). `failed` names the kinds that could not be read just now.
// FIX-119: her phone (server/core/phone/alerts.js) reads the same notices with `phone`: { on, floorCents, giftPeople, days, limit },
// its own kinds, gift size and, when she asks for it, only her own people's gifts. It gets every line whole (own, large, facts).
async function bellNotices(query, user, phone = null) {
  const orgId = user.orgId, P = require("../auth/portfolio");
  const fell = kind => e => { console.error(`[atlas/activity] bell ${NAMES[kind]}:`, e.message); return null; };
  let me, org;
  try {
    [[me], [org]] = await Promise.all([
      query(`SELECT u.name, u.bell_prefs, CASE WHEN u.org_id = ? THEN u.bell_seen_at ELSE (SELECT m.bell_seen_at FROM org_memberships m WHERE m.user_id = u.id AND m.org_id = ?) END AS seen_at,
                    NOT EXISTS (SELECT 1 FROM users o WHERE o.org_id = ? AND o.id <> u.id AND o.name = u.name) AS name_is_mine
               FROM users u WHERE u.id = ?`, [orgId, orgId, orgId, user.userId]),
      query("SELECT call_gift_floor_cents, timezone FROM orgs WHERE id = ?", [orgId])]);
  } catch (e) { for (const k of Object.keys(READERS)) fell(k)(e); return { items: [], failed: Object.values(NAMES), org: org || {} }; }
  const c = { query, user, orgId, org: org || {}, on: prefsOf(me), floor: floorOf(org), people: P.visiblePeople(user, orgId), scoped: P.isScoped(user), me: user.userId, myName: me && me.name, nameIsMine: !!(me && me.name_is_mine), days: DAYS, limit: BELL_LIMIT };
  c.giftPeople = c.people;
  if (phone) Object.assign(c, { on: phone.on, floor: phone.floorCents || c.floor, giftPeople: phone.giftPeople || c.people, days: phone.days, limit: phone.limit });
  const want = Object.keys(READERS).filter(k => k === "import" || c.on[k]);
  const read = await Promise.all(want.map(k => READERS[k](c).catch(fell(k))));   // each on its own: one that fails takes nothing else with it
  const seen = me && me.seen_at ? new Date(me.seen_at).getTime() : Date.now();
  if (phone) return { items: read.flatMap(r => r || []), failed: want.filter((k, n) => !read[n]).map(k => NAMES[k]), org: c.org };
  const items = read.flatMap(r => r || []).map(({ own, large, facts, ...i }) => ({ ...i, fresh: i.kind !== "more" && new Date(i.at).getTime() > seen && (!own || !!large) }));
  return { items: items.sort((a, b) => new Date(b.at) - new Date(a.at)), failed: want.filter((k, n) => !read[n]).map(k => NAMES[k]), org: c.org };
}

// She opened the bell: everything up to `at`, the newest line she was shown, is seen. Never back (two tabs may post out of
// order), never past now, and only in the org she is in.
async function markSeen(query, user, at) {
  const t = new Date(typeof at === "string" ? at : NaN);
  if (isNaN(t.getTime())) return false;
  const iso = t.toISOString(), to = "LEAST(?::timestamptz, NOW())";
  const home = await query(`UPDATE users SET bell_seen_at = ${to} WHERE id = ? AND org_id = ? AND bell_seen_at < ${to} RETURNING id`, [iso, user.userId, user.orgId, iso]);
  if (!home.length) await query(`UPDATE org_memberships SET bell_seen_at = ${to} WHERE user_id = ? AND org_id = ? AND revoked_at IS NULL AND bell_seen_at < ${to} RETURNING id`, [iso, user.userId, user.orgId, iso]);
  return true;
}

// Settings > Notifications: what this person has on, and the gift size the org set.
async function bellSettings(query, user) {
  const [[me], [org]] = await Promise.all([query("SELECT bell_prefs FROM users WHERE id = ?", [user.userId]), query("SELECT call_gift_floor_cents FROM orgs WHERE id = ?", [user.orgId])]);
  return { kinds: prefsOf(me), giftFloorCents: floorOf(org), days: DAYS };
}
async function saveBellSettings(query, user, body) {
  const next = {};
  for (const k of KINDS) if (body && typeof body[k] === "boolean") next[k] = body[k];
  if (!Object.keys(next).length) return null;
  await query("UPDATE users SET bell_prefs = COALESCE(bell_prefs, '{}'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ? RETURNING id", [JSON.stringify(next), user.userId, user.orgId]);
  return bellSettings(query, user);
}

module.exports = { KINDS, DAYS, bellNotices, markSeen, bellSettings, saveBellSettings, prefsOf };
