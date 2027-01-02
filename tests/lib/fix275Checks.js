// tests/lib/fix275Checks.js · FIX-275 and FIX-282 part 2. UNDOING A MERGE GIVES EACH PERSON BACK WHAT WAS THEIRS, IN ANY ORDER.
// Part of clean1-merge. Made-up people, organizations of their own (tests/lib/fix249Checks.js world), driven through the routes.
//
// A person is compared WHOLE: every column of their record, and every row that names them in any table a merge moves (MERGE_REFS), before
// the merges and after the undos. What Steward works out by itself, a moment later, is left out by name (WORKED).
//   orders   every order of undoing two and three merges; random merges and undos among five people, the same ones each run
//   edits    each thing somebody can change while two people are one: whose it is afterwards, and the words that say so
//   ties     one gift both records held, a soft credit and a link between the people merged, groups, refunds and dates changed meanwhile
//   refusals a merge of a merge, a newer merge that can't be made again: nothing at all changes, and the sentence says what to do first
//   look     what Undo would do, said before the press: the same sentence, and not one row of the organization is different
//   doors    the Trash, the household split, the assistant; who may know a name
//   thanks   (FIX-282) what a gift started since the merge goes back with the gift: its draft, open step, task, journey and emails
//
// HOW IT GOES RED (planted, see the PR): the whole old copy put back; the newer merges left standing; one column out of NAMED; lateWork
// doing nothing; look saving what it ran; startedGoesBack doing nothing; a letter that thanks for both people's gifts left whole.
"use strict";
const { world } = require("./fix249Checks");
const { drainQueue } = require("./drainQueue");
const J = JSON.stringify;
const WORKED = new Set(["updated_at", "wealth_score", "capacity_tier", "score_confidence", "score_last_updated", "score_rationale", "geocoded_at", "geocode_status", "geocode_attempts", "geocode_error", "geocode_provider", "geocode_key", "latitude", "longitude", "county"]);
const LATER = new Set(["person_signals", "donor_rhythm", "donor_scores", "person_changes", "import_person_changes", "donor_group_crossings", "group_crossings"]);   // written by what follows a change, and History itself

async function tools({ api, q, login }, tag) {
  const w = await world({ api, q, login }, tag), { MERGE_REFS } = require("../../routes/dataHealth");
  const real = new Set((await q("SELECT table_name || '.' || column_name AS k FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id'")).map(r => r.k.split(".")[0]));
  const refs = MERGE_REFS.filter(([t, , how]) => real.has(t) && !LATER.has(t) && how !== "derived");
  const settled = async (all = false) => { for (let i = 0; i < 2; i++) await drainQueue(q, { orgId: w.O, scores: all }); };
  const col = (await q("SELECT table_name t, column_name c, data_type d FROM information_schema.columns WHERE table_schema='public'")).reduce((m, r) => m.set(`${r.t}.${r.c}`, r.d), new Map());
  const whole = async d => {
    const [{ j }] = await q("SELECT to_jsonb(d.*) j FROM donors d WHERE id=$1", [d]), o = {};
    for (const k of Object.keys(j)) if (!WORKED.has(k)) o[k] = k === "deleted_at" ? !!j[k] : j[k];
    const rows = await Promise.all(refs.map(([t, c]) => { const ty = col.get(`${t}.${c}`); if (!ty || ty === "jsonb") return [];
      return q(`SELECT md5((to_jsonb(x.*) - 'updated_at' - 'rank' - CASE WHEN to_jsonb(x.*)->>'id' LIKE 't_ns_%' THEN 'created_at' ELSE '' END)::text) h FROM ${t} x WHERE x.org_id=$1 AND ${ty === "ARRAY" ? `$2=ANY(x.${c})` : `x.${c}=$2`} ORDER BY 1`, [w.O, d]); }));
    refs.forEach(([t, c], i) => { if (rows[i].length) o[`${t}.${c}`] = rows[i].map(r => r.h); });
    return o;
  };
  const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => J(a[k] ?? null) !== J(b[k] ?? null));
  const merge = async (k, m, more = {}) => { const r = await w.call("POST", "/data-health/merge", { keptId: k, mergedId: m, choices: {}, ...more }); if (r.status !== 201) throw new Error(`merge: ${r.status} ${J(r.body).slice(0, 300)}`); return r.body.mergeId; };
  const undo = (m, who) => w.call("POST", `/data-health/merges/${m}/undo`, {}, who), look = (m, who) => w.call("POST", `/data-health/merges/${m}/look`, {}, who);
  // (a next step's own task, t_ns_, is written again with its step: its created_at is the one thing not compared)
  // every row of the organization, in every table, as one line a table
  const tables = [...real].filter(t => t !== "user_sessions").sort();   // (a session writes when it was last used, whatever is pressed)
  const everything = async () => { const o = {}; for (let i = 0; i < tables.length; i += 20) await Promise.all(tables.slice(i, i + 20).map(async t => { const [r] = await q(`SELECT COUNT(*)::int n, md5(COALESCE(string_agg(h, '' ORDER BY h), '')) h FROM (SELECT md5(to_jsonb(x.*)::text) h FROM ${t} x WHERE x.org_id=$1) z`, [w.O]); if (r.n) o[t] = `${r.n} ${r.h}`; })); return o; };
  // once Steward's own jobs are through: two readings a moment apart are the same
  // (a merge asks for Data Health's check, which runs by itself half a second later or more: it is waited for, not guessed at)
  const checked = async () => { for (let i = 0; i < 300; i++) { const [r] = await q("SELECT COUNT(*)::int n FROM job_queue WHERE org_id=$1 AND name='dataHealthRecheck' AND status IN ('waiting','running')", [w.O]); if (!r.n) return; await new Promise(z => setTimeout(z, 100)); } };
  const quiet = async () => { let was = await everything(); for (let i = 0; i < 60; i++) { await settled(true); await checked(); await new Promise(r => setTimeout(r, 300)); const now = await everything(); if (!t_diff(was, now)) return; was = now; } throw new Error("the organization never came to rest: " + t_diff(was, await everything())); };
  return { ...w, quiet, whole, diff, merge, undo, look, settled, everything };
}
const t_diff = (a, b) => Object.keys({ ...a, ...b }).filter(k => a[k] !== b[k]).join(", ");
const perms = a => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])));
const FACTS = [
  { phone: "5551110001", imported_total: 900, imported_gift_count: 3, imported_through: "2020-01-01", do_not_call: true, custom_fields: '{"pet":"cat"}', spouse_name: "Sam One", address: "1 First St", city: "Dayton", state: "OH" },
  { phone: "5551110002", do_not_email: true, do_not_mail: true, custom_fields: '{"team":"blue"}', employer: "Two Co", notes: "Second's notes", birth_month: 4, birth_day: 9 },
  { phone: "5551110003", imported_total: 300, imported_gift_count: 1, imported_through: "2021-01-01", auto_email_never: true, custom_fields: '{"pet":"dog"}', board_member: true, about_them: "Sails" }];
