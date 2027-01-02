// tests/lib/fix213Checks.js · FIX-213. A SOFT CREDIT FOLLOWS WHAT WAS KEPT OF ITS GIFT. Run by build103-soft-credit.
// One $120 gift from an organization credits Ana with all of it, Ben with a fixed $50 and Cy with 25%; Ola is the organization's
// Owner and has no credit row. After every refund and undo, every place that shows a credit is compared with what was really kept,
// worked out here and never read from Steward. It goes red when any one reader goes back to the stored amount (proven one at a time),
// when a refund rewrites a stored credit, or when saving the gift form drops a credit.
"use strict";
const day = k => require("../clock").dayOffset(-k);
const c = n => Math.round(Number(n || 0) * 100);

// Screens this file can't reach (an old report matched to Steward) are held by reading the code: nothing adds up stored credits.
const plainCredits = src => require("../../scripts/ci/countsRule").statements(src).filter(s => {
  const m = /\bgift_soft_credits\s+(?:AS\s+)?(\w+)/i.exec(s);
  return !!m && new RegExp(`SUM\\s*\\(\\s*(?:ROUND\\s*\\(\\s*)?${m[1]}\\.amount\\b`, "i").test(s);
});

async function fix213Checks({ ORG, tok, ok, api, q }) {
  const fs = require("fs"), root = require("path").join(__dirname, "../..") + "/";
  const sums = require("child_process").execSync("git ls-files server routes shared", { cwd: root }).toString().split("\n").filter(f => /\.js$/.test(f) && plainCredits(fs.readFileSync(root + f, "utf8")).length);
  ok("FIX-213: no code adds up stored credits without asking what was kept of the gift", sums.length === 0 && plainCredits("query(`SELECT SUM(s.amount) FROM gift_soft_credits s JOIN gifts g ON g.id = s.gift_id`)").length === 1, sums);
  const { query } = require("../../db");
  const { checkOrg } = require("../../scripts/ci/check-numbers");
  const OT = require("../../shared/numbers/onboardTotals");
  let n = 0, worlds = 0;
  const person = async (name, kind = "individual") => {
    const id = `d_f213_${++n}_${Math.random().toString(36).slice(2, 8)}`;
    await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'system:test','p2p suite')`,
      [id, ORG, name, `${id}@p2p1.test`, kind, JSON.stringify([kind === "organization" ? "organization" : "donor"])]);
    return id;
  };
  const made = r => (r.body.gift || r.body).id;
  const giftOf = async (donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, tok, { paymentMethod: "Check", date: day(5), idempotencyKey: `${donor}-${++n}`, ...body });
    if (!made(r)) throw new Error("no gift: " + JSON.stringify(r).slice(0, 300));
    return made(r);
  };
  const refund = (gift, amount) => api("POST", `/gifts/${gift}/refund`, tok, { amount, reason: "Charged twice" });
  const undo = async gift => {
    const [r] = await q(`SELECT id FROM gifts WHERE refund_of=$1 ORDER BY created_at DESC, id DESC LIMIT 1`, [gift]);
    return api("POST", `/refunds/${r.id}/undo`, tok, { reason: "Pressed by mistake" });
  };
  const get = async p => (await api("GET", p, tok)).body;

  // Everything that shows a credit, for each credited person: whole cents, one key per place.
  async function places(w) {
    const out = [];
    const [top, rel, giver] = await Promise.all([get("/reports/top-donors?scope=lifetime&credit=soft&limit=50"), get(`/donors/${w.giver}/relationships`), get(`/donors/${w.giver}`)]);
    const line = (giver.gifts || []).find(x => x.id === w.gift);
    const soft = await query(...(b => [b.sql, b.args])(OT.SQL.soft(ORG, { from: day(30), to: day(0) })));
    for (const id of w.who) {
      const owner = id === w.who[3];
      const [inYear, sc, rows, years, mine, d, brief] = await Promise.all([get(`/figures/donor-year-soft/rows?donor=${id}&from=${day(300)}&to=${day(0)}&pageSize=100`), get(`/donors/${id}/soft-credit`), get(`/figures/donor-soft-credit/rows?donor=${id}&pageSize=100`),
        get(`/donors/${id}/by-year`), get(`/donors/${id}/relationships`), get(`/donors/${id}`), get(`/donors/${id}/brief-rows`)]);
      const v = { "gives through": ((mine.givesThrough || [])[0] || {}).cents || 0, "given through it": ((rel.throughPeople || []).find(x => x.id === id) || {}).cents || 0 };
      // A credit with nothing left of its gift is on no list: no $0.00 rows.
      v["rows at $0"] = [sc.giftSoftCredits, d.credited_to, rows.rows].flat().filter(x => x && !c(x.amount ?? x.amount_cents)).length
        + (brief.lines || []).filter(l => /^softcredit:/.test(l) && !/\$[\d,.]*[1-9]/.test(l)).length + (sc.raisedFor || []).filter(x => !x.amountCents).length
        + soft.filter(x => x.donor_id === id && !c(x.amount)).length + (inYear.rows || []).filter(x => !c(x.amount)).length;
      if (id === w.raiser) v["raised for a page"] = (sc.raisedFor || []).reduce((t, x) => t + x.amountCents, 0);
      if (!owner) Object.assign(v, {
        "the figure": c(sc.giftSoftCredit), "its rows": (rows.rows || []).reduce((t, x) => t + c(x.amount), 0), "its rows by year": (inYear.rows || []).reduce((t, x) => t + c(x.amount), 0), "the list": (sc.giftSoftCredits || []).reduce((t, x) => t + c(x.amount), 0),
        "with soft credit": c(sc.hardPlusGiftSoft) - 1000, "by year": (years.years || []).reduce((t, y) => t + c(y.softCredit), 0),
        "the timeline": (d.credited_to || []).reduce((t, x) => t + x.amount_cents, 0), "under the gift": c(((line && line.soft_credit_to || []).find(x => x.donorId === id) || {}).amount),
        "Reports": c(((top.rows || []).find(x => x.id === id) || {}).softCredit), "setup": soft.filter(x => x.donor_id === id).reduce((t, x) => t + c(x.amount), 0),
        "Brief me": (brief.lines || []).filter(l => /^softcredit:/.test(l)).reduce((t, l) => t + c((l.match(/soft-credited(?: for)? \$([\d,.]*\d)/) || [])[1]?.replace(/,/g, "")), 0) });
      out.push(v);
    }
    return out;
  }
  // kept: whole cents left of the gift. want: what each of Ana, Ben, Cy and Ola should show.
  async function right(label, w, want) {
    const bad = [];
    (await places(w)).forEach((v, i) => { for (const [k, x] of Object.entries(v)) if (x !== (k === "rows at $0" ? 0 : want[i])) bad.push(`${w.names[i]}, ${k}: ${x / 100}, should be ${want[i] / 100}`); });
    const night = (await checkOrg(ORG)).problems.filter(p => /soft/.test(p.rule));
    if (night.length) bad.push("the nightly check: " + JSON.stringify(night).slice(0, 200));
    ok(`FIX-213: ${label}`, bad.length === 0, bad.slice(0, 12));
  }
  const world = async (credits, amount = 120, names = ["Ana Quill", "Ben Rook", "Cy Tarn", "Ola Finch"]) => {
    const giver = await person(`Fern Hill Trust ${"ABCDEF"[worlds++]}`, "organization"), who = [];
    for (const x of names) { const id = await person(x); who.push(id); await giftOf(id, { amount: 10, date: day(6) }); }
    await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ($1,$2,$3,$4,'owner')`, ["rel_" + giver, ORG, who[3], giver]);
    return { giver, who, names, gift: await giftOf(giver, { amount, softCredits: credits(who) }) };
  };
  const three = who => [{ donorId: who[0] }, { donorId: who[1], amount: 50 }, { donorId: who[2], pct: 25 }];
  const stored = async w => (await q(`SELECT donor_id, amount::text, pct::text, role FROM gift_soft_credits WHERE gift_id=$1 ORDER BY donor_id`, [w.gift]));
  const money = async w => (await q(`SELECT id, total_giving::text, gift_count FROM donors WHERE id=ANY($1) ORDER BY id`, [w.who]));

  const w = await world(three);
  // Ana's credit is also the kind a giving page writes for its fundraiser.
  await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ('gp_f213',$1,'Hill Walk','hill-walk-213','active')`, [ORG]);
  await q(`UPDATE gifts SET giving_page_id='gp_f213' WHERE id=$1`, [w.gift]);
  await q(`UPDATE gift_soft_credits SET role='peer_fundraiser' WHERE gift_id=$1 AND donor_id=$2`, [w.gift, w.who[0]]);
  w.raiser = w.who[0];
  const was = JSON.stringify(await stored(w)), own = JSON.stringify(await money(w));
  await right("nothing refunded: $120, $50, $30 and $120", w, [12000, 5000, 3000, 12000]);
  await refund(w.gift, 30);
  await right("$30 refunded: a whole credit says $90, a fixed $50 still $50, a quarter $22.50", w, [9000, 5000, 2250, 9000]);
  const tl = (await get(`/donors/${w.who[0]}`)).credited_to[0];
  ok("FIX-213: the timeline is told the gift was $120 and $90 of it was kept", tl && tl.gift_cents === 12000 && tl.kept_cents === 9000, tl);
  await refund(w.gift, 45);
  await right("$45 more refunded: nobody is credited with more than the $45 left", w, [4500, 4500, 1125, 4500]);
  // The form opened and saved with nothing changed in the credits keeps what was typed.
  const ext = await get(`/gifts/${w.gift}/extras`);
  ok("FIX-213: the edit form still holds what was typed", c(ext.softCredits.find(x => x.donorId === w.who[0]).amount) === 12000 && c(ext.softCredits.find(x => x.donorId === w.who[1]).amount) === 5000, ext.softCredits);
  await refund(w.gift, 45);
  await right("all of it refunded: nobody is credited with anything", w, [0, 0, 0, 0]);
  ok("FIX-213: the line under the gift still names all three, at $0", ((await get(`/donors/${w.giver}`)).gifts.find(x => x.id === w.gift).soft_credit_to || []).length === 3, null);
  for (let i = 0; i < 3; i++) await undo(w.gift);
  await right("all three undone: everything is back", w, [12000, 5000, 3000, 12000]);
  ok("FIX-213: no refund or undo rewrote a stored credit, and nobody's own giving moved", JSON.stringify(await stored(w)) === was && JSON.stringify(await money(w)) === own, { was, now: await stored(w) });

  // The gift's own amount edited after a refund: the whole credit follows the new amount less the refund.
  await refund(w.gift, 30);
  await api("PUT", `/gifts/${w.gift}`, tok, { amount: 100 });
  const resized = await stored(w), at = id => resized.find(x => x.donor_id === id);
  const keep = x => Math.max(0, Math.min(c(x.amount), x.pct == null ? 7000 : Math.round(70 * Number(x.pct))));
  await right("the gift made $100 after $30 was refunded: $70 is the most anybody shows", w, [...w.who.slice(0, 3).map(id => keep(at(id))), 7000]);

  // A gift nobody has confirmed, and a giver in the Trash, credit nobody here either way.
  await q(`UPDATE gifts SET amount_asked_at=NOW() WHERE id=$1`, [w.gift]);
  const waiting = await get(`/donors/${w.who[0]}/soft-credit`);
  ok("FIX-213: credit on a gift nobody has confirmed waits with it, refund or not", c(waiting.giftSoftCredit) === 0, waiting.giftSoftCredit);
  await q(`UPDATE gifts SET amount_asked_at=NULL WHERE id=$1`, [w.gift]);

  // $100 shared three ways at 33.33%, and a cent given back: still to the cent, never above the share.
  const t = await world(who => who.slice(0, 3).map(donorId => ({ donorId, pct: 33.33 })), 100, ["Ida Moss", "Jo Pell", "Kit Rowe", "Lu Sand"]);
  await refund(t.gift, 0.01);
  await right("a cent refunded of $100 shared three ways", t, [3333, 3333, 3333, 9999]);

  // Item 4: what the gift form sends. Nothing about the credits when they weren't touched; otherwise the one replaced, by its own id.
  const f = await world(who => [{ donorId: who[1], amount: 50 }, { donorId: who[2], pct: 25 }], 120, ["Meg Orr", "Ned Pike", "Oz Reed", "Pia Stone"]);
  const x0 = (await get(`/gifts/${f.gift}/extras`)).softCredits;
  const before = JSON.stringify(await stored(f));
  await api("PUT", `/gifts/${f.gift}/extras`, tok, { tribute: { type: "in_honor", name: "Lou Finch" } });
  ok("FIX-213: a tribute added to a gift leaves both its credits as they were", JSON.stringify(await stored(f)) === before, await stored(f));
  const first = x0[0], other = x0[1];
  const r = await api("PUT", `/gifts/${f.gift}/extras`, tok, { replacesCredit: first.id, softCredits: [{ donorId: f.who[0], amount: 40 }] });
  const after = await stored(f), kept = after.find(x => x.donor_id === other.donorId), had = JSON.parse(before).find(x => x.donor_id === other.donorId);
  ok("FIX-213: changing one credit keeps the other, a share still a share", r.status === 200 && after.length === 2 && JSON.stringify(kept) === JSON.stringify(had)
    && c((after.find(x => x.donor_id === f.who[0]) || {}).amount) === 4000, { status: r.status, before, after });
  const gone = (await get(`/gifts/${f.gift}/extras`)).softCredits.find(x => x.donorId === f.who[0]);
  await api("PUT", `/gifts/${f.gift}/extras`, tok, { replacesCredit: gone.id, softCredits: [] });
  const last = await stored(f);
  ok("FIX-213: taking one credit off keeps the other", last.length === 1 && JSON.stringify(last[0]) === JSON.stringify(had), last);
}
module.exports = { fix213Checks, plainCredits };
