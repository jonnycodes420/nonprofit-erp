// server/receipts/statementSend.js · YEAREND-1. A STATEMENT GOES OUT ON A CLICK, TO THE PERSON SHE SAW, ONCE.
//
//   emailOne()    one statement, one click ("Email it" on the profile). Again is allowed: she pressed it again.
//   the plan      "Email" on a run: a send plan (server/mail/sendPlan.js, kind "year_end", ids = [the run]). It lists
//                 every name and address first, and who won't get an email and why. Her Send hands that exact list to a
//                 job, because a few hundred emails with PDFs don't fit in one request; each is sent under her plan.
//
// Once each: a statement is claimed for the plan (receipts.send_claim) before it is handed to the mailer, so neither a
// second press, a second plan nor a restarted job can email it twice. If Steward stopped between the two, the statement
// is named as "may have gone", and never sent again by itself. Read again just before each one goes: the fields it
// needs, whether the person was erased, whether a newer statement took its place, and whether the gifts changed.
"use strict";
const JQ = require("../jobs/jobQueue");
const SEND_PLAN = require("../mail/sendPlan");
const CONFIRM_SCOPE = require("../mail/confirmScope");
const PLAN = require("./statementPlan");
const { contextFor, judge, earlierGone, stillHave } = require("./statementOutOfDate");   // FIX-202: right, line by line
const { FACTS, RUN_STANDING } = require("./statementFacts");   // FIX-70: each paper's few facts, read once
const { paperFieldsMissing, paperBlockSentence } = require("../../shared/receiptsReady.js");   // YEAREND-2: what the paper itself lacks

const { movedSince } = require("../donors/addressMark");
const PACE_MS = () => Math.max(0, Number(process.env.YEAR_END_SEND_PACE_MS ?? 150));
const MAX = 20000;
const STALE = "This statement is out of date. Make it again, then send it.";
const GONE = "Steward stopped while this one was being sent, so it may have gone. Ask them, or email it from their profile.";
// FIX-190: the email service was asked and never confirmed it. The claim stays, marked, so no plan sends it again.
const UNSURE = "The email service didn't confirm it, so it may have gone. Ask them, or email it from their profile.";
const MARK = "unsure:", unsureClaim = c => String(c || "").startsWith(MARK), planOf = c => String(c || "").replace(MARK, "");

// Why an address can't be mailed, in her words. Anything not listed says the plain thing.
const WHY = {
  no_email: "No email on file. Print theirs.",
  deceased: "Marked deceased, so nothing is emailed. Print it for the family.",
  blocked_address: "This address is on Steward's never-email list.",
  sample_donor: "A sample person, who is never emailed.",
  complained: "They marked an earlier email as spam, so nothing more is emailed. Print theirs.",
  bounced: "Mail to this address has bounced. Print theirs, or fix the address.",
};
// FIX-183: why its paper is held, after why it can't be emailed. Both are said.
const HELD = { returned: ["mail to their address came back", "Find the new address, or print theirs and hand it over."],
  moved: ["their address has changed since this was made", "Make the statements again, then print theirs."] };
const withHeld = (why, key) => { const [what, step] = HELD[key]; return why === WHY.no_email ? `No email, and ${what}. ${step}` : `${why.replace(/ Print theirs(?:, or fix the address)?\.$/, "")} Also, ${what}. ${step}`; };
const whyOf = (reason, email) => WHY[reason] || (/^org|emails|demo|not_onboarded|archived/.test(String(reason || ""))
  ? "Donor email is off for your organization (Settings, Email), so nothing is emailed." : `${email} can't be emailed from here (${String(reason || "refused").replace(/_/g, " ")}).`);

