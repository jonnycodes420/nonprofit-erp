// tests/lib/money2PostingChecks.js · MONEY-2 item 1, §M2 of tests/real-shaped.test.js. ONE POSTING, ONE UNDO STATE.
//
// Fleet (6 to 7 Dec): "After the Wave 16 1,000 gift import was undone through Imports, Finance Recent postings still
// shows a live Undo button for '1,000 gifts, $5,000' (and for '1 gift, $50' and '2 gifts, $55.55', also already
// undone)." Reproduced on staging (org_stagewalk): the three batches had undone_at NULL and no ledger rows left.
// The walk's shape here: an import of gifts, Post to the books (Finance), then Undo through Imports. After it:
//   · Finance's Recent postings says the posting is "Undone <date>" and offers no Undo;
//   · a second Undo (the click the fleet could not explain) is refused with a sentence and changes nothing;
//   · Recent changes reads the same state ("Undone <date>", no Undo);
//   · the posting's own Undo, on a live posting, still takes exactly its rows off once, and a second press is refused;
//   · the truth check (assertSurfacesAgree) after each.
// PLANTED (proven able to fail): the state as main read it (undone_at alone) calls the emptied posting live.
"use strict";

async function money2Postings({ ok, api, q, freshOrg, surfaces }) {
  console.log("\n§M2 one posting, one undo state");
  const ORG = "org_money2real";
  const tok = await freshOrg(ORG, "Money two postings (test)");
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const PS = (() => { try { return require("../../server/finance/postingState"); } catch (_) { return null; } })();   // missing on main: that check fails, the rest run
  const stamp = Math.random().toString(36).slice(2, 10);
  const runId = `imp_m2_${stamp}`;
  const people = ["Wilhelmina Thorncastle", "Bartholomew Quayle"].map((name, i) => ({ name, email: `m2.${i}.${stamp}@money2.invalid` }));
  const imp = await api("POST", "/donors/import-combined", tok, { donors: people,
    gifts: [{ donorIndex: 0, amount: 25, date: require("../clock").dayOffset(-3), type: "cash", paymentMethod: "check", externalId: runId + "a" },
            { donorIndex: 1, amount: 30.55, date: require("../clock").dayOffset(-2), type: "cash", paymentMethod: "check", externalId: runId + "b" }], importId: runId });
  const rec = await api("POST", "/imports", tok, { id: runId, name: "wave-sixteen.csv", sourceFilename: "wave-sixteen.csv", shape: "gift_file_with_donors", rowsIn: 2, donorsCreated: 2, giftsCreated: 2, dollars: 55.55 });
  ok("§M2 the file goes in: 2 gifts, $55.55, its run recorded", imp.status === 200 && (rec.status === 200 || rec.status === 201), [imp.status, rec.status]);
  const wait0 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  const post = await api("POST", "/finance/ledger-post", tok, { all: { rows: wait0.waiting && wait0.waiting.n, cents: wait0.waiting && wait0.waiting.cents } });
  const batchId = post.body && post.body.batchId;
  ok("§M2 Post to the books posts the 2 gifts ($55.55)", post.status === 201 && post.body.n === 2 && post.body.cents === 5555, post.body);
  const live = ((await api("GET", "/finance/ledger-post", tok)).body.recent || []).find(b => b.id === batchId);
  ok("§M2 Recent postings lists it live, with Undo: '2 gifts, $55.55'", !!live && live.undone === false && live.words === "2 gifts, $55.55", live);

  // Undo through Imports (the fleet's click)
  const undo = await api("POST", `/imports/${runId}/reverse`, tok, {});
  let sentence = (undo.body && (undo.body.sentence || (undo.body.result && undo.body.result.sentence))) || "";
  for (let i = 0; undo.status === 202 && i < 80 && !/^Undone/.test(sentence); i++) {
    await new Promise(r => setTimeout(r, 250));
    sentence = ((await api("GET", `/imports/${runId}/undo-status`, tok)).body || {}).sentence || "";
  }
  ok("§M2 the import's Undo answers", undo.status === 200 || undo.status === 202, [undo.status, sentence]);
  const after = ((await api("GET", "/finance/ledger-post", tok)).body.recent || []).find(b => b.id === batchId);
  ok("§M2 after the import's undo, Finance says 'Undone <date>' and offers no Undo",
    !!after && after.undone === true && /^Undone [A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(after.undoneWords || ""), after);
  const stamped = await one(`SELECT undone_at, undone_by FROM ledger_post_batches WHERE id=$1 AND org_id=$2`, [batchId, ORG]);
  ok("§M2 the posting is stamped undone when its last row went (system:gifts-removed)", !!stamped.undone_at && stamped.undone_by === "system:gifts-removed", stamped);
  const second = await api("POST", `/finance/ledger-post/${batchId}/undo`, tok, {});
  ok("§M2 a second Undo is refused with a sentence and changes nothing",
    second.status === 409 && second.body.error === "already_undone" && /^That posting was already undone on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing changed\.$/.test(second.body.sentence || ""), second.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).find(r => r.id === "post:" + batchId);
  ok("§M2 Recent changes reads the same state: 'Undone <date>', no Undo", !!rc && rc.undoneWords === after.undoneWords && !rc.undo, rc);
  await surfaces(ORG, { step: "§M2 after the import's undo and the refused second undo", token: tok });
  const none = await api("POST", "/finance/ledger-post", tok, { all: { rows: 0, cents: 0 } });
  ok("§M2 Post to the books with nothing waiting posts nothing and says so", none.status === 409 && none.body.error === "nothing_waiting", none.body);

  // A live posting's own Undo still works once (a second file, posted, then Undo on Finance).
  const run2 = runId + "x";
  await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Cordelia Featherstone", email: `m2.c.${stamp}@money2.invalid` }],
    gifts: [{ donorIndex: 0, amount: 40, date: require("../clock").dayOffset(-1), type: "cash", paymentMethod: "check", externalId: run2 }], importId: run2 });
  const w2 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  const post2 = await api("POST", "/finance/ledger-post", tok, { all: { rows: w2.waiting.n, cents: w2.waiting.cents } });
  const u1 = await api("POST", `/finance/ledger-post/${post2.body.batchId}/undo`, tok, {});
  const u2 = await api("POST", `/finance/ledger-post/${post2.body.batchId}/undo`, tok, {});
  ok("§M2 a live posting's Undo takes its 1 gift off once; the second press is refused", post2.status === 201 && u1.status === 200 && u1.body.undone === 1 && u2.status === 409 && u2.body.error === "already_undone", [post2.body, u1.body, u2.body]);
  await surfaces(ORG, { step: "§M2 after a posting's own undo", token: tok });

  // FIX-93 item 5: the gift's person went to the Trash since. It isn't back under Waiting to post, and the undo says so.
  const w3 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  const post3 = await api("POST", "/finance/ledger-post", tok, { all: { rows: w3.waiting.n, cents: w3.waiting.cents } });
  const { id: cor } = await one(`SELECT id FROM donors WHERE org_id=$1 AND email=$2`, [ORG, `m2.c.${stamp}@money2.invalid`]);
  const gone3 = await api("DELETE", `/donors/${cor}`, tok, {});
  const u3 = await api("POST", `/finance/ledger-post/${post3.body.batchId}/undo`, tok, {});
  const w4 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  ok("§M2 its person in the Trash: Undo says the gift isn't waiting, why, and who to bring back", gone3.status === 200 && u3.status === 200 && w4.waiting.n === 0 && !/and back under Waiting/.test(u3.body.sentence)
    && /It isn't under Waiting to post, because Cordelia Featherstone is in the Trash\. Bring them back to post it again\.$/.test(u3.body.sentence) && u3.body.canBringBack === true && u3.body.inTrash.map(p => p.id).join() === cor, [gone3.status, u3.body, w4.waiting]);
  await api("POST", "/trash/people/restore", tok, { ids: [cor] });
  const w5 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  ok("§M2 brought back, the gift waits to post again", w5.waiting.n === 1 && w5.waiting.cents === 4000, w5.waiting);
  await surfaces(ORG, { step: "§M2 after the restore", token: tok });

  // FIX-93 review: erased, not in the Trash. Undo said "back under Waiting to post" and Waiting held nothing.
  const post4 = await api("POST", "/finance/ledger-post", tok, { all: { rows: w5.waiting.n, cents: w5.waiting.cents } });
  const er4 = await api("POST", `/donors/${cor}/erase`, tok, { confirm: "ERASE" });
  const u4 = await api("POST", `/finance/ledger-post/${post4.body.batchId}/undo`, tok, {});
  const w6 = (await api("GET", "/finance/ledger-post", tok)).body || {};
  ok("§M2 its person erased: Undo says the gift isn't waiting, names nobody and offers nobody back", post4.status === 201 && er4.status === 200 && u4.status === 200 && w6.waiting.n === 0
    && /It isn't under Waiting to post, because their person was deleted\.$/.test(u4.body.sentence) && !/Cordelia|Bring/.test(JSON.stringify(u4.body)) && u4.body.inTrash.length === 0 && !u4.body.canBringBack, [er4.status, u4.body, w6.waiting]);
  await surfaces(ORG, { step: "§M2 after the erased person's undo", token: tok });

  // PLANTED: the reader main had (undone_at alone) calls the emptied posting live: the fleet's double Undo.
  const mainRead = b => ({ undone: !!b.undone_at });
  ok("§M2 proven able to fail: read as main read it, an emptied posting offers Undo again", mainRead({ undone_at: null, rows_left: 0 }).undone === false && !!PS && PS.postingState({ undone_at: null, rows_left: 0 }).undone === true);
}

module.exports = { money2Postings };
