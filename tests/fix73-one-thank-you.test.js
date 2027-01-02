// tests/fix73-one-thank-you.test.js: FIX-73's one new suite. Guards what a donor is sent, and that a gift is thanked once.
// guards: INV-26 (docs/INVARIANTS.md)
//
//   §1 ONE GIFT, ONE THANK-YOU. A gift another draft already covers (folded into its day) can't get a second draft, from
//      the queue builder, the pledge letter or Undo of a skip. Three records of one person (the same name, no email) with
//      the same $100 gift put ONE draft of it in the queue, so sending everything thanks $140, not $340; the draft says
//      there are look-alike records; "They are different people" gives each record its own draft back.
//   §2 DO NOT CONTACT. No draft is written for someone marked do not contact, one written before the mark is in no list
//      and no count, the next move is null and says why, and Start a mailing leaves them off and says how many.
//   §3 EVERY COUNT IS THE LIST. What the queue counts is what it lists (assertSurfacesAgree).
//   §4 RIGHT AFTER A BIG IMPORT (FIX-126, tests/lib/fix126Checks.js). The count and the list answer on old statistics, and
//      Data health opens on 10,000 gifts the database has not looked at yet.
//   §5 THE SAME ANSWER, DRAFT BY DRAFT (FIX-126). One person's read, a whole organization's, and the rule by hand.
//
// HOW IT GOES RED (the planted defect: the queue builder ignoring both): take HELD and do_not_contact out of OPEN_DRAFT
// (shared/numbers/thankBacklog.js), and draft_covers out of queueThankYouDraft (server/boot/helpers-2.js).
"use strict";
const bcrypt = require("bcryptjs");
const { dayOffset } = require("./clock");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const ORG = "org_fix73", PASSWORD = "fixseventythree123";

async function freshOrg() {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,legal_name,onboarded_at,created_at) VALUES ($1,$2,$1,1,'active','team',$2,NOW() - INTERVAL '400 days',NOW() - INTERVAL '400 days')`, [ORG, "Fix Seventy Three"]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix73',$1,'fix73@test.local',$2,'Wren Tester','admin')`, [ORG, bcrypt.hashSync(PASSWORD, 4)]);
  // the first person on file sets the day the org started (stewardStart.js): a year ago, so this week's gifts are owed thanks
  await q(`INSERT INTO donors (id,org_id,name,kind,created_at) VALUES ('d_fix73_first',$1,'Ada Firstly','person',NOW() - INTERVAL '390 days')`, [ORG]);
  return login("fix73@test.local", PASSWORD);
}

