// tests/fix110-api-door.test.js — FIX-110. THE ONE GUARD THIS BUILD EARNED.
//
//     A GIFT ANOTHER TOOL SENDS IS CHECKED AGAINST WHAT'S ALREADY HERE, AND
//     NEVER OVERWRITES WHAT A PERSON TYPED.
//
// It guards money and donor data. Every row of the brief's table was run against main and seen wrong first.
//
//   §1  a gift that looks like one already here is a question and no gift: typed, from a file, from another key.
//       Two gifts from one key with two references are two gifts
//   §2  both answers: Same gift leaves the count and the total alone; Two gifts adds one, by the key, once in the books.
//       The same request again is the same question, then the gift it became
//   §3  a reference is one gift: another person, amount or date is a 409, by either name for it
//   §4  a person has their blanks filled and keeps what was typed; no email matches name and phone together
//   §5  a date, an amount, a fee or a fund that can't be right is a 422 with a sentence, and writes nothing
//   §6  ten copies at once are one gift, or one question; a check that fails writes nothing and says 503
//   §7  another organization's question can't be opened, and a key without write:gifts gets a 403
//   §9  forty at once are all saved, and another organization's page still opens
//   §8  the questions show on one card, Zapier's once Zapier has used a key, and Home has the line
//
// HOW IT GOES RED: take findSameGifts out of apiSameGift.js (§1, §2, §6); drop `ours` (§1); compare the reference
// alone (§3); put the old UPDATE back (§4); read the amount with Number() (§5); take the lock out (§6).
//
// Standard scratch stack (tests/README.md).

const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, api, q, closeDb } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const A = "org_fix110a", B = "org_fix110b", PW = bcrypt.hashSync("loadtest1234", 10);

async function purge(org) {
  const rows = await q(`SELECT DISTINCT tc.table_name AS t FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name
     WHERE tc.constraint_type='FOREIGN KEY' AND ccu.table_name='orgs'`);
  for (let pass = 0; pass < 4; pass++)
    for (const { t } of [...rows, { t: "gift_duplicate_questions" }]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [org]).catch(() => {});
}
const json = v => JSON.stringify(v);

