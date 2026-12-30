// NUMBERS-1 · EVERY NUMBER ADDS UP, AFTER EVERY CHANGE.
// guards: INV-2 (docs/INVARIANTS.md)
// battery: parts NUMBERS1_PART=1,2
//
// Jonathan added a $25,000 gift to Margaret Chen (21 Oct): Average stayed at
// "$14,423.08 of 13 gifts", Largest at $15,000, and the gift counted toward
// GivingTuesday 2026, which had not started. This suite proves the numbers
// three ways:
//   §1 the checker passes on every org this suite made, read again at the end;
//   §2 Margaret's case: a $25,000 gift moves Average (over 14) and Largest on
//      the ONE read the header draws from, and a gift dated before a campaign
//      starts is refused it and never counts toward it;
//   §3 hundreds of random sequences of the things people do to gifts (add,
//      edit amount, edit date, move campaign, refund, delete, Undo, split,
//      soft credit, merge two donors, import a file, a voice gift card's Yes),
//      each in a fresh small org, with scripts/ci/check-numbers.js run after every
//      step. A failure prints the shortest sequence that still breaks a rule.
//
// It boots server.js IN-PROCESS (like voice1-tell-steward) so the voice card
// is real, read by a stand-in model on a local port, and so the checker reads
// the Fundraising roll-up through the function that draws it.
//   NUMBERS1_SEQUENCES (default 500) · NUMBERS1_SEED (default: the time)
const http = require("http");
const bcrypt = require("bcryptjs");

const PORT = Number(process.env.MATRIX_PORT || 5699);
const MOCK = Number(process.env.CALENDAR_MOCK_PORT || 5618);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_dummy_local";
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || "http://localhost:5602";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
process.env.ANTHROPIC_API_KEY = "sk-ant-numbers1-standin";
process.env.ANTHROPIC_BASE_URL = `http://localhost:${MOCK}`;

const { ok, summary, login, api, q, closeDb, civilToday, civilPlusDays } = require("./helpers");

// CI-SPEED-2: in two parts, half the sequences each from a seed of its own, 500 a build as before. The fixed cases go with the first.
const PART = process.env.NUMBERS1_PART || "";
const SEQUENCES = Number(process.env.NUMBERS1_SEQUENCES || 500) / (PART ? 2 : 1);
const SEED = Number(process.env.NUMBERS1_SEED || require("crypto").randomInt(1, 1e9));
const PREFIX = "org_n1_";
const sys = "'system:test','test'";

// ── the stand-in model: a voice memo's one gift card ─────────────────────
const queued = [];
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const send = (code, j) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
    if (req.url.startsWith("/v1/messages") && body.includes('"memo_actions"')) {
      return send(200, { id: "msg_standin", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "tool_use",
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "tool_use", id: "tu_1", name: "memo_actions", input: queued.shift() || read({}) }] });
    }
    if (req.url.startsWith("/v1/messages")) return send(200, { id: "msg_x", type: "message", role: "assistant", model: "claude-opus-5", stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "" }] });
    send(404, {});
  });
});
const read = o => ({ how: "", when: "", summary: "", people: [], follow_ups: [], interests: [], email: { subject: "", body: "" },
  money: [], contact: [], sensitive: [], ...o });

// ── a seeded random source, so a failure can be replayed ─────────────────
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

async function wipe(like) {
  const tables = await q(`SELECT DISTINCT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'orgs'`);
  for (let pass = 0; pass < 3; pass++) for (const t of tables) await q(`DELETE FROM ${t.table_name} WHERE org_id LIKE $1`, [like]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id LIKE $1`, [like]).catch(() => {});
}

// ── one small org: five people (two a household), three funds, four campaigns ──
const PW = bcrypt.hashSync("loadtest1234", 4);
let orgSeq = 0;
async function makeOrg(today) {
  const n = ++orgSeq, org = `${PREFIX}${SEED}_${n}`, email = `n1-${SEED}-${n}@example.org`;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled,stripe_account_id,stripe_connected)
           VALUES ($1,$2,$3,1,'active','team','America/New_York',NOW(),false,$4,true)`, [org, `Numbers ${n}`, `n1-${SEED}-${n}`, `acct_${org}`]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [`u_${org}`, org, email, PW]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($2,$1,'General Operating',false),($3,$1,'Arena Fund',true),($4,$1,'Scholarships',false)`,
    [org, `f_${org}_a`, `f_${org}_b`, `f_${org}_c`]);
  await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'The Hales',${sys})`, [`h_${org}`, org]);
  const people = ["Margaret Hale", "Tom Hale", "Ruth Okafor", "Sam Lee", "Pat Ng"];
  for (const [i, name] of people.entries())
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,$5,${sys})`,
      [`d_${org}_${i}`, org, name, `p${i}-${org}@example.org`, i < 2 ? `h_${org}` : null]);
  // Past, running, starting next month (the GivingTuesday case), and one with no dates.
  const C = [["spring", -220, -120], ["fall", -60, 30], ["gt", 27, 48], ["open", null, null]];
  for (const [k, s, e] of C)
    await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date,parent_goal_id) VALUES ($1,$2,$3,'appeal','active',$4,$5::date,$6::date,$7)`,
      [`c_${org}_${k}`, org, `Campaign ${k}`, 10000, s == null ? null : civilPlusDays(s), e == null ? null : civilPlusDays(e), k === "fall" ? `c_${org}_open` : null]);
  const tok = await login(email);
  // Four gifts to start from, through the one gift path, so every kind of
  // step has something to act on.
  for (const [i, days, cid] of [[0, -150, "spring"], [1, -20, "fall"], [2, -300, null], [3, -5, "open"]])
    await api("POST", `/donors/d_${org}_${i}/gifts`, tok, { amount: 100 * (i + 1) + 0.5, date: civilPlusDays(days), campaignId: cid ? `c_${org}_${cid}` : undefined });
  return { org, tok, today, undo: [] };
}

