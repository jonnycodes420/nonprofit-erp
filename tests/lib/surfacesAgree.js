// tests/lib/surfacesAgree.js: HARDEN-1. EVERY PLACE STEWARD SHOWS PEOPLE OR
// MONEY, ASKED AT ONCE, MUST GIVE ONE ANSWER.
//
//   const { assertSurfacesAgree } = require("./lib/surfacesAgree");
//   await assertSurfacesAgree(orgId, ctx);
//
// It asks each surface through the real HTTP API, as an org admin, and throws
// one Error listing every disagreement (surface A said x, surface B said y).
// TRUTH-1: the ground truth is THE KEY (tests/keys/truthKey.js), computed
// from the org's rows (tests/keys/fromDb.js) by definitions written out with
// no app code: people are live, not sample rows; money is hard credit only (a
// soft or matching credit is recognition); lapsed is by person, not by count;
// a household counts once in a household count; a gift is deposited when a
// deposit run holds it or a day it reached the bank is recorded. Every
// surface is compared to the key AND to each other: two screens that agree
// with each other and not with the key are a failure. A deleted person
// appears in nothing and their gifts count toward nothing.
//
// ctx (every field optional except a way to sign in):
//   token     a Bearer token for an ADMIN of orgId (preferred: no extra login)
//   email     with `password` (default "loadtest1234"): signed in with
//             helpers.login when there is no token. With neither, the org's
//             first admin user is signed in (once per process) with that password
//   q         (sql, params) => rows, a direct DB handle for the ground truth;
//             defaults to helpers.q (the scratch DATABASE_URL)
//   label     a word for the messages ("after the undo"), so a red run says
//             where in the suite it went red (`step` is read the same way)
//   importId  accepted and ignored: every import's Move Report is checked
//   fileKey   TRUTH-1: a key computed from a fixture FILE's cells
//             (tests/keys/build-keys.js, committed under tests/keys/): its
//             people, gifts and events must be what the org's key says, so a
//             reader that bends the file is caught even when every screen
//             agrees with the database
//   plantKey  (key) => key: change the key before any check (a suite proves
//             a check can go red)
//   noKnown   true: a logged defect (tests/lib/knownDefects.js) fails like any
//             other (by default it is printed as KNOWN and does not fail)
//   soft      true: return { ok, diffs, facts, ms } and do not throw
//   skip      [names] of checks to leave out, e.g. ["atlas"] for a suite
//             whose org pauses Atlas. Names: people, gifts, thisYear,
//             vsLastYear, homeLine, drift, groups, events, campaigns,
//             moveReport, search, ask, atlas, exports, deleted, finance, pledges,
//             mailCampaigns (SECURE-2: a sent email campaign says what it did,
//             the same on every surface, from campaign_recipients),
//             campaignReach (TRUST-1: the builder's "N can get this email"
//             is the number the send would reach, by SEND-GATE-2's rule), units
//             (FIX-60: a report's money figure is money, its count a count,
//             each foots to its rows; a fee is less than its gift),
//             bunt (TRUTH-2: the donor count this year, LYBUNT and SYBUNT
//             against the key: header, rows, group page, Groups starter, money),
//             counts (COUNTS-1: open tasks and the Tasks badge, each person's
//             Last contact, against tests/lib/countsKey.js; volunteers card =
//             roster = list, an audience's number = the builder's, SYBUNT
//             starter vs report, Re-engage vs Lost, tests/lib/counts1Item3.js),
//             giftBooks (FIX-212: a gift's amount and day = its line in the books),
//             giftSummary (SPEED-6: each person's stored gift summary = a recount of their gifts),
//             roomStore (SPEED-7: Room to give's ranks as a started process reads them from the worker's stored row
//             = a fresh whole-org count; only when the org has a row for today),
//             giftCount (TRUTH-3: each person's counted gifts, hard credit
//             above $0, against By year), truth4 (TRUTH-4: tests/lib/truth4Pairs.js,
//             gifts, Top donors, LYBUNT, splits, at risk, people, the volunteer starter),
//             flows11 (FLOWS-11, tests/lib/flows11Checks.js: giftDialog, refundedProfile,
//             householdStatement, splitTransactions, beforeSteward, deletedThanks),
//             billingPlan (ORDER-3, tests/lib/order3Checks.js: Billing's plan and band = the signed
//             order = /ops → Pricing; pass ctx.opsGet, a super-admin's GET, to include /ops),
//             flows14 (FLOWS-14, tests/lib/flows14Checks.js: orphanRefunds, averageFoots,
//             askOwnGifts, lastGiftIsGift, thanksRule, portfolioFoots),
//             flows20 (FLOWS-20, tests/lib/flows20Checks.js: journeyCounts, the list header vs
//             How it is going vs the rows, against entries of people on file),
//             define1 (DEFINE-1, tests/lib/define1Checks.js: populations, endedPace)
//             import14 (IMPORT-14 item 5, tests/lib/import14Checks.js: thankHeadline, mergeLifetime)
//             ledger1 (LEDGER-1 item 6, tests/lib/ledger1Checks.js: pipeline, driftHead, yearEnd, draftText, paged)
//             numbers13 (NUMBERS-13, tests/lib/numbers13Checks.js: ledgerFoot, recurring)
//             fix66 (FIX-66, tests/lib/fix66Checks.js: monthAgree, waiting, books)
//             agreement (AGREE-1, tests/lib/agree1Checks.js: the Customer Agreement's table = pricing.js =
//             Billing = /ops → Pricing = /ops Sales (ctx.dealId) = an open order's page (ctx.orderToken))
//             statements (YEAREND-1, tests/lib/yearend1Agree.js: who gets a year-end statement, and its lines = the gift rows;
//             YEAREND-2: Tax Receipts foots, its lines, their rows and the one erased figure; HONEST-16,
//             tests/lib/honest16Agree.js: the year's one sum), memberships (HONEST-16, the same file)
//   merge     IMPORT-14: { keptId, lifetime } from POST /data-health/merge, read right after it: the
//             dialog's Lifetime against the kept person's profile
//   only      [names]: run just these checks (FLOWS-11)
//   plantEvent (eventId, { rep, kiosk }) => { rep, kiosk }: change an event's
//             bodies before its checks, to prove they can go red (FIX-59)
//
// Returns { ok, diffs, known, facts, ms }: ok when every disagreement is a
// logged one (known, each printed as KNOWN <id>) or there is none.
// Speed: the reads run in parallel; a small org takes well under a second or
// two, so a suite can call it after every write that changes people.
"use strict";
const zlib = require("zlib");
const H = require("../helpers");
const orgTime = require("../../shared/numbers/orgTime");
const { computeKey, isCreditType } = require("../keys/truthKey");
const { orgRows } = require("../keys/fromDb");
const { testNow, civilDay } = require("../clock");

const cents = v => Math.round(Number(v || 0) * 100);
// PIPE-1: what Home's door should say for a gap of `gapCents` (this year less
// last, signed), in cents. Home writes whole dollars unless its figure shows
// cents; either way the rounding is the app's (shared/numbers/wholeDollars.js).
const { wholeDollarCents } = require("../../shared/numbers/wholeDollars");
const doorKeyCents = (gapCents, shown = "") => (/\./.test(String(shown)) ? gapCents : wholeDollarCents(gapCents));
const money = c => `$${(c / 100).toFixed(2)}`;
// "$63,984" / "$2,887,186.01" / "1,208" → a number (dollars or a count)
const num = s => Number(String(s).replace(/[$,]/g, "").replace("\u2212", "-"));
// The first money a sentence says, signed: "-$20" is minus twenty. On Jan 1 a refund can be the year's only money, and
// a reader that dropped the minus said Atlas's right "-$20" was $20 (it turns main red each New Year's Eve, 7 PM in New York).
const MONEY_RE = /([-\u2212]?\$[\d,]+(?:\.\d{1,2})?)/;

// A zip from the export, read with the zlib Node already has: the central
// directory names each file, its local header says where the bytes start.
function unzip(buf) {
  const out = {};
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return out;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataAt, dataAt + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8").replace(/^﻿/, "");
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// RFC-4180 enough for our own exports: quoted cells, doubled quotes, CRLF.
function parseCsv(text) {
  const rows = []; let row = [], cell = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; if (row.some(c => c !== "")) rows.push(row); row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some(c => c !== "")) rows.push(row);
  const [head = [], ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.replace(/^﻿/, ""), r[i]])));
}

// Every leaf of a payload, with its path: a deleted person's id may sit at
// any depth of any answer, so the check walks, it does not stringify.
function* leaves(v, path = "") {
  if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) yield* leaves(x, path ? `${path}.${k}` : k); }
  else yield [path, v];
}

