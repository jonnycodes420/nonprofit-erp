// tests/lib/fix94Checks.js · FIX-94. THE THANK-YOU TIME COUNTS THE GIFTS NOBODY THANKED.
//
// Run by capture1-zero-day (§7b), on an org of its own. Each case is one row of the brief's tables, with the numbers
// worked out by hand there, then the edges: the 30-day line, the org's own day, a start inside the 30 days, a mark
// from an old system, and Mark sent with its Undo.
//
// For every case `line()` also holds what must always be true: total = thanked + waiting; waiting + older = the backlog
// the header shows (GET /thank-yous); each number in the line opens exactly its rows; and the average never stands
// without the waiting count beside it.
//
// RED ON MAIN: 3 thanked and 100 forgotten read "1 day" with no word of the 100; a gift typed in 20 days late read 0
// days; an old gift imported 45 days ago read into the average; so did a sample gift and a refunded one.
// Planted on the branch: `g.thanked_at IS NOT NULL` put back on the line's gifts, and every waiting count went to 0.
"use strict";
const bcrypt = require("bcryptjs");
const { dayOffset, testNow } = require("../clock");

const ORG = "org_fix94", EMAIL = "fix94-admin@example.org", NY = "America/New_York";
const SYS = ["system:test", "test"];
const DEFINITION = "Every gift dated in the last 30 days, and whether it has been thanked. The time runs from the day the gift came in to the day you sent or marked its thank-you. A receipt is not a thank-you. Refunded gifts, sample gifts and gifts from before you started with Steward are left out.";
const words = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

