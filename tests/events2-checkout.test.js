// tests/events2-checkout.test.js — EVENTS-2. THE ONE GUARD THIS BUILD EARNED.
//
// EVENTS-1 refused to take a card on the public event page, and said why in
// the code: "a page that takes a card and does not reliably finish the
// registration charges somebody for a seat they do not get". This build takes
// the card. So the two things that would make that refusal right are the two
// things pinned here:
//
//   1. A CHECKOUT THAT NEVER COMPLETES CONFIRMS NO REGISTRATION and gives its
//      seats back. No attendee, no gift, and the places are on sale again once
//      the hold runs out.
//   2. A TAMPERED PRICE STILL CHARGES THE EVENT'S PRICE. The page may post any
//      amount it likes; the server prices from the level, and the member price
//      is applied only when the server itself finds a current membership.
//
// HOW IT WOULD GO RED. Move the registration out of the webhook and into the
// checkout route; drop the hold from the capacity sum; read `amount` from the
// body for an event ticket; or trust a client-sent "I am a member". Each one
// turns a different assertion below red. (Verified by planting the first and
// the third.)
//
// It runs against the scratch server + scratch Postgres, never production.
const http = require("http");
const Stripe = require("stripe");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, api, q, closeDb, STRIPE_MOCK_PORT, SINK_PORT, civilPlusDays, mailTypesOn, waitFor } = require("./helpers");

const ORG = "org_ev2", ACCT = "acct_ev2", EVENT = "ev_ev2", SLUG = "ev2-shore-run-test";
const LEVEL = "evl_ev2_adult";
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const stripeLib = new Stripe("sk_test_dummy");

// What the mock was ASKED to charge. The tamper assertion reads this, because
// the only honest place to check the price is the request that reaches Stripe.
const seen = [];
let mock, sinkSrv;
function startStripeMock(port = STRIPE_MOCK_PORT) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (/\/v1\/checkout\/sessions/.test(req.url) && req.method === "POST") {
          const p = new URLSearchParams(b);
          const id = "cs_test_" + Math.random().toString(36).slice(2, 12);
          seen.push({ id, unitAmount: Number(p.get("line_items[0][price_data][unit_amount]")),
                      name: p.get("line_items[0][price_data][product_data][name]"),
                      metadata: Object.fromEntries([...p.entries()]
                        .filter(([k]) => k.startsWith("metadata["))
                        .map(([k, v]) => [k.slice(9, -1), v])) });
          res.end(JSON.stringify({ id, object: "checkout.session", url: "https://checkout.stripe.test/" + id }));
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(port, () => resolve(srv));
  });
}

async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(BASE + "/stripe/webhook", {
    method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}
const settle = (ms = 900) => new Promise(r => setTimeout(r, ms));

// FIX-65: with mail on, sends leave rows (the mail log, the mail types, held lines) that keep the org from being
// deleted, so every table with an org_id is emptied first, as tests/fleet/lib/org.js freshOrg does.
let ORG_TABLES = null;
async function wipeOrg(id) {
  if (!ORG_TABLES) ORG_TABLES = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of ORG_TABLES) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) return;
  }
}
async function reset() {
  const CHILD = ["event_seat_holds", "event_waitlist", "event_attendees", "event_levels", "events",
    "memberships", "membership_levels", "receipts", "fin_audit_log", "fin_transactions", "ledger_post_batches", "gifts",
    "interactions", "notification_sends", "recurring_subscriptions", "tasks", "threads"];
  for (const t of CHILD) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (const t of ["donors", "campaigns", "fin_funds", "accounts", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await wipeOrg(ORG);
  // FIX-65 item 2: mail on, from a verified domain of the org's own, so the confirmation's From can be read.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,
                             stripe_account_id,stripe_connected,emails_enabled,onboarded_at,receipt_address,
                             sending_domain,sending_domain_status,sending_from_email)
           VALUES ($1,'Shore Run Trust','ev2-shore',1,'active','growth',$2,true,true,NOW(),'1 Harbour Road, Shoreham',
                   'shorerun.test','verified','hello@shorerun.test')`, [ORG, ACCT]);
  await mailTypesOn(ORG, "everyone");
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ('u_ev2',$1,'ev2@test.local',$2,'Ev2 Admin','admin')`, [ORG, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type) VALUES ('acc_ev2',$1,'4010','Contributions','revenue')`, [ORG]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_ev2',$1,'General',false)`, [ORG]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,location,created_by,created_by_name)
           VALUES ($1,$2,'Shore Run','other', CURRENT_DATE + 30, 'upcoming', $3, 'The shore', 'u_ev2','Ev2 Admin')`,
    [EVENT, ORG, SLUG]);
  // $40 a place, $10 of it is what they get on the day, $30 for a member,
  // and there are exactly THREE places — so a hold is visible in the count.
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,member_price,capacity,position,created_by,created_by_name)
           VALUES ($1,$2,$3,'ticket','Adult entry',40,10,30,3,0,'u_ev2','Ev2 Admin')`, [LEVEL, ORG, EVENT]);
}

const form = body => fetch(`${BASE}/e/${SLUG}/checkout`, {
  method: "POST", redirect: "manual",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(body).toString(),
});

const holds = () => q(
  `SELECT id, qty, confirmed_at, expires_at FROM event_seat_holds WHERE org_id=$1 ORDER BY created_at`, [ORG]);
const attendees = () => q(
  `SELECT id, name, email, quantity, registration_gift_id, dietary FROM event_attendees WHERE org_id=$1 AND quantity > 0`, [ORG]);
const gifts = () => q(`SELECT id, amount::float AS amount, quid_pro_quo_value::float AS qpq, event_id FROM gifts WHERE org_id=$1`, [ORG]);