// A kept person with little on file, and `n` others with plenty. Each has a gift, a tag of their own and a credit on somebody else's gift.
// A family name of their own each time: two gifts of one amount and day from one name are asked about as one.
const surname = () => "F" + require("crypto").randomBytes(4).toString("hex").replace(/\d/g, c => "ghijklmnop"[c]);
async function family(t, q, n = 2, kept = {}) {
  const S = surname(), K = await t.person(`Kay ${S}`, { tags: '["Kay tag","Shared"]', ...kept }), g0 = t.giver || (t.giver = await t.give(await t.person("Gwen Giver"), 500, { date: "2026-01-05" })), people = [];
  await t.give(K, 20, { date: "2026-02-01" });
  for (let i = 0; i < n; i++) {
    const d = await t.person(`${["Edna", "Yola", "Zed"][i]} ${S}`, { tags: J([["Hospice", "Gala", "Lapsed"][i], "Shared"]), ...FACTS[i] }); people.push(d);
    await t.give(d, [100, 40, 7][i], { date: `2026-03-0${i + 1}` });
    await t.ins("gift_soft_credits", { id: `sc_${d}`, org_id: t.O, gift_id: g0, donor_id: d, amount: [100, 50, 25][i], role: "influence", created_by: "system:test", created_by_name: "test" });
  }
  await t.settled();
  return { S, K, people, ids: [K, ...people] };
}
const short = v => String(J(v ?? null)).slice(0, 80);
const snapOf = async (t, ids) => Promise.all(ids.map(t.whole));
const off = async (t, ids, was, but = {}) => { const now = await snapOf(t, ids); return ids.flatMap((d, i) => t.diff(was[i], now[i]).filter(k => !(but[d] || []).includes(k)).map(k => `${i}: ${k} ${short(was[i][k])} → ${short(now[i][k])}`)); };

async function orders({ api, q, ok, login }) {
  const t = await tools({ api, q, login }, "f275o"), bad = [];
  for (const o of [2, 3].flatMap(n => perms([...Array(n).keys()]))) {
    const f = await family(t, q, o.length), was = await snapOf(t, f.ids), ms = [], left = new Set(o), said = [];
    for (const d of f.people) ms.push(await t.merge(f.K, d));
    for (const i of o) {
      const r = await t.undo(ms[i]); left.delete(i); said.push(r.body && r.body.sentence);
      const want = 2000 + [100000, 4000, 30700].reduce((s, v, j) => s + (left.has(j) ? v : 0), 0), life = await t.life(f.K);
      if (r.status !== 200 || life !== want) bad.push(`${o}: ${r.status} ${r.status === 200 ? `Lifetime ${life}, not ${want}` : J(r.body)}`);
      const [{ phone }] = await q("SELECT phone FROM donors WHERE id=$1", [f.K]); if (left.size ? ![...left].some(j => FACTS[j].phone === phone) : phone) bad.push(`${o}: after ${i}, the phone ${phone} is nobody's who is still merged`);
      const [n] = await q("SELECT COUNT(*)::int n FROM donor_merges WHERE kept_id=$1 AND undone_at IS NULL", [f.K]); if (n.n !== left.size) bad.push(`${o}: ${n.n} merges stand, not ${left.size}`);
    }
    bad.push(...(await off(t, f.ids, was)).map(x => `${o}: ${x}`));
    if (!/^Undone\. Both records are back as they were\.$/.test(said[said.length - 1])) bad.push(`${o}: ${said[said.length - 1]}`);
  }
  ok("§9 FIX-275: two and three people merged into one, undone in every order: each time Lifetime is right, and at the end everybody is exactly as they were", !bad.length, bad.slice(0, 6));

  // A newer merge that was taken off and made again is the same merge: its day, its person, its line, its marks.
  { const f = await family(t, q), a = await t.merge(f.K, f.people[0]), b = await t.merge(f.K, f.people[1]), row = async () => (await q(`SELECT m.id, m.created_at, m.created_by, m.created_by_name, m.confidence, m.reasons, m.bulk, m.from_trash, m.note_id, (SELECT to_jsonb(i.*) FROM interactions i WHERE i.id=m.note_id) note,
        (SELECT COUNT(*)::int FROM person_signals s WHERE s.source_id=m.id) told FROM donor_merges m WHERE id=$1`, [b]))[0];
    const was = J(await row()), lines = async d => (await q("SELECT COUNT(*)::int n FROM person_changes WHERE donor_id=$1", [d]))[0].n, h = await lines(f.K), jobs = async () => (await q("SELECT COUNT(*)::int n FROM events_outbox WHERE org_id=$1 AND type LIKE 'gift.%'", [t.O]))[0].n, j = await jobs();
    const r = await t.undo(a);
    ok("§9 a newer merge that stays is the same one: day, author, timeline line; the press is one line in History, and no gift is announced", r.status === 200 && J(await row()) === was && await lines(f.K) <= h + 1 && await jobs() === j, { s: r.body.sentence, lines: await lines(f.K) - h, jobs: await jobs() - j, was, now: J(await row()) });
    ok("§9 …and the words say who is still merged", r.body.sentence.includes(`Yola ${f.S} is still merged into Kay ${f.S}.`), r.body.sentence); }

  // The same random merges and undos every run.
  let seed = 275; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }, wrong = []; let undos = 0, refused = 0;
  for (let run = 0; run < 5; run++) {
    const f = await family(t, q, 3), X = await t.person(`Xan ${f.S}`, { tags: '["Xan"]', phone: "5551110009", do_not_mail: true });
    await t.give(X, 64, { date: "2026-05-05" }); await t.give(f.people[1], 64, { date: "2026-05-05" }); await t.settled();
    const ids = [...f.ids, X], was = await snapOf(t, ids); let live = [...ids]; const st = [];
    for (let s = 0; s < 40 && (s < 7 || st.length); s++) {
      if (s < 7 && live.length > 1 && rnd(3) > 0) {
        const a = live[rnd(live.length)], rest = live.filter(x => x !== a), b = rest[rnd(rest.length)], p = (await t.call("GET", `/data-health/pair?a=${a}&b=${b}`)).body;
        const oneGift = (p.sameGifts || []).filter(x => x.mayGo.length && rnd(2)).map(x => x.mayGo[rnd(x.mayGo.length)]);
        st.push([await t.merge(a, b, { choices: rnd(2) ? p.choicesFor[a] : {}, oneGift }), b]); live = live.filter(x => x !== b);
      } else if (st.length) { const i = rnd(st.length), r = await t.undo(st[i][0]); undos++; if (r.status === 200) { live.push(st[i][1]); st.splice(i, 1); } else if (r.status === 409) refused++; else wrong.push(`run ${run}: ${r.status}`); }
    }
    while (st.length) { const r = await t.undo(st.pop()[0]); if (r.status !== 200) { wrong.push(`run ${run}: ${r.status} ${J(r.body)}`); break; } }
    wrong.push(...(await off(t, ids, was)).map(x => `run ${run}: ${x}`));
  }
  ok(`§9 random merges, "Same gift" answers and undos among five people (${undos} undos, ${refused} refused in words): everybody as they were`, !wrong.length && undos > 15, wrong.slice(0, 6));
  return t;
}

