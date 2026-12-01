// fleet: "A duplicate volunteer application for an already active volunteer (same name and email) says ... \"You are in\" and lands nowhere" (the lead for 26 Nov, as FRESH-3's brief quotes it)
// fixed by: FRESH-3
// inputs: the public volunteer page's Apply form, sent with an active volunteer's own name and email; then Volunteers → Applications (made-up data in the test's own org)
//
// GATE-1 backfill. The applicant reads
// "You're already one of our volunteers.", never "You're in.", and the coordinator's Applications list shows it under
// Already a volunteer, with the person it went to, while nothing waits in Pending.
"use strict";
const { ok, api, BASE } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const SLUG = "fleet-brinehollow-tutors";

run(async () => {
  const tok = await freshOrg("org_fleet_w1126v02", "Brinehollow Tutors (fleet test)", { slug: SLUG });
  const pub = await api("PUT", "/volunteer-hub/recruitment", tok, { title: "Tutor with us", bodyHtml: "<p>Two hours a week.</p>", questions: [], published: true });
  ok("the volunteer page is published", pub.status === 200 && pub.body.published === true, pub.body);
  const vid = await person(tok, "Wilhelmina Saltmarsh", { personTypes: ["volunteer"], person_types: ["volunteer"] });
  const rec = (await api("GET", `/donors/${vid}`, tok)).body || {};
  ok("she is on file as a volunteer", JSON.stringify(rec.person_types || rec.personTypes || []).includes("volunteer"), rec.person_types || rec.personTypes);
  const r = await fetch(`${BASE}/volunteer-with/${SLUG}/apply`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ name: "Wilhelmina Saltmarsh", email: "wilhelmina.saltmarsh@fleet.invalid" }).toString() });
  const html = await r.text();
  ok("she reads \"You're already one of our volunteers.\", never \"You're in.\"", r.status === 200 && /You(&#39;|')re already one of our volunteers\./.test(html) && !/<h1>You(&#39;|')re in\.<\/h1>/.test(html), r.status);
  const apps = (await api("GET", "/volunteer-hub/applications", tok)).body || {};
  ok("Applications lists it under Already a volunteer, with her record", (apps.alreadyVolunteer || []).some(a => a.personId === vid), apps.alreadyVolunteer);
  ok("and nothing waits in Pending", apps.pending === 0 && !(apps.applications || []).length, { pending: apps.pending, n: (apps.applications || []).length });
});