const NUM = require("../server/numbers/screenTotals");
const { checkOrg } = require("../scripts/ci/check-numbers");
const stripeLib = require("stripe");
async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
  const r = await fetch(process.env.BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}

// ── the things people do to gifts. Each draws its choices from its own seed,
// so a shorter sequence replays the same choices against whatever is there. ──
// NUMBERS-2: "importTotal" brings a person with a total from an old system and no gifts.
// FIX-49: "coverFee" marks a gift as one where the donor covered the fee (the
// gift stays the full amount everywhere but Finance), "creditRow" records a
// matching gift credit, which is never money in Lifetime, a campaign or an average.
// FIX-51: "goQuiet" moves every gift of one person to 9 to 15 months ago,
// through the edit route, so they are Lapsing or Lapsed (the one quiet rule).
// IMPORT-4: "undated" records a gift the file gave no date for (through
// recordGift, as the spreadsheet import does); "dateUndated" gives one a day
// through the profile's Set date (PUT /gifts/:id).
const KINDS = ["add", "add", "editAmount", "editDate", "moveCampaign", "refund", "delete", "undo", "split", "softCredit", "merge", "import", "voice", "importTotal", "coverFee", "creditRow", "goQuiet", "undated", "dateUndated"];

async function live(o) {
  const donors = (await q(`SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY id`, [o.org])).map(r => r.id);
  const gifts = await q(`SELECT id, donor_id, amount::text AS amount, date, campaign_id, fund_id, stripe_payment_id FROM gifts WHERE org_id=$1 ORDER BY created_at, amount, date, id`, [o.org]);   // FIX-61: never by id alone (ids are random, so a printed seed picked other gifts on its replay)
  return { donors, gifts };
}
const money = r => (int(r, 1, 5000) * 100 + pick(r, [0, 0, 25, 50, 99])) / 100;
// Half the time a date inside a campaign that is running or ran, half anywhere in the last 400 days.
const dateIn = (r, o) => r() < 0.5 ? civilPlusDays(pick(r, [int(r, -220, -120), int(r, -60, 0), -int(r, 0, 400)])) : civilPlusDays(-int(r, 0, 400));
const campaignOf = (r, o) => pick(r, [null, `c_${o.org}_spring`, `c_${o.org}_fall`, `c_${o.org}_gt`, `c_${o.org}_open`]);
async function windowOk(o, cid, date) {
  if (!cid) return true;
  const [c] = await q(`SELECT name, start_date, end_date FROM campaigns WHERE id=$1`, [cid]);
  return !NUM.campaignWindowRefusal(c, date);
}

// A gift that matches one the person already has, same amount and day, is asked about, never refused
// (giftAsks.js), and a random split into two even halves makes one: $200.50 into $100.25 twice (seed
// 445873520, sequence 60). The question has to be true, and "Save as a second gift" has to save it.
async function typeGift(o, donor, body) {
  const path = `/donors/${donor}/gifts`, res = await api("POST", path, o.tok, body);
  if (!(await askedTruly(o, donor, body, res))) return res;
  return api("POST", path, o.tok, { ...body, secondGift: true });
}
// True when the answer is that question, and the copy it names is really there. A question about nothing throws.
async function askedTruly(o, donor, body, res) {
  if (res.status !== 409 || !res.body || res.body.same !== "exact") return false;
  const [on] = await q(`SELECT g.id FROM gifts g JOIN donors d ON d.id=g.donor_id JOIN donors p ON p.id=$3 AND p.org_id=g.org_id
    WHERE g.id=$1 AND g.org_id=$2 AND (d.id=p.id OR LOWER(TRIM(d.name))=LOWER(TRIM(p.name))) AND g.refund_of IS NULL AND ROUND(g.amount*100)=$4 AND LEFT(g.date,10)=$5`,
    [res.body.giftId, o.org, donor, Math.round(body.amount * 100), body.date]);
  if (!on) throw new Error(`asked about a copy that isn't there: ${JSON.stringify(res.body).slice(0, 200)}`);
  return true;
}