async function wipe(q) {
  for (const t of ["thank_you_drafts", "receipts", "threads", "interactions", "tasks", "fin_transactions", "gifts", "donors", "user_sessions", "users", "fin_funds", "accounts", "budgets"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

async function check({ ok, q, api, login }) {
  console.log("\n§7b FIX-94: the line counts every gift, thanked or not");
  await wipe(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled)
           VALUES ($1,'Thank Time Test','fix94-test',1,'active','team',$2,NOW(),false)`, [ORG, NY]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix94',$1,$2,$3,'Dana Reyes','admin')`, [ORG, EMAIL, bcrypt.hashSync("loadtest1234", 4)]);
  await q(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name) VALUES ('d_fix94',$1,'Orla Fenwick','active','["donor"]'::jsonb,$2,$3)`, [ORG, ...SYS]);
  const tok = await login(EMAIL);

  // `started` days ago she began with Steward; no gifts yet.
  let n = 0;
  const fresh = async started => {
    await q(`DELETE FROM thank_you_drafts WHERE org_id=$1`, [ORG]);
    await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);
    await q(`UPDATE donors SET created_at = ($2::date + TIME '12:00') AT TIME ZONE '${NY}' WHERE org_id=$1`, [ORG, dayOffset(-started)]);
  };
  // A gift dated `ago` days ago, typed in that day unless `typed` says otherwise (0: just now); `after`: thanked that many days after its date, at `at` o'clock in New York.
  const give = async ({ ago, after = null, at = "10:00", received = null, legacy = false, sample = false, refunded = false, typed = null, times = 1 }) => {
    const ids = [];
    for (let i = 0; i < times; i++) {
      const id = `g_fix94_${++n}`; ids.push(id);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,thanked_at,received_at,acknowledgement_sent,is_sample,refunded_in_full,created_at,created_by,created_by_name)
               VALUES ($1,$2,'d_fix94',100,$3,'cash', ($4::date + $5::time) AT TIME ZONE '${NY}', ($6::date + TIME '23:30') AT TIME ZONE '${NY}', $7,$8,$9, COALESCE(($10::date + TIME '12:00') AT TIME ZONE '${NY}', $11::timestamptz), $12,$13)`,
        [id, ORG, dayOffset(-ago), after == null ? null : dayOffset(after - ago), at, received == null ? null : dayOffset(-received), legacy, sample, refunded,
          typed === 0 ? null : dayOffset(-(typed ?? ago)), new Date(testNow()).toISOString(), ...SYS]);
      if (refunded) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) VALUES ($1,$2,'d_fix94',-100,$3,'refund',$4,$5,$6)`, [id + "_r", ORG, dayOffset(-ago), id, ...SYS]);
    }
    return ids;
  };
  const rowsOf = async s => {
    const qs = Object.entries(s.params || {}).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    const page = async n => (await api("GET", `/figures/${s.key}/rows?${qs}${qs ? "&" : ""}pageSize=200&page=${n}`, tok)).body || {};
    const f = await page(1);
    for (let n = 2; (f.rows || []).length < f.totalRows && n < 9; n++) f.rows.push(...((await page(n)).rows || []));
    return f;
  };
  const line = async (label, want) => {
    const c = (await api("GET", "/thank-yous/clock", tok)).body || {};
    const b = ((await api("GET", "/thank-yous", tok)).body || {}).backlog || {};
    const got = { total: c.total, thanked: c.thanked, waiting: c.waitingGifts, older: c.older, days: c.days, sentence: c.sentence };
    ok(`§7b ${label}`, Object.entries(want).every(([k, v]) => got[k] === v), { got, want });
    ok(`§7b ${label}: total = thanked + waiting, and waiting + older = the header's backlog`, c.total === c.thanked + c.waitingGifts && c.waitingGifts + c.older === b.n, { got, backlog: b.n });
    const opened = [];
    for (const p of (c.parts || []).filter(x => x.source)) {
      const f = await rowsOf(p.source), r = f.rows || [];
      const foot = p.name === "days" ? Math.round(100 * r.reduce((s, x) => s + x.amount, 0) / r.length) / 100 : r.length;
      opened.push({ name: p.name, value: p.value, figure: f.value, foot });
    }
    ok(`§7b ${label}: each number opens exactly its gifts`, opened.every(o => o.value === o.figure && o.value === o.foot)
      && (c.parts || []).map(p => (p.source ? p.value.toLocaleString("en-US") + (p.unit ? " " + p.unit : "") : p.text)).join("") === c.sentence, opened);
    return c;
  };
  const S = (total, thanked, waiting, rest = "") => `Of ${total} gifts in the last 30 days, ${thanked} are thanked and ${waiting} are waiting.${rest}`;

  // ── the brief's first table ─────────────────────────────────────────────
  await fresh(90); await give({ ago: 5, after: 1, times: 3 }); await give({ ago: 4, times: 100 });
  const c1 = await line("3 thanked the next day and 100 never", { total: 103, thanked: 3, waiting: 100, older: 0, days: 1, sentence: S(103, 3, 100, " The thanked ones took 1 day on average.") });
  ok("§7b the definition says what is counted and what is left out", c1.definition === DEFINITION, c1.definition);
  const all = await rowsOf((c1.parts || []).find(p => p.name === "total")?.source || { key: "gifts-to-thank" });
  ok("§7b the total's rows each say thanked or waiting", (all.rows || []).filter(r => /^Thanked /.test(r.detail || "")).length === 3 && (all.rows || []).filter(r => r.detail === "Waiting").length === 100, (all.rows || []).slice(0, 3));

  await fresh(90); await give({ ago: 20, after: 20, at: "00:01", typed: 0 });
  await line("a gift dated 20 days ago, typed in and thanked today, took 20 days", { total: 1, thanked: 1, waiting: 0, days: 20, sentence: "The 1 gift from the last 30 days is thanked, in 20 days." });

  await fresh(45); await give({ ago: 60, after: 60, typed: 45, at: "00:01" }); await give({ ago: 3, after: 1 });
  await line("an old gift imported 45 days ago and thanked today is not in it", { total: 1, thanked: 1, waiting: 0, older: 0, days: 1 });

  await fresh(90); await give({ ago: 12, after: 10, sample: true }); await give({ ago: 3, after: 1 });
  await line("a sample gift is not in it", { total: 1, thanked: 1, waiting: 0, days: 1 });

  await fresh(90); await give({ ago: 12, after: 10, refunded: true }); await give({ ago: 3, after: 1 });
  await line("a gift refunded in full is not in it", { total: 1, thanked: 1, waiting: 0, days: 1 });

  // ── three sizes of organization ─────────────────────────────────────────
  await fresh(10); await give({ ago: 40, times: 12 }); await give({ ago: 40, after: 36 }); await give({ ago: 2 });
  await line("13 gifts from before Steward and 1 new one waiting", { total: 1, thanked: 0, waiting: 1, older: 0, days: null, sentence: `1 gift came in since ${words(dayOffset(-10))}. It is not thanked yet.` });

  await fresh(200); await give({ ago: 9, after: 3 }); await give({ ago: 9, after: 4, times: 3 }); await give({ ago: 6, times: 4 }); await give({ ago: 50, times: 2 });
  await line("a pantry", { total: 8, thanked: 4, waiting: 4, older: 2, days: 3.75, sentence: S(8, 4, 4, " The thanked ones took 3.75 days on average. 2 older gifts are waiting too.") });

  await fresh(400); await give({ ago: 9, after: 1, times: 211 }); await give({ ago: 9, after: 2, times: 59 }); await give({ ago: 6, times: 30 }); await give({ ago: 50, times: 12 });
  await line("a large organization", { total: 300, thanked: 270, waiting: 30, older: 12, days: 1.22, sentence: S(300, 270, 30, " The thanked ones took 1.22 days on average. 12 older gifts are waiting too.") });

  // ── the edges ───────────────────────────────────────────────────────────
  await fresh(90); await give({ ago: 30 }); await give({ ago: 29 }); await give({ ago: 0 }); await give({ ago: -3 });
  await line("29 days ago is in the 30 days, 30 is older, and a gift dated ahead is in neither", { total: 2, waiting: 2, older: 1, sentence: "2 gifts came in over the last 30 days. None are thanked yet. 1 older gift is waiting too." });

  await fresh(90); await give({ ago: 31 });
  await line("a gift 31 days old never drops out of sight", { total: 0, waiting: 0, older: 1, days: null, sentence: "No gifts came in over the last 30 days. 1 older gift is waiting too." });

  await fresh(90);
  await line("no gifts at all", { total: 0, older: 0, sentence: "No gifts came in over the last 30 days." });

  await fresh(90); await give({ ago: 6, after: 2, at: "23:30" }); await give({ ago: 5, after: 0, received: 3 });
  const late = await line("11:30 PM lands on that day, a later arrival starts the time, and it is never below zero", { total: 2, thanked: 2, days: 1, sentence: "All 2 gifts from the last 30 days are thanked, in 1 day on average." });
  const lr = (await rowsOf({ key: "gift-to-thanked" })).rows || [];
  ok("§7b slowest first: 2 days, then 0, each dated the New York day it was thanked", lr.length === 2 && lr[0].amount === 2 && lr[0].date === dayOffset(-4) && lr[1].amount === 0 && lr[1].date === dayOffset(-5)
    && (late.trend.find(t => t.date === dayOffset(-4)) || {}).days === 2, lr);

  await fresh(90); await give({ ago: 5, after: 0, times: 2 });
  await line("all thanked the day they came in", { days: 0, sentence: "All 2 gifts from the last 30 days are thanked, each on the day it came in." });
  await give({ ago: 5 });
  await line("one waiting, the rest the same day", { days: 0, sentence: "Of 3 gifts in the last 30 days, 2 are thanked and 1 is waiting. The thanked ones were each thanked the day they came in." });

  await fresh(90); await give({ ago: 5, legacy: true, times: 2 });
  await line("marked thanked in an old system: thanked, and no average, because nobody knows the day", { total: 2, thanked: 2, days: null, sentence: "All 2 gifts from the last 30 days are thanked." });
  await give({ ago: 5 }); await give({ ago: 5, after: 2 });
  await line("the average is over the gifts whose day is known", { total: 4, thanked: 3, waiting: 1, days: 2 });

  // ── Mark sent, then Undo ────────────────────────────────────────────────
  await fresh(90); await give({ ago: 9, after: 3 }); const [w] = await give({ ago: 0 }); await give({ ago: 40 });
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) VALUES ('ty_fix94',$1,'d_fix94',$2,'Dear Orla, thank you.','plain') ON CONFLICT DO NOTHING`, [ORG, w]);
  const before = { total: 2, thanked: 1, waiting: 1, older: 1, days: 3, sentence: "Of 2 gifts in the last 30 days, 1 is thanked and 1 is waiting. The thanked one took 3 days. 1 older gift is waiting too." };
  await line("before Mark sent", before);
  const sent = await api("POST", "/thank-yous/ty_fix94/sent", tok, {});
  await line("after Mark sent", { total: 2, thanked: 2, waiting: 0, older: 1, days: 1.5 });
  const undo = await api("POST", "/thank-yous/ty_fix94/unsent", tok, {});
  await line("after Undo", before);
  ok("§7b Mark sent and its Undo both answered", sent.status === 200 && undo.status === 200, [sent.status, undo.status]);

  // Home reads the cards to confirm alone, never the gifts.
  const home = await api("GET", "/thank-yous/clock?only=waiting", tok);
  ok("§7b Home's read is the cards to confirm and nothing else", home.status === 200 && JSON.stringify(home.body) === '{"waiting":0}', home.body);
  await wipe(q);
}
module.exports = { check };