async function edits({ api, q, ok, login }) {
  const t = await tools({ api, q, login }, "f275e"), owner = await t.user("Olive", "admin"), hh = `hh_${t.O}`;
  await t.ins("households", { id: hh, org_id: t.O, name: "The Fenns", created_by: "system:test", created_by_name: "test" });
  const row = async d => (await q("SELECT to_jsonb(d.*) j FROM donors d WHERE id=$1", [d]))[0].j, form = async (d, more) => t.call("PUT", `/donors/${d}`, { ...(await row(d)), ...more });
  // what: [the press, the columns that change, who has it afterwards, the word]
  const CASES = {
    phone: [d => t.call("PATCH", `/donors/${d}/contact`, { phone: "5559990000" }), { phone: "5559990000" }, "other", "Phone"],
    email: [d => t.call("PATCH", `/donors/${d}/contact`, { email: "new@f275.invalid" }), { email: "new@f275.invalid" }, "kept", "Email"],
    address: [d => t.call("PATCH", `/donors/${d}/contact`, { address: "9 New Rd", city: "Akron", state: "OH", zip: "44301" }), { address: "9 New Rd", city: "Akron", zip: "44301" }, "other", "Address"],
    employer: [d => form(d, { employer: "New Co" }), { employer: "New Co" }, "kept", "Employer"],
    notes: [d => form(d, { notes: "Typed while merged" }), { notes: "Typed while merged" }, "kept", "Notes"],
    stage: [d => t.call("PATCH", `/donors/${d}/stage`, { stage: "solicit" }), { stage: "solicit" }, "kept", "Stage"],
    owner: [d => t.call("PATCH", `/donors/${d}/assign`, { assignedTo: owner }), { assigned_to: owner }, "kept", "Relationship owner"],
    "about them": [d => t.call("PATCH", `/donors/${d}/about-them`, { aboutThem: "Loves gardens" }), { about_them: "Loves gardens" }, "kept", "About them"],
    household: [d => q("UPDATE donors SET household_id=$2 WHERE id=$1", [d, hh]).then(() => ({ status: 200 })), { household_id: hh }, "kept", "Household"],
    birthday: [d => form(d, { birthday: "7/4" }), { birth_month: 7, birth_day: 4 }, "kept", "Birthday"],
  };
  const HISTORY = ["interactions.donor_id", "donor_address_history.donor_id"], bad = [];   // the line that says it was changed stays where it was typed
  for (const newer of [false, true]) for (const [what, [press, cols, who, word]] of Object.entries(CASES)) {
    const f = await family(t, q), [E, Y] = f.people, was = await snapOf(t, f.ids), m = await t.merge(f.K, E, { choices: { email: "kept" } });   // the kept person's own email, and the other's phone and address
    const r = await press(f.K); if (r.status >= 300) { bad.push(`${what}: the change itself answered ${r.status} ${J(r.body).slice(0, 120)}`); continue; }
    const y = newer && await t.merge(f.K, Y), l = await t.look(m), u = await t.undo(m), on = who === "other" ? E : f.K;
    if (u.status !== 200 || l.body.sentence !== u.body.sentence) bad.push(`${what}: ${u.status}, before the press: ${l.body.sentence}, after: ${u.body.sentence}`);
    if (/as they were/.test(u.body.sentence) || !u.body.sentence.includes(word)) bad.push(`${what}: says ${u.body.sentence}`);
    if (y) { const z = await t.undo(y); if (z.status !== 200) bad.push(`${what}: the newer one then ${z.status}`); }
    const now = await row(on); for (const [c, v] of Object.entries(cols)) if (J(now[c]) !== J(v)) bad.push(`${what}${newer ? ", a newer merge on top" : ""}: ${c} is ${J(now[c])} on the ${who} person`);
    bad.push(...(await off(t, f.ids, was, { [f.K]: HISTORY, [on]: [...HISTORY, ...Object.keys(cols), "zip", "assigned_to_name", "assigned_at", "assigned_by", "assigned_by_name", "notes_at"] })).map(x => `${what}${newer ? "+" : ""}: ${x}`));
  }
  ok("§10 FIX-275: each thing changed while two people were one (phone, email, address, employer, notes, stage, owner, about them, household, birthday), alone and with a newer merge on top: it is still there, on the right person, said before the press and after; nothing else differs", !bad.length, bad.slice(0, 8));
  // The other person's note and owner had filled what the kept one lacked. Words added after the note are the kept one's; a new owner is the other's.
  { const f = await family(t, q), [E] = f.people, mate = await t.user("Mae", "admin"); await q("UPDATE donors SET notes='Lent words.', assigned_to=$2, assigned_to_name='Olive', assigned_at=NOW() WHERE id=$1", [E, owner]);
    const m = await t.merge(f.K, E, { choices: { notes: "other", assigned_to: "other" } });
    await form(f.K, { notes: "Lent words. Kay likes tea." }); await t.call("PATCH", `/donors/${f.K}/assign`, { assignedTo: mate });
    const u = await t.undo(m), [k, e] = [await row(f.K), await row(E)];
    ok("§10 words added after the other person's note stay with the kept one, and that note goes back; a new owner goes to whoever had one", u.status === 200 && k.notes === "Kay likes tea." && e.notes === "Lent words." && !k.assigned_to && e.assigned_to === mate, [u.body.sentence, k.notes, e.notes, k.assigned_to, e.assigned_to]); }

  { const f = await family(t, q), [E] = f.people, m = await t.merge(f.K, E), d = await row(f.K);
    await form(f.K, { tags: [...JSON.parse(d.tags).filter(x => x !== "Hospice"), "Added"] }); await q("UPDATE donors SET custom_fields = custom_fields || '{\"shirt\":\"M\"}' WHERE id=$1", [f.K]);
    const u = await t.undo(m), k = await row(f.K), e = await row(E);
    ok("§10 tags and custom fields go one by one: added ones stay, one taken off stays off the kept person, and the other has theirs", u.status === 200 && J(JSON.parse(k.tags).sort()) === J(["Added", "Kay tag", "Shared"]) && J(JSON.parse(e.tags).sort()) === J(["Hospice", "Shared"]) && J(k.custom_fields) === '{"shirt":"M"}' && J(e.custom_fields) === '{"pet":"cat"}', { k: [k.tags, k.custom_fields], e: [e.tags, e.custom_fields], s: u.body.sentence }); }
  { const f = await family(t, q, 2, { phone: "5550000000" }), [E] = f.people, m = await t.merge(f.K, E, { choices: { phone: "kept" } }); await t.call("PATCH", `/donors/${f.K}/contact`, { phone: "" });
    const u = await t.undo(m), k = await row(f.K), e = await row(E);
    ok("§10 a phone taken off while they were one stays off the kept person, and the other has theirs back", u.status === 200 && !k.phone && e.phone === "5551110001", { k: k.phone, e: e.phone, s: u.body.sentence }); }
  { const f = await family(t, q), [E] = f.people, m = await t.merge(f.K, E); await q("UPDATE donors SET do_not_solicit=true WHERE id=$1", [f.K]);
    const u = await t.undo(m), k = await row(f.K), e = await row(E);
    ok("§10 a do-not mark set while they were one is on both (FIX-137's rule, unchanged)", u.status === 200 && k.do_not_solicit && e.do_not_solicit && !k.do_not_call && e.do_not_call && /Both are now marked do not ask for money/.test(u.body.sentence), u.body.sentence); }
  { const f = await family(t, q), [E] = f.people, m = await t.merge(f.K, E), g = await t.give(f.K, 33, { date: "2026-06-01" }), u = await t.undo(m), [r] = await q("SELECT donor_id FROM gifts WHERE id=$1", [g]);
    ok("§10 a gift typed on the kept person stays with them, and the words say so", u.status === 200 && r.donor_id === f.K && u.body.sentence.includes(`Gifts recorded since stay on Kay ${f.S}.`), u.body.sentence); }

  // One merged into another, who was merged into a third, both from before this build: the edit goes all the way back. A third merge in between is made again.
  { const bad = [], NEW = { phone: "5559998888", email: "new@f275.invalid", employer: "New Co", notes: "Typed since" };
    for (const other of [false, true]) {
      const S = surname(), A = await t.person(`Ann ${S}`, { phone: "5551112222", email: `ann.${S}@f275.invalid`, employer: "A Co", notes: "A note" }), B = await t.person(`Bob ${S}`, { email: null }), C = await t.person(`Cam ${S}`, { email: null }), D = await t.person(`Dee ${S}`, { email: null, mobile: "5557770000" });
      const a = await t.merge(B, A), d = other ? await t.merge(C, D) : null, b = await t.merge(C, B);
      await form(C, NEW); await q("UPDATE donor_merges SET kept_after=NULL WHERE id=ANY($1)", [[a, b, d].filter(Boolean)]);
      const us = []; for (const m of [d, b, a].filter(Boolean)) us.push(await t.undo(m));
      const [x, y, z] = [await row(A), await row(B), await row(C)];
      for (const c of Object.keys(NEW)) if (x[c] !== NEW[c] || y[c] || z[c]) bad.push([other, c, x[c], y[c], z[c]]);
      if (us.some(u => u.status !== 200) || /as they were/.test(us[us.length - 1].body.sentence)) bad.push(us.map(u => u.body.sentence || u.body));
    }
    // Two people in the one who was merged on: what the newer of them brought isn't taken for an edit when the older one goes.
    { const S = surname(), A = await t.person(`Ann ${S}`, { email: null, phone: "5551112222" }), E = await t.person(`Eve ${S}`, { email: null, mobile: "5553334444", employer: "E Co" }), B = await t.person(`Bob ${S}`, { email: null }), C = await t.person(`Cam ${S}`, { email: null });
      const ms = [await t.merge(B, A), await t.merge(B, E), await t.merge(C, B)]; await q("UPDATE donor_merges SET kept_after=NULL WHERE id=ANY($1)", [ms]);
      const us = []; for (const m of ms.reverse()) us.push(await t.undo(m));
      if (us.some(u => !/as they were/.test(u.body.sentence || ""))) bad.push(us.map(u => u.body.sentence || u.body)); }
    ok("§10 a merge of a merge, both from before this build: what was changed since goes all the way back to whoever had it, and the words say so", !bad.length, bad); }
  // A merge from before this build has no copy of what it wrote.
  { const f = await family(t, q), [E, Y] = f.people, was = await snapOf(t, f.ids), m = await t.merge(f.K, E), y = await t.merge(f.K, Y); await t.call("PATCH", `/donors/${f.K}/contact`, { phone: "5559990000" });
    await q("UPDATE donor_merges SET kept_after=NULL WHERE id=ANY($1)", [[m, y]]); const a = await t.undo(m), b = await t.undo(y);
    const now = await Promise.all(f.ids.map(async d => (await row(d)).phone));
    ok("§10 merges from before this build: undone oldest first, everybody as they were, and the phone typed since is kept", a.status === 200 && b.status === 200 && now.includes("5559990000") && !(await off(t, f.ids, was, { [f.ids[now.indexOf("5559990000")]]: ["phone"] })).length, { now, bad: await off(t, f.ids, was) }); }

  // A column nobody decided about would be lost, or kept on the wrong person, without a word.
  const { NAMED } = require("../../server/dataHealth/mergeUndoKeeps"), cols = (await q("SELECT column_name c FROM information_schema.columns WHERE table_schema='public' AND table_name='donors'")).map(r => r.c);
  ok("§10 every column of a person is named in mergeUndoKeeps.js, so Undo knows whose it is", !cols.filter(c => !NAMED.has(c)).length, cols.filter(c => !NAMED.has(c)));
  return t;
}