async function step(o, s) {
  const r = rng(s.seed);
  const { donors, gifts } = await live(o);
  const g = gifts.length ? pick(r, gifts) : null;
  const expect = (res, okStatus, what) => { if (!okStatus.includes(res.status)) throw new Error(`${what} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`); return res; };
  switch (s.kind) {
    case "add": {
      const donor = pick(r, donors), date = dateIn(r, o), campaignId = campaignOf(r, o), amount = money(r);
      // #661: adding a gift asks the same far-outside question the edit does (409 far_outside).
      // This suite checks the sums, not the ask: answer it, as editAmount does.
      const res = await typeGift(o, donor, { amount, date, campaignId: campaignId || undefined, fund_id: pick(r, [`f_${o.org}_a`, `f_${o.org}_b`, ""]), confirmFarOutside: true });
      // A campaign the gift's date is outside is refused it, with the sentence.
      const want = (await windowOk(o, campaignId, date)) ? 201 : 400;
      if (res.status !== want) throw new Error(`add ${amount} on ${date} to ${campaignId} answered ${res.status}, expected ${want}`);
      return `add $${amount} to ${donor.slice(-1)} dated ${date}${campaignId ? ` for ${campaignId.split("_").pop()}` : ""}${want === 400 ? " (refused: outside the campaign's dates)" : ""}`;
    }
    case "undated": {
      // Half the time someone with an imported total, the case where an
      // undated gift could wrongly fall "inside" the old system's period.
      const imported = (await q(`SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND imported_total IS NOT NULL ORDER BY id`, [o.org])).map(x => x.id);
      const donor = imported.length && r() < 0.5 ? pick(r, imported) : pick(r, donors), campaignId = pick(r, [null, null, `c_${o.org}_spring`, `c_${o.org}_gt`, `c_${o.org}_open`]), amount = money(r);
      const recordGift = require("../server.js").locals.recordGift;
      await recordGift({ orgId: o.org, donorId: donor, amount, date: null, undated: true, history: true, alreadyThanked: true, post: false,
                         campaignId: campaignId || null, type: "cash", paymentMethod: "Check", actorId: "system:test", actorName: "test", timeline: false });
      await require("../server/effects/afterChange").afterChange(o.org, [donor], { door: "test", history: true });
      return `undated gift $${amount} to ${donor.slice(-1)}${campaignId ? ` for ${campaignId.split("_").pop()}` : ""}`;
    }
    case "dateUndated": {
      const u = gifts.filter(x => !x.date);
      if (!u.length) return "set date: no undated gift";
      const pickG = pick(r, u), date = dateIn(r, o);
      const res = await api("PUT", `/gifts/${pickG.id}`, o.tok, { date });
      // A campaign the new day is outside refuses it, like any date edit with a campaign.
      expect(res, [200, 400], "set date");
      return `set date of ${pickG.id} to ${date}${res.status === 400 ? " (refused)" : ""}`;
    }
    case "coverFee": {
      if (!g || Number(g.amount) < 1) return "cover fee: no gift";
      const fee = Math.min(Number(g.amount) - 0.01, Math.round(Number(g.amount) * 2.9 + 30) / 100);
      await q(`UPDATE gifts SET cover_fee_amount=$1, processor_fee_amount=$1 WHERE id=$2 AND org_id=$3`, [fee.toFixed(2), g.id, o.org]);
      return `the donor covered $${fee.toFixed(2)} of fee on ${g.id}`;
    }
    case "creditRow": {
      const donor = pick(r, donors), date = dateIn(r, o), campaignId = campaignOf(r, o), amount = money(r);
      const res = await typeGift(o, donor, { amount, date, type: "matching gift credit", campaignId: campaignId || undefined, confirmFarOutside: true });
      expect(res, [201, 400], "credit row");
      return `matching gift credit $${amount} to ${donor.slice(-1)} dated ${date}${res.status === 400 ? " (refused)" : ""}`;
    }
    case "editAmount": {
      if (!g || Number(g.amount) <= 0) return "edit amount: no gift";
      const amount = money(r);
      // SIGNAL-1: a random amount can be far outside the org's pattern, which the edit now asks
      // about (409 far_outside, PR #662). This suite checks the sums, not the ask: answer it.
      expect(await api("PUT", `/gifts/${g.id}`, o.tok, { amount, confirmFarOutside: true }), [200], "edit amount");
      return `edit ${g.id} amount to $${amount}`;
    }
    case "editDate": {
      if (!g) return "edit date: no gift";
      const date = dateIn(r, o);
      expect(await api("PUT", `/gifts/${g.id}`, o.tok, { date }), [200], "edit date");
      return `edit ${g.id} date to ${date}`;
    }
    case "goQuiet": {
      if (!g) return "go quiet: no gift";
      const mine = gifts.filter(x => x.donor_id === g.donor_id);
      const back = int(r, 275, 460);
      for (const x of mine) {
        const res = await api("PUT", `/gifts/${x.id}`, o.tok, { date: civilPlusDays(-back - int(r, 0, 20)) });
        expect(res, [200, 400], "go quiet");   // 400: a campaign's dates refuse the move
      }
      return `${g.donor_id.slice(-1)}'s ${mine.length} gift${mine.length === 1 ? "" : "s"} moved to about ${back} days ago`;
    }
    case "moveCampaign": {
      if (!g) return "move campaign: no gift";
      const cid = campaignOf(r, o);
      const res = await api("PUT", `/gifts/${g.id}`, o.tok, { campaignId: cid || "" });
      const want = (await windowOk(o, cid, g.date)) ? 200 : 400;
      if (res.status !== want) throw new Error(`move ${g.id} to ${cid} answered ${res.status}, expected ${want}`);
      return `move ${g.id} to ${cid ? cid.split("_").pop() : "no campaign"}${want === 400 ? " (refused)" : ""}`;
    }
    case "refund": {
      if (!g || Number(g.amount) <= 0) return "refund: no gift";
      const pi = g.stripe_payment_id || `pi_${g.id}`;
      if (!g.stripe_payment_id) await q(`UPDATE gifts SET stripe_payment_id=$1 WHERE id=$2`, [pi, g.id]);   // it was paid online
      const cents = Math.round(Number(g.amount) * 100), full = r() < 0.5, back = full ? cents : int(r, 1, Math.max(1, cents - 1));
      const st = await fire({ id: `evt_${g.id}_${s.seed}`, type: "charge.refunded", account: `acct_${o.org}`,
        data: { object: { id: `ch_${g.id}`, payment_intent: pi, amount: cents, amount_refunded: back } } });
      if (st !== 200) throw new Error(`refund webhook answered ${st}`);
      return `refund ${full ? "all" : `$${back / 100} of`} ${g.id}`;
    }
    case "delete": {
      if (!g) return "delete: no gift";
      expect(await api("DELETE", `/gifts/${g.id}`, o.tok), [200], "delete");
      return `delete ${g.id}`;
    }
    case "undo": {
      const u = o.undo.pop();
      if (!u) return "undo: nothing to undo";
      expect(await api("POST", u.path, o.tok, {}), [200, 201], "undo");
      return `undo ${u.what}`;
    }
    case "split": {
      if (!g || Number(g.amount) < 0.02) return "split: no gift";
      const cents = Math.round(Number(g.amount) * 100), part = int(r, 1, cents - 1);
      expect(await api("PUT", `/gifts/${g.id}`, o.tok, { amount: part / 100 }), [200], "split (edit)");
      const res = await typeGift(o, g.donor_id, { amount: (cents - part) / 100, date: g.date, campaignId: g.campaign_id || undefined, fund_id: pick(r, [`f_${o.org}_c`, g.fund_id || ""]), confirmFarOutside: true });
      expect(res, [201, 400], "split (add)");
      return `split ${g.id} into $${part / 100} and $${(cents - part) / 100}`;
    }
    case "softCredit": {
      if (!g || Number(g.amount) <= 0) return "soft credit: no gift";
      const other = pick(r, donors.filter(d => d !== g.donor_id));
      if (!other) return "soft credit: nobody else";
      expect(await api("PUT", `/gifts/${g.id}/extras`, o.tok, { softCredits: [{ donorId: other, pct: pick(r, [25, 50, 100]), role: "household" }] }), [200], "soft credit");
      return `soft credit ${g.id} to ${other.slice(-1)}`;
    }
    case "merge": {
      if (donors.length < 3) return "merge: too few people";
      const kept = pick(r, donors), merged = pick(r, donors.filter(d => d !== kept));
      const res = await api("POST", `/data-health/merge`, o.tok, { keptId: kept, mergedId: merged });
      if (res.status === 409) return `merge ${merged.slice(-1)} into ${kept.slice(-1)} (refused: ${res.body && res.body.sentence})`;
      expect(res, [200, 201], "merge");
      o.undo.push({ path: `/data-health/merges/${res.body.mergeId}/undo`, what: `the merge of ${merged.slice(-1)} into ${kept.slice(-1)}` });
      return `merge ${merged.slice(-1)} into ${kept.slice(-1)}`;
    }
    case "import": {
      const rows = Array.from({ length: int(r, 1, 3) }, () => ({ donorId: pick(r, donors), amount: money(r), date: dateIn(r, o) }));
      const res = expect(await api("POST", `/gifts/import-history`, o.tok, { gifts: rows, importId: `imp_${o.org}_${s.seed}` }), [200, 201], "import");
      return `import ${rows.length} gift(s) (${res.body.inserted} old, ${res.body.recentQueued || 0} recent)`;
    }
    case "importTotal": {
      const total = money(r), last = civilPlusDays(-int(r, 30, 500)), k = Math.floor(r() * 1e9);
      const res = expect(await api("POST", `/donors/import`, o.tok, { sourceName: "old-system.csv",
        donors: [{ name: `Imported ${k}`, email: `imp-${k}-${o.org}@example.org`, total, gifts: int(r, 1, 30), lastGift: last, lastAmount: Math.min(total, 50) }] }), [200], "import a total");
      return `import a person with $${total} through ${last} (${res.body.created} created)`;
    }
    case "voice": {
      const donor = pick(r, donors), dollars = int(r, 5, 900);
      const text = `Quick note: ${donor.slice(-1)} gave $${dollars} today, so kind.`;
      queued.push(read({ summary: "A gift.", money: [{ kind: "gift", fund_words: "", quote: `gave $${dollars} today` }] }));
      const m = expect(await api("POST", `/voice/memos`, o.tok, { text, donorId: donor }), [201], "voice memo");
      const card = ((m.body.memo || {}).waiting || []).find(c => c.kind === "money");
      if (!card) throw new Error(`the memo made no gift card: ${JSON.stringify(m.body.memo && m.body.memo.waiting)}`);
      // The same person can already have a gift of that amount today (seed 749899612, sequence 220: $68 twice). The card asks
      // the same question, and "Record it anyway" (confirmOnFile) has to save it.
      const yes = body => api("POST", `/voice/memos/${m.body.memo.id}/cards/${card.id}/yes`, o.tok, body);
      let said = await yes({});
      if (await askedTruly(o, donor, { amount: dollars, date: civilPlusDays(0) }, said)) said = await yes({ confirmOnFile: true });
      expect(said, [200], "voice yes");
      return `voice card Yes: $${dollars} from ${donor.slice(-1)}`;
    }
  }
  throw new Error(`unknown step ${s.kind}`);
}

