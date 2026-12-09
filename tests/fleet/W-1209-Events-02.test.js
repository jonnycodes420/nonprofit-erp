// fleet: "A future-dated event (Dec 20, 2026) shows Came 0 with '1 of 1 checked in'."
// fixed by: HONEST-11
// inputs: a staff (officer) user; an event a month ahead with one guest checked in early (the check-in route, answered "Record attendance for that date") and one who said yes; the event page's Came (GET /events/:id/report) beside the check-in count (GET /events/:id/kiosk); then the same guest at an event whose day has come
//
// HONEST-11 item 2. HONEST-8 made Came wait for the event's day, but the check-in count read the same figures without
// the org's today, so a future event said "Came 0" beside "1 of 1 checked in". The count now reads with today, and its
// sentence says who was marked in early and that they count on the day. Red on main: the kiosk said 1 checked in.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE, civilPlusDays } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209ev02";
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Early Check-in Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;
  const ahead = await api("POST", "/events", admin, { name: "Winter Lanterns", eventType: "gala", date: civilPlusDays(30) });
  const today = await api("POST", "/events", admin, { name: "Harvest Table", eventType: "gala", date: civilPlusDays(0) });
  const a = await person(admin, "Petra Pinecroft"), b = await person(admin, "Quill Quarry");

  for (const ev of [ahead.body.id, today.body.id]) {
    for (const d of [a, b]) {
      await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,status,source) VALUES ($1,$2,$3,$4,$5,'confirmed','system:test:fleet')`,
        [`ea_${ev}_${d}`.slice(0, 60), ORG, ev, d, d === a ? "Petra Pinecroft" : "Quill Quarry"]);
    }
    // Petra is checked in by the staff member at the door's own route (early, for the event ahead: past its question).
    const c = await api("POST", `/events/${ev}/check-in`, staff, { attendeeId: `ea_${ev}_${a}`.slice(0, 60), forShiftDate: true });
    ok(`setup: Petra is checked in (${ev === ahead.body.id ? "a day ahead, past its question" : "on the day"})`, c.status < 300, c.body);
  }

  const came = async ev => { const r = await api("GET", `/events/${ev}/report`, staff); const f = (r.body.figures || []).find(x => x.key === "attended"); return f ? f.value : null; };
  const kiosk = async ev => (await api("GET", `/events/${ev}/kiosk`, staff)).body;

  const kA = await kiosk(ahead.body.id), cA = await came(ahead.body.id);
  ok("a day ahead: Came is 0 (nobody has come to a day still ahead)", cA === 0, cA);
  ok("a day ahead: the check-in count says the same as Came", kA.checkedIn === cA, { checkedIn: kA.checkedIn, came: cA, sentence: kA.sentence });
  ok("a day ahead: the sentence says who was marked in early and when they count", kA.early === 1 && /marked in early and will count as came on the day/.test(kA.sentence || ""), kA.sentence);

  const kT = await kiosk(today.body.id), cT = await came(today.body.id);
  ok("on the day: Came counts Petra, and so does the check-in count", cT === 1 && kT.checkedIn === 1, { checkedIn: kT.checkedIn, came: cT });
  ok("on the day: no early line", !kT.early && !/early/.test(kT.sentence || ""), kT.sentence);
});
