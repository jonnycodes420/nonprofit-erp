// server/shared/milestoneDrafts.js — sending a milestone draft, the one draft sender.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it before the route modules, and what its mount()
// returns is on ctx for every module mounted after it.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const SEND_GATE = require("../mail/sendGate");   // SEND-GATE-1: a staff click is the confirm for one message
const { newId } = require("./newId");   // IDS-1: every new row id is prefix + 20 hex
const FIGURE_CHECK = require("../drafts/figureCheck");   // TRUTH-2
const ONE = require("../../shared/numbers/oneDraft");   // FIX-70 item 3
const DRAFT_RENDERER = require("../core/draftText");   // TRUTH-3: every send re-renders
const HELD = require("./heldGiftAsk");   // FIX-169: who this is written to, now
const DRAFT_ASKS = require("./draftAsks");   // FIX-159: Steward's own draft that asks, for somebody marked do not ask
const SURVEY = require("../outreach/surveyAsks");   // FIX-311: a survey asks each person once
const ONCE = require("../core/oneSend");   // FIX-308: one press, one email
const WNS = require("../core/whyNotSent");   // FIX-190: "it may have gone" in the words every send uses

// FIX-308: which email a draft is. A task's Send writes its words down as a new draft each time, so it is named by the task.
// FIX-311: a survey asks a person once, so two drafts of it for one person are one email, whichever is pressed.
function aboutOf(draft) {
  if (SURVEY.surveyOf(draft)) return `${draft.milestone_key}:${draft.donor_id}`;
  const m = /^task-(thanks|email):(.+):\d+$/.exec(String(draft.milestone_key || ""));
  return m ? `task:${m[2]}:${m[1]}` : `draft:${draft.id}`;
}
// Every draft that task's Send wrote for this same email starts like this. Null for a draft that isn't a task's.
const familyOf = draft => (/^task-(?:thanks|email):.+:(?=\d+$)/.exec(String(draft.milestone_key || "")) || [null])[0];