// Run a sequence in a fresh org; return the first broken rule, or null.
async function runSequence(seq, today, log) {
  const o = await makeOrg(today);
  for (const [i, s] of seq.entries()) {
    let did;
    try { did = await step(o, s); }
    catch (e) { return { at: i, error: e.message }; }
    if (log) log.push(did);
    // STATUS-1: what a step leaves behind the screen (an import's recent
    // gifts, the after-change step that writes each person's rhythm) is done
    // before the checker reads, or it reads the tags and the rhythm a moment
    // apart and calls a half-written answer a disagreement (IDS-1's seed
    // 407634524, sequence 66).
    await require("./helpers").importWorkSettled(o.org);
    await require("./lib/drainQueue").drainQueue(q, { orgId: o.org });
    const res = await checkOrg(o.org, { screens: NUM.screens });
    if (res.problems.length) return { at: i, problems: res.problems };
  }
  return null;
}

// The shortest sequence that still breaks: drop steps while it still fails.
async function shrink(seq, today) {
  let cur = seq;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < cur.length; i++) {
      const shorter = cur.slice(0, i).concat(cur.slice(i + 1));
      if (shorter.length && await runSequence(shorter, today)) { cur = shorter; changed = true; break; }
    }
  }
  const log = [];
  const why = await runSequence(cur, today, log);
  return { seq: cur, log, why };
}

