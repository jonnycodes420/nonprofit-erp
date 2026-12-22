// tests/duplicate-gift.test.js: FIX-75's one new suite. Guards money (a gift written twice), donor mail (one person
// thanked three times) and what a donor reads (whose name signs it, for which org).
//
//   §1 A HAND COPY IS CAUGHT. The same amount and day, however each was paid (FIX-81), on the same person or a record of theirs
//      under the same name, is refused with "This looks like a gift you already have: $100 on Dec 17, by check. Is this a
//      second one?" and writes nothing; "Save as a second gift" (secondGift) saves it. A different day is not a copy.
//   §2 ONE PERSON ON THREE RECORDS GETS ONE THANK-YOU. Staging's F8 shape: $100 check + $40 on one record, the $100 check
//      on two more, every pair answered "Not a duplicate" before the shared gift was in front of her. One draft is in the
//      queue, thanking $140; it asks "This may be the same person as … Merge first?"; Data health lists the pairs again.
//   §3 THE BRAND KIT SIGNS. A draft written under the old name and signer reads, after the org is renamed and the signer
//      changed, the new signer, title and name, never the account's name; with no signer it says so.
//
// HOW IT GOES RED (planted defects, each run and seen red, 21 Dec):
//   §1 drop the askExactCopy call in server/donors/giftAsks.js: the second $100 check is written (201).
//   §2 take SAME_GIFT_ON_BOTH out of LOOKALIKE (shared/numbers/sameThanks.js): three drafts, $340 thanked.
//   §3 return `text` unchanged from restate() (server/core/signedBy.js): the draft keeps "Old Name Trust" and "Wren Tester".
"use strict";
const bcrypt = require("bcryptjs");
const { dayOffset } = require("./clock");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const ORG = "org_fix75", PASSWORD = "fixseventyfive123";
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => `${MON3[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

async function freshOrg() {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,legal_name,onboarded_at,created_at) VALUES ($1,$2,$1,1,'active','team',$2,NOW() - INTERVAL '400 days',NOW() - INTERVAL '400 days')`, [ORG, "Old Name Trust (made-up)"]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix75',$1,'fix75@test.local',$2,'Wren Tester','admin')`, [ORG, bcrypt.hashSync(PASSWORD, 4)]);
  await q(`INSERT INTO donors (id,org_id,name,kind,created_at) VALUES ('d_fix75_first',$1,'Ada Firstly','person',NOW() - INTERVAL '390 days')`, [ORG]);
  return login("fix75@test.local", PASSWORD);
}

