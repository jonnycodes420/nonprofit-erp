// server/receipts/statementRuns.js · YEAREND-1. THE YEAR-END STATEMENTS SCREEN'S SERVER.
//
//   GET  /receipts/year-end/ready?year=            what is missing, how many would get one, how many have no email or address
//   GET  /receipts/year-end/out-of-date?year=      every standing statement that is out of date, and why, a page at a time (FIX-202)
//   GET  /receipts/year-end/preview?year&donorId=  one real donor's statement and its email, as they would be. Writes nothing.
//   GET  /receipts/year-end/preview.pdf            the same, as the PDF
//   POST /receipts/year-end-run                    { year, campaign, group, over, includeHours, dryRun } makes the statements
//                                                  (dryRun: says who, makes nothing). MAKING NEVER SENDS. `again: true` is the
//                                                  list's own button: everyone, with volunteer hours as the last run had them.
//   GET  /receipts/year-end/runs?year=             every run, newest first, and the year's one sum (statementLedger.js)
//   GET  /receipts/year-end/runs/:id               the review: count, total, who is left out and why, the books
//   GET  /receipts/year-end/runs/:id/statements    its statements, a page at a time, by name if asked (FIX-70)
//   GET  /receipts/year-end/runs/:id/print.pdf     one file for the printer (?who=paper|all)
//   POST /receipts/year-end/runs/:id/mailed        "I mailed these" (the donor's own page then lists theirs)
// Email is a send plan (kind year_end, statementSend.js). All of it is for an admin.
//
// A run is a job on the queue, one at a time per organization and year. It writes down each statement as it makes it, so a
// run that was stopped goes on from where it was.
"use strict";
const JQ = require("../jobs/jobQueue");
const PLAN = require("./statementPlan");
const YEAR = require("../../shared/numbers/statementYear");
const { add } = YEAR;
const { toCents } = require("../money/cents");
const RECON = require("./statementRecon");

const FACTS = require("./statementFacts");
const OLD = require("./statementOutOfDate");
const ELSEWHERE = require("../../shared/numbers/deductibleElsewhere");
const OS = require("../orgs/orgSummary");
const { peopleById } = require("../core/peopleById");
const { leftOutWords } = require("../../shared/leftOut.js");

const LANES = 4;
// FIX-70 item 1: the year's count and the year's runs are kept once worked out (orgSummary.js), until one of the tables
// they read changes; the after-change step works them out again in the background, so the screen opens on what is stored.
const STORED = { perUser: false, stale: false, reads: ["gifts", "orgs", "donors.people", "households", "receipts", "statement_runs", "statement_run_items"] };
const PAGE = 25, SHOWN = 100, DRY_SHOWN = 200, LEFT_SHOWN = 500;   // a list's page; the rows of a side list sent with the review, the rest by page