(async () => {
  const deadline = setTimeout(() => { console.error("fix73: past its 120 s deadline"); process.exit(1); }, 120000);
  const tok = await freshOrg(), day = dayOffset(-3);
  const person = async (name, extra = {}) => { const r = await api("POST", "/donors", tok, { name, allowDuplicate: true, forceCreate: true, ...extra }); return r.body.id || (r.body.donor || {}).id; };
  const gift = async (id, amount, date = day) => (await api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "cash" })).body;
  const queue = async () => (await api("GET", "/thank-yous", tok)).body;
  const open = b => b.drafts || b.rows || b.items || [];
  const rowsOf = id => q(`SELECT * FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 ORDER BY created_at`, [ORG, id]);

  const agree = async label => { const r = await assertSurfacesAgree(ORG, { token: tok, soft: true, label }); ok(`§3 every count is its list, ${label}`, r.ok, r.diffs); };

  // ── §1 ONE GIFT, ONE THANK-YOU ──────────────────────────────────────────
  const a = await person("Marlowe Fenwick"); await gift(a, 100); await gift(a, 40);
  const folded = await rowsOf(a);
  ok("§1 two gifts in a day are one draft that covers both", folded.length === 1 && (folded[0].also_gift_ids || []).length === 1, folded);
  // FIX-75 item 2: the same $100 on another record of the same name asks first; "It's a second gift" (secondGift) saves it.
  const b = await person("Marlowe Fenwick"); await api("POST", `/donors/${b}/gifts`, tok, { amount: 100, date: day, type: "cash", secondGift: true });
  const c = await person("Marlowe Fenwick"); await api("POST", `/donors/${c}/gifts`, tok, { amount: 100, date: day, type: "cash", secondGift: true });
  ok("§1 the three records are three people on file", new Set([a, b, c]).size === 3 && [a, b, c].every(Boolean), [a, b, c]);
  let list = open(await queue()), mine = list.filter(d => [a, b, c].includes(d.donor_id || d.donorId));
  ok("§1 one draft is in the queue, the one that covers both gifts", mine.length === 1 && (mine[0].donor_id || mine[0].donorId) === a, mine);
  ok("§1 … and it says the other records look like the same person", mine[0] && mine[0].sameAs && mine[0].sameAs.ids.length === 2 && /Two other records look like Marlowe Fenwick/.test(mine[0].sameAs.sentence), mine[0] && mine[0].sameAs);
  await agree("with copies on file");
  for (const other of [b, c]) for (const x of [a, b, c]) if (x !== other) await api("POST", "/data-health/pairs/dismiss", tok, { a: x, b: other });
  mine = open(await queue()).filter(d => [a, b, c].includes(d.donor_id || d.donorId));
  ok("§1 said to be different people, each record has its own draft again", mine.length === 3, mine.map(d => d.donor_id || d.donorId));

  // Undo of a skip: the $40 gift had a draft of its own, set aside; the day's draft covers it, so it stays set aside.
  const also = folded[0].also_gift_ids[0];
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,skipped_at) VALUES ('ty_fix73',$1,$2,$3,'Dear Marlowe',NOW())`, [ORG, a, also]);
  const back = await api("POST", "/thank-yous/ty_fix73/unskip", tok, {});
  ok("§1 a set-aside draft stays aside while another covers its gift", back.status === 409 && (await q(`SELECT skipped_at FROM thank_you_drafts WHERE id='ty_fix73'`))[0].skipped_at, [back.status, back.body]);
  await q(`DELETE FROM thank_you_drafts WHERE id='ty_fix73'`);

  // ── §2 DO NOT CONTACT ───────────────────────────────────────────────────
  const n = await person("Odell Nightjar", { email: "odell@fix73.test" }); await gift(n, 60);
  ok("§2 before the mark, the gift has its draft", open(await queue()).some(d => (d.donor_id || d.donorId) === n));
  const mark = await api("PUT", `/donors/${n}`, tok, { name: "Odell Nightjar", email: "odell@fix73.test", doNotContact: true });
  ok("§2 the mark is on the record", (await q(`SELECT do_not_contact FROM donors WHERE id=$1`, [n]))[0].do_not_contact === true, [mark.status, mark.body]);
  ok("§2 the draft written before the mark is in no list", !open(await queue()).some(d => (d.donor_id || d.donorId) === n));
  const steps = async () => Number((await q(`SELECT COUNT(*)::int n FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, n]))[0].n);
  const closed = await steps();
  const said = async () => (await q(`SELECT done, closed_reason AS why FROM tasks WHERE org_id=$1 AND donor_id=$2 AND thread_id IS NOT NULL`, [ORG, n])).map(t => `${t.done}:${t.why || ""}`).join();
  const saidOn = await said();
  await api("PUT", `/donors/${n}`, tok, { name: "Odell Nightjar", email: "odell@fix73.test", doNotContact: false });
  const saidOff = await said(), again = await steps(), listed = open(await queue()).some(d => (d.donor_id || d.donorId) === n);
  await api("PUT", `/donors/${n}`, tok, { name: "Odell Nightjar", email: "odell@fix73.test", doNotContact: true });
  ok("§2 the gift's open thank-you step closes with the mark; step and draft come back when it is taken off", closed === 0 && again === 1 && listed && (await steps()) === 0
    && saidOn === "1:Closed: marked do not contact" && saidOff === "0:", [closed, again, listed, saidOn, saidOff]);
  const before = (await rowsOf(n)).length; await gift(n, 75, dayOffset(-2));
  ok("§2 a gift after the mark gets no draft", (await rowsOf(n)).length === before, await rowsOf(n));
  const move = (await api("GET", `/insights/donor/${n}`, tok)).body;
  ok("§2 the next move is none, and says why", !(move.move && move.move.item) && move.after && move.after.doNotContact === true && /Marked do not contact/.test(move.after.why), move);
  const old = await person("Petra Lapwing", { email: "petra@fix73.test" });
  await gift(old, 50, dayOffset(-380)); await gift(n, 50, dayOffset(-380));
  const mailing = await api("POST", "/report-people/mailing", tok, { spec: { kind: "builder", label: "Everyone", def: { entity: "people", columns: ["name"] } } });
  const on = (await q(`SELECT donor_id FROM group_members WHERE group_id=$1`, [mailing.body.groupId])).map(r => r.donor_id);
  ok("§2 Start a mailing leaves them off and says how many", mailing.status === 201 && mailing.body.skipped === 1 && on.includes(old) && !on.includes(n) && / Skipped 1 marked do not contact\./.test(mailing.body.message), [mailing.status, mailing.body, on]);
  await agree("with someone marked do not contact");

  // ── §4 and §5 RIGHT AFTER A BIG IMPORT (FIX-126) ─────────────────────────
  const F126 = require("./lib/fix126Checks");
  await F126.checks(ok);
  await F126.dataHealthOpens(ok, { org: ORG, get: () => api("GET", "/data-health", tok) });
  clearTimeout(deadline);
})().then(async () => { await closeDb(); summary("fix73-one-thank-you"); }).catch(e => { console.error(e); process.exit(1); });
