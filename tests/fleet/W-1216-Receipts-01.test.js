// fleet: "An empty EIN does not block Make the statements (an example EIN does). A run completed at 7:27 AM with no EIN."
// fixed by: YEAREND-2
// inputs: Settings, Tax receipts, receipts on: the EIN box cleared, Save settings pressed (refused), then Make the statements (made-up org)
//
// Reproduced on staging, Dec 16: with receipts on the save is refused, so the box stays empty while the EIN stays on file,
// and Make ran on the one on file with nothing on the page saying so. The server's own gate had two holes beside it: an EIN
// of fewer than nine digits counted as one, and a paper already made with no EIN could be opened, printed and sent.
// Red on main: the button is live over an empty box; 12-345 makes a run; the PDF preview opens with no EIN; the old paper
// opens, prints and is on the list to send.
"use strict";
const { api, q, ok, BASE } = require("../helpers");
const { freshOrg, run, PASSWORD } = require("./lib/org");
const { yearend2Org, setOrg, makeRun, onTaxReceipts, EIN } = require("../lib/yearend2Org");
const ORG = "org_fleet_w1216rc1";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Receipts-01 (test)");
  const { Y, ids } = await yearend2Org(ORG, tok);
  const file = async p => { const r = await fetch(BASE + p, { headers: { Authorization: "Bearer " + tok } }); const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, pdf: b.slice(0, 5).toString() === "%PDF-", text: b.toString("latin1").slice(0, 600) }; };
  const made = async () => (await q(`SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1 AND type IN ('year_end','household_year_end')`, [ORG]))[0].n;

  // Every door, for each EIN that is not one.
  for (const [what, ein] of [["no EIN", null], ["a blank one", ""], ["only spaces", "   "], ["12-345, which is not nine digits", "12-345"], ["words", "applied for"], ["an example", "12-3456789"]]) {
    await setOrg(ORG, { ein });
    const r = (await makeRun(tok, Y)).start, one = await api("POST", `/donors/${ids.fern}/year-end-statement`, tok, { year: Y }), pv = await file(`/receipts/year-end/preview.pdf?year=${Y}&donorId=${ids.fern}`);
    const ready = (await api("GET", `/receipts/year-end/ready?year=${Y}`, tok)).body;
    ok(`${what}: the run, one person's and the PDF preview are refused, naming the EIN`, [r, one].every(x => x.status === 409 && /Still needed: EIN/.test(x.body.sentence || "")) && pv.status === 409 && !pv.pdf && /EIN/.test(pv.text),
      { run: [r.status, r.body], one: [one.status, one.body && one.body.error], pv: [pv.status, pv.text.slice(0, 80)] });
    ok(`${what}: the page is told which field, and that it isn't ready`, ready.ready === false && ready.missing.length === 1 && ready.missing[0].key === "ein", ready.missing);
    ok(`${what}: and nothing was made`, (await made()) === 0, await made());
    await q(`DELETE FROM receipts WHERE org_id=$1`, [ORG]);
  }
  await setOrg(ORG, { legal: "", addr: " " });
  const two = (await makeRun(tok, Y)).start;
  ok("no legal name and no receipt address: both are named", two.status === 409 && /Still needed: legal name and receipt address/.test(two.body.sentence || ""), two.body);

  // A paper made with no EIN, and the EIN filled in since: the paper still has none.
  await setOrg(ORG, {});
  const good = await makeRun(tok, Y), v = good.view;
  ok("with a real EIN the run is made, and every statement has it", v.run.status === "done" && v.statements === 2 && (await q(`SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1 AND type='year_end' AND snapshot::jsonb->>'orgEin'=$2`, [ORG, EIN]))[0].n === 2, v.run);
  const bad = v.rows.find(r => r.donorId === ids.fern).receiptId;
  await q(`UPDATE receipts SET snapshot = jsonb_set(snapshot::jsonb, '{orgEin}', '""') WHERE id=$1`, [bad]);
  const opened = await file(`/receipts/${bad}/pdf`), plan = (await api("POST", "/send-plans", tok, { kind: "year_end", ids: [good.id] })).body || {}, view = (await api("GET", `/receipts/year-end/runs/${good.id}`, tok)).body;
  ok("a statement printed with no EIN can't be opened, and says why", opened.status === 409 && /without a real EIN/.test(opened.text), [opened.status, opened.text.slice(0, 160)]);
  ok("it is not on the list to send, and the list says why", !(plan.recipients || []).some(x => /Fern/.test(x.name)) && (plan.refused || []).some(x => /Fern/.test(x.name) && /without a real EIN/.test(x.why)), plan);
  const em = await api("POST", `/receipts/${bad}/email`, tok, {});
  const [{ sent_at: went }] = await q(`SELECT sent_at FROM receipts WHERE id=$1`, [bad]);
  ok("nor can it be emailed on its own", went === null, em.body);
  ok("the review counts it, and it is in no print list", view.noField === 1 && !view.paper.some(p => p.receiptId === bad), { n: view.noField, p: view.paper });

  // The repair: lists it, changes nothing on a look, voids the run and the unsent paper on --apply, finds nothing twice.
  {
    const R = require("../../scripts/ops/yearend2-no-ein"), db = { query: (t, a) => q(t, a).then(rows => ({ rows })) };
    const f = await R.scan(db, ORG), st = async () => (await q(`SELECT status FROM statement_runs WHERE id=$1`, [good.id]))[0].status;
    ok("the repair finds the run and the one statement, and looking changes nothing", f.runs.length === 1 && f.runs[0].id === good.id && f.runs[0].statements === 1 && f.void.length === 1 && f.void[0].id === bad && (await st()) === "done" && !/Fern/.test(JSON.stringify(f)), f);
    await R.repair(db, f);
    const f2 = await R.scan(db, ORG), pr = await file(`/receipts/year-end/runs/${good.id}/print.pdf?who=all`), p2 = (await api("POST", "/send-plans", tok, { kind: "year_end", ids: [good.id] })).body || {};
    ok("applied: the run is void, can't be printed or sent, and a second look finds nothing", (await st()) === "void" && f2.runs.length === 0 && f2.void.length === 0 && pr.status === 404 && !pr.pdf && !(p2.recipients || []).length, { f2, pr: pr.status, p2 });
    const again = await makeRun(tok, Y);
    ok("and the next run makes it again, with the EIN", again.view.statements === 2 && again.view.noField === 0, again.view && again.view.run);
  }

  // The fleet's clicks.
  await onTaxReceipts(`${ORG}@fleet.test`, PASSWORD, async page => {
    const make = page.locator('[data-testid="year-end-make"]'), runs = () => page.locator('[data-testid="year-end-history-row"]').count();
    await page.locator('[data-testid="year-end-review"]').waitFor({ timeout: 30000 });
    ok("the page opens with the button live and the EIN filled in", (await make.isEnabled()) && (await page.locator("#receipt-ein").inputValue()) === EIN);
    // The review opens first and the runs' history lands on its own (FIX-70): count it once it is there.
    await page.locator('[data-testid="year-end-history-row"]').first().waitFor({ timeout: 30000 });
    const stored = async () => (await q(`SELECT COUNT(*)::int AS n FROM statement_runs WHERE org_id=$1`, [ORG]))[0].n;
    const n = await runs(), kept = await stored();
    await page.locator("#receipt-ein").fill("");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByText(/Still needed: EIN/).first().waitFor({ timeout: 15000 });
    const said = await page.locator('[data-testid="year-end-missing"]').innerText({ timeout: 5000 }).catch(() => "");
    ok("an empty EIN box turns Make the statements off", await make.isDisabled());
    ok("and the page names the EIN, with a way to its box", /EIN box is empty/.test(said), said);
    ok("Email and Print wait too", (await page.locator('[data-testid="year-end-email"]').isDisabled()) && (await page.locator('[data-testid="year-end-print-all"]').isDisabled()));
    await make.click({ force: true, timeout: 3000 }).catch(() => {}); await page.waitForTimeout(1500);
    ok("pressing it makes no run", (await runs()) === n && (await stored()) === kept, { rows: [n, await runs()], stored: [kept, await stored()] });
    await page.locator("#receipt-ein").fill(EIN);
    ok("put back, the button is live again", await make.isEnabled());
  }, Y);
});
