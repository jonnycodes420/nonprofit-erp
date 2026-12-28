// tests/lib/fix179Checks.js · FIX-179. A COUPLE'S RECORD BECOMES TWO PEOPLE, AND BOTH KEEP EVERY NO (fix59-data-health §3).
//
// Every split here is Data health's own Fix, over the API. The marks are read from the code (mergeMarks.js NOS), one couple for
// each, so a mark added later is asked about without anybody remembering to.
//
// What would make it fail: main, where the second person is added from a typed list of columns with no mark in it; one mark
// dropped from the copy (planted); the record read before the save instead of inside it, held (planted).
"use strict";
const crypto = require("crypto");
const path = require("path");
const { spawnSync } = require("child_process");
const { ok, q, api, BASE } = require("../helpers");
const { NOS } = require("../../server/dataHealth/mergeMarks");

const FIRST = ["Alec", "Brad", "Josh", "Kelly", "Leslie", "Paul", "James", "Thomas", "Mark", "Peter", "David", "Susan", "Linda", "Karen", "Nancy", "Helen", "Laura"];
const j = v => JSON.stringify(v);

function kit({ ORG, tok }) {
  let n = 0;
  const row = async id => ((await q("SELECT to_jsonb(d.*) AS j FROM donors d WHERE id=$1", [id]))[0] || {}).j || null;
  const couple = async (last, extra = {}, first = FIRST[n % FIRST.length]) => {
    const c = { id: `${ORG}_${++n}`, org_id: ORG, name: `${first} and Mary ${last}`, address: "14 Elm St", city: "Portland", state: "ME", zip: "04101",
      created_by: "system:test/fix179", created_by_name: "FIX-179 test", ...extra }, k = Object.keys(c);
    await q(`INSERT INTO donors (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c));
    return c.id;
  };
  const fix = async (...ids) => { const r = await api("POST", "/data-health/couples/apply", tok, { donorIds: ids }); if (r.status !== 201) throw new Error(`fix: ${r.status} ${j(r.body)}`); return r.body; };
  const undo = batchId => api("POST", "/data-health/couples/undo", tok, { batchId });
  const secondOf = async id => ((await q("SELECT created_donor_id AS i FROM name_fixes WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at DESC LIMIT 1", [ORG, id]))[0] || {}).i || null;
  const press = async email => {
    const p = Buffer.from(j({ email, orgId: ORG, source: "campaign" })).toString("base64url"), key = process.env.UNSUB_SECRET || process.env.JWT_SECRET || "local-test-secret";
    const r = await fetch(`${BASE}/unsubscribe?token=${p}.${crypto.createHmac("sha256", key).update(p).digest("base64url")}`, { method: "POST" });
    if (r.status !== 200) throw new Error("unsubscribe: " + r.status);
  };
  const offered = async () => { const [l, h] = await Promise.all([api("GET", "/data-health/couples", tok), api("GET", "/data-health", tok)]); return { ids: l.body.rows.map(r => r.donorId), count: h.body.counts.couples }; };
  return { ORG, tok, row, couple, fix, undo, secondOf, press, offered };
}

async function marks(k) {
  const { row, couple, fix, secondOf, press, offered, tok, ORG } = k;
  console.log("\n§3 FIX-179: both people keep every no");
  // one couple for each no, and one with none
  const nos = Object.keys(NOS), ids = {};
  for (const m of nos) ids[m] = await couple("Hubbardson", { [m]: true });
  ids.none = await couple("Hubbardson");
  await fix(...Object.values(ids));
  const wrong = [];
  for (const [m, id] of Object.entries(ids)) {
    const a = await row(id), b = await row(await secondOf(id));
    for (const c of nos) if (a[c] !== (c === m) || !b || b[c] !== (c === m)) wrong.push(`${m}: ${c} is ${a[c]} on the first and ${b && b[c]} on the second`);
  }
  ok(`§3 each of the ${nos.length} marks a no can be is on both people, alone; a couple with none gives neither any`, nos.length >= 7 && !wrong.length, wrong);

  const when = "2026-03-04T15:00:00+00:00", said = { auto_email_never: true, auto_email_by: "u_" + ORG, auto_email_by_name: "Allie Test", auto_email_at: when };
  const never = await couple("Norwood", said), always = await couple("Norwood", { auto_email: true, auto_email_by: "u_" + ORG, auto_email_by_name: "Allie Test", auto_email_at: when });
  await fix(never, always);
  const n2 = await row(await secondOf(never)), a2 = await row(await secondOf(always));
  ok("§3 Never goes with who said it and when", n2.auto_email_never && n2.auto_email_by === "u_" + ORG && n2.auto_email_by_name === "Allie Test" && +new Date(n2.auto_email_at) === +new Date(when), [n2.auto_email_by, n2.auto_email_at]);
  ok("§3 Always is one person's own choice, so the second person has neither", !a2.auto_email && !a2.auto_email_never && !a2.auto_email_by && !a2.auto_email_by_name && !a2.auto_email_at, [a2.auto_email, a2.auto_email_by]);

  // the address they share, and what is one person's
  const home = { address2: "Apt 2", country: "Canada", county: "York", address_unmailable: true, address_unmailable_reason: "returned", address_unmailable_at: when, is_sample: true };
  const own = { email: "alec.maylor@fix179.test", phone: "207-555-0144", notes: "Likes jazz.", tags: '["Gala"]', assigned_to: "u_" + ORG, board_member: true, planned_giving: true, in_pipeline: true, email_unreachable: true, phone_unreachable: true };
  const h1 = await couple("Maylor", { ...home, ...own }); await fix(h1);
  const h2 = await row(await secondOf(h1)), was = await row(h1), same = Object.keys(home).filter(c => j(h2[c]) !== j(was[c]));
  ok("§3 the address brings its country, county and \"mail came back\"; sample data stays sample", !same.length && h2.address_unmailable === true, same.map(c => [c, h2[c]]));
  const took = Object.keys(own).filter(c => h2[c] && h2[c] !== "[]");
  ok("§3 what is one person's (email, phone, notes, tags, owner, board) stays with the first", !took.length && was.email === own.email && was.notes === own.notes, took);

  // they unsubscribed by the link: marked, and from before the link marked anybody
  const p1 = await couple("Hubbins", { email: "one@fix179.test" }), p2 = await couple("Hubbins", { email: "two@fix179.test" }), p3 = await couple("Hubbins", { email: "three@fix179.test" });
  await press("one@fix179.test"); await press("two@fix179.test");
  await q("UPDATE donors SET do_not_email=false WHERE id=$1", [p2]);
  await q("DELETE FROM person_changes WHERE donor_id=$1", [p2]);
  await fix(p1, p2, p3);
  const dne = []; for (const p of [p1, p2, p3]) dne.push((await row(await secondOf(p))).do_not_email);
  ok("§3 a couple who unsubscribed by the link: the second person is do not email, also when only the address was stopped; one who never did isn't", j(dne) === "[true,true,false]", dne);

  // the mailing list, as it is downloaded
  const mail = async () => (await fetch(`${BASE}/donors/export/csv?purpose=mail`, { headers: { Authorization: "Bearer " + tok } })).text();
  const m1 = await couple("Quillfeather", { do_not_mail: true }), m2 = await couple("Plumtree"); await fix(m1, m2);
  const csv = await mail();
  ok("§3 neither of a do not mail couple is on the mailing list, and both of another are", !/Quillfeather/.test(csv) && /Mary Plumtree/.test(csv) && (csv.match(/Plumtree/g) || []).length >= 2, csv.split("\n").filter(l => /Quillf|Plumtree/.test(l)));

  // one of the two died, and nobody can say which
  const before = await offered(), dead = await couple("Lindell", { deceased: true }), live = await couple("Lindell"), now = await offered();
  ok("§3 a record marked deceased isn't offered as a couple, and the count is the list", !now.ids.includes(dead) && now.ids.includes(live) && now.count === now.ids.length && now.count === before.count + 1, { before: before.count, now: now.count, listed: now.ids.length });
  const all = await q("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1", [ORG]), d = await fix(dead), d1 = await row(dead);
  ok("§3 and Fix refuses it: the name stays and nobody is made", d.applied === 0 && / and Mary Lindell$/.test(d1.name) && (await q("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1", [ORG]))[0].n === all[0].n, [d, d1.name]);

  // two clicks at the same moment, several times over
  const twice = [];
  for (let i = 0; i < 6; i++) twice.push(await couple("Twiceby"));
  const both = await Promise.all(twice.flatMap(id => [fix(id), fix(id)]));
  const [{ n: marys }] = await q("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND name='Mary Twiceby'", [ORG]);
  ok("§3 two Fixes at the same moment make one second person", marys === twice.length && both.reduce((s, r) => s + r.applied, 0) === twice.length, { couples: twice.length, marys, applied: both.map(r => r.applied) });

  // a mark somebody is saving as Fix is pressed: Fix waits for it, and both people have it
  const { Client } = require("pg");
  const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  const busy = await couple("Waiting"); await c.connect();
  try {
    await c.query("BEGIN"); await c.query("UPDATE donors SET do_not_call=true WHERE id=$1", [busy]);
    const going = fix(busy);
    for (let i = 0; i < 100; i++) { if ((await q("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%donors%'")).length) break; await new Promise(r => setTimeout(r, 50)); }
    await c.query("COMMIT"); await going;
  } finally { await c.end(); }
  const w2 = await row(await secondOf(busy));
  ok("§3 a mark saved at the moment of the Fix is on both", (await row(busy)).do_not_call === true && !!w2 && w2.do_not_call === true, w2 && w2.do_not_call);
}

// The couples split before this build: scripts/ops/fix179-split-couples.js. The second person's marks are taken off as the old
// Fix left them, by nobody (a statement with no actor), then what people did since is planted beside it.
async function already(k) {
  const { row, couple, fix, secondOf, ORG, tok } = k, script = (...a) => { const r = spawnSync(process.execPath, [path.join(__dirname, "../../scripts/ops/fix179-split-couples.js"), `--org=${ORG}`, ...a], { encoding: "utf8", env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" } }); return { code: r.status, out: r.stdout + r.stderr }; };
  const lost = [...Object.keys(NOS), "address_unmailable"], by = "u_" + ORG;
  const all = Object.fromEntries(lost.map(c => [c, true]));
  const old = async set => { const id = await couple("Bygone", { ...set, ...(set.auto_email_never ? { auto_email_by: by, auto_email_by_name: "Allie Test", auto_email_at: "2026-03-04T15:00:00Z" } : {}) }); await fix(id); const s = await secondOf(id);
    await q(`UPDATE donors SET ${lost.map(c => `${c}=false`).join(", ")}, auto_email_by=NULL, auto_email_by_name=NULL, auto_email_at=NULL WHERE id=$1`, [s]); return { id, s }; };
  const lostAll = await old(all), clean = await old({}), since = await old({}), taken = await old({ do_not_call: true }), dead = await old({});
  await q("UPDATE donors SET do_not_mail=true WHERE id=$1", [since.id]);                      // set on the first since the split
  await q(`/*steward who=${by} row= */ UPDATE donors SET do_not_call=true WHERE id=$1`, [taken.s]);
  await q(`/*steward who=${by} row= */ UPDATE donors SET do_not_call=false WHERE id=$1`, [taken.s]);   // a person took it off the second
  const cl = await api("POST", `/donors/${since.id}/client`, tok, { on: true }), ne = await api("POST", `/donors/${since.id}/auto-email`, tok, { mode: "never" });
  if (cl.status !== 200 || ne.status !== 200) throw new Error(`plant: ${cl.status} ${ne.status}`);
  await q("UPDATE donors SET deceased=true, deceased_marked_at=NULL WHERE id=$1", [dead.id]);
  const ids = [lostAll, clean, since, taken, dead].flatMap(x => [x.id, x.s]), state = async () => j(await q("SELECT to_jsonb(d.*) AS d FROM donors d WHERE id = ANY($1) ORDER BY id", [ids]));
  const first = await state(), look = script(), line = w => (look.out.split("\n").find(l => l.startsWith(`  ${ORG}  ${w}  `)) || "").trim().split(/\s{2,}/).slice(2).join(" ");
  const words = [...Object.values(NOS).map(w => w || "client"), "mail came back"], got = Object.fromEntries(words.map(w => [w, line(w)]));
  const want = Object.fromEntries(words.map(w => [w, ["do not mail", "client", "never send automatic email"].includes(w) ? "1 1" : "1 0"]));
  ok("§3 the count: each mark a split lost, the ones set since apart, one a person took off left out; it changes nothing and names nobody", look.code === 0 && /MODE: READ ONLY/.test(look.out) && j(got) === j(want) && / 1 left out/.test(look.out) && (await state()) === first && !/Bygone|@/.test(look.out), [look.code, got, look.out]);
  const put = script("--apply"), s1 = await row(lostAll.s), s2 = await row(since.s), s3 = await row(taken.s), s4 = await row(dead.s), a1 = await row(lostAll.id);
  ok("§3 --apply puts back the lost ones on the second person, with who said Never and when, and nothing else", put.code === 0 && lost.every(c => s1[c] === true) && s1.auto_email_at === a1.auto_email_at && s1.auto_email_by === by
    && lost.every(c => !s2[c]) && !s3.do_not_call && !s4.deceased, [put.code, put.out, lost.filter(c => !s1[c])]);
  const log = await q("SELECT action, before_fields, after_fields, summary FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND user_id='system:fix179'", [ORG, lostAll.s]), after = await state(), again = script("--apply");
  ok("§3 each has a line in the audit log, the client mark's doesn't name it, and a second run finds nothing", log.length === lost.length && !/client/i.test(j(log)) && again.code === 0 && /Applied: 0 put back/.test(again.out) && (await state()) === after, [log.length, again.out]);
}

module.exports = { kit, marks, already };