const TOKENS = new Map();   // orgId|email -> token, so repeated checks sign in once
async function readOnce(orgId, ctx) {
  const t0 = testNow();
  const q = ctx.q || H.q;
  const label = ctx.label || ctx.step || "";
  // FLOWS-11: `only` [names] runs just those checks (a suite whose fixture is about them).
  const skipSet = new Set(ctx.skip || []), onlySet = ctx.only ? new Set(ctx.only) : null;
  const skip = { has: n => skipSet.has(n) || (!!onlySet && !onlySet.has(n)) };
  // No token or email: the org's first admin, signed in once per process.
  let email = ctx.email;
  if (!ctx.token && !email) {
    const [u] = await q(`SELECT email FROM users WHERE org_id = $1 AND role = 'admin' ORDER BY created_at ASC NULLS LAST, id LIMIT 1`, [orgId]);
    if (!u) throw new Error(`assertSurfacesAgree: ${orgId} has no admin to ask as; pass ctx.token`);
    email = u.email;
  }
  const tokKey = `${orgId}|${email}`;
  const token = ctx.token || TOKENS.get(tokKey) || await H.login(email, ctx.password || "loadtest1234");
  if (!ctx.token) TOKENS.set(tokKey, token);
  // main-fix: a read answered 503 "busy" (SCALE-6: the pool was full for 3 s, as it is on a CI runner
  // while an import's after-work finishes) is read again, as the browser does (client/src/lib/busyRetry.js),
  // up to twice, a second apart. A busy answer is the server saying "not now", never a disagreement.
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const isBusy = (status, body) => status === 503 && !!body && body.code === "busy";
  // POOL-2 item 3: a stored report answered "being brought up to date" (storedAnswer.stale: its stored
  // figures, while the worker recomputes them) is read again, as Reports does, until it is current. The
  // stale one says so on the page; what is compared is the answer once it is current.
  const isStale = (body) => !!body && !!body.storedAnswer && body.storedAnswer.stale === true;
  const get = async (path) => {
    for (let i = 0, stale = 0; ; i++) {
      const r = await H.api("GET", path, token);
      if (isStale(r.body) && stale < 20) { stale++; i--; await pause(1000); continue; }
      if (!isBusy(r.status, r.body) || i >= 2) return r.body;
      await pause(1000);
    }
  };
  const raw = async (path) => {
    for (let i = 0; ; i++) {
      const r = await fetch(H.BASE + path, { headers: { Authorization: "Bearer " + token } })
        .then(async x => ({ status: x.status, buf: Buffer.from(await x.arrayBuffer()) }));
      let body = null; if (r.status === 503) { try { body = JSON.parse(r.buf.toString("utf8")); } catch { body = null; } }
      if (!isBusy(r.status, body) || i >= 2) return r;
      await pause(1000);
    }
  };
  const diffs = [];
  const known = [];   // TRUTH-1: logged defects (tests/lib/knownDefects.js), exactly as predicted
  const facts = {};
  const KNOWN = require("./knownDefects").KNOWN;
  const knownDiff = (id, line) => known.push(`KNOWN ${id} (${KNOWN[id].level}): ${line}`);
  // One fact, as several surfaces state it. Every value must equal the first.
  // `kn` ({ surface: [defect id, the value that defect predicts] }) marks a
  // surface's disagreement as a logged defect only when it is that value.
  const agree = (what, pairs, fmt = String, kn = {}) => {
    const shown = pairs.filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(v));
    facts[what] = Object.fromEntries(shown);
    const [, want] = shown[0] || [];
    for (const [name, v] of shown.slice(1)) {
      if (v === want) continue;
      const line = `${what}: ${shown[0][0]} says ${fmt(want)}, ${name} says ${fmt(v)}`;
      if (!ctx.noKnown && kn[name] && kn[name][1] === v) knownDiff(kn[name][0], line); else diffs.push(line);
    }
  };

  // ── THE GROUND TRUTH, from the database ──────────────────────────────────
  const LIVE = `d.org_id = $1 AND d.deleted_at IS NULL AND d.is_sample IS NOT TRUE AND d.erased_at IS NULL`;   // TRUTH-2: an erased person is nobody
  // TRUTH-1: people, gifts and money come from the key below, not from SQL here.
  const [deleted, imports, groupRows, eventRows, campaignRows, [org]] = await Promise.all([
    q(`SELECT id, name, email FROM donors WHERE org_id = $1 AND deleted_at IS NOT NULL`, [orgId]),
    q(`SELECT i.id, i.migration_source, i.gifts_created, i.shape,
              (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id = i.org_id AND g.import_id = i.id) AS gift_rows,
              (SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint FROM gifts g WHERE g.org_id = i.org_id AND g.import_id = i.id) AS gift_cents,
              (SELECT COALESCE(SUM(ROUND(r.received*100)),0)::bigint FROM insight_reviews r JOIN gifts g ON g.id = r.gift_id AND g.org_id = r.org_id
                WHERE r.org_id = i.org_id AND g.import_id = i.id AND r.decision = 'partly') AS partly_cents,
              (i.summary_json->'giftLine'->>'rows')::int AS line_rows
         FROM imports i WHERE i.org_id = $1 AND i.reversed_at IS NULL ORDER BY i.committed_at ASC, i.id ASC`, [orgId]),
    q(`SELECT gr.id, gr.name, (SELECT COUNT(*)::int FROM group_members m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
                                 WHERE m.group_id = gr.id AND m.org_id = gr.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.archived_at IS NULL) AS live
         FROM audiences gr WHERE gr.org_id = $1 AND gr.kind = 'static'`, [orgId]),   // FIX-128: read "groups", which doesn't exist, so no group's count was ever compared
    // EVENTS-3, written out here, never read from shared/numbers/events.js: an
    // event counts PARTIES, a household once (a couple's row on her list is one
    // entry), a person on their own, or a walk-in's own row. Invited is every
    // party on the list, registered a party where anyone said yes or came,
    // declined a party that said no with nobody saying yes; came a party where
    // anyone came. People are each person once, beside them.
    q(`WITH g AS (
         SELECT a.event_id, COALESCE(d.household_id, a.donor_id, a.id) AS party, COALESCE(a.donor_id, a.id) AS person, a.status,
                (a.status = 'attended' OR (a.checked_in_at IS NOT NULL AND COALESCE(a.status, 'invited') NOT IN ('cancelled','canceled','declined'))) AS came,
                (a.status IN ('registered','confirmed','attended','no_show') OR (a.checked_in_at IS NOT NULL AND COALESCE(a.status, 'invited') NOT IN ('cancelled','canceled','declined'))) AS reg
           FROM event_attendees a LEFT JOIN donors d ON d.id = a.donor_id
          WHERE a.org_id = $1 AND (a.donor_id IS NULL OR (d.deleted_at IS NULL AND d.erased_at IS NULL)) AND COALESCE(a.status, 'invited') NOT IN ('cancelled','canceled')),
       p AS (SELECT event_id, party, bool_or(came) AS came, bool_or(reg) AS reg, bool_or(status = 'declined') AS dec FROM g GROUP BY event_id, party)
       SELECT e.id, e.name,
              (SELECT COUNT(*)::int FROM event_attendees a LEFT JOIN donors d ON d.id = a.donor_id
                WHERE a.event_id = e.id AND a.org_id = e.org_id AND (a.donor_id IS NULL OR (d.deleted_at IS NULL AND d.erased_at IS NULL))) AS live,
              (SELECT COUNT(*)::int FROM p WHERE p.event_id = e.id AND p.came) AS attended,
              (SELECT COUNT(*)::int FROM p WHERE p.event_id = e.id AND p.reg) AS registered,
              (SELECT COUNT(*)::int FROM p WHERE p.event_id = e.id AND p.dec AND NOT p.reg) AS declined,
              (SELECT COUNT(*)::int FROM p WHERE p.event_id = e.id) AS invited,
              (SELECT COUNT(DISTINCT person)::int FROM g WHERE g.event_id = e.id AND g.came) AS attended_people,
              (SELECT COUNT(DISTINCT person)::int FROM g WHERE g.event_id = e.id) AS invited_people,
              (e.date_unknown IS TRUE OR e.date IS NULL OR e.date::date <= (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM orgs WHERE id = e.org_id), 'America/New_York'))::date) AS past
         FROM events e WHERE e.org_id = $1`, [orgId]),
    q(`SELECT c.id, c.name, c.goal_amount, to_char(c.start_date,'YYYY-MM-DD') AS from_day, to_char(c.end_date,'YYYY-MM-DD') AS to_day,
              (SELECT COALESCE(SUM(ROUND(g.amount*100) + COALESCE((SELECT SUM(ROUND(r.amount*100)) FROM gifts r WHERE r.refund_of = g.id), 0)),0)::bigint FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                WHERE g.org_id = c.org_id AND g.refund_of IS NULL AND (g.campaign_id = c.id OR (g.campaign_id IS NULL AND g.campaign = c.name)) AND d.deleted_at IS NULL
                  AND (c.start_date IS NULL OR g.date >= to_char(c.start_date,'YYYY-MM-DD'))
                  AND (c.end_date IS NULL OR g.date <= to_char(c.end_date,'YYYY-MM-DD'))) AS raised
         FROM campaigns c WHERE c.org_id = $1 AND c.retired_at IS NULL AND c.goal_amount IS NOT NULL`, [orgId]),
    q(`SELECT agent_paused_at, timezone FROM orgs WHERE id = $1`, [orgId]),
  ]);
  const pageRows = await q(`SELECT gp.id, gp.title, (SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                               WHERE g.giving_page_id = gp.id AND g.org_id = gp.org_id AND d.deleted_at IS NULL) AS raised
                              FROM giving_pages gp WHERE gp.org_id = $1`, [orgId]);
  const deletedIds = new Set(deleted.map(d => d.id));
  // ── THE KEY (TRUTH-1): every definition from the rows, no app code ──────
  const kr = await orgRows(q, orgId);
  let key = computeKey(kr.rows, kr.opts);
  if (typeof ctx.plantKey === "function") key = ctx.plantKey(key) || key;
  facts.key = { asOf: key.asOf, fiscalYear: key.fiscalYear.label, people: key.people, households: key.households, units: key.units,
    gifts: key.gifts, credits: key.credits, thisFiscalYear: key.thisFiscalYear, lapsed: key.lapsed.length, deposits: key.deposits.undeposited };

  // ── EVERY SURFACE, at once ───────────────────────────────────────────────
  const ASK_N = "How many donors do we have?", ASK_Y = "How much have we raised this year?";
  const want = (name, p) => (skip.has(name) ? Promise.resolve(null) : p.catch(e => ({ __error: String(e && e.message || e) })));
  // SIGNAL-1: in two waves, the screens first and then the exports, /ask and
  // Atlas. All at once was 23 requests at a 10-connection pool on a 125K-gift
  // org, and the Board waited behind three full exports until it timed out (the
  // nightly load's IMPORT-14 step, Dec 2, 4 and 6). The data does not move
  // between the waves; only who waits for a connection does.
  const [list, counts, setup, move, lead, dashHome, fund, board, drift, lapsedList, groups, events, campaigns, finance] = await Promise.all([
    get("/donors?limit=200&offset=0"),
    get("/donors/counts"),
    get("/org/setup-status"),
    want("homeLine", get("/move")),
    get("/home/lead"),
    get("/dashboard/home"),
    get("/fundraising/overview"),
    get("/dashboards/board"),
    want("drift", get("/drift")),
    want("drift", get("/donors?lifecycle=lapsed&limit=1&offset=0")),
    want("groups", get("/groups")),
    want("events", get("/events")),
    want("campaigns", Promise.resolve([])),
    want("finance", get("/finance/overview")),
  ]);
  const [csv, workbook, zip, askN, askY, atlasN, atlasY, reports, searches] = await Promise.all([
    want("exports", raw("/donors/export/csv").then(r => parseCsv(r.buf.toString("utf8")))),
    want("exports", get("/org/export")),
    want("exports", raw("/org/export/csv").then(r => unzip(r.buf))),
    want("ask", H.api("POST", "/ask", token, { text: ASK_N }).then(r => r.body)),
    want("ask", H.api("POST", "/ask", token, { text: ASK_Y }).then(r => r.body)),
    want("atlas", org && org.agent_paused_at ? Promise.resolve(null) : H.api("POST", "/atlas", token, { text: ASK_N }).then(r => r.body)),
    want("atlas", org && org.agent_paused_at ? Promise.resolve(null) : H.api("POST", "/atlas", token, { text: ASK_Y }).then(r => r.body)),
    want("moveReport", Promise.all(imports.map(i => get(`/imports/${encodeURIComponent(i.id)}/move-report`).then(b => [i, b])))),
    want("search", Promise.all(deleted.slice(0, 5).map(d => get(`/search?q=${encodeURIComponent(d.name || "")}`).then(b => [d, b])))),
  ]);
  // HOME-3: a suite proves a comparison can fail by having one surface say a
  // different number (ctx.plant gets the bodies it may change, before any check).
  if (typeof ctx.plant === "function") ctx.plant({ lead, board, fund });

  // Atlas writes the request it answered (voice_memos, atlas_actions,
  // agent_instructions). The check leaves no trace in the org, so a suite that
  // counts those rows, or deletes its org afterwards, sees what it wrote.
  const atlasIds = [atlasN, atlasY].map(b => b && b.request && b.request.id).filter(Boolean);
  if (atlasIds.length) {
    await q(`DELETE FROM atlas_actions WHERE org_id = $1 AND request_id = ANY($2)`, [orgId, atlasIds]);
    await q(`DELETE FROM voice_memos WHERE org_id = $1 AND id = ANY($2)`, [orgId, atlasIds]);
    await q(`DELETE FROM agent_instructions WHERE org_id = $1 AND persona = 'atlas' AND text = ANY($2) AND created_at >= $3`,
      [orgId, [ASK_N, ASK_Y], new Date(t0 - 1000).toISOString()]);
  }

  // The list pages at 200; a small org's whole list is read, in parallel.
  if (list && Array.isArray(list.donors) && list.total > list.donors.length && list.total <= 2000) {
    const pages = await Promise.all(Array.from({ length: Math.ceil(list.total / 200) - 1 }, (_, i) => get(`/donors?limit=200&offset=${200 * (i + 1)}`)));
    for (const pg of pages) list.donors.push(...((pg && pg.donors) || []));
  }

  // ── PEOPLE ───────────────────────────────────────────────────────────────
  const csvRows = Array.isArray(csv) ? csv : null;
  const zipDonors = zip && !zip.__error ? Object.entries(zip).find(([n]) => /(^|\/)donors\.csv$/.test(n)) : null;
  const zipGifts = zip && !zip.__error ? Object.entries(zip).find(([n]) => /(^|\/)gifts\.csv$/.test(n)) : null;
  const homeLine = move && move.move && move.move.homeLine;
  const homeLinePeople = homeLine && /This is your file, ([\d,]+) (?:people|person)/.exec(homeLine);
  const setupDonors = ((setup && setup.items) || []).find(i => i.key === "donors") || {};
  if (!skip.has("people")) {
    agree("people", [
      ["the key (live, not sample)", key.people],
      ["the Donors list total", list && list.total],
      ["the Donors count (/donors/counts)", counts && counts.total],
      ["the onboarding card", setupDonors.count],
      ["Home's file line", homeLinePeople ? num(homeLinePeople[1]) : undefined],
      ["the CSV export", csvRows ? csvRows.length : undefined],
    ]);
    // POLISH-13 item 1 (W-1126-Donors-09): the Directory's three tabs, the people /donors/summaries
    // lists and its total, and Re-engage's badge against its own rows, all from everyone.js's one rule.
    const [dirTabs, sums] = await Promise.all([get("/donors?roleCounts=1&role=&limit=1"),
      fetch(H.BASE + "/donors/summaries?limit=500", { headers: { Authorization: "Bearer " + token } }).then(async r => ({ total: Number(r.headers.get("x-total-count")), rows: await r.json() }))]);
    const rc = (dirTabs && dirTabs.roleCounts) || {};
    agree("Everyone, on every surface", [
      ["the Donors count (/donors/counts)", counts && counts.total],
      ["the Directory's Everyone tab", rc.everyone],
      ["the Directory's Donors + Contacts tabs", rc.donors == null ? undefined : rc.donors + rc.contacts],
      ["the people /donors/summaries counts", sums.total],
      ["the people /donors/summaries lists", Array.isArray(sums.rows) && sums.total <= 500 ? sums.rows.length : undefined],
    ]);
    agree("Re-engage", [
      ["Re-engage's badge (/donors/counts)", counts && counts.reengage],
      ["Re-engage's rows (/donors/summaries)", Array.isArray(sums.rows) && sums.total <= 500 ? sums.rows.filter(d => d.reengage === true).length : undefined],
    ]);
    // SAFE-8 (was TRUTH-2): the org's whole-data exports leave an erased person
    // out; their gifts stay in gifts.csv as anonymous gifts, so the books foot.
    agree("records in the org's exports", [
      ["the key (live, not sample, never erased)", key.people],
      ["the workbook export (/org/export)", workbook && Array.isArray(workbook.donors) ? workbook.donors.length : undefined],
      ["the export zip's donors.csv", zipDonors ? parseCsv(zipDonors[1]).length : undefined],
    ]);
  }

  // ── SPEED-6: EACH PERSON'S GIFT SUMMARY IS THEIR GIFTS ─────────────────────
  // donor_gift_summary (server/money/giftSummary.js) is what the Donors list and its counts read; every stored row that
  // claims to hold today must equal a recount of that person's gifts, to the cent, or the truth check fails.
  if (!skip.has("giftSummary")) {
    const GS = require("../../server/money/giftSummary");
    const rows = await q(GS.DRIFT_SQL, [orgId]).catch(e => { diffs.push(`gift summary: could not be read (${e.message})`); return []; });
    const { fix } = GS.diffsOf(rows);
    for (const [id, ds] of fix.slice(0, 5)) for (const [col, stored, fresh] of ds) diffs.push(`gift summary of ${id}: ${col} is stored as ${stored}, the gifts say ${fresh}`);
    if (fix.length > 5) diffs.push(`gift summary: ${fix.length - 5} more people's summary differs from their gifts`);
  }

  if (!skip.has("giftBooks")) await require("./fix212Checks").giftBooks({ orgId, q, diffs });   // FIX-212: a gift and its line in the books say one amount and one day

  // ── SPEED-7: ROOM TO GIVE'S STORED RANKS ARE A FRESH COUNT ──────────────────
  // room_rank_store (server/wealth/roomCache.js) is what a web process that has just started sorts Donors by. Brought up
  // to date by the xmin rule, every person's rank must equal a fresh whole-org count of the gifts and the other facts.
  if (!skip.has("roomStore")) {
    const got = await require("../../server/wealth/roomCache").check(orgId).catch(e => { diffs.push(`room to give store: could not be read (${e.message})`); return null; });
    if (got) {
      for (const [id, stored, fresh] of got.off.slice(0, 5)) diffs.push(`room to give of ${id}: the stored ranks say ${stored}, a fresh count says ${fresh}`);
      if (got.off.length > 5) diffs.push(`room to give: ${got.off.length - 5} more people's stored rank differs from a fresh count`);
    }
  }

  // ── GIFTS AND MONEY ──────────────────────────────────────────────────────
  if (!skip.has("gifts")) {
    // The exports also carry a gift with no person on it (every row the org
    // holds is theirs); no screen counts one, so the comparison is of gifts
    // that have a person.
    // TRUTH-1: an export is every row, credit rows too (each says its type);
    // its money is its hard-credit rows, read by the key's own word list.
    const wbGifts = workbook && Array.isArray(workbook.gifts) ? workbook.gifts.filter(g => g.donor_id && !isCreditType(g.type)) : null;
    const zg = zipGifts ? parseCsv(zipGifts[1]).filter(r => (r["Donor name"] || r["Donor email"]) && !isCreditType(r.Type)) : null;
    agree("gift count", [
      ["the key (live people's hard-credit gifts)", key.gifts.count],
      ["the onboarding card", setupDonors.giftCount],
      ["Fundraising, all time", fund && fund.allTime ? fund.allTime.giftCount : undefined],
    ], String);
    // TRUTH-6: an export is every gift on file, the scheduled ones (dated after today) too.
    const sch = key.scheduled || { count: 0, cents: 0 };
    const out = key.outside || { count: 0, cents: 0 };   // FIX-66: waiting to confirm, and erased people's: on file, in no total
    agree("gifts on file, scheduled included (count)", [
      ["the key (hard-credit gifts + scheduled + outside every total)", key.gifts.count + sch.count + out.count],
      ["the workbook export", wbGifts ? wbGifts.length : undefined],
      ["the export zip's gifts.csv", zg ? zg.length : undefined],
    ], String);
    const listed = list && Array.isArray(list.donors) && list.donors.length === list.total ? list.donors : null;
    const summarised = key.importedIds.length > 0;
    agree("total given", [
      ["the key (live people's hard-credit gifts)", key.gifts.cents],
      ["Fundraising, all time", fund && fund.allTime ? cents(fund.allTime.raised) : undefined],
    ], money);
    agree("gifts on file, scheduled included (money)", [
      ["the key (hard-credit gifts + scheduled + outside every total)", key.gifts.cents + sch.cents + out.cents],
      ["the workbook export", wbGifts ? wbGifts.reduce((a, g) => a + cents(g.amount), 0) : undefined],
    ], money);
    // TRUTH-2: an erased person is on no list, so a list's lifetimes add up to
    // the money less theirs (their gifts are still money, as anonymous gifts).
    // A person's lifetime folds in an imported total; only comparable when no one carries one.
    const erasedCents = key.erasedIds.reduce((a, id) => a + (key.lifetimeById[id] || 0), 0);
    agree("total given by the people on the lists", [
      ["the key (hard credit, less erased records' gifts)", key.gifts.cents - erasedCents],
      ["the Donors list (sum of lifetime)", listed && !summarised ? listed.reduce((a, d) => a + cents(d.total_giving), 0) : undefined],
      ["the CSV export (sum of Total giving)", csvRows && !summarised ? csvRows.reduce((a, r) => a + cents(r["Total giving"]), 0) : undefined],
    ], money);
    // TRUTH-1: each person's lifetime is their hard credit, never a soft or
    // matching credit (only where no imported total is folded in).
    if (listed) {
      const imported = new Set(key.importedIds);
      const off = listed.filter(d => !imported.has(d.id) && key.lifetimeById[d.id] !== undefined && cents(d.total_giving) !== key.lifetimeById[d.id]);
      for (const d of off.slice(0, 5)) diffs.push(`lifetime of ${d.name || d.id}: the key says ${money(key.lifetimeById[d.id])} (hard credit), the Donors list says ${money(cents(d.total_giving))}`);
      if (off.length > 5) diffs.push(`lifetime: ${off.length - 5} more people's Donors-list lifetime differs from the key`);
    }
  }

  // ── TRUTH-1 · A FIXTURE FILE'S OWN KEY ──────────────────────────────────
  // The file's cells, read by tests/keys/build-keys.js with no app code. The
  // org's key (from its rows) must be the file's: the rows are what the file said.
  if (ctx.fileKey) {
    const fk = ctx.fileKey;
    if (fk.gifts) agree("the file's gifts (count)", [["the file's key", fk.gifts.count], ["the org's key", key.gifts.count]]);
    if (fk.gifts) agree("the file's gifts (money)", [["the file's key", fk.gifts.cents], ["the org's key", key.gifts.cents], ...(fund && fund.allTime ? [["Fundraising, all time", cents(fund.allTime.raised)]] : [])], money);
    if (fk.byCalendarYear) {
      for (const [y, c] of Object.entries(fk.byCalendarYear)) agree(`the file's ${y} (money)`, [["the file's key", c], ["the org's key", key.between(`${y}-01-01`, `${y}-12-31`).cents]], money);
    }
    if (fk.units !== undefined) agree("the file's rows (a couple's row is one household)", [["the file's key", fk.units], ["the org's key (units)", key.units]]);
    for (const [name, fe] of Object.entries(fk.events || {})) {
      const ev = eventRows.find(e => e.name === name);
      const ke = ev && key.events[ev.id];
      if (!ke) { diffs.push(`the file's event "${name}": the org holds no such event`); continue; }
      agree(`event "${name}" came (rows)`, [["the file's key", fe.came], ["the org's key", ke.came.parties]]);
      agree(`event "${name}" came and gave (rows)`, [["the file's key", fe.cameGave], ["the org's key", ke.cameGave.parties]]);
      agree(`event "${name}" came and didn't give (rows)`, [["the file's key", fe.cameNoGift], ["the org's key", ke.cameNoGift.parties]]);
    }
  }

  // ── THIS YEAR, AND THE SAME DAYS LAST YEAR ───────────────────────────────
  const today = (lead && lead.today) || (board && board.asOf);
  const fyStart = board && board.fiscalYear && board.fiscalYear.start;
  if (today && fyStart) {
    const w = orgTime.samePointLastYear(fyStart, board.fiscalYear.end, today);
    // TRUTH-1: the year is the org's setting, and the money is hard credit.
    if (fyStart !== key.fiscalYear.from) diffs.push(`this fiscal year: the key's year from the org's setting is ${key.fiscalYear.label}; the Board's starts ${fyStart}`);
    const thisYear = key.between(key.fiscalYear.from, today).cents;
    const lastYear = w ? key.between(w.from, w.to).cents : 0;
    const metric = k => ((board.metrics || []).find(m => m.key === k) || {}).value;
    const atlasLine = b => (((b && b.request && b.request.lines) || []).find(l => l.kind === "answer") || {}).line || "";
    if (!skip.has("thisYear")) {
      const aY = MONEY_RE.exec(atlasLine(atlasY));
      const askYm = askY && askY.answered !== false ? MONEY_RE.exec(String(askY.sentence || "")) : null;
      agree("giving this year so far", [
        [`the key (${key.fiscalYear.from} to ${today}, hard credit)`, thisYear],
        ["the Board's Giving this year", metric("revenueThisYear") !== undefined ? cents(metric("revenueThisYear")) : undefined],
        ["Fundraising's Raised tile", fund && fund.period && fund.yearMode === "fiscal" ? cents(fund.period.raised) : undefined],
        ["Atlas, asked how much this year", aY ? cents(num(aY[1])) : undefined],
        ["Ask, asked how much this year", askYm ? cents(num(askYm[1])) : undefined],
      ], money);
    }
    if (!skip.has("vsLastYear") && w) {
      // HOME-5: Home's greeting says no pace; the doors still carry vsLastYear.
      const doorLine = (lead && lead.doors && ((lead.doors.why && lead.doors.why.line) || (lead.doors.what && lead.doors.what.line))) || "";
      const door = /is \$([\d,.]+) (behind|ahead of) last year/.exec(doorLine);
      const seasonal = /^Giving since /.test(doorLine);
      const boardDiff = board.answer && (board.answer.parts || []).find(p => p.figure && p.figure.key === "givingDifference");
      const fp = fund && fund.period;
      const fundCmp = fp && (fp.compare || null);
      // FIX-60: Reports' annual report for this year compares the same days
      // of the year before (it set four months against twelve).
      const calYear = /-01-01$/.test(fyStart);
      const annual = await get(`/reports/annual?yearMode=${calYear ? "calendar" : "fiscal"}&year=${String(board.fiscalYear.end).slice(0, 4)}`).catch(() => null);
      // PIPE-1: on the fiscal year's last day the year is whole, not cut
      // (span.cut false), and its prior span IS the same days last year; the
      // spans are what must match (red on 30 Jun at a fixed date, green after).
      const annualCmp = annual && annual.span && annual.span.priorFrom === w.from && annual.span.priorTo === w.to;
      if (annual && annual.span && !annualCmp) diffs.push(`vs last year: the annual report compares ${annual.span.priorFrom} to ${annual.span.priorTo}; the Board compares ${w.from} to ${w.to}`);
      agree(`ahead of or behind the same days last year (${w.from} to ${w.to})`, [
        ["the key (hard credit)", thisYear - lastYear],
        ["the Board", boardDiff ? cents(boardDiff.figure.value) : undefined],
        ["Fundraising's Raised tile", fp && fp.priorRaised > 0 && fp.delta !== undefined ? cents(fp.delta) : undefined],
        ["Reports' annual report", annual && annual.total !== undefined ? cents(annual.total) - cents(annual.priorTotal) : undefined],
      ], money);
      // Home writes whole dollars ("$63,984"), so it is held to the dollar,
      // rounded by the app's own rounding (shared/numbers/wholeDollars.js), never
      // this file's (CI-PIN-2404, PIPE-1: Math.round sent -$10,149.50 to -$10,149,
      // Home said $10,150 behind).
      if (door && !seasonal) {
        const gap = thisYear - lastYear;
        const homeCents = (door[2] === "behind" ? -1 : 1) * cents(num(door[1]));
        const dbCents = doorKeyCents(gap, door[1]);
        facts[`ahead of or behind the same days last year (${w.from} to ${w.to})`]["Home's door"] = homeCents;
        if (homeCents !== dbCents) diffs.push(`ahead of or behind the same days last year: the key says ${money(thisYear - lastYear)}, Home's door says ${money(homeCents)} ("${doorLine}")`);
      }
      // Every "vs last year" says which days it compares.
      if (fp && fp.priorRaised > 0 && !(fundCmp && fundCmp.sentence && fundCmp.lastFrom === w.from && fundCmp.lastTo === w.to)) {
        diffs.push(`vs last year: Fundraising's comparison does not name the span it compares (${JSON.stringify(fundCmp || { priorRaised: fp.priorRaised, delta: fp.delta })}); the Board compares ${w.from} to ${w.to}`);
      }
    }
  }

  // ── FINANCE: MONEY IN IS GIFTS AND THE ROWS THAT WERE NOT GIFTS ──────────
  // INSIGHTS-1: a row she marks Not a gift in Review leaves `gifts` (so every
  // giving check above holds without it) and stays money in, as a Finance line
  // (fin_transactions.source 'not_a_gift'). Finance's twelve months of money
  // in must be both, to the cent; what she marked (insight_reviews) is the
  // ground truth, so a lost Finance line is caught.
  if (!skip.has("finance") && finance && Array.isArray(finance.byMonth) && finance.byMonth.length && finance.month) {
    const from = `${finance.byMonth[0].month}-01`, to = finance.month.to;
    // TRUTH-1: the gifts half is the key's hard credit; a soft credit is not money in.
    const [fin] = await q(`SELECT ${key.between(from, to).cents}::bigint
      + (SELECT COALESCE(SUM(ROUND((CASE WHEN r.decision = 'partly' THEN r.received ELSE (r.row_data->>'amount')::numeric END)*100)),0)
           FROM insight_reviews r LEFT JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
          WHERE r.org_id = $1 AND r.decision IN ('not_gift','partly') AND (d.id IS NULL OR d.deleted_at IS NULL)
            AND COALESCE(r.row_data->>'date','') <> '' AND r.row_data->>'date' >= $2 AND r.row_data->>'date' <= $3) AS c`, [orgId, from, to]).catch(() => [{ c: null }]);
    // HOME-3: a row marked Partly a gift stays a gift at the rest; the value
    // received (insight_reviews.received) is the Finance line beside it.
    agree(`money in, gifts and the rows that were not gifts (${from} to ${to})`, [
      ["the key (hard-credit gifts) + the rows marked Not a gift + the value received on rows marked Partly", fin.c == null ? undefined : Number(fin.c)],
      ["Finance's money in by month", finance.byMonth.reduce((a, m) => a + Number(m.cents || 0), 0)],
    ], money);
  }

  // ── HOME'S SENTENCES: a count in a sentence equals the list beside it ────
  for (const card of (lead && lead.lead) || []) {
    const t = `${card.title || ""} ${card.why || ""}`;
    const m = /Here are (\w+) people/.exec(t);
    const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
    if (m && Array.isArray(card.people)) {
      const n = words[m[1].toLowerCase()] || Number(m[1]);
      if (n !== card.people.length) diffs.push(`Home "${card.title}": the sentence says ${n} people, the card lists ${card.people.length}`);
    }
    const dm = /of the ([\d,]+) people drifting/.exec(t);
    // IMPORT-13 found: Home counts the high-confidence drifters, Drift lists every one (open for the next brief;
    // a caller that knows it is in that state names "homeDrift" in ctx.skip and says why)
    if (dm && drift && !drift.__error && lead.role !== "officer" && !skip.has("homeDrift") && num(dm[1]) !== drift.total) {
      diffs.push(`drifting: Home says ${num(dm[1])} people, Drift says ${drift.total}`);
    }
  }

  // ── DRIFT AND RE-ENGAGE ──────────────────────────────────────────────────
  if (!skip.has("drift") && drift && !drift.__error) {
    agree("lapsed people", [
      ["the key", key.lapsed.length],
      ["the Donors count (/donors/counts lapsed)", counts && counts.lapsed],
      ["the Donors list filtered to lapsed", lapsedList && lapsedList.total],
    ]);
    // TRUTH-1: the list, by person, not just its count.
    if (lapsedList && typeof lapsedList.total === "number" && lapsedList.total <= 2000) {
      const ids = [];
      for (let off = 0; off < lapsedList.total; off += 200) {
        const pg = await get(`/donors?lifecycle=lapsed&limit=200&offset=${off}`);
        ids.push(...((pg && pg.donors) || []).map(d => d.id));
      }
      const want = new Set(key.lapsed), got = new Set(ids);
      const missing = key.lapsed.filter(id => !got.has(id)), extra = ids.filter(id => !want.has(id));
      if (missing.length || extra.length) {
        const nm = async a => (await q(`SELECT id, name FROM donors WHERE org_id = $1 AND id = ANY($2)`, [orgId, a.slice(0, 5)])).map(r => r.name || r.id).join(", ");
        diffs.push(`lapsed people: the Donors list filtered to lapsed ${missing.length ? `leaves out ${missing.length} the key calls lapsed (${await nm(missing)})` : ""}${missing.length && extra.length ? " and " : ""}${extra.length ? `lists ${extra.length} the key does not (${await nm(extra)})` : ""}`);
      }
    }
    if (drift.evaluated > key.people) diffs.push(`Drift evaluated ${drift.evaluated} people, the org holds ${key.people}`);
  }

  // ── STATUS-1: ONE ANSWER TO "ARE THEY ON TIME?" ─────────────────────────
  // For every person who gave: the profile's tags, the profile's sentence, the
  // Directory (its Lapsing and On track filters) and the Re-engage list agree
  // on on-time / late / lapsing. The rules, written out from the brief:
  //   · a sentence that says "past their usual time" is never On track;
  //   · a person tagged Lapsing (or Lapsed) is never On track;
  //   · the profile's Lapsing tag and the Directory's Lapsing filter name the
  //     same people, and so do the profile's On track and the Directory's;
  //   · nobody on Re-engage is On track, and everybody on it is tagged Lapsed.
  if (!skip.has("timeliness")) {
    const givers = (await q(`SELECT d.id, d.name FROM donors d WHERE ${LIVE}
        AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.amount > 0) ORDER BY d.id`, [orgId]));
    const idsOf = async path => {
      const out = new Set();
      for (let off = 0; ; off += 200) {
        const pg = await get(`${path}${path.includes("?") ? "&" : "?"}limit=200&offset=${off}`);
        const rows = (pg && pg.donors) || [];
        rows.forEach(d => out.add(d.id));
        if (rows.length < 200 || off > 20000) break;
      }
      return out;
    };
    const [dirLapsing, dirOnTrack] = await Promise.all([idsOf("/donors?lapsing=1"), idsOf("/donors?closeness=on_track")]);
    const reengage = new Set();
    for (let off = 0; ; off += 500) {
      const pg = await get(`/donors/summaries?limit=500&offset=${off}`);
      (Array.isArray(pg) ? pg : []).filter(d => d.reengage).forEach(d => reengage.add(d.id));
      if (!Array.isArray(pg) || pg.length < 500) break;
    }
    const bad = [];
    for (let i = 0; i < givers.length; i += 8) {
      await Promise.all(givers.slice(i, i + 8).map(async p => {
        const st = await get(`/donors/${encodeURIComponent(p.id)}/status`);
        if (!st || st.error) return;
        const tags = (st.tags || []).map(t => t.key);
        const c = st.closeness || {};
        const said = [c.label, ...(c.facts || []).map(f => f.text)].join(" ");
        const onTrack = c.key === "on_track", late = /past their usual time/i.test(said);
        const lapsing = tags.includes("lapsing"), lapsed = tags.includes("lapsed");
        const who = p.name || p.id;
        if (onTrack && late) bad.push(`${who}: the profile says On track and "past their usual time"`);
        if (onTrack && (lapsing || lapsed)) bad.push(`${who}: the profile is tagged ${lapsing ? "Lapsing" : "Lapsed"} and says On track`);
        if (/\bon time\b/i.test(said) && late) bad.push(`${who}: the sentence says on time and past their usual time`);
        if (lapsing !== dirLapsing.has(p.id)) bad.push(`${who}: the profile ${lapsing ? "is" : "is not"} tagged Lapsing, the Directory's Lapsing filter ${dirLapsing.has(p.id) ? "lists them" : "leaves them out"}`);
        if (onTrack !== dirOnTrack.has(p.id)) bad.push(`${who}: the profile ${onTrack ? "says" : "does not say"} On track, the Directory's On track filter ${dirOnTrack.has(p.id) ? "lists them" : "leaves them out"}`);
        if (reengage.has(p.id) && (onTrack || !lapsed)) bad.push(`${who}: Re-engage lists them, the profile says ${onTrack ? "On track" : "not Lapsed"}`);
        // MONEY-3 (ctx.storedRhythm): every surface above reads the one stored
        // on-time date (lapse.js ON_TIME_THROUGH), so a stale one is seen only
        // against the gifts: it must be rhythm.js storedThrough of their gifts.
        // Off unless asked: a suite that writes gifts by SQL has no after-change step.
        if (ctx.storedRhythm && st.today) {
          const [sr] = await q(`SELECT ${require("../../shared/numbers/lapse").ON_TIME_THROUGH("d.id")} AS d FROM donors d WHERE d.org_id = $1 AND d.id = $2`, [orgId, p.id]);
          const gs = await q(`SELECT LEFT(g.date, 10) AS date, g.amount::float8 AS amount FROM gifts g WHERE g.org_id = $1 AND g.donor_id = $2 AND g.amount > 0
                                AND ${require("../../shared/numbers/money").MONEY("g")}`, [orgId, p.id]);
          const RHY = require("../../shared/numbers/rhythm");
          const want = RHY.storedThrough(RHY.rhythmFor(gs, st.today)), have = sr && sr.d ? String(sr.d).slice(0, 10) : null;
          if (have !== want) bad.push(`${who}: the stored on-time date is ${have || "none"}, their gifts say ${want || "none"}`);
        }
      }));
    }
    facts.timeliness = { people: givers.length, lapsing: dirLapsing.size, onTrack: dirOnTrack.size, reengage: reengage.size };
    for (const b of bad.slice(0, 20)) diffs.push(`on time: ${b}`);
    if (bad.length > 20) diffs.push(`on time: ${bad.length - 20} more people disagree`);
  }

  // ── GROUPS, EVENTS, CAMPAIGNS ────────────────────────────────────────────
  if (!skip.has("groups") && groups && Array.isArray(groups.groups)) {
    for (const g of groupRows) {
      const shown = groups.groups.find(x => x.id === g.id);
      if (shown && shown.count !== g.live) diffs.push(`group "${g.name}": the Groups page says ${shown.count} members, the database holds ${g.live} live members`);
    }
  }
  if (!skip.has("events") && Array.isArray(events)) {
    for (const e of eventRows) {
      const shown = events.find(x => x.id === e.id);
      if (!shown) continue;
      // EVENTS-3: attendee_count is the parties that came; invited_count every party on the list
      const inv = shown.invited_count, att = shown.attendee_count;
      if (typeof inv === "number" && inv !== e.invited) diffs.push(`event "${e.name}": the Events page says ${inv} on the list, the database holds ${e.invited} parties`);
      if (typeof att === "number" && att !== e.attended) diffs.push(`event "${e.name}": the Events page says ${att} attended, the database holds ${e.attended} parties`);
      if (shown.people && typeof shown.people.came === "number" && shown.people.came !== e.attended_people) diffs.push(`event "${e.name}": the Events page says ${shown.people.came} people came, the database holds ${e.attended_people}`);
    }
  }
  if (!skip.has("campaigns") && Array.isArray(campaigns)) {
    for (const c of campaignRows) {
      const goal = ((fund && fund.goals) || []).find(x => x.id === c.id);
      const gr = goal ? (goal.giftRaised ?? goal.raised) : undefined;
      // TRUTH-1: the key's hard credit in the campaign's dates, a refund where its gift is (c.raised, the
      // old SQL, summed every row; it stays as the second witness)
      const from = c.from_day || null, to = c.to_day || null;
      const kc = key.sumHard(({ of: g }) => (g.campaign === c.id || (!g.campaign && !!g.campaignSays && g.campaignSays === c.name)) && (!from || (g.d && g.d >= from)) && (!to || (g.d && g.d <= to)));
      if (gr !== undefined) agree(`campaign "${c.name}" raised`, [["the key (hard credit in its dates)", kc], ["Fundraising's goals", cents(gr)]], money);
    }
  }

  if (!skip.has("campaigns")) {
    for (const p of pageRows) {
      const shown = ((fund && fund.givingPages && fund.givingPages.pages) || []).find(x => x.id === p.id);
      if (shown) agree(`giving page "${p.title}" raised`, [["the key (hard credit through it)", key.sumHard(g => g.page === p.id)], ["Fundraising", cents(shown.raised)]], money);
    }
  }

  // ── PLEDGES: open, due this fiscal year, overdue (FUNDRAISING-2) ─────────
  // One answer from the database, Fundraising's Overview, its Pledges view
  // (totals and rows), Home's "Are we on pace?", each profile, and each event
  // page: what is still to come at the event equals the Pledges rows made there.
  if (!skip.has("pledges")) {
    const pl = await get("/fundraising/pledges");
    if (pl && pl.yearEnd && Array.isArray(pl.pledges)) {
      const LIVEP = `p.org_id = $1 AND p.status = 'open' AND EXISTS (SELECT 1 FROM donors d WHERE d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL)`;
      const PAID = `COALESCE((SELECT SUM(g.amount) FROM gifts g WHERE g.org_id = p.org_id AND g.pledge_id = p.id), 0)`;
      const NOSCHED = `NOT EXISTS (SELECT 1 FROM pledge_installments i2 WHERE i2.pledge_id = p.id)`;
      // LEDGER-1: written out here, never read from the app. What a pledge with
      // a schedule has due by a day is what the schedule asked for by then,
      // less what has been paid (its payments, or the installments marked
      // paid, whichever is more), never more than what is left on it.
      const dueBy = (op) => `(SELECT COALESCE(SUM(ROUND(LEAST(GREATEST(p.amount - ${PAID}, 0),
                                 GREATEST((SELECT COALESCE(SUM(i.amount) FILTER (WHERE i.due_date ${op} $2), 0) FROM pledge_installments i WHERE i.pledge_id = p.id AND i.org_id = p.org_id)
                                   - GREATEST(${PAID}, (SELECT COALESCE(SUM(i.amount) FILTER (WHERE i.paid_gift_id IS NOT NULL), 0) FROM pledge_installments i WHERE i.pledge_id = p.id AND i.org_id = p.org_id)), 0))*100)),0)
                               FROM pledges p WHERE ${LIVEP} AND NOT ${NOSCHED})
                           + (SELECT COALESCE(SUM(ROUND(GREATEST(p.amount - ${PAID}, 0)*100)),0) FROM pledges p
                               WHERE ${LIVEP} AND ${NOSCHED} AND (${op === "<=" ? "p.due_date IS NULL OR p.due_date = '' OR " : ""}LEFT(p.due_date::text, 10) ${op} $2))`;
      const [[open], [due], [overdue]] = await Promise.all([
        q(`SELECT COALESCE(SUM(ROUND(GREATEST(p.amount - ${PAID}, 0)*100)),0)::bigint AS c FROM pledges p WHERE ${LIVEP}`, [orgId]),
        q(`SELECT (${dueBy("<=")})::bigint AS c`, [orgId, pl.yearEnd]),
        q(`SELECT (${dueBy("<")})::bigint AS c`, [orgId, pl.today]),
      ]);
      const dash = await get("/dashboards/fundraising").catch(() => null);
      const answerFigs = {};
      for (const part of ((dash && dash.answer && dash.answer.parts) || [])) if (part.figure && part.figure.key) answerFigs[part.figure.key] = part.figure.value;
      const fp = (fund && fund.pledges) || {};
      const rowsSum = k => pl.pledges.reduce((n, r) => n + cents(r[k]), 0);
      // every profile with an open pledge, in parallel
      const donorIds = [...new Set(pl.pledges.map(r => r.donorId).filter(Boolean))].slice(0, 200);
      const profiles = await Promise.all(donorIds.map(id => get(`/donors/${encodeURIComponent(id)}/pledges`).then(b => Array.isArray(b) ? b : []).catch(() => [])));
      // ERASE-2: an erased person has no profile to read; their pledge is the "Anonymous gift" row itself.
      const prof = k => profiles.flat().filter(r => r.status === "open").reduce((n, r) => n + cents(r[k]), 0) + pl.pledges.filter(r => !r.donorId).reduce((n, r) => n + cents(r[k]), 0);
      agree("pledged, still to come", [["the database", Number(open.c)], ["Pledges", cents(pl.open)], ["Pledges' rows", rowsSum("balance")],
        ["Fundraising's Overview", fp.open === undefined ? undefined : cents(fp.open)], ["Home", answerFigs.pledgedOutstanding === undefined ? undefined : cents(answerFigs.pledgedOutstanding)],
        ["the profiles", donorIds.length ? prof("balance") : undefined]], money);
      agree("pledged, due this fiscal year", [["the database", Number(due.c)], ["Pledges", cents(pl.dueThisYear)], ["Pledges' rows", rowsSum("dueThisYear")],
        ["Fundraising's Overview", fp.dueThisYear === undefined ? undefined : cents(fp.dueThisYear)], ["Home", answerFigs.pledgedDueThisYear === undefined ? undefined : cents(answerFigs.pledgedDueThisYear)],
        ["the profiles", donorIds.length ? prof("dueThisYear") : undefined]], money);
      agree("pledged, overdue", [["the database", Number(overdue.c)], ["Pledges", cents(pl.overdue)], ["Pledges' rows", rowsSum("overdue")],
        ["Fundraising's Overview", fp.overdue === undefined ? undefined : cents(fp.overdue)]], money);
      // each event: its page's pledges over all years = the Pledges rows made there;
      // its page's "came" = the people marked as having come
      const evIds = [...new Set([...pl.pledges.filter(r => r.madeAt && r.madeAt.kind === "event").map(r => r.madeAt.id),
                                 ...eventRows.filter(e => e.attended > 0 || e.registered > 0).map(e => e.id)])].slice(0, 20);
      const evReports = await Promise.all(evIds.map(id => get(`/events/${encodeURIComponent(id)}/report`).catch(() => null)));
      evIds.forEach((id, i) => {
        const st = evReports[i] && evReports[i].story;
        if (!st) return;
        const rows = pl.pledges.filter(r => r.madeAt && r.madeAt.kind === "event" && r.madeAt.id === id);
        const e = eventRows.find(x => x.id === id) || {};
        agree(`event "${st.name}" pledged, all years`, [["its event page", st.pledgedAllCents], ["Pledges' rows made there", rows.reduce((n, r) => n + cents(r.balance), 0)]], money);
        agree(`event "${st.name}" came`, [["the database", e.attended], ["its event page", st.attended]]);
        // FIX-58 + EVENTS-3: parties, once each, and the counts add up
        const regFig = ((evReports[i].figures || []).find(f => f.key === "registered") || {}).value;
        const card = Array.isArray(events) ? (events.find(x => x.id === id) || {}).registered_count : undefined;
        agree(`event "${st.name}" registered`, [["the database", e.registered], ["its event page", regFig], ["its story", st.registered], ["the Events card", card]]);
        if (st.cameGave !== undefined) {
          agree(`event "${st.name}" came = came and gave + came and didn't`, [["came", st.attended], ["the two parts", st.cameGave + st.cameDidntGive]]);
          agree(`event "${st.name}" gave = came and gave + gave and didn't come`, [["gave", st.gave], ["the two parts", st.cameGave + st.gaveNotCame]]);
        }
        if (fund && fund.leadEvent && fund.leadEvent.id === id) {
          agree(`event "${st.name}" on Fundraising's lead card`, [["its event page", st.raisedCents], ["Fundraising's Overview", fund.leadEvent.raisedCents]], money);
          agree(`event "${st.name}" came and didn't give, on the lead card`, [["its event page", st.cameDidntGive], ["Fundraising's Overview", fund.leadEvent.cameDidntGive]]);
        }
      });
    }
  }

  // ── AN EVENT'S LIST ADDS UP, AND SAYS ONE THING EVERYWHERE (FIX-59) ─────
  // Invited, Registered, Declined, No reply, Came, Came gave, Came didn't give,
  // Said yes didn't come, Gave and Gave didn't come: Invited = Registered +
  // Declined + No reply, Registered = Came + Said yes didn't come, Came = gave
  // + didn't give, Gave = Came gave + Gave didn't come,
  // and each equals the database, the event page (figures and story), its
  // rows, the figure drawer, the Events list, the check-in door, Fundraising's
  // lead card, Home's Grow moves and Ask. A real dinner read Registered 552,
  // Came 249 and "0 of 552 checked in" against a file of 443 people, 172 came.
  if (!skip.has("events")) {
    const evs = eventRows.filter(e => e.live > 0).slice(0, 20);
    const deck = evs.length ? ((await get("/insights?view=deck").catch(() => null)) || {}) : {};
    const grow = (((deck.deck || deck).tabs) || []).flatMap(t => t.moves || []).filter(m => m.kind === "came_no_gift");
    const per = await Promise.all(evs.map(e => {
      const id = encodeURIComponent(e.id);
      const fr = list => get(`/figures/event-guests/rows?event=${id}&list=${list}&page=1&pageSize=1`).catch(() => null);
      return Promise.all([get(`/events/${id}/report`).catch(() => null), get(`/events/${id}/kiosk`).catch(() => null),
        get(`/events/${id}/rows?rows=registered`).catch(() => null), get(`/events/${id}/rows?rows=declined`).catch(() => null),
        fr("registered"), fr("declined"), fr("cameNoGift"), fr("invitedNoShow")]);
    }));
    const asks = skip.has("ask") ? [] : await Promise.all(evs.slice(0, 3).map(e =>
      H.api("POST", "/ask", token, { text: `Who came to the ${e.name} and didn't give?` }).then(r => r.body).catch(() => null)));
    evs.forEach((e, i) => {
      let [rep, kiosk, regRows, decRows, frReg, frDec, frNoGift, frNoShow] = per[i];
      if (typeof ctx.plantEvent === "function") ({ rep, kiosk } = ctx.plantEvent(e.id, { rep, kiosk }) || { rep, kiosk });
      if (!rep || !rep.figures) { diffs.push(`event "${e.name}": its page did not answer`); return; }
      const fig = k => { const f = rep.figures.find(x => x.key === k); return f ? f.value : undefined; };
      const st = rep.story || {};
      const shown = Array.isArray(events) ? events.find(x => x.id === e.id) : null;
      const name = `event "${e.name}"`;
      const fv = b => (b && b.value !== undefined ? Number(b.value) : undefined);
      agree(`${name} registered`, [["the database", e.registered], ["its page", fig("registered")], ["its story", st.registered],
        ["its rows", regRows ? regRows.count : undefined], ["the figure drawer", fv(frReg)], ["the Events list", shown ? shown.registered_count : undefined],
        ["the check-in door's expected", kiosk ? kiosk.expected : undefined]]);
      agree(`${name} came`, [["the database", e.attended], ["its page", fig("attended")], ["its story", st.attended],
        ["the Events list", shown ? shown.attendee_count : undefined], ["the Events list's checked in", shown ? shown.checked_in_count : undefined],
        ["the check-in door", kiosk ? kiosk.checkedIn : undefined], ["came, gave + came, didn't give", (fig("cameGave") || 0) + (fig("cameNoGift") || 0)]]);
      agree(`${name} declined`, [["the database", e.declined], ["its page", fig("declined")], ["its story", st.declined],
        ["its rows", decRows ? decRows.count : undefined], ["the figure drawer", fv(frDec)]]);
      // TRUTH-1 + EVENTS-3: came, came and gave, came and didn't, as the key
      // counts them: parties (a household once; it gave when anyone in it gave
      // there), and the people beside each, each person once.
      const ke = key.events[e.id];
      const ppl = k => { const f = rep.figures.find(x => x.key === k); return f ? f.people : undefined; };
      const sp = k => (st.people || {})[k];
      agree(`${name} came and didn't give`, [...(ke ? [["the key (parties)", ke.cameNoGift.parties]] : []), ["its page", fig("cameNoGift")], ["its story", st.cameDidntGive], ["the figure drawer", fv(frNoGift)]]);
      if (ke) agree(`${name} came and gave`, [["the key (parties)", ke.cameGave.parties], ["its page", fig("cameGave")], ["its story", st.cameGave]]);
      if (ke) agree(`${name} came, as parties`, [["the key (parties)", ke.came.parties], ["its page", fig("attended")]]);
      if (ke) agree(`${name} came, as people`, [["the key (people)", ke.came.people], ["the database", e.attended_people], ["its page", ppl("attended")], ["its story", sp("attended")]]);
      if (ke) agree(`${name} came and didn't give, as people`, [["the key (people)", ke.cameNoGift.people], ["its page", ppl("cameNoGift")], ["its story", sp("cameDidntGive")]]);
      if (ke) agree(`${name} came and gave, as people`, [["the key (people)", ke.cameGave.people], ["its page", ppl("cameGave")], ["its story", sp("cameGave")]]);
      agree(`${name} invited`, [["the database", e.invited], ["its page", fig("invited")], ["its story", st.invited],
        ["registered + declined + no reply", (fig("registered") || 0) + (fig("declined") || 0) + (fig("noReply") || 0)]]);
      agree(`${name} no reply`, [["invited less registered less declined", e.invited - e.registered - e.declined], ["its page", fig("noReply")], ["its story", st.noReply]]);
      agree(`${name} gave`, [["its page", fig("gave")], ["its story", st.gave], ["came, gave + gave, didn't come", (st.cameGave || 0) + (st.gaveNotCame || 0)]]);
      if (e.past) agree(`${name} said yes and didn't come`, [["registered less came", e.registered - e.attended], ["its page", fig("invitedNoShow")],
        ["its story", st.invitedDidntCome], ["the figure drawer", fv(frNoShow)]]);
      if (fund && fund.leadEvent && fund.leadEvent.id === e.id) {
        const L = fund.leadEvent;
        agree(`${name} on Fundraising's lead card`, [["its page", [fig("registered"), fig("attended"), fig("declined"), fig("cameNoGift")].join("/")],
          ["Fundraising's Overview", [L.registered, L.attended, L.declined, L.cameDidntGive].join("/")]]);
      }
      const g = grow.find(m => m.eventId === e.id && m.group);
      if (g) agree(`${name} came and didn't give, on Home`, [["its page", fig("cameNoGift")], ["Home's Grow moves", g.group.count]]);
      const a = asks[i];
      const af = a && a.figures && a.figures.value;
      if (af && af.source && af.source.params && af.source.params.event === e.id) agree(`${name} came and didn't give, in Ask`, [["its page", fig("cameNoGift")], ["Ask", af.value]]);
      if (st.name !== undefined && st.name !== e.name) diffs.push(`${name}: its story names it "${st.name}"`);
      if (rep.event && rep.event.name !== e.name) diffs.push(`${name}: its page names it "${rep.event.name}"`);
    });
  }
  // ── FIX-58 · AN IMPORT'S RECEIPT IS ITS GIFTS ────────────────────────────
  // While every gift a spreadsheet import wrote is still there, the Imports list's
  // "given" is exactly those gifts, to the cent, and a receipt's gift line
  // counts exactly those rows.
  if (!skip.has("imports")) {
    const list = await get("/imports").catch(() => null);
    for (const imp of imports) {
      const shown = list && Array.isArray(list.imports) ? list.imports.find(x => x.id === imp.id) : null;
      // a spreadsheet import's receipt is written by the server from the gifts it
      // wrote; the older doors post a receipt the page counted (POST /imports)
      if (imp.shape !== "sheet" || !shown || shown.dollarsGiven === undefined) continue;
      const made = Number(imp.line_rows != null ? imp.line_rows : imp.gifts_created);
      if (imp.gift_rows !== made) continue;   // a gift was removed since: the stored receipt is history
      // A row marked Partly a gift later (HOME-3) is a smaller gift now; the
      // receipt still says what the file brought, which is that gift plus the
      // value received that went to Finance.
      agree(`import ${imp.id} given`, [["its gifts in the database (plus any value received on rows marked Partly a gift)", Number(imp.gift_cents) + Number(imp.partly_cents || 0)], ["the Imports list", cents(shown.dollarsGiven)]], money);
    }
  }

  if (!skip.has("imports")) await require("./checkPageAgrees")({ q, get, agree, diffs, money, orgId, today, imports, fileKey: ctx.fileKey });   // FIX-61

  // ── THE MOVE REPORT: what Steward holds is live people's gifts ───────────
  if (!skip.has("moveReport") && Array.isArray(reports)) {
    for (const [imp, body] of reports) {
      if (!body || !body.held) continue;
      // The held side is the whole move (TRANS-1): this run and every earlier
      // run from the same old system, and it counts no deleted person's gift.
      let ids = [imp.id];
      if (imp.migration_source) {
        ids = [];
        for (const r of imports.filter(x => x.migration_source === imp.migration_source)) { ids.push(r.id); if (r.id === imp.id) break; }
      }
      const [h] = await q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS c
                             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                            WHERE g.org_id = $1 AND g.import_id = ANY($2) AND d.deleted_at IS NULL`, [orgId, ids]);
      if (body.held.gifts !== h.n || body.held.cents !== Number(h.c)) {
        diffs.push(`Move Report for ${imp.id}: says Steward holds ${body.held.gifts} gifts, ${money(body.held.cents)}; live people hold ${h.n} gifts, ${money(Number(h.c))} from ${ids.length === 1 ? "this import" : `these ${ids.length} imports`}`);
      }
      const headline = body.moveReport && body.moveReport.headline;
      if (headline) {
        const scoped = ids.length > 1 ? /whole move/i.test(headline) : /this file/i.test(headline);
        if (!scoped) diffs.push(`Move Report for ${imp.id}: the headline "${headline}" does not say it compares ${ids.length > 1 ? `the whole move (${ids.length} imports)` : "this file"}`);
      }
    }
  }

  // ── DELETED PEOPLE APPEAR NOWHERE ────────────────────────────────────────
  if (!skip.has("deleted") && deletedIds.size) {
    const payloads = { "the Donors list": list, "Home": lead, "Home's dashboard": dashHome, "Fundraising": fund, "Drift": drift,
      "Atlas": atlasN, "Ask": askN, "the workbook export's donors": workbook && workbook.donors, "the workbook export's gifts": workbook && workbook.gifts };
    for (const [name, p] of Object.entries(payloads)) {
      if (!p) continue;
      for (const [path, v] of leaves(p)) {
        if (typeof v === "string" && deletedIds.has(v)) { diffs.push(`deleted person ${v}: ${name} still shows them (${path})`); break; }
      }
    }
    // An address a live person also holds (a merge keeps both) is theirs.
    const liveEmails = new Set((await q(`SELECT LOWER(email) AS e FROM donors d WHERE ${LIVE} AND email IS NOT NULL
                                         UNION SELECT LOWER(email2) FROM donors d WHERE ${LIVE} AND email2 IS NOT NULL`, [orgId])).map(r => r.e));
    const emails = new Set(deleted.map(d => String(d.email || "").toLowerCase()).filter(e => e && !liveEmails.has(e)));
    for (const r of csvRows || []) if (emails.has(String(r.Email || "").toLowerCase())) { diffs.push(`deleted person ${r.Email}: the CSV export still lists them`); break; }
    for (const [d, body] of Array.isArray(searches) ? searches : []) {
      const hit = ((body && body.results) || []).find(x => x.id === d.id || x.donorId === d.id);
      if (hit) diffs.push(`deleted person ${d.name}: search still finds them (${hit.kind} ${hit.id})`);
    }
  }

  // ── SECURE-2 · A SENT EMAIL CAMPAIGN SAYS WHAT IT DID, EVERYWHERE ────────
  // The database (campaign_recipients) is the truth: N of M went. The campaign
  // list, the sent list, Communications' recent sends and the as-sent page each
  // say the same sentence, and it is "Not sent" when none went.
  if (!skip.has("mailCampaigns")) {
    const truth = await q(
      `SELECT c.id, c.name, c.status, COUNT(cr.id)::int AS m, COUNT(cr.sent_at)::int AS n
         FROM campaigns c JOIN campaign_recipients cr ON cr.campaign_id = c.id
        WHERE c.org_id = $1 AND c.status IN ('sent','failed') GROUP BY c.id ORDER BY MAX(c.sent_at) DESC NULLS LAST LIMIT 20`, [orgId]);
    if (truth.length) {
      const [all, sentList, hub] = await Promise.all([get("/campaigns"), get("/campaigns/sent"), get("/communications/hub")]);
      const by = (rows, id) => (Array.isArray(rows) ? rows : []).find(x => x.id === id);
      for (const t of truth) {
        const want = t.n === 0 ? "Not sent" : t.n < t.m ? `Sent to ${t.n.toLocaleString("en-US")} of ${t.m.toLocaleString("en-US")} · ${(t.m - t.n).toLocaleString("en-US")} not sent` : `Sent to ${t.n.toLocaleString("en-US")}`;
        const asSent = await get(`/campaigns/${t.id}/as-sent`);
        const said = [["the campaign list", by(all, t.id)], ["the sent list", by(sentList && sentList.campaigns, t.id)],
          ["Communications' recent sends", by(hub && hub.campaigns, t.id)], ["the as-sent page", asSent && { delivery: asSent.delivery }]];
        for (const [name, row] of said) {
          if (!row) continue;   // not on that surface (the recent list holds six)
          const got = row.delivery && row.delivery.sentence;
          if (got !== want) diffs.push(`campaign "${t.name}": the database says ${t.n} of ${t.m} went ("${want}"), ${name} says "${got}"`);
        }
      }
    }
  }

  // ── TRUST-1 · THE BUILDER'S COUNT IS WHO THE SEND WOULD REACH ───────────
  // Every live person with an address, as one hand-picked list. The database,
  // read here by the rule itself (SEND-GATE-2 for Campaign emails: on, and
  // Everyone but Never, or Only donors I choose and Always include; never the
  // person who died (the living at that address are still written to: FIX-132,
  // proven by real sends in fix132-one-per-address §1 and §3), do not contact, unsubscribed, bounced, suppressed, sample or a
  // blocked address), must say the number the builder shows.
  if (!skip.has("campaignReach")) {
    const people = await q(`SELECT d.id FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL AND COALESCE(btrim(d.email), '') <> '' ORDER BY d.id LIMIT 3000`, [orgId]);
    if (people.length) {
      const ids = people.map(r => r.id);
      const per = await q(
        `WITH e AS (
           SELECT LOWER(d.email) AS e, bool_or(d.do_not_contact) AS dnc, bool_or(d.do_not_email) AS dne,
                  bool_or(d.email_unreachable) AS bounced, bool_or(d.is_sample) AS sample, bool_or(d.auto_email) AS always_,
                  bool_or(d.auto_email_never) AS never_, array_agg(d.id) AS ids
             FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL AND LOWER(d.email) IN (SELECT LOWER(email) FROM donors WHERE id = ANY($2::text[]))
            GROUP BY LOWER(d.email))
         SELECT d.id, LOWER(d.email) AS email,
                NOT (d.deceased IS TRUE OR e.dnc OR e.dne OR e.bounced OR e.sample OR e.never_)
                AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE LOWER(s.email) = e.e AND (s.org_id IS NULL OR s.org_id = $1))
                AND NOT EXISTS (SELECT 1 FROM mail_skips k WHERE k.org_id = $1 AND k.type_key = 'campaign' AND k.until > NOW() AND k.donor_id = ANY(e.ids))
                AND COALESCE((SELECT t.is_on AND (t.audience IS DISTINCT FROM 'chosen' OR e.always_) FROM org_mail_types t WHERE t.org_id = $1 AND t.type_key = 'campaign'), false) AS reach
           FROM donors d JOIN e ON e.e = LOWER(d.email) WHERE d.id = ANY($2::text[])`, [orgId, ids]);
      const { isBlockedAddress } = require("../../server/mail/mailBlock");
      // one email an address (FIX-132): a couple who share one are one send, not two
      const truth = new Set(per.filter(r => r.reach && !isBlockedAddress(r.email)).map(r => r.email)).size;
      const pv = await H.api("POST", "/campaigns/segment-preview", token, { segment: { mode: "manual", donorIds: ids } }).then(r => r.body).catch(() => null);
      const shown = pv && pv.audience ? pv.audience.wouldReach : undefined;
      agree("people a campaign to everyone with an address would reach", [["the database, by the send's rule", truth], ["the campaign builder's count", shown]], String);
      if (shown === undefined) diffs.push(`the campaign builder gave no count for ${ids.length} people`);
    }
  }

  // ── ASK AND ATLAS: a number in the answer is the number it names ─────────
  // "How many donors" is answered as the people who gave this year, and says
  // so; the number must be the Board's People who gave.
  const answerLine = b => (((b && b.request && b.request.lines) || []).find(l => l.kind === "answer") || {}).line || "";
  const donorCount = board && ((board.metrics || []).find(m => m.key === "donorCount") || {}).value;
  const gave = s => /([\d,]+) (?:people|person|donors?) gave this year/.exec(String(s || ""));
  const askG = !skip.has("ask") && askN && askN.answered !== false ? gave(askN.sentence) : null;
  const atlasG = !skip.has("atlas") ? gave(answerLine(atlasN)) : null;
  if (!skip.has("ask") && askN && askN.answered === false) diffs.push(`Ask could not answer "${ASK_N}": ${askN.sentence}`);
  // TRUTH-1: and the key's people who gave (a hard-credit gift above zero) from the year's first day to today
  const kToday = (board && board.asOf) || key.asOf;
  const kGave = key.giversBetween(key.fiscalYear.from, kToday).people;
  if (!skip.has("thisYear")) agree("people who gave this year", [["the key", kGave], ["the Board's People who gave", donorCount],
    ["Ask, asked how many donors", askG ? num(askG[1]) : undefined], ["Atlas, asked how many donors", atlasG ? num(atlasG[1]) : undefined]], String);

  // ── OPEN PLEDGES (IMPORT-5): the profile's open pledge, Fundraising's
  // open-pledge rows for that person and Home's pledge move say one number.
  // Up to five people with an open pledge, the largest first.
  if (!skip.has("pledges")) {
    const owed = await q(`SELECT p.donor_id, d.name, ROUND(SUM(GREATEST(p.amount - COALESCE((SELECT SUM(g.amount) FROM gifts g WHERE g.org_id = p.org_id AND g.pledge_id = p.id), 0), 0)) * 100)::bigint AS c
                            FROM pledges p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL
                           WHERE p.org_id = $1 AND p.status = 'open' GROUP BY 1, 2 HAVING SUM(p.amount) > 0 ORDER BY 3 DESC, 1 LIMIT 5`, [orgId]);
    if (owed.length) {
      const deck = (await get("/insights?view=deck")) || {};
      const moves = ((deck.deck && deck.deck.tabs) || []).flatMap(t => t.moves || []);
      for (const o of owed) {
        const prof = await get(`/donors/${encodeURIComponent(o.donor_id)}/pledges`);
        const profC = (Array.isArray(prof) ? prof : []).filter(x => x.status === "open").reduce((n, x) => n + cents(x.balance), 0);
        const fr = await get(`/figures/pledges-open/rows?donor=${encodeURIComponent(o.donor_id)}&page=1&pageSize=200`);
        const m = moves.find(x => (x.ids || []).includes(o.donor_id));
        // MONEY-3: a household's card carries each member's pledges (the lead
        // and its "also" moves), each with its own pledge id and still to come
        // (shared/numbers/pledges.js); Home's figure for this person is theirs
        // alone, by pledge. Summing the card's "still to come" facts read a
        // spouse's $400 as Finley's (CI run 42110734392).
        const mine = m ? new Set((await q(`SELECT id FROM pledges WHERE org_id = $1 AND donor_id = $2 AND status = 'open'`, [orgId, o.donor_id])).map(r => r.id)) : null;
        const homeC = m ? [m, ...(m.also || [])].filter(x => x.pledgeId && mine.has(x.pledgeId)).reduce((n, x) => n + Number(x.still || 0), 0) : undefined;
        const shown = [["the database", Number(o.c)], ["the profile's open pledge", profC], ["Fundraising's open pledges for them", fr ? cents(fr.value) : undefined],
          // HONEST-15: while a gift of theirs waits for a thank-you, Home's move is the thank-you and no pledge is asked for.
          ...(m && m.kind !== "thank" ? [["Home's move", homeC]] : [])];
        for (const [name, v] of shown.slice(1)) if (v !== Number(o.c)) diffs.push(`open pledge for ${o.name}: the database says ${money(Number(o.c))}, ${name} says ${v === undefined ? "nothing" : money(v)}`);
      }
    }
  }

  // ── TRUTH-1 · WHO GAVE, AND WHO GAVE FOR THE FIRST TIME, THIS FISCAL YEAR ──
  // Reports' giving summary for the org's fiscal year: people who gave (a
  // hard-credit gift above zero) and first-time (their first gift ever, the
  // old system's history included, falls in it), the second by person.
  if (!skip.has("units")) {
    const fy = key.fiscalYear;
    const gs = await get(`/reports/giving-summary?yearMode=fiscal&year=${fy.to.slice(0, 4)}`).catch(() => null);
    const F = gs && gs.figures;
    const fyLabel = Object.keys(key.firstTime)[0];
    const firsts = key.firstTime[fyLabel] || [];
    if (F && F.uniqueDonors && F.uniqueDonors.source && F.uniqueDonors.source.params && F.uniqueDonors.source.params.from === fy.from) {
      agree(`people who gave in ${fy.label}`, [["the key", key.giversBetween(fy.from, fy.to).people], ["Reports' giving summary", Number(F.uniqueDonors.value)]]);
      if (F.newDonors) {
        agree(`first-time donors in ${fy.label}`, [["the key", firsts.length], ["Reports' giving summary", Number(F.newDonors.value)]]);
        const ids = [];
        for (let pg = 1; pg <= 50; pg++) {   // the drawer pages at its own size; read until a page is empty
          const r = await get(`/figures/givers/rows?from=${fy.from}&to=${fy.to}&first=new&page=${pg}&pageSize=200`).catch(() => null);
          const rows = (r && r.rows) || [];
          ids.push(...rows.map(x => x.donorId || x.donor_id || x.id));
          if (!rows.length || ids.length >= Number(F.newDonors.value)) break;
        }
        const want = new Set(firsts), got = new Set(ids);
        const missing = firsts.filter(id => !got.has(id)), extra = ids.filter(id => !want.has(id));
        if (missing.length || extra.length) diffs.push(`first-time donors in ${fy.label}: the giving summary's rows ${missing.length ? `leave out ${missing.length} the key names (${missing.slice(0, 3).join(", ")})` : ""}${missing.length && extra.length ? " and " : ""}${extra.length ? `list ${extra.length} the key does not (${extra.slice(0, 3).join(", ")})` : ""}`);
      }
    }
  }

  // ── TRUTH-1 · HOUSEHOLDS: once in a household count, each person in a people count ──
  // Donors' households view, Ask and Atlas asked how many households, and
  // Reports' top donors by household (each row a household or a person in
  // none; its members the people who gave). Every count says which it is.
  // ── COUNTS-1 · every count matches the list it counts (tests/lib/countsKey.js):
  // open tasks and the badge's "due now", and each person's Last contact.
  if (!skip.has("counts")) diffs.push(...await require("./countsKey").countsDiffs({ q, orgId, get, asOf: key.asOf }));

  if (!skip.has("households")) {
    const ASK_H = "How many households do we have?";
    const yy = key.asOf.slice(0, 4);
    const [hh, askH, atlasH, topH] = await Promise.all([
      get("/households").catch(() => null),
      skip.has("ask") ? null : H.api("POST", "/ask", token, { text: ASK_H }).then(r => r.body).catch(() => null),
      skip.has("atlas") || (org && org.agent_paused_at) ? null : H.api("POST", "/atlas", token, { text: ASK_H }).then(r => r.body).catch(() => null),
      get(`/reports/top-donors?scope=period&view=household&from=${yy}-01-01&to=${key.asOf}&limit=100`).catch(() => null),
    ]);
    const hIds = [atlasH].map(b => b && b.request && b.request.id).filter(Boolean);
    if (hIds.length) {
      await q(`DELETE FROM atlas_actions WHERE org_id = $1 AND request_id = ANY($2)`, [orgId, hIds]);
      await q(`DELETE FROM voice_memos WHERE org_id = $1 AND id = ANY($2)`, [orgId, hIds]);
      await q(`DELETE FROM agent_instructions WHERE org_id = $1 AND persona = 'atlas' AND text = $2 AND created_at >= $3`, [orgId, ASK_H, new Date(t0 - 1000).toISOString()]);
    }
    const lived = Array.isArray(hh) ? hh.filter(h => h.member_count > 0) : null;
    const hn = s2 => { const m = /([\d,]+) households?\b/i.exec(String(s2 || "")); return m ? num(m[1]) : undefined; };
    agree("households (each household once)", [["the key", key.households],
      ["Donors' households (with a live member)", lived ? lived.length : undefined],
      ["Ask, asked how many households", askH && askH.answered !== false ? hn(askH.sentence) : undefined],
      ["Atlas, asked how many households", hn(answerLine(atlasH))]]);
    agree("people in a household (each person once)", [["the key", key.peopleInHouseholds],
      ["Donors' households (their members)", lived ? lived.reduce((n, h) => n + h.member_count, 0) : undefined]]);
    // The report holds at most 100 rows: it is compared only when it holds them all.
    const g = key.giversBetween(`${yy}-01-01`, key.asOf);
    if (topH && Array.isArray(topH.rows) && (topH.rows.length < 100 || g.units < 100)) {
      agree(`gave from ${yy}-01-01 to ${key.asOf}, a household once`, [["the key", g.units], ["Reports' top donors by household (rows)", topH.rows.length]]);
      agree(`gave from ${yy}-01-01 to ${key.asOf}, each person`, [["the key", g.people], ["Reports' top donors by household (members)", topH.rows.reduce((n, r) => n + Number(r.memberCount || 0), 0)]]);
      agree(`given from ${yy}-01-01 to ${key.asOf}, by household`, [["the key (hard credit, by the people a list shows)", key.peopleMoneyBetween(`${yy}-01-01`, key.asOf)],
        ["Reports' top donors by household (its rows and the lines under them, FIX-211)", topH.rows.reduce((n, r) => n + cents(r.total), 0) + (topH.closing || []).filter(l => !["listed", "total"].includes(l.key)).reduce((n, l) => n + cents(l.figure.value), 0)]], money);
    }
  }

  // ── TRUTH-1 · DEPOSITED: on a deposit run, or a day it reached the bank ──
  // Finance's "Not yet on a deposit" is the key's undeposited banked gifts of
  // the last ninety days, and no gift the bookkeeper's file calls "not
  // matched to a deposit" is one the key says was deposited.
  if (!skip.has("deposits") && finance && Array.isArray(finance.figures)) {
    const un = finance.figures.find(f => f.key === "unmatched");
    agree(`not yet on a deposit (banked gifts, ${key.deposits.undeposited.from} to ${key.deposits.undeposited.to})`, [
      ["the key", key.deposits.undeposited.cents], ["Finance's Not yet on a deposit", un ? Number(un.cents) : undefined]], money);
    const yy = key.asOf.slice(0, 4);
    const bk = await get(`/reports/bookkeeper?from=${Number(yy) - 3}-01-01&to=${key.asOf}`).catch(() => null);
    const nd = bk && Array.isArray(bk.issues) ? bk.issues.find(i => i.key === "no_deposit") : null;
    const ndIds = nd ? (nd.ids || nd.giftIds || (nd.rows || []).map(r => r.id || r)).filter(Boolean) : [];
    const deposited = new Set(key.deposits.depositedIds);
    const wrong = ndIds.filter(id => deposited.has(id));
    // NUMBERS-3 fixed D-6 (shared/numbers/deposited.js): any such gift fails.
    if (wrong.length) diffs.push(`deposited: the bookkeeper's file says ${wrong.length} gift${wrong.length === 1 ? " is" : "s are"} not matched to a deposit that the key says ${wrong.length === 1 ? "is" : "are"} on one (Finance agrees with the key); first ${wrong.slice(0, 3).join(", ")}`);
    facts.deposits = { key: key.deposits, bookkeeperNoDeposit: ndIds.length };
  }

  // NUMBERS-3 (D-8): Fundraising's Recent gifts lists gifts, so no row on it
  // is one the key calls a soft or matching credit.
  if (fund && Array.isArray(fund.recentGifts)) {
    const credit = new Set(key.creditIds || []);
    const bad = fund.recentGifts.filter(g => credit.has(g.id));
    if (bad.length) diffs.push(`recent gifts: Fundraising lists ${bad.length} credit row${bad.length === 1 ? "" : "s"} as a gift; first ${bad[0].id}`);
  }

  // ── FIX-60 · A NUMBER IS THE RIGHT KIND OF NUMBER (tests/lib/units.js) ──
  // The checks above prove surfaces agree with each other; SWEEP-5 found two
  // numbers that agreed everywhere and were the wrong kind ("Your top 50
  // donors gave $50", a $400 fee on a $400 gift). Every report's figures:
  // the source counts what the report asked it for (a sum is money, a count
  // is a count), the figure is its source's value, and a total foots to its
  // rows (money to the cent, a count to the number of rows). The bookkeeper's
  // rows: each fee is less than its gift and net is the gift less the fee.
  if (!skip.has("units")) {
    const U = require("./units");
    const today = orgTime.orgToday(org || {});
    const y = today.slice(0, 4);
    const range = `from=${y}-01-01&to=${today}`;
    const REPORTS = [["giving-summary", range], ["top-donors", `scope=period&${range}&limit=50`], ["top-donors", "scope=lifetime&limit=50"],
      ["lybunt", ""], ["sybunt", ""], ["retention", ""], ["three-year", ""], ["annual", ""], ["bookkeeper", range], ["deposits", range]];
    const bodies = await Promise.all(REPORTS.map(([k, qs]) => get(`/reports/${k}${qs ? "?" + qs : ""}`).catch(() => null)));
    const qsOf = params => Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const srcs = new Map();
    const source = src => {
      const k = `${src.key}?${qsOf(src.params)}`;
      if (!srcs.has(k)) srcs.set(k, get(`/figures/${encodeURIComponent(src.key)}/rows?${qsOf(src.params)}${src.params && Object.keys(src.params).length ? "&" : ""}pageSize=500`).catch(() => null));
      return srcs.get(k);
    };
    const checks = [];
    REPORTS.forEach(([k], i) => {
      const b = bodies[i];
      if (!b || b.error) return;
      for (const [fk, f] of Object.entries(b.figures || {})) {
        if (!f || !f.source || !f.source.key || f.blank) continue;
        checks.push(source(f.source).then(src => {
          if (!src || !src.measure) return;
          const name = `Reports › ${k} › ${fk}`;
          const out = U.figureProblems({ label: name, measure: src.measure, amountKind: src.amountKind, requested: (f.source.params || {}).measure });
          const fc = f.cents != null ? Number(f.cents) : null, sc = src.cents != null ? Number(src.cents) : null;
          if (fc !== null && sc !== null ? fc !== sc : Number(f.value) !== Number(src.value)) out.push(`${name}: the report says ${f.value}, its source ${src.value}`);
          if (U.unitOfMeasure(src.measure, src.amountKind) === "count" && fc !== null && fc !== Number(f.value) * 100) out.push(`${name}: a count that carries cents (${fc})`);
          out.push(...U.footProblems(name, src));
          diffs.push(...out);
        }));
      }
    });
    await Promise.all(checks);
    facts.units = { figures: checks.length, sources: srcs.size };
    const bk = bodies[REPORTS.findIndex(([k]) => k === "bookkeeper")];
    if (bk && Array.isArray(bk.rows)) {
      diffs.push(...U.feeProblems(bk.rows.filter(r => r.cents != null).map(r => ({ what: `the bookkeeper's ${r.donor || r.name || r.id || "row"} (${r.date || "no date"})`,
        gross: Number(r.cents), fee: r.feeCents == null ? null : Number(r.feeCents), net: r.netCents == null ? null : Number(r.netCents) }))).map(x => `Reports › bookkeeper: ${x}`));
    }
  }

  // ── LEDGER-1 · AFTER A CHANGE, EVERY FIGURE OF EVERY PERSON IT TOUCHED ───
  // ctx.people: the people a change (add, edit, delete, deposit) touched. For
  // each, the key's own sums from the rows (hard credit, the fiscal year cut
  // at today, written out here) against every place their money shows: the
  // header and the record (/donors/:id), the rail's "this year"
  // (/relationship), the status glance, their household, and each thank-you
  // waiting on them (it names a gift that exists, at that gift's amount, and
  // its text says that amount). And the fund ledger: a stamp only for a gift
  // that exists, at its amount, and each fund's balance on Finance is the sum
  // of its stamps.
  if (Array.isArray(ctx.people) && ctx.people.length && !skip.has("afterChange")) {
    const { fiscalYear: fyOf, isCreditType: credit } = require("../keys/truthKey");
    const today = kr.opts.today, fy = fyOf(today, kr.opts.fiscalStartMonth);
    const liveIds = new Set(kr.rows.people.filter(p => !p.deleted && !p.sample).map(p => p.id));
    const hard = kr.rows.gifts.filter(g => !credit(g.type) && !g.sample && liveIds.has(g.person));
    const giftById = new Map(kr.rows.gifts.map(g => [g.id, g]));
    const dayOf = g => (g.date ? String(g.date).slice(0, 10) : "");
    const sumOf = (id, from, to) => hard.filter(g => g.person === id && (!from || (dayOf(g) && dayOf(g) >= from && dayOf(g) <= to))).reduce((a, g) => a + g.cents, 0);
    const at = label ? ` (${label})` : "";
    const [tyAll, fundsDetail] = await Promise.all([get("/thank-yous"), get("/finance/funds-detail")]);
    const drafts = (tyAll && tyAll.drafts) || [];
    for (const id of [...new Set(ctx.people)]) {
      if (!liveIds.has(id)) continue;
      const [rec, relp, st, rail, aff] = await Promise.all([get(`/donors/${id}`), get(`/donors/${id}/relationship`), get(`/donors/${id}/status`), get(`/donors/${id}/rail`),
        skip.has("split") ? null : get(`/donors/${id}/fund-affinity`)]);
      const who = (rec && rec.name) || id;
      const person = kr.rows.people.find(p => p.id === id) || {};
      if (!person.imported) agree(`${who}'s lifetime${at}`, [
        ["the key", sumOf(id)],
        ["the header (figures.lifetime)", rec && rec.figures && rec.figures.lifetime ? Number(rec.figures.lifetime.cents) : undefined],
        ["the record (total_giving)", rec ? cents(rec.total_giving) : undefined],
        ["the status glance", st && st.glance && st.glance.lifetime ? Number(st.glance.lifetime.cents) : undefined],
      ], money);
      agree(`${who}'s this fiscal year${at}`, [
        ["the key", sumOf(id, fy.from, today)],
        ["the header (figures.thisYear)", rec && rec.figures && rec.figures.thisYear ? Number(rec.figures.thisYear.cents) : undefined],
        ["the rail (relationship.thisYear)", relp && relp.thisYear && relp.thisYear.given ? cents(relp.thisYear.given.value) : undefined],
      ], money);
      // LEDGER-2: the profile's Restricted + Unrestricted is their Lifetime, every gift in one bucket.
      if (aff && !aff.__error && rec && rec.figures && rec.figures.lifetime) agree(`${who}'s restricted + unrestricted${at}`, [
        ["the header (figures.lifetime)", Number(rec.figures.lifetime.cents)],
        ["What they support (restricted + unrestricted)", cents(aff.restrictedTotal) + cents(aff.unrestrictedTotal)],
      ], money);
      for (const t of (rail && rail.thankYous) || []) {
        const g = giftById.get(t.giftId);
        if (!g) diffs.push(`${who}'s rail: a thank-you waits on gift ${t.giftId}, which no longer exists${at}`);
        else if (cents(t.amount) !== g.cents) diffs.push(`${who}'s rail: the thank-you says ${money(cents(t.amount))}, its gift is ${money(g.cents)}${at}`);
      }
      for (const d of drafts.filter(x => x.donorId === id)) {
        const g = giftById.get(d.giftId);
        if (!g) { diffs.push(`the thank-you queue: ${who}'s draft is for a gift that no longer exists${at}`); continue; }
        if (cents(d.amount) !== g.cents) diffs.push(`the thank-you queue: ${who}'s draft says ${money(cents(d.amount))}, its gift is ${money(g.cents)}${at}`);
        const body = String(d.body || "");
        const amt = (g.cents / 100).toLocaleString("en-US", { minimumFractionDigits: g.cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
        // FIX-301: a gift of property is named in the draft and its amount never is (receipts-and-tax.md)
        const property = require("../../server/receipts/receiptParts").isNonCashGift(g);
        if (property && [...body.matchAll(/\$[\d,]+(?:\.\d+)?/g)].some(m => m[0] === `$${amt}`)) diffs.push(`the thank-you queue: ${who}'s draft gives a figure, $${amt}, for a gift of property${at}`);
        else if (!property && /\$\d/.test(body) && !body.includes(`$${amt}`)) diffs.push(`the thank-you queue: ${who}'s draft text does not say the gift's ${money(g.cents)}${at}`);
      }
      if (person.household) {
        const everyone = kr.rows.people.filter(p => p.household === person.household && liveIds.has(p.id));
        if (!everyone.some(p => p.imported)) {
          const h = await get(`/households/${person.household}`);
          agree(`${who}'s household combined${at}`, [["the key", everyone.reduce((a, p) => a + sumOf(p.id), 0)],
            ["the household", h && h.combined_giving !== undefined ? cents(h.combined_giving) : undefined]], money);
        }
      }
    }
    // The ledger: a stamp for a gift that is gone, or at an amount the gift no
    // longer has, is money in a fund that nobody gave.
    const stamps = await q(`SELECT gift_id, ROUND(amount * 100)::bigint AS c FROM fin_transactions WHERE org_id = $1 AND gift_id IS NOT NULL`, [orgId]);
    for (const s of stamps) {
      const g = giftById.get(s.gift_id);
      if (!g) diffs.push(`the fund ledger holds ${money(Number(s.c))} for gift ${s.gift_id}, which no longer exists${at}`);
      else if (Number(s.c) !== g.cents) diffs.push(`the fund ledger holds ${money(Number(s.c))} for a gift of ${money(g.cents)}${at}`);
    }
    // FIX-227: the stamp of a split gift, or of a refund of one, is shared out over the gift's funds, by hand (fundShares.js). Held to the
    // raw stamp, this check wanted the refund on the largest fund alone.
    const share = await require("./fundShares").fundShares(q, orgId), byFund = new Map();
    for (const t of await q(`SELECT gift_id, fund_id, type, ROUND(amount * 100)::bigint AS c FROM fin_transactions WHERE org_id = $1 AND type IN ('income', 'expense')`, [orgId])) {
      const sign = t.type === "expense" ? -1 : 1, parts = (t.gift_id && share(t.gift_id, Number(t.c))) || { [t.fund_id]: Number(t.c) };
      for (const [f, c] of Object.entries(parts)) byFund.set(f, (byFund.get(f) || 0) + sign * c);
    }
    for (const f of (fundsDetail && fundsDetail.funds) || [])
      agree(`the ${f.name} fund's balance${at}`, [["its ledger stamps", byFund.get(f.id) || 0], ["Finance's fund card", Number(f.balanceCents)]], money);
  }

  // COUNTS-1 item 3: each count is the count of the list it labels (volunteers,
  // an audience against the campaign builder, SYBUNT, Re-engage against Lost).
  if (!skip.has("counts")) {
    const { countsItem3Diffs } = require("./counts1Item3");
    for (const d of await countsItem3Diffs(token, { only: ["volunteers", "audiences", "sybunt", "lapsed"], maxPeople: 3000 })) diffs.push(`${d}${label ? ` (${label})` : ""}`);
  }

  for (const [name, b] of [["the Donors list", list], ["Home", lead], ["Fundraising", fund], ["the Board", board], ["the workbook export", workbook]]) {
    if (b && b.__error) diffs.push(`${name} did not answer: ${b.__error}`);
    else if (b && b.error) diffs.push(`${name} answered an error: ${JSON.stringify(b).slice(0, 200)}`);
  }

  // GIFTS-2: a gift split across funds. Its fund lines sum to the gift, to the
  // cent, every one of them, so no fund total holds money the gift does not.
  if (!skip.has("fundLines")) {
    const off = await q(
      `SELECT g.id, ROUND(g.amount * 100)::bigint AS gift, SUM(ROUND(l.amount * 100))::bigint AS lines
         FROM gift_fund_lines l JOIN gifts g ON g.id = l.gift_id AND g.org_id = l.org_id
        WHERE l.org_id = $1 GROUP BY g.id, g.amount
       HAVING SUM(ROUND(l.amount * 100)) <> ROUND(g.amount * 100)`, [orgId]).catch(e => [{ id: "(read failed: " + e.message + ")", gift: 0, lines: 0 }]);
    for (const r of off.slice(0, 10)) diffs.push(`fund lines: gift ${r.id} is ${money(Number(r.gift))}, its fund lines sum to ${money(Number(r.lines))}${label ? ` (${label})` : ""}`);
  }

  // LEDGER-2: one fiscal year. The key's year (from the org's today and start
  // month, written out in tests/keys/truthKey.js) is the year the Board, the
  // Fundraising header and the giving summary (which names Reports' chips) say.
  if (!skip.has("fyLabel")) {
    const { fiscalYear: fyOf } = require("../keys/truthKey");
    const kfy = fyOf(kr.opts.today, kr.opts.fiscalStartMonth);
    const startY = Number(kfy.from.slice(0, 4));
    const gs = await get("/reports/giving-summary?yearMode=fiscal").catch(() => null);
    const sm = Number(kr.opts.fiscalStartMonth) || 7;
    const chart = sm === 1 ? `FY ${startY}` : `FY ${startY}–${String(startY + 1).slice(2)}`;
    const said = [
      ["the Board (fiscalYear.start)", board && board.fiscalYear ? String(board.fiscalYear.start).slice(0, 10) === kfy.from : undefined],
      ["Fundraising (periodLabel)", fund && fund.periodLabel ? fund.periodLabel === chart : undefined],
      // The server numbers a year by the year its boundary falls in (reportYearBounds), for every start month.
      ["the giving summary (fiscalYear, Reports' chips)", gs && gs.fiscalYear ? Number(gs.fiscalYear) === startY + 1 && String(gs.from).slice(0, 10) === kfy.from : undefined],
    ];
    for (const [where, same] of said) if (same === false) diffs.push(`fiscal year: the key says ${chart}; ${where} names another year${label ? ` (${label})` : ""}`);
  }

  // ── TRUTH-2 · ONE DONOR COUNT, ONE LYBUNT, ONE SYBUNT, TO THE LAST PERSON ──
  // Walk A (5 Nov): Fundraising 363 against the Giving summary's 362, SYBUNT's
  // report 555 against its group 554, LYBUNT's header $428,081 against its
  // rows' $425,422. Each is the key's number (tests/keys/truthKey.js), on
  // every surface that shows it, and the report's money is its rows' money.
  if (!skip.has("bunt")) {
    if (fund && fund.yearMode === "fiscal" && fund.period && fund.period.donorCount !== undefined) {
      agree("donors this fiscal year so far", [["the key (a gift above $0, not erased)", key.donorsThisYear], ["Fundraising's donor count", Number(fund.period.donorCount)]]);
    }
    const [ly, sy, gly, gsy, cards] = await Promise.all(["/reports/lybunt", "/reports/sybunt", "/donors?bunt=lybunt&limit=1&offset=0", "/donors?bunt=sybunt&limit=1&offset=0", "/groups/starters"]
      .map(p => get(p).catch(() => null)));
    for (const [kind, rep, grp, want] of [["LYBUNT", ly, gly, key.lybunt], ["SYBUNT", sy, gsy, key.sybunt]]) {
      if (!rep || !rep.currentPeriod || rep.currentPeriod.from !== key.fiscalYear.from) continue;   // only the key's own year
      const ids = (rep.rows || []).map(r => r.id);
      // FIX-67 item 1: SYBUNT holds no LYBUNT person, so the report, the group page and the starter are one list.
      const grpN = grp && grp.total !== undefined ? Number(grp.total) : undefined;
      // LYBUNT-1: the Groups starter card, with the people it says it leaves out (they may not be asked), is the same list.
      // A card at 0 is hidden, so it is read as missing and not compared.
      const card = ((cards && cards.starters) || []).find(x => x.key === kind.toLowerCase());
      const cardN = card ? Number(card.count) + Number(card.leftOut) : undefined;
      agree(kind, [["the key", want.length], ["the report's header", rep.figures && rep.figures.people ? Number(rep.figures.people.value) : undefined],
        ["the report's rows", ids.length], ["the group page", grpN],
        ["the Groups starter and those it leaves out", cardN]]);
      const w = new Set(want), got = new Set(ids);
      const missing = want.filter(id => !got.has(id)), extra = ids.filter(id => !w.has(id));
      if (missing.length || extra.length) diffs.push(`${kind}: the report ${missing.length ? `leaves out ${missing.length} the key names (${missing.slice(0, 3).join(", ")})` : ""}${missing.length && extra.length ? " and " : ""}${extra.length ? `lists ${extra.length} the key does not (${extra.slice(0, 3).join(", ")})` : ""}`);
      const foot = (rep.rows || []).reduce((n, r) => n + cents(r.priorYearTotal), 0);
      if (rep.figures && rep.figures.atStake) agree(`${kind} money`, [["the report's header", cents(rep.figures.atStake.value)], ["the report's rows, added up", foot]], money);
    }
    // ATLAS-13 item 1 and 4: Atlas's answers are surfaces too. Its LYBUNT and lapsed counts are the key's, its
    // LYBUNT line names the report's fiscal years in words, and "How much did we raise in <year>?" is the key's
    // money for that calendar year to today. Its request rows are removed after, like the households check's.
    if (!skip.has("atlas") && !(org && org.agent_paused_at) && ly && ly.currentPeriod && ly.currentPeriod.from === key.fiscalYear.from) {
      const yr = String(key.asOf).slice(0, 4);
      const ASKS = ["How many LYBUNT donors?", "How many lapsed donors do we have?", `How much did we raise in ${yr}?`];
      const said = await Promise.all(ASKS.map(t => H.api("POST", "/atlas", token, { text: t }).then(r => r.body).catch(() => null)));
      const ids13 = said.map(b => b && b.request && b.request.id).filter(Boolean);
      if (ids13.length) {
        await q(`DELETE FROM atlas_actions WHERE org_id = $1 AND request_id = ANY($2)`, [orgId, ids13]);
        await q(`DELETE FROM voice_memos WHERE org_id = $1 AND id = ANY($2)`, [orgId, ids13]);
        await q(`DELETE FROM agent_instructions WHERE org_id = $1 AND persona = 'atlas' AND text = ANY($2) AND created_at >= $3`, [orgId, ASKS, new Date(t0 - 1000).toISOString()]);
      }
      const [lyL, lapL, totL] = said.map(answerLine);
      const countIn = l => { const m = /^(Nobody|[\d,]+) (?:person is|people are)?/.exec(String(l || "")); return !m ? undefined : m[1] === "Nobody" ? 0 : num(m[1]); };
      const lapHead16 = l => String(l || "").replace(/^Lapsed, the way the Fundraising page and Reports count it, is LYBUNT\. /, "");   // ATLAS-16 item 3
      for (const [w, l] of [["LYBUNT", lyL], ["lapsed", lapL && lapHead16(lapL)]]) if (l && countIn(l) === undefined) diffs.push(`Atlas, asked how many ${w} donors, gave no count: ${l}`);
      // Atlas reads Reports > LYBUNT, so its count is the report's, always (the brief's rule). Against the key it is worded
      // as the report's own line, so a gap the report has with the key (a logged defect, e.g. IMPORT-12-R1) is that one defect.
      agree(`LYBUNT, Atlas against Reports > LYBUNT${label ? ` (${label})` : ""}`, [["the report's rows", (ly.rows || []).length], ["Atlas, asked how many LYBUNT donors", countIn(lyL)]]);
      agree("LYBUNT", [["the key", key.lybunt.length], ["Atlas, asked how many LYBUNT donors", countIn(lyL)]]);
      // The registry's Lapsed (DEFINE-1: Atlas and Ask) leaves out anyone marked deceased; the Donors list's Lapsed filter,
      // compared above with the key, does not. That split predates ATLAS-13 and is in its report for the next brief.
      const dead13 = new Set((await q(`SELECT id FROM donors WHERE org_id = $1 AND deceased IS TRUE`, [orgId])).map(r => r.id));
      // ATLAS-16 item 3: "lapsed" is LYBUNT in the org's fiscal year (the Fundraising page's word), said as such, and the
      // rolling list is named after it as its own figure. Each count is checked against its own list.
      const lapLy = String(lapL || "").replace(/^Lapsed, the way the Fundraising page and Reports count it, is LYBUNT\. /, "");
      if (lapL && lapLy === String(lapL)) diffs.push(`lapsed: Atlas's answer does not say it is LYBUNT: ${lapL}`);
      agree("lapsed is LYBUNT", [["the report's rows", (ly.rows || []).length], ["Atlas, asked how many lapsed donors", countIn(lapLy)]]);
      const roll16 = /: ([\d,]+) (?:person has|people have) given nothing in the last 12 months/.exec(String(lapL || ""));
      agree("lapsed people (rolling 12 months)", [["the key, less anyone marked deceased (the registry's rule)", key.lapsed.filter(id => !dead13.has(id)).length], ["Atlas's named second figure", roll16 ? num(roll16[1]) : undefined]]);
      const fyName = `fiscal year ${String(ly.currentPeriod.from).slice(0, 4)}`;
      if (lyL && !String(lyL).includes(fyName)) diffs.push(`LYBUNT: Atlas's answer does not name its period ("${fyName}…"): ${lyL}`);
      const cy = key.between(`${yr}-01-01`, key.asOf);
      const none = /^Nothing was raised/.test(String(totL || "")), atlasCy = none ? null : MONEY_RE.exec(String(totL || ""));   // FIX-93: its next sentence names what it leaves out ("1 erased person's gifts ($40)"), which is not the total
      agree(`money raised in calendar year ${yr} to today${label ? ` (${label})` : ""}`, [["the key", cy.cents], ["Atlas, asked how much we raised in " + yr, atlasCy ? Math.round(num(atlasCy[1]) * 100) : none ? 0 : undefined]], money);
      if (totL && !new RegExp(`calendar year ${yr}`).test(totL)) diffs.push(`Atlas's ${yr} total does not say its period: ${totL}`);
    }
  }

  // ── TRUTH-3 · GIFT COUNT AGREES ─────────────────────────────────────────
  // The fleet (W-1107-Donors-21X): a $0 soft-credit row counted 7 in one
  // place and 6 in another, and By year said "1 gift" beside "no gifts yet".
  // A gift is counted when it is hard credit above $0 (the key's
  // giftCountById). For people with no imported total (whose gifts are all
  // on file), By year's counts add up to the key's, and no year says it has
  // gifts while saying "no gifts".
  if (!skip.has("giftCount") && key.giftCountById) {
    const imported = new Set(key.importedIds || []);
    const ids = Object.keys(key.giftCountById).filter(id => !imported.has(id)).slice(0, 25);
    const years = await Promise.all(ids.map(id => get(`/donors/${id}/by-year`).catch(() => null)));
    ids.forEach((id, i) => {
      const y = years[i];
      if (!y || !Array.isArray(y.years)) return;
      const n = y.years.reduce((t, r) => t + (Number(r.giftCount) || 0), 0) + (y.other || []).reduce((t, r) => t + (Number(r.giftCount) || 0), 0);
      agree(`gift count for ${id}`, [["the key (hard credit above $0)", key.giftCountById[id]], ["By year, added up", n]]);
      for (const r of y.years) if (Number(r.giftCount) > 0 && /^no gifts/.test(String(r.change || ""))) diffs.push(`gift count for ${id}: By year ${r.label} says ${r.giftCount} gift(s) and "${r.change}"${label ? ` (${label})` : ""}`);
    });
  }

  // ── TRUTH-4 · GIFTS, PEOPLE AND AT-RISK MONEY (tests/lib/truth4Pairs.js) ──
  if (!skip.has("truth4")) await require("./truth4Pairs").truth4Pairs({ orgId, get, q, agree, diffs, today: orgTime.orgToday(org || {}, new Date(testNow())) });

  // ── HOUSEHOLD-1 · a household's row on the Top 100 ──
  // A household holding a place on the Top 100: its Lifetime is each of its
  // people's hard credit added (the key), the household panel's Combined
  // giving, and its This year is its people's gifts in that span, the same as
  // Reports' top donors by household for the same days.
  if (!skip.has("households")) {
    const top = await get("/top100").catch(() => null);
    const hhRows = ((top && top.rows) || []).filter(r => r.kind === "household");
    if (hhRows.length) {
      const { isCreditType: credit } = require("../keys/truthKey");
      const live = new Map(kr.rows.people.filter(p => !p.deleted && !p.sample).map(p => [p.id, p]));
      const hard = kr.rows.gifts.filter(g => !credit(g.type) && !g.sample && live.has(g.person));
      const day = g => (g.date ? String(g.date).slice(0, 10) : "");
      const sum = (ids, from, to) => hard.filter(g => ids.includes(g.person) && (!from || (day(g) && day(g) >= from && day(g) <= to))).reduce((a, g) => a + g.cents, 0);
      for (const r of hhRows) {
        const ids = [...live.values()].filter(p => p.household === r.householdId).map(p => p.id);
        const { from, to } = r.thisYearSource.params;
        const [panel, rep] = await Promise.all([get(`/households/${r.householdId}`), get(`/reports/top-donors?scope=period&view=household&from=${from}&to=${to}&limit=500`)]);
        const repRow = ((rep && rep.rows) || []).find(x => x.id === r.householdId);
        if (!ids.some(id => live.get(id).imported)) agree(`${r.name} on the Top 100, Lifetime${label ? ` (${label})` : ""}`, [["the key (its people's gifts)", sum(ids)],
          ["the Top 100's household row", r.lifetimeCents], ["the household panel (combined)", panel && panel.combined_giving !== undefined ? cents(panel.combined_giving) : undefined]], money);
        agree(`${r.name} on the Top 100, ${from} to ${to}${label ? ` (${label})` : ""}`, [["the key (its people's gifts)", sum(ids, from, to)],
          ["the Top 100's household row", r.thisYearCents], ["Reports' top donors by household", repRow ? cents(repRow.total) : (sum(ids, from, to) ? undefined : 0)]], money);
      }
    }
  }

  // ── FLOWS-11 · refunds, households, splits, before Steward, deleted gifts (tests/lib/flows11Checks.js) ──
  if (!skipSet.has("flows11"))
    await require("./flows11Checks").flows11Checks({ orgId, get, q, agree, diffs, skip, today: orgTime.orgToday(org || {}, new Date(testNow())) });
  // ── FLOWS-14 · orphaned refunds, the average, asks, last gifts, thanks, portfolios (tests/lib/flows14Checks.js) ──
  if (!skipSet.has("flows14"))
    await require("./flows14Checks").flows14Checks({ orgId, get, q, agree, diffs, skip, named: !!onlySet, today: orgTime.orgToday(org || {}, new Date(testNow())) });

  // ── FLOWS-18 · everyone who has given is a donor (tests/lib/flows18Checks.js) ──
  if (!skipSet.has("flows18")) await require("./flows18Checks").flows18Checks({ orgId, get, q, agree, skip });
  // ── FLOWS-20 · a journey's four counts: list header = How it is going = its rows (tests/lib/flows20Checks.js) ──
  if (!skipSet.has("flows20")) await require("./flows20Checks").flows20Checks({ orgId, get, q, agree, skip });
  // ── LEDGER-3 · funds: Finance's two lines = Reports' Gifts by fund = their rows (tests/lib/ledger3Checks.js) ──
  if (!skipSet.has("funds")) await require("./ledger3Checks").ledger3Checks({ get, agree, skip });
  // ── DEFINE-1 · each registry population two surfaces count agrees; an ended campaign never reads a pace (tests/lib/define1Checks.js) ──
  if (!skipSet.has("define1")) await require("./define1Checks").define1Checks({ orgId, get, q, agree, diffs, skip });
  // ── NUMBERS-8 · a fund's card = its dialog; Gives through = the organisation's row (tests/lib/numbers8Checks.js) ──
  if (!skipSet.has("numbers8")) await require("./numbers8Checks").numbers8Checks({ orgId, get, q, agree, skip });
  // ── NUMBERS-9 · a fund's card = its dialog = Finance's Posted, and why gifts and transactions differ (tests/lib/numbers9Checks.js) ──
  if (!skipSet.has("numbers9")) await require("./numbers9Checks").numbers9Checks({ orgId, get, q, agree, skip });
  // ── NUMBERS-10 items 2 and 4 · one thank-you backlog and window; a draft names each gift; the Gift History header foots (tests/lib/numbers10ThanksChecks.js) ──
  // HOME-7: Home's thank-yous, year-end so far, retention and Major gifts against their reports (tests/lib/home7Checks.js)
  if (!skipSet.has("home7")) await require("./home7Checks").home7Checks({ orgId, get, q, agree, skip });
  if (!skipSet.has("numbers10thanks")) await require("./numbers10ThanksChecks").numbers10ThanksChecks({ orgId, get, q, agree, skip });
  // ── NUMBERS-10 item 1 · one fund total: card = dialog = Transactions = fund balances; covered fees said (tests/lib/numbers10FundChecks.js) ──
  if (!skipSet.has("numbers10fund")) await require("./numbers10FundChecks").numbers10FundChecks({ orgId, get, q, agree, skip });
  if (!skipSet.has("numbers10softevent")) await require("./numbers10SoftEventChecks").numbers10SoftEventChecks({ orgId, get, q, agree, skip });   // NUMBERS-10 items 3, 5
  // ── numbers11 F2 · NUMBERS-11 items 2 and 4: a move counts gifts and names each one; a pledge move names the open
  //    pledges; Room to give's usual gift is the profile's Average gift; the thank-you line and the rail name one gift
  //    (tests/lib/numbers11MoveChecks.js, Rufus's and Epsilon's shapes in real-shaped §N11B) ──
  if (!skipSet.has("numbers11moves")) await require("./numbers11MoveChecks").numbers11MoveChecks({ orgId, get, q, agree, skip });
  // ── numbers11 F3 · NUMBERS-11 item 3 · Finance's buckets foot to every gift on file; one donor count for Annual and Year over year (tests/lib/numbers11FinanceChecks.js) ──
  if (!skipSet.has("numbers11finance")) await require("./numbers11FinanceChecks").numbers11FinanceChecks({ orgId, get, q, agree, skip });
  // ── REPORTS-6 · the Board view = the board deck = its PDF = Your dashboard's tiles = the reports (tests/lib/reports6Checks.js) ──
  if (!skipSet.has("reports6")) await require("./reports6Checks").reports6Checks({ get, raw, agree, skip });
  // ── IMPORT-14 item 5 · Home's "N thank-yous ready" = its count = its drafts, each for a gift that has come in;
  //    a merge's "Lifetime giving is now" = the profile's (ctx.merge, tests/lib/import14Checks.js) ──
  // ── LEDGER-1 · the pipeline (Home, board, profile), Drift's heading, the Year-end card, draft text and paged lists (tests/lib/ledger1Checks.js) ──
  if (!skip.has("ledger1")) await require("./ledger1Checks").ledger1Checks({ orgId, get, q, agree, diffs, skip: skipSet, key, today: orgTime.orgToday(org || {}, new Date(testNow())) });
  // ── TRUST-3 item 2 · a count is the count of the list it opens: Thank-yous, Recent gifts, Ask the volunteers, owners, Gave this year (tests/lib/trust3Checks.js) ──
  if (!skip.has("trust3")) await require("./trust3Checks").trust3Checks({ orgId, get, q, agree, diffs, skip: skipSet, today: orgTime.orgToday(org || {}, new Date(testNow())) });
  // ── ORDER-3 item 5 · Billing says one band: the signed order = Billing = /ops → Pricing (tests/lib/order3Checks.js) ──
  if (!skip.has("billingPlan")) await require("./order3Checks").order3Checks({ orgId, get, q, agree, diffs, skip, opsGet: ctx.opsGet || null });
  // ── AGREE-1 item 2 · the Customer Agreement's table = pricing.js = Billing = /ops → Pricing = /ops Sales = an open order's page (tests/lib/agree1Checks.js) ──
  if (!skip.has("agreement")) await require("./agree1Checks").agree1Checks({ get, agree, diffs, opsGet: ctx.opsGet || null, dealId: ctx.dealId || null, orderToken: ctx.orderToken || null });
  if (!skipSet.has("import14")) await require("./import14Checks").import14Checks({ orgId, get, q, agree, diffs, skip: skipSet, merge: ctx.merge, today: orgTime.orgToday(org || {}, new Date(testNow())) });
  // ── NUMBERS-13 · the Transactions totals row, its rows and the month close; one recurring headline on five surfaces (tests/lib/numbers13Checks.js) ──
  if (!skip.has("numbers13")) await require("./numbers13Checks").numbers13Checks({ orgId, get, q, agree, diffs, skip: skipSet, today: orgTime.orgToday(org || {}, new Date(testNow())) });

  // ── FIX-66 · a gift counts only when confirmed, received and not undone: Overview = Monthly Breakdown, the
  //    Waiting to confirm line, Cash on hand and Unrestricted, each against a key by hand (tests/lib/fix66Checks.js) ──
  if (!skip.has("fix66")) await require("./fix66Checks").fix66Checks({ orgId, get, q, agree, skip: skipSet, today: orgTime.orgToday(org || {}, new Date(testNow())) });

  // ── SCOPE-1 · Transactions (All years, Gifts) = Posted; the funds' Waiting = the bucket, and its ages; Home's yours = Mine (tests/lib/scope1Checks.js) ──
  if (!skip.has("scope1")) await require("./scope1Checks").scope1Checks({ orgId, get, q, agree, skip });

  // ── YEAREND-1 · a year-end statement = the gift rows for its calendar year (tests/lib/yearend1Agree.js) ──
  if (!skip.has("statements")) await require("./yearend1Agree").yearend1Agree({ orgId, get, q, agree, diffs, skip });
  await require("./honest16Agree").honest16Agree({ orgId, get, q, agree, diffs, skip });   // HONEST-16: memberships and the statements' one sum

  // TRUTH-1: a disagreement logged in docs/defects.md (tests/lib/knownDefects.js),
  // at exactly the value its defect predicts, is still found and still printed,
  // every run, as KNOWN; anything else fails.
  for (const k of known) console.log(`        ${k}${label ? ` (${label})` : ""}`);
  const split = { fresh: diffs };
  const out = { ok: diffs.length === 0, diffs, known, facts, ms: testNow() - t0 };
  if (!out.ok && !ctx.soft) {
    const e = new Error(`surfaces disagree${label ? ` (${label})` : ""} in ${orgId}:\n  - ${split.fresh.join("\n  - ")}`);
    e.diffs = split.fresh; e.facts = facts;
    throw e;
  }
  return out;
}

// The whole check, once. It takes up to 45 seconds, reads today's date at its start and asks some screens at its end, so a run
// over midnight compared two days ("the key says 68 days, the header says 69 days": import4-layers and real-shaped, 29 Dec).
// When the day changed while it was reading AND it found something, it is read again, once, all on the new day. A real
// disagreement is still there the second time, and fails as before.
async function assertSurfacesAgree(orgId, ctx = {}) {
  const [org] = await (ctx.q || H.q)(`SELECT timezone FROM orgs WHERE id = $1`, [orgId]);
  const days = () => [orgTime.orgToday(org || {}, new Date(testNow())), civilDay(testNow(), "UTC")].join();
  const began = days();
  const out = await readOnce(orgId, ctx).catch(e => { if (e.diffs && days() !== began) return null; throw e; });
  if (out && (out.ok || days() === began)) return out;
  console.log(`        the day changed while the surfaces were read (${orgId}); reading them once more`);
  return readOnce(orgId, ctx);
}

module.exports = { doorKeyCents, assertSurfacesAgree };
