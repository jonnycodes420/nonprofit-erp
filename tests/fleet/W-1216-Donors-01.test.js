// fleet: "Ledger Recheck One filed 3 times and Ledger Recheck Two 4 times, each added with no warning" and "Data Health lists pairs, not the group of three"
// fixed by: HONEST-16
// inputs: one name and one email typed three times on + Add, To confirm and Add a volunteer; then Donors, Data health
//
// The + Add form asked only when the email was on file; To confirm and Add a volunteer asked nothing about a name. Data
// Health listed three records of one name as three pairs.
// Red on main: 201 for the same name with no email; the check and the volunteer write a second person; no groups.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1216d1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Donors-01 (test)");
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]))[0].n);
  const add = b => api("POST", "/donors", tok, { askFirst: true, ...b });
  const one = (await add({ name: "Corwin Ledgerby", email: "corwin@ledgerby.invalid" })).body;

  const byName = await add({ name: "  corwin   LEDGERBY " });
  ok("+ Add with a name on file, no email typed, shows who it is and adds nobody", byName.status === 409 && byName.body.code === "person_on_file"
    && byName.body.others[0].id === one.id && byName.body.sentence === "Corwin Ledgerby is already on file (corwin@ledgerby.invalid). Open them, or add a new person anyway?" && (await n()) === 1, byName);
  const byMail = await add({ name: "C. Ledger", email: "Corwin@Ledgerby.invalid" });
  ok("+ Add with an email on file asks too", byMail.status === 409 && byMail.body.others[0].id === one.id && (await n()) === 1, byMail);
  const quick = await api("POST", "/gifts/new-person", tok, { person: { firstName: "Corwin", lastName: "Ledgerby" }, amount: "25", date: civilDay() });
  ok("Record a gift's + New person asks", quick.status === 409 && quick.body.matches[0].id === one.id && (await n()) === 1, quick);
  const vol = await api("POST", "/volunteer-hub/people", tok, { name: "Corwin Ledgerby", askFirst: true });
  ok("Add a volunteer with a name on file asks", vol.status === 409 && vol.body.code === "person_on_file" && (await n()) === 1, vol);
  await q(`INSERT INTO capture_items (id, org_id, kind, stakes, status, source, proposal, created_by, created_by_name)
    VALUES ('cap_w1216d1',$1,'check','money','waiting','photo',$2::jsonb,'system:fleet','Fleet test')`, [ORG, JSON.stringify({ amount: { cents: 2500, settled: true } })]);
  const cap = await api("POST", "/capture/cap_w1216d1/confirm", tok, { kind: "check", amountCents: 2500, date: civilDay(), newPerson: { name: "Corwin Ledgerby" } });
  const [card] = await q(`SELECT status FROM capture_items WHERE id='cap_w1216d1'`);
  ok("To confirm's new person asks, writes nobody, and the card still waits", cap.status === 409 && cap.body.code === "person_on_file" && (await n()) === 1 && card.status === "waiting", { cap, card });

  const two = await add({ name: "Corwin Ledgerby", email: "corwin@ledgerby.invalid", confirmNew: true }), three = await add({ name: "Corwin Ledgerby", email: "corwin@ledgerby.invalid", confirmNew: true });
  ok("Add anyway adds them", two.status === 201 && three.status === 201 && (await n()) === 3, [two.status, three.status]);
  const four = await add({ name: "Corwin Ledgerby" });
  ok("with three on file the question says three", four.status === 409 && /^3 records are already named Corwin Ledgerby\./.test(four.body.sentence) && four.body.others.length === 3, four.body);

  const d = (await api("GET", "/data-health/duplicates", tok)).body, h = (await api("GET", "/data-health", tok)).body, s = (await api("GET", "/data-health/suggestions?kind=duplicate", tok)).body;
  ok("Data health lists one group of three, and its line, its list and its queue all say one", d.groupTotal === 1 && d.groups[0].people.length === 3 && d.groups[0].pairs.length === 3
    && h.counts.duplicates === 1 && s.byKind.duplicate === 1 && s.rows[0].records === 3, { groupTotal: d.groupTotal, counts: h.counts && h.counts.duplicates, s: s.byKind });
  const acc = await api("POST", "/data-health/suggestions/accept", tok, { items: [{ kind: "duplicate", key: s.rows[0].key }] });
  const after = (await api("GET", "/data-health/duplicates", tok)).body;
  ok("Accept merges the three into one, the first added kept", acc.status === 201 && (await n()) === 1 && after.groupTotal === 0
    && (await q(`SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]))[0].id === one.id, { acc: acc.body, left: await n() });

  // HONEST-16b: the walk on staging typed a name and nothing else, three times. "Jon"/"John" was offered on the name alone; the same name never was.
  for (let i = 0; i < 3; i++) await add({ name: "Odalys Penhallow", confirmNew: true });
  await add({ name: "Tamsin Orrery", email: "tamsin@orrery.invalid", confirmNew: true }); await add({ name: "Tamsin Orrery", email: "t.orrery@elsewhere.invalid", confirmNew: true });
  const bare = (await api("GET", "/data-health/suggestions?kind=duplicate", tok)).body;
  ok("three records of one name and nothing else are one group of three, low confidence; two with different emails and no gifts are left alone",
    bare.byKind.duplicate === 1 && bare.rows[0].records === 3 && bare.rows[0].confidence === "low" && /name only: the names are the same; no address, phone or email in common/.test(bare.rows[0].found), bare.rows);
});
