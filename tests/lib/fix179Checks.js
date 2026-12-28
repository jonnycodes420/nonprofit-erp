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

// ── UNDO ────────────────────────────────────────────────────────────────────
// It leaves alone what has changed since: one couple at a time, each whole one way or the other.
//
// What would make it fail: main (a gift on one second person fails the whole batch; hours, a mark or a task on them are lost; an
// erased person gets their name back); the check taken out of Undo (planted); a table Steward writes by itself counted as
// something added (planted: donor_scores).
const LEFT = " because something was added or changed since: ";
const settled = async (ORG, ids) => {   // the background work after a Fix has run for all of them
  for (let i = 0; i < 200; i++) {
    const [r] = await q(`SELECT (SELECT COUNT(DISTINCT donor_id) FROM donor_rhythm WHERE org_id=$1 AND donor_id = ANY($2))::int AS r, (SELECT COUNT(DISTINCT donor_id) FROM donor_scores WHERE org_id=$1 AND donor_id = ANY($2))::int AS s`, [ORG, ids]);
    if (r.r === ids.length && r.s === ids.length) return true;
    await new Promise(x => setTimeout(x, 100));
  }
  return false;
};

async function undos(k) {
  const { row, couple, fix, undo, secondOf, press, tok, ORG } = k, by = "u_" + ORG;
  console.log("\n§3 FIX-179: Undo leaves alone what has changed since");
  const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${j(r.body)}`); return r.body; };
  const typed = (sql, args) => q(`/*steward who=${by} row= */ ${sql}`, args);
  const day = "2026-12-01";
  // what happens after the split -> to the second person `s` or the first `f`; `kept` reads what must still be there
  const cases = {
    "a gift": [(s) => api("POST", `/donors/${s}/gifts`, tok, { amount: 50, date: day, type: "cash" }), s => q("SELECT 1 FROM gifts WHERE donor_id=$1", [s])],
    "a note": [(s) => api("POST", `/donors/${s}/interactions`, tok, { type: "note", note: "Prefers mornings", date: day }), s => q("SELECT 1 FROM interactions WHERE donor_id=$1 AND note LIKE 'Prefers%'", [s])],
    "a do not contact": [(s) => typed("UPDATE donors SET do_not_contact=true WHERE id=$1", [s]), s => q("SELECT 1 FROM donors WHERE id=$1 AND do_not_contact", [s])],
    "Never on automatic emails": [(s) => api("POST", `/donors/${s}/auto-email`, tok, { mode: "never" }), s => q("SELECT 1 FROM donors WHERE id=$1 AND auto_email_never", [s])],
    "the client mark": [(s) => api("POST", `/donors/${s}/client`, tok, { on: true }), s => q("SELECT 1 FROM donors WHERE id=$1 AND is_client", [s])],
    "an unsubscribe by the link": [async (s) => { must(await api("PATCH", `/donors/${s}/contact`, tok, { email: "mary.undo@fix179.test" }), "email"); await press("mary.undo@fix179.test"); }, s => q("SELECT 1 FROM donors WHERE id=$1 AND do_not_email", [s])],
    "volunteer hours": [(s) => api("POST", `/donors/${s}/volunteer-hours`, tok, { hours: 3, date: day }), s => q("SELECT 1 FROM volunteer_shifts WHERE person_id=$1", [s])],
    "a task": [(s) => q("INSERT INTO tasks (id,org_id,title,priority,done,donor_id,created_by) VALUES ($1,$2,'Call Mary','medium',0,$3,$4)", ["t_" + s, ORG, s, by]), s => q("SELECT 1 FROM tasks t JOIN donors d ON d.id = t.donor_id WHERE d.id=$1", [s])],
    "a monthly card plan": [(s) => q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,amount,interval,status,stripe_subscription_id) VALUES ($1,$2,$3,25,'month','active',$1)", ["sub_" + s, ORG, s]), s => q("SELECT 1 FROM recurring_subscriptions r JOIN donors d ON d.id = r.donor_id WHERE d.id=$1 AND r.status='active'", [s])],
    "a group she was put in by hand": [async (s) => { await q("INSERT INTO audiences (id,org_id,name,kind,segment,created_by) VALUES ($1,$2,'Choir','static','{}',$3)", ["aud_" + s, ORG, by]); must(await api("POST", `/groups/aud_${s}/members`, tok, { donorIds: [s] }), "group"); }, s => q("SELECT 1 FROM group_members WHERE donor_id=$1", [s])],
    "somebody merged into her": [async (s) => { const o = await couple("Folded", { name: "Marie Folded" }); must(await api("POST", "/data-health/merge", tok, { keptId: s, mergedId: o, a: s, b: o }), "merge"); }, s => q("SELECT 1 FROM donor_merges m JOIN donors d ON d.id = m.kept_id WHERE d.id=$1", [s])],
    "her move to another household": [async (s) => { await q("INSERT INTO households (id,org_id,name,created_by) VALUES ($1,$2,'Elsewhere',$3)", ["hh_" + s, ORG, by]); await typed("UPDATE donors SET household_id=$2 WHERE id=$1", [s, "hh_" + s]); }, s => q("SELECT 1 FROM donors WHERE id=$1 AND household_id=$2", [s, "hh_" + s])],
    "a child in their household": [async (s, f) => { const c = await couple("Kidd", { name: "Teddy Kidd" }); await typed("UPDATE donors SET household_id=(SELECT household_id FROM donors WHERE id=$2) WHERE id=$1", [c, f]); }, (s, f) => q("SELECT 1 FROM donors a JOIN donors c ON c.household_id = a.household_id WHERE a.id=$1 AND c.name='Teddy Kidd'", [f])],
    "a new name for the first": [(s, f) => typed("UPDATE donors SET name='Peter J Undoing' WHERE id=$1", [f]), (s, f) => q("SELECT 1 FROM donors WHERE id=$1 AND name='Peter J Undoing'", [f])],
    "the first in the Trash": [(s, f) => api("POST", "/donors/bulk-delete", tok, { ids: [f] }), (s, f) => q("SELECT 1 FROM donors WHERE id=$1 AND deleted_at IS NOT NULL AND name NOT LIKE '% and %'", [f])],
    "the first marked deceased": [(s, f) => api("POST", `/donors/${f}/deceased`, tok, { diedOn: "2026-12" }), (s, f) => q("SELECT 1 FROM donors WHERE id=$1 AND deceased", [f])],
    "somebody merged into the first": [async (s, f) => { const o = await couple("Folded", { name: (await row(f)).name }); must(await api("POST", "/data-health/merge", tok, { keptId: f, mergedId: o, a: f, b: o }), "merge"); }, (s, f) => q("SELECT 1 FROM donor_merges WHERE kept_id=$1 AND undone_at IS NULL", [f])],
    "somebody who was in their household merged into another": [async (s, f) => { const c = await couple("Lodger", { name: "Toby Lodger" }), o = await couple("Lodger", { name: "Tobias Lodger" }); await typed("UPDATE donors SET household_id=(SELECT household_id FROM donors WHERE id=$2) WHERE id=$1", [c, f]); must(await api("POST", "/data-health/merge", tok, { keptId: o, mergedId: c, a: o, b: c }), "merge"); await typed("UPDATE donors SET household_id=NULL WHERE id=$1", [o]); }, (s, f) => q("SELECT 1 FROM donor_merges m JOIN donors d ON d.id=$1 WHERE m.merged_before ->> 'household_id' = d.household_id", [f])],
    "the client mark taken off her": [(s) => api("POST", `/donors/${s}/client`, tok, { on: false }), (s, f) => q("SELECT 1 FROM donors a, donors b WHERE a.id=$1 AND b.id=$2 AND a.is_client AND NOT b.is_client", [f, s]), { is_client: true }],
    "mail came back, taken off her": [(s) => typed("UPDATE donors SET address_unmailable=false, address_unmailable_reason=NULL, address_unmailable_at=NULL WHERE id=$1", [s]), (s, f) => q("SELECT 1 FROM donors a, donors b WHERE a.id=$1 AND b.id=$2 AND a.address_unmailable AND NOT b.address_unmailable", [f, s]), { address_unmailable: true, address_unmailable_reason: "returned" }],
    "the second in the Trash": [(s) => api("POST", "/donors/bulk-delete", tok, { ids: [s] }), s => q("SELECT 1 FROM donors WHERE id=$1 AND deleted_at IS NOT NULL", [s])],
  };
  const plan = [];
  for (const what of Object.keys(cases)) plan.push({ what, f: await couple("Undoing", cases[what][2]) });
  for (const p of plan) { p.batch = (await fix(p.f)).batchId; p.s = await secondOf(p.f); }
  const wrong = [], words = [];
  for (const p of plan) {
    const [act, kept] = cases[p.what], r = await act(p.s, p.f); if (r && r.status) must(r, p.what);
    const [{ before_name: was }] = await q("SELECT before_name FROM name_fixes WHERE batch_id=$1", [p.batch]);
    const u = await undo(p.batch), a = await row(p.f), b = await row(p.s);
    if (u.status !== 200 || u.body.undone !== 0 || !b || !a || a.name === was || !(await kept(p.s, p.f)).length) wrong.push([p.what, u.status, u.body.undone, a && a.name, !!b]);
    if (u.body.sentence !== `Nothing was undone,${LEFT}${was}.`) words.push([p.what, u.body.sentence]);
  }
  ok(`§3 each of ${plan.length} things that can happen since leaves the couple as two people, and is still there`, !wrong.length, wrong);
  ok("§3 and the line says so, naming the couple", !words.length, words);
  const folded = await q("SELECT id, merged_id FROM donor_merges WHERE org_id=$1 AND undone_at IS NULL AND (kept_id = ANY($2) OR merged_name = 'Toby Lodger')", [ORG, plan.flatMap(p => [p.f, p.s])]), back = [];
  for (const m of folded) { const r = await api("POST", `/data-health/merges/${m.id}/undo`, tok, {}), b = await row(m.merged_id); back.push([r.status, !!b && !b.deleted_at]); }
  ok("§3 and each of those merges can still be undone: the person merged away is back", folded.length === 3 && back.every(b => b[0] === 200 && b[1]), back);

  // an unsubscribe from before the link marked anybody: the split gave her the no, and that isn't a change
  const early = async (n, first) => { const email = `early${n}@fix179.test`; await q("INSERT INTO email_suppressions (id,org_id,email,reason,source,created_at) VALUES ($1,$2,$3,'unsubscribed','campaign','2026-01-01')", [`sup179_${ORG}_${n}`, ORG, email]); return couple("Earlyhouse", { email }, first); };
  const q1 = await early(1, "Alec"), q2 = await early(2, "Brad"), bq1 = await fix(q1), bq2 = await fix(q2), g1 = await row(await secondOf(q1));
  await typed("UPDATE donors SET do_not_email=true WHERE id=$1", [q2]); await typed("UPDATE donors SET do_not_email=false WHERE id=$1", [q2]);   // somebody decided it for the first since
  const uq1 = await undo(bq1.batchId), uq2 = await undo(bq2.batchId);
  ok("§3 an old unsubscribe by link: her do not email came with the split, so an Undo at once goes through", g1.do_not_email === true && uq1.body.undone === 1 && (await row(q1)).name === "Alec and Mary Earlyhouse", [g1.do_not_email, uq1.body]);
  ok("§3 but not once a person took that mark off the first", uq2.body.undone === 0 && (await row(await secondOf(q2))).do_not_email === true, uq2.body);

  // the client mark and "mail came back" set on the first since are the first's, as any other mark is
  const own = [await couple("Ownley", {}, "Alec"), await couple("Ownley", {}, "Brad"), await couple("Ownley", {}, "Josh")], bw = await fix(...own);
  must(await api("POST", `/donors/${own[0]}/client`, tok, { on: true }), "client"); must(await api("POST", "/privacy/clients/mark", tok, { donorIds: [own[1]], apply: true }), "clients");
  await typed("UPDATE donors SET address_unmailable=true, address_unmailable_reason='returned', address_unmailable_at=NOW() WHERE id=$1", [own[2]]); await new Promise(x => setTimeout(x, 500));
  const uw = await undo(bw.batchId);
  ok("§3 those two set on the first since stay on them, and the couple goes back", uw.body.undone === 3 && (await row(own[0])).is_client && (await row(own[1])).is_client && (await row(own[2])).address_unmailable, uw.body);
  const none = await api("POST", "/data-health/couples/apply", tok, { donorIds: [plan[0].f] });
  ok("§3 a Fix that finds nothing left to do offers no Undo", none.status === 201 && none.body.applied === 0 && none.body.batchId === null, none.body);

  // one of three in one press
  const three = [await couple("Batchley", {}, "Nancy"), await couple("Batchley", {}, "Helen"), await couple("Batchley", {}, "Laura")], b3 = await fix(...three), mid = await secondOf(three[1]);
  must(await api("POST", `/donors/${mid}/gifts`, tok, { amount: 73, date: "2026-11-11", type: "cash" }), "gift");
  const u3 = await undo(b3.batchId), names = (await q("SELECT name FROM donors WHERE id = ANY($1) ORDER BY id", [three])).map(r => r.name).sort();
  ok("§3 three couples in one press, a gift on one: two are back, the third is two people with the gift", u3.status === 200 && u3.body.undone === 2 && j(names) === j(["Helen Batchley", "Laura and Mary Batchley", "Nancy and Mary Batchley"])
    && (await q("SELECT 1 FROM gifts WHERE donor_id=$1", [mid])).length === 1 && (await q("SELECT 1 FROM donors WHERE org_id=$1 AND name='Mary Batchley'", [ORG])).length === 1, [u3.status, u3.body, names]);
  ok("§3 \"Undone. 2 names are back as they were. Left as it is now, because …\"", u3.body.sentence === `Undone. 2 names are back as they were. Left as it is now,${LEFT}Helen and Mary Batchley.`, u3.body.sentence);
  const five = []; for (let i = 0; i < 5; i++) five.push(await couple("Manyfold", {}, FIRST[i]));
  const b5 = await fix(...five); await typed("UPDATE donors SET name='Someone Else' WHERE id = ANY($1)", [five]);
  const u5 = await undo(b5.batchId), said5 = u5.body.sentence || "";
  ok("§3 more than three are three names and a count", said5.startsWith(`Nothing was undone,${LEFT}`) && (said5.match(/ and Mary Manyfold/g) || []).length === 3 && said5.endsWith("; and 2 more."), said5);
  const two = [await couple("Pairley", {}, "Alec"), await couple("Pairley", {}, "Brad"), await couple("Pairley", {}, "Josh")], b2 = await fix(...two); await typed("UPDATE donors SET name='Someone Else' WHERE id = ANY($1)", [two.slice(0, 2)]);
  const u2 = await undo(b2.batchId);
  ok("§3 \"Left as they are now\" for more than one", /^Undone\. 1 name is back as they were\. Left as they are now, because .*: (Alec and Mary Pairley; Brad|Brad and Mary Pairley; Alec) and Mary Pairley\.$/.test(u2.body.sentence), u2.body.sentence);

  // a no taken off the first since is still the second's own
  const off = [await couple("Offley", { do_not_mail: true }, "Alec"), await couple("Offley", { auto_email_never: true, auto_email_by: by, auto_email_at: "2026-03-04T15:00:00Z" }, "Brad")], bO = await fix(...off);
  await typed("UPDATE donors SET do_not_mail=false WHERE id=$1", [off[0]]); must(await api("POST", `/donors/${off[1]}/auto-email`, tok, { mode: "follows" }), "follows");
  const uO = await undo(bO.batchId), sO = []; for (const id of off) sO.push(await row(await secondOf(id)));
  ok("§3 a no taken off the first person since isn't lost for the second: they stay two people", uO.body.undone === 0 && !!sO[0] && sO[0].do_not_mail === true && !!sO[1] && sO[1].auto_email_never === true, uO.body);

  // a mark on the first since stays on them, and an Undo at once is exact, with the background work done
  const f1 = await couple("Firstly"), bf = await fix(f1); await typed("UPDATE donors SET do_not_contact=true WHERE id=$1", [f1]);
  const uf = await undo(bf.batchId), af = await row(f1);
  ok("§3 a mark set on the first since stays on them after Undo", uf.body.undone === 1 && / and Mary Firstly$/.test(af.name) && af.do_not_contact === true, [uf.body, af.name]);
  const full = Object.fromEntries(Object.keys(NOS).map(c => [c, true]));
  await q("INSERT INTO households (id,org_id,name,created_by) VALUES ($1,$2,'Exact',$3)", [ORG + "_hh", ORG, by]);
  await q("INSERT INTO audiences (id,org_id,name,kind,segment,rules,created_by) VALUES ($1,$2,'Everyone in Maine','dynamic','{}',$3,$4)", [ORG + "_dyn", ORG, j({ state: "ME" }), by]);
  await q("INSERT INTO group_sweep_seen (org_id,group_id,donor_id,seen_on) VALUES ($1,$2,'__baseline__','')", [ORG, ORG + "_dyn"]);
  const exact = [await couple("Exactly", { ...full, auto_email_by: by, auto_email_at: "2026-03-04T15:00:00Z", email: "exact@fix179.test", address_unmailable: true, address_unmailable_reason: "returned" }), await couple("Exactly", { household_id: ORG + "_hh", notes: "Likes jazz.", spouse_name: "Old Spouse" }), await couple("Exactly")];
  const snap = async () => j(await q("SELECT to_jsonb(d.*) - 'updated_at' AS d FROM donors d WHERE id = ANY($1) ORDER BY id", [exact])), count = async () => j(await q("SELECT (SELECT COUNT(*) FROM donors WHERE org_id=$1) AS d, (SELECT COUNT(*) FROM households WHERE org_id=$1) AS h", [ORG]));
  const s0 = await snap(), c0 = await count(), be = await fix(...exact), made = []; for (const id of exact) made.push(await secondOf(id));
  const ran = await settled(ORG, made), wrote = await q("SELECT 1 FROM group_sweep_seen WHERE org_id=$1 AND donor_id = ANY($2)", [ORG, made]), ue = await undo(be.batchId);
  ok("§3 an Undo with nothing added since is exact, once the background work has written its scores, rhythm and smart groups", ran && wrote.length === made.length && ue.body.undone === 3 && ue.body.sentence === "Undone. 3 names are back as they were." && (await snap()) === s0 && (await count()) === c0, [ran, wrote.length, ue.body, (await snap()) === s0, c0, await count()]);
  const refs = (await q(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema='public' AND column_name IN ('donor_id','person_id')`)), orphans = [];
  for (const { t, c } of refs) if (!["name_fixes", "fin_audit_log"].includes(t) && (await q(`SELECT 1 FROM "${t}" WHERE "${c}" = ANY($1) LIMIT 1`, [made])).length) orphans.push(t);
  ok("§3 and nothing is left pointing at the people it took away", !orphans.length, orphans);

  // two presses of Undo at once
  const o1 = await couple("Oncely"), bo = await fix(o1), both = await Promise.all([undo(bo.batchId), undo(bo.batchId)]);
  ok("§3 two Undos at the same moment: one does it, the other finds nothing to undo", j(both.map(r => r.status).sort()) === "[200,404]", both.map(r => [r.status, r.body]));

  // erased since: their name is never written back, nor said, whichever of the two it was
  const erase = async (id, name) => must(await api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE", reason: "asked", name, typed: name, confirmName: name }), "erase");
  const e1 = await couple("Erstwhile", {}, "Leslie"), e2 = await couple("Erstwhile", {}, "Kelly"), b1 = await fix(e1), b2e = await fix(e2);
  await erase(e1, "Leslie Erstwhile"); await erase(await secondOf(e2), "Mary Erstwhile");
  const x1 = await undo(b1.batchId), x2 = await undo(b2e.batchId);
  ok("§3 an erased first person stays erased, and the line says \"an erased record\"", (await row(e1)).name === "Erased person" && x1.body.sentence === `Nothing was undone,${LEFT}an erased record.`, [(await row(e1)).name, x1.body]);
  ok("§3 nor does it say the name of an erased second person", (await row(e2)).name === "Kelly Erstwhile" && x2.body.sentence === `Nothing was undone,${LEFT}an erased record.`, x2.body);

  // the same Undo on cleaned names
  const clean = async (name, extra = {}) => couple("", { name, notes: "Likes jazz.", ...extra });
  const ns = { gone: await clean("Sadie (send with Tess's) Norwood"), line: await clean("Bryn (moved to Bath) Maylor"), same: await clean("Odile (his aunt) Tarrant"), plain: await clean("Cora (board alum) Lindell"), blank: await clean("Imogen (choir) Pell", { notes: null }), moved: await clean("Linus (retired) Strake"), cut: await clean("Hugo (treasurer) Vane"), mark: await clean("**Teodor Brannigan") };
  const nf = must(await api("POST", "/data-health/names/apply", tok, { donorIds: Object.values(ns) }), "names");
  await erase(ns.gone, "Sadie Norwood");
  await typed("UPDATE donors SET notes = notes || E'\\nCalled 12 Dec, wants a visit.' WHERE id = ANY($1)", [[ns.line, ns.mark]]);
  await typed("UPDATE donors SET notes = notes || ' Told us in May.' WHERE id=$1", [ns.same]);
  await typed("UPDATE donors SET name = 'Linus B Strake' WHERE id=$1", [ns.moved]);
  await typed("UPDATE donors SET notes = 'Likes opera now.' WHERE id=$1", [ns.cut]);
  const nu = await api("POST", "/data-health/names/undo", tok, { batchId: nf.batchId }), now = {}; for (const [w, id] of Object.entries(ns)) { const r = await row(id); now[w] = [r.name, r.notes]; }
  ok("§4 FIX-179: cleaned names: an erased person stays erased, name and notes, and one renamed since keeps the new name", j(now.gone) === j(["Erased person", null]) && now.moved[0] === "Linus B Strake", [now.gone, now.moved]);
  ok("§4 what was typed in Notes since stays, and only the line the fix added goes", j(now.line) === j(["Bryn (moved to Bath) Maylor", "Likes jazz.\nCalled 12 Dec, wants a visit."]) && j(now.same) === j(["Odile (his aunt) Tarrant", "Likes jazz.\nTold us in May."])
    && j(now.cut) === j(["Hugo (treasurer) Vane", "Likes opera now."]) && j(now.mark) === j(["**Teodor Brannigan", "Likes jazz.\nCalled 12 Dec, wants a visit."]), now);
  ok("§4 with nothing typed, name and Notes are as they were", j(now.plain) === j(["Cora (board alum) Lindell", "Likes jazz."]) && j(now.blank) === j(["Imogen (choir) Pell", null]), [now.plain, now.blank]);
  ok("§4 and the line counts both", nu.body.undone === 6 && nu.body.sentence.startsWith(`Undone. 6 names are back as they were. Left as they are now,${LEFT}`) && nu.body.sentence.includes("an erased record") && !/Sadie|Norwood/.test(nu.body.sentence), nu.body);
  const cs = await couple("", { name: "ODALYS UPPERTON" }), sug = ((await api("GET", "/data-health/suggestions?kind=name_case", tok)).body.rows || []).find(r => r.donorId === cs);
  const acc = must(await api("POST", "/data-health/suggestions/accept", tok, { items: [{ kind: "name_case", key: sug.key }] }), "accept"); await typed("UPDATE donors SET name='Odalys Upperton-Vane' WHERE id=$1", [cs]);
  const su = await api("POST", "/data-health/suggestions/undo", tok, { batchId: acc.nameBatchId }), hist = (await api("GET", `/donors/${cs}/field-history?field=name`, tok)).body.rows || [];
  ok("§4 a name put in ordinary letters and changed since is left too, and its History has no line for an Undo that didn't happen", su.body.undone === 0 && (await row(cs)).name === "Odalys Upperton-Vane" && !hist.some(h => /undone/i.test(j(h))), [su.body, hist.length]);
}

module.exports = { kit, marks, already, undos };
