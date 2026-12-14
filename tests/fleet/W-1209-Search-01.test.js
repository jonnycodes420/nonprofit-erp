// fleet: "Gift references (G-80B4A3C9), pi_ references, and amounts return 'No matches'." ·
//        "Two anonymized 'Erased person' records are reachable by URL and global search but invisible to Donors list search."
// fixed by: HONEST-11
// inputs: a card gift with a Stripe payment id and a receipt; ⌘K (GET /search) for its G- reference, its pi_ id, its receipt
// number and its amount, as the admin and as a staff member; an erased person searched by name in ⌘K and in the Donors list
//
// HONEST-11 item 5. The confirmation page gives a donor the gift's reference (server/give/confirmation.js giftRef) and
// Stripe names the payment, but search read neither. Both now find their gift, as does a receipt's number. An erased
// person (TRUTH-2) is in no list, and ⌘K listed them: search now leaves them out like the Donors list; their gift stays
// findable as money. Red on main: G-, pi_ and the receipt number found nothing, and ⌘K listed "Erased person".
"use strict";
const { dayOffset } = require("../clock");
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE } = require("../helpers");
const { run, freshOrg, person, give, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209se";
const gifts = r => ((r.body && r.body.results) || []).filter(x => x.kind === "gift").map(x => x.id);
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Search References Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sam Staffer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;

  const d = await person(admin, "Rhea Reference");
  const gid = await give(admin, d, { amount: 37.45, date: dayOffset(-3) });
  const pi = "pi_3Fleet" + gid.slice(-10);
  await q(`UPDATE gifts SET stripe_payment_id = $1 WHERE id = $2 AND org_id = $3`, [pi, gid, ORG]);
  await q(`INSERT INTO receipts (id, org_id, gift_id, donor_id, receipt_number, amount, deductible_amount, snapshot)
           VALUES ('rc_w1209se', $1, $2, $3, '880417', 37.45, 37.45, '{}'::jsonb)`, [ORG, gid, d]).catch(e => ok("setup: a receipt row (" + e.message + ")", false));
  const ref = "G-" + gid.replace(/^g_/, "").slice(0, 8).toUpperCase();

  for (const [who, tok] of [["the admin", admin], ["a staff member", staff]]) {
    ok(`${who}: the gift's reference ${ref} finds it`, gifts(await api("GET", "/search?q=" + encodeURIComponent(ref), tok)).includes(gid));
    ok(`${who}: its lowercase reference finds it too`, gifts(await api("GET", "/search?q=" + encodeURIComponent(ref.toLowerCase()), tok)).includes(gid));
    ok(`${who}: the Stripe payment id finds it`, gifts(await api("GET", "/search?q=" + encodeURIComponent(pi), tok)).includes(gid));
    ok(`${who}: the receipt number finds it`, gifts(await api("GET", "/search?q=880417", tok)).includes(gid));
    ok(`${who}: the amount finds it`, gifts(await api("GET", "/search?q=" + encodeURIComponent("$37.45"), tok)).includes(gid));
  }
  ok("a reference to no gift finds no gift", gifts(await api("GET", "/search?q=G-00000000", admin)).length === 0);

  // An erased person: the one rule, the Donors list's (TRUTH-2).
  const e = await person(admin, "Ezra Erasable");
  const eg = await give(admin, e, { amount: 61.17, date: dayOffset(-2) });
  await q(`UPDATE donors SET name = 'Erased person', email = NULL, erased_at = NOW() WHERE id = $1 AND org_id = $2`, [e, ORG]);
  const people = r => ((r.body && r.body.results) || []).filter(x => x.kind === "person").map(x => x.id);
  const list = await api("GET", "/donors?search=Erased&limit=25", admin);
  const listIds = ((list.body && (list.body.donors || list.body.rows)) || list.body || []).map(x => x.id);
  ok("setup: the Donors list leaves the erased record out", !listIds.includes(e), listIds);
  ok("⌘K leaves the erased record out too", !people(await api("GET", "/search?q=Erased", admin)).includes(e));
  ok("…for a staff member as well", !people(await api("GET", "/search?q=Erased", staff)).includes(e));
  // SAFE-7 item 4 (fleet: "Top search returns the erased $5 gift"): their gift is found by no search. It stays in Posted and every total.
  ok("their gift is found by no search (SAFE-7)", !gifts(await api("GET", "/search?q=" + encodeURIComponent("$61.17"), admin)).includes(eg));
  const byId = await api("GET", `/donors/${e}`, admin);
  ok("the record still opens by its link, marked erased", byId.status === 200 && !!byId.body.erased_at, byId.status);
});
