// fleet: "Beside the books does not foot. Parts sum to $127 against a stated $105 difference ($22 unexplained)."
// fixed by: YEAREND-2
// inputs: Settings, Tax receipts, a run, Beside the books: the amounts on the lines added up, with one $11 gift dated later this year (made-up org, the same $105)
//
// Reproduced on staging, Dec 16: an $11 gift dated later this year is on a statement and not in the books yet, so it comes
// off the difference, and its line read "$11.00". A person adding the lines up was out by twice that, $22. Each line now
// shows its own signed amount and opens its gifts. Red on main: the screen's lines add up to $127.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, PASSWORD } = require("./lib/org");
const { yearend2Org, makeRun, onTaxReceipts, firstAmount } = require("../lib/yearend2Org");
const ORG = "org_fleet_w1216rc2";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Receipts-02 (test)");
  const { Y, ids, difference, later } = await yearend2Org(ORG, tok);
  const r = await makeRun(tok, Y), b = r.view.books, sum = a => a.reduce((n, x) => n + x.cents, 0);
  ok(`the difference is the one typed in, $${(difference / 100).toFixed(2)}`, b.givenCents - b.statementsCents === difference && b.unexplainedCents === 0, b);
  ok("every line has its own rows, and they add up to it", b.lines.length === (later ? 3 : 2) && b.lines.every(l => (l.rows || []).length > 0 && sum(l.rows) + (l.rest ? l.rest.cents : 0) === l.cents), b.lines);
  ok("the lines add up to the difference", sum(b.lines) === difference, b.lines.map(l => [l.key, l.cents]));

  await onTaxReceipts(`${ORG}@fleet.test`, PASSWORD, async page => {
    await page.locator('[data-testid="year-end-books"]').waitFor({ timeout: 30000 });
    const text = await page.locator('[data-testid="year-end-books"]').innerText(), stated = firstAmount(/The difference, (-?\$[\d,.]+\d)/.exec(text)?.[1]);
    const lines = [];
    for (const l of b.lines) lines.push([l.key, firstAmount(await page.locator(`[data-testid="year-end-books-${l.key}"]`).innerText())]);
    ok("on the screen, the amounts on the lines add up to the difference it states, to the cent", stated === difference && lines.reduce((n, [, c]) => n + c, 0) === stated, { stated, lines });
    ok("the total line is there and says the same", firstAmount((await page.locator('[data-testid="year-end-books-total"]').innerText({ timeout: 3000 }).catch(() => "")).split("\n").pop()) === difference);
    await page.locator('[data-testid="year-end-books-open-deceased"]').click({ timeout: 3000 }).catch(() => {});
    const rows = await page.locator('[data-testid="year-end-books-rows-deceased"] [data-testid="year-end-books-row"]').allInnerTexts();
    ok("a line opens the gifts behind it", rows.length === 1 && /Corwin Ashdown/.test(rows[0]) && firstAmount(rows[0]) === 4000, rows);
    await page.locator('[data-testid="year-end-books-open-erased"]').click({ timeout: 3000 }).catch(() => {});
    const er = await page.locator('[data-testid="year-end-books-rows-erased"]').innerText({ timeout: 3000 }).catch(() => "");
    ok("and there is no erased line: their $96 is in no total (FIX-66), and nobody erased is named", !/\$96\.00/.test(er) && !/Quickthorn|Ansel/.test(text + er), er);
  }, Y);

  // A gift changed after the run: the line says which way, and still foots.
  const [g] = await q(`SELECT id, date::text AS date FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, ids.fern]);
  const put = await api("PUT", `/gifts/${g.id}`, tok, { amount: 43, date: g.date });
  if (put.status >= 300) throw new Error("gift not changed: " + JSON.stringify(put.body));
  const after = (await api("GET", `/receipts/year-end/runs/${r.id}`, tok)).body.books, ch = after.lines.find(l => l.key === "changed") || {};
  ok("a gift lowered by $7 since the run is a line of -$7.00 with the statement behind it, and the lines still foot", ch.cents === -700 && (ch.rows || []).length === 1 && ch.rows[0].name === "Fern Calloway" && sum(after.lines) === after.givenCents - after.statementsCents && after.unexplainedCents === 0, after.lines);

  // The truth check's Tax Receipts leg, on this org: clean as it is, and red for each of the two gaps the fleet saw.
  const { taxReceiptsAgree } = require("../lib/yearend1Agree");
  const leg = async bend => { const diffs = []; await taxReceiptsAgree({ orgId: ORG, q, diffs, year: Y, money: c => String(c), get: async p => { const v = (await api("GET", p, tok)).body; if (bend && v.books) bend(v); return v; },
    agree: (what, vals) => { if (vals.some(x => x[1] !== vals[0][1])) diffs.push(what); } }); return diffs; };
  const clean = await leg(), sign = await leg(v => { for (const l of v.books.lines) if (l.key === "changed") l.cents = -l.cents; }), erased = await leg(v => { for (const x of v.leftOut) if (x.reason === "erased") x.cents += 6000; });
  ok("the truth check agrees here, and catches a line with its sign turned and an erased figure $60 out", clean.length === 0 && sign.length === 2 && erased.length === 1 && /erased/.test(erased[0]), { clean, sign, erased });
  const { assertSurfacesAgree } = require("../lib/surfacesAgree");
  const all = await assertSurfacesAgree(ORG, { token: tok, only: ["statements"], soft: true });
  ok("and it runs as part of assertSurfacesAgree", all.ok === true, all.diffs);
});
