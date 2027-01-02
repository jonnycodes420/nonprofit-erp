// tests/lib/fix205RefundChecks.js · FIX-205. A REFUND IS WRITTEN DOWN ONCE, HOWEVER OFTEN IT IS PRESSED AND WHOEVER HEARS OF IT FIRST.
//
// One gift of $120 a case, with a stand-in for Stripe that keeps what really went back to each card, honours idempotency
// keys, and can hold or lose an answer. After every case the gift, its refund rows, the person's total, the books, the
// receipts and what QuickBooks would be told are held against the card, and each sentence against what happened.
//   beside()   nothing dropped: tests/money4.test.js, on the shared server
//   dropped()  a lock's connection drops, or a save is refused: tests/fix197-dropped-connection.test.js, on its own database
// Which check goes red for each part taken out: docs/history/FIX-205.md.
"use strict";
const bcrypt = require("bcryptjs");
const stripeLib = require("stripe")("sk_test_dummy");
const { dayOffset } = require("../clock");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 15000) => { for (const t = performance.now(); performance.now() - t < ms; await sleep(20)) { const v = await f(); if (v) return v; } return null; };

// ── Stripe ──
function card() {
  // noCharge: answers come without the charge. late: with the charge as it was before this refund. more: its list of refunds goes on.
  const st = { refunds: [], keys: new Map(), sessions: [], paid: {}, waiting: null, lose: false, noCharge: false, late: false, more: false };
  const stands = pi => st.refunds.filter(r => r.pi === pi && r.status !== "failed");
  st.back = pi => stands(pi).reduce((n, r) => n + r.cents, 0);
  // Every answer waits until open(); inside() counts who is waiting.
  st.hold = () => { let open, n = 0; const p = new Promise(r => { open = r; }); st.waiting = () => { n++; return p; }; return { inside: k => until(() => n >= k), open: () => { st.waiting = null; open(); } }; };
  const js = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  st.answer = async (req, res, body) => {
    const f = new URLSearchParams(body), key = req.headers["idempotency-key"], say = async o => { if (st.waiting) await st.waiting(); return st.lose ? res.destroy() : js(res, 200, o); };
    if (req.method === "POST" && req.url === "/v1/refunds") {
      const pi = f.get("payment_intent"), cents = Number(f.get("amount"));
      // As Stripe's documentation has it: a key asked again gets the first answer, a no included, and never with other details.
      let k = st.keys.get(key);
      if (k && k.body !== body) return js(res, 400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } });
      if (!k) {
        k = { body }; st.keys.set(key, k);
        if (st.paid[pi] != null && st.back(pi) + cents > st.paid[pi]) k.no = { error: { type: "invalid_request_error", message: "Refund amount is greater than unrefunded amount on charge" } };
        else {
          const before = stands(pi), was = st.back(pi), r = { id: `re_${st.refunds.length + 1}`, pi, cents }; st.refunds.push(r);
          const list = st.late ? before : st.more ? [r] : st.refunds.filter(x => x.pi === pi), exp = f.get("expand[0]") || "";
          const charge = { id: `ch_${pi}`, object: "charge", amount_refunded: st.late ? was : st.back(pi),
            ...(exp === "charge.refunds" ? { refunds: { object: "list", has_more: st.more, data: list.map(x => ({ id: x.id, object: "refund", amount: x.cents, status: x.status || "succeeded" })) } } : {}) };
          k.yes = { id: r.id, object: "refund", status: "succeeded", amount: cents, charge: /^charge/.test(exp) && !st.noCharge ? charge : `ch_${pi}` };
        }
      }
      return k.no ? js(res, 400, k.no) : say(k.yes);
    }
    if (req.method === "POST" && req.url === "/v1/checkout/sessions") { const s = { id: `cs_${st.sessions.length + 1}`, object: "checkout.session", status: "open", url: `https://pay.test/${st.sessions.length + 1}` }; st.sessions.push(s); return say({ ...s }); }
    const m = req.url.match(/^\/v1\/checkout\/sessions\/([^/?]+)(\/expire)?/), s = m && st.sessions.find(x => x.id === m[1]);
    if (s) { if (m[2]) s.status = "expired"; return js(res, 200, s); }
    js(res, 404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } });
  };
  return st;
}

