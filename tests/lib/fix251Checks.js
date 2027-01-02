// tests/lib/fix251Checks.js · FIX-251. WHAT IS SAVED FOR SOMEBODY WHO WAS JUST MERGED GOES ON THE RECORD THAT WAS KEPT.
// Part of clean1-merge. Made-up people, an organization of its own (tests/lib/fix249Checks.js world), driven through the routes.
//
// A page was open on Ash; somebody merged Ash away, or put them in the Trash; the page is saved. Each door is pressed with the old id.
//   §1 adding      saved on the kept record, which the answer names; no new row on the hidden one, in ANY table that names a person
//   §2 changing    refused in plain words, with nothing saved
//   §3 the Trash   every door refused, adding and changing
//   §4 Undo        works whatever was saved, and a gift, pledge or membership goes back to the person it was typed for
//   §5 who asks    limited staff, the coordinator, another organization: no name that isn't theirs to know
//   §7 the instant  a gift or a pledge saved while the merge, or its Undo, is at its last write: on the record that is kept (or given back)
//   §6 every route that writes and names a person in its path is followed, refused or left open on purpose: the live router, not a list
//
// HOW IT GOES RED (planted, see the PR): the guard out; one route off ADDS; joinSaved doing nothing; the donor_rhythm line out of the
// merge's Undo; mayKnow answering everybody.
"use strict";
const { world } = require("./fix249Checks");