// ── EVENTS-4 · AN ORG WITH NO PAYMENTS ────────────────────────────────────
// "$0 tickets cannot be created", "Delete event opens an Archive dialog",
// "check-in search cannot find invited-only guests" (fleet, 22-23 Nov).
// Its own org, with NO Stripe: a free ticket is made, registered on the public
// page and checked in, and writes no gift; a paid ticket is made and saved but
// is not on sale; the event with a guest is archived, not deleted, and says
// so; the door finds an invited-only guest; a published shift with a sign-up
// is removed through removal.js, its sign-up cancelled, and Undo restores it.
// HOW IT GOES RED on main: the $0 level is refused (400), the page is "Not open
// yet" (404), the kiosk has no `others`, the removal plan has no `line`, and a
// shift's sign-up is not cancelled. Each is its own assertion below.
const O4 = "org_ev4", E4 = "ev_ev4", SLUG4 = "ev4-free-supper-test";
async function reset4() {
  for (const t of ["volunteer_signups", "volunteer_slot_roles", "volunteer_slots", "volunteer_opportunities", "deleted_records",
    "event_seat_holds", "event_waitlist", "event_attendees", "event_levels", "events", "gifts", "pledges", "receipts", "fin_transactions",
    "fin_audit_log", "interactions", "notification_sends", "tasks", "threads", "write_effects"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [O4]).catch(() => {});
  for (const t of ["donors", "campaigns", "fin_funds", "accounts", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [O4]).catch(() => {});
  await wipeOrg(O4);
}
// FIX-65 item 2: the mail sink, for the From line of what this org sends.
const sunk = [];
function startSink() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", c => (body += c));
      req.on("end", () => {
        let j = {}; try { j = JSON.parse(body); } catch { /* not json */ }
        sunk.push({ to: [].concat(j.to || []).join(","), from: j.from || null, replyTo: j.reply_to || null, subject: j.subject || "" });
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "sink_" + sunk.length }));
      });
    });
    srv.listen(SINK_PORT, () => resolve(srv));
  });
}
const fromOf = to => waitFor(() => sunk.find(m => m.to.includes(to)), { timeout: 8000 });
async function events4FreeNoStripe() {
  await reset4();
  // FIX-65 item 2: the org sends as itself, from a verified domain of its own.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_connected,emails_enabled,onboarded_at,
                             sending_domain,sending_domain_status,sending_from_email)
           VALUES ($1,'Free Supper Club','ev4-free',1,'active','growth',false,true,NOW(),'freesupper.test','verified','hello@freesupper.test')`, [O4]);
  await mailTypesOn(O4, "everyone");
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_ev4',$1,'ev4@test.local',$2,'Ev4 Admin','admin')`,
    [O4, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name)
           VALUES ($1,$2,'Free Supper','other', $4::date, 'upcoming', $3, 'u_ev4','Ev4 Admin')`, [E4, O4, SLUG4, civilPlusDays(20)]);
  const r = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "ev4@test.local", password: "loadtest1234" }) });
  const tok = (await r.json()).token;
  ok("§EVENTS-4 signed in to the org with no payments", !!tok);

  // 1. Ticket types with no Stripe.
  const free = await api("POST", `/events/${E4}/levels`, tok, { kind: "ticket", name: "Supper place", price: 0, capacity: 5 });
  ok("§EVENTS-4 a $0 ticket is created with no payments connected", free.status === 201 && !!free.body?.id, free);
  const paid = await api("POST", `/events/${E4}/levels`, tok, { kind: "ticket", name: "Patron place", price: 60, fmv: 20 });
  ok("§EVENTS-4 a paid ticket is created and saved with no payments connected", paid.status === 201, paid);
  const blank = await api("POST", `/events/${E4}/levels`, tok, { kind: "ticket", name: "No price", price: "" });
  ok("§EVENTS-4 an empty price is not a free ticket", blank.status === 400, blank);
  const freeSponsor = await api("POST", `/events/${E4}/levels`, tok, { kind: "sponsor", name: "Free sponsor", price: 0 });
  ok("§EVENTS-4 a sponsorship is still more than $0", freeSponsor.status === 400, freeSponsor);
  const edit = await api("PUT", `/event-levels/${free.body?.id}`, tok, { name: "Supper seat", price: 0 });
  ok("§EVENTS-4 a $0 ticket can be edited", edit.status === 200, edit);

  // 2. The public page opens for the free ticket; the paid one says it is not on sale.
  const pageRes = await fetch(`${BASE}/e/${SLUG4}`);
  const html = await pageRes.text();
  ok("§EVENTS-4 the public page opens with a free ticket and no payments", pageRes.status === 200 && !/Opens soon|Not open yet|isn('|&#39;)t published yet/.test(html), pageRes.status);
  ok("§EVENTS-4 the paid ticket alone says it goes on sale once payments are connected",
    (html.match(/Tickets go on sale once payments are connected\./g) || []).length === 1 && /Supper seat/.test(html), html.length);
  // FIX-69 item 4: "How many" offers every number up to the event's own limit, and a place with no
  // address says "Address coming" (never "Hall" alone with a map of nowhere). RED on main: the stepper's
  // max was the ticket's 5 whatever the event held, and "Hall" printed with Map and directions.
  await q(`UPDATE events SET capacity=3, location='Hall' WHERE id=$1`, [E4]);
  const capHtml = await (await fetch(`${BASE}/e/${SLUG4}`)).text();
  const seatRow = capHtml.split('data-level-kind="ticket"').find(x => /Supper seat/.test(x)) || "";
  ok("§FIX-69 an event with 3 places left offers 1 to 3 of a ticket that has 5", /name="q_[^"]+" min="0" max="3"/.test(seatRow), (seatRow.match(/max="\d+"/) || [])[0]);
  ok("§FIX-69 a place with no address says Address coming, with no map",
    /data-testid="event-address-coming">Address coming</.test(capHtml) && !/Map and directions/.test(capHtml.split('data-testid="event-where"')[1] || ""), (capHtml.match(/data-testid="event-where"[\s\S]{0,200}/) || [])[0]);
  await q(`UPDATE events SET capacity=NULL, location='12 Pier Road, Salem, MA' WHERE id=$1`, [E4]);
  const addrHtml = await (await fetch(`${BASE}/e/${SLUG4}`)).text();
  ok("§FIX-69 an address prints in full with its map link, and the ticket's own 5 is the limit again",
    /<b>12 Pier Road, Salem, MA<\/b><br><a href="https:\/\/www\.google\.com\/maps/.test(addrHtml) && /name="q_[^"]+" min="0" max="5"/.test(addrHtml.split('data-level-kind="ticket"').find(x => /Supper seat/.test(x)) || ""), addrHtml.length);
  const reg = await fetch(`${BASE}/e/${SLUG4}/register`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ levelId: free.body?.id, name: "Ida Free", email: "ida.free@example.test", quantity: "2" }).toString() });
  const regHtml = await reg.text();
  ok("§EVENTS-4 a $0 registration from the public page goes through", reg.status === 200 && /You are registered for Free Supper/.test(regHtml), reg.status);
  // FIX-65 item 2 · THE CONFIRMATION AND THE WAITLIST OFFER GO OUT UNDER THE ORG'S OWN SENDER. PLANTED: the ticket read a
  // constant (Steward's shared address) and the offer read DONOR_MAIL_ADDR, undefined in server/events/routes.js (500).
  await q(`INSERT INTO event_waitlist (id,org_id,event_id,level_id,name,email,position,created_by,created_by_name) VALUES ('ew_ev4',$1,$2,$3,'Wren Waiting','wren.waiting@example.test',1,'system:test','test')`, [O4, E4, free.body?.id]);
  const offer = await api("POST", `/events/${E4}/waitlist/ew_ev4/offer`, tok, {});
  const offerMail = offer.status === 200 ? await fromOf("wren.waiting@example.test") : null;
  ok("§FIX-65 a waitlist offer sends, from the org's verified sender", offer.status === 200 && offer.body.sent === true && !!offerMail && /<hello@freesupper\.test>$/.test(offerMail.from), { status: offer.status, body: offer.body, offerMail });
  const [att] = await q(`SELECT id, status, quantity, registration_gift_id FROM event_attendees WHERE org_id=$1 AND event_id=$2 AND email='ida.free@example.test'`, [O4, E4]);
  ok("§EVENTS-4 …as a registered guest holding two places", att && att.status === "registered" && Number(att.quantity) === 2 && !att.registration_gift_id, att);
  const [g] = await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [O4]);
  ok("§EVENTS-4 …and a $0 registration makes no gift row", g.n === 0, g);
  const paidReg = await fetch(`${BASE}/e/${SLUG4}/register`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ levelId: paid.body?.id, name: "Pat Paid", email: "pat.paid@example.test" }).toString() });
  ok("§EVENTS-4 a paid ticket is not sold with no payments", paidReg.status === 400 && /Tickets go on sale once payments are connected/.test(await paidReg.text()), paidReg.status);
  const staffFree = await api("POST", `/events/${E4}/register`, tok, { name: "Sam Staff", email: "sam.staff@example.test", levelId: free.body?.id, quantity: 1 });
  const [g2] = await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [O4]);
  ok("§EVENTS-4 the staff Register on a free ticket makes no gift either", staffFree.status === 201 && g2.n === 0, staffFree);

  // 3. Check-in and counts; the door finds an invited-only guest.
  const kiosk = await api("GET", `/events/${E4}/kiosk`, tok);
  const ida = (kiosk.body?.guests || []).find(x => x.email === "ida.free@example.test");
  ok("§EVENTS-4 the free guest is expected at the door", !!ida && kiosk.body.expected === 2, kiosk.body?.expected);
  const inRes = await api("POST", `/events/${E4}/check-in`, tok, { attendeeId: ida && ida.id, forShiftDate: true });
  ok("§EVENTS-4 …and checks in", inRes.body?.ok === true, inRes.body);
  await api("POST", `/events/${E4}/attendees`, tok, { name: "Ina Invited", email: "ina.invited@example.test" });
  const kiosk2 = await api("GET", `/events/${E4}/kiosk`, tok);
  ok("§EVENTS-4 check-in search finds an invited-only guest (not in the expected count)",
    // HONEST-11 item 2: the event is 20 days ahead, so Ida's early check-in is not yet a came. The count is the event
    // page's Came (0, HONEST-8), and the sentence names her as marked in early.
    (kiosk2.body?.others?.invited || []).some(x => x.email === "ina.invited@example.test") && kiosk2.body.expected === 2 && kiosk2.body.checkedIn === 0 && kiosk2.body.early === 1,
    JSON.stringify(kiosk2.body?.others || null).slice(0, 300));
  const before = await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND LOWER(email)='ina.invited@example.test'`, [O4]);
  const walk = await api("POST", `/events/${E4}/attendees`, tok, { name: "Ina I.", email: "INA.INVITED@example.test" });
  const after = await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND LOWER(email)='ina.invited@example.test'`, [O4]);
  ok("§EVENTS-4 Add at the door matches the person by email first, no duplicate", walk.status === 200 && before[0].n === 1 && after[0].n === 1 && (walk.body?.ids || []).length === 1, walk.body);

  // 4. The event with a guest says Archive, with one line, and Delete refuses.
  const rm = await api("GET", `/events/${E4}/removal`, tok);
  ok("§EVENTS-4 the event with guests offers Archive, and says what it holds", rm.body?.canDelete === false && /^Has .*guest.*, so it's archived, not deleted\.$/.test(rm.body?.line || ""), rm.body);
  const del = await api("DELETE", `/events/${E4}`, tok);
  ok("§EVENTS-4 …and DELETE refuses it", del.status === 409, del.status);

  // 5. A published shift with a sign-up: the plan names them; removing cancels it; Undo restores it.
  const opp = await api("POST", "/volunteer-hub/opportunities", tok, { name: "Supper crew" });
  const oppId = opp.body?.id || opp.body?.opportunity?.id;
  const day = civilPlusDays(20);
  const sl = await api("POST", "/volunteer-hub/slots", tok, { opportunityId: oppId, eventId: E4, date: day, startTime: "17:00", endTime: "19:00", name: "Washing up" });
  const sl2 = await api("POST", "/volunteer-hub/slots", tok, { opportunityId: oppId, date: day, startTime: "19:00", endTime: "20:00", name: "Empty shift" });
  const [vol] = await q(`SELECT id FROM donors WHERE org_id=$1 AND LOWER(email)='ida.free@example.test'`, [O4]);
  await api("POST", "/volunteer-hub/signups", tok, { slotId: sl.body?.id, personId: vol && vol.id });
  const emptyGo = await api("POST", `/volunteer-hub/removals/shift/${sl2.body?.id}`, tok, {});
  ok("§EVENTS-4 a published shift with no sign-ups deletes in one step", emptyGo.status === 200 && emptyGo.body?.mode === "delete", emptyGo.body);
  const plan = await api("GET", `/volunteer-hub/removals/shift/${sl.body?.id}`, tok);
  ok("§EVENTS-4 a shift with sign-ups asks first, naming them", plan.body?.mode === "retire" && /Ida Free is signed up/.test(plan.body?.body || ""), plan.body);
  const go = await api("POST", `/volunteer-hub/removals/shift/${sl.body?.id}`, tok, {});
  const [su] = await q(`SELECT status FROM volunteer_signups WHERE org_id=$1 AND slot_id=$2`, [O4, sl.body?.id]);
  ok("§EVENTS-4 …removing it cancels their sign-up", go.status === 200 && su && su.status === "cancelled", su);
  const undo = await api("POST", "/volunteer-hub/removals/undo", tok, { undoIds: go.body?.undoIds });
  const [su2] = await q(`SELECT status FROM volunteer_signups WHERE org_id=$1 AND slot_id=$2`, [O4, sl.body?.id]);
  const [slot] = await q(`SELECT cancelled_at FROM volunteer_slots WHERE id=$1`, [sl.body?.id]);
  ok("§EVENTS-4 …and Undo puts the shift and the sign-up back", undo.status === 200 && su2 && su2.status === "confirmed" && slot && !slot.cancelled_at, { su2, slot });
  await reset4();
}

// FIX-325. A code's printed day used to refuse it from 7 PM ET on the event's first day. The guest's own row
// decides now. Every code here carries yesterday's day, as a real one does by then. Red if the date check returns.
async function fix325GoodForTheWholeEvent(PASS, secret) {
  console.log("\nFIX-325 a ticket is good for as long as its event is on");
  const O = require("./fleet/lib/org");
  const org = "org_fleet_fix325", tok = await O.freshOrg(org, "Harbor Friends");
  const mk = async (name, date, endDate) => (await api("POST", "/events", tok, { name, date, endDate, eventType: "gala" })).body.id;
  const ev = await mk("Two Day Fair", civilPlusDays(-1), civilPlusDays(1)), other = await mk("Last Night Gala", civilPlusDays(-1));
  const guest = async (event, name) => {
    const d = await O.person(tok, name);
    await api("POST", `/events/${event}/attendees`, tok, { donorId: d, name });
    return { d, a: (await q(`SELECT id FROM event_attendees WHERE event_id=$1 AND donor_id=$2`, [event, d]))[0].id };
  };
  const code = (id, orgId = org) => PASS.makePassCode({ kind: "ticket", orgId, id, expiresOn: civilPlusDays(-1), secret });
  const scan = async c => (await api("POST", `/events/${ev}/scan`, tok, { code: c })).body;
  const picture = async c => (await fetch(BASE + "/ticket/" + encodeURIComponent(c) + ".png")).status;
  const inAt = async id => (await q(`SELECT checked_in_at FROM event_attendees WHERE id=$1`, [id]))[0].checked_in_at;
  const ada = await guest(ev, "Ada Lane"), ben = await guest(ev, "Ben Moss"), cleo = await guest(ev, "Cleo Hart"),
    dot = await guest(other, "Dot Reed");

  // The hour, pinned: a code for Jan 14, read at 7:01 PM ET and 4:01 PM Pacific that day.
  const day = PASS.makePassCode({ kind: "ticket", orgId: org, id: ada.a, expiresOn: "2027-01-14", secret });
  for (const at of ["2027-01-14T19:01:00-05:00", "2027-01-14T16:01:00-08:00", "2027-01-16T12:00:00-05:00"]) {
    ok(`FIX-325 a ticket still reads at ${at}`, PASS.readPassCode(day, { secret, orgId: org, now: Date.parse(at) }).ok === true);
  }

  const good = code(ada.a);
  const one = await scan(good);
  ok("FIX-325 on day two, a good ticket is in", one.ok === true && one.sentence === "Ada Lane is in.", one);
  const two = await scan(good);
  ok("FIX-325 …and a second scan says already scanned", two.reason === "already_in" && /^Already scanned\. Ada Lane came in at /.test(two.sentence), two);
  ok("FIX-325 the ticket's picture in the email still shows", (await picture(good)) === 200);

  await q(`UPDATE event_attendees SET status='cancelled' WHERE id=$1`, [ben.a]);
  const off = await scan(code(ben.a));
  ok("FIX-325 a canceled place says canceled", off.ok === false && off.sentence === "Ben Moss's place was canceled. If they are coming after all, add them at the door.", off);

  // Controls: what refused a bad code still does.
  const c = code(cleo.a), swapped = c.split("."); swapped[3] = ada.a;
  const edited = c.slice(0, -1) + (c.endsWith("A") ? "B" : "A");
  for (const [what, bad] of [["a changed letter", edited], ["somebody else's id", swapped.join(".")], ["another organization's code", code(cleo.a, "org_else")]]) {
    const r = await scan(bad);
    ok(`FIX-325 ${what} does not check out, and names nobody`, r.ok === false && r.reason === "tampered" && !/Cleo|Ada/.test(r.sentence), r);
  }
  const wrong = await scan(code(dot.a));
  ok("FIX-325 another event's ticket is not this one's", wrong.ok === false && wrong.sentence === "That ticket is Dot Reed's, for Last Night Gala. Not this one.", wrong);
  ok("FIX-325 an edited code still draws no picture", (await picture(edited)) === 404);
  ok("FIX-325 no refused code checked anybody in", !(await inAt(cleo.a)) && !(await inAt(dot.a)) && !(await inAt(ben.a)));
  await fix325MoneyBack(PASS, secret, O, org, tok);
}

// FIX-325. Money given back, bought and refunded as a person does it: POST /events/:id/register, then Steward's refund or
// Stripe's signed charge.refunded (which deletes the gift). Places are counted: a place still paid for, or free, gets in.
async function fix325MoneyBack(PASS, secret, O, org, tok) {
  const acct = "acct_fix325";
  await q(`UPDATE orgs SET stripe_account_id=$1 WHERE id=$2`, [acct, org]);
  const ev = (await api("POST", "/events", tok, { name: "Harbor Gala", date: civilPlusDays(0), eventType: "gala" })).body.id;
  const level = async (path, body) => { const r = await api("POST", path, tok, body); return r.body.id || r.body.level.id; };
  const paid = await level(`/events/${ev}/levels`, { name: "Seat", kind: "ticket", price: 80, fmv: 0, capacity: 100 });
  const free = await level(`/events/${ev}/levels`, { name: "Member seat", kind: "ticket", price: 0, fmv: 0, capacity: 100 });
  const friend = await level("/membership-levels", { name: "Friend", price: "50", fmv: "0", term: "12_months" });
  const member = async name => { const d = await O.person(tok, name); await api("POST", `/donors/${d}/memberships`, tok, { levelId: friend, joinedOn: civilPlusDays(0) }); return d; };
  const reg = async (d, levelId, quantity = 1) => (await api("POST", `/events/${ev}/register`, tok, { donorId: d, levelId, quantity, paid: true })).body.giftId;
  const back = async (gift, amount = 80) => (await api("POST", `/gifts/${gift}/refund`, tok, { amount, reason: "Requested by donor" })).status;
  const atDoor = async (d, kind) => {
    const [a] = await q(`SELECT a.id, m.id AS mid FROM event_attendees a JOIN memberships m ON m.org_id=a.org_id AND m.donor_id=a.donor_id WHERE a.event_id=$1 AND a.donor_id=$2`, [ev, d]);
    const r = (await api("POST", `/events/${ev}/scan`, tok, { code: PASS.makePassCode({ kind, orgId: org, id: kind === "ticket" ? a.id : a.mid, expiresOn: civilPlusDays(-1), secret }) })).body;
    await q(`UPDATE event_attendees SET checked_in_at=NULL, status=CASE WHEN status='attended' THEN 'registered' ELSE status END WHERE id=$1`, [a.id]);
    return r;
  };
  const both = async (what, d, name, gets) => {
    for (const kind of ["ticket", "membership"]) {
      const r = await atDoor(d, kind);
      ok(`FIX-325 ${what}, on the ${kind === "ticket" ? "ticket" : "member card"}: ${gets ? "in" : "refunded"}`,
        gets ? r.ok === true : r.ok === false && r.sentence === `${name}'s ticket was refunded. If they are coming after all, check them in by name.`, r);
    }
  };
  let d, g;
  d = await member("Ann One"); await back(await reg(d, paid)); await both("one ticket refunded", d, "Ann One", false);
  d = await member("Bea Two"); await reg(d, paid); await back(await reg(d, paid)); await both("bought twice, the second refunded", d, "Bea Two", true);
  d = await member("Cal Three"); g = await reg(d, paid); await reg(d, paid); await back(g); await both("bought twice, the first refunded", d, "Cal Three", true);
  d = await member("Dee Four"); await reg(d, free); await back(await reg(d, paid)); await both("a free seat, then a paid one refunded", d, "Dee Four", true);
  d = await member("Eve Five"); await back(await reg(d, paid)); await reg(d, free); await both("refunded, then a free seat", d, "Eve Five", true);
  d = await member("Fin Six"); await back(await reg(d, paid)); await reg(d, paid); await both("refunded, then bought again", d, "Fin Six", true);
  d = await member("Gil Seven"); await back(await reg(d, paid, 2), 160); await both("two places on one payment, refunded", d, "Gil Seven", false);
  // Taken off the list after a refund, then given a free seat: a fresh place.
  d = await member("Hana Eight"); await back(await reg(d, paid));
  await q(`UPDATE event_attendees SET status='cancelled' WHERE event_id=$1 AND donor_id=$2`, [ev, d]);
  await reg(d, free); await both("refunded, canceled, then a free seat", d, "Hana Eight", true);
  d = await member("Gus Nine"); g = await reg(d, paid);
  await q(`UPDATE gifts SET stripe_payment_id='pi_fix325' WHERE id=$1`, [g]);
  const payload = JSON.stringify({ id: "evt_fix325" + Math.random().toString(36).slice(2), type: "charge.refunded", account: acct,
    data: { object: { id: "ch_fix325", payment_intent: "pi_fix325", amount: 8000, amount_refunded: 8000 } } });
  await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json",
    "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }) }, body: payload });
  await waitFor(async () => !(await q(`SELECT 1 FROM gifts WHERE id=$1`, [g])).length);
  await both("refunded in full in Stripe", d, "Gus Nine", false);
}