function kit({ ok, q, base, st, secret }) {
  let n = 0;
  const tag = require("crypto").randomBytes(3).toString("hex"), one = async (s, p) => (await q(s, p))[0];
  const call = (o, method, url, body) => fetch(base() + url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.token}` }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const K = { ok, q, one, st, call, until, sleep };
  K.org = async () => {
    const id = `org_fix205_${tag}_${++n}`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,stripe_connected,receipts_enabled,legal_name,ein,receipt_address,emails_enabled,onboarded_at)
             VALUES ($1,'Refund Fixture',$2,1,'active','team','America/New_York',NOW(),$3,true,true,'Refund Fixture','84-2917365','1 Main St, Town, NY 10001',true,NOW())`, [id, id.replace(/_/g, "-"), `acct_${id}`]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${id}`, id]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${id}`, id, `${id}@staff.test`, bcrypt.hashSync("loadtest1234", 4)]);
    const o = { id }; o.token = (await call({}, "POST", "/auth/login", { email: `${id}@staff.test`, password: "loadtest1234" })).body.token;
    return o;
  };
  // A made-up person's $120 gift, receipted: by card through Stripe, or a check.
  K.gift = async (o, how = "Card") => {
    const d = `d_${o.id}_${++n}`;
    await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','["donor"]','system:test','t')`, [d, o.id, `Juno Giver ${n}`, `${d}@giver.test`]);
    const r = await call(o, "POST", `/donors/${d}/gifts`, { amount: 120, date: dayOffset(-5), idempotencyKey: d, paymentMethod: how }), id = (r.body.gift || r.body).id;
    if (!id) throw new Error(`no gift: ${JSON.stringify(r)}`);
    const g = { id, d, pi: how === "Card" ? `pi_${d}` : null };
    if (g.pi) { st.paid[g.pi] = 12000; await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [id, g.pi]); }
    await call(o, "POST", `/gifts/${id}/receipt`, { send: false });
    return g;
  };
  // Refund pressed. `left`: what the window showed, in dollars; none is an older tab.
  K.press = (o, g, dollars, left, reason = "Charged twice") => call(o, "POST", `/gifts/${g.id}/refund`, { amount: dollars, reason, ...(g.pi ? { confirmStripe: true, confirmAmount: dollars } : {}), ...(left == null ? {} : { leftCents: left * 100 }) });
  K.inStripe = (g, dollars, status) => st.refunds.push({ id: `re_${st.refunds.length + 1}`, pi: g.pi, cents: dollars * 100, status });   // somebody refunds in Stripe's own page
  K.tell = (o, g, dollars = st.back(g.pi) / 100) => {
    const payload = JSON.stringify({ id: `evt_${tag}_${++n}`, object: "event", type: "charge.refunded", account: `acct_${o.id}`, data: { object: { id: `ch_${g.pi}`, object: "charge", payment_intent: g.pi, amount: 12000, amount_refunded: dollars * 100 } } });
    return fetch(`${base()}/stripe/webhook`, { method: "POST", body: payload, headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret }) } }).then(r => r.status);
  };
  K.see = async g => {
    const x = await one(`SELECT (SELECT amount::float FROM gifts WHERE id=$1) gift, (SELECT refunded_in_full FROM gifts WHERE id=$1) full, (SELECT total_giving::float FROM donors WHERE id=$2) total,
        ARRAY(SELECT -amount::float FROM gifts WHERE refund_of=$1 ORDER BY created_at, id) refunds, COALESCE((SELECT SUM(cents) FROM gift_refund_facts WHERE gift_id=$1 AND reversed_at IS NULL),0)::float / 100 facts,
        (SELECT COALESCE(SUM(CASE WHEN type='expense' THEN -amount ELSE amount END),0)::float FROM fin_transactions WHERE donor_id=$2) books,
        ARRAY(SELECT amount::float FROM receipts WHERE donor_id=$2 AND voided_at IS NULL) receipts`, [g.id, g.d]);
    return { ...x, back: g.pi ? st.back(g.pi) / 100 : null, times: st.refunds.filter(r => r.pi === g.pi).length };
  };
  // The one check: `net` is left of the $120, everywhere. `more` says what else must hold.
  K.foots = async (name, g, net, more = () => true, said) => {
    let r = await K.see(g);
    const rows = r => r.refunds.reduce((a, b) => a + b, 0);
    const good = r => r.total === net && r.books === net && (r.gift || 0) - rows(r) === net && rows(r) + r.facts === 120 - net   // the last is what QuickBooks is told
      && (r.back == null || r.back === 120 - net) && (net || r.gift == null || r.full === true) && (!r.refunds.length || !net || !r.receipts.length || (r.receipts.length === 1 && r.receipts[0] === net)) && (net || !r.receipts.length);
    if (!good(r)) { await sleep(500); r = await K.see(g); }
    ok(name, good(r) && !!more(r), { ...r, said });
  };
  return K;
}
const text = r => (r.body && (r.body.sentence || r.body.error)) || "";
const CHANGED = left => `Something was refunded on this gift after you opened this. ${left ? `$${left} of it is left.` : "Nothing is left to refund."} Nothing was refunded just now. Close this and look at the gift${left ? " before you refund more" : ""}.`;
const ALREADY = d => `$${d} went back to the card, and it is already on this gift. Nothing was written twice.`;
const GONE = d => `$${d} went back to the card, and Steward has already taken this gift off. Nothing was written twice.`;
const UNKNOWN = "Stripe didn't answer, so the refund may or may not have gone through. If it did, Steward records it as soon as Stripe says so. Look at the gift again in a few minutes before you try again.";