(async () => {
  console.log(`numbers1-foot (NUMBERS-1) · seed ${SEED} · ${SEQUENCES} sequences`);
  await new Promise(res => mock.listen(MOCK, res));
  require("../server.js");
  await require("./helpers").untilReady();   // FIX-57: the server says when boot is done
  await wipe(`${PREFIX}%`);
  const today = civilToday();

  // §1 runs LAST (below): it checks the orgs this suite made, so it waits until they exist.

  // ── §2 Margaret's gift ─────────────────────────────────────────────────
  if (PART !== "2") {
  console.log("\n§2 a $25,000 gift to Margaret, and GivingTuesday");
  {
    const m = { org: "org_n1m_" + SEED, today };
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled)
             VALUES ($1,'Numbers Margaret',$2,1,'active','team','America/New_York',NOW(),false)`, [m.org, `n1m-${SEED}`]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [`u_${m.org}`, m.org, `n1m-${SEED}@example.org`, PW]);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name) VALUES ($1,$2,'Margaret Chen','mc-${SEED}@example.org','active','["donor"]'::jsonb,${sys})`, [`d_${m.org}`, m.org]);
    // Her thirteen gifts: $187,500 (the demo's numbers).
    const amounts = [15000, 15000, 10000, ...Array(10).fill(14750)];
    for (const [i, a] of amounts.entries())
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'check',${sys})`,
        [`g_${m.org}_${i}`, m.org, `d_${m.org}`, a, civilPlusDays(-(60 + i * 200))]);
    await q(require("../server/donors/donorSummary").DONOR_SUMMARY_UPDATE(), [m.org]);
    await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date) VALUES ($1,$2,'GivingTuesday','appeal','draft',20000,$3::date,$4::date)`,
      [`c_${m.org}`, m.org, civilPlusDays(27), civilPlusDays(48)]);
    m.tok = await login(`n1m-${SEED}@example.org`);
    const before = (await api("GET", `/donors/d_${m.org}`, m.tok)).body.figures || {};
    ok("§2 before: Average is $14,423.08 of 13 gifts", before.average && before.average.value === 14423.08 && before.average.count === 13, before.average);
    const add = await api("POST", `/donors/d_${m.org}/gifts`, m.tok, { amount: 25000, date: today, type: "cash" });
    ok("§2 the $25,000 gift is recorded", add.status === 201, add.status);
    // The header draws all seven tiles from this one read (ProfileHeaderFigures).
    const after = (await api("GET", `/donors/d_${m.org}`, m.tok)).body.figures || {};
    ok("§2 the same read says Lifetime $212,500", after.lifetime && after.lifetime.value === 212500, after.lifetime);
    ok("§2 ...and Average $15,178.57 over 14 gifts", after.average && after.average.value === 15178.57 && after.average.count === 14, after.average);
    ok("§2 ...and Largest $25,000", after.largest && after.largest.value === 25000, after.largest);
    const gt = await api("POST", `/donors/d_${m.org}/gifts`, m.tok, { amount: 500, date: today, campaignId: `c_${m.org}` });
    ok("§2 a gift dated before GivingTuesday starts is refused it, with the dates", gt.status === 400 && /GivingTuesday runs .* and this gift is dated/.test(gt.body.error || ""), gt.body);
    // A gift already on the campaign from before (the prod case) counts toward nothing.
    await q(`UPDATE gifts SET campaign_id=$1, campaign='GivingTuesday' WHERE org_id=$2 AND amount=25000`, [`c_${m.org}`, m.org]);
    const fr = await api("GET", "/fundraising/campaigns", m.tok);
    const row = (fr.body || []).find(c => c.id === `c_${m.org}`) || {};
    ok("§2 GivingTuesday's raised stays $0 with a gift dated before it on it", fr.status === 200 && row.raised === 0 && row.donorCount === 0, row);
    const drawer = await require("../server/figures").figureValue(m.org, { key: "goal-raised", params: { campaign: `c_${m.org}` } }, {});
    ok("§2 ...and its drawer opens no gift", (drawer.cents || 0) === 0 && !drawer.totalRows, drawer);
    const chk = await checkOrg(m.org, { screens: NUM.screens });
    ok("§2 the checker agrees, and counts the one gift attributed outside the dates", chk.problems.length === 0 && chk.giftsOutsideCampaignDates === 1, chk);
    // The guard can fail: a stored count that disagrees is caught.
    await q(`UPDATE donors SET gift_count = gift_count + 1 WHERE id=$1`, [`d_${m.org}`]);
    const planted = await checkOrg(m.org, { screens: NUM.screens });
    ok("§2 a planted wrong gift count is caught (the checker can fail)", planted.problems.some(p => p.rule === "donor-stored"), planted.problems.map(p => p.rule));
    await wipe(m.org);
  }

  // ── §3a the fixed cases: sequences a seed once broke, replayed every run ─
  // NUMBERS-4: seed 695574508, sequence 146: a person imported with $552
  // through 2026-02-24, then a matching gift credit dated 2025-12-15 on them.
  // A credit row is not a gift, so their first gift is still 2026-02-24
  // (shared/numbers/firstGift.js); the checker's key counted the credit.
  const sequenceOf = (seed, n) => {
    const t = rng(seed);
    let seq = null;
    for (let i = 0; i <= n; i++) seq = Array.from({ length: int(t, 1, 7) }, () => ({ kind: pick(t, KINDS), seed: Math.floor(t() * 1e9) }));
    return seq;
  };
  // STATUS-1: seed 407634524, sequence 66 failed IDS-1's battery once (a lapse
  // disagreement, the run crossing midnight UTC). Replayed at 02:11 UTC and
  // pinned at 00:00:30 UTC (database shifted) it was green both times; its
  // steps leave work behind the screen (the import, the after-change step), and
  // the checker could read the tags and the rhythm a moment apart. Every step
  // now waits for that work before the checker reads.
  for (const [seed, n, what] of [[695574508, 146, "a matching gift credit dated before an imported first gift"],
    [407634524, 66, "an undated gift, then a person gone quiet, read after midnight UTC"],
    [803447600, 18, "two gifts of one day, one refunded in full, then the other deleted (FIX-61)"],
    [559900493, 305, "a gift split in two, then one part raised far above the other, so it waits to be confirmed (FIX-66)"],
    [445873520, 60, "a gift split into two even halves, so the second is asked about and saved as a second gift"]]) {
    const log = [];
    const why = await runSequence(sequenceOf(seed, n), today, log);
    ok(`§3a seed ${seed} sequence ${n} (${what}) keeps every rule`, !why, { steps: log, why });
  }
  // 16 Dec 2026, seed 803447600 sequence 18 ("delete answered 500"): two gifts of one day share one thank-you draft. A
  // card refund in full takes the second gift off file, and its id stayed in the draft's list; deleting the first gift
  // then moved the draft to a gift that wasn't there. With a third gift that day the draft moves to that one.
  for (const n of [2, 3]) {
    const o = await makeOrg(today), donor = `d_${o.org}_4`, ids = [];
    const draft = async () => (await q(`SELECT gift_id, also_gift_ids FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [o.org, donor]))[0] || null;
    for (let i = 0; i < n; i++) {
      const res = await api("POST", `/donors/${donor}/gifts`, o.tok, { amount: 40 + i, date: today });
      ids.push((res.body.gift || res.body).id);
      await require("./lib/drainQueue").drainQueue(q, { orgId: o.org });
      for (let t = 0; t < 100; t++) { const d = await draft(); if (d && 1 + d.also_gift_ids.length === i + 1) break; await new Promise(r => setTimeout(r, 50)); }
    }
    const before = await draft();
    await q(`UPDATE gifts SET stripe_payment_id=$1 WHERE id=$2`, [`pi_${ids[1]}`, ids[1]]);
    const st = await fire({ id: `evt_day_${ids[1]}`, type: "charge.refunded", account: `acct_${o.org}`,
      data: { object: { id: `ch_${ids[1]}`, payment_intent: `pi_${ids[1]}`, amount: 4100, amount_refunded: 4100 } } });
    const left = (await q(`SELECT id FROM gifts WHERE id = ANY($1::text[])`, [ids])).length;
    const del = await api("DELETE", `/gifts/${ids[0]}`, o.tok), after = await draft();
    ok(`§3a ${n} gifts in one day, the second refunded in full: the first can still be deleted, and the draft ${n === 2 ? "goes with it" : "thanks for the third"}`,
      before && before.gift_id === ids[0] && before.also_gift_ids.length === n - 1 && st === 200 && left === n - 1 && del.status === 200
        && (n === 2 ? !after : after && after.gift_id === ids[2] && !after.also_gift_ids.length), { before, st, left, del: del.status, after });
  }
  // FIX-61: seed 803447600, sequence 18 answered a delete with a 500 (CI run 49908507084). Two gifts of one day
  // share one thank-you draft; Stripe's full refund removed the second gift and left its id on the draft; deleting
  // the first then moved the draft to a gift that was gone. Which gift a seed picked hung on random ids, so the
  // case is also written out here. Red before #785: the delete answers 500. Still red after it: the refunded gift's id
  // stays on the draft, and a full refund of the draft's own gift takes the other gift's thank-you with it.
  {
    const o = await makeOrg(today), donor = `d_${o.org}_4`, day = civilPlusDays(-40);
    const add = async amount => (await api("POST", `/donors/${donor}/gifts`, o.tok, { amount, date: day, confirmFarOutside: true })).body;
    const idOf = b => (b.gift && b.gift.id) || b.id;
    const first = idOf(await add(100.24)), second = idOf(await add(200.26)), third = idOf(await add(50));
    const draft = async () => (await q(`SELECT gift_id, also_gift_ids FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND skipped_at IS NULL`, [o.org, donor]));
    const [shared] = await draft();
    ok("§3a three gifts of one day share one thank-you draft", shared && shared.gift_id === first && shared.also_gift_ids.length === 2, shared);
    const refundAll = async (id, cents) => { await q(`UPDATE gifts SET stripe_payment_id=$1 WHERE id=$2`, [`pi_${id}`, id]);
      return fire({ id: `evt_${id}`, type: "charge.refunded", account: `acct_${o.org}`, data: { object: { id: `ch_${id}`, payment_intent: `pi_${id}`, amount: cents, amount_refunded: cents } } }); };
    ok("§3a Stripe refunds the second in full", (await refundAll(second, 20026)) === 200);
    ok("§3a ...and the draft no longer names it", !JSON.stringify(await draft()).includes(second), await draft());
    const del = await api("DELETE", `/gifts/${first}`, o.tok);
    ok("§3a deleting the first gift answers 200, never a 500", del.status === 200, del);
    const [left] = await draft();
    ok("§3a ...and the draft stays for the day's third gift", left && left.gift_id === third && !left.also_gift_ids.length, left);
    // A draft written before this fix still names a gift that is gone: the delete copes with it too.
    const fourth = idOf(await add(75));
    await q(`UPDATE thank_you_drafts SET also_gift_ids=$3 WHERE org_id=$1 AND donor_id=$2`, [o.org, donor, [second, fourth]]);
    const del2 = await api("DELETE", `/gifts/${third}`, o.tok);
    const [last] = await draft();
    ok("§3a an old draft naming a gift that is gone does not stop a delete either", del2.status === 200 && last && last.gift_id === fourth && !last.also_gift_ids.length, { del2, last });
    // The draft's own gift refunded in full: the day's other gift keeps its thank-you.
    const fifth = idOf(await add(30));
    ok("§3a a full refund of the draft's own gift leaves the draft thanking for the other", (await refundAll(fourth, 7500)) === 200 && (await draft())[0]?.gift_id === fifth, await draft());
    const chk = await checkOrg(o.org, { screens: NUM.screens });
    ok("§3a every figure still agrees", !chk.problems.length, chk.problems);
  }
  }
  await wipe(`${PREFIX}${SEED}_%`);

  // ── §3 random sequences ─────────────────────────────────────────────────
  console.log(`\n§3 ${SEQUENCES} random sequences, the checker after every step`);
  const top = rng(SEED);
  let passed = 0, failed = null, steps = 0;
  const started = process.hrtime.bigint();
  for (let n = 0; n < SEQUENCES && !failed; n++) {
    const seq = Array.from({ length: int(top, 1, 7) }, () => ({ kind: pick(top, KINDS), seed: Math.floor(top() * 1e9) }));
    steps += seq.length;
    const log = process.env.NUMBERS1_LOG ? [] : null;
    const why = await runSequence(seq, today, log);
    if (log) console.log(`  ${n}: ${log.join(" | ")}`);
    if (why) failed = { n, seq, why }; else passed++;
    if (n % 50 === 0 && n) await wipe(`${PREFIX}${SEED}_%`);   // the last fifty stay for §1
  }
  if (failed) {
    const small = await shrink(failed.seq, today);
    console.log(`  the shortest breaking sequence (seed ${SEED}, sequence ${failed.n}):`);
    small.log.forEach((l, i) => console.log(`    ${i + 1}. ${l}`));
    console.log(`  broke: ${JSON.stringify(small.why || failed.why).slice(0, 900)}`);
    console.log(`  replay: NUMBERS1_SEED=${SEED} node tests/numbers1-foot.test.js`);
  }
  ok(`§3 ${passed} of ${SEQUENCES} random sequences (${steps} steps) kept every rule`, !failed && passed === SEQUENCES, failed && failed.why);
  console.log(`  ${Number((process.hrtime.bigint() - started) / 1000000000n)}s`);

  // ── §1 the checker on every org this suite made ─────────────────────────
  // CI-2: only the orgs this suite created, by its own prefix. It used to
  // check the demo orgs and the boot fixture of whatever database it shared
  // with other suites, and passed or failed by which suites ran before it in
  // the shard (docs/defects.md). These are the last fifty sequences' orgs,
  // each in the state its final step left it, read again from scratch.
  console.log("\n§1 the checker on every org this suite made");
  const orgs = await q(`SELECT id FROM orgs WHERE id LIKE $1 ORDER BY id`, [`${PREFIX}${SEED}_%`]);
  const red = [];
  for (const { id } of orgs) {
    const r = await checkOrg(id, { screens: NUM.screens }).catch(e => ({ problems: [{ rule: "error", count: 1, examples: [e.message] }] }));
    if (r.problems.length) red.push({ id, problems: r.problems.map(p => `${p.rule} x${p.count} ${JSON.stringify(p.examples.slice(0, 2))}`) });
  }
  ok(`§1 every rule holds on all ${orgs.length} orgs this suite made`, orgs.length > 0 && red.length === 0, red.slice(0, 5));
  await wipe(`${PREFIX}%`);
  await wipe("org_n1m_%");
  mock.close();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