module.exports = async function fix251({ api, q, ok, login, surfacesAgree }) {
  const w = await world({ api, q, login }, "f251"), { O, call, merge, unmerge, wrong, today } = w, P = (u, b, who) => call("POST", u, b, who);
  const say = r => `${r.status} ${JSON.stringify(r.body).slice(0, 260)}`, later = `${Number(today.slice(0, 4)) + 1}-06-01`;
  const nameOf = async d => (await q("SELECT name FROM donors WHERE id=$1", [d]))[0].name;
  const level = "ml_" + O; await w.ins("membership_levels", { id: level, org_id: O, name: "Friend", price: 50, term: "12_months" });
  const event = "ev_" + O; await w.ins("events", { id: event, org_id: O, name: "Supper", date: later, event_type: "gala" });
  const fund = (await call("GET", "/finance/funds")).body, fundId = ((Array.isArray(fund) ? fund : fund.funds || [])[0] || {}).id || (await P("/finance/funds", { name: "Garden" })).body.id;
  const group = (await P("/groups", { name: "Supper friends", kind: "static", donorIds: [] })).body, groupId = group.id || (group.group || {}).id;
  const other = await w.person("Otis Vane");
  const me = (await q("SELECT id FROM users WHERE org_id=$1", [O]))[0].id;
  let n = 0; const key = () => `k${O}${++n}`;

  const ADD = {
    "a gift": m => P(`/donors/${m}/gifts`, { amount: 77, date: today, type: "check", idempotencyKey: key() }),
    "a pledge": m => P(`/donors/${m}/pledges`, { amount: 500, dueDate: later, idempotencyKey: key() }),
    "a note": m => P(`/donors/${m}/interactions`, { type: "note", note: "hello", date: today }),
    "a logged call": m => P(`/donors/${m}/conversations`, { touchKind: "call", line: "We spoke", date: today, nextStep: { skipped: true } }),
    "a logged call with a gift": m => P(`/donors/${m}/conversations`, { touchKind: "call", line: "Gave by phone", date: today, confirmDuplicate: true, confirmUnusual: true, gift: { amount: "33", fundId, paymentMethod: "check" }, nextStep: { skipped: true } }),
    "a next step": m => P(`/donors/${m}/threads`, { type: "call", due: later, label: "Call them" }),
    "a task": m => P("/tasks", { title: "Send the photo", type: "donor", donorId: m, due: today, requestKey: key() }),
    "a voice note": m => P("/voice-memos/save", { donorId: m, transcript: "hi there", createFollowUpTask: true, actionText: "Write to them" }),
    "a planned gift": m => P(`/donors/${m}/planned-gifts`, { kind: "bequest", status: "told_us", amount: 1000, type: "bequest" }),
    "an ask": m => P(`/donors/${m}/opportunities`, { targetAmount: 900, name: "Ask", expectedClose: later }),
    "a proposal": m => P(`/donors/${m}/proposals`, { askAmount: 900, purpose: "The greenhouse", expectedClose: later, fundId }),
    "a monthly gift by check": m => P(`/donors/${m}/offline-plans`, { amount: 20, frequency: "monthly", startDate: today, method: "check" }),
    "a membership": m => P(`/donors/${m}/memberships`, { levelId: level, idempotencyKey: key() }),
    "a file": m => P(`/donors/${m}/materials`, { file_name: "a.pdf", file_type: "application/pdf", file_url: "https://example.com/a", notes: "n" }),
    "volunteer hours": m => P(`/donors/${m}/volunteer-hours`, { date: today, hours: 2 }),
    "a designation": m => P(`/donors/${m}/designations`, { kind: "estate" }),
    "a link to somebody": m => P(`/donors/${m}/relationships`, { relatedDonorId: other, relationshipType: "family" }),
    "an event guest": m => P(`/events/${event}/attendees`, { donorIds: [m] }),
    "a line in the books": m => P("/finance/transactions", { date: today, amount: 12, type: "credit", description: "x", donorId: m, donor_id: m }),
    "a group": m => P(`/groups/${groupId}/members`, { donorIds: [m] }),
    "a note moved to them": async m => { const x = await P(`/donors/${other}/interactions`, { type: "note", note: "Wrong person", date: today }); return call("PUT", `/interactions/${x.body.id}`, { donorId: m }); },
    "a credit on somebody else's gift": m => P(`/donors/${other}/gifts`, { amount: 88 + ++n, date: today, type: "check", softCredits: [{ donorId: m, role: "household", pct: 100 }] }),
  };
  const CHANGE = {
    "the Edit form": m => call("PUT", `/donors/${m}`, { name: "Changed", notes: "x", status: "active" }),
    "a stage": m => call("PATCH", `/donors/${m}/stage`, { stage: "cultivate" }),
    "an address": m => call("PATCH", `/donors/${m}/contact`, { city: "Boston" }),
    "a new owner": m => call("PATCH", `/donors/${m}/assign`, { assignedTo: me }),
    "a do-not-email mark": m => P(`/donors/${m}/auto-email`, { mode: "never", never: true }),
    "a death": m => P(`/donors/${m}/deceased`, { date: today }),
    "a year-end statement": m => P(`/donors/${m}/year-end-statement`, { year: Number(today.slice(0, 4)) - 1 }),
  };
  // Every column of every table that names a person, counted for one of them.
  const cols = (await q(`SELECT c.table_name t, c.column_name c FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE table_schema='public' AND b.table_type='BASE TABLE'
      AND c.column_name ~ '(donor|person)_id' AND c.data_type IN ('text','character varying')`)).filter(x => !/^(donor_merges|signals|audit|org_changes|events_outbox|write_effects|job_queue)/.test(x.t));
  const count = async d => Object.fromEntries((await q(cols.map(x => `SELECT '${x.t}.${x.c}' t, COUNT(*)::int n FROM ${x.t} WHERE ${x.c}=$1`).join(" UNION ALL "), [d])).filter(x => x.n).map(x => [x.t, x.n]));
  const more = (a, b) => Object.keys(b).filter(k => b[k] > (a[k] || 0)).map(k => `${k} +${b[k] - (a[k] || 0)}`);
  const record = async d => JSON.stringify((await q("SELECT name,notes,stage,city,deceased,auto_email_never,assigned_to,deleted_at,total_giving FROM donors WHERE id=$1", [d]))[0]);
  const books = async () => (await q("SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)+(SELECT COUNT(*) FROM pledges WHERE org_id=$1)+(SELECT COUNT(*) FROM fin_transactions WHERE org_id=$1) n", [O]))[0].n;

  // ── §1, §2: the page of somebody merged away ───────────────────────────────────────────────────────────────────────
  const x = await w.pair([70], [20, 21, 22]), away = await nameOf(x.m), a = await merge(x.k, x.m), kept = await nameOf(x.k);
  const noStep = () => q("DELETE FROM threads WHERE org_id=$1 AND closed_at IS NULL", [O]);   // one open step a person: nobody has one when a door is pressed
  for (const [what, press] of Object.entries(ADD)) {
    await noStep();
    const h0 = await count(x.m), r0 = await record(x.m), k0 = await count(x.k), r = await press(x.m), grew = more(h0, await count(x.m)), on = more(k0, await count(x.k));
    const on1 = (r.body || {}).savedOn, credit = /credit|guest|group/.test(what), named = credit ? !on1 : on1 && on1.id === x.k && on1.name === kept && on1.was === away;
    if (what === "a gift") x.gift = r.body.gift && r.body.gift.id;
    ok(`FIX-251 §1 ${what} for somebody merged away is saved on the kept record, ${credit ? "and the answer is the door's own" : "which the answer names"}`,
      r.status < 300 && named && !grew.length && on.length > 0 && r0 === await record(x.m), { answer: say(r), savedOn: on1, onTheHidden: grew, onTheKept: on });
  }
  const heard = await P("/voice-memos/transcribe", { donorId: x.m, audioBase64: "AAAA", mimeType: "audio/webm" });
  ok("FIX-251 §1 a recording for somebody merged away is read, not refused: a refusal would lose it", heard.status !== 409, say(heard));
  {
    const rows = (await q("SELECT * FROM fin_audit_log WHERE org_id=$1", [O])).map(z => JSON.stringify(z)).filter(z => z.includes(x.gift));
    ok("FIX-251 §1 the change history has that gift once, about the person who was kept", rows.length === 1 && rows[0].includes(x.k), rows);
  }
  const before = await record(x.m), kBefore = await record(x.k), money = await books();
  for (const [what, press] of Object.entries(CHANGE)) {
    const r = await press(x.m);
    ok(`FIX-251 §2 ${what} on somebody merged away is refused, and says who they were merged into`,
      r.status === 409 && r.body.error === "merged_away" && r.body.sentence === `${away} was merged into ${kept} while this page was open. Nothing was saved. Open ${kept} and try again.` && before === await record(x.m) && kBefore === await record(x.k), say(r));
  }
  ok("FIX-251 §2 … and no money was written by any of them", money === await books());
  {
    const r = await P("/deposits/commit", { depositDate: today, slipTotal: "111.00", rows: [1, 2, 3].map(l => ({ line: l, name: `Row ${l}`, amount: "37.00", memo: "", check: String(l) })), resolutions: { 1: { donorId: other, fundId }, 2: { donorId: x.m, fundId }, 3: { donorId: other, fundId } } });
    ok("FIX-251 a deposit of three lines, one for somebody merged away, saves none of them until the slip is read again (FIX-255)", r.status === 409 && money === await books(), say(r));
    const r2 = await P("/deposits/commit", { depositDate: today, slipTotal: "37.00", rows: [{ line: 1, name: "Row", amount: "37.00", memo: "", check: "9" }], resolutions: { 1: { donorId: x.k, fundId } } });
    ok("FIX-251 … and the slip matched to the kept person goes in", r2.status < 300, say(r2));
  }
  { // the same name twice: the words don't say "Ash was merged into Ash"
    const k = await w.person("Ada Fenn"), m = await w.person("Ada Fenn"); await merge(k, m);
    const r = await call("PATCH", `/donors/${m}/stage`, { stage: "cultivate" }), g = await P(`/donors/${m}/gifts`, { amount: 75, date: today, type: "check" });
    ok("FIX-251 two records of one name: the refusal says the record was merged", r.body.sentence === "This record was merged into another one while this page was open. Nothing was saved. Open Ada Fenn and try again.", say(r));
    const S = await import("../../shared/savedGiftWords.js"), how = { daysAgo: () => 0, usd: v => "$" + v }, one = s => S.savedGiftWords([{ giftIds: ["g"], cents: 7500, ...s }], null, how).text;
    ok("FIX-251 the saved line says where the gift went, and why", one({ name: "Ash Sample", was: "Ash Example" }) === "Saved $75 on Ash Sample's record. Ash Example was merged into it."
      && one(g.body.savedOn || {}) === "Saved $75 on Ada Fenn's record. The two records were merged." && one({ name: "Ash Sample" }) === "Saved $75 from Ash Sample."
      && S.savedWords("Note saved", { name: "Ash Sample", was: "Ash Example" }) === "Note saved on Ash Sample's record. Ash Example was merged into it." && S.savedWords("Note saved", undefined) === "Note saved.");
  }
  await surfacesAgree("after everything saved from the page of somebody merged away", O, w.tok.Wren);

  // ── §3: somebody in the Trash, and somebody merged into somebody in the Trash, then erased ─────────────────────────
  {
    const t = await w.pair([70], [20, 21]), tn = await nameOf(t.m); await call("DELETE", `/donors/${t.m}`); await noStep();
    const h0 = JSON.stringify(await count(t.m)), r0 = await record(t.m), m0 = await books(), bad = [];
    for (const [what, press] of Object.entries({ ...ADD, ...CHANGE })) { const r = await press(t.m); if (r.status !== 409 || r.body.error !== "in_trash" || r.body.sentence !== `${tn} is in the Trash. Restore them first. Nothing was saved.`) bad.push(`${what}: ${say(r)}`); }
    ok(`FIX-251 §3 all ${Object.keys(ADD).length + Object.keys(CHANGE).length} doors are refused for somebody in the Trash, who is named`, !bad.length, bad);
    ok("FIX-251 §3 … with nothing saved on them, and no money written", h0 === JSON.stringify(await count(t.m)) && r0 === await record(t.m) && m0 === await books(), { h0, now: await count(t.m) });
    const back = await P("/trash/people/restore", { ids: [t.m] }); ok("FIX-251 §3 … and they can still be restored", back.body.restored === 1, say(back));
    const mm = await merge(t.k, t.m), kn = await nameOf(t.k); await call("DELETE", `/donors/${t.k}`);
    const g = await ADD["a gift"](t.m); ok("FIX-251 §3 merged into somebody now in the Trash: refused, naming who is in the Trash", mm.status === 201 && g.status === 409 && g.body.error === "in_trash" && g.body.sentence.startsWith(`${kn} is in the Trash.`), say(g));
    await q("UPDATE donors SET erased_at=NOW() WHERE id=$1", [t.k]);
    const e = await ADD["a gift"](t.m), e2 = await CHANGE["a stage"](t.m); ok("FIX-251 §3 merged into somebody since erased: refused as erased, and says no name", e.status === 410 && e2.status === 410 && !e.text.includes(kn) && !e.text.includes(tn), [say(e), say(e2)]);
  }

  // ── §4: the merge's Undo, whatever was saved since ─────────────────────────────────────────────────────────────────
  for (const earlier of [0, 3, 8]) {
    const y = await w.pair([70], Array.from({ length: earlier }, (_, i) => 20 + i)), had = Array.from({ length: earlier }, (_, i) => 2000 + i * 100).reduce((s, v) => s + v, 0), m = await merge(y.k, y.m);
    const g = await ADD["a gift"](y.m), p = await ADD["a pledge"](y.m), note = await ADD["a note"](y.m), on = await wrong({ [y.k]: 7000 + had + 7700, [y.m]: null }), u = await unmerge(m.body.mergeId);
    const bad = [...on, ...await wrong({ [y.k]: 7000, [y.m]: had + 7700 })];
    const [pl] = await q("SELECT donor_id d FROM pledges WHERE id=$1", [(p.body.pledge || p.body).id]), [nt] = await q("SELECT donor_id d FROM interactions WHERE id=$1", [note.body.id]);
    ok(`FIX-251 §4 merged with ${earlier} earlier gifts, then a gift, a pledge and a note saved from the old page: the Undo works, the gift and the pledge go back, the note stays`,
      [m, g, p, note, u].every(r => r.status < 300) && !bad.length && pl.d === y.m && nt.d === y.k, { u: say(u), bad, pl, nt });
  }
  {
    const y = await w.pair([70], [20]), m = await merge(y.k, y.m), r = await ADD["a membership"](y.m), c = await ADD["a logged call with a gift"](y.m), u = await unmerge(m.body.mergeId);
    const mb = await q("SELECT donor_id d FROM memberships WHERE org_id=$1 AND donor_id=ANY($2)", [O, [y.k, y.m]]), bad = await wrong({ [y.k]: 7000, [y.m]: 2000 + 5000 + 3300 });
    ok("FIX-251 §4 a membership and its payment, and a gift given by phone, go back with the person they were for", [m, r, c, u].every(z => z.status < 300) && mb.length === 1 && mb[0].d === y.m && !bad.length, { r: say(r), c: say(c), u: say(u), mb, bad });
  }
  { // a save made before this was fixed left a giving rhythm on the hidden record, and the Undo failed on it
    const y = await w.pair([70], [20, 21, 22]), m = await merge(y.k, y.m); await w.ins("donor_rhythm", { org_id: O, donor_id: y.m, created_by: "system:test", created_by_name: "test" });
    const u = await unmerge(m.body.mergeId), [n1] = await q("SELECT COUNT(*)::int n FROM donor_rhythm WHERE donor_id=$1", [y.m]);
    ok("FIX-251 §4 a merge that something was already saved on top of can be undone", u.status === 200 && n1.n === 1 && !(await wrong({ [y.k]: 7000, [y.m]: 6300 })).length, say(u));
  }
  { // three records, one after another; the first one's page
    const y = await w.pair([70], [20]), z = await w.person(`Cal ${y.z}`), m1 = await merge(y.k, y.m), m2 = await merge(z, y.k), g = await ADD["a gift"](y.m), on = await wrong({ [z]: 16700, [y.k]: null, [y.m]: null });
    const u2 = await unmerge(m2.body.mergeId), mid = await wrong({ [z]: 0, [y.k]: 16700, [y.m]: null }), u1 = await unmerge(m1.body.mergeId), end = await wrong({ [z]: 0, [y.k]: 7000, [y.m]: 9700 });
    ok("FIX-251 §4 three records merged one after another: the gift is on the last, and goes home step by step", g.body.savedOn && g.body.savedOn.id === z && [g, u1, u2].every(r => r.status < 300) && ![...on, ...mid, ...end].length, { g: say(g), on, mid, end });
  }
  { // one key, before and after the merge; and "already on file" is asked about the kept person's gift
    const y = await w.pair([70], [20]), k = key(), send = () => P(`/donors/${y.m}/gifts`, { amount: 77, date: today, type: "check", idempotencyKey: k }), g1 = await send(), m = await merge(y.k, y.m), g2 = await send();
    ok("FIX-251 §4 the same gift sent twice with one key, before and after the merge, is one gift", m.status === 201 && g2.status < 300 && g2.body.gift.id === g1.body.gift.id && !(await wrong({ [y.k]: 16700, [y.m]: null })).length, say(g2));
    const c = key(), talk = () => P(`/donors/${y.m}/conversations`, { touchKind: "call", line: "By phone", date: today, idempotencyKey: c, gift: { amount: "41", fundId, paymentMethod: "check" }, nextStep: { skipped: true } });
    await talk(); await talk(); const [nn] = await q("SELECT COUNT(*)::int n FROM gifts WHERE donor_id=$1 AND amount=41", [y.k]); ok("FIX-251 §4 … nor is a gift given in a logged call", nn.n === 1, nn);
    await w.give(y.k, 64); const ask = await P(`/donors/${y.m}/gifts`, { amount: 64, date: today, type: "check", askIfOnFile: true, idempotencyKey: key() });
    ok("FIX-251 §4 … and \"already on file\" is asked about the gifts of the person who was kept", ask.status === 409 && /already|on file/i.test(JSON.stringify(ask.body)) && ask.body.error !== "merged_away", say(ask));
  }
  await surfacesAgree("after the merges were undone", O, w.tok.Wren);

  // ── §5: who asks ───────────────────────────────────────────────────────────────────────────────────────────────────
  {
    const lim = await w.user("Lee", "staff", { sees: "assigned" }); await w.user("Cole", "volunteer_coordinator"); await w.user("Vera", "viewer");
    const y = await w.pair([70], [20]), kn = await nameOf(y.k), mn = await nameOf(y.m); await q("UPDATE donors SET assigned_to=$1, assigned_to_name='Lee' WHERE id=$2", [lim, y.m]);
    const own = await P(`/donors/${y.m}/gifts`, { amount: 5, date: today, type: "check" }, "Lee"); await merge(y.k, y.m); await q("UPDATE donors SET assigned_to=NULL, assigned_to_name=NULL WHERE id=$1", [y.k]); await q("UPDATE donors SET assigned_to=$1, assigned_to_name='Lee' WHERE id=$2", [lim, y.m]);
    const m0 = await books(), r = [await P(`/donors/${y.m}/gifts`, { amount: 6, date: today, type: "check" }, "Lee"), await P("/tasks", { title: "Call", donorId: y.m, due: today }, "Lee"), await call("PATCH", `/donors/${y.m}/stage`, { stage: "cultivate" }, "Lee")];
    ok("FIX-251 §5 staff who see only their own people: nothing saved, and the kept person is not named", own.status === 201 && r.every(z => z.status === 409 && z.body.sentence === "This record was merged into another one. Nothing was saved. Ask an admin." && !z.text.includes(kn) && !z.text.includes(y.k)) && m0 === await books(), r.map(say));
    const c = [await P(`/donors/${y.m}/gifts`, { amount: 6, date: today, type: "check" }, "Cole"), await P(`/donors/${y.m}/volunteer-hours`, { date: today, hours: 2 }, "Cole"), await P(`/donors/${y.m}/gifts`, { amount: 6, date: today, type: "check" }, "Vera")];
    ok("FIX-251 §5 the volunteer coordinator and a viewer learn no name, and save nothing", c.every(z => z.status >= 400 && !z.text.includes(kn) && !z.text.includes(mn)) && m0 === await books(), c.map(say));
    const far = await world({ api, q, login }, "f251b"), f = [await far.call("POST", `/donors/${y.m}/gifts`, { amount: 6, date: today, type: "check" }), await far.call("PATCH", `/donors/${y.m}/stage`, { stage: "cultivate" }), await far.call("POST", `/donors/d_nobody/gifts`, { amount: 6, date: today, type: "check" })], out = await api("POST", `/donors/${y.m}/gifts`, null, { amount: 6 });
    ok("FIX-251 §5 another organization gets the answer for nobody, and no sign-in gets 401", f[0].status === 404 && f[1].status === 404 && f[0].text === f[2].text && out.status === 401 && !f.some(z => z.text.includes(kn)), [...f, out].map(say));
    const ordinary = await P(`/donors/${y.k}/gifts`, { amount: 9, date: today, type: "check" }); ok("FIX-251 §5 an ordinary save says nothing new", ordinary.status === 201 && !("savedOn" in ordinary.body), Object.keys(ordinary.body));
  }

  // ── §6: every route the server has ─────────────────────────────────────────────────────────────────────────────────
  {
    const E = require("../../middleware/erasedGuard"), { isAdd } = require("../../middleware/mergedGuard"), inv = require("./routeInventoryFile").load(), list = inv.routes || inv;
    const y = await w.pair([], [20]); await merge(y.k, y.m); const r0 = await record(y.m), c0 = await count(y.m), bad = [], seen = { followed: 0, refused: 0, open: 0 };
    for (const r of list) {
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(r.method) || !(r.auth || []).includes("requireAuth")) continue;
      // the person's place in the path, whichever it is
      const at = (r.path.match(/:\w+/g) || []).map((_, i) => { let n = -1; return r.path.replace(/:\w+/g, () => (++n === i ? y.m : "none")); });
      const path = at.find(p => E.PATH_PERSON.some(re => { const m = p.match(re); return m && m[1] === y.m; }));
      if (!path) continue;
      if (E.isOpen(r.method, path)) { seen.open++; continue; }   // restore, delete for good: erasedGuard.js says why, one by one
      const a1 = await call(r.method, path, {});
      if (a1.status === 409 && a1.body.error === "merged_away") { seen.refused++; if (isAdd(r.method, path)) bad.push(`${r.method} ${r.path}: should be followed`); }
      else if (isAdd(r.method, path)) seen.followed++;
      else bad.push(`${r.method} ${r.path}: ${say(a1)}`);
    }
    ok(`FIX-251 §6 every route that writes and names a person is followed (${seen.followed}), refused (${seen.refused}) or left open on purpose (${seen.open})`, !bad.length && seen.followed >= 13 && seen.refused >= 15, bad);
    ok("FIX-251 §6 … and none of them wrote on the hidden record", r0 === await record(y.m) && !more(c0, await count(y.m)).length, more(c0, await count(y.m)));
  }

  // ── §7: saved in the very instant of a merge, or of its Undo ──────────────────────────────────────────────
  // The merge (or its Undo) is stopped at its last write, holding both people, and then the save is pressed. So each run is the fault itself.
  {
    const books = async d => (await q("SELECT COALESCE(SUM(amount),0)::int n FROM fin_transactions WHERE org_id=$1 AND donor_id=$2 AND type='income'", [O, d]))[0].n;
    const on = async (t, r) => (await q(`SELECT donor_id FROM ${t} WHERE id=$1`, [r]))[0], lines = async g => (await q("SELECT donor_id FROM interactions WHERE org_id=$1 AND (metadata->>'giftId'=$2 OR id='int-'||$2)", [O, g])).map(x => x.donor_id);
    const gift = (x, k, o = {}) => P(`/donors/${x.m}/gifts`, { amount: 77, date: today, type: "check", fundId, idempotencyKey: k, ...o }), pledge = (x, k) => P(`/donors/${x.m}/pledges`, { amount: 500, dueDate: later, idempotencyKey: k });
    const gid = r => (r.body.gift || {}).id, pid = r => (r.body.pledge || r.body).id;
    {
      const x = await w.pair([100], [100, 50]), k = key(), [a, r] = await w.during(() => merge(x.k, x.m), () => gift(x, k), x.m), g = gid(r), b0 = await books(x.m);
      ok("FIX-251 §7 a gift typed in the instant of a merge is the kept person's, and the answer says so", a.status < 300 && r.status === 201 && (await on("gifts", g) || {}).donor_id === x.k && (r.body.savedOn || {}).id === x.k && r.body.savedOn.name === await nameOf(x.k) && r.body.savedOn.was === await nameOf(x.m), say(r));
      const bad = await wrong({ [x.k]: 32700, [x.m]: null }), bk = (await q("SELECT donor_id FROM fin_transactions WHERE gift_id=$1", [g])).map(z => z.donor_id);
      ok("FIX-251 §7 … so are its total, its line in the books and its line on the timeline, and nothing new is on the hidden record", !bad.length && bk.length === 1 && bk[0] === x.k && !b0 && (await lines(g)).every(d => d === x.k), { bad, bk, b0, l: await lines(g) });
      const again = await gift(x, k); ok("FIX-251 §7 … pressed again with the same key, it is one gift", again.status === 200 && (await q("SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND idempotency_key=$2", [O, k]))[0].n === 1, say(again));
      const u = await unmerge(a.body.mergeId), back = await wrong({ [x.k]: 10000, [x.m]: 22700 }); ok("FIX-251 §7 … and undoing the merge gives it back to the person it was typed for", u.status === 200 && (await on("gifts", g)).donor_id === x.m && !back.length, { u: say(u), back });
    }
    {
      const x = await w.pair([100], [100, 50]), [a, r] = await w.during(() => merge(x.k, x.m), () => pledge(x, key()), x.m), p = pid(r), inst = (await q("SELECT COUNT(*)::int n FROM pledges WHERE id=$1 AND donor_id=$2", [p, x.k]))[0].n;
      ok("FIX-251 §7 a pledge typed in the instant of a merge is the kept person's, and the answer says so", a.status < 300 && r.status === 201 && inst === 1 && (r.body.savedOn || {}).id === x.k, say(r));
      const u = await unmerge(a.body.mergeId); ok("FIX-251 §7 … and goes back with the merge undone", u.status === 200 && (await on("pledges", p) || {}).donor_id === x.m, say(u));
    }
    for (const [what, t, press, idOf] of [["a gift", "gifts", gift, gid], ["a pledge", "pledges", pledge, pid]]) {
      const x = await w.pair([100], [100, 50]), a = await merge(x.k, x.m), [u, r] = await w.during(() => unmerge(a.body.mergeId), () => press(x, key()), x.m);
      const bad = t === "gifts" ? await wrong({ [x.k]: 10000, [x.m]: 22700 }) : [];
      ok(`FIX-251 §7 ${what} typed in the instant a merge is undone is the person's it was typed for, and no other is named`, u.status === 200 && r.status === 201 && (await on(t, idOf(r)) || {}).donor_id === x.m && !("savedOn" in r.body) && !bad.length, { r: say(r), bad });
    }
    { // a credit to the one who is kept would be a credit on their own gift
      const x = await w.pair([100], [100, 50]), [, r] = await w.during(() => merge(x.k, x.m), () => gift(x, key(), { softCredits: [{ donorId: x.k, amount: 20 }, { donorId: other, amount: 10 }] }), x.m);
      const c = (await q("SELECT donor_id FROM gift_soft_credits WHERE gift_id=$1", [gid(r)])).map(z => z.donor_id); ok("FIX-251 §7 nobody is credited with their own gift, and another person's credit stays", r.status === 201 && c.length === 1 && c[0] === other, { r: say(r), c });
    }
    { // what the door itself writes after the save: an online gift's receipt and thank-you, and the line of a gift logged with a call
      const x = await w.pair([100], [100, 50]), em = (await q("SELECT email FROM donors WHERE id=$1", [x.m]))[0].email, pi = "pi_" + key(); await q("UPDATE orgs SET receipts_enabled=true WHERE id=$1", [O]);
      const obj = { id: pi, amount: 2300, amount_received: 2300, currency: "usd", receipt_email: em, metadata: { donor_email: em, donorEmail: em }, charges: { data: [] } };
      const p = JSON.stringify({ id: "evt_" + key(), type: "payment_intent.succeeded", account: "acct_" + O, data: { object: obj } }), t = Math.floor(require("../clock").testNow() / 1000);
      const sig = `t=${t},v1=${require("crypto").createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest").update(t + "." + p).digest("hex")}`;
      const left0 = await count(x.m), [, r] = await w.during(() => merge(x.k, x.m), () => fetch((process.env.BASE || "http://localhost:5601") + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: p }), x.m);
      let g, rec = []; for (let i = 0; i < 40 && !rec.length; i++) { await new Promise(z => setTimeout(z, 100)); [g] = await q("SELECT id, donor_id FROM gifts WHERE stripe_payment_id=$1", [pi]); rec = g ? await q("SELECT donor_id FROM receipts WHERE gift_id=$1", [g.id]) : []; }
      const todo = g ? await q("SELECT donor_id FROM tasks WHERE org_id=$1 AND title LIKE '%$23 online gift%'", [O]) : [], left = more(left0, await count(x.m)).filter(z => !/^donor_(scores|rhythm)\./.test(z));   // those two are Steward's own jobs', for everybody, whenever they run (as in fix275Checks.js)
      ok("FIX-251 §7 an online gift arriving in the instant of a merge: the gift, its receipt and its thank-you are all the kept person's", r.status === 200 && g && g.donor_id === x.k && rec.length === 1 && rec[0].donor_id === x.k && todo.every(z => z.donor_id === x.k) && !left.length, { s: r.status, g, rec, todo, left });
      const y = await w.pair([100], [100, 50]), [, c] = await w.during(() => merge(y.k, y.m), () => ADD["a logged call with a gift"](y.m), y.m), ln = await q("SELECT i.donor_id, g.donor_id gd FROM gifts g JOIN interactions i ON i.gift_id=g.id WHERE g.org_id=$1 AND g.amount=33 AND g.donor_id=ANY($2)", [O, [y.k, y.m]]);
      ok("FIX-251 §7 … and a gift logged with a call keeps its line beside it, on the kept record", c.status < 300 && ln.length === 1 && ln[0].donor_id === y.k && ln[0].gd === y.k && (c.body.savedOn || {}).id === y.k, { c: say(c), ln });
    }
    { // the same call, logged as the merge is undone: both are the person's they were typed for
      const x = await w.pair([100], [100, 50]), a = await merge(x.k, x.m), [u, c] = await w.during(() => unmerge(a.body.mergeId), () => ADD["a logged call with a gift"](x.m), x.m);
      const ln = await q("SELECT i.donor_id, g.donor_id gd FROM gifts g JOIN interactions i ON i.gift_id=g.id WHERE g.org_id=$1 AND g.amount=33 AND g.donor_id=ANY($2)", [O, [x.k, x.m]]), bad = await wrong({ [x.k]: 10000, [x.m]: 18300 });
      ok("FIX-251 §7 a gift logged with a call in the instant a merge is undone: both are the person's they were typed for", u.status === 200 && c.status < 300 && ln.length === 1 && ln[0].donor_id === x.m && ln[0].gd === x.m && !bad.length && !("savedOn" in c.body), { c: say(c), ln, bad });
    }
    { // a text cut at its length can end in half an emoji
      const d = await w.person("Ada Cut"), r = await P(`/donors/${d}/gifts`, { amount: 60, date: today, type: "property", propertyDescription: "x".repeat(499) + "\u{1F600}", confirmDuplicate: true, confirmUnusual: true });
      ok("FIX-251 §7 half an emoji, left by a cut, doesn't stop a gift", r.status === 201, say(r));
    }
    { // staff who may not know the kept person: the gift is theirs to give, the name isn't theirs to read
      const x = await w.pair([100], [100, 50]); await q("UPDATE donors SET assigned_to=$1, assigned_to_name='Owner' WHERE id=$2", [me, x.k]); await q("UPDATE donors SET assigned_to=(SELECT id FROM users WHERE org_id=$1 AND name='Lee'), assigned_to_name='Lee' WHERE id=$2", [O, x.m]);
      const [, r] = await w.during(() => P("/data-health/merge", { keptId: x.k, mergedId: x.m, choices: { name: "kept", assigned_to: "kept" } }), () => P(`/donors/${x.m}/gifts`, { amount: 77, date: today, type: "check", fundId, idempotencyKey: key() }, "Lee"), x.m);
      const row = (await q("SELECT donor_id FROM gifts WHERE org_id=$1 AND amount=77 AND donor_id=ANY($2)", [O, [x.k, x.m]])).map(z => z.donor_id);
      ok("FIX-251 §7 limited staff: the gift is saved once, on the kept person, whose name is not told", row.length === 1 && row[0] === x.k && !r.text.includes(await nameOf(x.k)), { row, r: say(r) });
    }
  }
};
