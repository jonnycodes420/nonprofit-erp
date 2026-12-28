// tests/lib/fix146Checks.js · FIX-146. AN UNSUBSCRIBE STAYS WITH THE PERSON (fix137-merge-keeps-no §7 and §8).
//
// The unsubscribe page saved the address and never marked the person, so any change of address made them mailable again. Every
// check presses the real page and reads the count a campaign shows before it is sent.
//
// What would make it fail: the page not marking the person (main: red), leaving the organization out of the update (planted),
// the one-time script marking from an import's rows (planted), an Undo that gives the mark back to one record only.
"use strict";
const crypto = require("crypto");
const path = require("path");
const { spawnSync } = require("child_process");
const { ok, q, api, BASE } = require("../helpers");

const token = (email, orgId) => {
  const p = Buffer.from(JSON.stringify({ email, orgId, source: "campaign" })).toString("base64url");
  return `${p}.${crypto.createHmac("sha256", process.env.UNSUB_SECRET || process.env.JWT_SECRET || "local-test-secret").update(p).digest("base64url")}`;
};

async function run({ ORG, OTHER, tok, person, row, merge, undo, toTrash, twins, MAIL }) {
  let n = 0;
  const KEEP = { choices: { email: "kept" } };   // the kept record keeps its own address
  const at = tag => `${tag}${++n}@fix146.test`;
  const who = async (tag, set = {}, opts = {}) => { const email = opts.email || at(tag); return { id: await person(`u146_${tag}${++n}`, set, { ...opts, email, name: opts.name || `Wilder Pell ${tag}` }), email }; };
  const press = async (email, org = ORG, method = "POST") => { const r = await fetch(`${BASE}/unsubscribe?token=${token(email, org)}`, { method, headers: { Accept: "text/html" } }); return { status: r.status, page: await r.text() }; };
  // Of these people, the ones a campaign would leave out, by why.
  const leftOut = async ids => { const r = await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "manual", donorIds: ids } }); if (r.status !== 200) throw new Error("preview: " + JSON.stringify(r.body)); return new Map((r.body.leftOut || []).flatMap(g => g.people.map(p => [p.id, g.reason]))); };
  const mails = async (...ids) => { const out = await leftOut(ids); return ids.map(id => (out.has(id) ? "no" : "yes")).join(" "); };
  const marks = async (...ids) => { const out = []; for (const id of ids) out.push((await row(id)).do_not_email === true); return out.join(" "); };
  const mustOk = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r; };

  console.log("\n§7 somebody who unsubscribed by the link");
  const plain = await who("plain"), a = await who("stay");
  const look = await press(a.email, ORG, "GET"), head = await press(a.email, ORG, "HEAD");
  ok("opening the page writes nothing", look.status === 200 && head.status === 200 && await marks(a.id) === "false" && !(await q("SELECT 1 FROM email_suppressions WHERE email=$1", [a.email])).length);
  const theirs = await person("u146_theirs", {}, { org: OTHER, email: a.email }), pressed = await press(a.email);
  ok("pressing it says so, marks them and leaves them out; somebody who never did is still counted", pressed.status === 200 && /You're unsubscribed/.test(pressed.page) && await marks(a.id) === "true" && await mails(a.id, plain.id) === "no yes", { page: pressed.status, marks: await marks(a.id), mails: await mails(a.id, plain.id) });
  ok("the same address in another organization isn't marked", await marks(theirs) === "false");
  const [line] = await q("SELECT created_by, before, after FROM person_changes WHERE donor_id=$1", [a.id]);
  ok("their history says the unsubscribe did it", !!line && line.created_by === "system:unsubscribe" && line.after.do_not_email === true, line);
  const state = () => q("SELECT (SELECT to_jsonb(d.*) FROM donors d WHERE id=$1) AS d, (SELECT COUNT(*) FROM person_changes WHERE donor_id=$1) AS c, (SELECT COUNT(*) FROM email_suppressions WHERE org_id=$2 AND email=$3) AS s", [a.id, ORG, a.email]).then(JSON.stringify);
  const once = await state(), again = await press(a.email);
  ok("pressing it twice changes nothing the second time", again.status === 200 && (await state()) === once, { once, now: await state() });
  const csv = await (await fetch(`${BASE}/donors/export/csv?purpose=email`, { headers: { Authorization: "Bearer " + tok } })).text();
  ok("the list downloaded for email leaves them out", csv.includes(plain.email) && !csv.includes(a.email));

  const doors = {
    "make their second email the main one": async p => { await q("UPDATE donors SET email2=$2 WHERE id=$1", [p.id, at("second")]); return api("PATCH", `/donors/${p.id}/contact`, tok, { swapEmails: true }); },
    "type a new email on Contact": p => api("PATCH", `/donors/${p.id}/contact`, tok, { email: at("typed") }),
    "type a new email in Edit": p => api("PUT", `/donors/${p.id}`, tok, { name: "Wilder Pell", email: at("edited") }),
    "fix the email in Data health": p => api("POST", "/data-health/emails/fix", tok, { donorId: p.id, email: at("fixed") }),
  };
  for (const [what, act] of Object.entries(doors)) {
    const p = await who("door"); await press(p.email); mustOk(await act(p), what);
    ok(`${what}: still left out`, (await row(p.id)).email !== p.email && await mails(p.id) === "no", { email: (await row(p.id)).email });
  }
  const m1 = await who("into"), k1 = await who("into"); await press(m1.email);
  const r1 = mustOk(await merge(k1.id, m1.id, KEEP), "merge"), in1 = await mails(k1.id), at1 = (await row(k1.id)).email; mustOk(await undo(r1), "undo");
  ok("merged into a record with another address: left out, and after Undo only the one who unsubscribed is", in1 === "no" && at1 === k1.email && await mails(m1.id, k1.id) === "no yes", { in1, after: await mails(m1.id, k1.id) });
  const k2 = await who("pick"), o2 = await who("pick"); await press(k2.email); mustOk(await merge(k2.id, o2.id, { choices: { email: "other" } }), "merge");
  ok("their record kept with the other's email: left out", (await row(k2.id)).email === o2.email && await mails(k2.id) === "no");

  // While they are one record nobody can say which of the two pressed it, whichever address the link was sent to.
  const moved = async p => { await q("UPDATE donors SET email='new.'||email WHERE id=$1", [p.id]); };
  for (const [what, from, setA, setB] of [["to the kept address", "kept", {}, {}], ["to the address the merge put away", "merged", {}, {}],
    ["when the kept one was marked already", "merged", { do_not_email: true }, {}], ["when the other one was marked already", "kept", {}, { do_not_email: true }]]) {
    const kept = await who("while", setA), gone = await who("while", setB), m = mustOk(await merge(kept.id, gone.id, KEEP), "merge");
    await press(from === "kept" ? kept.email : gone.email);
    const during = await mails(kept.id); mustOk(await undo(m), "undo"); await moved(kept); await moved(gone);
    ok(`unsubscribed while merged, by a link sent ${what}: left out then, and both are after Undo, whatever their address`, during === "no" && await mails(kept.id, gone.id) === "no no", { during, after: await mails(kept.id, gone.id) });
  }

  // An old link, pressed after their address moved to second place.
  const old = await who("oldlink"), was = old.email; await q("UPDATE donors SET email2=email, email=$2 WHERE id=$1", [old.id, at("newmain")]);
  await press(was);
  ok("an old link, once that address is only their second: left out", await mails(old.id) === "no");
  const hers = await who("hers"), his = await who("his", { email2: hers.email }); await press(hers.email);
  ok("but somebody who only lists another person's address as a second isn't stopped by them", await mails(hers.id, his.id) === "no yes");
  // An older email's link, pressed once nobody has that address: it is still the person it was sent to.
  for (const what of ["type a new email on Contact", "type a new email in Edit"]) {
    const p = await who("before"); mustOk(await doors[what](p), what); await press(p.email);
    ok(`${what}, then press the link in an older email: left out`, await mails(p.id) === "no");
  }
  const pk = await who("put", { email2: at("spare") }), po = await who("put"), pm = mustOk(await merge(pk.id, po.id, { choices: { email: "other" } }), "merge"); await press(pk.email);
  const inOne = await mails(pk.id), away2 = (await row(pk.id)).email2 !== pk.email; mustOk(await undo(pm), "undo");
  ok("the kept record's own address, put away by a merge that took the other's: left out then, and both after Undo", away2 && inOne === "no" && await marks(pk.id, po.id) === "true true", { away2, inOne });
  const ann = await who("ann"), bob = await who("bob", {}, { email: ann.email }); mustOk(await api("PATCH", `/donors/${bob.id}/contact`, tok, { email: at("bobs") }), "contact"); await press(ann.email);
  ok("her address typed on him by mistake and corrected: only she is marked", await marks(ann.id, bob.id) === "true false");
  const lent = await who("lent"), lender = await who("lender"); mustOk(await undo(mustOk(await merge(lent.id, lender.id, { choices: { email: "other" } }), "merge")), "undo"); mustOk(await api("PATCH", `/donors/${lender.id}/contact`, tok, { email: at("lender") }), "contact"); await press(lender.email);
  ok("an address a merge lent somebody, and Undo took back, is only its owner's", await marks(lender.id, lent.id) === "true false");
  const s1 = await who("shared"), s2 = await who("shared", {}, { email: s1.email, name: "Another Pell" }); await press(s1.email); await moved(s2);
  ok("two people at one address are both marked, and it follows each", await marks(s1.id, s2.id) === "true true" && await mails(s1.id, s2.id) === "no no");

  const t = await who("trash"); await toTrash(t.id); await press(t.email);
  const back = await api("POST", "/trash/people/restore", tok, { ids: [t.id] }); await api("PATCH", `/donors/${t.id}/contact`, tok, { email: at("restored") });
  ok("in the Trash when they unsubscribed, then restored and given a new email: left out", back.body.restored === 1 && await mails(t.id) === "no", back.body);
  const gone = await who("erased"); await q("UPDATE donors SET erased_at=NOW() WHERE id=$1", [gone.id]); await press(gone.email);
  ok("an erased person is never touched", await marks(gone.id) === "false");
  await q("DELETE FROM donors WHERE id=$1", [gone.id]);
  const lost = await who("noorg"); const [{ n: before }] = await q("SELECT COUNT(*)::int AS n FROM donors WHERE do_not_email=true"); await press(lost.email, null);
  ok("an unsubscribe that names no organization marks nobody, and still stops the address", (await q("SELECT COUNT(*)::int AS n FROM donors WHERE do_not_email=true"))[0].n === before && await mails(lost.id) === "no");
  await q("DELETE FROM email_suppressions WHERE org_id IS NULL AND email=$1", [lost.email]);

  // Both writes or neither: the mark is refused by the database, so the address isn't saved and the page doesn't say it is done.
  const half = await who("half");
  await q(`CREATE OR REPLACE FUNCTION fix146_refuse() RETURNS TRIGGER AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END $$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER fix146_refuse BEFORE UPDATE ON donors FOR EACH ROW WHEN (OLD.id = '${half.id}') EXECUTE FUNCTION fix146_refuse()`);
  let refused; try { refused = await press(half.email); } finally { await q("DROP TRIGGER fix146_refuse ON donors"); await q("DROP FUNCTION fix146_refuse()"); }
  ok("if the mark can't be saved, nothing is, and the page doesn't say they are unsubscribed", refused.status >= 500 && !/You're unsubscribed/.test(refused.page) && !(await q("SELECT 1 FROM email_suppressions WHERE email=$1", [half.email])).length, { status: refused.status });

  const gift = mustOk(await api("POST", `/donors/${a.id}/gifts`, tok, { amount: 40, date: "2026-12-20", type: "one-time", payment_method: "check" }), "gift").body;
  await q("UPDATE orgs SET receipts_enabled=true WHERE id=$1", [ORG]);
  const from = MAIL.length, rec = await api("POST", `/gifts/${(gift.gift || gift).id}/receipt`, tok, {});
  for (let i = 0; i < 40 && MAIL.length === from; i++) await new Promise(z => setTimeout(z, 50));
  ok("a receipt still goes to them", rec.status === 201 && MAIL.slice(from).some(m => m.includes(a.email)), { status: rec.status, body: rec.body && rec.body.error });

  // ── the import's own mark
  const file = async (name, p) => { const b = { fileName: name, sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Do Not Email"], ["Wilder Pell file", p.email, "Yes"]] }], answers: {} };
    const u = (await api("POST", "/sheet-import/understand", tok, b)).body, r = mustOk(await api("POST", "/sheet-import/commit", tok, { ...b, fileKey: u.fileKey }), "import"); return r.body.importId; };
  const reverse = async id => mustOk(await api("POST", `/imports/${id}/reverse`, tok, {}), "undo the import");
  const f1 = await who("file"), i1 = await file("marks146.csv", f1), marked = await marks(f1.id); await press(f1.email); await api("PATCH", `/donors/${f1.id}/contact`, tok, { email: at("afterfile") }); await reverse(i1);
  ok("a file had marked them, they unsubscribed themselves, and their email changed: undoing the file leaves the mark", marked === "true" && await mails(f1.id) === "no");

  // Both marked, one by a file, and they press it while they are one record: undoing the merge, then the file, leaves it.
  for (const [what, onKept] of [["the kept one", true], ["the other one", false]]) {
    const f = await who("filemerge"), o = await who("filemerge", { do_not_email: true }), i = await file(`merge146${onKept}.csv`, f), k = onKept ? f : o, g = onKept ? o : f;
    const m = mustOk(await merge(k.id, g.id, KEEP), "merge"); await press(k.email); mustOk(await undo(m), "undo"); await api("PATCH", `/donors/${f.id}/contact`, tok, { email: at("fm") }); await api("PATCH", `/donors/${f.id}/contact`, tok, { email: at("fm") }); await reverse(i);
    ok(`a file marked ${what}, they unsubscribed while merged, and both were undone: left out`, await mails(f.id) === "no");
  }
  // They had unsubscribed long before, so the address is already saved: pressing it again while merged still counts.
  const twice = await who("twice"), marked2 = await who("twice", { do_not_email: true }); await press(twice.email); await q("UPDATE donors SET do_not_email=false WHERE id=$1", [twice.id]);
  const tm = mustOk(await merge(twice.id, marked2.id, KEEP), "merge"); await press(twice.email); const [{ n: lines }] = await q("SELECT COUNT(*)::int AS n FROM email_suppressions WHERE email=$1", [twice.email]); await press(twice.email);
  mustOk(await undo(tm), "undo"); await moved(twice);
  ok("pressed again while merged: it still stays after Undo, and a third press saves nothing more", await mails(twice.id) === "no" && (await q("SELECT COUNT(*)::int AS n FROM email_suppressions WHERE email=$1", [twice.email]))[0].n === lines);

  // ── Tell Steward's own Undo
  const memo = async p => { const id = `vm146_${++n}`; await q("UPDATE donors SET do_not_email=true WHERE id=$1", [p.id]);
    await q("INSERT INTO voice_memos (id,org_id,text,status,cards,created_by,created_by_name) VALUES ($1,$2,'A made-up memo','done',$3,'u_fix137','Test Admin')", [id, ORG, JSON.stringify([{ id: "c1", kind: "flag", state: "saved", donorId: p.id, value: true, before: { do_not_email: false } }])]); return id; };
  const v1 = await who("memo"), v2 = await who("memo"), n1 = await memo(v1), n2 = await memo(v2); await press(v1.email); await api("PATCH", `/donors/${v1.id}/contact`, tok, { email: at("memo") });
  const u1 = mustOk(await api("POST", `/voice/memos/${n1}/undo`, tok, {}), "undo the memo"), u2 = mustOk(await api("POST", `/voice/memos/${n2}/undo`, tok, {}), "undo the memo");
  ok("a memo marked them, they unsubscribed themselves, and the memo is undone: left out, and it doesn't say it took that back", await mails(v1.id) === "no" && u1.body.undone === 0 && (await q("SELECT cards FROM voice_memos WHERE id=$1", [n1])).every(m => (typeof m.cards === "string" ? JSON.parse(m.cards) : m.cards)[0].state === "saved"), u1.body);
  ok("a memo nobody pressed the link after is undone as before", await marks(v2.id) === "false" && u2.body.undone === 1, u2.body.sentence);

  // ── §8 the script
  console.log("\n§8 the people who unsubscribed before this");
  const script = (...args) => { const r = spawnSync(process.execPath, [path.join(__dirname, "../../scripts/ops/fix146-unsubscribed-then-moved.js"), `--org=${ORG}`, ...args], { encoding: "utf8", env: process.env }); return { code: r.status, out: r.stdout + r.stderr }; };
  const num = (out, word) => { const m = new RegExp(`${ORG}\\s+${word}\\s+(\\d+)`).exec(out); return m ? Number(m[1]) : 0; };
  const base = script();
  // as an unsubscribe before this build left it: the address saved, nobody marked
  const stop = (email, reason = "unsubscribed", source = "campaign", org = ORG) => q("INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ($1,$2,$3,$4,$5)", [`sup146_${++n}`, org, email, reason, source]);
  const here = await who("here"); await stop(here.email);
  const older = await who("older"); await stop(older.email, "unsubscribe");
  const inTrash = await who("intrash"); await stop(inTrash.email); await toTrash(inTrash.id);
  const bounced = await who("bounced"); await stop(bounced.email, "bounced", "webhook");
  const elsewhere = await who("elsewhere"); await stop(elsewhere.email, "unsubscribed", "campaign", OTHER);
  const f2 = await who("file"), i2 = await file("again146.csv", f2);
  const f3 = await who("filed"); await stop(f3.email, "unsubscribed", "import:imp_other");
  const second = await who("second"); await stop(second.email); await q("UPDATE donors SET email2=email, email=$2 WHERE id=$1", [second.id, at("main")]); await q("DELETE FROM person_changes WHERE donor_id=$1", [second.id]);
  const mk = await who("oldmerge"), mg = await who("oldmerge"); await stop(mg.email); await merge(mk.id, mg.id, KEEP); await q("UPDATE donors SET email2=NULL WHERE id=$1", [mk.id]); await q("DELETE FROM person_changes WHERE donor_id=$1", [mk.id]);
  const uk = await who("undone"), ug = await who("undone"); await stop(ug.email); const um = await merge(uk.id, ug.id, KEEP); await undo(um);
  const typed = await who("typed"); await stop(typed.email); await api("PATCH", `/donors/${typed.id}/contact`, tok, { email: at("typednew") });
  const chosen = await who("chosen"); await stop(chosen.email); await q("UPDATE donors SET do_not_email=true WHERE id=$1", [chosen.id]); await api("PATCH", `/donors/${chosen.id}/contact`, tok, { email: at("chosennew") });
  await q("/*steward who=u_fix137 row= */ UPDATE donors SET do_not_email=false WHERE id=$1", [chosen.id]);
  // The mark went because something was undone: nobody decided that, so they are counted.
  const bm = await who("bymerge"), bo = await who("bymerge", { do_not_email: true }); await stop(bm.email); mustOk(await undo(mustOk(await merge(bm.id, bo.id, KEEP), "merge")), "undo");
  const bf = await who("byfile"); await stop(bf.email); await reverse(await file("undone146.csv", bf));
  const bv = await who("bymemo"); await stop(bv.email); await q("UPDATE email_suppressions SET created_at=NOW() - INTERVAL '1 day' WHERE email=$1", [bv.email]); mustOk(await api("POST", `/voice/memos/${await memo(bv)}/undo`, tok, {}), "undo the memo");
  const undoneAll = await marks(bm.id, bf.id, bv.id);
  // Unmarked by a person, and unsubscribed again after that.
  const afresh = await who("afresh", { do_not_email: true }); await stop(afresh.email); await q("/*steward who=u_fix137 row= */ UPDATE donors SET do_not_email=false WHERE id=$1", [afresh.id]); await stop(afresh.email);
  // Her address typed on him by mistake and corrected. She unsubscribed; he never did.
  const amy = await who("amy", { do_not_email: true }), ben = await who("ben", {}, { email: amy.email }); await stop(amy.email); mustOk(await api("PATCH", `/donors/${ben.id}/contact`, tok, { email: at("bens") }), "contact");
  const all = () => q("SELECT id, do_not_email, updated_at FROM donors WHERE org_id IN ($1,$2) ORDER BY id", [ORG, OTHER]).then(JSON.stringify);
  const was0 = await all(), dry = script(), still = "still at that address", away = "at another address";
  ok("read only: it counts who is still at the address and who has moved, and changes nothing", dry.code === 0 && /READ ONLY/.test(dry.out) && (await all()) === was0
    && num(dry.out, still) - num(base.out, still) === 8 && undoneAll === "false false false" && num(dry.out, away) - num(base.out, away) === 3, { base: base.out, dry: dry.out });
  ok("it says what it can't see, how many a person unmarked, and names nobody", /19 December 2026/.test(dry.out) && /1 left out/.test(dry.out) && !/@|Wilder/.test(dry.out), dry.out);
  const one = script("--apply");
  ok("--apply marks those still at the address, in the Trash too, and nobody new is stopped", one.code === 0 && await marks(here.id, older.id, inTrash.id, ug.id) === "true true true true" && await marks(bm.id, bf.id, bv.id, afresh.id) === "true true true true" && await marks(second.id, mk.id, typed.id, chosen.id, uk.id) === "false false false false false", one.out);
  ok("a bounce, a file's row and another organization's are left alone", await marks(bounced.id, f3.id, elsewhere.id) === "false false false");
  await reverse(i2);
  ok("undoing the import still takes its own mark off", await marks(f2.id) === "false");
  const [by] = await q("SELECT created_by FROM person_changes WHERE donor_id=$1 AND after->>'do_not_email'='true'", [here.id]);
  ok("stamped, with a line in the audit log", !!by && by.created_by === "system:fix146" && (await q("SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND user_id='system:fix146'", [ORG, here.id])).length === 1, by);
  const two = script("--apply", "--moved");
  ok("--moved marks the ones at another address too, but not somebody a person unmarked, or whose address was a mistake", two.code === 0 && await marks(ben.id) === "false" && await marks(second.id, mk.id, typed.id) === "true true true" && await marks(chosen.id, uk.id) === "false false", two.out);
  const done = await all(), last = script("--apply", "--moved");
  ok("and a second run changes nothing", last.code === 0 && (await all()) === done, last.out);
}
module.exports = { run };
