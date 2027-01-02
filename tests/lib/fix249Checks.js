// tests/lib/fix249Checks.js · FIX-249. A GIFT CHANGED WHILE TWO PEOPLE ARE BEING MERGED, OR AFTER, STAYS WITH ITS PERSON.
// Part of clean1-merge. Made-up people, an organization of its own, driven through the routes a person's buttons call.
//
// Nothing here relies on luck: the merge (or its Undo) is stopped at its last write, by a lock of this suite's own on donor_merges;
// the other press starts; then the merge is let go. Every case uses a gift of the person who is merged AWAY: the kept person's gifts
// don't move, and hide the fault.
//
// After each case, for both people: Lifetime against their gifts, nothing on the hidden record, a gift and its refund on one person,
// and every row about a gift (books, timeline, receipt, thank-you) on that gift's person.
//
// HOW IT GOES RED (planted, see the PR): the old donor_id used after the wait in PUT or DELETE /gifts/:id, the refund, or refundUndo;
// follow() moving nothing; a deleted gift put back on the copy's own person; join() listing nothing; setAside() keeping nothing.
"use strict";
const { testNow, civilDay } = require("../clock");
const crypto = require("crypto"), http = require("http"), bcrypt = require("bcryptjs"), { Client } = require("pg");
const M = require("../../shared/numbers/money");
const C = v => Math.round(Number(v) * 100), sleep = ms => new Promise(r => setTimeout(r, ms));
const id = p => p + crypto.randomBytes(7).toString("hex"), letters = () => crypto.randomBytes(4).toString("hex").replace(/\d/g, c => "ghijklmnop"[c]);