async function ties({ api, q, ok, login, surfacesAgree }) {
  const t = await tools({ api, q, login }, "f275t"), bad = [], P = (p, b, who) => t.call("POST", p, b, who);
  const both = async (words, setup, between = async () => {}, but = {}) => {
    for (const first of [0, 1]) {
      const f = await family(t, q), more = (await setup(f)) || {}; await t.settled(); const was = await snapOf(t, f.ids), ms = [await t.merge(f.K, f.people[0])];
      const same = more.same ? ((await t.call("GET", `/data-health/pair?a=${f.K}&b=${f.people[1]}`)).body.sameGifts || [])[0] : null;
      if (more.same && !same) { bad.push(`${words}: no same gift offered`); continue; }
      ms.push(await t.merge(f.K, f.people[1], same ? { oneGift: [same.mayGo[more.same - 1] || same.mayGo[0]] } : {})); await between(f, more);
      for (const i of [first, 1 - first]) { const r = await t.undo(ms[i]); if (r.status !== 200) bad.push(`${words}, ${first ? "newest" : "oldest"} first: ${r.status} ${J(r.body)}`); }
      bad.push(...(await off(t, f.ids, was, but)).map(x => `${words}, ${first ? "newest" : "oldest"} first: ${x}`));
    }
  };
  for (const copy of [1, 2]) await both(`one $64 gift on both, copy ${copy} taken off`, async f => { await t.give(f.people[0], 64, { date: "2026-05-05" }); await t.give(f.people[1], 64, { date: "2026-05-05" }); return { same: copy }; });
  await both("a soft credit of one on the other's gift", async f => { const [g] = await q("SELECT id FROM gifts WHERE donor_id=$1", [f.people[1]]); await t.ins("gift_soft_credits", { id: `sx_${f.K}`, org_id: t.O, gift_id: g.id, donor_id: f.people[0], amount: 40, role: "influence", created_by: "system:test", created_by_name: "test" }); });
  await both("the two are linked", f => P(`/donors/${f.people[0]}/relationships`, { relatedDonorId: f.people[1], relationshipType: "family" }).then(() => {}));
  await both("all three in one group", async f => { const r = await P("/groups", { name: `Board ${f.K}`, kind: "static", donorIds: f.ids }); if (r.status >= 300) bad.push(`group ${r.status}`); });
  ok("§11 FIX-275: a gift both records held (either copy taken off), a soft credit and a link between the two, one group: undone in both orders, each is exactly where it was", !bad.length, bad.slice(0, 6));

  { const f = await family(t, q), [E, Y] = f.people, e = await t.merge(f.K, E), y = await t.merge(f.K, Y), [g] = await q("SELECT g.id FROM gifts g JOIN donor_merges m ON m.id=$1 WHERE g.donor_id=$2 AND g.amount=100", [e, f.K]), [h] = await q("SELECT id FROM gifts WHERE donor_id=$1 AND amount=40", [f.K]);
    const a = await P(`/gifts/${g.id}/refund`, { amount: "25", date: t.today, reason: "x" }), b = await t.call("PUT", `/gifts/${h.id}`, { date: "2026-04-04" }), u = await t.undo(e), v = await t.undo(y);
    const wrong = [await t.life(f.K) - 2000, await t.life(E) - 97500, await t.life(Y) - 4000, ((await t.wrong({ [f.K]: 2000, [Y]: 4000 })).length)].filter(Boolean), [d] = await q("SELECT donor_id, LEFT(date,10) d FROM gifts WHERE id=$1", [h.id]);
    ok("§11 a refund and a new date in between, undone oldest first: each is on the person who gave, to the cent", a.status < 300 && b.status < 300 && u.status === 200 && v.status === 200 && !wrong.length && d.donor_id === Y && d.d === "2026-04-04", { wrong, d, s: [a.status, b.status, u.status, v.status] }); }
  { const wrong = [], own = async (table, i) => (await q(`SELECT donor_id d FROM ${table} WHERE id=$1`, [i]))[0].d;   // typed on the newer one's old page in the instant the older merge is undone
    for (const what of ["gifts", "pledges"]) {
      const f = await family(t, q), [E, Y] = f.people, e = await t.merge(f.K, E), y = await t.merge(f.K, Y);
      const [u, r] = await t.during(() => t.undo(e), () => P(`/donors/${Y}/${what}`, what === "gifts" ? { amount: 20, date: t.today, type: "check", confirmDuplicate: true } : { amount: 20, dueDate: "2027-05-05" }), E), i = (r.body.gift || r.body.pledge || r.body).id;
      const first = await own(what, i), v = await t.undo(y), then = await own(what, i), life = [await t.life(f.K), await t.life(Y)];
      if (u.status !== 200 || r.status !== 201 || v.status !== 200 || first !== f.K || then !== Y || life[0] !== 2000 || life[1] !== (what === "gifts" ? 6000 : 4000)) wrong.push([what, u.status, r.status, v.status, first === f.K, then === Y, life]);
    }
    { const f = await family(t, q), [E, Y] = f.people, e = await t.merge(f.K, E), y = await t.merge(f.K, Y), soon = `g_soon_${f.K}`;   // on the list, and not saved yet
      await q(`UPDATE donor_merges SET moved = (SELECT jsonb_agg(CASE WHEN m->>'table'='gifts' AND m->>'column'='donor_id' THEN jsonb_set(m, '{ids}', (m->'ids') || to_jsonb($2::text)) ELSE m END) FROM jsonb_array_elements(moved) m) WHERE id=$1`, [y, soon]);
      await t.undo(e); const [l] = await q("SELECT moved::text s FROM donor_merges WHERE id=$1", [y]); if (!l.s.includes(soon)) wrong.push("a gift about to be saved left the list"); }
    ok("§11 a gift or a pledge typed on a merged person's old page in the instant an older merge is undone: on the kept person, and theirs once their own merge is undone", !wrong.length, wrong); }
  { const f = await family(t, q), [E, Y] = f.people, was = await snapOf(t, f.ids); await t.undo(await t.merge(f.K, E)); const e = await t.merge(f.K, E), y = await t.merge(f.K, Y); await t.undo(e); await t.undo(y);
    const x = await off(t, f.ids, was); ok("§11 merged, undone, merged again, then another: undone oldest first, as they were", !x.length, x); }

  // ── refusals: nothing at all changes ──
  const still = async (words, m, want) => { await t.quiet(); const was = await t.everything(), l = await t.look(m), u = await t.undo(m), now = await t.everything(), changed = t.diff(was, now).filter(k => !AUDIT.has(k));
    ok(`§12 ${words}: refused in words before the press and after it, and nothing changed`, u.status === 409 && u.body.sentence === want && l.body.can === false && l.body.sentence === want && !changed.length, { changed, u: [u.status, u.body], l: l.body }); };
  { const f = await family(t, q), [E, Y] = f.people, was = await snapOf(t, f.ids), a = await t.merge(Y, E), b = await t.merge(f.K, Y); await still("a merge of a merge, the first one", a, `Yola ${f.S} was later merged into Kay ${f.S}. Undo that merge first, then this one.`);
    await t.undo(b); await t.undo(a); const x = await off(t, f.ids, was); ok("§12 …and in the order it says, everybody is as they were", !x.length, x); }
  { const f = await family(t, q), [E, Y] = f.people, was = await snapOf(t, f.ids), a = await t.merge(f.K, E), b = await t.merge(Y, f.K); await still("the kept person merged into somebody since", a, `Kay ${f.S} was later merged into Yola ${f.S}. Undo that merge first, then this one.`);
    await t.undo(b); await t.undo(a); const x = await off(t, f.ids, was); ok("§12 …and in the order it says, everybody is as they were", !x.length, x); }
  { const f = await family(t, q), [E, Y] = f.people, a = await t.merge(f.K, E); await t.merge(f.K, Y); await q("UPDATE donors SET deleted_at=NULL WHERE id=$1", [Y]);
    await still("a newer merge that can't be taken off", a, `Something changed since Yola ${f.S} was merged into this record, so Steward can't take this one out from under it. Nothing was changed. Undo the merge of Yola ${f.S} first.`); await q("UPDATE donors SET deleted_at=NOW() WHERE id=$1", [Y]); }

  // ── look ──
  { const f = await family(t, q), [E, Y] = f.people, a = await t.merge(f.K, E), y = await t.merge(f.K, Y); await t.call("PATCH", `/donors/${f.K}/contact`, { phone: "5559990000" }); await t.give(f.K, 12, { date: "2026-06-02" }); await t.quiet();
    const was = await t.everything(), l = await t.look(a), now = await t.everything(), changed = t.diff(was, now), u = await t.undo(a);
    ok("§13 FIX-275: what Undo would do is said before the press, and not one row of the organization is different for asking", l.status === 200 && l.body.can && !l.body.plain && !changed.length && J(l.body.lines.still) === J([`Yola ${f.S} stays merged into Kay ${f.S}.`]) && l.body.lines.changed.some(c => c.what === "Phone"), { changed, l: l.body });
    ok("§13 …and it is what the press then does", u.status === 200 && u.body.sentence === l.body.sentence && J(u.body.lines) === J(l.body.lines), [l.body.sentence, u.body.sentence]); void y; }
  { const f = await family(t, q), a = await t.merge(f.K, f.people[0]), l = await t.look(a), x = await t.look("dm_nobody"); ok("§13 nothing changed and nothing newer: no question to ask (plain); a merge that isn't on file is a 404", l.body.plain === true && x.status === 404, [l.body, x.status]); }

  // ── what Steward's own jobs wrote for the record that is away ──
  { const f = await family(t, q), [E] = f.people, was = await snapOf(t, f.ids), a = await t.merge(f.K, E); const [r] = await q("SELECT to_jsonb(r.*) j FROM donor_rhythm r WHERE donor_id=$1", [f.K]);
    if (r) await q("INSERT INTO donor_rhythm SELECT * FROM jsonb_populate_record(NULL::donor_rhythm, $1::jsonb) ON CONFLICT DO NOTHING", [J({ ...r.j, ...(r.j.id ? { id: `dr_${E}` } : {}), donor_id: E })]);
    await t.ins("threads", { id: `th_late_${E}`, org_id: t.O, donor_id: E, next_step_type: "thank_you_note", next_step_label: "Send thank-you note", due_date: t.today, opened_on: t.today, created_by: "system:thread", created_by_name: "Steward" });
    const u = await t.undo(a), [o] = await q("SELECT COUNT(*)::int n FROM threads WHERE donor_id=$1 AND closed_at IS NULL", [E]), x = (await off(t, [f.K], [was[0]]));
    ok("§13 a rhythm and a step that Steward's jobs had written for the record that was away never stop an Undo; one open step", u.status === 200 && o.n <= 1 && !x.length, { s: u.status, b: u.body, n: o.n, x }); }

  // ── the Trash ──
  for (const keep of ["kept", "merged"]) {
    const f = await family(t, q), [E, Y] = f.people; await q("UPDATE donors SET (name, email) = (SELECT name, email FROM donors WHERE id=$2) WHERE id=$1", [E, f.K]); await q("UPDATE donors SET created_by='system:stripe-webhook' WHERE id=$1", [f.K]); await t.settled(); await t.call("DELETE", `/donors/${E}`, {}); await q("UPDATE donors SET deleted_at=NOW() - INTERVAL '3 days' WHERE id=$1", [E]); await t.settled();
    const was = await snapOf(t, f.ids), [k, o] = keep === "kept" ? [E, f.K] : [f.K, E], r = await P("/data-health/merge", { keptId: k, mergedId: o, choices: {}, fromTrash: true });
    if (r.status !== 201) { ok(`§13 somebody from the Trash as the ${keep} one`, false, r.body); continue; }
    const y = await t.merge(k, Y), v = await t.undo(y), u = await t.undo(r.body.mergeId), x = await off(t, f.ids, was);
    ok(`§13 somebody brought back from the Trash as the ${keep} one, then another merge, undone newest first: everybody where they were`, v.status === 200 && u.status === 200 && !x.length, { s: [v.body.sentence, u.body.sentence], x });
  }

  // The same while a job is still saving: a score for the one who was away, or a next step, on a connection of its own, saved once the Undo is under way.
  { const { Client } = require("pg"), bad = [], SCORE = "INSERT INTO donor_scores (org_id, donor_id, created_by, created_by_name) VALUES ($1,$2,'system:scores','Steward')", HOLD = { score: E => [SCORE, [t.O, E]],
      step: E => ["INSERT INTO threads SELECT * FROM jsonb_populate_record(NULL::threads, $1::jsonb)", [J({ ...step(`th_job_${E}`, E), created_at: new Date(Date.parse(t.today)).toISOString() })]] };
    const step = (id, d) => ({ id, org_id: t.O, donor_id: d, next_step_type: "call", next_step_label: "Call them", due_date: t.today, opened_on: t.today, created_by: "system:thread", created_by_name: "Steward" });
    for (const [what, hold] of Object.entries(HOLD)) for (const both of [false, true]) {   // both: the kept one had one too, so theirs was set aside
      const f = await family(t, q), [E] = f.people; await t.settled(true); await q("DELETE FROM tasks WHERE donor_id=ANY($1)", [[f.K, E]]); await q("DELETE FROM threads WHERE donor_id=ANY($1)", [[f.K, E]]); await q("DELETE FROM donor_scores WHERE donor_id=ANY($1)", [[f.K, E]]);
      for (const d of both ? [E, f.K] : [E]) { await q(SCORE, [t.O, d]); await t.ins("threads", step(`th_own_${d}`, d)); }
      const a = await t.merge(f.K, E); await q("DELETE FROM donor_scores WHERE donor_id=$1", [E]);
      const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query("BEGIN"); await c.query(...hold(E));
      const going = t.undo(a); await new Promise(r => setTimeout(r, 700)); await c.query("COMMIT").catch(e => bad.push(e.message)); await c.end();
      const u = await going, open = await q("SELECT id FROM threads WHERE donor_id=$1 AND closed_at IS NULL", [E]);
      if (u.status !== 200 || open.length !== 1 || open[0].id !== `th_own_${E}`) bad.push({ what, both, s: u.status, b: u.body, open });
    }
    ok("§13 nor does a score or a next step a job is saving at that very moment: the Undo goes through the first time, and the step that comes back is their own", !bad.length, bad); }

  // ── Split them back into a household, with a newer merge standing; and who may know a name ──
  const lim = await t.user("Lin", "staff", { sees: "assigned" });
  { const f = await family(t, q, 2, { assigned_to: lim, assigned_to_name: "Lin" }), [E, Y] = f.people; await q("UPDATE donors SET assigned_to=$2, assigned_to_name='Lin' WHERE id=$1", [E, lim]); const a = await t.merge(f.K, E), y = await t.merge(f.K, Y);
    await q("UPDATE donors SET assigned_to=$2, assigned_to_name='Lin' WHERE id=$1", [f.K, lim]);
    const r = await P(`/donors/${f.K}/split-to-household`, { mergeId: a }, "Lin"), words = J(r.body), [h] = await q("SELECT COUNT(DISTINCT household_id)::int n, COUNT(household_id)::int k FROM donors WHERE id=ANY($1)", [[f.K, E]]), [s] = await q("SELECT undone_at FROM donor_merges WHERE id=$1", [y]);
    ok("§14 FIX-275: the household split undoes the older merge with a newer one standing; limited staff are told \"another record\", never a name that isn't theirs", r.status === 200 && h.n === 1 && h.k === 2 && !s.undone_at && !/Yola/.test(words) && r.body.sentence.includes(`Another record is still merged into Kay ${f.S}.`), { s: r.status, b: r.body, h });
    const d = await t.look(y, "Lin"); ok("§14 …and the look itself is closed to them", [403, 404].includes(d.status) && !/Yola/.test(d.text), d.status); }

  // ── the assistant ──
  { const f = await family(t, q), [E] = f.people, a = await t.merge(f.K, E), id = `afx_${f.K}`; await t.call("PATCH", `/donors/${f.K}/contact`, { phone: "5559990000" });
    await t.ins("atlas_fixes", { id, org_id: t.O, kind: "merge", state: "done", card: J({ title: "Merge" }), plan: "[]", undo: J([{ method: "POST", path: "/data-health/merges/{{0.mergeId}}/undo", body: {} }]), result: J({ sentence: "Done.", bodies: [{ mergeId: a }] }), created_by: "system:test", created_by_name: "test" });
    const l = await P(`/atlas/fixes/${id}/undo`, {}), [m] = await q("SELECT undone_at FROM donor_merges WHERE id=$1", [a]), u = await P(`/atlas/fixes/${id}/undo`, { confirmed: true }), [n] = await q("SELECT undone_at FROM donor_merges WHERE id=$1", [a]);
    ok("§14 the assistant says what goes where before it undoes a merge, and undoes it on the second press", l.status === 200 && (l.body.fix.ask || []).some(w => /^Phone: Goes to Edna /.test(w)) && !m.undone_at && u.status === 200 && n.undone_at && /Phone went to Edna /.test(u.body.fix.sentence), { l: l.body, u: u.body }); }
  await t.settled(); await surfacesAgree("after every FIX-275 case", t.O, t.tok.Wren);
}
const AUDIT = new Set(["fin_audit_log", "audit_log"]);   // a refused press is in the log, as every refused press is