function mount({ query, run, actor, issuer, donorMailDecision, donorMailDecisions, sendReceiptEmail, refusal }) {
  const day = d => require("../../shared/numbers/orgTime").formatCivil(d);
  const fileOf = r => `${r.tax_year}-${r.type === "household_year_end" ? "household-" : ""}giving-statement.pdf`;
  const snap = r => (typeof r.snapshot === "string" ? JSON.parse(r.snapshot || "{}") : r.snapshot || {});

  // Who one statement is emailed to: its person, or for a household the primary member, else the first member with an address.
  async function recipientOf(r) {
    const s = snap(r);
    if (r.type !== "household_year_end") {
      const [d] = await query("SELECT * FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL", [r.donor_id, r.org_id]);
      return d && !d.erased_at ? d : null;
    }
    const ids = s.memberIds || [r.donor_id];
    const all = await query("SELECT * FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [r.org_id, ids]);
    if (all.some(d => d.erased_at)) return null;
    return all.filter(d => !d.deleted_at && d.deceased !== true).sort((a, b) => !!PLAN.emailOf(b) - !!PLAN.emailOf(a) || (b.id === r.donor_id) - (a.id === r.donor_id) || ids.indexOf(a.id) - ids.indexOf(b.id))[0] || null;
  }

  // The reasons one statement can't be emailed now, or null. `d` is who it goes to.
  async function stopped(org, r, d) {
    if (r.voided_at) return "A newer statement took its place.";
    if (!d) return "The person it is for is no longer on file.";
    if (!r.pdf_data) return "Its PDF is no longer on file.";
    const s = snap(r), today = await issuer.today(org.id), bare = paperFieldsMissing(s);
    if (bare.length) return paperBlockSentence(bare);
    if (s.holdUntil && s.holdUntil > today) return `It has a gift dated ${day(s.holdUntil)}, so it can go out from that day.`;
    if (!PLAN.emailOf(d)) return WHY.no_email;
    return null;
  }

  async function deliver(org, r, d, by, what, trying = () => {}) {
    const decision = await donorMailDecision("year_end", d.email, org.id, { donorId: d.id });
    if (!decision.send) return { ok: false, why: whyOf(decision.reason, d.email) };
    const confirm = await require("../mail/sendGate").recordStaffConfirm({ orgId: org.id, to: d.email, what, by, about: `receipt:${r.id}` });
    trying();
    const told = {};
    const ok = await sendReceiptEmail(org, d, snap(r), Buffer.from(r.pdf_data, "base64"), fileOf(r), { _stewardConfirm: confirm }, told).finally(() => require("../core/oneSend").letGo(confirm));
    if (told.unsure) {
      await run("UPDATE receipts SET send_claim = ? || COALESCE(send_claim, 'by_hand') WHERE id = ? AND org_id = ? AND sent_at IS NULL AND COALESCE(send_claim, '') NOT LIKE ?", [MARK, r.id, org.id, MARK + "%"]);
      return { ok: false, unsure: true, to: d.email, why: UNSURE };
    }
    if (!ok) return { ok: false, why: "The mail service did not take it. Nothing went; try it again." };
    await run("UPDATE receipts SET sent_to = ?, sent_at = NOW() WHERE id = ? AND org_id = ?", [d.email, r.id, org.id]);
    return { ok: true, to: d.email };
  }

  // FIX-180: does this paper still say what is on file? The list has always asked; "Email it" sent whatever was made.
  async function current(org, r) {
    return judge(r, await contextFor(query, org.id, Number(r.tax_year), [r], { today: await issuer.today(org.id) })).right === true;
  }

  // One statement, one click. { ok, to } or { ok: false, why }.
  async function emailOne(org, receipt, by) {
    const not = await refusal(org);
    if (not) return { ok: false, why: not.body.sentence };
    const [r] = await query("SELECT * FROM receipts WHERE id = ? AND org_id = ?", [receipt.id, org.id]);
    const d = r && await recipientOf(r);
    const no = r ? await stopped(org, r, d) : "That statement is not on file.";
    if (no) return { ok: false, why: no };
    if (!await current(org, r)) return { ok: false, why: STALE };
    return deliver(org, r, d, by, `Year-end statement for ${r.tax_year}`);
  }

  // A run's statements that still stand, with nobody erased on them.
  // FIX-70: `snapshot` here is the paper's facts (statementFacts.js), never the whole paper with its logo.
  const standing = (orgId, runId) => query(`SELECT r.id, r.org_id, r.donor_id, r.household_id, r.type, r.tax_year, r.receipt_number, r.amount, r.deductible_amount,
      r.sent_to, r.sent_at, r.mailed_at, r.send_claim, r.voided_at, r.created_at, ${FACTS("r")} AS snapshot, (r.pdf_data IS NOT NULL) AS has_pdf, i.entry_key, i.change
      FROM ${RUN_STANDING} ORDER BY r.amount DESC, r.receipt_number`, [runId, orgId]);
  // FIX-70: one page of them, and how many there are. `find` is part of a name.
  async function page(orgId, runId, { find = "", limit, offset }) {
    const named = find ? ` AND ${FACTS("r")} ->> 'donorName' ILIKE ?` : "", like = find ? [`%${find.replace(/[\\%_]/g, "\\$&")}%`] : [];
    const from = `FROM ${RUN_STANDING}${named}`;
    const rows = await query(`SELECT r.id, r.donor_id, r.type, r.receipt_number, r.amount, r.deductible_amount, r.sent_at, r.sent_to, r.mailed_at, ${FACTS("r")} ->> 'donorName' AS name, i.change
      ${from} ORDER BY r.amount DESC, r.receipt_number LIMIT ? OFFSET ?`, [runId, orgId, ...like, limit, offset]);
    const [t] = await query(`SELECT COUNT(*)::int AS n ${from}`, [runId, orgId, ...like]);
    return { rows, total: t.n };
  }

  // Why one that isn't right waits, what became of it, and what to do.
  function notRight({ r, j, earlier }, on) {
    const went = r.sent_at ? `It was emailed to ${r.sent_to || "them"} on ${day(on(r.sent_at))}.` : r.mailed_at ? `It was marked as mailed on ${day(on(r.mailed_at))}.` : null;
    if (j.nothingLeft && went) return [...j.why, went, "Tell them not to use it."].join(" ");
    if (j.nothingLeft && earlier) return [...j.why, stillHave(earlier, on)].join(" ");
    const why = j.why || [j.unspelled ? (r.type === "household_year_end" ? "Somebody on it has a name or address with letters Steward can't print yet, so a run leaves it as it is. If it spells one wrong, make the household's again from a member's profile, then send that one."
      : "Their name or address has letters Steward can't print yet, so a run leaves them out. Make theirs again from their profile, then send that one: it prints their email address in place of a name it can't print, and leaves off such an address.")
      : j.hand ? "They're marked deceased now, so a run leaves them out. If the family asks for one, make it from their profile." : "Their gifts are on another statement now: their household's, or their own."];
    return [...why, went, j.whole || (j.right && j.hand) ? null : went ? "Make the statements again to get a corrected one." : "Make the statements again, then send."].filter(Boolean).join(" ");
  }

  // FIX-183: the paper has an address printed on it. Once that is corrected, the paper made before still goes to the old one,
  // so it waits to be made again. Every paper is asked, by what it prints: an import's Undo changes an address and leaves no
  // date behind. Each is looked up by its own id (the LATERAL holds that, as RUN_STANDING does), a part at a time.
  async function movedAway(orgId, who, people) {
    const ask = new Map(who.filter(w => w.same && !w.returned && people.has(w.r.donor_id)).map(w => [w.r.id, people.get(w.r.donor_id)])), ids = [...ask.keys()], moved = new Set();
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await query(`SELECT x.id, r.printed FROM unnest(?::text[]) x(id) CROSS JOIN LATERAL (SELECT org_id, snapshot ->> 'donorAddress' AS printed FROM receipts WHERE id = x.id OFFSET 0) r WHERE r.org_id = ?`, [ids.slice(i, i + 1000), orgId]);
      for (const r of rows) if (movedSince(r.printed, ask.get(r.id))) moved.add(r.id);
    }
    return moved;
  }

  // Every statement in the run, sorted by how it can go out. One read of the year's gifts; one of the people's mail flags.
  // `plan` is the year's plan when the caller has it already. `mail` false leaves out who may be emailed (canEmail, why):
  // the year's one sum asks only what still stands.
  async function channels(org, runRow, { plan = null, mail = true, early = {} } = {}) {
    const rows = await (early.rows || standing(org.id, runRow.id));
    const today = await issuer.today(org.id);
    const now = plan || await PLAN.planYear(query, org.id, runRow.tax_year, { today });
    const who = [], on = await issuer.dayIn(org.id), ctx = await contextFor(query, org.id, Number(runRow.tax_year), rows, { plan: now, today, lines: early.lines });
    for (const r of rows) {
      const e = ctx.want.get(r.entry_key) || null, j = judge(r, ctx);
      // Right, and today's list has these people on another statement, or leaves them out: it waits as it always has.
      const same = !!j.right && !!e;
      who.push({ r, e, same, j, to: e && e.emailTo, name: snap(r).donorName, mailable: !!(e && e.mailable), returned: !!(e && e.returned) });
    }
    if (mail) { const had = await earlierGone(query, org.id, who.filter(w => w.j.nothingLeft && !w.r.sent_at && !w.r.mailed_at).map(w => w.r.id)); for (const w of who) w.earlier = had.get(w.r.id) || null; }
    const decisions = !mail ? new Map() : await donorMailDecisions("year_end", who.filter(w => w.to).map(w => ({ id: w.to.donorId, email: w.to.email })), org.id);
    const moved = mail ? await movedAway(org.id, who, ctx.people) : new Set();
    for (const w of who) {
      const s = snap(w.r), d = w.to && (decisions.get ? decisions.get(w.to.donorId) : decisions[w.to.donorId]);
      w.bad = paperBlockSentence(paperFieldsMissing(s)) || null;
      w.held = s.holdUntil && s.holdUntil > today ? s.holdUntil : null;
      w.why = !w.same && !w.bad ? notRight(w, on)
        : w.r.sent_at ? `Already emailed to ${w.r.sent_to || "them"} on ${day(on(w.r.sent_at))}.`
        : w.bad ? w.bad
        : w.held ? `It has a gift dated ${day(w.held)}, so it can go out from that day.`
        : w.r.send_claim ? (unsureClaim(w.r.send_claim) ? UNSURE : GONE)
        : !w.r.has_pdf ? "Its PDF is no longer on file."
        : !w.to ? (w.mailable || w.returned ? WHY.no_email : "No email and no postal address on file. Print theirs and hand it over, or add one.")
        : !(d && d.send) ? whyOf(d && d.reason, w.to.email) : null;
      w.canEmail = !w.why;
      // Paper: everyone an email can't reach, for whatever reason but "already" or "not yet" or "not right any more".
      w.paperOnly = !w.r.sent_at && w.same && !w.bad && !w.held && !w.r.send_claim && !w.canEmail;
      w.unreachable = w.paperOnly && !w.mailable && !w.returned;
      w.noPrint = w.returned ? "returned" : moved.has(w.r.id) ? "moved" : null;
      if (w.noPrint && w.paperOnly) w.why = withHeld(w.why, w.noPrint);
    }
    return who;
  }

  const runOf = (orgId, id) => query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ?", [String(id || ""), orgId]).then(r => r[0] || null);
  const orgOf = id => query("SELECT * FROM orgs WHERE id = ?", [id]).then(r => r[0]);
  const fp = w => SEND_PLAN.fingerprint(w.r.id, w.to && w.to.email, w.r.amount, w.r.deductible_amount);

  SEND_PLAN.register("year_end", {
    admin: true, max: MAX,
    noun: () => ["statement", "statements"],
    async build(req, ids) {
      const org = await orgOf(req.user.orgId), r = await runOf(org.id, ids[0]);
      const not = await refusal(org);
      if (!r) return { items: [], refused: [{ ref: "run", name: "This run", why: "It is not on file any more." }] };
      if (not) return { items: [], refused: [{ ref: "run", name: "Every statement", why: not.body.sentence }] };
      if (r.status !== "done") return { items: [], refused: [{ ref: "run", name: "Every statement", why: "The statements are still being made. Wait until they are all here." }] };
      const items = [], refused = [];
      for (const w of await channels(org, r)) {
        const s = snap(w.r), line = { ref: w.r.id, donorId: w.to ? w.to.donorId : w.r.donor_id, name: w.name, email: w.to ? w.to.email : null };
        if (w.canEmail) items.push({ ...line, runId: r.id, subject: `${require("./statementEmail").subject(s, org.name)} · #${w.r.receipt_number}`, fp: fp(w) });
        else refused.push({ ...line, why: w.why });
      }
      return { items, refused };
    },
    async changed(req, items) {
      const out = new Map();
      if (!items.length) return out;
      const org = await orgOf(req.user.orgId), r = await runOf(org.id, items[0].runId), not = await refusal(org);
      const now = r && !not ? new Map((await channels(org, r)).map(w => [w.r.id, w])) : new Map();
      for (const i of items) {
        const w = now.get(i.ref);
        if (not) out.set(i.ref, not.body.sentence);
        else if (!w) out.set(i.ref, "this statement was replaced or withdrawn");
        else if (w.why) out.set(i.ref, w.why);
        else if (fp(w) !== i.fp) out.set(i.ref, "the address or the total changed");
      }
      return out;
    },
    // Her Send: the list goes to the job, and the run says how far it is.
    async later(req, plan, items, changed) {
      const go = items.filter(i => !changed.has(i.ref)), skipped = items.filter(i => changed.has(i.ref)).map(i => ({ ref: i.ref, name: i.name, why: changed.get(i.ref) }));
      const runId = items[0].runId;
      if (go.length) {
        await run("UPDATE statement_runs SET send_state = ?::jsonb WHERE id = ? AND org_id = ?",
          [JSON.stringify({ planId: plan.id, status: "sending", total: go.length, done: 0, sent: 0, notSent: [], by: actor(req).name, startedAt: new Date().toISOString() }), runId, req.user.orgId]);
        await JQ.enqueue({ name: "yearEndSend", orgId: req.user.orgId, key: `yearEndSend:${plan.id}`, payload: { orgId: req.user.orgId, runId, planId: plan.id, refs: go.map(i => i.ref), by: { id: actor(req).id, name: actor(req).name } }, priority: 4 });
      }
      return { sent: 0, queued: go.length, skipped, failed: [],
        message: `${go.length.toLocaleString("en-US")} ${go.length === 1 ? "statement is" : "statements are"} going out now.` + (skipped.length ? ` ${skipped.length} skipped because ${skipped.length === 1 ? "it" : "they"} changed after you looked.` : "") };
    },
  });

  JQ.handle("yearEndSend", async payload => {
    const { orgId, runId, planId, refs, by } = payload || {};
    const [plan] = await query("SELECT id FROM send_plans WHERE id = ? AND org_id = ? AND committed_at IS NOT NULL", [planId || "", orgId || ""]);
    if (!plan) return { skipped: true };
    let sent = 0; const notSent = [];
    const save = (status, done) => run("UPDATE statement_runs SET send_state = send_state || ?::jsonb WHERE id = ? AND org_id = ? AND send_state ->> 'planId' = ?",
      [JSON.stringify({ status, done, sent, notSent, ...(status === "sent" ? { finishedAt: new Date().toISOString() } : {}) }), runId, orgId, planId]);
    const org = await orgOf(orgId);
    await CONFIRM_SCOPE.under(planId, async () => {
      for (let i = 0; i < refs.length; i++) {
        const [was] = await query("SELECT id, sent_at, send_claim FROM receipts WHERE id = ? AND org_id = ?", [refs[i], orgId]);
        if (was && planOf(was.send_claim) === planId) { if (was.sent_at) sent++; else notSent.push({ receiptId: refs[i], why: unsureClaim(was.send_claim) ? UNSURE : GONE }); continue; }
        const not = await refusal(await orgOf(orgId));
        const [r] = await query("UPDATE receipts SET send_claim = ? WHERE id = ? AND org_id = ? AND voided_at IS NULL AND sent_at IS NULL AND send_claim IS NULL RETURNING *", [planId, refs[i], orgId]);
        if (!r) { notSent.push({ receiptId: refs[i], why: was && was.sent_at ? "It was already emailed." : was && unsureClaim(was.send_claim) ? UNSURE : "A newer statement took its place." }); continue; }
        let out, handed = false;   // handed to the mailer: from here an error can't be read as "it didn't go"
        try {
          const d = await recipientOf(r), no = (not && not.body.sentence) || await stopped(org, r, d);
          out = no ? { ok: false, why: no } : await deliver(org, r, d, by, `Year-end statement for ${r.tax_year}`, () => { handed = true; });
          if (!out.ok) handed = !!out.unsure;
        } catch (e) {
          console.error(`[year-end] ${planId} ${r.id}:`, e.message);
          // FIX-308: another press has this one. One that may have gone keeps its claim, so no list sends it again.
          if (require("../core/oneSend").isOnce(e)) { handed = e.mayHaveGone; out = { ok: false, why: e.mayHaveGone ? GONE : e.sentence }; }
          else out = { ok: false, why: handed ? GONE : "Steward stopped on an error of its own while making it, before the email service had it. Nothing went; try it again." };
        }
        if (out.ok) sent++;
        else { notSent.push({ receiptId: r.id, why: out.why }); if (!handed) await run("UPDATE receipts SET send_claim = NULL WHERE id = ? AND send_claim = ? AND sent_at IS NULL", [r.id, planId]); }
        if (i % 5 === 4) await save("sending", i + 1);
        if (PACE_MS()) await new Promise(f => setTimeout(f, PACE_MS()));
      }
    });
    await save("sent", refs.length);
    await run("UPDATE send_plans SET result = ? WHERE id = ?", [JSON.stringify({ sent, notSent: notSent.length }), planId]);
    return { sent, notSent: notSent.length };
  }, { timeoutMs: 3 * 60 * 60 * 1000, long: true });

  return { emailOne, channels, standing, page, recipientOf, snap, fileOf };
}

module.exports = { mount };
