// tests/connect2/fix74.js: FIX-74 item 5. A FIRST CONNECTION GETS ITS MOMENT, ONCE PER ORG PER TOOL.
//
// Run by tests/connect2-sources.test.js. Zapier connects with no staff screen open (a zapier.com address added
// through POST /webhooks), so its moment is claimed by the next Connections visit. The claim is the whole rule:
//   §F1 the first Zapier address marks the org's first Zapier connection: one connection_firsts row, stamped
//   §F2 the next claim hands it out once, as a first, in its own words ("Zapier is connected." + what is now possible)
//   §F3 a second claim, and a second admin of the same org, get nothing
//   §F4 a reconnect (the address removed, then added again) marks nothing and claims nothing: still one row
//   §F5 another org connecting Zapier gets its own first (the fact is per org)
//   §F6 a non-Zapier address marks nothing
//
// HOW IT GOES RED (planted, docs/history/FIX-74.md): markFirst never writing the row ("the flag never set") and
// the claim celebrating whatever is connected turns §F1, §F3 and §F4 red, because every visit fires.

const bcrypt = require("bcryptjs");

const ORG = "org_fix74_conn", ORG2 = "org_fix74_conn2";
const A1 = "fix74-admin@fix74-conn-fixture.org", A2 = "fix74-second@fix74-conn-fixture.org", B1 = "fix74-admin@fix74-conn2-fixture.org";
const ZAP = "https://hooks.zapier.com/hooks/catch/1234/fix74/";

async function clean(q) {
  for (const o of [ORG, ORG2]) {
    for (const t of ["connection_firsts", "webhook_endpoints", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
  }
}

async function run({ ok, login, api, q }) {
  console.log("FIX-74 item 5: a first connection gets its moment, once\n");
  await clean(q);
  const hash = bcrypt.hashSync("loadtest1234", 10);
  try {
    for (const [o, slug] of [[ORG, "fix74conn"], [ORG2, "fix74conn2"]])
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Fix74 Connections',$2,1,'active','team')`, [o, slug]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix74_a1',$1,$2,$3,'Rosa Delgado','admin'),
             ('u_fix74_a2',$1,$4,$3,'Ken Whitfield','admin')`, [ORG, A1, hash, A2]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix74_b1',$1,$2,$3,'Ines Marlow','admin')`, [ORG2, B1, hash]);
    const t1 = await login(A1), t2 = await login(A2), tb = await login(B1);
    const rows = o => q(`SELECT tool, created_by, created_by_name, shown_at FROM connection_firsts WHERE org_id=$1`, [o]);
    const claim = tok => api("POST", "/connections/moments/claim", tok, {});

    const before = await claim(t1);
    ok("§F0 nothing connected: the claim is empty", before.status === 200 && Array.isArray(before.body?.moments) && before.body.moments.length === 0, before.body);

    const made = await api("POST", "/webhooks", t1, { url: ZAP, events: ["gift.created"] });
    ok("§F1 the Zapier address is made", made.status === 201, made.body);
    const r1 = await rows(ORG);
    ok("§F1 the first Zapier connection is one stored row, stamped with who connected it, not yet shown",
       r1.length === 1 && r1[0].tool === "zapier" && r1[0].created_by === "u_fix74_a1" && r1[0].created_by_name === "Rosa Delgado" && r1[0].shown_at === null, r1);

    const c1 = await claim(t1);
    const m = (c1.body?.moments || [])[0];
    ok("§F2 the next Connections visit gets it once, as a first", c1.body?.moments?.length === 1 && m.tool === "zapier" && m.first === true, c1.body);
    ok("§F2 the toast leads with what is now possible, in Zapier's own words",
       m && m.title === "Zapier is connected." && /Zaps can use your people and gifts now/.test(m.line || ""), m);

    const c2 = await claim(t1), c3 = await claim(t2);
    ok("§F3 a second claim gets nothing", c2.body?.moments?.length === 0, c2.body);
    ok("§F3 a second admin of the same org gets nothing", c3.body?.moments?.length === 0, c3.body);

    const del = await api("DELETE", `/webhooks/${made.body.id}`, t1);
    const again = await api("POST", "/webhooks", t2, { url: ZAP, events: ["gift.created"] });
    const c4 = await claim(t2);
    const r4 = await rows(ORG);
    ok("§F4 a reconnect (removed, added again by another admin) claims nothing", del.status < 300 && again.status === 201 && c4.body?.moments?.length === 0, { del: del.status, again: again.status, c4: c4.body });
    ok("§F4 a reconnect marks nothing: still one row, still the first admin's", r4.length === 1 && r4[0].created_by === "u_fix74_a1", r4);

    await api("POST", "/webhooks", tb, { url: ZAP, events: ["gift.created"] });
    const cb = await claim(tb);
    ok("§F5 another org's first Zapier connection is its own first", cb.body?.moments?.length === 1 && cb.body.moments[0].first === true, cb.body);

    await q(`DELETE FROM connection_firsts WHERE org_id=$1`, [ORG2]);
    await api("POST", "/webhooks", tb, { url: "https://example.org/fix74-hook", events: ["gift.created"] });
    ok("§F6 an address that is not Zapier marks nothing", (await rows(ORG2)).length === 0);
  } finally {
    await clean(q);
  }
}

module.exports = { run };
