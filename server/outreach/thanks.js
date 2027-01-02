// server/outreach/thanks.js — acknowledgments, thank-yous, tribute notices and milestone drafts.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const GSIG = require("../donors/giftSignals");   // SIGNALS-1
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// EMAIL-1 — a template rendered for one person (the send, the test, drafts).
const emailCompose = require("../mail/emailCompose");
const { WORDS_RULE } = require("../../shared/numbers/draftRender");   // FIX-279: the mark on a draft that is only ever filled
const DRAFT_WORDS = require("../core/draftText");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

function mount(ctx) {
const {
  ACK_READY, actor, checkWriteAccess, donorFacingOrgName, orgTime, orgToday, orgTz, query, requireAdmin,
  reportHooks, requireAuth, run, sendMilestoneDraft, uuid, wrap,
} = ctx;
// server.js loads these ESM modules at boot and sets its own binding when each
// arrives; the code below reads them only after awaiting the same promise, so
// this module keeps its own binding, set from that promise the same way.
let ACK = null;
ACK_READY.then(m => { ACK = m; });
let app = routers.r0;

// ── BUILD-88b B.3 — THE QUEUE, AND THE THREE THINGS SHE CAN DO WITH IT ────
// Copy, Mark sent, Skip. That is all, and "Mark all as sent" only after every
// draft has been OPENED — a bulk action over letters nobody read is the thing
// that makes a thank-you queue a lie.
const letters = async (orgId, draft = null) => {
  const TB_LIST = require("../../shared/numbers/thankBacklog");
  const NET = require("../../shared/numbers/refunds").NET_AMOUNT;
  const since = await require("../../routes/crm").reportHooks.thanksSince(orgId);
  // FIX-103: ?draft=<id>, one letter in its window (ThankYouWindow.jsx): the list's own row by the list's own rule, without the counts.
  const only = draft ? String(draft).slice(0, 64) : null;
  const DF = require("./draftFund"), { GIFT_SPLIT: SPLIT, everyFundName } = require("../shared/publicFacts");   // FIX-236
  const PW = require("../core/propertyWords");   // FIX-301: stock and goods are named, never valued
  const open = await query(
    `${only ? "" : `WITH ${TB_LIST.HELD_DRAFTS}   -- FIX-126: a whole organization's copies, found in one pass`}
     SELECT t.id, t.donor_id, g.id AS gift_id, t.body, t.voice, t.opened_at, t.created_at, t.amount_note, t.amount_note_kind, t.also_gift_ids,
            d.name AS donor_name, d.email AS donor_email, d.salutation AS donor_salutation, d.spouse_name AS donor_spouse, d.kind AS donor_kind,
            ${NET("g")}::float AS amount, g.date AS gift_date, ${PW.PROPERTY("g")} AS property,   -- MONEY-2 item 3: thanked for what is left after refunds
            f.name AS fund_name, ${DF.COLUMNS("g")}, g.fund_id,   -- FIX-70: these three sat inside the comment above, so no row named its fund
            -- NUMBERS-10 item 4: the day's other gifts this draft thanks for (ONE-MOVE-1), each by its amount.
            -- FIX-70: only the ones still waiting; a gift refunded to $0 or thanked another way is not named
            (SELECT json_agg(json_build_object('id', ag.id, 'amount', ${NET("ag")}::float, 'property', ${PW.PROPERTY("ag")}, 'fund_id', ag.fund_id, 'split', ${SPLIT("ag")}, 'date', LEFT(ag.date, 10)) ORDER BY ag.created_at, ag.id)
               FROM ${TB_LIST.GIFTS_OF("t", "ag")} WHERE ag.id <> g.id AND ${TB_LIST.WAITING("ag", "d", `'${TB_LIST.EVER}'`)}) AS also_gifts
       FROM thank_you_drafts t ${TB_LIST.OF_DRAFT("t", "g", "d")}
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = t.org_id
      WHERE t.org_id = ? AND ${only ? `t.id = ? AND ${TB_LIST.OPEN_DRAFT("t", "g", "d")}` : TB_LIST.OPEN_DRAFT("t", "g", "d", TB_LIST.IS_HELD("t", "g"))}   -- IMPORT-14: the backlog's own rule (PEOPLE-1's deleted and deceased stay out)
      ORDER BY LEFT(g.date, 10) DESC, t.created_at DESC, t.id`, [orgId, only || orgId]);
  await require("../core/livingSpouse").greetable(orgId, open, { spouse: "donor_spouse", salutation: "donor_salutation", id: "donor_id" });   // FIX-302
  // FIX-63 item 5: newest gift first; a gift from before the org's first day with Steward is never ready (READY and BEFORE, split here).
  const isBefore = r => String(r.gift_date || "").slice(0, 10) < String(since).slice(0, 10);
  const rows = open.filter(r => !isBefore(r)), old = open.filter(isBefore);
  const refundLines = await require("../donors/refundDraft").linesFor({ query }, orgId, open);   // MONEY-3 item 2: every refund says why
  const [org] = await query("SELECT name, voice_samples FROM orgs WHERE id=?", [orgId]);
  // FIX-75 item 3: signed by the Brand kit signer, for the org's current name, read now (server/core/signedBy.js).
  const SB = require("../core/signedBy");
  const signer = await SB.signerFor(query, orgId);
  const samples = Array.isArray(org?.voice_samples) ? org.voice_samples
    : (typeof org?.voice_samples === "string" ? JSON.parse(org.voice_samples || "[]") : []);
  const draftMod = await import("../../shared/draftNote.js");
  // LEDGER-1 item 4: the gift clause the draft was written with is restated from the gift rows now.
  const GT = require("../../shared/numbers/giftText");
  const genFund = rows.length || (only && open.length) ? await require("../../shared/numbers/defaultFund").defaultFundId(query, orgId).catch(() => null) : null;
  const fundNames = open.length ? await everyFundName(orgId) : [];
  const giftNow = r => {
    const also = Array.isArray(r.also_gifts) ? r.also_gifts : [];
    return { cents: [r.amount, ...also.map(a => a.amount)].map(a => Math.round(Number(a) * 100)), given: [r, ...also].map(a => PW.named(a.property)), date: r.gift_date && also.every(a => !a.date || a.date === String(r.gift_date).slice(0, 10)) ? String(r.gift_date).slice(0, 10) : null,   // FIX-63 item 4: a merged person's one draft can hold several days
      ...DF.said(r, also.every(a => a.fund_id === r.fund_id && !a.split && !r.fund_split), genFund, fundNames) };
  };
  const voice = draftMod.voiceFrom(samples);
  // FIX-73 item 1: a person on file twice is said on their draft, with the way to merge; "your first gift" is said once
  const twins = await require("../../shared/numbers/sameThanks").lookalikes(query, orgId, open.map(r => r.donor_id));
  const earlier = await require("../../shared/numbers/giftCount").giftsBefore(query, orgId, open.filter(x => require("../../shared/numbers/giftText").saysFirst(x.body)).map(x => x.gift_id));
  if (only) return { drafts: open.map(shape) };   // FIX-103
  // NUMBERS-9 item 6 (W-1125-Finance-T7): the card counted drafts and said nothing of the gifts
  // waiting behind them ("4 thank-yous ready" beside 7 gifts not yet thanked). The backlog is the
  // one definition (shared/numbers/thankBacklog.js); the card says it whenever it differs.
  const TB = require("../../shared/numbers/thankBacklog");
  const bl = await TB.backlog(query, orgId, since);
  const sinceWords = orgTime.formatCivil(since);
  // ONE-MOVE-1 item 3: the window the sentence names is the list's window.
  const onTheWay = await require("./draftsOnTheWay").onTheWay(query, orgId);
  bl.onTheWay = onTheWay.filter(w => String(w.giftDate || "") >= String(since)).length;
  const backlog = { ...bl, sinceWords, inside: rows.length, source: { key: "unthanked", params: { since } }, definition: TB.SENTENCE,
    sentence: bl.n !== rows.length || bl.drafted !== bl.n ? TB.backlogWords(bl, sinceWords, rows.length) : null,
    // FIX-84: Home's Thank-yous tab says the gifts with no draft in its own line (their number opens them), so beside it the
    // sentence leaves that count out: "112 gifts wait with no draft" was said there and again two lines below.
    besideUndrafted: bl.n !== rows.length || bl.drafted !== bl.n ? TB.backlogWords(bl, sinceWords, rows.length, { undraftedSaid: true }) : null };
  // IMPORT-14 item 5: the headline's number is the backlog's own count of ready drafts, the call its detail
  // line and Reports read; the list above is that same set (READY), so the two cannot part.
  const ready = bl.ready;
  // FIX-70 item 2: the queue's dollars and gifts are the backlog's, the one function Home's rail, the Dashboard tile and Atlas
  // read; never a second sum over the drafts, which leaves out a waiting gift with no draft.
  const centsOf = list => list.reduce((n, r) => n + giftNow(r).cents.reduce((a, b) => a + b, 0), 0);
  return {
    count: ready, gifts: bl.n, cents: bl.cents,
    backlog,
    // The sentence Home shows (FIX-92: the one Home writes from its own rows after a click).
    headline: require("../../shared/countWords.js").readyWords(ready),
    // "Mark all as sent" is offered only when every draft has been opened.
    allOpened: rows.length > 0 && rows.every(r => !!r.opened_at),
    voice: { ready: voice.ready, samples: voice.count, needs: Math.max(0, draftMod.VOICE_SAMPLE_MIN - voice.count) },
    drafts: rows.map(shape),
    before: { label: require("./beforeSteward").LABEL, count: old.length, cents: centsOf(old), sinceWords, drafts: old.map(shape),
      sentence: TB.beforeWords(bl) },   // FIX-86 item 1: said wherever the ready list is empty
    // FIX-80 item 5: gifts whose draft is still being written, each with "Draft on its way." (and since when, past two minutes)
    onTheWay,
  };
  function shape(r) {
    return { id: r.id, donorId: r.donor_id, giftId: r.gift_id, donorName: r.donor_name,
      donorEmail: r.donor_email || null, amount: r.amount, giftDate: r.gift_date, alsoGifts: r.also_gifts || [],
      fundName: r.fund_name || null, fundId: r.fund_id || null, voiceUsed: r.voice, opened: !!r.opened_at,
      amountNote: r.amount_note || (refundLines.get(r.id) || {}).note || null, amountNoteKind: r.amount_note_kind || (refundLines.get(r.id) || {}).kind || null,   // MONEY-2 item 3 / MONEY-3 item 2: what a refund changed
      subject: "Thank you for your gift",   // COMMS-3: Open in my email's subject line
      // FIX-75 item 3: signed by the Brand kit's signer (never the reader's account), for the org's name today.
      sameAs: twins.get(r.donor_id) || null,
      signer: { name: signer ? signer.name : "", title: signer ? signer.title : "", missing: !signer || signer.missing, sentence: signer ? signer.sentence : SB.NO_SIGNER },
      body: SB.restate(draftMod.signThankYou(GT.restateGift(GT.restateFirst(r.body, earlier.get(r.gift_id)), giftNow(r)), { donorName: r.donor_name, senderName: signer ? signer.lines.join("\n") : "", orgName: signer ? signer.orgName : org && org.name, voiceUsed: r.voice,
        person: { salutation: r.donor_salutation, spouseName: r.donor_spouse, kind: r.donor_kind } }), signer) };
  }
};
app.get("/thank-yous", requireAuth, wrap(async (req, res) => res.json(await letters(req.user.orgId, req.query.draft))));
require("./giftLetter").reads(letters);
reportHooks.letterFor = require("./giftLetter").letterFor;   // FIX-232: read by a thank-you card (routes/voice.js)

// SAFE-4 item 1: the skipped drafts, each with Restore (Acknowledgments' Skipped list).
const SKIPPED = require("./skippedThanks");
app.get("/thank-yous/skipped", requireAuth, wrap(async (req, res) => {
  const drafts = await SKIPPED.skippedList(query, req.user.orgId);
  res.json({ drafts, count: drafts.length,
    sentence: "Thank-yous you or a colleague skipped, for gifts nobody has thanked yet. Restore puts one back in the list to send." });
}));

// FIX-63 item 5: Clear for the drafts from before the org's first day with Steward, and its Undo (beforeSteward.js).
const OLD = require("./beforeSteward");
app.post("/thank-yous/before/clear", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await OLD.clear({ query, newId }, req.user.orgId, await require("../../routes/crm").reportHooks.thanksSince(req.user.orgId), actor(req));
  if (req.audit && r.cleared) req.audit.summary(r.sentence.replace(/^Cleared/, "cleared").replace(/\. Steward sent nothing\.$/, ""), { count: r.cleared });
  res.json(r);
}));
app.post("/thank-yous/before/:id/restore", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await OLD.restore({ query }, req.user.orgId, String(req.params.id).slice(0, 64));
  if (req.audit && r.status === 200) req.audit.summary(`brought back ${r.body.back === 1 ? "a thank-you" : `${r.body.back} thank-yous`} from before Steward`, { count: r.body.back });
  res.status(r.status).json(r.body);
}));

// Opening a draft is recorded, because "Mark all as sent" depends on it.
// COMMS-3 item 1: it is a note that she looked, not a change any screen
// re-reads for. It announced the "draft" topic, so Drafts to review re-read
// under her click and the draft she had just opened closed again (staging,
// 26 Nov: the list went to 0 rows twice and came back with nothing open).
app.post("/thank-yous/:id/opened", requireAuth, wrap(async (req, res) => {
  const r = await run("UPDATE thank_you_drafts SET opened_at=COALESCE(opened_at,NOW()) WHERE id=? AND org_id=?",
    [req.params.id, req.user.orgId]);
  if (!r.changes) return res.status(404).json({ error: "Draft not found" });
  res.setHeader("X-Steward-Changed", "none");
  res.json({ ok: true });
}));

// MARK SENT logs a conversation, which is what runs the Thread cycle: closing
// one conversation opens the next (BUILD-81's spine). Steward did not send it —
// she did — so the timeline says so in her name.
app.post("/thank-yous/:id/sent", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [d] = await query("SELECT * FROM thank_you_drafts WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!d) return res.status(404).json({ error: "Draft not found" });
  if (d.sent_at) return res.json({ ok: true, alreadySent: true });
  const org = await orgTz(orgId);
  const today = orgToday(org);                                     // ORG_TZ_SEAM_OK
  const act = actor(req);
  // SHE sent it, so the timeline says her NAME. `actor(req).name` falls back to
  // the email (it is the identifier that is always present); a colleague on a
  // record is a person, and BUILD-87 F.3.7's rule is that a row reads as one.
  const [me] = await query("SELECT name FROM users WHERE id=? AND org_id=?", [req.user.userId, orgId]);
  const actorName = (me && me.name) || act.name;
  // FIX-209: the draft, its line, the gifts' mark and what they close, saved together (thankYouSent.js). SAFE-3 item 5:
  // one batch, so Recent changes offers Undo after the toast. The thread it closes closes as an OUTCOME (giftCloses.js).
  const done = await markSent(orgId, d.id, { by: { id: act.id, userId: req.user.userId, name: actorName }, batchId: newId("tyb"), today, via: "thank_you_queue" });
  if (!done) return res.json({ ok: true, alreadySent: true });
  if (req.audit) {
    const [dn] = await query("SELECT name FROM donors WHERE id=? AND org_id=?", [d.donor_id, orgId]);
    req.audit.summary(TYB.auditWords(1, dn && dn.name), { count: 1 });
  }
  res.json({ ok: true, interactionId: done.interactionId, threadClosed: done.closed.threads[0] || null });
}));

// COMMS-3 item 1: Undo on "I sent it" (server/outreach/thankYouUnsend.js).
require("../thanks/giftCloses");   // FIX-70: loaded at boot, for its hourly job
const TYB = require("./thankYouBatch");   // SAFE-3 item 5
const markSent = require("./thankYouSent").makeMarkSent({ query });   // FIX-209: one thank-you, whole
const unsendThankYou = require("./thankYouUnsend").makeUnsend({ query, run });
app.post("/thank-yous/:id/unsent", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await unsendThankYou(req.user.orgId, req.params.id, { who: actor(req) });
  res.status(r.status).json(r.body);
}));

// SAFE-3 item 5: a Mark sent batch's Undo, from Recent changes once the toast is gone.
app.post("/thank-yous/batches/:id/unsend", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await TYB.unsendBatch({ query, unsend: unsendThankYou }, req.user.orgId, String(req.params.id).slice(0, 64), actor(req));
  if (req.audit && r.status === 200) req.audit.summary(`undid marking ${r.body.back === 1 ? "a thank-you" : `${r.body.back} thank-yous`} sent`, { count: r.body.back });
  res.status(r.status).json(r.body);
}));

// SKIP, with no reason asked. Sometimes a gift does not need a letter and
// making her justify that is how a queue stops being used.
app.post("/thank-yous/:id/skip", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const who = actor(req);   // SAFE-4 item 1: who skipped it, so Recent changes offers Undo after the toast
  const r = await run(`UPDATE thank_you_drafts SET ${SKIPPED.STAMP} WHERE id=? AND org_id=? AND sent_at IS NULL`,
    [who.id, who.name, req.params.id, req.user.orgId]);
  if (!r.changes) return res.status(404).json({ error: "Draft not found" });
  res.json({ ok: true });
}));
// NUMBERS-11 item 1: Skip's Undo. The draft waits again; a draft already sent stays as it is.
app.post("/thank-yous/:id/unskip", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  // FIX-73 item 1: one gift, one thank-you. While another draft covers one of its gifts, this one stays set aside.
  const [covered] = await query(`SELECT o.id, o.sent_at FROM thank_you_drafts t JOIN thank_you_drafts o ON o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.id <> t.id AND o.skipped_at IS NULL
      AND (o.gift_id || COALESCE(o.also_gift_ids, ARRAY[]::text[])) && (t.gift_id || COALESCE(t.also_gift_ids, ARRAY[]::text[]))
    WHERE t.id=? AND t.org_id=? AND t.skipped_at IS NOT NULL LIMIT 1`, [req.params.id, req.user.orgId]);
  if (covered) return res.status(409).json({ error: "already_covered", sentence: covered.sent_at ? "Another thank-you for this gift has already been sent, so this one stays set aside." : "Another thank-you in the list already covers this gift, so this one stays set aside." });
  // SAFE-4 item 1: every skip mark goes (Not sending this also archives), so it is back in every list
  const r = await run("UPDATE thank_you_drafts SET skipped_at=NULL, skipped_by=NULL, skipped_by_name=NULL, archived_at=NULL, archived_by=NULL, archived_by_name=NULL WHERE id=? AND org_id=? AND sent_at IS NULL AND skipped_at IS NOT NULL",
    [req.params.id, req.user.orgId]);
  if (!r.changes) {
    const [d] = await query("SELECT id FROM thank_you_drafts WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
    if (!d) return res.status(404).json({ error: "Draft not found" });
  }
  res.json({ ok: true, sentence: "Back in the thank-you list." });
}));
// NUMBERS-11 item 1: "Mark not thanked" on the gift's row, for good (giftNotThanked.js).
const giftNotThanked = require("./giftNotThanked").makeNotThanked({ query, run, unsend: unsendThankYou });
app.post("/gifts/:id/not-thanked", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await giftNotThanked(req.user.orgId, req.params.id, actor(req), req);   // HONEST-12 item 4: its task comes back too
  if (req.audit && r.status === 200) { req.audit.entity("gift", req.params.id); req.audit.after({ thanked: false, draftsBack: r.body.draftsBack }); }
  res.status(r.status).json(r.body);
}));

app.post("/thank-yous/mark-all-sent", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const TB = require("../../shared/numbers/thankBacklog");
  const open = await query(
    // FIX-63 item 5: Mark all is for the drafts the list shows as ready, never one waiting in the section from before Steward.
    `WITH ${TB.HELD_DRAFTS}
     SELECT t.id, t.opened_at FROM thank_you_drafts t ${TB.OF_DRAFT("t", "g", "d")}
      WHERE t.org_id=? AND ${TB.READY("t", "g", "d", TB.IS_HELD("t", "g"))}`, [orgId, orgId, await require("../../routes/crm").reportHooks.thanksSince(orgId)]);
  if (!open.length) return res.json({ marked: 0 });
  const unopened = open.filter(d => !d.opened_at).length;
  if (unopened) {
    return res.status(409).json({ error: "unopened_drafts", unopened,
      message: `${unopened} draft${unopened === 1 ? " has" : "s have"} not been opened. Marking a letter sent that nobody read is how this queue stops meaning anything.` });
  }
  const org = await orgTz(orgId);
  const today = orgToday(org);                                     // ORG_TZ_SEAM_OK
  const act = actor(req);
  const [meAll] = await query("SELECT name FROM users WHERE id=? AND org_id=?", [req.user.userId, orgId]);
  const actorNameAll = (meAll && meAll.name) || act.name;
  let marked = 0;
  const batchId = newId("tyb");   // SAFE-3 item 5: the whole Mark all is one batch, undone as one
  const by = { id: act.id, userId: req.user.userId, name: actorNameAll };
  const undo = { method: "POST", path: `/thank-yous/batches/${encodeURIComponent(batchId)}/unsend` };
  const note = () => { if (req.audit && marked) req.audit.summary(TYB.auditWords(marked), { count: marked }); };   // SAFE-3 item 5: "Marked 39 thank-yous sent", one row
  // FIX-209: each thank-you is saved whole, its draft first, so a stop leaves whole ones and two presses share the list.
  try {
    for (const d of open) if (await markSent(orgId, d.id, { by, batchId, today, via: "thank_you_queue_all", ready: true })) marked++;
  } catch (e) {
    if (!marked) throw e;
    console.error("[thank-yous] mark all stopped after %d of %d:", marked, open.length, e.message);
    note();
    return res.status(500).json({ error: "stopped_partway", marked, batchId, undo, sentence: TYB.stoppedSentence(marked) });
  }
  note();
  res.json({ marked, batchId, sentence: TYB.batchSentence(marked), undo });
}));
app = routers.r1;

// The notices waiting to go to families. Steward never sends one: she prints
// or copies it, and marks it sent.
app.get("/tribute-notices", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT t.id, t.gift_id, t.tribute_type, t.honouree_name, t.notify_name, t.notify_email, t.notify_address, t.body, t.status, t.created_at,
            d.id AS donor_id, d.name AS donor_name
       FROM tribute_notices t JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
      WHERE t.org_id=? AND t.status='waiting' AND d.deleted_at IS NULL ORDER BY t.created_at DESC LIMIT 200`, [req.user.orgId]);
  res.json({ notices: rows });
}));
app.post("/tribute-notices/:id/sent", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { changes } = await run("UPDATE tribute_notices SET status='sent', sent_at=NOW(), sent_by=?, sent_by_name=? WHERE id=? AND org_id=? AND status='waiting'",
    [actor(req).id, actor(req).name, req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));
app.post("/tribute-notices/:id/skip", requireAuth, wrap(async (req, res) => {
  const { changes } = await run("UPDATE tribute_notices SET status='skipped' WHERE id=? AND org_id=? AND status='waiting'", [req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));

// LETTERS-1: the letter batch and its PDF live in server/receipts/ (letterSet.js,
// letterPdf.js), shared with the letters for an event or a campaign.
const { ackOrg, ackTemplate, letterChoices, ackLetterSet } = require("../receipts/letterSet").makeLetterSet({ query, ACK_READY, donorFacingOrgName });
const { renderLettersPdf } = require("../receipts/letterPdf");
const LETTER = require("../receipts/letterDoc");

function renderLabelsPdf(addresses) {
  const PDFDocument = require("../shared/pdfDoc");
  const doc = new PDFDocument({ size: "LETTER", margin: 0, autoFirstPage: false });
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    let page = -1;
    addresses.forEach((lines, i) => {
      const o = ACK.labelOrigin(i);
      if (o.page !== page) { doc.addPage(); page = o.page; }
      doc.font("Helvetica").fontSize(10).fillColor("#0f1a12")
        .text(lines.join("\n"), o.x + 12, o.y + 10, { width: ACK.LABELS_5160.w - 24, height: ACK.LABELS_5160.h - 14, lineGap: 0, ellipsis: true });
    });
    doc.end();
  });
}

// ── ACKNOWLEDGMENT ROUTES ──────────────────────────────────────────────────
app.get("/acknowledgments/templates", requireAuth, wrap(async (req, res) => {
  await ACK_READY;
  res.json({
    ...(await letterChoices(req.user.orgId)),
    mergeFields: ACK.ACK_MERGE_FIELDS,
  });
}));

// FIX-238: one usual letter for an organization, whoever presses at the same moment: making, choosing and deleting
// a letter take turns, and each is one statement.
const oneUsual = (orgId, fn) => require("../db/query").withAdvisoryLock(`usual-letter:${orgId}`, fn, { giveUpMs: 30000 });

app.post("/acknowledgments/templates", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await ACK_READY;
  const name = String(req.body?.name || "").trim().slice(0, 120);
  // LETTERS-1: a letter uploaded from Word keeps its layout; its words (the
  // fields the check reads) are the layout's own, never what the browser says.
  const word = LETTER.fromRequest(req.body);
  if (word.error) return res.status(400).json({ error: word.error });
  const body = word.layout ? word.body : String(req.body?.body || "");
  if (!name) return res.status(400).json({ error: "Give the letter a name." });
  const wait = word.layout ? "" : LETTER.chooseFirst(LETTER.leftIn(body));   // FIX-277; fromRequest asks it of a Word letter
  if (wait) return res.status(400).json({ error: wait });
  const v = ACK.validateTemplate(body);
  if (!v.ok) return res.status(400).json({ error: v.errors.join(" ") });
  const id = newId("alt");
  const makeDefault = req.body?.isDefault === true;
  await oneUsual(req.user.orgId, () => run(`${makeDefault ? "WITH cleared AS (UPDATE ack_letter_templates SET is_default=false WHERE org_id=? AND is_default)\n     " : ""}INSERT INTO ack_letter_templates (id,org_id,name,body,is_default,created_by,created_by_name,layout,source_name,not_carried) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [...(makeDefault ? [req.user.orgId] : []), id, req.user.orgId, name, body, makeDefault, actor(req).id, actor(req).name,
     word.layout ? JSON.stringify(word.layout) : null, word.sourceName, word.notCarried ? JSON.stringify(word.notCarried) : null]));
  res.status(201).json({ id });
}));

app.put("/acknowledgments/templates/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await ACK_READY;
  const [t] = await query("SELECT id, body, (layout IS NOT NULL) AS from_word FROM ack_letter_templates WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const usual = req.body?.isDefault === true;
  // FIX-238: "Make it the usual letter" sends only that, so a page open since before a change can't put old words back.
  const words = !(usual && req.body.name === undefined && req.body.body === undefined);
  const name = String(req.body?.name || "").trim().slice(0, 120);
  // LETTERS-1: a Word letter's words are its layout's; renaming it or making
  // it the default keeps them. To change the words she uploads it again.
  const body = t.from_word ? t.body : String(req.body?.body || "");
  if (words) {
    const v = ACK.validateTemplate(body);
    if (!name) return res.status(400).json({ error: "Give the letter a name." });
    const wait = t.from_word ? "" : LETTER.chooseFirst(LETTER.leftIn(body));   // FIX-277: renaming a Word letter changes no word of it
    if (wait) return res.status(400).json({ error: wait });
    if (!v.ok) return res.status(400).json({ error: v.errors.join(" ") });
  }
  const orgId = req.user.orgId, set = words ? "name=?, body=?, " : "", said = words ? [name, body] : [];
  const { changes } = await oneUsual(orgId, async () => {
    if (!usual) return run(`UPDATE ack_letter_templates SET ${set}updated_at=NOW() WHERE id=? AND org_id=?`, [...said, t.id, orgId]);
    // Clears the rest only if this one is still there, so a letter deleted meanwhile never leaves them with none.
    return run(`WITH it AS (SELECT id FROM ack_letter_templates WHERE id=? AND org_id=?),
                     cleared AS (UPDATE ack_letter_templates SET is_default=false WHERE org_id=? AND is_default AND id<>? AND EXISTS (SELECT 1 FROM it))
                UPDATE ack_letter_templates SET ${set}is_default=true, updated_at=NOW() WHERE id IN (SELECT id FROM it)`, [t.id, orgId, orgId, t.id, ...said]);
  });
  if (!changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));

app.delete("/acknowledgments/templates/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [gone] = await oneUsual(orgId, () => query("DELETE FROM ack_letter_templates WHERE id=? AND org_id=? RETURNING is_default", [req.params.id, orgId]));
  if (!gone) return res.status(404).json({ error: "Not found" });
  const now = await ackTemplate(orgId, null);
  res.json({ ok: true, wasUsual: gone.is_default === true, usual: { id: now.id, name: now.name, builtIn: !!now.builtIn } });
}));

// The backlog: gifts nobody has thanked, older than the org's own N days.
app.get("/acknowledgments/backlog", requireAuth, wrap(async (req, res) => {
  await ACK_READY;
  const orgId = req.user.orgId;
  const org = await ackOrg(orgId);
  const days = Number.isInteger(org?.ack_backlog_days) && org.ack_backlog_days >= 0 ? org.ack_backlog_days : ACK.DEFAULT_ACK_BACKLOG_DAYS;
  const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
  const cutoff = orgTime.addDays(today, -days);
  // NUMBERS-9 item 6: the backlog is the waiting-to-be-thanked gifts (shared/numbers/thankBacklog.js
  // WAITING, from the day she started with Steward; it was its own 730 days) older than her N days.
  const TB = require("../../shared/numbers/thankBacklog");
  const since = await require("../../routes/crm").reportHooks.thanksSince(orgId);
  const { rows, older } = await TB.waitingOlderThan(query, orgId, since, cutoff);
  const all = await TB.backlog(query, orgId, since);
  const sinceWords = orgTime.formatCivil(since);
  res.json({
    days, cutoff, since, waiting: { n: all.n, cents: all.cents, drafted: all.drafted, ready: all.ready, before: all.before }, beforeSentence: TB.beforeWords(all), older,   // ATLAS-17: `ready` is the drafts listed (READY), `drafted` the gifts in them
    // The one sentence under the count, per BUILD-97 Part 2, and how it differs from Home's count.
    sentence: `${older.toLocaleString("en-US")} of the ${all.n.toLocaleString("en-US")} ${all.n === 1 ? "gift" : "gifts"} waiting to be thanked since ${sinceWords} arrived more than ${days === 1 ? "a day" : days + " days"} ago. An administrator can change the number of days here.`,
    definition: TB.SENTENCE,
    gifts: rows.map(r => ({ id: r.id, amount: Number(r.amount), date: r.date, donorId: r.donor_id, name: r.name, fund: r.fund,
      hasAddress: !!ACK.addressLines(r), deceased: !!r.deceased, doNotContact: r.do_not_contact === true, doNotMail: r.do_not_mail === true })),
  });
}));

app.put("/acknowledgments/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const n = Number(req.body?.backlogDays);
  if (!Number.isInteger(n) || n < 0 || n > 365) return res.status(400).json({ error: "backlogDays is a whole number of days, 0 to 365." });
  await run("UPDATE orgs SET ack_backlog_days=? WHERE id=?", [n, req.user.orgId]);
  res.json({ backlogDays: n });
}));

// What the batch WOULD print, and who it would leave out and why. Read-only.
app.post("/acknowledgments/letters/preview", requireAuth, wrap(async (req, res) => {
  const set = await ackLetterSet(req.user.orgId, req.body?.giftIds, req.body?.templateId || null, { userId: req.user.userId });
  if (set.error) return res.status(400).json({ error: set.error });
  if (set.notFound === true) return res.status(404).json({ error: "Template not found" });
  res.json({ template: set.template, letters: set.letters.map(l => ({ donorId: l.donorId, name: l.name, address: l.address, text: l.text, giftIds: l.giftIds, total: l.totalCents / 100 })),
             skipped: set.skipped, giftsNotFound: set.notFound });
}));

// The PDF. One page per donor. A POST, because it carries a selection — and a
// print changes nothing: marking the letters sent is its own request.
app.post("/acknowledgments/letters/pdf", requireAuth, wrap(async (req, res) => {
  const today = orgToday(await orgTz(req.user.orgId));           // ORG_TZ_SEAM_OK
  const set = await ackLetterSet(req.user.orgId, req.body?.giftIds, req.body?.templateId || null, { userId: req.user.userId, today });
  if (set.error) return res.status(400).json({ error: set.error });
  if (set.notFound === true) return res.status(404).json({ error: "Template not found" });
  if (!set.letters.length) return res.status(409).json({ error: "no_letters", skipped: set.skipped,
    message: "None of these gifts can be printed yet. The reason is beside each name." });
  if (await require("../auth/exportGuard").largeExportRefused(req, res, set.letters.length)) return;   // SECURE-2 item 8
  const pdf = await renderLettersPdf(set.org, set.letters, { dateLine: ACK.formatLetterDate(today), signature: set.signer.image });
  res.setHeader("Content-Type", "application/pdf");
  if (req.audit) { req.audit.rows(set.letters.length); req.audit.label(set.template.name); }   // SECURE-2 item 8: one letter per person; FIX-238: and which letter
  res.setHeader("Content-Disposition", `attachment; filename="thank-you-letters-${today}.pdf"`);
  res.setHeader("X-Letters-Printed", String(set.letters.length));
  res.setHeader("X-Letters-Skipped", String(set.skipped.length));
  res.setHeader("Access-Control-Expose-Headers", "X-Letters-Printed, X-Letters-Skipped");
  res.end(pdf);
}));

// Who has no label and why, said beside the file: the first few by name, so the sentence stays a sentence.
const leftOffLabels = skipped => (!skipped.length ? "" : `Left out: ${skipped.slice(0, 5).map(s => `${s.name} (${s.why})`).join("; ")}${skipped.length > 5 ? `; and ${skipped.length - 5} more` : ""}.`);
// Mailing labels, Avery 5160: one per donor, never one per gift.
app.post("/acknowledgments/labels/pdf", requireAuth, wrap(async (req, res) => {
  await ACK_READY;
  const set = await ackLetterSet(req.user.orgId, req.body?.giftIds, null, { addressesOnly: true });
  if (set.error) return res.status(400).json({ error: set.error });
  const addresses = set.letters.map(l => l.address);
  if (!addresses.length) return res.status(409).json({ error: "no_addresses", skipped: set.skipped,
    message: `No labels were made. ${leftOffLabels(set.skipped)}` });
  if (await require("../auth/exportGuard").largeExportRefused(req, res, addresses.length)) return;   // SECURE-2 item 8
  const pdf = await renderLabelsPdf(addresses);
  res.setHeader("Content-Type", "application/pdf");
  if (req.audit) req.audit.rows(addresses.length);   // SECURE-2 item 8
  res.setHeader("Content-Disposition", `attachment; filename="mailing-labels.pdf"`);
  res.setHeader("X-Labels", String(addresses.length));
  res.setHeader("X-Labels-Left-Out", encodeURIComponent(leftOffLabels(set.skipped)));   // FIX-312: who has no label, and why
  res.setHeader("Access-Control-Expose-Headers", "X-Labels, X-Labels-Left-Out");
  res.end(pdf);
}));

// Who thanked them, when, and how. Idempotent: a gift already marked keeps its
// first stamp, because "who thanked them first" is the fact worth keeping.
app.post("/acknowledgments/mark", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await ACK_READY;
  const ids = [...new Set((Array.isArray(req.body?.giftIds) ? req.body.giftIds : []).map(String))].slice(0, 1000);
  const via = String(req.body?.via || "");
  if (!ids.length) return res.status(400).json({ error: "Choose the gifts that were thanked." });
  if (!ACK.ACK_VIA.includes(via)) return res.status(400).json({ error: `How were they thanked? One of: ${ACK.ACK_VIA.join(", ")}.` });
  // "Who thanked them" is read by a person, so it is their NAME — actor()'s
  // name is the login email, which is an audit stamp, not a signature.
  const [u] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
  const who = u?.name || actor(req).name;
  const rows = await GSIG.thanked(req.user.orgId, ids, { id: actor(req).id, name: who }, () => query(
    `UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=COALESCE(acknowledgement_sent_at, NOW()), thanked_at=COALESCE(thanked_at, NOW()),
                      acknowledged_by=COALESCE(acknowledged_by, ?), acknowledged_by_name=COALESCE(acknowledged_by_name, ?),
                      acknowledged_via=COALESCE(acknowledged_via, ?)
      WHERE org_id=? AND id = ANY(?) RETURNING id`, [actor(req).id, who, via, req.user.orgId, ids]), { drafts: true });
  // The drafted thank-you (88b) for these gifts is done too; leaving it in the
  // queue would ask her to thank somebody twice. FIX-70: `drafts` above does it, and a draft with a gift still waiting stays for that gift.
  res.json({ marked: rows.length });
}));

// ── Milestone drafts (AI-drafted, staff-reviewed before sending — see
// processSequences()'s 'milestone' branch for why this isn't auto-sent) ────
const ONE = require("../../shared/numbers/oneDraft");   // FIX-70 item 3
app.get("/milestone-drafts", requireAuth, wrap(async (req, res) => {
  const status = req.query.status || "pending_review";
  const rows = await query(
    // TRUTH-2: the person's lifetime is the one rule (shared/numbers/lifetime), never the stored column.
    `SELECT md.*, d.name AS donor_name, d.email AS donor_email, ${require("../../shared/numbers/lifetime").LIFETIME("d")} AS donor_total_giving
     FROM milestone_drafts md
     JOIN donors d ON d.id = md.donor_id AND d.org_id = md.org_id
     WHERE d.erased_at IS NULL AND md.org_id = ? AND md.status = ?${status === "pending_review" ? ` AND d.deleted_at IS NULL AND ${ONE.LISTED("md", "milestone_drafts")}   -- FIX-70: one of each, and none thanking for nothing` : ""}
     ORDER BY md.created_at DESC`,
    [req.user.orgId, status]
  );
  // TRUTH-3: the words are filled from the person's figures today (server/core/draftText.js).
  // FLOWS-7: every link checked and any video claim backed, before she reads it (server/drafts/linkCheck.js).
  // FIX-279: one that was sent keeps the words that went; any other shows no key.
  res.json(status === "pending_review"
    ? await require("../drafts/linkCheck").checkDrafts(req.user.orgId, (await DRAFT_WORDS.renderDrafts(req.user.orgId, rows)).filter(d => !ONE.isOurs(d) || !ONE.emptyWords(d)))
    : status === "sent" ? rows : await DRAFT_WORDS.renderDrafts(req.user.orgId, rows));
}));

const waitingDraft = async req => (await query("SELECT * FROM milestone_drafts WHERE id=? AND org_id=? AND status='pending_review'", [req.params.id, req.user.orgId]))[0];

app.put("/milestone-drafts/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { subject, body, opened } = req.body;   // `opened`: what the editor showed her when she pressed Edit
  if (!subject || !body) return res.status(400).json({ error: "subject and body required" });
  const was = await waitingDraft(req);
  if (!was) return res.status(404).json({ error: "Not found or already sent" });
  const words = await DRAFT_WORDS.editToSave(req.user.orgId, was, { subject: String(subject), body: String(body) }, opened && typeof opened === "object" ? { subject: String(opened.subject || ""), body: String(opened.body || "") } : null);   // FIX-279: her words are hers
  const affected = await run(
    // Saving her own edit is reviewing it: she has just read every word.
    "UPDATE milestone_drafts SET subject=?, body=?, words_rule=?, reviewed_at=NOW(), reviewed_by=?, reviewed_by_name=? WHERE id=? AND org_id=? AND status='pending_review'",
    [words.subject, words.body, WORDS_RULE, actor(req).id, actor(req).name, req.params.id, req.user.orgId]
  );
  if (!affected.changes) return res.status(404).json({ error: "Not found or already sent" });
  const rows = await query("SELECT * FROM milestone_drafts WHERE id=?", [req.params.id]);
  res.json(await DRAFT_WORDS.renderDraft(req.user.orgId, rows[0]));
}));

// EMAIL-1 — START FROM A TEMPLATE. The draft's subject and words become the
// template's, rendered as text with this person's name and last gift in it,
// and the draft remembers the template. It is still a draft: a person reads
// it and presses Send. Undo is /restore with the words it had before.
app.post("/milestone-drafts/:id/from-template", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const d = await waitingDraft(req);
  if (!d) return res.status(404).json({ error: "Not found or already sent" });
  const t = await emailCompose.templateFor(orgId, req.body && req.body.templateId);
  if (!t) return res.status(404).json({ error: "template_not_found", message: "That template is not one of yours." });
  const [donor] = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [d.donor_id, orgId]);
  const words = await emailCompose.templateTextFor(orgId, t, donor || null);
  if (!words.body) return res.status(400).json({ error: "template_empty", message: "That template has no words in it yet." });
  // FIX-279: a subject the template doesn't have stays, as she was reading it. The answer is the filled words; `previous` is what was saved, for Undo.
  await run("UPDATE milestone_drafts SET subject=?, body=?, template_id=?, words_rule=? WHERE id=? AND org_id=? AND status='pending_review'",
    [words.subject || (await DRAFT_WORDS.readToSave(orgId, d)).subject, words.body, t.id, WORDS_RULE, d.id, orgId]);
  const [row] = await query("SELECT * FROM milestone_drafts WHERE id=?", [d.id]);
  res.json({ draft: await DRAFT_WORDS.renderDraft(orgId, row), previous: { subject: d.subject, body: d.body, templateId: d.template_id || null, wordsRule: d.words_rule },
    sentence: `The draft now starts from ${t.name}. Read it before you send it.` });
}));

app.post("/milestone-drafts/:id/restore", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { subject, body, templateId, wordsRule } = req.body || {};
  if (!subject || !body) return res.status(400).json({ error: "subject and body required" });
  const { changes } = await run(
    "UPDATE milestone_drafts SET subject=?, body=?, template_id=?, words_rule=? WHERE id=? AND org_id=? AND status='pending_review'",
    [String(subject), String(body), templateId ? ((await emailCompose.templateFor(req.user.orgId, templateId)) || {}).id || null : null,
     wordsRule === WORDS_RULE ? WORDS_RULE : null, req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found or already sent" });
  const [row] = await query("SELECT * FROM milestone_drafts WHERE id=?", [req.params.id]);
  res.json({ draft: await DRAFT_WORDS.renderDraft(req.user.orgId, row) });
}));

app.post("/milestone-drafts/:id/dismiss", requireAuth, wrap(async (req, res) => {
  const affected = await run(
    "UPDATE milestone_drafts SET status='dismissed' WHERE id=? AND org_id=? AND status='pending_review'",
    [req.params.id, req.user.orgId]
  );
  if (!affected.changes) return res.status(404).json({ error: "Not found or already sent" });
  res.json({ success: true });
}));

app.post("/milestone-drafts/:id/send", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const draft = await waitingDraft(req);
  if (!draft) return res.status(404).json({ error: "Not found or already sent" });
  const r = await sendMilestoneDraft(req, draft);
  if (r.status !== 200) return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code, stale: r.stale, sentence: r.error } : {}) });   // TRUTH-2: a stale figure says which
  res.json({ success: true });
}));

// She read it and the words are right. Not sent: that is still her press.
app.post("/milestone-drafts/:id/reviewed", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const who = actor(req);
  // FIX-279: one an older version saved keeps the words she has just read. An edit saved meanwhile has its mark, and stays.
  const was = await waitingDraft(req);
  if (was && !was.words_rule) {
    const words = await DRAFT_WORDS.readToSave(req.user.orgId, was);
    await run("UPDATE milestone_drafts SET subject=?, body=?, words_rule=? WHERE id=? AND org_id=? AND status='pending_review' AND words_rule IS NULL", [words.subject, words.body, WORDS_RULE, was.id, req.user.orgId]);
  }
  const { changes } = await run(
    "UPDATE milestone_drafts SET reviewed_at=NOW(), reviewed_by=?, reviewed_by_name=? WHERE id=? AND org_id=? AND status='pending_review'",
    [who.id, who.name, req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found or already sent" });
  res.json({ success: true });
}));

// "Send all reviewed": SENDS-2 moved it to a send plan (kind "milestone_reviewed",
// server/outreach/draftPlans.js), so she sees every name before anything goes.
// This door stays for an old tab or a saved link, and sends nothing.
app.post("/milestone-drafts/send-reviewed", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.status(409).json(require("../mail/sendPlan").PLAN_REQUIRED);
}));
}

module.exports = { routers, mount };