(async () => {
  const tok = {};
  for (const o of [A, B]) {
    await purge(o);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$1,$1,1,'active','team')`, [o]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')`, ["u_" + o, o, `${o}@fix110.local`, PW]);
    tok[o] = await login(`${o}@fix110.local`);
  }
  const ALL = ["read:people", "write:people", "read:gifts", "write:gifts", "read:funds"];
  const key = async (scopes = ALL, org = A) => { const r = await api("POST", "/api-keys", tok[org], { name: "Form " + scopes.length, scopes }); return { ...r.body, id: r.body.id }; };
  const send = async (k, path, body, ua) => {
    const r = await fetch(`${BASE}/api/v1${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "x-api-key": k.key, ...(ua ? { "User-Agent": ua } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const k1 = await key(), k2 = await key();
  const person = async (body, k = k1) => (await send(k, "/people", body)).body.data.id;
  const gift = (body, k = k1) => send(k, "/gifts", body);
  const typed = async (id, amount, date) => { const r = await api("POST", `/donors/${id}/gifts`, tok[A], { amount, date, type: "check" }); if (r.status >= 300) throw new Error("typed: " + r.text); };
  const giftsOf = id => q(`SELECT id, amount::float AS amount, date, external_id, also_external_ids, idempotency_key, payment_method, processor_fee_amount::float AS fee, processor_fee_source AS fee_source, created_by FROM gifts WHERE donor_id=$1 ORDER BY created_at, id`, [id]);
  const open = async (org = A) => (await api("GET", "/giving-sources/duplicates", tok[org])).body.questions.filter(x => x.door === "api");
  const answer = (id, how, org = A) => api("POST", `/giving-sources/duplicates/${id}/${how}`, tok[org], {});

  // ── §1 · ASKED, NOT ADDED ───────────────────────────────────────────────
  const chen = await person({ name: "Dr. Margaret Chen", phone: "555-1000", email: "chen@fix110.test" });
  await typed(chen, 150, "2026-12-24");
  const first = { personId: chen, amount: 150, date: "2026-12-25", idempotencyKey: "order-1", fee: 4.65, notes: "from the form" };
  const r1 = await gift(first);
  ok("§1 the gift she typed, sent by a tool, is a 202 and a question", r1.status === 202 && r1.body.data === null && r1.body.question === true && /nothing was added/.test(r1.body.message), r1);
  ok("§1 …and says nothing about the donor or the gift", !/Chen|150|Rosa/.test(json(r1.body)), r1.body);
  ok("§1 …and adds no gift", (await giftsOf(chen)).length === 1, await giftsOf(chen));
  const [q1 = {}] = await open();
  ok("§1 the question names the gift that is here", (await open()).length === 1 && /same \$150 gift Rosa Admin entered by hand, dated Dec 24/.test(q1.sentence) && q1.donorId === chen, q1);
  const again1 = await gift(first);
  ok("§1 the same request again is the same question", again1.status === 202 && (await open()).length === 1, again1);
  const drive = await person({ name: "Ben Drive", email: "drive@fix110.test" });
  const [d1, d2] = [await gift({ personId: drive, amount: 25, date: "2026-12-05", idempotencyKey: "a-1" }), await gift({ personId: drive, amount: 25, date: "2026-12-05", idempotencyKey: "a-2" })];
  const d3 = await gift({ personId: drive, amount: 25, date: "2026-12-06", paymentId: "pay-3" });
  ok("§1 one key, different references: every one is a gift", [d1, d2, d3].every(r => r.status === 201) && (await giftsOf(drive)).length === 3, [d1, d2, d3]);
  const other = await gift({ personId: drive, amount: 25, date: "2026-12-05", idempotencyKey: "b-1" }, k2);
  ok("§1 another key's copy is asked about", other.status === 202 && (await giftsOf(drive)).length === 3, other);
  const bare = await person({ name: "Bare Sender", email: "bare@fix110.test" });
  const b1 = await gift({ personId: bare, amount: 40, date: "2026-12-05" }), b2 = await gift({ personId: bare, amount: 40, date: "2026-12-05" }), b3 = await gift({ personId: bare, amount: 40, date: "2026-12-05" });
  ok("§1 with no reference the first is a gift, and the second and third are one question", b1.status === 201 && b2.status === 202 && b3.status === 202
    && (await giftsOf(bare)).length === 1 && (await open()).filter(x => x.donorId === bare).length === 1, [b1, b2, b3]);
  const [asks] = await q(`SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1 AND action='asked'`, [A]);
  ok("§1 the audit log says a question was asked, never that a gift was made", asks.n >= 3, asks);

  // ── §2 · THE TWO ANSWERS ────────────────────────────────────────────────
  const home = async () => { const [x] = await q(`SELECT gift_count, total_giving::float AS total FROM donors WHERE id=$1`, [chen]); return x; };
  const before = await home(), same = await answer(q1.id, "same-gift"), after = await home();
  const [kept] = await giftsOf(chen);
  ok("§2 Same gift: the count and the total don't change", same.status === 200 && json(before) === json(after) && (await giftsOf(chen)).length === 1, { same: same.body, before, after });
  ok("§2 …the reference and the fee are on her gift, and its day is still hers", json(kept).includes("order-1") && kept.fee === 4.65 && kept.fee_source === "provider" && kept.date.startsWith("2026-12-24"), kept);
  const settled = await gift(first);
  ok("§2 …and the same request now answers with that gift", settled.status === 200 && settled.body.duplicate === true && settled.body.data.id === kept.id, settled);
  const next = await gift({ ...first, idempotencyKey: "order-2" });
  ok("§2 …and that key's next payment is its own gift", next.status === 201, next);
  const pat = await person({ name: "Pat Twice", email: "pat@fix110.test" });
  await typed(pat, 60, "2026-12-20");
  const second = { personId: pat, amount: 60, date: "2026-12-21", paymentId: "evt_9", paymentSource: "Every.org", idempotencyKey: "run-1" };
  await gift(second);
  const [q2 = {}] = (await open()).filter(x => x.donorId === pat), two = await answer(q2.id, "keep-both"), rows = await giftsOf(pat), mine = rows.find(g => g.external_id) || { date: "" };
  ok("§2 Two gifts: one is added, for the right person and day, by the key", two.status === 200 && rows.length === 2 && mine.date.startsWith("2026-12-21") && mine.created_by === "system:api/" + k1.id
    && mine.external_id === `api:${k1.id}:evt_9` && mine.idempotency_key === `api:${k1.id}:#run-1` && mine.payment_method === "Every.org" && mine.fee_source === null, { two: two.body, rows });
  const [who] = await q(`SELECT status, resolved_by_name FROM gift_duplicate_questions WHERE id=$1`, [q2.id]);
  ok("§2 …and who answered is kept", who.status === "kept_both" && /Rosa Admin/.test(who.resolved_by_name), who);
  const [books] = await q(`SELECT COUNT(*)::int n FROM fin_transactions WHERE org_id=$1 AND gift_id=$2`, [A, mine.id]);
  ok("§2 …once in the books", books.n === 1, books);
  const replay = await gift({ ...second, idempotencyKey: "run-2" });
  ok("§2 …and the same payment again answers with it, whatever the run is called", replay.status === 200 && replay.body.duplicate === true && replay.body.data.id === mine.id && (await giftsOf(pat)).length === 2, replay);
  ok("§2 a question is answered once", (await answer(q2.id, "same-gift")).status === 409);
  const [qb = {}] = (await open()).filter(x => x.donorId === bare);
  await answer(qb.id, "keep-both");
  const b4 = await gift({ personId: bare, amount: 40, date: "2026-12-05" });
  ok("§2 with no reference too: Two gifts, then the same request is that gift", (await giftsOf(bare)).length === 2 && b4.status === 200 && b4.body.duplicate === true, b4);
  const tr = await person({ name: "Trashed Later", email: "later@fix110.test" });
  await typed(tr, 70, "2026-12-20"); await gift({ personId: tr, amount: 70, date: "2026-12-20", idempotencyKey: "tr-1" });
  await api("DELETE", `/donors/${tr}`, tok[A], {});
  const [qt = {}] = (await open()).filter(x => x.donorId === tr), hidden = await answer(qt.id, "keep-both");
  ok("§2 a person in the Trash since: no gift is hidden there, and she is told why", hidden.status === 409 && /Trash/.test(hidden.body.message) && (await giftsOf(tr)).length === 1, hidden.body);

  // ── §3 · A REFERENCE IS ONE GIFT ────────────────────────────────────────
  const bo = await person({ name: "Bo Harlan", email: "bo@fix110.test" });
  const x1 = await gift({ personId: drive, amount: 50, date: "2026-11-01", idempotencyKey: "X" });
  const x2 = await gift({ personId: bo, amount: 75, date: "2026-11-01", idempotencyKey: "X" });
  ok("§3 the same reference for another person is a 409 that says so", x1.status === 201 && x2.status === 409 && x2.body.message === "That reference was already used for a different gift. Send a new one." && !json(x2.body).includes(x1.body.data.id), x2);
  const off = [{ amount: 50.01 }, { date: "2026-11-02" }, { amount: 50, date: "2026-11-01", paymentId: "P-other" }];
  const got = []; for (const o of off) got.push((await gift({ personId: drive, amount: 50, date: "2026-11-01", idempotencyKey: "X", ...o })).status);
  ok("§3 another cent or another day is a 409, and naming the payment on a retry is still that gift", json(got) === "[409,409,200]", got);
  const xs = await gift({ personId: drive, amount: "50.00", date: "2026-11-01", idempotencyKey: "X" });
  ok("§3 the same gift again is a 200 and the first gift", xs.status === 200 && xs.body.duplicate === true && xs.body.data.id === x1.body.data.id && (await giftsOf(bo)).length === 0, xs);
  const p1 = await gift({ personId: bo, amount: 10, date: "2026-10-01", paymentId: "P1", idempotencyKey: "same-order" }), p2 = await gift({ personId: bo, amount: 10, date: "2026-10-01", paymentId: "P2", idempotencyKey: "same-order" });
  ok("§3 one order number on two payments is a 409, never a lost payment", p1.status === 201 && p2.status === 409, [p1, p2]);
  const theirs = await gift({ personId: bo, amount: 11, date: "2026-10-05", paymentId: "P1" }, k2);
  ok("§3 a payment ID belongs to its own key", theirs.status === 201, theirs);

  // REVIEW 1: what she corrected, what was sent with two names, and two tools with one order number
  const zed = await person({ name: "Zed Edited", email: "zed@fix110.test" }), z = { personId: zed, amount: 40, date: "2026-12-10", idempotencyKey: "z-1" };
  const z1 = await gift(z), fixed = await api("PUT", `/gifts/${z1.body.data.id}`, tok[A], { amount: 45, date: "2026-12-01" }), z2 = await gift(z);
  ok("§3 a gift she corrected, sent again unchanged, is still that gift and keeps her correction", fixed.status === 200 && z2.status === 200 && z2.body.data.id === z1.body.data.id && z2.body.data.amount === 45 && (await giftsOf(zed)).length === 1, { fixed: fixed.status, z2 });
  ok("§3 …and the reference on what the gift says now is another gift", (await gift({ ...z, amount: 45, date: "2026-12-01" })).status === 409);
  const both = await person({ name: "Bea Both", email: "both@fix110.test" }), names = { personId: both, amount: 51, date: "2026-12-10" };
  await typed(both, 51, "2026-12-10"); await gift({ ...names, paymentId: "bP", idempotencyKey: "bK" });
  const half = await gift({ ...names, idempotencyKey: "bK" });
  ok("§3 a question is found by either name", half.status === 202 && (await open()).filter(x => x.donorId === both).length === 1, half);
  await answer((await open()).find(x => x.donorId === both).id, "same-gift");
  const either = [await gift({ ...names, idempotencyKey: "bK" }), await gift({ ...names, paymentId: "bP" })];
  ok("§3 …and after Same gift, so is the gift", either.every(r => r.status === 200 && r.body.duplicate) && (await giftsOf(both)).length === 1, either);
  const added = [await gift({ ...names, date: "2026-07-01", idempotencyKey: "late" }), await gift({ ...names, date: "2026-07-01", idempotencyKey: "late", paymentId: "lateP" }), await gift({ ...names, date: "2026-07-01", paymentId: "lateP" })];
  ok("§3 a name that came later finds it too", json(added.map(r => r.status)) === "[201,200,200]", added);
  const ann = await person({ name: "Ann Order", email: "ann@fix110.test" }), abe = await person({ name: "Abe Order", email: "abe@fix110.test" });
  await typed(ann, 61, "2026-12-10"); await gift({ personId: ann, amount: 61, date: "2026-12-10", idempotencyKey: "1001" });
  const theirs1001 = await gift({ personId: abe, amount: 98, date: "2026-12-10", idempotencyKey: "1001" }, k2);
  const pair = [await gift({ personId: ann, amount: 5, date: "2026-01-05", idempotencyKey: "1002" }), await gift({ personId: abe, amount: 7, date: "2026-01-05", idempotencyKey: "1002" }, k2)];
  const k3 = await key(), newKey = [await gift({ personId: ann, amount: 5, date: "2026-01-05", idempotencyKey: "1002" }, k3), await gift({ personId: ann, amount: 5, date: "2026-01-06", idempotencyKey: "1002" }, k3)];
  ok("§3 an order sent again with a replaced key is the same gift; on another day it is asked about", newKey[0].status === 200 && newKey[0].body.data.id === pair[0].body.data.id && newKey[1].status === 202, newKey);
  ok("§3 two tools may both have an order 1001", theirs1001.status === 201 && pair.every(r => r.status === 201), [theirs1001, pair]);
  const qa = (await open()).find(x => x.donorId === ann), twoA = await answer(qa.id, "keep-both");
  ok("§3 …and Two gifts adds the one she was asked about, never answering with the other", twoA.status === 200 && twoA.body.duplicate === false && (await giftsOf(ann)).length === 3 && (await giftsOf(ann)).some(g => g.id === twoA.body.giftId), twoA.body);
  const was = await gift({ personId: abe, amount: 17, date: "2026-03-03", idempotencyKey: "old-7" });
  await q(`UPDATE gifts SET idempotency_key='old-7', api_sent=NULL WHERE id=$1`, [was.body.data.id]);   // as this door wrote it before
  const old = await gift({ personId: abe, amount: 17, date: "2026-03-03", idempotencyKey: "old-7" });
  ok("§3 a gift this key sent before this build is still known by its order number", old.status === 200 && old.body.data.id === was.body.data.id, old);
  const big = { personId: abe, amount: 30000000, date: "2026-12-10" };
  await gift({ ...big, idempotencyKey: "big" }, k2);
  const bigAsk = await gift({ ...big, idempotencyKey: "big-2" }), qBig = (await open()).find(x => x.donorId === abe) || {};
  ok("§3 thirty million dollars can be asked about, to the cent", bigAsk.status === 202 && qBig.amountCents === 3000000000, { bigAsk, qBig });
  await answer(qBig.id, "same-gift");

  const kMid = await key(), mid = (await send(kMid, "/people", { name: "Mia Middle", email: "middle@fix110.test" })).body.data.id, halfway = { personId: mid, amount: 34, date: "2026-12-10", paymentId: "mid" };
  await typed(mid, 34, "2026-12-10"); await gift(halfway, kMid);
  const qMid = (await open()).find(x => x.donorId === mid), refMid = (await q(`SELECT external_key FROM gift_duplicate_questions WHERE id=$1`, [qMid.id]))[0].external_key;
  await q(`UPDATE gifts SET external_id=$1 WHERE id=$2`, [refMid, qMid.existingGiftId]);   // Same gift is half way: the reference is on her gift, the question still open
  const inBetween = await gift(halfway, kMid);
  ok("§3 sent again while Same gift is being saved, it is that gift, and no tool is told to send a new reference", inBetween.status === 200 && inBetween.body.duplicate === true && inBetween.body.data.id === qMid.existingGiftId, inBetween);
  await q(`UPDATE gifts SET external_id=NULL WHERE id=$1`, [qMid.existingGiftId]); await answer(qMid.id, "same-gift");
  const rae = await person({ name: "Rae Race", email: "race@fix110.test" }), race = { personId: rae, amount: 33, date: "2026-12-10", paymentId: "rc" };
  await typed(rae, 33, "2026-12-10"); await gift(race);
  const qRace = (await open()).find(x => x.donorId === rae), all = await Promise.all([answer(qRace.id, "keep-both"), answer(qRace.id, "same-gift"), ...Array.from({ length: 6 }, () => gift(race))]);
  ok("§3 both answers and six retries at once: one answer stands, and no retry is told to send a new reference", all.slice(0, 2).map(r => r.status).sort().join() === "200,409" && all.slice(2).every(r => [200, 202].includes(r.status))
    && [1, 2].includes((await giftsOf(rae)).length) && (await open()).every(x => x.donorId !== rae), all.map(r => r.status));

  // ── §4 · FILLED IN, NEVER OVERWRITTEN ───────────────────────────────────
  const [upd0] = await q(`SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1 AND action='updated'`, [A]);
  const over = await send(k1, "/people", { name: "m chen", phone: "999", email: "CHEN@fix110.test" });
  ok("§4 what she typed stays, and the answer names it", over.status === 200 && over.body.created === false && over.body.data.name === "Dr. Margaret Chen" && over.body.data.phone === "555-1000" && json(over.body.kept) === json(["name", "phone"]), over);
  const fill = await send(k1, "/people", { name: "Dr. Margaret Chen", phone: "555 1000", email: "chen@fix110.test", city: "Lexington", zip: "40502" });
  ok("§4 blanks are filled", fill.body.data.city === "Lexington" && fill.body.data.zip === "40502" && json(fill.body.kept) === "[]", fill);
  await new Promise(r => setTimeout(r, 400));
  const [upd1] = await q(`SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1 AND action='updated'`, [A]);
  ok("§4 only the one that changed something is in the history", upd1.n - upd0.n === 1, { upd0, upd1 });
  await person({ name: "Ada Place", email: "place@fix110.test", city: "Lexington", state: "KY" });
  const place = await send(k1, "/people", { name: "Ada Place", email: "place@fix110.test", city: "Portland", state: "OR", zip: "97201" });
  ok("§4 half of another address is never mixed in", place.body.data.city === "Lexington" && !place.body.data.zip && json(place.body.kept) === json(["city", "state", "zip"]), place);
  const n1 = await person({ name: "No Email", phone: "(555) 010-0199" }), n2 = await person({ name: "no email", phone: "5550100199" });
  const n3 = await person({ name: "No Email", phone: "555-010-0200" }), n4 = await person({ name: "No Email" });
  ok("§4 no email: the same name and phone is that person; another phone, or a name alone, is not", n1 === n2 && new Set([n1, n3, n4]).size === 3, [n1, n2, n3, n4]);
  await q(`UPDATE donors SET phone='555-010-0199' WHERE id=$1`, [n3]);
  ok("§4 two who fit: nobody is guessed", ![n1, n3].includes(await person({ name: "No Email", phone: "555-010-0199" })));
  await q(`UPDATE donors SET do_not_email=true WHERE id=$1`, [bo]); await api("DELETE", `/donors/${bo}`, tok[A], {});
  const back = await send(k1, "/people", { name: "Bo Harlan", email: "bo@fix110.test" }), [mark] = await q(`SELECT do_not_email FROM donors WHERE id=$1`, [back.body.data.id]);
  ok("§4 somebody in the Trash isn't brought back, and the new record keeps their do not email", back.status === 201 && back.body.data.id !== bo && mark.do_not_email === true, { back: back.body, mark });
  const lost = await send(k1, "/people/d_nobody");
  ok("§4 a person who isn't here is a 404 with a sentence", lost.status === 404 && lost.body.error === "not_found" && /no such person/.test(lost.body.message), lost);

  // ── §5 · BAD INPUT ──────────────────────────────────────────────────────
  const count = async () => (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [A]))[0].n, n0 = await count();
  const good = { personId: drive, amount: 33, date: "2026-09-01" };
  const AMT = "Send the amount in dollars and cents, like 25.00.";
  for (const [what, body, says] of [
    ["Feb 31", { date: "2026-02-31" }, "That date isn't a real day. Send it as YYYY-MM-DD."], ["month 13", { date: "2026-13-01" }, "That date isn't a real day. Send it as YYYY-MM-DD."],
    ["another way round", { date: "12/01/2026" }, "A gift needs a date as YYYY-MM-DD."],
    ["a tenth of a cent", { amount: 0.001 }, AMT], ["three decimals", { amount: 25.999 }, AMT], ["three decimals as words", { amount: "1025.999" }, AMT], ["words", { amount: "abc" }, AMT], ["nothing", { amount: 0 }, AMT],
    ["below nothing", { amount: -5 }, "The amount can't be negative."], ["past the cap", { amount: 1e12 }, "The most the amount can be is $100,000,000."],
    ["euros", { amount: "75 EUR" }, AMT], ["another currency first", { amount: "GBP 75" }, AMT], ["5k", { amount: "5k" }, AMT],
    ["a fee in thousandths", { fee: 1.055 }, "Send the fee in dollars and cents, like 1.05."], ["a fee past the gift", { fee: 34 }, "The fee can't be more than the gift."],
    ["a fund from nowhere", { fundId: "ff_nobody" }, "Steward has no such fund for this organization."],
  ]) { const r = await gift({ ...good, ...body }); ok(`§5 ${what} is a 422 with a sentence`, r.status === 422 && r.body.message === says, r); }
  const [fundB] = await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ('ff_fix110b',$1,'Their Fund') RETURNING id`, [B]);
  const may = await gift({ ...good, fundId: fundB.id }), mayNot = await gift({ ...good, fundId: fundB.id }, await key(["write:gifts"]));
  ok("§5 another organization's fund: refused, and ours are named only to a key that may read them", may.status === 422 && Array.isArray(may.body.funds) && may.body.funds.length > 0 && !json(may.body).includes("Their Fund")
    && mayNot.status === 422 && !mayNot.body.funds, { may: may.body, mayNot: mayNot.body });
  ok("§5 none of them wrote a gift", await count() === n0, { n0, now: await count() });
  const later = await gift({ ...good, date: "2027-11-30", amount: "1,250.50", fee: 0, idempotencyKey: "later" }), g5 = (await giftsOf(drive)).find(g => String(g.idempotency_key).endsWith("#later"));
  const noise = await gift({ ...good, date: "2026-08-01", amount: 1.1 + 1.1 + 1.1, idempotencyKey: "noise" });
  ok("§5 a script's 3.3000000000000003 is $3.30", noise.status === 201 && noise.body.data.amount === 3.3, noise);
  ok("§5 a day still to come is allowed, and a fee of nothing somebody stated is kept as said", later.status === 201 && g5.amount === 1250.5 && g5.fee === 0 && g5.fee_source === "provider", { later, g5 });

  // ── §6 · AT ONCE, AND A CHECK THAT FAILS ────────────────────────────────
  const ten = async body => (await Promise.all(Array.from({ length: 10 }, () => gift(body)))).map(r => r.status).sort();
  const rush = await person({ name: "Rush One", email: "rush@fix110.test" });
  const t1 = await ten({ personId: rush, amount: 80, date: "2026-12-10", idempotencyKey: "rush" });
  ok("§6 ten at once make one gift", (await giftsOf(rush)).length === 1 && t1.filter(s => s === 201).length === 1 && t1.filter(s => s === 200).length === 9, t1);
  const rush2 = await person({ name: "Rush Two", email: "rush2@fix110.test" });
  await typed(rush2, 80, "2026-12-10");
  const t2 = await ten({ personId: rush2, amount: 80, date: "2026-12-10", idempotencyKey: "rush2" });
  ok("§6 ten at once of one she typed make one question", (await giftsOf(rush2)).length === 1 && t2.every(s => s === 202) && (await open()).filter(x => x.donorId === rush2).length === 1, t2);
  const same10 = await Promise.all(Array.from({ length: 10 }, () => send(k1, "/people", { name: "Ten Copies", email: "ten@fix110.test" })));
  ok("§6 ten of one person at once make one person", new Set(same10.map(r => r.body.data.id)).size === 1, same10.map(r => r.status));
  const DOOR = require("../server/connections/apiSameGift");
  let wrote = 0;
  const quiet = console.error; console.error = () => {};
  DOOR.mount({ query: async () => { throw new Error("down"); }, run: async () => { wrote++; }, recordGift: async () => { wrote++; return {}; }, emitWebhook: async () => {} });
  const down = await DOOR.take({ orgId: A, key: { id: "k", name: "k" }, person: { id: drive }, g: { personId: drive, cents: 100, date: "2026-01-01" } });
  console.error = quiet;
  ok("§6 a check that fails is a 503 with a sentence, and nothing is written", down.status === 503 && /nothing was added/.test(down.body.message) && wrote === 0, { down, wrote });

  // ── §7 · WHOSE ──────────────────────────────────────────────────────────
  const [qr = {}] = (await open()).filter(x => x.donorId === rush2);
  ok("§7 another organization can't see or answer it", (await open(B)).length === 0 && (await answer(qr.id, "same-gift", B)).status === 404 && (await answer(qr.id, "keep-both", B)).status === 404 && (await giftsOf(rush2)).length === 1);
  const noWrite = await gift({ personId: rush2, amount: 80, date: "2026-12-10" }, await key(["read:gifts", "write:people"]));
  ok("§7 a key without write:gifts is a 403", noWrite.status === 403 && noWrite.body.required === "write:gifts", noWrite);

  // ── §8 · WHERE SHE LOOKS ────────────────────────────────────────────────
  const door = async (org = A) => (await api("GET", "/connections", tok[org])).body.apiDoor, line = async (org = A) => (await api("GET", "/home/cards", tok[org])).body.connections.find(c => c.id === "api");
  const n = (await open()).length, [d8, h8] = [await door(), await line()];
  ok("§8 the API keys card and Home say how many wait", d8.questions === n && d8.card === "api" && h8 && h8.label === "API keys" && h8.words === `Needs you · ${n} questions` && h8.state === "attention", { n, d8, h8 });
  await send(k2, "/me", null, "Zapier"); await new Promise(r => setTimeout(r, 300));
  const [d9, h9] = [await door(), await line()];
  ok("§8 once Zapier has used a key they are on Zapier's card, and only there", d9.card === "zapier" && d9.questions === n && h9.label === "Zapier", { d9, h9 });
  ok("§8 nothing waiting: no line on Home", (await door(B)).questions === 0 && !(await line(B)), await line(B));

  // ── §9 · FORTY AT ONCE ──────────────────────────────────────────────────
  const k9 = await key(), quick = AbortSignal.timeout(20000), burst = await person({ name: "Burst One", email: "burst@fix110.test" });
  const forty = Promise.all(Array.from({ length: 40 }, (_, i) => fetch(`${BASE}/api/v1/gifts`, { method: "POST", signal: quick, headers: { "Content-Type": "application/json", "x-api-key": k9.key },
    body: json({ personId: burst, amount: 10 + i, date: "2026-06-06", idempotencyKey: "burst-" + i }) }).then(r => r.status, () => "too slow")));
  await new Promise(r => setTimeout(r, 300));
  const t0 = performance.now(), page = await api("GET", "/donors?limit=5", tok[B]), pageMs = performance.now() - t0, done = await forty;
  ok("§9 forty gifts at once are all saved, and nobody else waits for them", done.every(s => s === 201) && (await giftsOf(burst)).length === 40 && page.status === 200 && pageMs < 3000, { done: [...new Set(done)], n: (await giftsOf(burst)).length, pageMs });

  await api("DELETE", `/gifts/${qBig.existingGiftId}`, tok[A]);
  await api("DELETE", `/gifts/${g5.id}`, tok[A]);   // the one dated ahead: the truth check adds the ledger by hand, days to come included
  await assertSurfacesAgree(A, { token: tok[A] });
  ok("every screen agrees on the money afterwards", true);
  await purge(A); await purge(B);
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
