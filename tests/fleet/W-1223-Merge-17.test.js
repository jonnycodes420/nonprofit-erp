// fleet: "MERGE DROPS THE NON-SURVIVING EMAIL: the merged profile keeps only the surviving record's email; the other survives nowhere on the profile."
// fixed by: FIX-87
// inputs: two made-up people with different emails, merged, the second made the main email, the merge undone
//
// The record kept both; the open profile went on showing its first answer (fixed with the stale counts), and there was no
// way to choose the other. Red on main: the choice doesn't exist.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const ORG = "org_fleet_w1223me17";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Merge (fleet test)");
  const pair = async (a, b, ea, eb) => { const x = await person(tok, a, { email: ea }), y = await person(tok, b, { email: eb });
    const m = await api("POST", "/donors/merge", tok, { primaryId: x, secondaryId: y }); return { x, y, m }; };
  const read = async id => { const d = (await api("GET", `/donors/${id}`, tok)).body || {}; return [d.email, d.email2]; };
  const swap = id => api("PATCH", `/donors/${id}/contact`, tok, { swapEmails: true });
  const A = await pair("Marlow Tetherby", "Marlow Tetherbee", "marlow.one@fleet.invalid", "marlow.two@fleet.invalid");
  ok("both emails are on the kept record", A.m.status === 200 && String(await read(A.x)) === "marlow.one@fleet.invalid,marlow.two@fleet.invalid", await read(A.x));
  const s = await swap(A.x);
  ok("someone makes the second one the main email, and the first is kept", s.status === 200 && String(await read(A.x)) === "marlow.two@fleet.invalid,marlow.one@fleet.invalid", { s: s.body, now: await read(A.x) });
  await swap(A.x);

  const mergeId = A.m.body && (A.m.body.mergeId || A.m.body.id || (A.m.body.merge && A.m.body.merge.id));
  const u = await api("POST", `/data-health/merges/${mergeId}/undo`, tok);
  ok("Undo restores both people, each with their own email", u.status === 200 && String(await read(A.x)) === "marlow.one@fleet.invalid," && (await read(A.y))[0] === "marlow.two@fleet.invalid",
    { u: u.status, body: u.body, mergeBody: A.m.body, x: await read(A.x), y: await read(A.y) });

  const B = await pair("Isolde Fenwright", "Isolde Fenright", "isolde.one@fleet.invalid", "isolde.two@fleet.invalid");
  await q(`INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES ('sup_f1223me17', $1, 'isolde.two@fleet.invalid', 'bounced', 'resend_webhook') ON CONFLICT DO NOTHING`, [ORG]);
  const no = await swap(B.x);
  ok("an address that bounced can't be made the main one", no.status === 409 && (await read(B.x))[0] === "isolde.one@fleet.invalid", no);
  const C = await person(tok, "Corin Ashdown");
  ok("with no second email there is nothing to swap", (await swap(C)).status === 409);
});