// An organization, an admin signed in, and two people at a time. Shared with fix251Checks.js.
async function world({ api, q, login }, tag) {
  const O = id(`org_${tag}_`), tok = {};
  const ins = (t, c) => { const k = Object.keys(c); return q(`INSERT INTO ${t} (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c)); };
  await ins("orgs", { id: O, name: "Fernhill Commons", org_slug: O.replace(/_/g, "-"), onboarding_complete: 1, timezone: "America/New_York", timezone_confirmed_at: new Date(testNow()), plan: "team", subscription_status: "active",
    stripe_account_id: "acct_" + O, receipts_enabled: true, legal_name: "Fernhill Commons", ein: "82-4331907", receipt_address: "1 Test St" });
  const user = async (name, role, more = {}) => {
    const u = id("u_"), email = `${u}@${tag}.invalid`;
    await ins("users", { id: u, org_id: O, email, password_hash: bcrypt.hashSync("password", 4), name, role, ...more });
    tok[name] = await login(email, "password");
    return u;
  };
  await user("Wren", "admin");
  const call = (m, p, b, who = "Wren") => api(m, p, tok[who], b), today = (await call("GET", "/me")).body.orgToday || civilDay();
  const person = async (name, more = {}) => { const d = id("d_"); await ins("donors", { id: d, org_id: O, name, email: `${d}@${tag}.invalid`, stage: "prospect", status: "active", tags: "[]", created_by: "system:test", created_by_name: "test", ...more }); return d; };
  const give = async (d, amount, more = {}) => { const r = await call("POST", `/donors/${d}/gifts`, { amount, date: today, type: "check", confirmDuplicate: true, ...more }); if (r.status !== 201) throw new Error(`gift: ${r.status} ${r.text.slice(0, 200)}`); return r.body.gift.id; };
  const pair = async (kept = [70, 30], away = [100, 50]) => {
    const z = letters(), x = { z, names: [`Ash ${z}`, `Bea ${z}`] };
    x.k = await person(x.names[0]); x.m = await person(x.names[1]); x.kg = []; x.g = [];
    // each on a day of its own: gifts of one day share a thank-you, which is other suites' business
    for (const a of kept) x.kg.push(await give(x.k, a, { date: `2026-02-${10 + x.kg.length}` }));
    for (const a of away) x.g.push(await give(x.m, a, { date: `2026-05-${10 + x.g.length}` }));
    return x;
  };
  const merge = (k, m) => call("POST", "/data-health/merge", { keptId: k, mergedId: m, choices: { name: "kept" } });
  const unmerge = mid => call("POST", `/data-health/merges/${mid}/undo`, {});
  const life = async d => C((await q("SELECT total_giving t FROM donors WHERE id=$1", [d]))[0].t);
  // Every table with a gift and a person on one row.
  const both = (await q(`SELECT a.table_name t FROM information_schema.columns a JOIN information_schema.columns b USING (table_schema, table_name) JOIN information_schema.columns c USING (table_schema, table_name)
      JOIN information_schema.tables x USING (table_schema, table_name) WHERE table_schema='public' AND x.table_type='BASE TABLE' AND a.column_name='gift_id' AND b.column_name='donor_id' AND c.column_name='org_id'`)).map(r => r.t).filter(t => t !== "gift_soft_credits");
  // What is wrong with these people now, against the Lifetime each should have ({ id: cents }; null: in the Trash or merged away).
  const wrong = async want => {
    const bad = [], ids = Object.keys(want);
    for (const d of ids) {
      const [r] = await q("SELECT total_giving t, deleted_at FROM donors WHERE id=$1", [d]), [s] = await q(`SELECT COALESCE(${M.MONEY_SUM("g")},0) t, COUNT(*)::int n FROM gifts g WHERE donor_id=$1`, [d]);
      if (want[d] === null) { if (!r.deleted_at) bad.push("still on file"); if (s.n) bad.push(`${s.n} gift rows on the hidden record`); const [i] = await q("SELECT COUNT(*)::int n FROM interactions WHERE donor_id=$1", [d]); if (i.n) bad.push(`${i.n} timeline lines on the hidden record`); continue; }
      if (r.deleted_at) bad.push("hidden");
      if (C(r.t) !== C(s.t)) bad.push(`Lifetime ${r.t}, gifts ${s.t}`);
      if (C(r.t) !== want[d]) bad.push(`Lifetime ${r.t}, not ${want[d] / 100}`);
    }
    const [r] = await q("SELECT COUNT(*)::int n FROM gifts r JOIN gifts g ON g.id=r.refund_of WHERE r.donor_id<>g.donor_id AND (r.donor_id=ANY($1) OR g.donor_id=ANY($1))", [ids]); if (r.n) bad.push("a refund and its gift on two people");
    for (const t of both) { const [w] = await q(`SELECT COUNT(*)::int n FROM ${t} t JOIN gifts g ON g.id=t.gift_id WHERE t.donor_id<>g.donor_id AND (t.donor_id=ANY($1) OR g.donor_id=ANY($1))`, [ids]); if (w.n) bad.push(`${t} on another person than its gift`); }
    return bad;
  };
  // `press` while `first` (a merge, or its Undo) holds `held` and is stopped at its last write.
  const during = async (first, press, held) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    let a, b;
    try {
      await c.query("BEGIN"); await c.query("LOCK TABLE donor_merges IN SHARE MODE"); a = first();
      for (let i = 0; ; i++) { const [w] = await q("SELECT COUNT(*)::int n FROM pg_locks WHERE relation='donor_merges'::regclass AND NOT granted"); if (w.n && !(await q("SELECT id FROM donors WHERE id=$1 FOR UPDATE SKIP LOCKED", [held])).length) break; if (i > 1000) throw new Error("the merge never reached its last write"); await sleep(10); }
      b = press(); await sleep(250); await c.query("COMMIT");
    } finally { await c.end(); }
    return Promise.all([a, b]);
  };
  return { O, tok, ins, user, call, today, person, give, pair, merge, unmerge, life, wrong, during };
}

async function fix249({ api, q, ok, login, BASE, STRIPE_MOCK_PORT, surfacesAgree }) {
  const w = await world({ api, q, login }, "f249"), { call, merge, unmerge, wrong } = w;
  // A stand-in for Stripe that answers a refund, and can hold its answer.
  let hold = false, waiting = [], asked = 0;
  const stripe = http.createServer((rq, rs) => { let b = ""; rq.on("data", d => b += d).on("end", () => {
    const amt = Number(new URLSearchParams(b).get("amount") || 0), re = "re_" + crypto.randomBytes(6).toString("hex");
    const go = () => { rs.setHeader("content-type", "application/json"); rs.end(JSON.stringify({ id: re, object: "refund", amount: amt, status: "succeeded", charge: { id: "ch_x", object: "charge", amount_refunded: amt, refunds: { object: "list", has_more: false, data: [{ id: re, amount: amt, status: "succeeded" }] } } })); };
    if (rq.url.startsWith("/v1/refunds") && rq.method === "POST") { asked++; if (hold) return waiting.push(go); }
    go();
  }); });
  await new Promise((y, n) => stripe.once("error", n).listen(STRIPE_MOCK_PORT, y));
  const hook = (type, object) => { const p = JSON.stringify({ id: id("evt_"), type, account: "acct_" + w.O, data: { object } }), t = Math.floor(testNow() / 1000);
    return fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest").update(t + "." + p).digest("hex")}` }, body: p }).then(async r => ({ status: r.status, body: await r.text() })); };
  const good = (label, r, bad) => ok(`FIX-249 ${label}`, !r.some(x => x.status >= 400) && !bad.length, { answers: r.map(x => x.status + (x.status >= 400 ? " " + JSON.stringify(x.body).slice(0, 160) : "")), bad });
  try {
    // ── 1. Each way a gift changes, during a merge, during its Undo, after it, and then undone ────────────────────────
    const DOORS = {
      "a refund": { press: x => call("POST", `/gifts/${x.g[0]}/refund`, { amount: 10, reason: "t" }), by: -1000 },
      "a refund on the card": { press: x => call("POST", `/gifts/${x.g[1]}/refund`, { amount: 10, reason: "t", confirmStripe: true, confirmAmount: 10 }), by: -1000 },
      "a refund made in Stripe": { press: x => hook("charge.refunded", { id: "ch_" + x.g[1], payment_intent: "pi_" + x.g[1], amount: 5000, amount_refunded: 1000 }), by: -1000 },
      "a refund undone": { before: async x => { x.r = (await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 10, reason: "t" })).body.refundId; }, press: x => call("POST", `/refunds/${x.r}/undo`, { reason: "t" }), by: 1000 },
      "an edited amount": { press: x => call("PUT", `/gifts/${x.g[0]}`, { amount: 90 }), by: -1000 },
      "an edited note": { press: x => call("PUT", `/gifts/${x.g[0]}`, { notes: "x" }), by: 0 },
      "a deletion": { press: x => call("DELETE", `/gifts/${x.g[0]}`), by: -10000 },
      "a deletion undone": { before: async x => { await call("DELETE", `/gifts/${x.g[0]}`); }, press: x => call("POST", `/gifts/${x.g[0]}/restore`, {}), by: 10000, away: 5000 },
    };
    for (const [name, d] of Object.entries(DOORS)) for (const when of ["during the merge", "during its Undo", "after it, then the merge undone"]) {
      const x = await w.pair();
      await q("UPDATE gifts SET stripe_payment_id='pi_'||id WHERE id=$1", [x.g[1]]);
      if (d.before) await d.before(x);
      const mine = d.away || (d.by === 1000 ? 14000 : 15000);   // the merged-away person's Lifetime before the press
      let r, want;
      if (when === "during the merge") { r = await w.during(() => merge(x.k, x.m), () => d.press(x), x.m); want = { [x.k]: 10000 + mine + d.by, [x.m]: null }; }
      else {
        const a = await merge(x.k, x.m), mid = a.body.mergeId;
        if (when === "during its Undo") r = [a, ...await w.during(() => unmerge(mid), () => d.press(x), x.m)];
        else { const p = await d.press(x), mid1 = await wrong({ [x.k]: 10000 + mine + d.by, [x.m]: null }); r = [a, p, await unmerge(mid)]; if (mid1.length) r.push({ status: 499, body: { afterTheMerge: mid1 } }); }
        want = { [x.k]: 10000, [x.m]: mine + d.by };
      }
      good(`${name} ${when}`, r, await wrong(want));
    }
    // A reason is cut at 300 characters, and half an emoji on the cut must not stop the save: by then Stripe has paid the money back.
    for (const [what, i] of [["by hand", 0], ["on the card", 1]]) {
      const x = await w.pair([70], [100, 50]); await q("UPDATE gifts SET stripe_payment_id='pi_'||id WHERE id=$1", [x.g[1]]);
      const r = await call("POST", `/gifts/${x.g[i]}/refund`, { amount: 10, reason: "x".repeat(299) + "\u{1F600} more", ...(i ? { confirmStripe: true, confirmAmount: 10 } : {}) });
      good(`a refund ${what} whose reason is cut in the middle of an emoji`, [r], await wrong({ [x.m]: 14000 }));
    }
    // Nobody waits for anybody: Stripe's message and the merge start together, a little apart each time.
    for (const gap of [0, 8, 16, 24, 32, 48]) {
      const x = await w.pair([70], [100, 50]), d = DOORS["a refund made in Stripe"]; await q("UPDATE gifts SET stripe_payment_id='pi_'||id WHERE id=$1", [x.g[1]]);
      const a = merge(x.k, x.m); await sleep(gap); const r = await Promise.all([a, d.press(x)]);
      good(`a refund made in Stripe ${gap} ms after a merge starts`, r, await wrong({ [x.k]: 21000, [x.m]: null }));
    }
    // A whole merge while Stripe answers; and Stripe is asked once.
    {
      const x = await w.pair(); await q("UPDATE gifts SET stripe_payment_id='pi_'||id WHERE id=$1", [x.g[1]]);
      hold = true; const n = asked, p = DOORS["a refund on the card"].press(x);
      for (let i = 0; !waiting.length && i < 1000; i++) await sleep(10);
      const a = await merge(x.k, x.m); hold = false; waiting.splice(0).forEach(f => f());
      good("a card refund with a whole merge while Stripe answers", [a, await p], await wrong({ [x.k]: 24000, [x.m]: null }));
      ok("FIX-249 … and Stripe was asked for it once", asked === n + 1, asked - n);
    }

    // ── 2. Undoing a merge takes a gift's later refunds with it ─────────────────────────────────────────────────────────
    {
      const x = await w.pair([70], [100]), rc = await call("POST", `/gifts/${x.g[0]}/receipt`, { send: false }), a = await merge(x.k, x.m);
      const r = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 10, reason: "t" }), note = await call("POST", `/donors/${x.k}/interactions`, { type: "note", note: "Their own note", date: w.today });
      const own = await w.give(x.k, 25), u = await unmerge(a.body.mergeId);
      good("a receipt, then a refund after the merge, then the merge undone", [rc, a, r, note, u], await wrong({ [x.k]: 9500, [x.m]: 9000 }));
      const rows = await q("SELECT donor_id, voided_at IS NULL live FROM receipts WHERE gift_id=$1", [x.g[0]]);
      ok("FIX-249 … every receipt of that gift is on its person's page, one of them live", rows.length > 0 && rows.every(z => z.donor_id === x.m) && rows.filter(z => z.live).length <= 1, rows);
      const [n] = await q("SELECT donor_id FROM interactions WHERE id=$1", [note.body.id]), [g] = await q("SELECT donor_id FROM gifts WHERE id=$1", [own]);
      ok("FIX-249 … and what was written about the kept person since stays with them (a note, a gift of their own)", n.donor_id === x.k && g.donor_id === x.k, { n, g });
      // FIX-261's case: Drift, asked about that person alone, sees the refund too.
      const K = require("../../shared/numbers/driftKeptSql"); let i = 0;
      const [kept] = await q(K.GIFTS_READ.replace(/\?(?!\|)/g, () => "$" + ++i), K.GIFTS_ARGS(w.today, w.O, [x.m]));
      ok("FIX-249 … and Drift reads that gift less its refund", !!kept && JSON.stringify(kept).includes("90") && !/\b100(\.00)?\b/.test(JSON.stringify(kept.amounts || "")), kept);
    }
    // Two refunds, one of the kept person's own gift.
    {
      const x = await w.pair([70], [100]), a = await merge(x.k, x.m);
      const r1 = await call("POST", `/gifts/${x.kg[0]}/refund`, { amount: 5, reason: "t" }), r2 = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 100, reason: "t" }), u = await unmerge(a.body.mergeId);
      good("a refund of each person's gift, one in full, then the merge undone: each stays with its own", [a, r1, r2, u], await wrong({ [x.k]: 6500, [x.m]: 0 }));
    }
    // A thank-you still waiting goes with its gift, and greets its person.
    {
      const x = await w.pair([70], [100]), a = await merge(x.k, x.m), r = await call("PUT", `/gifts/${x.g[0]}`, { amount: 120 }), u = await unmerge(a.body.mergeId);
      const d = await q("SELECT donor_id, body FROM thank_you_drafts WHERE gift_id=$1 AND sent_at IS NULL AND skipped_at IS NULL", [x.g[0]]);
      good("a waiting thank-you goes back with its gift", [a, r, u], [...await wrong({ [x.k]: 7000, [x.m]: 12000 }), ...d.filter(z => z.donor_id !== x.m).map(() => "the draft stayed")]);
    }
    // Three records, one after another, a refund in between each, then undone newest first.
    {
      const x = await w.pair([70], [100]), y = await w.person(`Cal ${x.z}`), yg = await w.give(y, 40);
      const a = await merge(x.k, x.m), r1 = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 10, reason: "t" }), b = await merge(y, x.k), r2 = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 5, reason: "t" });
      const all = await wrong({ [y]: 19500, [x.k]: null, [x.m]: null }), u1 = await unmerge(b.body.mergeId), mid = await wrong({ [y]: 4000, [x.k]: 15500, [x.m]: null }), u2 = await unmerge(a.body.mergeId);
      good("three records merged one after another, refunded in between, then undone", [a, r1, b, r2, u1, u2], [...all, ...mid, ...await wrong({ [y]: 4000, [x.k]: 7000, [x.m]: 8500 })]);
      ok("FIX-249 … the third person's gift never moved", (await q("SELECT donor_id d FROM gifts WHERE id=$1", [yg]))[0].d === y);
    }
    // A couple split back into a household is the same Undo.
    {
      const x = await w.pair([70], [100]), a = await merge(x.k, x.m), r = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 10, reason: "t" });
      const s = await call("POST", `/donors/${x.k}/split-to-household`, { mergeId: a.body.mergeId });
      good("a couple split back into a household: the refund goes with its gift", [a, r, s], await wrong({ [x.k]: 7000, [x.m]: 9000 }));
      ok("FIX-249 … and its answer carries nothing it shouldn't", !("letters" in s.body), Object.keys(s.body));
    }

    // ── 3. A deleted gift put back goes to the person who was kept ──────────────────────────────────────────────────────
    {
      const x = await w.pair([70], [100, 50]), del = await call("DELETE", `/gifts/${x.g[0]}`), a = await merge(x.k, x.m), back = await call("POST", `/gifts/${x.g[0]}/restore`, {});
      good("a gift deleted before the merge is put back on the person who was kept", [del, a, back], await wrong({ [x.k]: 22000, [x.m]: null }));
      ok("FIX-249 … and the words name them", back.body.sentence === `The $100 gift is back, on ${x.names[0]}'s record.`, back.body.sentence);
      const again = await call("POST", `/gifts/${x.g[0]}/restore`, {}), [n] = await q("SELECT COUNT(*)::int n FROM gifts WHERE id=$1", [x.g[0]]);
      ok("FIX-249 … pressed again it is not there twice", n.n === 1 && !(await wrong({ [x.k]: 22000, [x.m]: null })).length, again.status);
      good("… and undoing that merge gives the gift back to its first person", [await unmerge(a.body.mergeId)], await wrong({ [x.k]: 7000, [x.m]: 15000 }));
    }
    // Deleted before two merges, put back after both, and both undone.
    {
      const x = await w.pair([70], [100, 50]), y = await w.person(`Cal ${x.z}`); await call("DELETE", `/gifts/${x.g[0]}`);
      const a = await merge(x.k, x.m), b = await merge(y, x.k), back = await call("POST", `/gifts/${x.g[0]}/restore`, {}), on = await wrong({ [y]: 22000, [x.k]: null, [x.m]: null });
      const u1 = await unmerge(b.body.mergeId), mid = await wrong({ [y]: 0, [x.k]: 22000, [x.m]: null }), u2 = await unmerge(a.body.mergeId);
      good("… the same through two merges, each undone", [a, b, back, u1, u2], [...on, ...mid, ...await wrong({ [y]: 0, [x.k]: 7000, [x.m]: 15000 })]);
    }
    // A credit to the person the giver was merged into would credit the giver: left out, and back when the merge is undone.
    {
      const x = await w.pair([70], []), g = await w.give(x.m, 100, { softCredits: [{ donorId: x.k, role: "household", pct: 100 }] });
      const had = await q("SELECT donor_id FROM gift_soft_credits WHERE gift_id=$1", [g]); await call("DELETE", `/gifts/${g}`);
      const a = await merge(x.k, x.m), back = await call("POST", `/gifts/${g}/restore`, {}), now = await q("SELECT donor_id FROM gift_soft_credits WHERE gift_id=$1", [g]), u = await unmerge(a.body.mergeId), then = await q("SELECT donor_id FROM gift_soft_credits WHERE gift_id=$1", [g]);
      good("a put-back gift never credits its own giver, and the credit is back once the merge is undone", [a, back, u], [...(had.length === 1 && !now.length && then.length === 1 && then[0].donor_id === x.k ? [] : [JSON.stringify({ had, now, then })]), ...await wrong({ [x.k]: 7000, [x.m]: 10000 })]);
    }
    // In the Trash: today's sentence. Erased: never.
    {
      const x = await w.pair([70], [100, 50]); await call("DELETE", `/gifts/${x.g[0]}`); await call("DELETE", `/donors/${x.m}`);
      const r = await call("POST", `/gifts/${x.g[0]}/restore`, {});
      ok("FIX-249 a gift of somebody who really is in the Trash is refused, in today's words", r.status === 409 && /in the trash\. Restore them first\./i.test(r.body.sentence || r.body.message || ""), r);
      const y = await w.pair([70], [100, 50]); await call("DELETE", `/gifts/${y.g[0]}`); await merge(y.k, y.m); await call("DELETE", `/donors/${y.k}`);
      const t = await call("POST", `/gifts/${y.g[0]}/restore`, {});
      ok("FIX-249 … and so is one whose person was merged into somebody now in the Trash", t.status === 409 && /in the trash/i.test(t.body.sentence || t.body.message || ""), t);
      await q("UPDATE donors SET erased_at=NOW() WHERE id=$1", [y.k]);
      const e = await call("POST", `/gifts/${y.g[0]}/restore`, {}), [n] = await q("SELECT COUNT(*)::int n FROM gifts WHERE id=$1", [y.g[0]]);
      ok("FIX-249 … and never on somebody who was erased", e.status === 410 && n.n === 0, { e: e.status, n });
    }
    // "Not a gift", decided before the merge and put back after it.
    {
      const x = await w.pair([70], [100, 50]);
      // a row with a next step or a waiting letter on it can't be marked: this one has neither
      for (const [t, c] of [["thank_you_drafts", "gift_id"], ["tasks", "source_gift_id"], ["threads", "opening_gift_id"]]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND ${c}=$2`, [w.O, x.g[0]]);
      const no = await call("POST", `/insights/review/${x.g[0]}`, { decision: "not_gift", as: "other" }), a = await merge(x.k, x.m), back = await call("POST", `/insights/review/${x.g[0]}/undo`, {}), on = await wrong({ [x.k]: 22000, [x.m]: null }), u = await unmerge(a.body.mergeId);
      good("a row marked Not a gift before the merge, put back after it, goes back when the merge is undone", [no, a, back, u], [...on, ...await wrong({ [x.k]: 7000, [x.m]: 15000 })]);
    }
    // ── Off file when the merge is undone: the kept copy goes back to its own person too ────────────────────────────────
    const quiet = async g => { for (const [t, c] of [["thank_you_drafts", "gift_id"], ["tasks", "source_gift_id"], ["threads", "opening_gift_id"]]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND ${c}=$2`, [w.O, g]); };
    const del = g => call("DELETE", `/gifts/${g}`), put = g => call("POST", `/gifts/${g}/restore`, {}), not = g => call("POST", `/insights/review/${g}`, { decision: "not_gift", as: "other" }), unnot = g => call("POST", `/insights/review/${g}/undo`, {});
    const creditsOn = async g => (await q("SELECT donor_id, amount FROM gift_soft_credits WHERE gift_id=$1 ORDER BY donor_id", [g])).map(r => `${r.donor_id} ${C(r.amount)}`).join();
    const mine = { k: 7000, m: 15000 }, each = x => ({ [x.k]: mine.k, [x.m]: mine.m });
    {   // the put-back and the merge's Undo in the same moment (alone: it holds donor_merges)
      const x = await w.pair([70], [100, 50]), a = await merge(x.k, x.m); await del(x.g[0]);
      const [u, b] = await w.during(() => unmerge(a.body.mergeId), () => put(x.g[0]), x.k);
      good("a deleted gift put back in the same moment its merge is undone is its own person's", [u, b], await wrong(each(x)));
    }
    await Promise.all([
      (async () => {
        const x = await w.pair([70], [100, 50]), a = await merge(x.k, x.m), d = await del(x.g[0]), u = await unmerge(a.body.mergeId), b = await put(x.g[0]);
        good("a gift deleted while two people were one goes back to its own person once the merge is undone", [a, d, u, b], await wrong(each(x)));
        ok("FIX-249 … and the answer names nobody else", b.body.sentence === "The $100 gift is back.", b.body.sentence);
      })(),
      (async () => {
        const x = await w.pair([70], [100, 50]), a = await merge(x.k, x.m), d = await del(x.g[0]), s = await call("POST", `/donors/${x.k}/split-to-household`, { mergeId: a.body.mergeId }), b = await put(x.g[0]);
        good("… the same when a couple is split", [a, d, s, b], await wrong(each(x)));
      })(),
      (async () => {
        const x = await w.pair([70], [100, 50]), d = await del(x.g[0]), a = await merge(x.k, x.m), b = await put(x.g[0]), d2 = await del(x.g[0]), u = await unmerge(a.body.mergeId), b2 = await put(x.g[0]);
        good("… and when it was deleted, put back and deleted again", [d, a, b, d2, u, b2], await wrong(each(x)));
      })(),
      (async () => {   // three records: deleted after both merges; each undone; and a new merge before it is put back
        const x = await w.pair([70], [100, 50]), y = await w.person(`Cal ${x.z}`), z = await w.person(`Dee ${x.z}`), a = await merge(x.k, x.m), b = await merge(y, x.k), d = await del(x.g[0]);
        const u1 = await unmerge(b.body.mergeId), p1 = await put(x.g[0]), mid = await wrong({ [y]: 0, [x.k]: 22000, [x.m]: null }), d2 = await del(x.g[0]), u2 = await unmerge(a.body.mergeId), c = await merge(z, x.m), p2 = await put(x.g[0]);
        const on = await wrong({ [z]: 15000, [x.m]: null, [x.k]: 7000 }), u3 = await unmerge(c.body.mergeId);
        good("… and through three records, a step at a time", [a, b, d, u1, p1, d2, u2, c, p2, u3], [...mid, ...on, ...await wrong({ ...each(x), [y]: 0, [z]: 0 })]);
      })(),
      (async () => {
        const x = await w.pair([70], [100, 50]); await quiet(x.g[0]);
        const a = await merge(x.k, x.m), n = await not(x.g[0]), u = await unmerge(a.body.mergeId), [f] = await q("SELECT donor_id FROM fin_transactions WHERE org_id=$1 AND donor_id=ANY($2) AND source='not_a_gift'", [w.O, [x.k, x.m]]), b = await unnot(x.g[0]);
        good("a row marked Not a gift while two people were one: its Finance line, and its Undo, are its own person's", [a, n, u, b], [...(f && f.donor_id === x.m ? [] : ["Finance line on " + (f && f.donor_id)]), ...await wrong(each(x))]);
      })(),
      (async () => {
        const x = await w.pair([70], [100, 50]), y = await w.person(`Cal ${x.z}`); await quiet(x.g[0]);
        const a = await merge(x.k, x.m), n = await not(x.g[0]), b = await merge(y, x.k), u1 = await unmerge(b.body.mergeId), u2 = await unmerge(a.body.mergeId), p = await unnot(x.g[0]);
        good("… the same through three records", [a, n, b, u1, u2, p], await wrong({ ...each(x), [y]: 0 }));
      })(),
      ...[["deleted", del, put], ["marked Not a gift", not, unnot]].map(([how, off, back]) => (async () => {
        // the person credited is merged into somebody, the gift goes, the merge is undone: the credit is theirs
        const x = await w.pair([70], []), c = await w.person(`Cal ${x.z}`), g = await w.give(x.m, 100, { softCredits: [{ donorId: c, role: "influencer", pct: 100 }] }); await quiet(g);
        const a = await merge(x.k, c), d = await off(g), u = await unmerge(a.body.mergeId), b = await back(g), on = await creditsOn(g);
        good(`a credit whose person was merged, on a gift ${how} meanwhile, is theirs again`, [a, d, u, b], on === `${c} 10000` ? [] : [`${on} for ${c}`]);
        // the giver is merged into the person credited: the credit waits on the merge, and is back with the gift
        const y = await w.pair([70], []), h = await w.give(y.m, 100, { softCredits: [{ donorId: y.k, role: "influencer", pct: 100 }] }); await quiet(h);
        const a2 = await merge(y.k, y.m), cut = await call("PUT", `/gifts/${h}`, { amount: 60 }), d2 = await off(h), u2 = await unmerge(a2.body.mergeId), b2 = await back(h), on2 = await creditsOn(h);
        good(`… and one the merge had set aside is back with the gift, at the gift's own amount`, [a2, cut, d2, u2, b2], [...(on2 === `${y.k} 6000` ? [] : [`${on2} for ${y.k}`]), ...await wrong({ [y.k]: 7000, [y.m]: 6000 })]);
      })()),
      (async () => {
        const x = await w.pair([70], [100]), r = await call("POST", `/gifts/${x.g[0]}/refund`, { amount: 100, reason: "test" }); await w.give(x.m, 40);
        const b = await call("POST", `/refunds/${r.body.refundId}/undo`, { reason: "test" });
        good("a refund in full can be undone when a newer next step is open", [r, b], await wrong({ [x.m]: 14000 }));
      })(),
    ]);
    await surfacesAgree("after every FIX-249 case", w.O, w.tok.Wren);
  } finally { hold = false; waiting.splice(0).forEach(f => f()); await new Promise(r => stripe.close(r)); }
}
module.exports = { fix249, world };