// ── FIX-192 item 1 · AN ARCHIVED EVENT TAKES NOBODY ───────────────────────
// Archiving only took an event off the staff list: its page went on selling, registering and taking gifts. Every door
// asks server/events/pageOpen.js now. HOW IT GOES RED: drop that question from any one door, the direct /donate route
// (the tickets page at /give/<org>?event=) included, or make the webhook ask it (somebody already paying would lose
// their place). The live event first and last is the control: without it a door that refuses everybody passes.
async function fix192ArchivedTakesNobody(tok) {
  const CLOSED = "Tickets and registration are closed.", HAPPENED = "This event has happened. Thank you to everybody who came.";
  await q(`UPDATE event_seat_holds SET released_at=NOW() WHERE org_id=$1 AND confirmed_at IS NULL`, [ORG]);
  await q(`UPDATE event_levels SET capacity=50 WHERE id=$1`, [LEVEL]);
  const FREE = "evl_ev2_free", SPON = "evl_ev2_spon";
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,capacity,position,created_by,created_by_name) VALUES
             ('${FREE}',$1,$2,'ticket','Free entry',0,0,NULL,1,'u_ev2','Ev2 Admin'),
             ('${SPON}',$1,$2,'sponsor','Lead sponsor',500,0,NULL,2,'u_ev2','Ev2 Admin')`, [ORG, EVENT]);
  const post = (path, body) => fetch(`${BASE}/e/${SLUG}/${path}`, { method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  let n = 0;
  const who = () => { n++; return { name: "Visitor Number" + n, email: `visitor${n}@ev2.test` }; };
  const problem = r => { const l = r.headers.get("location") || ""; return r.status === 303 && l.includes("problem=") ? new URL(l, BASE).searchParams.get("problem") : null; };
  const guestsN = async () => (await q(`SELECT COUNT(*)::int n FROM event_attendees WHERE org_id=$1`, [ORG]))[0].n;
  const peopleN = async () => (await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1`, [ORG]))[0].n;
  const waitingN = async () => (await q(`SELECT COUNT(*)::int n FROM event_waitlist WHERE org_id=$1`, [ORG]))[0].n;
  const page = async () => { const r = await fetch(`${BASE}/e/${SLUG}`); return { status: r.status, html: await r.text() }; };
  // What every door says, and what it left behind. `asked` is how many times Stripe was asked for a checkout.
  const doors = async () => {
    const was = [await guestsN(), await peopleN(), await waitingN()];
    const out = {};
    const reg = await post("register", { levelId: FREE, ...who() }); const said = await reg.text(); out.register = { status: reg.status, said: said.includes(CLOSED) ? CLOSED : said.includes(HAPPENED) ? HAPPENED : /You are registered for Shore Run/.test(said) ? "registered" : "something else" };
    const wl = await post("waitlist", { levelId: LEVEL, ...who() }); out.waitlist = { loc: wl.headers.get("location"), problem: problem(wl) };
    seen.length = 0; const buy = await post("checkout", { levelId: LEVEL, quantity: "1", ...who() }); out.buy = { loc: buy.headers.get("location"), problem: problem(buy), asked: seen.length };
    seen.length = 0; const give = await post("give", { amount: "25", ...who() }); out.give = { loc: give.headers.get("location"), problem: problem(give), asked: seen.length };
    seen.length = 0; const v = who(); const direct = await fetch(`${BASE}/donate/ev2-shore`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ firstName: "Visitor", lastName: "Direct", email: v.email, eventLevelId: LEVEL, quantity: 1, frequency: "once" }) });
    out.direct = { status: direct.status, body: await direct.json().catch(() => ({})), asked: seen.length };
    out.tickets = (await fetch(`${BASE}/org/ev2-shore/event/${EVENT}/public`)).status;
    out.listed = ((await (await fetch(`${BASE}/org/ev2-shore/public`)).json()).org?.ways || []).some(w => w.kind === "event");
    out.added = [await guestsN() - was[0], await peopleN() - was[1], await waitingN() - was[2]];
    return out;
  };
  const stripe = x => /checkout\.stripe\.test/.test(x.loc || "") && x.asked === 1;
  const allOpen = d => d.register.status === 200 && d.register.said === "registered" && /waitlisted=1/.test(d.waitlist.loc || "")
    && stripe(d.buy) && stripe(d.give) && d.direct.status === 200 && d.direct.asked === 1 && d.tickets === 200 && d.listed && d.added.join() === "1,1,1";
  const card = async () => ((await api("GET", `/public-pages/cards?kind=events&id=${EVENT}`, tok)).body?.cards || [])[0];

  const live = await page(), liveDoors = await doors();
  ok("§FIX-192 the control: a live event's page sells, and every door takes somebody", live.status === 200 && /action="[^"]*\/(checkout|register)"/.test(live.html) && /href="\/give\//.test(live.html) && allOpen(liveDoors), liveDoors);

  // Somebody is on Stripe's page when the event is archived.
  seen.length = 0;
  await form({ levelId: LEVEL, name: "Ivy Saltmarsh", email: "ivy@ev2.test", quantity: "1" });
  const underWay = seen[0];
  const arch = await api("POST", `/events/${EVENT}/archive`, tok, {});
  ok("§FIX-192 the event is archived", arch.status === 200 && !!arch.body?.archivedAt && !!underWay, arch);

  for (const look of [null, "morning"]) {
    await q(`UPDATE events SET look=$2 WHERE id=$1`, [EVENT, look]);
    const p = await page();
    ok(`§FIX-192 an archived event's page still opens (${look || "no look chosen"}), says it is closed, and offers no ticket, sponsorship, gift or calendar`,
      p.status === 200 && /Shore Run/.test(p.html) && p.html.includes(CLOSED) && !/<form/.test(p.html) && !/Lead sponsor|Adult entry|calendar\.ics|\/give\/|Your card is taken|Registering here/.test(p.html),
      { status: p.status, closed: p.html.includes(CLOSED), left: p.html.match(/<form[^>]*>|Lead sponsor|Adult entry|calendar\.ics|\/give\/|Your card is taken|Registering here/g) });
  }
  await q(`UPDATE events SET look=NULL WHERE id=$1`, [EVENT]);
  const d = await doors();
  ok("§FIX-192 archived: registering is refused, in words", d.register.status === 409 && d.register.said === CLOSED, d.register.status);
  ok("§FIX-192 archived: the waiting list is refused", d.waitlist.problem === CLOSED, d.waitlist);
  ok("§FIX-192 archived: buying is refused before Stripe is asked for anything", d.buy.problem === CLOSED && d.buy.asked === 0, d.buy);
  ok("§FIX-192 archived: giving is refused before Stripe is asked for anything", d.give.problem === CLOSED && d.give.asked === 0, d.give);
  ok("§FIX-192 archived: the tickets page and a direct post are refused too", d.tickets === 404 && d.direct.status === 409 && d.direct.body.error === CLOSED && d.direct.asked === 0, { tickets: d.tickets, direct: d.direct });
  ok("§FIX-192 archived: the event is off the ways to give", d.listed === false);
  ok("§FIX-192 archived: nobody became a guest, a person or a name on the waiting list", d.added.join() === "0,0,0", d.added);
  const c = await card();
  ok("§FIX-192 archived: Public pages says Ended and why, with no button on its picture", c && c.status === "ended" && c.why === "The event is archived, so nobody can buy or register." && !c.picture.cta, c);
  const [w] = await q(`SELECT id FROM event_waitlist WHERE org_id=$1 AND event_id=$2 LIMIT 1`, [ORG, EVENT]);
  const sentBefore = sunk.length;
  const offer = await api("POST", `/events/${EVENT}/waitlist/${w && w.id}/offer`, tok, {});
  ok("§FIX-192 archived: a place can't be offered on a page that refuses it, and no email goes", offer.status === 409 && /archived/.test(offer.body?.error || "") && sunk.length === sentBefore, offer);

  // NEVER LOSE A PAYMENT.
  const giftsBefore = (await gifts()).length;
  await fire({ id: "evt_ev2_192", type: "payment_intent.succeeded", account: ACCT,
    data: { object: { id: "pi_ev2_192", object: "payment_intent", amount: 4000, amount_received: 4000, currency: "usd", metadata: { ...(underWay && underWay.metadata), org_id: ORG } } } });
  const ivyMail = await fromOf("ivy@ev2.test");
  await settle();
  const [ivy] = await q(`SELECT status, quantity, registration_gift_id FROM event_attendees WHERE org_id=$1 AND LOWER(email)='ivy@ev2.test'`, [ORG]);
  const [ivyGift] = ivy ? await q(`SELECT amount::float AS amount, event_id FROM gifts WHERE id=$1`, [ivy.registration_gift_id]) : [];
  ok("§FIX-192 a payment under way when the event was archived is kept: the gift, the place and the email",
    (await gifts()).length === giftsBefore + 1 && ivyGift && ivyGift.amount === 40 && ivyGift.event_id === EVENT && ivy.status !== "cancelled" && Number(ivy.quantity) === 1 && !!ivyMail, { ivy, ivyGift, mail: !!ivyMail });

  // Jarvis, 29 Dec: the page was taken down while somebody was paying, and Stripe sent them back to a bare "Not found".
  // Red: look the event up by its address only.
  await q(`UPDATE event_seat_holds SET stripe_session_id='cs_ev2_192' WHERE org_id=$1 AND LOWER(email)='ivy@ev2.test'`, [ORG]);
  // The review of PR 1127: the page checks the payment, and finds one for a ticket with no limit.
  const OPEN = "evl_ev2_open", OTHER = "ev_ev2_other";
  await q(`UPDATE events SET archived_at=NULL WHERE id=$1`, [EVENT]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,capacity,position,created_by,created_by_name) VALUES ('${OPEN}',$1,$2,'ticket','Open entry',40,10,NULL,3,'u_ev2','Ev2 Admin')`, [ORG, EVENT]);
  seen.length = 0;
  await form({ levelId: OPEN, name: "Ola Fenwick", email: "ola@ev2.test", quantity: "1" });
  const [open] = seen;
  await fire({ id: "evt_ev2_192b", type: "payment_intent.succeeded", account: ACCT,
    data: { object: { id: "pi_ev2_192b", object: "payment_intent", amount: 4000, amount_received: 4000, currency: "usd", metadata: { ...(open && open.metadata), org_id: ORG } } } });
  await waitFor(async () => (await q(`SELECT 1 FROM event_attendees WHERE org_id=$1 AND LOWER(email)='ola@ev2.test'`, [ORG]))[0], { timeout: 8000 }); await settle();
  const see = async id => { const r = await fetch(`${BASE}/e/${SLUG}/thanks?s=${id}`); return { status: r.status, html: await r.text() }; };
  const confirmed = v => q(`UPDATE event_seat_holds SET confirmed_at=${v ? "NOW()" : "NULL"} WHERE org_id=$1 AND stripe_session_id='cs_ev2_192'`, [ORG]);
  const waits = r => /If you finished paying, we are putting you on the list now/.test(r.html) && !/Ivy|You are coming|Your payment went through/.test(r.html);
  await confirmed(false); const waitUp = await see("cs_ev2_192"), openUp = await see(open && open.id);
  await q(`UPDATE events SET public_slug=NULL, previous_slug=NULL WHERE id=$1`, [EVENT]);
  const waitDown = await see("cs_ev2_192"), openDown = await see(open && open.id); await confirmed(true);
  ok("§FIX-192 the ticket page checks the payment, page up or down", waits(waitUp) && waits(waitDown), { up: waitUp.html.slice(-600), down: waitDown.html.slice(-600) });
  ok("§FIX-192 a ticket type with no limit: its buyer comes back to the ticket, page up or down",
    /You are coming, Ola/.test(openUp.html) && openDown.status === 200 && /You are coming, Ola/.test(openDown.html), { up: openUp.status, down: openDown.status });
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ('${OTHER}',$1,'Other Gala','other',CURRENT_DATE+30,'upcoming',$2,'u_ev2','Ev2 Admin')`, [ORG, SLUG]);
  const taken = await see("cs_ev2_192");
  ok("§FIX-192 another event has the address now: the payer still comes back to the event they paid for", /You are coming, Ivy/.test(taken.html) && /Shore Run/.test(taken.html) && !/Other Gala/.test(taken.html), taken.html.slice(0, 300));
  await q(`DELETE FROM events WHERE id='${OTHER}' AND org_id=$1`, [ORG]);
  await q(`UPDATE events SET archived_at=NOW() WHERE id=$1`, [EVENT]);
  const back = async path => { const r = await fetch(`${BASE}/e/${SLUG}${path}`); return { status: r.status, html: await r.text() }; };
  const paidBack = await back("/thanks?s=cs_ev2_192"), stranger = await back("/thanks?s=cs_nobody"), gaveBack = await back("?gave=1"), plainBack = await back("");
  ok("§FIX-192 paid while the page was being taken down: they come back to their ticket, with no link to the address that is gone",
    paidBack.status === 200 && /You are coming, Ivy/.test(paidBack.html) && !/\/e\/null|calendar\.ics/.test(paidBack.html), { status: paidBack.status, html: paidBack.html.slice(-400) });
  ok("§FIX-192 ...a payment Steward can't match shows nothing about the event, and says only what is sure", stranger.status === 404 && !/Shore Run|Ivy/.test(stranger.html) && /If you finished paying, your payment went through/.test(stranger.html), stranger.status);
  ok("§FIX-192 ...and somebody who gave is thanked, and told about their receipt", /If you finished paying, your gift went through/.test(gaveBack.html) && /That page is not here/.test(plainBack.html), gaveBack.status);
  await q(`UPDATE events SET status='cancelled' WHERE id=$1`, [EVENT]);
  const cancelledBack = await back("/thanks?s=cs_ev2_192");
  ok("§FIX-192 ...and if the event was cancelled it says so, never \"You are coming\"", cancelledBack.status === 200 && /This event has been cancelled/.test(cancelledBack.html) && !/You are coming/.test(cancelledBack.html), cancelledBack.status);
  await q(`UPDATE events SET status='upcoming', public_slug=$2 WHERE id=$1`, [EVENT, SLUG]);

  const backAgain = await api("POST", `/events/${EVENT}/unarchive`, tok, {});
  const again = await page(), againDoors = await doors();
  ok("§FIX-192 brought back, everything opens again", backAgain.status === 200 && !again.html.includes(CLOSED) && /action="[^"]*\/(checkout|register)"/.test(again.html) && allOpen(againDoors), againDoors);

  // An event that has happened: its page already hid the tickets, but a page left open could still get in.
  const day = async (d1, d2) => q(`UPDATE events SET date=$2::date, end_date=$3::date WHERE id=$1`, [EVENT, civilPlusDays(d1), d2 == null ? null : civilPlusDays(d2)]);
  await day(-2, 1);
  const mid = await doors();
  ok("§FIX-192 an event over several days is open until its last day is over", mid.register.status === 200 && /waitlisted=1/.test(mid.waitlist.loc || "") && stripe(mid.buy) && mid.direct.status === 200, mid);
  await day(-4, -2);
  const past = await doors();
  ok("§FIX-192 an event that has happened takes no registration, name for the waiting list or ticket",
    past.register.status === 409 && past.register.said === HAPPENED && past.waitlist.problem === HAPPENED && past.buy.problem === HAPPENED && past.buy.asked === 0
    && past.direct.status === 409 && past.direct.asked === 0 && past.added.join() === "0,0,0", past);
  const tp = await fetch(`${BASE}/org/ev2-shore/event/${EVENT}/public`), told = await tp.json().catch(() => ({}));
  ok("§FIX-192 ...and its tickets page still says which event and which day, that it has happened, and sells nothing",
    tp.status === 200 && told.event?.name === "Shore Run" && told.event?.date === civilPlusDays(-4) && told.closed === HAPPENED && (told.levels || []).length === 0, told);
  ok("§FIX-192 ...and a gift from its page still goes through, as it always has", stripe(past.give), past.give);
  await day(30, null);
}