function mount(ctx) {
const {
  actor, donorMailDecision, donorSendOpts, escapeHtml, mailPolicy, orgToday, orgTz, query, resend, run,
  unsubscribeEmailFooterHtml, uuid,
} = ctx;

// One send of one draft, by the person who pressed the button. Used by the
// single "Send" and by "Send all reviewed", so the two cannot drift apart.
// FIX-12 Part 2: workflow recipes' emails arrive here as drafts too.
async function sendMilestoneDraft(req, stored, opts = {}) {
  // FIX-169: the person first. In the Trash, or nobody found: refused, and the draft stays as it is. Merged since: the kept person.
  const who = await HELD.heldWho(query, req.user.orgId, stored.donor_id);
  if (!who.person) return { status: 409, error: who.sentence, code: who.reason };
  // TRUTH-3, FIX-279: what is sent is the draft as the list shows it now, whoever wrote it (core/draftText.js), for the person it
  // goes to: their gifts moved with them if they were merged since.
  const [draft] = await DRAFT_RENDERER.readDrafts(req.user.orgId, [{ ...stored, donor_id: who.person.id }]);
  const [one] = await query(`SELECT ${ONE.LISTED("md", "milestone_drafts")} AS listed, ${SURVEY.SENT_BEFORE("md", "milestone_drafts")} AS survey_sent FROM milestone_drafts md WHERE md.id = ? AND md.org_id = ?`, [draft.id, req.user.orgId]);
  const nothing = ONE.refusalOf(draft, one && one.listed);   // FIX-70: "$0", "0 hours", or an older letter at another number
  if (nothing) return { status: 409, error: nothing, code: "stale_figure" };
  const paid = (await require("../core/itemPaid").notSent(req.user.orgId, [draft])).get(draft.id);   // FIX-231: it asks for a payment that came
  if (paid) return { status: 409, error: paid, code: "already_paid" };
  const donorRows = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [who.person.id, req.user.orgId]);
  const donor = donorRows[0];
  if (!donor || !donor.email) return { status: 400, error: "Donor has no email on file" };

  // PARITY-3 — a volunteer's shift reminder is transactional (FIX-14), so it is
  // asked as one: a marketing opt-out does not stop the reminder for a shift
  // they signed up for. Everything else here is asked as a milestone.
  // FIX-20 Part 5: an auction winner's pay link is service mail about a bid
  // they made, so it is asked as transactional too. A bounce or a complaint
  // still refuses it, and the auction screen offers its Copy link instead.
  const kind = DRAFT_RENDERER.kindOf(draft);
  const survey = (await SURVEY.notSent(req.user.orgId, [{ ...draft, donor_email: donor.email, survey_sent: !!one && one.survey_sent }])).get(draft.id);   // FIX-311: closed, answered, or sent already
  if (survey) return { status: 409, error: survey.sentence, code: survey.code };
  // TRUTH-2: a draft Steward wrote (a milestone thank-you, a check-in, a
  // recipe's words) is checked again at the press of Send: its words were made
  // days ago, and a gift since then makes "your giving has now reached $3,200"
  // wrong. A money figure that is not one of the person's amounts as they
  // stand now refuses the send, with the reason. Words she typed (a task's
  // email, a video thank-you, a reminder) are hers and are not re-checked.
  if (!draft.source || String(draft.source).startsWith("workflow:")) {
    const stale = await FIGURE_CHECK.staleFigures(req.user.orgId, draft);
    if (stale.length) return { status: 409, error: `This draft states ${stale.join(", ")}, which is not what ${donor.name || "this person"} has given as of today. Edit the figure before you send it.`, code: "stale_figure", stale };
  }
  const decision = await donorMailDecision(kind, donor.email, req.user.orgId, { donorId: donor.id });
  if (!decision.send) return { status: 400, error: `Cannot send: ${decision.reason === "deceased" ? "this donor is marked deceased" : decision.reason === "do_not_contact" ? "this donor is marked do-not-contact" : (mailPolicy.REASON_SENTENCE[decision.reason] || `this donor is suppressed (${String(decision.reason).replace(/_/g, " ")})`)}` };
  // FIX-159: read as it would go out. An email a person wrote (a task's, a video thank-you) is theirs and isn't read.
  const asks = (await DRAFT_ASKS.queueRefusals(query, req.user.orgId, [{ ...draft, donor_name: donor.name }])).get(draft.id);
  if (asks) return { status: 409, error: asks.sentence, code: "do_not_ask" };

  // Marked sent once, with one line on the timeline, whoever finds that it went. The drafts earlier presses of the same task left
  // behind go in the same write: this email took their place.
  const family = familyOf(stored);
  // FIX-279: the draft keeps the words that went, so "Emails sent" never fills them again. `body` null: nobody can say what they were by now, so it stays as stored, and an amount kept as a key reads …
  async function wentOut(row, by, { at = null, subject = draft.subject, body = draft.body } = {}) {
    const marked = await query(
      `WITH went AS (UPDATE milestone_drafts SET status='sent', sent_at=COALESCE(?::timestamptz, NOW()), subject=?, body=COALESCE(?, regexp_replace(body, '[{][{][^}]*[}][}]', '…', 'g')), reviewed_by=?, reviewed_by_name=COALESCE(reviewed_by_name, ?)
                      WHERE id=? AND org_id=? AND status <> 'sent' RETURNING id, created_at),
            gone AS (DELETE FROM milestone_drafts o USING went WHERE o.org_id=? AND starts_with(o.milestone_key, ?) AND o.status='pending_review' AND o.id <> went.id AND o.created_at <= went.created_at)
       SELECT id FROM went`, [at, subject, body, by.id, by.name, row.id, req.user.orgId, req.user.orgId, family]);
    if (!marked.length) return null;
    const intId = newId("i");
    await run(
      "INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata) VALUES (?, ?, ?, 'email', ?, ?, ?, ?, ?)",
      [intId, req.user.orgId, donor.id, `${draft.source ? "Email" : "Milestone email"}: ${subject}`, orgToday(await orgTz(req.user.orgId), at || undefined), by.id, by.name,   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
       opts.taskId ? JSON.stringify({ via: "task_email", taskId: opts.taskId, touch: "email" }) : null]
    ).catch(() => {});
    return intId;
  }

  if (process.env.RESEND_API_KEY) {
    // PARITY-2 Part 4: a link in a draft (a winner's pay link, an auction
    // page, a video thank-you) is a link in the email, not text to retype.
    // Only http(s) links, matched AFTER escaping, so nothing typed can open a tag.
    const bodyHtml = `<p>${escapeHtml(draft.body).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}">${u}</a>`)
      .replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br>")}</p>`
      + await unsubscribeEmailFooterHtml(donor.email, req.user.orgId, "sequence");
    // A draft a task left waiting: if the last yes for that email went after it was written, that email is the one that went.
    const left = family ? await query("SELECT id, created_at FROM milestone_drafts WHERE org_id=? AND starts_with(milestone_key, ?) AND status='pending_review' AND id <> ? ORDER BY created_at, id", [req.user.orgId, family, draft.id]) : [];
    const waiting = [...left, stored].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    let confirm;
    try {
      // SEND-GATE-1: a person pressed Send on this draft. That press is the
      // confirm for this one message, so it goes whatever the person's
      // automatic-email switch says (Donor mail must still be on).
      confirm = await SEND_GATE.recordStaffConfirm({ orgId: req.user.orgId, to: donor.email, what: draft.subject, by: actor(req), about: aboutOf(draft), since: waiting[0].created_at });
    } catch (e) {
      if (!ONCE.isOnce(e)) return { status: 502, error: `Send failed: ${e.message}` };
      // It went, and Steward stopped before it was marked. Marked now, as the person who sent it, so it leaves the list.
      if (e.code === "already_sent") await wentOut(waiting.filter(d => new Date(d.created_at) <= new Date(e.last.created_at)).pop() || waiting[0],
        { id: e.last.created_by, name: e.last.created_by_name }, { at: e.last.outcome_at, subject: e.last.what || draft.subject, body: null });
      return { status: e.status, error: e.sentence, code: e.code };
    }
    try {
      const { error: sendErr } = await resend.emails.send({
        ...(await donorSendOpts(req.user.orgId, donor.email, "sequence")),
        to: donor.email, subject: draft.subject, html: bodyHtml, _stewardConfirm: confirm, _stewardDonorId: donor.id,
      });
      if (sendErr && sendErr.left) return { status: 409, error: require("./emailLeft").stillHas(sendErr.left), code: "unfilled" };   // FIX-277: the gate refused it, and kept its line on Going out
      if (sendErr) return { status: 502, error: WNS.mayHaveGone(sendErr) ? WNS.notSentSentence("The email", { error: sendErr }) : `Send failed: ${sendErr.message}` };   // FIX-190
    } catch (e) {
      return { status: 502, error: WNS.mayHaveGone(e) ? WNS.notSentSentence("The email", { error: e }) : `Send failed: ${e.message}` };
    } finally { await SEND_GATE.letGo(confirm); }
  }

  return { status: 200, interactionId: await wentOut(stored, actor(req)) };
}

// PARITY-3 — the volunteer routes send their drafts through this one function.
if (typeof ctx.registerDraftSender === "function") ctx.registerDraftSender(sendMilestoneDraft);
return { sendMilestoneDraft };
}

module.exports = { mount, aboutOf };