function mount(app, { query, run, requireAuth, requireAdmin, checkWriteAccess, wrap, actor, issuer, donorMailDecision, sendReceiptEmail }) {
  const MAIL = () => require("../../routes/email");
  const READY = () => import("../../shared/receiptsReady.js");
  const orgOf = id => query("SELECT * FROM orgs WHERE id = ?", [id]).then(r => r[0]);
  const yearOf = v => { const y = parseInt(v, 10); return y >= 2000 && y <= 2100 ? y : null; };

  // Why nothing can be made or sent now, naming the field, or null. Asked before making, before the list, at her Send and
  // again before each email.
  async function refusal(org) {
    const R = await READY();
    const missing = R.statementFieldsMissing(org);
    if (missing.length) { const s = R.statementBlockSentence(missing); return { status: 409, body: { error: s, code: "statement_fields_missing", missing, sentence: s } }; }
    if (!org.receipts_enabled) { const s = "Tax receipts are not enabled for this org yet. Turn them on in Settings, Tax receipts, then make the statements. Nothing was made and nothing was sent.";
      return { status: 400, body: { error: s, code: "receipts_off", missing: [], sentence: s } }; }
    return null;
  }
  const SEND = require("./statementSend").mount({ query, run, actor, issuer, donorMailDecision, sendReceiptEmail, refusal,
    donorMailDecisions: (...a) => MAIL().donorMailDecisions(...a) });

  const cleanFilter = b => {
    const over = b.over == null || b.over === "" ? 0 : toCents(String(b.over));
    const f = { campaign: b.campaign ? String(b.campaign) : null, group: b.group ? String(b.group) : null, overCents: over > 0 ? over : 0 };
    return f.campaign || f.group || f.overCents ? f : null;
  };
  async function filterWords(orgId, f) {
    if (!f) return "Everyone who gave";
    const bits = [];
    if (f.campaign) { const [c] = await query("SELECT name FROM campaigns WHERE id = ? AND org_id = ?", [f.campaign, orgId]); bits.push(`gave to ${c ? c.name : "a campaign since removed"}`); }
    if (f.group) { const g = await require("../groups/groups").groupById(orgId, f.group); bits.push(`are in the group ${g ? g.name : "since removed"}`); }
    if (f.overCents) bits.push(`gave more than ${RECON.usd(f.overCents)}`);
    return `People who ${bits.join(", ").replace(/, ([^,]*)$/, " and $1")}`;
  }

  const counts = entries => ({
    statements: entries.length, people: add(entries, e => e.people.length), totalCents: add(entries, e => e.totalCents),
    households: entries.filter(e => e.household).length,
    noEmail: entries.filter(e => !e.emailTo).length, noPost: entries.filter(e => !e.mailable && !e.returned).length, neither: entries.filter(e => !e.emailTo && !e.mailable && !e.returned).length,
    mailBack: entries.filter(e => e.returned).length, backNoEmail: entries.filter(e => e.returned && !e.emailTo).length,   // FIX-183
    scheduled: entries.filter(e => e.holdUntil).length, property: entries.filter(e => e.property).length,
  });
  // Who is left out, each with the reason. Someone erased is a count and a sum, never a row.
  // YEAREND-2: the money is the books' (RECON.leftCents), never added up a second time here, and someone erased is said with
  // the reconciliation's own sentence.
  function leftOutRows(left, leftCents, books) {
    const gone = left.filter(x => x.reason === "erased"), line = ((books && books.lines) || []).find(l => l.key === "erased");
    const rows = left.filter(x => x.reason !== "erased").map(x => ({ donorId: x.donorId, name: x.name, cents: leftCents.get(x.donorId) || 0, reason: x.reason, why: PLAN.REASONS[x.reason] }));
    if (gone.length) rows.push({ donorId: null, name: `${gone.length.toLocaleString("en-US")} erased ${gone.length === 1 ? "person" : "people"}`, cents: gone.reduce((n, x) => n + (leftCents.get(x.donorId) || 0), 0), reason: "erased", why: line ? line.sentence : PLAN.REASONS.erased });   // FIX-66: what they gave, from the books' rows
    return rows;
  }

  app.get("/receipts/year-end/ready", requireAuth, requireAdmin, OS.cached("year-end-ready", STORED), wrap(async (req, res) => {
    const org = await orgOf(req.user.orgId), R = await READY(), today = await issuer.today(org.id);
    const year = yearOf(req.query.year) || PLAN.defaultYear(today);
    const lines = OLD.yearLines(query, org.id, year), p = await PLAN.planYear(query, org.id, year, { today });
    const missing = R.statementFieldsMissing(org), c = counts(p.all);
    const [last] = await query("SELECT id, status, total, done, created_at, finished_at FROM statement_runs WHERE org_id = ? AND tax_year = ? ORDER BY created_at DESC LIMIT 1", [org.id, year]);
    // FIX-70: how many of them are built, or being built. "Made" is said only when every one is.
    const B = await FACTS.built(query, org.id, year, p, { today, day: await issuer.dayIn(org.id), lines }), going = !!last && await isGoing(last);
    const making = going ? { id: last.id, done: last.done, total: last.total } : null;
    if (going) res.locals.orgSummaryValidUntil = new Date(Date.now() + 2000).toISOString();   // its job's end is in no table this answer watches
    const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
    res.json({ year, today, inSeason: PLAN.inSeason(today), receiptsOn: !!org.receipts_enabled, missing, signatureMissing: R.signatureMissing(org),
      ready: !missing.length && !!org.receipts_enabled, blockSentence: R.statementBlockSentence(missing), ...c, leftOut: p.leftOut.length,
      lastRun: last ? { id: last.id, status: last.status !== "done" && !going ? "stopped" : last.status, at: last.finished_at || last.created_at } : null,
      built: B.built, gone: B.gone, none: B.none, again: B.again, left: B.left, other: B.other, hand: B.hand, outOfDate: B.old.slice(0, SHOWN).map(oldRow), outOfDateTotal: B.old.length, making, builtSentence: FACTS.builtSentence({ ...c, ...B, making }),
      sentence: !c.statements ? `Nobody has a gift in ${year} to state yet.`
        : `${n(c.statements, "statement", "statements")} for ${year}${c.households ? `, ${n(c.households, "of them for a household together", "of them for households together")}` : ""}. `
          + `${c.noEmail ? `${n(c.noEmail, "has", "have")} no email` : "Every one has an email"}, ${c.noPost ? `${c.mailBack ? "" : "and "}${n(c.noPost, "has", "have")} no postal address` : c.mailBack ? "" : "and every one has a postal address"}${c.neither ? ` (${n(c.neither, "has", "have")} neither)` : ""}${c.mailBack ? `${c.noPost ? ", " : ""}and mail came back from ${n(c.mailBack, "address", "addresses")}` : ""}.` });
  }));

  // FIX-202: the year's statements that are out of date, whichever run is open. /ready carries the first page of them.
  const oldRow = ({ key, ...o }) => o;
  app.get("/receipts/year-end/out-of-date", requireAuth, requireAdmin, OS.cached("year-end-out-of-date", STORED), wrap(async (req, res) => {
    const orgId = req.user.orgId, today = await issuer.today(orgId), year = yearOf(req.query.year) || PLAN.defaultYear(today);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1), size = Math.min(SHOWN, Math.max(1, parseInt(req.query.size, 10) || PAGE));
    const lines = OLD.yearLines(query, orgId, year), all = await OLD.outOfDate(query, orgId, year, await PLAN.planYear(query, orgId, year, { today }), { today, day: await issuer.dayIn(orgId), lines });
    res.json({ year, page, size, total: all.length, rows: all.slice((page - 1) * size, page * size).map(oldRow) });
  }));

  // The preview's entry: what a run would make for this person (their household's, when the run combines them).
  async function previewEntry(orgId, year, donorId, today) {
    const p = await PLAN.planYear(query, orgId, year, { today });
    if (!donorId) return p.all.length ? { entry: p.all[0] } : { reason: "no_gifts", sentence: `Nobody has a gift in ${year} to state yet.` };
    const e = p.all.find(x => x.people.some(y => y.id === donorId));
    // FIX-312: somebody a run leaves on their household's statement sees that one.
    const on = !e && p.leftOutAll.find(x => x.donorId === donorId && x.reason === "on_household"), house = on && await PLAN.planHousehold(query, orgId, on.householdId, year, { today, asked: true });
    if (house && house.entry) return house;
    return e ? { entry: e } : PLAN.planPerson(query, orgId, donorId, year, { today });
  }
  async function preview(req, res) {
    const org = await orgOf(req.user.orgId), today = await issuer.today(org.id), year = yearOf(req.query.year) || PLAN.defaultYear(today);
    const got = await previewEntry(org.id, year, req.query.donorId ? String(req.query.donorId) : null, today);
    if (!got.entry) { res.status(got.reason === "not_found" ? 404 : got.reason === "erased" ? 410 : 409).json({ error: got.sentence, reason: got.reason, sentence: got.sentence }); return null; }
    return { org, year, entry: got.entry, snapshot: await issuer.previewOf(org, got.entry, year, { includeHours: req.query.hours === "1" }) };
  }
  // What staff read after "gave $5,100.00 in 2026": how much is deductible, and (FIX-180) what isn't counted and why.
  function deductibleWords(e) {
    const t = ELSEWHERE.elsewhereTotals(e.lines, l => l.amountCents).map(x => `${RECON.usd(x.cents)} ${ELSEWHERE.CAME[x.kind]}`), list = t.length > 1 ? `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}` : t[0];
    if (e.deductibleCents === e.totalCents) return ", all of it tax-deductible";
    if (e.deductibleCents > e.totalCents) return `. ${RECON.usd(e.deductibleCents)} is tax-deductible: money sent back this year came off an earlier gift that wasn't counted`;
    if (!t.length) return `, ${RECON.usd(e.deductibleCents)} of it tax-deductible`;
    return e.deductibleCents > 0 ? `, ${RECON.usd(e.deductibleCents)} of it tax-deductible. ${list}, which isn't counted` : `. None of it is counted as tax-deductible: ${list}`;
  }
  app.get("/receipts/year-end/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
    const p = await preview(req, res);
    if (!p) return;
    const { org, year, entry: e, snapshot: s } = p, R = await READY();
    const toId = (e.emailTo && e.emailTo.donorId) || e.people[0].id;
    const [donor] = await query("SELECT * FROM donors WHERE id = ? AND org_id = ?", [toId, org.id]);
    const mail = await MAIL().receiptEmailParts(org, donor, s);
    const missing = R.statementFieldsMissing(org);
    res.json({ year, donorId: e.people[0].id, name: e.name, household: e.household ? { name: e.household.name, people: e.people.map(x => x.name) } : null,
      email: { to: e.emailTo ? e.emailTo.email : null, subject: mail.subject, html: mail.html },
      lines: s.lineItems, givenCents: e.totalCents, deductibleCents: e.deductibleCents, gifts: e.giftCount, holdUntil: e.holdUntil,
      missing, signatureMissing: R.signatureMissing(org),
      sentence: !e.lines.some(l => l.kind !== "property") ? `${e.name} gave property in ${year}. The statement describes it and states no value. Nothing is saved or sent by looking.` : `${e.name} gave ${RECON.usd(e.totalCents)} in ${year}${deductibleWords(e)}${e.property ? ", and property, described with no value" : ""}. Nothing is saved or sent by looking.` });
  }));
  // The PDF is the paper as it would go, so it waits for the fields as every other door does (YEAREND-2). The preview on
  // the screen still opens and says which are missing.
  app.get("/receipts/year-end/preview.pdf", requireAuth, requireAdmin, wrap(async (req, res) => {
    const missing = (await READY()).statementFieldsMissing(await orgOf(req.user.orgId));
    if (missing.length) { const s = (await READY()).statementBlockSentence(missing); return res.status(409).json({ error: s, code: "statement_fields_missing", missing, sentence: s }); }
    const p = await preview(req, res);
    if (!p) return;
    const pdf = await require("./receiptPdf").renderReceiptPdf(p.snapshot);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${p.year}-statement-preview.pdf"`, "Cache-Control": "no-store" }).send(pdf);
  }));

  app.post("/receipts/year-end-run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const taxYear = yearOf(req.body && req.body.year), dryRun = req.body && req.body.dryRun === true, again = !!req.body && req.body.again === true;
    if (!taxYear) return res.status(400).json({ error: "year required" });
    const orgId = req.user.orgId, org = await orgOf(orgId), today = await issuer.today(orgId), filter = again ? null : cleanFilter(req.body);
    // FIX-202: made again for everyone, the right ones must keep their numbers, so volunteer hours stay as the last run had them.
    const includeHours = again ? ((await query("SELECT include_hours FROM statement_runs WHERE org_id = ? AND tax_year = ? AND status = 'done' ORDER BY (filter IS NULL) DESC, created_at DESC LIMIT 1", [orgId, taxYear]))[0] || {}).include_hours === true
      : !!req.body && req.body.includeHours === true;
    const not = await refusal(org);
    if (not && !dryRun) { req.audit && req.audit.skip && req.audit.skip("a refused run makes nothing"); return res.status(not.status).json(not.body); }
    let p;
    try { p = await PLAN.planYear(query, orgId, taxYear, { today, filter }); }
    catch (e) { if (e.sentence) return res.status(e.status).json({ error: e.sentence, sentence: e.sentence }); throw e; }
    if (dryRun) {
      if (req.audit && req.audit.skip) req.audit.skip("a dry run makes nothing");
      // Who the run would be for and what it would say: one row per statement, the hours from each person's own record.
      const H = await require("./yearEndDryRun").dryRunHours(orgId, p.entries, taxYear, { includeHours });
      const hours = H.hours;
      const rows = p.entries.map(e => ({ donorId: e.people[0].id, name: e.name, email: e.emailTo ? e.emailTo.email : null, household: !!e.household,
        givenCents: e.totalCents, hours: includeHours ? e.people.reduce((n, x) => n + (hours.get(x.id) || 0), 0) / 100 : null }));
      const c = counts(p.entries);
      return res.json({ dryRun: true, donorCount: p.entries.length, ...c, includeHours, withHours: H.withHours, hoursSentence: H.hoursSentence, rows: rows.slice(0, DRY_SHOWN), rowsTotal: rows.length, missing: (not && not.body.missing) || [], blockSentence: not ? not.body.sentence : null });
    }
    // FIX-262: what this run may withdraw is settled here, as the page has just said it, and goes with the job, so nothing that
    // happens while it waits, works or is cut off can add one. The list's button also withdraws, so it runs when there is only that to do.
    const may = filter ? [] : (await toWithdraw(orgId, taxYear, p)).map(r => r.id);
    if (!p.entries.length && !(again && may.length)) return res.status(409).json({ error: "nobody", sentence: `Nobody${filter ? " in that list" : ""} has a gift in ${taxYear} to state, so nothing was made.` });
    const who = actor(req);
    const out = await require("../shared/personLock").withPersonLock("year-end-run", orgId, String(taxYear), async () => {
      const going = await live(orgId, taxYear);
      if (going) return { status: 409, body: { error: "already_running", runId: going.id, sentence: `The ${taxYear} statements are already being made. This one will show here when it is done.` } };
      const id = require("../shared/newId").newId("yer");
      await run("INSERT INTO statement_runs (id, org_id, tax_year, filter, include_hours, total, created_by, created_by_name) VALUES (?,?,?,?::jsonb,?,?,?,?)",
        [id, orgId, taxYear, filter ? JSON.stringify(filter) : null, includeHours, p.entries.length, who.id, who.name]);
      await JQ.enqueue({ name: "yearEndRun", orgId, key: `yearEndRun:${id}`, payload: { orgId, runId: id, again, may }, priority: 3 });
      return { status: 202, body: { runId: id, year: taxYear, total: p.entries.length, status: "waiting", sentence: !p.entries.length ? `Nobody has a gift in ${taxYear} to state now, so this withdraws the statements still on file. Nothing is emailed.` : `Making ${p.entries.length.toLocaleString("en-US")} ${p.entries.length === 1 ? "statement" : "statements"} for ${taxYear}. Nothing is emailed.` } };
    });
    res.status(out.status).json(out.body);
  }));

  // Is this run's job still waiting or working? Reads only: a run whose job died says "stopped", and the next press marks it.
  async function isGoing(r) {
    if (r.status !== "waiting" && r.status !== "running") return false;
    const [j] = await query("SELECT status FROM job_queue WHERE key = ? ORDER BY created_at DESC LIMIT 1", [`yearEndRun:${r.id}`]);
    return !!j && (j.status === "waiting" || j.status === "running");
  }
  // A run still going for this year. One whose job died is marked stopped, so the next press starts afresh.
  async function live(orgId, year) {
    const rows = await query("SELECT * FROM statement_runs WHERE org_id = ? AND tax_year = ? AND status IN ('waiting','running') ORDER BY created_at DESC", [orgId, year]);
    for (const r of rows) {
      if (await isGoing(r)) return r;
      await run("UPDATE statement_runs SET status = 'stopped', error = COALESCE(error, 'It stopped before it finished.'), finished_at = NOW() WHERE id = ? AND status IN ('waiting','running')", [r.id]);
    }
    return null;
  }

  JQ.handle("yearEndRun", async payload => {
    const { orgId, runId, again, may } = payload || {};
    const [R] = await query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ? AND status IN ('waiting','running')", [runId || "", orgId || ""]);
    if (!R) return { skipped: true };
    const org = await orgOf(orgId), not = await refusal(org);
    const finish = (status, patch) => run("UPDATE statement_runs SET status = ?, error = ?, failed = ?::jsonb, result = ?::jsonb, done = ?, finished_at = NOW() WHERE id = ?",
      [status, patch.error || null, JSON.stringify(patch.failed || []), patch.result ? JSON.stringify(patch.result) : null, patch.done || 0, runId]);
    if (not) { await finish("stopped", { error: not.body.sentence }); return { stopped: true }; }
    const today = await issuer.today(orgId), year = R.tax_year, by = { id: R.created_by, name: R.created_by_name };
    const p = await PLAN.planYear(query, orgId, year, { today, filter: R.filter });
    const had = new Set((await query("SELECT entry_key FROM statement_run_items WHERE run_id = ?", [runId])).map(x => x.entry_key));
    const shared = await issuer.brandOf(org), failed = [], mayGo = new Set(R.filter ? [] : may || (await toWithdraw(orgId, year, p)).map(r => r.id));   // one queued before FIX-262 says none: asked before the first is made
    let done = had.size, at = Date.now();
    await run("UPDATE statement_runs SET status = 'running', total = ?, done = ? WHERE id = ?", [p.entries.length, done, runId]);
    const queue = p.entries.filter(e => !had.has(e.key));
    const lane = async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        try {
          // FIX-192: a new statement's line is saved with it (statementIssue.js); one left as it was gets its line here.
          const line = (receiptId, change) => run("INSERT INTO statement_run_items (run_id, org_id, entry_key, receipt_id, change) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING", [runId, orgId, e.key, receiptId, change]);
          const opts = { by, includeHours: R.include_hours, keepSame: true, swap: true, shared, inRun: true, leaveRight: again === true, runLine: line,
            inRunAlready: async () => (await query("SELECT 1 FROM statement_run_items WHERE run_id = ? AND entry_key = ?", [runId, e.key])).length > 0 };
          const out = e.household ? await issuer.issueHousehold(org, e.household.id, year, opts) : await issuer.issuePerson(org, e.people[0].id, year, opts);
          if (out.receipt) { if (!out.created) await line(out.receipt.id, out.change); }
          else if (out.skipped !== "in_run") failed.push({ key: e.key, donorId: e.people[0].id, why: out.sentence || "Their gifts changed while the run was going." });
        } catch (err) {
          console.error(`[year-end] ${runId} ${e.key}:`, err.message);
          failed.push({ key: e.key, donorId: e.people[0].id, why: "Their statement could not be drawn. Run it again, and tell Steward support if it stays." });
        }
        done++;
        if (Date.now() - at > 700) { at = Date.now(); await run("UPDATE statement_runs SET done = ? WHERE id = ?", [done, runId]); }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    const withdrawn = R.filter ? 0 : await withdraw(orgId, year, runId, mayGo, today);
    const made = await YEAR.runTotals(query, runId);
    await finish("done", { failed, done, result: { ...made, withdrawn } });
    return { statements: made.statements, failed: failed.length };
  }, { timeoutMs: 3 * 60 * 60 * 1000, long: true });

  // After a run for everyone: a statement still standing for someone who has nothing left to state (the gift was refunded,
  // moved or deleted since) is voided, with the reason. One made by hand for a family stays.
  async function toWithdraw(orgId, year, p, runId = "") {
    const rows = await query(`SELECT r.id, r.donor_id, r.household_id, r.type, ${FACTS.FACTS("r")} -> 'memberIds' AS "memberIds" FROM receipts r
        WHERE r.org_id = ? AND r.tax_year = ? AND r.voided_at IS NULL AND r.type IN ('year_end','household_year_end')
          AND NOT EXISTS (SELECT 1 FROM statement_run_items i WHERE i.run_id = ? AND i.receipt_id = r.id)`, [orgId, year, runId]);
    const people = new Map((await peopleById(query, orgId, "d.id, d.erased_at, d.deleted_at", [...new Set(rows.flatMap(r => [...OLD.idsOn(r), r.donor_id]).filter(Boolean))])).map(d => [d.id, d])), now = OLD.asOf(p, people);
    return rows.filter(r => OLD.nobodyLeft(r, now));   // a household today's list still has is its own failure, already named
  }
  // A run of thousands takes minutes. FIX-262: `may` is what it was to withdraw when it was pressed, and each is asked about
  // again of the books as they are now, so somebody brought back from the Trash, or given a gift, since then keeps theirs.
  async function withdraw(orgId, year, runId, may, today) {
    const go = !may.size ? [] : (await toWithdraw(orgId, year, await PLAN.planYear(query, orgId, year, { today }), runId)).filter(r => may.has(r.id));
    if (go.length) await run("UPDATE receipts SET voided_at = NOW(), void_reason = ? WHERE org_id = ? AND id = ANY(?::text[]) AND voided_at IS NULL",
      [`Withdrawn by the ${year} year-end run: there is nothing left to state for ${year}.`, orgId, go.map(r => r.id)]);
    return go.length;
  }

  const shape = async (orgId, r) => ({ id: r.id, year: r.tax_year, status: r.status, total: r.total, done: r.done, error: r.error, includeHours: r.include_hours,
    who: await filterWords(orgId, r.filter), filtered: !!r.filter, by: r.created_by_name, at: r.created_at, finishedAt: r.finished_at, result: r.result, send: r.send_state || null });
  const changeSentence = r => { const x = r.result; if (!x) return null; const n = v => v.toLocaleString("en-US");
    if (!x.changed && !x.same && !x.withdrawn) return x.new ? `The first statements for ${x.new === 1 ? "this person" : "these people"} this year.` : "Nothing was made.";
    return `${n(x.new)} new, ${n(x.changed)} changed since the last run, ${n(x.same)} the same as before and left as ${x.same === 1 ? "it was" : "they were"}${x.withdrawn ? `, and ${n(x.withdrawn)} withdrawn because nothing is left to state` : ""}.`; };

  app.get("/receipts/year-end/runs", requireAuth, requireAdmin, OS.cached("year-end-runs", STORED), wrap(async (req, res) => {
    const orgId = req.user.orgId, year = yearOf(req.query.year);
    const rows = await query(`SELECT * FROM statement_runs WHERE org_id = ?${year ? " AND tax_year = ?" : ""} ORDER BY created_at DESC LIMIT 50`, year ? [orgId, year] : [orgId]);
    const runs = [];
    for (const r of rows) runs.push({ ...(await shape(orgId, r)), changeSentence: changeSentence(r) });
    // HONEST-16 item 4: the year's statements as one sum, beside the runs (statementLedger.js).
    let ledger = null;
    if (year) {
      const org = await orgOf(orgId), today = await issuer.today(orgId), plan = await PLAN.planYear(query, orgId, year, { today });
      ledger = await require("./statementLedger").ledger(query, orgId, year, { plan, channels: id => SEND.channels(org, rows.find(r => r.id === id) || { id, tax_year: year }, { plan, mail: false }) });
    }
    res.json({ runs, ledger });
  }));

  const row = w => ({ receiptId: w.r.id, donorId: w.r.donor_id, name: w.name, household: w.r.type === "household_year_end", number: w.r.receipt_number, cents: toCents(String(w.r.amount)), deductibleCents: toCents(String(w.r.deductible_amount)),
    email: w.to ? w.to.email : null, change: w.r.change, sentAt: w.r.sent_at, sentTo: w.r.sent_to, mailedAt: w.r.mailed_at, canEmail: w.canEmail, paperOnly: w.paperOnly, unreachable: w.unreachable, why: w.why });
  // What the two print files hold, and who they leave out (FIX-183): mail came back from their address, or it has been
  // corrected since the paper was made. The paper-only ones are named with why on their own list, and the rest here.
  function paperSentence(all) {
    const n = v => v.toLocaleString("en-US"), paper = all.filter(w => w.paperOnly), count = k => paper.filter(w => w.noPrint === k).length;
    const back = count("returned"), moved = count("moved"), none = paper.filter(w => w.unreachable).length, held = back + moved;
    const also = all.filter(w => w.noPrint && !w.paperOnly && w.same && !w.held && !w.bad).map(w => ({ name: w.name, why: w.noPrint === "returned" ? "mail to this address came back" : "the address has changed since this was made" }));
    return [!paper.length ? "Nobody is paper only." : `${n(paper.length)} ${paper.length === 1 ? "is" : "are"} paper only${none ? `, ${n(none)} of them with no postal address either` : ""}.`,
      back && `Mail came back from ${paper.length === 1 ? "the address" : `${n(back)} of their addresses`}, so ${back === 1 ? "that one is" : "those are"} left out of the print file and named below.`,
      moved && `${n(moved)} ${moved === 1 ? "has" : "have"} a new address since ${moved === 1 ? "theirs was" : "these were"} made, so ${moved === 1 ? "it is" : "they are"} left out of the print file too: make the statements again first.`,
      paper.length && (!held ? "They are in the print file, and nobody is skipped without being named." : held < paper.length ? "The rest are in it." : null),
      leftOutWords(also).replace(/^Left out/, '"Print every one" also leaves out')].filter(Boolean).join(" ");
  }
  const isWaiting = w => w.held && !w.r.sent_at && w.same;   // a gift dated later this year: named, with its day
  const corrects = w => !!SEND.snap(w.r).replacesSent && !w.r.sent_at && !w.r.mailed_at;   // FIX-202: the donor still has the one before it

  // FIX-70: one page of a run's statements, by name if asked: ?list=all (every one, the default) | paper | waiting | corrects.
  app.get("/receipts/year-end/runs/:id/statements", requireAuth, requireAdmin, wrap(async (req, res) => {
    const org = await orgOf(req.user.orgId), [r] = await query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ? AND status = 'done'", [req.params.id, org.id]);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That run is not on file, or it is still being made." });
    const page = Math.max(1, parseInt(req.query.page, 10) || 1), size = Math.min(SHOWN, Math.max(1, parseInt(req.query.size, 10) || PAGE)), list = String(req.query.list || "all");
    if (list === "all") {
      const got = await SEND.page(org.id, r.id, { find: String(req.query.q || "").trim(), limit: size, offset: (page - 1) * size });
      return res.json({ page, size, total: got.total, rows: got.rows.map(x => row({ r: x, name: x.name })) });
    }
    const all = (await SEND.channels(org, r)).filter(list === "waiting" ? isWaiting : list === "corrects" ? corrects : w => w.paperOnly);
    res.json({ page, size, total: all.length, rows: all.slice((page - 1) * size, page * size).map(row) });
  }));

  app.get("/receipts/year-end/runs/:id", requireAuth, requireAdmin, wrap(async (req, res) => {
    const org = await orgOf(req.user.orgId);
    let [r] = await query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ?", [req.params.id, org.id]);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That run is not on file." });
    const base = await shape(org.id, r);
    if (r.status !== "done") return res.json({ run: base });
    const today = await issuer.today(org.id), not = await refusal(org);
    // Compared in SQL: a Date drops the microseconds, and the run read as newer than itself.
    const [newer] = await query(`SELECT id FROM statement_runs WHERE org_id = ? AND tax_year = ? AND status = 'done' AND id <> ? AND filter IS NULL
        AND created_at > (SELECT created_at FROM statement_runs WHERE id = ?) ORDER BY created_at DESC LIMIT 1`, [org.id, r.tax_year, r.id, r.id]);
    let p = null, recon = null, leftCents = new Map(), all, cents;
    try {
      // A gift saved while this is being read is in one sum and not in the other, which said "Don't send until it is" for
      // nothing. So a gap is read once more, whole, before it is shown; a real one is still there the second time.
      for (let read = 1, moved = true; moved && read <= 2; read++) {
        // Asked for now, so the database answers while the plan is worked out. If the plan fails, nobody is left waiting on them.
        const early = { rows: SEND.standing(org.id, r.id), lines: OLD.yearLines(query, org.id, r.tax_year) };
        early.rows.catch(() => {});
        p = await PLAN.planYear(query, org.id, r.tax_year, { today, filter: r.filter });   // the one read of the year's gifts; the list below reads it too
        all = await SEND.channels(org, r, { plan: p, early }); cents = add(all, w => toCents(String(w.r.amount)));
        ({ leftCents, moved, ...recon } = await RECON.reconcile(query, org.id, p, { today, papers: all.map(w => ({ key: w.r.entry_key, donorId: w.r.donor_id, name: w.name, cents: toCents(String(w.r.amount)) })) }));
      }
    } catch (e) { if (!e.sentence) throw e; p = { leftOut: [] }; all = await SEND.channels(org, r); cents = add(all, w => toCents(String(w.r.amount))); }   // the list it was made for is gone
    const nameOf = new Map(all.map(w => [w.r.id, w.name])), waiting = all.filter(isWaiting), leftOut = leftOutRows(p.leftOut || [], leftCents, recon);
    const failedNames = new Map((r.failed || []).length ? (await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND erased_at IS NULL", [org.id, r.failed.map(f => f.donorId)])).map(d => [d.id, d.name]) : []);
    const paper = all.filter(w => w.paperOnly), emails = all.filter(w => w.canEmail), n = v => v.toLocaleString("en-US");
    // Only one whose gifts changed, which is what the lines say: one that is right and waits for another reason (somebody died, moved,
    // two addresses now match) is not in the list above either, and the send list says why it waits.
    const old = all.filter(w => !w.j.right && !w.j.moved && !w.j.skip && !w.j.hand), wentOut = w => !!(w.r.sent_at || w.r.mailed_at);
    const stale = old.filter(w => !w.bad && !wentOut(w)).length, staleSent = old.filter(wentOut).length;
    res.json({ run: { ...base, changeSentence: changeSentence(r) }, current: !newer, newerId: newer ? newer.id : null,
      statements: all.length, cents, rows: all.slice(0, SHOWN).map(row),   // the rest by page (/statements)
      waiting: waiting.slice(0, SHOWN).map(row), waitingTotal: waiting.length,
      paper: paper.slice(0, SHOWN).map(row), paperTotal: paper.length, paperPrint: paper.filter(w => !w.noPrint).length, paperToMail: paper.filter(w => !w.r.mailed_at && !w.noPrint).length, canEmail: emails.length, sent: all.filter(w => w.r.sent_at).length, mailed: all.filter(w => w.r.mailed_at).length, held: all.filter(w => w.held).length, stale, staleSent, corrects: all.filter(corrects).length,
      notSent: base.send && base.send.notSent ? base.send.notSent.map(x => ({ ...x, name: nameOf.get(x.receiptId) || "A statement since replaced" })).slice(0, SHOWN) : [],
      noField: all.filter(w => w.bad && !w.r.sent_at).length, leftOut: leftOut.slice(0, LEFT_SHOWN), leftOutTotal: leftOut.length, notSentTotal: base.send && base.send.notSent ? base.send.notSent.length : 0, failed: (r.failed || []).filter(f => failedNames.has(f.donorId)).map(f => ({ name: failedNames.get(f.donorId), why: f.why })),
      books: recon, blocked: not ? not.body : null,
      emailSentence: emails.length ? `${n(emails.length)} can go by email.` : "None can go by email right now.",
      paperSentence: paperSentence(all),
      unsendSentence: "An email can't be taken back once it goes. If a gift changes after that, make the statements again: the new one says which statement it replaces." });
  }));

  const printable = async (orgId, r, who) => {
    const org = await orgOf(orgId), all = (await SEND.channels(org, r)).filter(w => w.same && !w.held && !w.bad);
    return all.filter(w => !w.noPrint && (who === "all" || w.paperOnly)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  };
  app.get("/receipts/year-end/runs/:id/print.pdf", requireAuth, requireAdmin, wrap(async (req, res) => {
    const orgId = req.user.orgId, [r] = await query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ? AND status = 'done'", [req.params.id, orgId]);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That run is not on file, or it is still being made." });
    const not = await refusal(await orgOf(orgId));
    if (not) return res.status(not.status).json(not.body);
    const ids = (await printable(orgId, r, req.query.who === "all" ? "all" : "paper")).map(w => w.r.id);
    if (!ids.length) return res.status(409).json({ error: "nothing_to_print", sentence: "There is nothing to print in this run. Anyone held for their address is named on the list, with what to do." });
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${r.tax_year}-giving-statements-${ids.length}.pdf"`, "Cache-Control": "no-store" });
    let i = 0;
    const next = async () => {
      const some = ids.slice(i, i + 50); i += 50;
      if (!some.length) return [];
      const got = new Map((await query("SELECT id, snapshot FROM receipts WHERE org_id = ? AND id = ANY(?::text[]) AND voided_at IS NULL", [orgId, some])).map(x => [x.id, SEND.snap(x)]));
      return some.map(id => got.get(id)).filter(Boolean);
    };
    await require("./receiptPdf").renderBatch(next, res);
  }));

  app.post("/receipts/year-end/runs/:id/mailed", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, [r] = await query("SELECT * FROM statement_runs WHERE id = ? AND org_id = ? AND status = 'done'", [req.params.id, orgId]);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That run is not on file, or it is still being made." });
    const not = await refusal(await orgOf(orgId));
    if (not) return res.status(not.status).json(not.body);
    const ids = (await printable(orgId, r, req.body && req.body.who === "all" ? "all" : "paper")).filter(w => !w.r.mailed_at).map(w => w.r.id);
    const done = ids.length ? await query("UPDATE receipts SET mailed_at = NOW(), mailed_by_name = ? WHERE org_id = ? AND id = ANY(?::text[]) AND voided_at IS NULL AND mailed_at IS NULL RETURNING id", [actor(req).name, orgId, ids]) : [];
    req.audit && req.audit.action(`marked ${done.length} year-end ${done.length === 1 ? "statement" : "statements"} as mailed`);
    res.json({ mailed: done.length, sentence: done.length ? `${done.length.toLocaleString("en-US")} ${done.length === 1 ? "statement is" : "statements are"} marked as mailed.` : "There is nothing more to mark as mailed." });
  }));

  return { refusal, emailOne: SEND.emailOne, paperBlock: require("./statementOut").paperBlock };
}

module.exports = { mount };