// FIX-282 part 2. What a gift started on the kept person, after the merge, goes back with the gift.
async function thanks({ api, q, ok, login }) {
  const t = await tools({ api, q, login }, "f282u"), P = (p, b) => t.call("POST", p, b), ahead = new Date(Date.parse(t.today) + 20 * 86400000).toISOString().slice(0, 10);
  await t.call("PUT", "/settings/gift-check", { over: "10000" }); await P("/journeys", { name: "Welcome", trigger: "first_gift", enabled: true, steps: [{ label: "Call them", type: "follow_up", offsetDays: 2 }] });
  await t.ins("sequences", { id: `sq_${t.O}`, org_id: t.O, name: "Hello", trigger: "first_gift", status: "active", tracks: J([{ key: "everyone", label: "Everyone else", rule: "everyone_else" }]) });
  await t.ins("sequence_steps", { id: `ss_${t.O}`, sequence_id: `sq_${t.O}`, step_order: 0, delay_days: 5, subject: "Hello", body: "Thank you.", track_key: "everyone" });
  const give = async (d, amount, more = {}) => { const g = await t.give(d, amount, { confirmFarOutside: true, ...more }); await t.settled(); return g; }, yes = async g => { await P(`/gifts/${g}/confirm-amount`, {}); await t.settled(); };
  const has = async d => { const n = async (s, ...a) => (await q(s, [t.O, d, ...a]))[0].x; return [`drafts ${(await q("SELECT 1+cardinality(COALESCE(also_gift_ids,'{}')) x FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL ORDER BY 1", [t.O, d])).map(r => r.x).join("+") || 0}`,
    `steps ${await n("SELECT COUNT(*)::int x FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL")}`, `tasks ${await n("SELECT COUNT(*)::int x FROM tasks WHERE org_id=$1 AND donor_id=$2 AND voided_at IS NULL AND COALESCE(done,0)=0")}`,
    `journeys ${await n("SELECT COUNT(*)::int x FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2 AND status='active'")}`, `emails ${await n("SELECT COUNT(*)::int x FROM sequence_enrollments WHERE org_id=$1 AND donor_id=$2 AND status='active'")}`].join(", "); };
  const NONE = "drafts 0, steps 0, tasks 0, journeys 0, emails 0", pair = async () => [await t.person(`Ash ${surname()}`), await t.person(`Bea ${surname()}`)];
  const stray = async () => (await q("SELECT (SELECT COUNT(*) FROM threads h JOIN tasks k ON k.thread_id=h.id WHERE h.org_id=$1 AND k.donor_id<>h.donor_id)::int + (SELECT COUNT(*) FROM thank_you_drafts d JOIN gifts g ON g.id=d.gift_id WHERE d.org_id=$1 AND d.donor_id<>g.donor_id)::int + (SELECT COUNT(*) FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id JOIN threads h ON h.id=s.thread_id WHERE p.org_id=$1 AND h.donor_id<>p.donor_id)::int n", [t.O]))[0].n;
  const c = await t.person("Con Lane"), cg = await give(c, 60000); await yes(cg); const WANT = await has(c);
  ok("§15 FIX-282: with no merge, a gift that waited is thanked and welcomed once", /^drafts 1, steps 1, tasks [12], journeys 1, emails 1$/.test(WANT), WANT);
  { const [k, a] = await pair(), g = await give(a, 60000), m = await t.merge(k, a); await yes(g); const on = await has(k), u = await t.undo(m); await t.settled();
    ok("§15 waited, merged, confirmed, then undone: the draft, the step, its task, the journey and its emails are with the person who gave, and the other has none", on === WANT && u.status === 200 && await has(a) === WANT && await has(k) === NONE && !(await stray()), { on, a: await has(a), k: await has(k), stray: await stray() }); }
  { const [k, a] = await pair(), g = await give(a, 75, { date: ahead }), m = await t.merge(k, a), y = new Date(Date.parse(t.today) - 86400000).toISOString().slice(0, 10); await q("UPDATE gifts SET date=$1, scheduled_on=$1 WHERE id=$2", [y, g]); await q("UPDATE gift_day_holds SET due_on=$1 WHERE gift_id=$2", [y, g]);
    const { query } = require("../../db"); await require("../../server/numbers/cameDue").recomputeCameDue(query, { orgId: t.O });
    await require("../../server/outreach/giftDay").releaseDueHolds({ query, orgTz: async id => (await q("SELECT timezone FROM orgs WHERE id=$1", [id]))[0] || {}, orgToday: o => require("../../shared/numbers/orgTime").orgToday(o) }, { orgId: t.O }); await t.settled();
    const on = await has(k), u = await t.undo(m); await t.settled(); ok("§15 dated ahead, merged, its day comes, then undone: the same", on === WANT && u.status === 200 && await has(a) === WANT && await has(k) === NONE, { on, a: await has(a), k: await has(k) }); }
  { const [k, a] = await pair(), g = await give(a, 60000), m = await t.merge(k, a); await yes(g); await q("UPDATE thank_you_drafts SET sent_at=NOW() WHERE gift_id=$1", [g]); await q("UPDATE sequence_enrollments SET current_step=1 WHERE donor_id=$1", [k]); const u = await t.undo(m); await t.settled();
    const [s] = await q("SELECT COUNT(*)::int n FROM thank_you_drafts WHERE gift_id=$1 AND sent_at IS NOT NULL AND donor_id=$2", [g, a]), e = await q("SELECT donor_id, status FROM sequence_enrollments WHERE org_id=$1 AND donor_id=ANY($2)", [t.O, [k, a]]);
    ok("§15 a letter already sent stays sent, with its gift; emails that had begun stop, and don't begin again for the other person", u.status === 200 && s.n === 1 && e.length === 1 && e[0].donor_id === k && e[0].status === "stopped", { s, e }); }
  { const [k, a] = await pair(), g = await give(a, 60000), own = await t.call("POST", `/donors/${a}/threads`, { type: "call", due: ahead, label: "Call them" }); const m = await t.merge(k, a); await q("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='no_longer_needed' WHERE donor_id=$1 AND closed_at IS NULL", [k]); await yes(g);
    const th = own.body.thread ? own.body.thread.id : own.body.id; await q("UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL, donor_id=$2 WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM threads WHERE donor_id=$2 AND closed_at IS NULL)", [th, a]);
    const u = await t.undo(m); await t.settled(); const open = await q("SELECT id, opening_gift_id FROM threads WHERE donor_id=$1 AND closed_at IS NULL", [a]), [p] = await q("SELECT donor_id, status FROM cultivation_plans WHERE source_gift_id=$1", [g]), [d] = await q("SELECT COUNT(*)::int n FROM thank_you_drafts WHERE donor_id=$1", [a]);
    ok("§15 the other person already has a step open: still one, the journey waits its turn with them, and the draft is theirs", u.status === 200 && open.length === 1 && open[0].id === th && p && p.donor_id === a && p.status === "active" && d.n === 1 && (await q("SELECT 1 FROM threads WHERE donor_id=$1 AND closed_at IS NULL", [k])).length === 0, { open, p, d, s: own.status }); }
  { const [k, a] = await pair(), w = await give(a, 60000), m = await t.merge(k, a), g = await give(k, 50); await yes(w); const [j] = await q("SELECT COUNT(*)::int n FROM thank_you_drafts WHERE donor_id=$1 AND cardinality(COALESCE(also_gift_ids,'{}'))=1", [k]);
    const u = await t.undo(m); await t.settled(); const of = async d => (await q("SELECT gift_id, body, COALESCE(also_gift_ids,'{}') also FROM thank_you_drafts WHERE donor_id=$1", [d])), x = await of(k), y = await of(a);
    ok("§15 one letter that thanked for a gift of each is two letters, each with its own gift and amount", j.n === 1 && u.status === 200 && x.length === 1 && y.length === 1 && x[0].gift_id === g && y[0].gift_id === w && !x[0].also.length && !y[0].also.length && /\$50\b/.test(x[0].body) && !/60,000/.test(x[0].body) && /60,000/.test(y[0].body) && !/\$50\b/.test(y[0].body), { j, x, y }); }
}

module.exports = async ctx => { await Promise.all([orders(ctx), edits(ctx), ties(ctx), thanks(ctx)]); };
if (require.main === module) (async () => {   // node tests/lib/fix275Checks.js [orders|edits|ties|thanks], against a server that is up: while changing this file
  const H = require("../helpers"), only = { orders, edits, ties, thanks }, { assertSurfacesAgree } = require("./surfacesAgree"), ctx = { api: H.api, q: H.q, ok: H.ok, login: async (e, p) => { const r = await H.login(e, p); return r.token || r; }, surfacesAgree: (label, orgId, token) => assertSurfacesAgree(orgId, { token, label }) };
  await Promise.all((process.argv[2] ? process.argv[2].split(",") : Object.keys(only)).map(k => only[k](ctx).catch(e => H.ok(k, false, e.stack)))); await H.closeDb(); H.summary();
})();