async function each(ok, cases) {
  const only = process.env.F205_ONLY;   // some cases, while looking at a failure
  for (const [name, run] of Object.entries(cases)) if (!only || only.split(",").includes(name.split(" ")[0])) await run(name).catch(e => ok(`${name}: ran to the end`, false, String(e.stack).split("\n").slice(0, 4)));
}

async function beside(t) {
  const K = kit(t), { ok, st, q, one, press, tell, inStripe, foots } = K, o = await K.org(), full = r => r.gift === 120;
  await each(ok, {
    "e Stripe's own message arrives before Steward has saved the $50": async name => {
      for (const noCharge of [false, true]) { const g = await K.gift(o), h = st.hold(); st.noCharge = noCharge; const a = press(o, g, 50, 120); await h.inside(1); const m = tell(o, g); await K.sleep(150); h.open(); const r = await a; st.noCharge = false; await m; await foots(`${name}${noCharge ? ", and Stripe leaves the charge out of its answer" : ""}: $70 left`, g, 70, x => full(x) && r.status === 201 && x.times === 1, text(r)); }
    },
    "f the same, all $120": async name => { const g = await K.gift(o), h = st.hold(), a = press(o, g, 120, 120); await h.inside(1); const m = tell(o, g); await K.sleep(150); h.open(); const r = await a; await m; await foots(`${name}: $0`, g, 0, full, text(r)); },
    "g $30 in Steward, then $20 in Stripe's own page": async name => {
      const g = await K.gift(o); await press(o, g, 30, 120); await tell(o, g); inStripe(g, 20); await tell(o, g); await tell(o, g);
      await foots(`${name}: two refunds, $70 left`, g, 70, x => full(x) && x.refunds.join() === "30,20");
      const r = await one("SELECT created_by, refund_reason, created_by_name FROM gifts WHERE refund_of=$1 AND amount=-20", [g.id]);
      ok("g the one made in Stripe says so, and who wrote it", r && r.created_by === "system:stripe-webhook" && !!r.created_by_name && r.refund_reason === "Given back in Stripe", r);
    },
    "h $20 in Stripe's own page, then $30 in Steward": async name => { const g = await K.gift(o); inStripe(g, 20); await tell(o, g); const r = await press(o, g, 30, 100); await tell(o, g); await foots(`${name}: $70 left`, g, 70, x => r.status === 201 && x.gift === 100, text(r)); },
    "i $30 in Steward, then the other $90 in Stripe's own page": async name => { const g = await K.gift(o); await press(o, g, 30, 120); await tell(o, g); inStripe(g, 90); await tell(o, g); await foots(`${name}: $0, not below`, g, 0, full); },
    "j Stripe refunds and its answer is lost": async name => {
      for (const left of [null, 120]) {
        const who = left ? "" : " from an older tab", g = await K.gift(o); st.lose = true; const a = await press(o, g, 50, left); st.lose = false;
        ok(`j${who} she reads that nobody knows yet`, a.status === 502 && text(a) === UNKNOWN, a);
        await tell(o, g); const b = await press(o, g, 50, left);
        await foots(`${name}; its message comes, and she presses again${who}: $70 left`, g, 70, x => x.times === 1, text(b));
        ok(`j${who} and reads what happened`, left ? b.status === 409 && text(b) === CHANGED(70) : b.status === 200 && text(b) === ALREADY(50), b);
        if (left) { const c = await press(o, g, 50, 70); await foots("j a window opened again can refund another $50 the same day", g, 20, x => c.status === 201 && x.times === 2, text(c)); }
      }
      const g = await K.gift(o); st.lose = true; await press(o, g, 50, 120); st.lose = false; const b = await press(o, g, 50, 120); await tell(o, g);
      await foots("j pressed again before Stripe's message: written once, card refunded once", g, 70, x => b.status === 201 && x.times === 1, text(b));
    },
    "k saved, but her screen never hears, and she presses again": async name => {
      for (const how of ["Card", "Check"]) for (const all of [false, true]) {
        const g = await K.gift(o, how), a = await press(o, g, all ? 120 : 50, 120), b = await press(o, g, all ? 120 : 50, 120);
        await foots(`${name} (${how}, ${all ? "all" : "$50"}): once`, g, all ? 0 : 70, x => x.times === (g.pi ? 1 : 0) && x.refunds.length === 1, [a, b].map(text));
        ok(`k (${how}, ${all ? "all" : "$50"}) the second is told what is left, and that nothing was refunded`, b.status === 409 && b.body.error === "refund_changed" && text(b) === CHANGED(all ? 0 : 70), b);
      }
    },
    "l two refunds in Stripe's own page, told in the wrong order": async name => { const g = await K.gift(o); inStripe(g, 30); inStripe(g, 20); await tell(o, g, 50); await tell(o, g, 30); await foots(`${name}: $70 left`, g, 70); },
    "m the second of two told twice at once": async name => { const g = await K.gift(o); inStripe(g, 30); await tell(o, g); inStripe(g, 20); await Promise.all([tell(o, g), tell(o, g)]); await foots(`${name}: $70 left`, g, 70); },
    "n two staff press $50 at the same moment": async name => { const g = await K.gift(o), h = st.hold(), a = press(o, g, 50, 120); await h.inside(1); const b = press(o, g, 50, 120); await K.sleep(150); h.open(); const r = await Promise.all([a, b]); await foots(`${name}: one refund, and the second is asked to look`, g, 70, x => x.times === 1 && r[0].status === 201 && text(r[1]) === CHANGED(70), r.map(text)); },
    "t two honest refunds of $20": async name => { for (const how of ["Card", "Check"]) { const g = await K.gift(o, how), a = await press(o, g, 20, 120), b = await press(o, g, 20, 100); await foots(`${name} (${how}) are both saved`, g, 80, x => x.refunds.join() === "20,20", [a, b].map(text)); } },
    "u refunded, undone, refunded again": async name => {
      const g = await K.gift(o, "Check"), a = await press(o, g, 50, 120), u = await K.call(o, "POST", `/refunds/${a.body.refundId}/undo`, { reason: "A mistake" });
      const stale = await press(o, g, 50, 70);
      ok("u a window opened before the Undo is told the gift changed, not that something was refunded", stale.status === 409 && text(stale) === "This gift changed after you opened this. $120 of it is left to refund. Nothing was refunded just now. Close this and look at the gift before you refund more.", stale);
      const b = await press(o, g, 50, 120); await foots(`${name}: $70 left`, g, 70, x => u.status === 200 && b.status === 201 && x.refunds.length === 1, [a, u, b].map(text));
    },
    // FIX-207 item 5: on main the first Undo answered "Internal server error" and nothing was undone.
    "ad two refunds, undone in the order they were made": async name => {
      const undo = a => K.call(o, "POST", `/refunds/${a.body.refundId}/undo`, { reason: "A mistake" });
      const g = await K.gift(o, "Check"), a = await press(o, g, 50, 120), b = await press(o, g, 20, 70), u = await undo(a);
      await foots(`${name}: the $50 goes, one receipt says $100`, g, 100, x => u.status === 200 && x.refunds.join() === "20" && x.receipts.join() === "100"
        && /^The \$50 refund is undone\. \$20 of the \$120 gift is still refunded\. Receipt #\S+ for \$100 is ready\.$/.test(u.body.sentence), text(u));
      const v = await undo(b);
      await foots("ad then the $20 too: the gift counts in full, one receipt says $120", g, 120, x => v.status === 200 && x.refunds.length === 0 && x.receipts.join() === "120", text(v));
      const all = await K.gift(o, "Check"), c = await press(o, all, 50, 120); await press(o, all, 70, 70); const w = await undo(c);
      await foots("ad the first of two that together were the whole gift: $50 is left, and its receipt says $50, never $120", all, 50, x => w.status === 200 && x.receipts.join() === "50", text(w));
      const back = await K.gift(o, "Check"), d = await press(o, back, 50, 120), e = await press(o, back, 20, 70); await undo(e); const z = await undo(d);
      await foots("ad undone in the other order, the first receipt is live again", back, 120, x => z.status === 200 && x.receipts.join() === "120" && /is live again\.$/.test(z.body.sentence), text(z));
    },
    "v a refund Stripe refuses": async () => { const g = await K.gift(o); st.paid[g.pi] = 1000; const a = await press(o, g, 50, 120); ok("v a refund Stripe refuses keeps its sentence, and nothing is written", a.status === 502 && /^Stripe did not make the refund: .*Nothing was recorded\.$/.test(text(a)) && (await K.see(g)).total === 120, a); },
    "aa Stripe's charge doesn't show the refund it just made": async name => {
      for (const how of ["late", "more"]) {
        const g = await K.gift(o); st[how] = true; const a = await press(o, g, 50, 120); inStripe(g, 20); await tell(o, g, 50); await tell(o, g); const b = await press(o, g, 10, 50); st[how] = false; await tell(o, g);
        await foots(`${name} (${how === "late" ? "as it was before" : "a list that goes on"}): all three are on the gift, $40 left`, g, 40, x => a.status === 201 && b.status === 201 && x.times === 3 && x.refunds.join() === "50,20,10" && x.receipts.join() === "40", [a, b].map(text));
      }
    },
    "ab an earlier refund that failed in Stripe": async name => {
      const g = await K.gift(o); inStripe(g, 50, "failed"); st.lose = true; await press(o, g, 50); st.lose = false; await tell(o, g); const b = await press(o, g, 50);
      await foots(`${name} isn't counted: the real one is written once`, g, 70, () => b.status === 200 && text(b) === ALREADY(50), text(b));
    },
    "ac pressed again with another reason": async name => {
      const g = await K.gift(o); st.lose = true; await press(o, g, 50, 120); st.lose = false; const b = await press(o, g, 50, 120, "Charged twice, she called");
      await foots(`${name}, after an answer that was lost: saved, once`, g, 70, x => b.status === 201 && x.refunds.length === 1, text(b));
      const n = await K.gift(o); st.paid[n.pi] = 1000; await press(o, n, 50, 120); const c = await press(o, n, 50, 120, "Charged twice, she called");
      ok(`${name}, after Stripe's plain no: it still reads as a no`, /^Stripe did not make the refund: /.test(text(c)) && (await K.see(n)).total === 120, c);
    },
    "z a gift staff corrected to $150, then $50 back in Stripe, told twice": async name => {
      const g = await K.gift(o); await q("UPDATE gifts SET amount=150 WHERE id=$1", [g.id]); await q("UPDATE fin_transactions SET amount=150 WHERE gift_id=$1", [g.id]);
      inStripe(g, 50); await tell(o, g); await tell(o, g); const r = await K.see(g); ok(`${name}: $50 comes off, once`, r.total === 100 && r.books === 100 && r.gift === 100 && r.facts === 50, r);
    },
    "w a gift made smaller in Stripe before Steward kept refunds": async name => {
      // Such a gift has no record of the first refund: only its amount says it. Staff refund more, and Stripe's message names both.
      const g = await K.gift(o); inStripe(g, 30); await q("UPDATE gifts SET amount=90 WHERE id=$1", [g.id]); await q("UPDATE fin_transactions SET amount=90 WHERE gift_id=$1", [g.id]);
      const a = await press(o, g, 20, 90); await tell(o, g); const r = await K.see(g);
      ok(`${name}: the old one isn't taken off again`, a.status === 201 && r.total === 70 && r.books === 70 && r.refunds.join() === "20", r);
    },
  });
}

async function dropped(t) {
  const K = kit(t), { ok, st, q, one, press, tell, inStripe, foots } = K, { drop } = t, o = await K.org();
  // The database says no to `table` while fn runs: every time, or only the first `times`.
  const refuse = async (table, when, fn, times = 1e9) => { await q("CREATE SEQUENCE IF NOT EXISTS f205_n"); await q("SELECT setval('f205_n', 1, false)"); await q(`CREATE FUNCTION f205_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('f205_n') <= ${times} THEN RAISE EXCEPTION 'planted' USING ERRCODE='check_violation'; END IF; RETURN NEW; END $$`); await q(`CREATE TRIGGER f205_no BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW ${when} EXECUTE FUNCTION f205_no()`); try { return await fn(); } finally { await q(`DROP TRIGGER f205_no ON ${table}`); await q("DROP FUNCTION f205_no()"); } };
  // The first press waits for Stripe, its lock's connection drops, and `then` runs before Stripe answers.
  const mid = async (g, dollars, then) => { const h = st.hold(), a = press(o, g, dollars, 120); await h.inside(1); const gone = await drop(`gift:${g.id}`); await K.sleep(150); const b = await then(h); h.open(); return { gone, r: [await a, await b.r] }; };
  await each(ok, {
    "a the lock drops while Stripe answers, and the refund is pressed again": async name => {
      for (const all of [false, true]) { const g = await K.gift(o), d = all ? 120 : 50, { gone, r } = await mid(g, d, async h => { const p = press(o, g, d, 120); await h.inside(2); return { r: p }; });
        await foots(`${name} (${all ? "all" : "$50"}): once`, g, 120 - d, x => gone && x.times === 1 && x.refunds.length === 1, r.map(text));
        ok(`a (${all ? "all" : "$50"}) one is recorded, and the other hears it is already there`, r.map(x => x.status).sort().join() === "200,201" && r.some(x => text(x) === ALREADY(d)), r); }
    },
    "b the same, for two different amounts": async name => { const g = await K.gift(o), { r } = await mid(g, 50, async h => { const p = press(o, g, 30, 120); await h.inside(2); return { r: p }; }); await tell(o, g); await foots(`${name}: both are on file once Stripe says so`, g, 40, x => x.times === 2, r.map(text)); },
    "c a check: the lock drops as it is saved, and it is pressed again": async name => {
      for (const all of [false, true]) {
        const g = await K.gift(o, "Check"), d = all ? 120 : 50, c = await t.db.connect(); await c.query("BEGIN"); await c.query("LOCK TABLE gifts IN SHARE MODE");   // both can read, neither can save yet
        const stuck = k => until(async () => (await one("SELECT COUNT(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event<>'advisory'")).n >= k);
        const a = press(o, g, d, 120); await stuck(1); const gone = await drop(`gift:${g.id}`); await K.sleep(150); const b = press(o, g, d, 120); await stuck(2); await c.query("COMMIT"); c.release(); const r = await Promise.all([a, b]);
        await foots(`${name} (${all ? "all" : "$50"}): once`, g, 120 - d, x => gone && x.refunds.length === 1, r.map(text));
        ok(`c (${all ? "all" : "$50"}) one is recorded, and the other is asked to look`, r.map(x => x.status).sort().join() === "201,409" && r.some(x => text(x) === CHANGED(120 - d)), r);
      }
    },
    "p the lock drops, and Stripe's message gets in first": async name => {
      for (const all of [false, true]) for (const noCharge of [false, true]) { const g = await K.gift(o), d = all ? 120 : 50; st.noCharge = noCharge; const { gone, r } = await mid(g, d, async () => ({ r: { status: await tell(o, g) } })); st.noCharge = false;
        await foots(`${name} (${all ? "all" : "$50"}${noCharge ? ", no charge in the answer" : ""}): once`, g, 120 - d, x => gone && x.times === 1 && r[0].status === 200 && text(r[0]) === (all ? GONE : ALREADY)(d), r.map(text)); }
    },
    "q an auction item: the lock drops as its first payment page opens, and Pay is pressed again": async name => {
      const form = (p, b, c) => fetch(t.base() + p, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(c ? { Cookie: c } : {}) }, body: new URLSearchParams(b).toString() });
      const A = (await K.call(o, "POST", "/auctions", { title: "Harvest auction", opensLocal: "2026-01-01T09:00", closesLocal: "2026-01-02T09:00" })).body;
      await q("UPDATE auctions SET opens_at=NOW()-INTERVAL '1 hour', closes_at=NOW()+INTERVAL '1 hour' WHERE id=$1", [A.id]);
      const it = (await K.call(o, "POST", `/auctions/${A.id}/items`, { title: "A painted oar", fmv: "150", startingBid: "100", bidIncrement: "10" })).body;
      const ck = ((await form(`/auction/${A.publicSlug}/register`, { name: "Ada Quill", email: "ada@giver.test", phone: "555-010-2000" })).headers.get("set-cookie") || "").split(";")[0];
      await form(`/auction/${A.publicSlug}/bid`, { itemId: it.id, amount: "250" }, ck); await q("UPDATE auctions SET closes_at=NOW()-INTERVAL '1 second' WHERE id=$1", [A.id]);
      const pay = new URL((await K.call(o, "GET", `/auctions/${A.id}`)).body.items[0].winner.payUrl).pathname, h = st.hold(), a = form(pay, {}); await h.inside(1);
      const gone = await drop(`auction-checkout:${it.id}`); await K.sleep(150); const b = form(pay, {}); await h.inside(2); h.open();
      const r = await Promise.all((await Promise.all([a, b])).map(async x => { const to = x.headers.get("location"); return to.startsWith("/") ? (await fetch(t.base() + to)).text() : to; })), open = st.sessions.filter(s => s.status === "open");
      ok(`${name}: one page can be paid, and it is the one on the item`, gone && st.sessions.length === 2 && open.length === 1 && r.some(x => x === open[0].url) && (await one("SELECT checkout_session_id c FROM auction_items WHERE id=$1", [it.id])).c === open[0].id, { r: r.map(x => x.slice(0, 90)), sessions: st.sessions });
      ok("q the other says a page was just opened", r.some(x => x.includes("A payment page for this item was just opened somewhere else. Finish it there, or try again in a minute.")), r.map(x => x.slice(-600)));
    },
    "s the books refuse the refund's line": async name => { const g = await K.gift(o), a = await refuse("fin_transactions", "WHEN (NEW.amount < 0)", () => press(o, g, 50, 120)); const r = await K.see(g); ok(`${name}: the refund is saved all the same`, a.status === 201 && r.total === 70 && r.books === 120 && r.refunds.join() === "50", { a, r }); },
    "x Stripe refunds, and Steward can't save it": async name => {
      const g = await K.gift(o), a = await refuse("gifts", "", () => press(o, g, 50, 120));
      ok(`${name}: she reads that the money went back and isn't on the gift yet`, a.status === 502 && text(a) === "$50 went back to the card, but Steward couldn't save it just now. Steward records it as soon as Stripe says so. Look at the gift again in a few minutes before you refund more.", a);
      await tell(o, g); await foots("x and Stripe's message records it", g, 70);
    },
    "ba the refund is saved, and its receipt can't be": async name => {
      const number = async g => (await one("SELECT receipt_number n FROM receipts WHERE gift_id=$1 AND voided_at IS NULL", [g.id]) || {}).n;
      const drift = async g => ((await K.call(o, "GET", `/donors/${g.d}/receipts`)).body.find(r => !r.voided_at) || {}).drift;
      for (const how of ["Card", "Check"]) for (const [what, all, when] of [["nothing of it", 0, ""], ["only the new one", 0, "WHEN (NEW.amount = 70)"], ["all of it back", 1, ""]]) {
        const g = await K.gift(o, how), nr = await number(g), d = all ? 120 : 50, a = await refuse("receipts", when, () => press(o, g, d, 120)), r = await K.see(g), w = await drift(g);
        ok(`${name} (${how}, ${what}): she reads that it is recorded, and what is left to do`, a.status === 201 && a.body.voided == null && a.body.receiptLeft === true
          && text(a).startsWith(`Recorded a $${d} refund of the $120 gift${all ? ", refunded in full" : "; $70 remains"}.${how === "Card" ? ` Stripe is refunding $${d} to the card.` : ""} Receipt #${nr} could not be updated just now, so it still says $120. Use "${all ? "Void this receipt" : "Void and reissue"}" beside it on the Giving tab.`), a);
        ok(`ba (${how}, ${what}) the refund is right, the old receipt stands, and the button she is sent to is there`, r.total === 120 - d && r.books === 120 - d && r.refunds.join() === String(d) && r.receipts.join() === "120" && w && w.action === (all ? "Void this receipt" : "Void and reissue"), { r, w });
      }
    },
    "bb the receipt is refused once, and then not": async name => { const g = await K.gift(o), a = await refuse("receipts", "WHEN (NEW.amount = 70)", () => press(o, g, 50, 120), 1); await foots(`${name}: she never hears of it`, g, 70, x => a.status === 201 && !a.body.receiptLeft && x.receipts.join() === "70", text(a)); },
    "bc Stripe's message is saved, and its receipt can't be": async name => {
      const g = await K.gift(o); await press(o, g, 30, 120); inStripe(g, 20); const a = await refuse("receipts", "", () => tell(o, g)), r = await K.see(g);
      ok(`${name}: it isn't asked for again, and the old receipt stands`, a === 200 && r.total === 70 && r.refunds.join() === "30,20" && r.receipts.join() === "90", { a, r });
    },
    "bd the refund is saved, and what Recent changes keeps can't be": async name => { for (const how of ["Card", "Check"]) { const g = await K.gift(o, how), a = await refuse("write_effects", "", () => press(o, g, 50, 120)); await foots(`${name} (${how}): recorded, with its receipt`, g, 70, x => a.status === 201 && x.receipts.join() === "70" && /It could not be added to Recent changes\./.test(text(a)), text(a)); } },
    "y Stripe's message can't be saved": async name => { const g = await K.gift(o); inStripe(g, 50); const a = await refuse("gifts", "", () => tell(o, g)), b = await tell(o, g); await foots(`${name}: Stripe is asked to say it again, and then it is`, g, 70, () => a === 500 && b === 200, { a, b }); },
  });
}
module.exports = { card, beside, dropped };
