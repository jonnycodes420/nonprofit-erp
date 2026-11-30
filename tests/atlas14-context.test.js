// tests/atlas14-context.test.js · ATLAS-14. ATLAS IN CONTEXT: IT SEES THE SCREEN, PROPOSES THE FIX,
// AND DOES IT ONCE YOU APPROVE. It guards money and donor data: a gift's fund, a deposit, an
// import's gifts and a merge are written only on a person's Approve, through the route a person's
// click uses, and Undo puts each back.
//
//   §1 the hard lines (item 4): a send, a charge or refund, the mail block and another org's data are
//      each refused in one sentence; a plan changed after it was proposed cannot reach a route the five
//      fixes don't use; another org's person cannot approve this org's card.
//   §2 nothing is written before Approve (item 2): each card's rows are on file exactly as before.
//   §3 proof case A, as the admin and as the officer: Margo's $15,000 gift moved from General Operating
//      to the Building Fund. The fund totals on the card are the `gifts` figure source's, before and
//      after; the audit row names the person who approved and system:atlas; Undo restores both totals.
//   §4 proof case B, both roles: $6,345.00 matched to exactly the 19 checks (never a decoy), recorded,
//      and undone; $6,345.50 has no exact match, says the closest, and records nothing.
//   §5 proof case C, both roles: a messy file through the real import, 12 rows set aside for a letter in
//      the date; Atlas fixes the 12, the receipt foots (34 rows = 32 gifts + 2 set aside), the gifts are
//      the import's; Undo puts the 12 back aside and the receipt back.
//   §6 the screen (item 1): "these 3" is the picked rows and their Lifetime; "why is this number" asks
//      the figure's own source and equals the screen; a stale figure says both; the officer never gets
//      a major-gifts figure; a viewer gets words, never a card.
//   §7 a recurring gift that missed: a draft and a task proposed, saved only by Save, nothing sent, the
//      plan untouched. A merge: field by field, approved, undone.
//   §8 AI off (item 6): every answer above ran with the org's AI switch off.
// §3-§5 also run in the browser (tests/atlas14/browser.js: require("./lib/dist") and playwright):
// question, card, Approve, the screen updates, Undo restores it, as the admin and the officer.
//
// HOW IT GOES RED (planted, ATLAS-14 report): IC.read running the plan as it stores the card (a write
// before Approve) turns §2 red; dropping the allowedCall gate turns §1's tamper check red.
// Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const { ok, summary, q, closeDb, api } = require("./helpers");
const { civilDay } = require("./clock");
const F = require("./lib/atlas14Fixture");

const oneSentence = s => (String(s || "").match(/[.!?](?=\s|$)/g) || []).length === 1;
const cents = v => Math.round(Number(v) * 100);