(async () => {
  const deadline = setTimeout(() => { console.error("duplicate-gift: past its 120 s deadline"); process.exit(1); }, 120000);
  const tok = await freshOrg(), day = dayOffset(-3);
  const person = async name => { const r = await api("POST", "/donors", tok, { name, allowDuplicate: true, forceCreate: true }); return r.body.id || (r.body.donor || {}).id; };
  const gift = (id, amount, extra = {}) => api("POST", `/donors/${id}/gifts`, tok, { amount, date: day, type: "cash", ...extra });
  const giftsOf = async id => (await q(`SELECT amount::float a, payment_method m FROM gifts WHERE org_id=$1 AND donor_id=$2 AND refund_of IS NULL ORDER BY created_at`, [ORG, id]));
  const open = b => b.drafts || b.rows || b.items || [];
  const queue = async () => open((await api("GET", "/thank-yous", tok)).body);

  // ── §1 A HAND COPY IS CAUGHT ────────────────────────────────────────────
  const a = await person("F8 Duplicate Person");
  const first = await gift(a, 100, { paymentMethod: "check" });
  ok("§1 the first $100 check is written", first.status === 201 || first.status === 200, [first.status, first.body]);
  const copy = await gift(a, 100, { paymentMethod: "check" });
  const words = `This looks like a gift you already have: $100 on ${dayWords(day)}, by check. Is this a second one?`;
  ok(`§1 the same $100 check again asks "${words}" and writes nothing`, copy.status === 409 && copy.body.code === "already_on_file" && copy.body.sentence === words
    && copy.body.answers && copy.body.answers.yes === "Save as a second gift" && copy.body.answers.no === "It's the same, don't save" && (await giftsOf(a)).length === 1, [copy.status, copy.body, await giftsOf(a)]);
  const cash = await gift(a, 40);
  ok("§1 a $40 gift the same day is not a copy", cash.status === 201 || cash.status === 200, [cash.status, cash.body]);
  const b = await person("F8 Duplicate Person");
  const onB = await gift(b, 100, { paymentMethod: "check" });
  ok("§1 the $100 check on a second record of the same name asks, naming the record it is on", onB.status === 409 && /^This looks like a gift you already have: \$100 for F8 Duplicate Person on /.test(onB.body.sentence || "") && (await giftsOf(b)).length === 0, [onB.status, onB.body]);
  const yes = await gift(b, 100, { paymentMethod: "check", secondGift: true });
  const c = await person("F8 Duplicate Person");
  const yesC = await gift(c, 100, { paymentMethod: "check", secondGift: true });
  ok("§1 \"Save as a second gift\" saves it", [yes.status, yesC.status].every(s => s === 201 || s === 200) && (await giftsOf(b)).length === 1 && (await giftsOf(c)).length === 1, [yes.status, yes.body, yesC.status]);
  const solo = await person("Petra Lapwing");
  await gift(solo, 75, { paymentMethod: "check" });
  const card = await gift(solo, 75, { paymentMethod: "card" });
  ok("§1 FIX-81: the same $75 the same day by card asks too, naming the check on file (main: saved with no question)", card.status === 409 && card.body.same === "exact" && /, by check\. Is this a second one\?$/.test(card.body.sentence || "") && (await giftsOf(solo)).length === 1, [card.status, card.body]);
  const later = await gift(solo, 75, { paymentMethod: "check", date: dayOffset(-1) });
  ok("§1 the same $75 on another day is not a copy", later.status === 201 || later.status === 200, [later.status, later.body]);

  // ── §2 ONE PERSON ON THREE RECORDS GETS ONE THANK-YOU ───────────────────
  // Staging, 20 Dec 16:53 UTC: every pair answered "Not a duplicate" by a check that never saw the shared gift.
  const pairs = [[a, b], [a, c], [b, c]].map(([x, y]) => (x < y ? `${x}|${y}` : `${y}|${x}`));
  for (const [n, k] of pairs.entries()) await q(`INSERT INTO data_health_dismissals (id,org_id,kind,key,created_by,created_by_name) VALUES ($1,$2,'pair',$3,'u_fix75','Wren Tester')`, [`dhd_fix75_${n}`, ORG, k]);
  const mine = (await queue()).filter(d => [a, b, c].includes(d.donor_id || d.donorId));
  const thanked = mine.reduce((s, d) => s + Number(d.amount || 0) + (d.alsoGifts || []).reduce((t, g) => t + Number(g.amount || 0), 0), 0);
  ok("§2 one draft is in the queue, thanking $140, not $340", mine.length === 1 && Math.round(thanked) === 140, mine.map(d => [d.donor_id || d.donorId, d.amount, d.alsoGifts]));
  const asks = mine[0] && mine[0].sameAs && mine[0].sameAs.question;
  ok("§2 it asks \"This may be the same person as … Merge first?\"", asks === "This may be the same person as F8 Duplicate Person (2) and F8 Duplicate Person (3). Merge first?", mine[0] && mine[0].sameAs);
  const dh = (await api("GET", "/data-health/duplicates", tok)).body;
  const listed = (dh.pairs || []).filter(p => [a, b, c].includes(p.a) && [a, b, c].includes(p.b));
  ok("§2 Data health lists the records that hold the same gift, and says so", listed.length >= 2 && listed.every(p => (p.reasons || []).some(r => /same \$100 check gift/.test(r))),
    { listed: listed.map(p => [p.a, p.b, p.confidence, p.reasons]), pairs: (dh.pairs || []).map(p => [p.a, p.b, p.reasons]) });
  const agreed = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "three records of one person" });
  ok("§2 every count is its list (the truth check)", agreed.ok, agreed.diffs);

  // ── §3 THE BRAND KIT SIGNS ──────────────────────────────────────────────
  const drawn = async () => (await queue()).find(d => (d.donor_id || d.donorId) === solo);
  const before = await drawn();
  ok("§3 with no signer the draft says so, and no account name signs it", before && before.signer && before.signer.missing && before.signer.sentence === "No signer set. Add one in Brand kit."
    && !/Wren Tester/.test(before.body), before && [before.signer, before.body]);
  await api("PUT", "/brand-kit", tok, { signatureName: "Rowena Hartsfield", signatureTitle: "Executive Director" });
  // The words as they were stored the day the draft was made: the old name, signed by whoever opened the queue.
  await q(`UPDATE thank_you_drafts SET body = body || E'\n\nWith thanks,\nOld Name Trust (made-up)' WHERE org_id=$1 AND donor_id=$2 AND body NOT LIKE '%With thanks,%'`, [ORG, solo]);
  await q(`UPDATE orgs SET name='Alderwick Woods Trust', legal_name='Alderwick Woods Trust, Inc.' WHERE id=$1`, [ORG]);
  await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,subject,body) VALUES ('md_fix75',$1,$2,'Thank you from Old Name Trust','You have given Old Name Trust (made-up) a great deal this year.\n\nWith thanks,\nWren Tester')`, [ORG, solo]);
  const after = await drawn();
  const ends = "With thanks,\nRowena Hartsfield\nExecutive Director\nAlderwick Woods Trust";
  ok("§3 after the rename and the new signer, the open draft is signed by the Brand kit for the current name", after && after.body.trim().endsWith(ends) && !/Old Name Trust|Wren Tester/.test(after.body) && after.signer && !after.signer.missing,
    after && after.body);
  const md = ((await api("GET", "/milestone-drafts", tok)).body || []).find(d => d.id === "md_fix75");
  ok("§3 so is a milestone draft written under the old name by an account", md && md.body.endsWith(ends) && /given Alderwick Woods Trust a great deal/.test(md.body) && md.subject === "Thank you from Alderwick Woods Trust",
    md && [md.subject, md.body]);
  clearTimeout(deadline);
})().then(async () => { await closeDb(); summary("duplicate-gift"); }).catch(e => { console.error(e); process.exit(1); });
