// tests/lib/cardThanksOnce.js · TWO PEOPLE, EACH WITH A THANK-YOU CARD FOR ONE GIFT: THE DONOR IS THANKED ONCE (sends2, §9).
//
// Each card is a memo of its own, the way each person's own note leaves one. Emails are counted where they arrive.
"use strict";
const crypto = require("crypto");

module.exports = async function cards({ ok, api, q, tok, tokB, ORG, RUN, state, yesterday, person, mail, post, said, gift, task, lines }) {
  console.log("\n§9 two people with a thank-you card for one gift: the donor is thanked once");
  const seen = s => String(s).replace(/\d{1,2}:\d\d [AP]M/, "TIME").replace(/ on [A-Z][a-z]+ \d+ at/, " on DAY at");
  const idOf = t => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).userId;
  const nameOf = async t => (await q(`SELECT name FROM users WHERE id=$1`, [idOf(t)]))[0].name;
  const A = await nameOf(tok), B = await nameOf(tokB);
  const gid = async (p, amount) => { const g = await gift(p, yesterday, amount), id = g.id || g.gift.id;
    await q(`DELETE FROM tasks WHERE org_id=$1 AND source_gift_id=$2`, [ORG, id]); return id; };   // no task waits, so each card makes its own
  const card = async (p, g, t) => {
    const k = crypto.randomBytes(5).toString("hex"), c = { id: `vc_${k}`, state: "waiting", kind: "thanks", donorId: p.id, giftId: g, cents: 5000, title: "Send the receipt and thank-you" };
    await q(`INSERT INTO voice_memos (id,org_id,text,source,status,donor_ids,cards,created_by,created_by_name) VALUES ($1,$2,'note','typed','done',$3,$4,$5,'test')`,
      [`vm_${k}`, ORG, JSON.stringify([p.id]), JSON.stringify([c]), idOf(t)]);
    return Object.assign(post(`/voice/memos/vm_${k}/cards/vc_${k}/yes`, {}, t), { state: async () => (await q(`SELECT cards FROM voice_memos WHERE id=$1`, [`vm_${k}`]))[0].cards });
  };
  const waits = async c => { const s = await c.state(); return (typeof s === "string" ? JSON.parse(s) : s)[0].state; };
  const thanks = p => mail(p.e).filter(m => /^Thank you/.test(m.subject || ""));
  const receipts = g => q(`SELECT sent_to FROM receipts WHERE gift_id=$1 AND voided_at IS NULL`, [g]);
  const cardOf = async c => { const s = await c.state(); return (typeof s === "string" ? JSON.parse(s) : s)[0]; };
  const openTasks = p => q(`SELECT id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND COALESCE(done,0)=0 AND voided_at IS NULL AND source_gift_id IS NOT NULL`, [ORG, p.id]);
  const letter = (p, g, also = []) => q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice,also_gift_ids) VALUES ($1,$2,$3,$4,$5,'default',$6)
      ON CONFLICT (org_id, gift_id) DO UPDATE SET body=EXCLUDED.body, also_gift_ids=EXCLUDED.also_gift_ids, sent_at=NULL`, [`ty_${g}`, ORG, p.id, g, `Dear friend,\n\nThe lantern letter.`, also]);

  for (const own of [true, false]) {   // with the gift's own letter, and with the plain words
    const what = own ? "its own letter" : "no letter yet";
    { const p = await person(), g = await gid(p); if (own) await letter(p, g); else await q(`DELETE FROM thank_you_drafts WHERE gift_id=$1`, [g]);
      const two = [await card(p, g, tok), await card(p, g, tokB)];
      state.slow = 700; const rs = await Promise.all(two.map(c => c())); state.slow = 0;
      const win = rs.findIndex(r => r.status === 200), no = rs[1 - win] || {};
      ok(`§9 ${what}, pressed at the same moment: one thank-you, and the other is told who is sending it`, thanks(p).length === 1 && no.status === 409
        && said(no) === `${[A, B][win]} is sending them a thank-you right now, so nothing was sent twice.`, [thanks(p).length, rs.map(r => [r.status, said(r)])]);
      ok(`§9 ${what}: one line on the timeline, and no task left asking for it again`, (await lines(p)).filter(l => /Thank you/.test(l.note)).length === 1 && (await openTasks(p)).length === 0, [await lines(p), await openTasks(p)]); }
    { const p = await person(), g = await gid(p); if (own) await letter(p, g); else await q(`DELETE FROM thank_you_drafts WHERE gift_id=$1`, [g]);
      const c1 = await card(p, g, tok), c2 = await card(p, g, tokB), a = await c1(), b = await c2(), sentAll = mail(p.e).length;
      ok(`§9 ${what}, one after the other: the second says who sent it and when`, a.status === 200 && b.status === 409 && thanks(p).length === 1
        && seen(said(b)) === `${A} already thanked them for this gift on DAY at TIME, so nothing was sent.`, [a.status, b.status, said(b), thanks(p).length]);
      ok(`§9 ${what}: the refused card still waits, and no receipt or task came of it`, await waits(c2) === "waiting" && await waits(c1) === "saved" && mail(p.e).length === sentAll && (await openTasks(p)).length === 0, [await waits(c2), await openTasks(p)]);
      const t = await task(p, "Thank them again"), h = await post(`/tasks/${t}/thank`, { mode: "send", giftId: g, subject: "Thank you again", body: "I saw what your gift did today." }, tokB)();
      ok(`§9 ${what}: a second thank-you written by hand still goes`, h.status === 200 && thanks(p).length === 2, [h.status, said(h), thanks(p).length]); }
  }
  { const p = await person(), g1 = await gid(p), g2 = await gid(p, "60"); await q(`DELETE FROM thank_you_drafts WHERE gift_id=ANY($1)`, [[g1, g2]]); await letter(p, g1, [g2]);
    const two = [await card(p, g1, tok), await card(p, g2, tokB)]; state.slow = 700; const rs = await Promise.all(two.map(c => c())); state.slow = 0;
    ok("§9 two gifts thanked by one letter, a card on each: the letter goes once", thanks(p).length === 1 && rs.map(r => r.status).sort().join() === "200,409", [thanks(p).length, rs.map(r => [r.status, said(r)])]);
    // Whoever won, the winner's gift has its receipt and the other's has none, so the other card sends that receipt and no letter.
    const win = rs.findIndex(r => r.status === 200), c = two[1 - win], r = await c(), k = await cardOf(c), last = await (await card(p, [g1, g2][win], tokB))();
    ok("§9 …the other gift's card then sends the receipt it lacks, and says who sent the letter", r.status === 200 && seen(k.said) === `Sent the receipt. ${[A, B][win]} already thanked them for this gift on DAY at TIME, so no second thank-you went.`, [win, r.status, said(r), k.said]);
    ok("§9 …so one thank-you, one receipt for each gift, and a card pressed after that sends nothing", last.status === 409 && seen(said(last)) === `${[A, B][win]} already thanked them for this gift on DAY at TIME, so nothing was sent.`
      && thanks(p).length === 1 && (await receipts(g1)).length === 1 && (await receipts(g2)).length === 1 && mail(p.e).length === 3, [said(last), thanks(p).length, await receipts(g1), await receipts(g2), mail(p.e).map(m => m.subject)]); }
  { const p = await person(), g = await gid(p); state.how.set(p.e, "no"); const c1 = await card(p, g, tok), c2 = await card(p, g, tokB), a = await c1(); state.how.delete(p.e); const b = await c2();
    ok("§9 a thank-you the email service refused: the other person's card still sends it", a.status >= 400 && b.status === 200 && thanks(p).length === 2,   // the refused one, and the one that went
      [a.status, said(a), b.status, said(b), thanks(p).length]); }
  const byPhone = g => q(`UPDATE gifts SET acknowledgement_sent=true, acknowledged_via='call', acknowledgement_sent_at=NOW(), thanked_at=NOW(), acknowledged_by_name=$2 WHERE id=$1`, [g, A]);
  { const p = await person(), g = await gid(p); await byPhone(g); const c = await card(p, g, tokB), r = await c(), rc = await receipts(g), k = await cardOf(c);
    ok("§9 thanked by phone, no receipt yet: the card sends the receipt alone, and says so", r.status === 200 && thanks(p).length === 0 && mail(p.e).length === 1 && rc.length === 1 && rc[0].sent_to === p.e
      && seen(k.said) === `Sent the receipt. ${A} already thanked them for this gift on DAY at TIME, so no second thank-you went.` && k.state === "saved" && k.thankYouSent === false, [r.status, said(r), mail(p.e).map(m => m.subject), rc, k]);
    const again = await (await card(p, g, tok))();
    ok("§9 …and with the receipt on file too, nothing more goes", again.status === 409 && seen(said(again)) === `${A} already thanked them for this gift on DAY at TIME, so nothing was sent.` && mail(p.e).length === 1, [said(again), mail(p.e).length]); }
  { const p = await person(), g = await gid(p); await byPhone(g); await q(`UPDATE gifts SET amount=0 WHERE id=$1`, [g]); const c = await card(p, g, tokB), r = await c();
    ok("§9 …and when the receipt can't be made, it says why and the card waits", r.status === 409 && /already thanked them .+, and the receipt was not sent: This gift is \$0/.test(said(r)) && mail(p.e).length === 0 && await waits(c) === "waiting", [r.status, said(r)]); }
  { const p = await person(), g = await gid(p); await byPhone(g); await q(`UPDATE orgs SET receipts_enabled=false WHERE id=$1`, [ORG]); const r = await (await card(p, g, tokB))(); await q(`UPDATE orgs SET receipts_enabled=true WHERE id=$1`, [ORG]);
    ok("§9 …and an organization that makes no receipts is told nothing was sent", r.status === 409 && /so nothing was sent\.$/.test(said(r)) && mail(p.e).length === 0, said(r)); }
  { const p = await person(), g = await gid(p); await q(`UPDATE gifts SET acknowledgement_sent=true, acknowledged_via='letter', acknowledgement_sent_at=NULL, thanked_at=NOW(), acknowledged_by_name=NULL WHERE id=$1`, [g]);
    await api("POST", `/gifts/${g}/receipt`, tok, {});
    const r = await (await card(p, g, tok))();
    ok("§9 thanked by nobody Steward can name: it says so without a name", r.status === 409 && /^This gift was already thanked on .+, so nothing was sent\.$/.test(said(r)) && mail(p.e).length === 1, said(r)); }
};