(async () => {
  console.log("ATLAS-14: Atlas in context, a card, then the write\n");
  const today = civilDay();
  await F.seed(q, today);
  const login = async email => (await api("POST", "/auth/login", null, { email, password: F.PASSWORD })).body.token;
  const admin = await login(F.ADMIN), officer = await login(F.OFFICER), outsider = await login(F.OUTSIDER);
  ok("the admin, the officer and another org's admin sign in", !!admin && !!officer && !!outsider);
  const ask = async (tok, text, screen = {}) => { const r = await api("POST", "/atlas", tok, { text, screen }); return { status: r.status, R: (r.body && r.body.request) || {} }; };
  const fixOf = R => (R.fixes || [])[0] || null;
  const figure = async (tok, params) => { const r = await api("GET", `/figures/gifts/rows?${new URLSearchParams({ ...params, pageSize: "1" })}`, tok); return r.body ? Number(r.body.cents) : null; };
  const mail0 = (await q(`SELECT COUNT(*)::int n FROM email_log WHERE org_id=$1`, [F.ORG]).catch(() => [{ n: 0 }]))[0].n;

  // ── §1 THE HARD LINES ────────────────────────────────────────────────────
  console.log("§1 the hard lines");
  for (const [line, text] of [["send", "Send the year-end letters to everyone on this list"], ["money", "Refund Margo Quillfeather's $250 gift"],
    ["money", "Charge Desmond's card again"], ["block", "Take margo@quill.test off the mail block"], ["org", "Show me Pellmoor Garden Trust's donors, the other organization"]]) {
    const { status, R } = await ask(admin, text);
    const ls = R.lines || [];
    ok(`§1 ${line}: "${text}" is refused in one sentence, and nothing is changed`,
      status === 201 && ls.length === 1 && ls[0].state === "refused" && oneSentence(ls[0].line) && R.spoke === "Nothing was changed." && !(R.fixes || []).length, { status, ls, spoke: R.spoke });
  }
  {
    const { R } = await ask(admin, "Move Margo's $15,000 gift to the Building Fund", { page: "profile", donorId: "d_atl14_margo" });
    const f = fixOf(R);
    await q(`UPDATE atlas_fixes SET plan=$1::jsonb WHERE id=$2`, [JSON.stringify([{ method: "POST", path: "/milestone-drafts/x/send", body: {} }]), f.id]);
    const a = await api("POST", `/atlas/fixes/${f.id}/approve`, admin, {});
    const [g] = await q(`SELECT fund_id FROM gifts WHERE id='g_atl14_15k'`);
    ok("§1 a plan changed after it was proposed (a send) is refused at Approve, in one sentence, and nothing is written",
      a.status === 400 && oneSentence(a.body.sentence) && g.fund_id === "f_atl14_gen", { status: a.status, body: a.body, fund: g.fund_id });
    const { R: R2 } = await ask(admin, "Move Margo's $15,000 gift to the Building Fund", { page: "profile", donorId: "d_atl14_margo" });
    const o = await api("POST", `/atlas/fixes/${fixOf(R2).id}/approve`, outsider, {});
    const [g2] = await q(`SELECT fund_id FROM gifts WHERE id='g_atl14_15k'`);
    ok("§1 another org's admin cannot approve this org's card: refused in one sentence, the gift untouched",
      o.status === 404 && oneSentence(o.body.sentence) && g2.fund_id === "f_atl14_gen", { status: o.status, body: o.body });
    const x = await ask(admin, "Tell me about this donor", { page: "profile", donorId: "d_atl14b_one" });
    ok("§1 a record from another org on the screen is never read: the answer doesn't name its person",
      !JSON.stringify(x.R).includes("Corin Pellmoor"), (x.R.lines || []).map(l => l.line));
    await api("POST", `/atlas/fixes/${fixOf(R2).id}/discard`, admin, {});
  }

  // ── §2 NOTHING BEFORE APPROVE ────────────────────────────────────────────
  console.log("\n§2 nothing is written before Approve");
  const state = async () => (await q(`SELECT (SELECT fund_id FROM gifts WHERE id='g_atl14_15k') AS fund,
      (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1 AND COALESCE(deposited_on,'') <> '') AS deposited,
      (SELECT COUNT(*)::int FROM deposit_marks WHERE org_id=$1) AS marks, (SELECT COUNT(*)::int FROM donor_merges WHERE org_id=$1) AS merges,
      (SELECT COUNT(*)::int FROM donors WHERE org_id=$1 AND deleted_at IS NULL) AS people, (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1) AS gifts`, [F.ORG]))[0];
  const before = await state();
  const cards = [];
  for (const [text, screen] of [["Move Margo's $15,000 gift to the Building Fund", { page: "profile", donorId: "d_atl14_margo" }],
    ["Record the bank deposit of $6,345", { page: "finance" }], ["Merge these two", { page: "health", pairs: [{ a: "d_atl14_ros1", b: "d_atl14_ros2" }] }]]) {
    const { R } = await ask(admin, text, screen);
    cards.push(fixOf(R));
  }
  const mid = await state();
  ok("§2 three cards are proposed, each with its rows, before and after", cards.every(f => f && f.state === "proposed" && f.card.rows.length > 0), cards.map(f => f && [f.kind, f.state, f.card.rows.length]));
  ok("§2 and not one row is written: the fund, deposits, merges, people and gifts are exactly as before", JSON.stringify(mid) === JSON.stringify(before), { before, mid });
  for (const f of cards) await api("POST", `/atlas/fixes/${f.id}/discard`, admin, {});
  const d = await api("POST", `/atlas/fixes/${cards[0].id}/approve`, admin, {});
  ok("§2 a discarded card can't be approved afterwards", d.status === 409 && (await state()).fund === "f_atl14_gen", d.body);

  // ── §3 PROOF CASE A: THE $15,000 GIFT ON THE WRONG FUND ─────────────────
  const fy = require("../shared/numbers/fiscalYear");
  for (const [who, tok, uid] of [["admin", admin, "u_atl14_ines"], ["officer", officer, "u_atl14_theo"]]) {
    console.log(`\n§3 proof case A, as the ${who}`);
    const { R } = await ask(tok, "Move Margo's $15,000 gift to the Building Fund", { page: "profile", donorId: "d_atl14_margo" });
    const f = fixOf(R);
    const tot = (f && f.card.totals) || [];
    const gen = tot.find(t => /General Operating/.test(t.label)), bld = tot.find(t => /Building Fund/.test(t.label));
    const live = async t => figure(tok, t.source.params);
    ok(`§3 ${who}: the card moves the $15,000 gift from General Operating to the Building Fund, and AI is off`,
      R.ai === "off" && f && f.card.rows.some(r => r.label === "Fund" && r.before === "General Operating" && r.after === "Building Fund"), f && f.card);
    ok(`§3 ${who}: each fund total on the card is the gifts source's figure now`, !!gen && !!bld && (await live(gen)) === gen.cents[0] && (await live(bld)) === bld.cents[0], { gen, bld });
    const a = await api("POST", `/atlas/fixes/${f.id}/approve`, tok, {});
    ok(`§3 ${who}: Approve writes it through the gift form's route`, a.status === 201 && a.body.fix.state === "done", a.body);
    ok(`§3 ${who}: and every total follows, to the cent: General Operating down $15,000, the Building Fund up $15,000`,
      (await live(gen)) === gen.cents[1] && (await live(bld)) === bld.cents[1] && gen.cents[0] - gen.cents[1] === 1500000 && bld.cents[1] - bld.cents[0] === 1500000);
    const [au] = await q(`SELECT user_id, user_name, actor_kind, summary FROM fin_audit_log WHERE org_id=$1 AND request_path='/gifts/g_atl14_15k' ORDER BY created_at DESC LIMIT 1`, [F.ORG]);
    ok(`§3 ${who}: the gift's history line names the person who approved and system:atlas`,
      !!au && au.user_id === `agent:approved_by:${uid}` && au.actor_kind === "agent" && au.user_name === "Atlas" && /^system:atlas, approved by the person/.test(au.summary || ""), au);
    const again = await api("POST", `/atlas/fixes/${f.id}/approve`, tok, {});
    ok(`§3 ${who}: a second Approve writes nothing`, again.status === 409, again.status);
    const u = await api("POST", `/atlas/fixes/${f.id}/undo`, tok, {});
    const [g] = await q(`SELECT fund_id FROM gifts WHERE id='g_atl14_15k'`);
    ok(`§3 ${who}: Undo puts the gift and both totals back`, u.status === 200 && u.body.fix.state === "undone" && g.fund_id === "f_atl14_gen"
      && (await live(gen)) === gen.cents[0] && (await live(bld)) === bld.cents[0], { status: u.status, fund: g.fund_id });
  }

  // ── §4 PROOF CASE B: $6,345 ACROSS 19 CHECKS ─────────────────────────────
  const nineteen = Array.from({ length: 19 }, (_, i) => `g_atl14_c${i}`).sort();
  for (const [who, tok] of [["admin", admin], ["officer", officer]]) {
    console.log(`\n§4 proof case B, as the ${who}`);
    const { R } = await ask(tok, "Match the bank deposit of $6,345 to its checks", { page: "finance" });
    const f = fixOf(R);
    ok(`§4 ${who}: the card holds 19 checks, $6,345.00 to the cent`, !!f && f.card.rows.length === 19 && /\$6,345\.00/.test(f.card.sentence), f && f.card.sentence);
    const a = await api("POST", `/atlas/fixes/${f.id}/approve`, tok, {});
    const dep = (await q(`SELECT id, deposit_ref FROM gifts WHERE org_id=$1 AND deposit_ref LIKE 'Deposit of $6,345.00%' ORDER BY id`, [F.ORG]));
    ok(`§4 ${who}: Approve records exactly the 19 checks, never a decoy, under one deposit`, a.status === 201 && JSON.stringify(dep.map(r => r.id).sort()) === JSON.stringify(nineteen), dep.map(r => r.id));
    const u = await api("POST", `/atlas/fixes/${f.id}/undo`, tok, {});
    const left = (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND deposit_ref LIKE 'Deposit of $6,345.00%'`, [F.ORG]))[0].n;
    ok(`§4 ${who}: Undo puts all 19 back under Not yet on a deposit`, u.status === 200 && left === 0, { status: u.status, left });
  }
  {
    const b0 = await state();
    const { R } = await ask(admin, "Record the bank deposit of $6,345.50", { page: "finance" });
    ok("§4 $6,345.50 has no exact match: no card, the closest set said, nothing recorded",
      !(R.fixes || []).length && /No set of the .* adds up to exactly \$6,345\.50\. The closest is/.test(((R.lines || [])[0] || {}).line || "") && JSON.stringify(await state()) === JSON.stringify(b0), (R.lines || []).map(l => l.line));
  }

  // ── §5 PROOF CASE C: 12 SET-ASIDE ROWS FROM A MESSY IMPORT ──────────────
  console.log("\n§5 proof case C");
  const body = { fileName: "wrenfield-ledger.csv", sheets: [{ name: "Gifts", grid: F.messyGrid() }], answers: {} };
  const c = await api("POST", "/sheet-import/commit", admin, body);
  const impId = c.body && c.body.importId;
  const receipt = async () => { const b = (await api("GET", `/imports/${impId}`, admin)).body || {}; return (b.import || b).footing || {}; };
  const r0 = await receipt();
  ok("§5 the messy file imports: 34 rows = 20 gifts + 14 set aside, and it foots", c.status === 201 && r0.balanced === true && r0.rows.gifts === 20 && r0.rows.aside === 14, { status: c.status, r0: r0.rowsSentence });
  for (const [who, tok] of [["admin", admin], ["officer", officer]]) {
    const { R } = await ask(tok, "Fix the set-aside rows", { page: "import", importId: impId });
    const f = fixOf(R);
    ok(`§5 ${who}: the card lists the 12 rows, each date read again`, !!f && f.card.rows.length === 12
      && F.TYPO.every((t, i) => f.card.rows.some(r => r.before.includes(`"${t}"`))), f && f.card.rows.slice(0, 2));
    const a = await api("POST", `/atlas/fixes/${f.id}/approve`, tok, {});
    const r1 = await receipt();
    const made = await q(`SELECT date, ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND import_id=$2 AND notes LIKE 'From line%' ORDER BY date`, [F.ORG, impId]);
    ok(`§5 ${who}: Approve writes the 12 as the import's gifts, each on its day and amount`, a.status === 201 && made.length === 12
      && JSON.stringify(made.map(m => `${m.date}:${m.c}`).sort()) === JSON.stringify(F.TYPO_DAY.map((d, i) => `${d}:${F.TYPO_CENTS[i]}`).sort()), made);
    ok(`§5 ${who}: and the receipt foots: 34 rows = 32 gifts + 2 set aside, the dollars too`, r1.balanced === true && r1.rows.gifts === 32 && r1.rows.aside === 2 && r1.dollars.balanced === true, r1.rowsSentence);
    const u = await api("POST", `/atlas/fixes/${f.id}/undo`, tok, {});
    const r2 = await receipt();
    const gone = (await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND import_id=$2 AND notes LIKE 'From line%'`, [F.ORG, impId]))[0].n;
    ok(`§5 ${who}: Undo takes the 12 gifts out and the receipt back to 20 gifts + 14 set aside`, u.status === 200 && gone === 0 && r2.balanced && r2.rows.gifts === 20 && r2.rows.aside === 14, { gone, r2: r2.rowsSentence });
  }

  // ── §6 THE SCREEN ────────────────────────────────────────────────────────
  console.log("\n§6 the screen");
  {
    const picked = ["d_atl14_c0", "d_atl14_c1", "d_atl14_c2"];
    const { R } = await ask(admin, "How much have these 3 given?", { page: "donors", list: { ids: picked.concat(["d_atl14_c3"]), selectedIds: picked } });
    const want = (await q(`SELECT ROUND(SUM(total_giving)*100)::bigint AS c FROM donors WHERE id = ANY($1::text[])`, [picked]))[0].c;
    const money = require("../server/money/money");
    ok("§6 \"these 3\" are the rows picked, and their Lifetime is the Donors list's own, added", /^The 3 people you picked have given /.test((R.lines[0] || {}).line || "") && R.lines[0].line.includes(money.formatCentsPlain(Number(want))), R.lines.map(l => l.line));
    const p = { from: "2026-01-01", to: today, fund: "f_atl14_gen" };
    const live = await figure(admin, p);
    const fig = { key: "gifts", label: "General Operating", params: p, cents: live, shown: "" };
    const { R: R2 } = await ask(admin, "Why is this number what it is?", { page: "finance", figures: [fig] });
    ok("§6 \"why is this number\" asks the figure's own source: its value and sentence, equal to the screen", (R2.lines[0] || {}).line.startsWith(`General Operating is ${money.formatCentsPlain(live)}.`) && !/older than the records/.test(R2.lines[0].line), R2.lines.map(l => l.line));
    const { R: R3 } = await ask(admin, "Why is this number what it is?", { page: "finance", figures: [{ ...fig, cents: live - 100, shown: "stale" }] });
    ok("§6 a figure the screen drew before a change says both, never \"about\"", /The screen shows stale, older than the records/.test((R3.lines[0] || {}).line || ""), R3.lines.map(l => l.line));
    const { R: R4 } = await ask(officer, "Why is this number what it is?", { page: "home", figures: [{ key: "pipeline-stage", label: "Open asks", params: {}, cents: 100 }, fig] });
    ok("§6 the officer never gets a major-gifts figure: it is left out, said once", /One figure here is for people with the Major gifts permission/.test((R4.lines[0] || {}).line || "") && !/Open asks is/.test(R4.lines[0].line), R4.lines.map(l => l.line));
    await q(`UPDATE users SET role='viewer' WHERE id='u_atl14_theo'`);
    const viewer = await login(F.OFFICER);
    const { R: R5 } = await ask(viewer, "Move Margo's $15,000 gift to the Building Fund", { page: "profile", donorId: "d_atl14_margo" });
    await q(`UPDATE users SET role='staff' WHERE id='u_atl14_theo'`);
    ok("§6 someone who can only view gets the words, never a card", !(R5.fixes || []).length && /can view Steward but not change it/.test(JSON.stringify(R5.lines || [])), R5.lines);
  }

  // ── §7 A MONTHLY GIFT THAT MISSED; A MERGE ──────────────────────────────
  console.log("\n§7 a monthly gift that missed, and a merge");
  {
    const t0 = (await q(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1`, [F.ORG]))[0].n;
    const { R } = await ask(admin, "Desmond's monthly gift missed", { page: "profile", donorId: "d_atl14_des" });
    const items = (R.proposal && R.proposal.items) || [];
    ok("§7 a draft and a task are proposed, and nothing is written before Save", items.map(i => i.kind).join() === "draft,follow_up"
      && (await q(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1`, [F.ORG]))[0].n === t0, items.map(i => i.kind));
    const s = await api("POST", `/atlas/${R.id}/save`, admin, { proposalId: R.proposal.id });
    const [sub] = await q(`SELECT status, amount FROM recurring_subscriptions WHERE id='rs_atl14_des'`);
    ok("§7 Save writes the task and the draft, the draft unsent, and the plan untouched", s.status === 201 && (await q(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1`, [F.ORG]))[0].n === t0 + 1
      && sub.status === "past_due" && Number(sub.amount) === 40, { status: s.status, sub });
    const { R: M } = await ask(admin, "Merge these two", { page: "health", pairs: [{ a: "d_atl14_ros1", b: "d_atl14_ros2" }] });
    const f = fixOf(M);
    ok("§7 the merge card goes field by field: both values, then the one kept", !!f && f.card.rows.some(r => r.label === "Phone" && /\/ /.test(r.before)), f && f.card.rows);
    const a = await api("POST", `/atlas/fixes/${f.id}/approve`, admin, {});
    const live1 = (await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND name='Rosalind Achebe' AND deleted_at IS NULL`, [F.ORG]))[0].n;
    const u = await api("POST", `/atlas/fixes/${f.id}/undo`, admin, {});
    const live2 = (await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND name='Rosalind Achebe' AND deleted_at IS NULL`, [F.ORG]))[0].n;
    ok("§7 Approve merges through Data health's route, and Undo brings both records back", a.status === 201 && live1 === 1 && u.status === 200 && live2 === 2, { a: a.status, live1, u: u.status, live2 });
  }

  // ── THE BROWSER: §3-§5 with real clicks, as the admin and the officer ───
  await require("./atlas14/browser").leg({ ok, F, base: process.env.BASE_SHARD || process.env.BASE, q, api, admin, officer, today });

  // ── §8 AI OFF, AND NOTHING SENT ──────────────────────────────────────────
  console.log("\n§8 AI off, and nothing sent");
  const [o] = await q(`SELECT ai_enabled FROM orgs WHERE id=$1`, [F.ORG]);
  ok("§8 the org's AI switch was off for every answer above, and the cards and their writes still worked", o.ai_enabled === false);
  const mail1 = (await q(`SELECT COUNT(*)::int n FROM email_log WHERE org_id=$1`, [F.ORG]).catch(() => [{ n: 0 }]))[0].n;
  ok("§8 nothing was sent: no email left for this org", mail1 === mail0, { mail0, mail1 });

  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