(async () => {
  console.log("EVENTS-2 — a seat is confirmed by the payment, and the server sets the price\n");
  mock = await startStripeMock();
  sinkSrv = await startSink();   // FIX-65
  ok("the Stripe mock is listening (without it this suite proves nothing)", !!mock);
  await reset();

  // ── 1. A CHECKOUT THAT NEVER COMPLETES ──────────────────────────────────
  const r1 = await form({ levelId: LEVEL, name: "Ada Quillfeather", email: "ada@ev2.test", quantity: "1" });
  ok("the page sends the buyer to Stripe", r1.status === 303 && /checkout\.stripe\.test/.test(r1.headers.get("location") || ""),
    { status: r1.status, loc: r1.headers.get("location") });
  const h1 = await holds();
  ok("a seat is held while they pay", h1.length === 1 && h1[0].qty === 1, h1);
  ok("…and nobody is registered yet", (await attendees()).length === 0);
  ok("…and no gift was written", (await gifts()).length === 0);

  // The seat is really gone from the count: two more people cannot take all
  // three places while one is held.
  const r2 = await form({ levelId: LEVEL, name: "Bo Marchbanks", email: "bo@ev2.test", quantity: "3" });
  ok("a held seat counts against capacity", r2.status === 303 && /problem=/.test(r2.headers.get("location") || ""),
    r2.headers.get("location"));

  // ── 2. AND THE SEATS COME BACK ──────────────────────────────────────────
  await q(`UPDATE event_seat_holds SET expires_at = NOW() - INTERVAL '1 minute' WHERE org_id=$1`, [ORG]);
  const r3 = await form({ levelId: LEVEL, name: "Bo Marchbanks", email: "bo@ev2.test", quantity: "3" });
  ok("an expired hold gives its seat back", r3.status === 303 && /checkout\.stripe\.test/.test(r3.headers.get("location") || ""),
    r3.headers.get("location"));
  ok("an abandoned checkout still registered nobody", (await attendees()).length === 0);
  await q(`UPDATE event_seat_holds SET released_at = NOW() WHERE org_id=$1 AND confirmed_at IS NULL`, [ORG]);

  // ── 3. A TAMPERED PRICE STILL CHARGES THE EVENT'S PRICE ─────────────────
  seen.length = 0;
  await form({ levelId: LEVEL, name: "Cleo Ravensmere", email: "cleo@ev2.test", quantity: "2",
               amount: "1", coverFees: "true", frequency: "monthly" });
  const tampered = seen[seen.length - 1];
  ok("a posted amount of $1 still charges 2 × $40", tampered && tampered.unitAmount === 8000, tampered);
  ok("…and it is a one-off, not the monthly the form asked for",
    tampered && !/recurring/.test(JSON.stringify(tampered)), tampered && tampered.name);
  ok("…and the level and quantity ride the metadata for the webhook to re-read",
    tampered && tampered.metadata.event_level_id === LEVEL && tampered.metadata.event_qty === "2", tampered && tampered.metadata);

  // A client claiming to be a member changes nothing: the server looks. This
  // one goes STRAIGHT at /donate, the JSON route, because that is the actual
  // attack surface — the event page's own form cannot carry a field the shim
  // does not build, so posting through it would prove nothing.
  seen.length = 0;
  const claim = await fetch(`${BASE}/donate/ev2-shore`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ firstName: "Dov", lastName: "Ashgrove", email: "dov@ev2.test",
      amount: "1", eventLevelId: LEVEL, quantity: 1,
      memberPrice: true, member: true, eventMemberPriced: "1", isMember: true, memberPriceCents: 1 }),
  });
  ok("a direct post is accepted", claim.status === 200, claim.status);
  ok("saying you are a member does not make you one", seen[0] && seen[0].unitAmount === 4000, seen[0]);
  ok("…and the server says the member price was NOT applied", seen[0] && !seen[0].metadata.event_member_price, seen[0] && seen[0].metadata);

  // …but a real, current membership on that email does.
  await q(`INSERT INTO donors (id,org_id,name,email,stage,status,tags,created_by,created_by_name)
           VALUES ('d_ev2_mem',$1,'Elspeth Northcote','elspeth@ev2.test','steward','active','[]','system:test','ev2 suite')`, [ORG]);
  await q(`INSERT INTO membership_levels (id,org_id,name,price,fmv,term,created_by,created_by_name)
           VALUES ('mbl_ev2',$1,'Friend',50,0,'12_months','u_ev2','Ev2 Admin')`, [ORG]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,source,created_by,created_by_name)
           VALUES ('mb_ev2',$1,'d_ev2_mem','mbl_ev2', CURRENT_DATE - 30, CURRENT_DATE - 30, CURRENT_DATE + 300,'active','staff','u_ev2','Ev2 Admin')`, [ORG]);
  // Give the seats back first: the holds from the tamper checks above are
  // real holds, and three of three places are spoken for.
  await q(`UPDATE event_seat_holds SET released_at = NOW() WHERE org_id=$1 AND confirmed_at IS NULL`, [ORG]);
  seen.length = 0;
  await form({ levelId: LEVEL, name: "Elspeth Northcote", email: "ELSPETH@ev2.test", quantity: "1" });
  ok("a real current membership on that email gets the member price", seen[0] && seen[0].unitAmount === 3000, seen[0]);
  ok("…and the server says so in the metadata, not the page", seen[0] && seen[0].metadata.event_member_price === "1", seen[0] && seen[0].metadata);
  await q(`UPDATE event_seat_holds SET released_at = NOW() WHERE org_id=$1 AND confirmed_at IS NULL`, [ORG]);

  // ── 4. THE PAYMENT IS WHAT CONFIRMS ─────────────────────────────────────
  seen.length = 0;
  await form({ levelId: LEVEL, name: "Fen Underhill", email: "fen@ev2.test", quantity: "2",
               guests: "Fen Underhill\nGus Underhill", dietary: "One vegetarian" });
  const live = seen[0];
  ok("the buyer reached Stripe at 2 × $40", live && live.unitAmount === 8000, live);
  const before = (await attendees()).length;
  ok("still nobody registered on the strength of a Checkout session", before === 0, before);

  await fire({
    id: "evt_ev2_1", type: "payment_intent.succeeded",
    account: ACCT,
    data: { object: { id: "pi_ev2_1", object: "payment_intent", amount: 8000, amount_received: 8000, currency: "usd",
      metadata: { ...live.metadata, org_id: ORG } } },
  });
  await settle();
  const att = await attendees();
  const gs = await gifts();
  ok("the payment is what puts them on the list", att.length === 1 && /Fen/.test(att[0].name), att);
  // FIX-65 item 2 · THE CONFIRMATION GOES OUT UNDER THE ORG'S OWN SENDER. PLANTED: it read a constant (Steward's shared
  // address, whatever domain the org verified), and the waitlist offer read DONOR_MAIL_ADDR, undefined in events/routes.js.
  const ticketMail = await fromOf("fen@ev2.test");
  // ...and no send names the shared address itself: only orgSendingIdentity (the not-verified case) and sendRawEmail
  // (mail with no org: a password reset) read it. A new caller reading the constant turns this red.
  const fsx = require("fs"), px = require("path"), root = px.join(__dirname, "..");
  const walkJs = d => fsx.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === "node_modules" ? [] : walkJs(px.join(d, e.name))) : e.name.endsWith(".js") ? [px.join(d, e.name)] : []);
  const readers = ["server.js", ...walkJs(px.join(root, "server")), ...walkJs(px.join(root, "routes"))].map(f => px.isAbsolute(f) ? f : px.join(root, f))
    .flatMap(f => fsx.readFileSync(f, "utf8").split("\n").map((l, i) => [px.relative(root, f), i + 1, l]))
    .filter(([, , l]) => /DONOR_MAIL_ADDR\(\)/.test(l) && !/^\s*\/\//.test(l)).map(([f]) => f);
  ok("§FIX-65 the shared address is read only by orgSendingIdentity and sendRawEmail", JSON.stringify([...new Set(readers)].sort()) === JSON.stringify(["routes/email.js", "server/boot/helpers-3.js"]), readers);
  ok("§FIX-65 the event confirmation's From is the org's verified sender", !!ticketMail && /^Shore Run Trust <hello@shorerun\.test>$/.test(ticketMail.from), ticketMail || sunk);
  ok("…with the second name on the ticket beside them",
    (await q(`SELECT name FROM event_attendees WHERE org_id=$1 AND quantity=0`, [ORG])).some(r => /Gus/.test(r.name)));
  ok("…and what they said about food", att.length === 1 && /vegetarian/i.test(att[0].dietary || ""), att[0] && att[0].dietary);
  ok("the money is one gift of $80, stamped with the event", gs.length === 1 && gs[0].amount === 80 && gs[0].event_id === EVENT, gs);
  ok("…carrying the fair-market split, so the receipt states the deductible part",
    gs.length === 1 && gs[0].qpq === 20, gs[0] && gs[0].qpq);
  const confirmedHold = (await holds()).find(h => h.confirmed_at);
  ok("the hold became a seat rather than expiring", !!confirmedHold, await holds());

  // A redelivered webhook writes no second registration and no second gift.
  await fire({
    id: "evt_ev2_1", type: "payment_intent.succeeded", account: ACCT,
    data: { object: { id: "pi_ev2_1", object: "payment_intent", amount: 8000, amount_received: 8000, currency: "usd",
      metadata: { ...live.metadata, org_id: ORG } } },
  });
  await settle();
  ok("a redelivered payment adds no second gift", (await gifts()).length === 1);
  ok("…and no second place", (await attendees()).length === 1);

  // ── 5. THE DOOR READS THE TICKET, AND NOT SOMEBODY ELSE'S ───────────────
  const tok = await (async () => {
    const r = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "ev2@test.local", password: "loadtest1234" }) });
    return (await r.json()).token;
  })();
  const PASS = await import("../shared/passCode.js");
  const secret = process.env.JWT_SECRET || "local-test-secret";
  const good = PASS.makePassCode({ kind: "ticket", orgId: ORG, id: att[0].id, expiresOn: null, secret });
  const scan1 = await api("POST", `/events/${EVENT}/scan`, tok, { code: good, forShiftDate: true });
  ok("a real ticket checks the person in", scan1.body?.ok === true && /Fen/.test(scan1.body.sentence || ""), scan1.body);
  const bad = good.slice(0, -1) + (good.slice(-1) === "A" ? "B" : "A");
  const scan2 = await api("POST", `/events/${EVENT}/scan`, tok, { code: bad, forShiftDate: true });
  ok("an edited code is refused", scan2.body?.ok === false && scan2.body.reason === "tampered", scan2.body);
  const other = PASS.makePassCode({ kind: "ticket", orgId: "org_somebody_else", id: att[0].id, expiresOn: null, secret });
  const scan3 = await api("POST", `/events/${EVENT}/scan`, tok, { code: other, forShiftDate: true });
  ok("a code signed for another org is refused here", scan3.body?.ok === false, scan3.body);

  await fix325GoodForTheWholeEvent(PASS, secret);
  await fix192ArchivedTakesNobody(tok);
  await events4FreeNoStripe();

  // Tidy up.
  await reset();
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  if (mock) mock.close();
  if (sinkSrv) sinkSrv.close();
  await closeDb();
  summary();
})().catch(e => { console.error(e); if (mock) mock.close(); if (sinkSrv) sinkSrv.close(); process.exit(1); });
