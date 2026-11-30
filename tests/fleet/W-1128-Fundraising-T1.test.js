// fleet: "Home offers Copy, Mark sent, and Skip, and Mark sent removes the row at once with no toast and no Undo in either org. Area 2 marked the Halvorsen $7,500 gift Thanked during this check and could not reverse it."
// fixed by: NUMBERS-11
// inputs: Home → Thank-yous: Copy, Mark sent, Skip, then the toast's Undo (made-up data in the test's own org)
//
// The fleet's clicks, at the API that Home's Thank-yous tab calls: a gift waits as a thank-you draft; Mark sent takes
// it out and its Undo (/unsent) puts it back; Skip takes it out and its Undo (/unskip, new in NUMBERS-11, a 404 before)
// puts it back; and once the toast is gone, Mark not thanked on the gift (/gifts/:id/not-thanked, new) brings the
// draft back for good. Before NUMBERS-11, /unskip and /not-thanked did not exist.
"use strict";
const { ok, api, q } = require("../helpers");
const { civilDay } = require("../clock");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1128ft1";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Fundraising-T1 (test)");
  const id = await person(tok, "Brackenbury Lanternfield");
  const giftId = await give(tok, id, { amount: 2500, date: civilDay(), paymentMethod: "check" });
  const drafts = async () => (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []);
  let draft = null;
  for (let i = 0; i < 30 && !draft; i++) { draft = (await drafts()).find(d => d.donorId === id); if (!draft) await wait(300); }
  ok("the gift waits as a thank-you draft on Home's Thank-yous", !!draft && draft.giftId === giftId, draft);
  if (!draft) return;
  const waiting = async () => (await drafts()).some(d => d.id === draft.id);

  const sent = await api("POST", `/thank-yous/${draft.id}/sent`, tok);
  const goneSent = !(await waiting());
  const unsent = await api("POST", `/thank-yous/${draft.id}/unsent`, tok);
  ok("Mark sent takes the row out, and its Undo puts it back", sent.status === 200 && goneSent && unsent.status === 200 && await waiting(), [sent.status, goneSent, unsent.status]);

  const skip = await api("POST", `/thank-yous/${draft.id}/skip`, tok);
  const goneSkip = !(await waiting());
  const unskip = await api("POST", `/thank-yous/${draft.id}/unskip`, tok);
  ok("Skip takes the row out, and Skip's Undo (/unskip) puts it back", skip.status === 200 && goneSkip && unskip.status === 200 && await waiting(), [skip.status, goneSkip, unskip.status, unskip.body]);

  await api("POST", `/thank-yous/${draft.id}/sent`, tok);
  const [t1] = await q(`SELECT thanked_at FROM gifts WHERE id=$1`, [giftId]);
  const nt = await api("POST", `/gifts/${giftId}/not-thanked`, tok);
  const [t2] = await q(`SELECT thanked_at FROM gifts WHERE id=$1`, [giftId]);
  ok("after the toast, Mark not thanked on the gift makes it not thanked and its draft waits again",
    t1.thanked_at != null && nt.status === 200 && t2.thanked_at == null && await waiting(), { before: t1.thanked_at, nt: nt.status, after: t2.thanked_at });
  const other = await api("POST", `/gifts/g_fleet_nobody/not-thanked`, tok);
  ok("Mark not thanked on a gift that is not this org's answers 404", other.status === 404, other.status);
});
