// tests/atlas17-boundaries.test.js · ATLAS-17. ATLAS ANSWERS ONLY FOR THE ORG YOU'RE IN, RANKS PEOPLE AND
// ORGANIZATIONS ALIKE, AND A MONDAY QUESTION GETS A MONDAY ANSWER.
//
// Invariant: Atlas never presents the signed-in org's figures as another organization's, ranks people and
// organizations alike, and answers a summary question by assembling the figures it already answers one at a time.
//
// Reproduced on the walk org's shape before the fix (staging, read-only SQL for the data; locally on this fixture
// for the answers): "How much did Harborlight raise this year?" said the walk org's own figure with a check and
// never named it; "Who is our biggest donor?" was read as a person named "our biggest donor" ("I couldn't find our
// biggest donor in Steward. Add them first"), while an organization added by hand (kind empty, like the walk org's
// "Fenwick Holdings, Inc.") tops the Donors page; "Give me a briefing" / "How are we doing?" were refused, and
// "How many tasks are overdue, and how many thank-yous are waiting?" answered only the first half.
//
// Here, on an org of its own (made-up people, fiscal year from July), beside a second org with its own gift:
//   §1  a question that names the other org, in three wordings, as the admin and as the officer: every line names
//       the signed-in org, none is a done answer (no green check), and the other org's figure is never said.
//   §2  "Who is our biggest donor?" names the organization the Donors page sorts first by Lifetime, with its figure;
//       by fiscal year it is Reports > Top donors' first row; the one organization rule counts it.
//   §3  a briefing in three wordings has every facet, each the figure the single question gives; a question in two
//       known parts answers both.
// Planted defects (each turns a section red): otherOrg.read returning null is §1's (today's answer); a ranking that
// skips organization records (biggestDonor.js reading only people) is §2's; briefing.read returning null is §3's.
"use strict";
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, q, closeDb, api, login } = require("./helpers");
const CLOCK = require("./clock");

const ORG = "org_atlas17", OTHER = "org_atlas17_other";
const ORG_NAME = "Atlas Seventeen Walk (test)", OTHER_NAME = "Quillmere Youth Collective";
const PASSWORD = "loadtest1234";
const ADMIN = "atlas17-admin@fixture.test", OFFICER = "atlas17-officer@fixture.test", OTHER_ADMIN = "atlas17-other@fixture.test";
const usd = c => "$" + (Math.round(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
// "Nothing was raised in January so far" is $0: on the 1st of a month the single question says it in words.
const centsIn = s => { if (/^Nothing was raised in /.test(String(s || ""))) return 0; const m = /\$([\d,]+(?:\.\d{2})?)/.exec(String(s || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

async function ask(tok, text, followsId) {
  const r = await fetch(BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ text, ...(followsId ? { followsId } : {}) }) });
  const b = await r.json().catch(() => ({}));
  const req = b.request || {};
  return { id: req.id, ai: req.ai, raw: req, rows: req.lines || [], lines: (req.lines || []).map(l => String(l.line || "")) };
}

async function wipe(id) {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
}

async function seed() {
  await wipe(ORG); await wipe(OTHER);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json,created_at)
           VALUES ($1,$2,'atlas17-walk',1,'active','team','America/New_York',$3, NOW() - INTERVAL '3 years'),
                  ($4,$5,'quillmere-youth',1,'active','team','America/New_York',$3, NOW() - INTERVAL '3 years')`,
    [ORG, ORG_NAME, JSON.stringify({ fiscal_year_start_month: 7 }), OTHER, OTHER_NAME]);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_a17_admin',$1,$2,$3,'Wren Walker','admin'),('u_a17_off',$1,$4,$3,'Odile Officer','staff'),('u_a17_other',$5,$6,$3,'Oren Other','admin')`,
    [ORG, ADMIN, hash, OFFICER, OTHER, OTHER_ADMIN]);
  const tok = await login(ADMIN, PASSWORD), off = await login(OFFICER, PASSWORD), oth = await login(OTHER_ADMIN, PASSWORD);
  const person = async (t, name, extra = {}) => {
    const r = await api("POST", "/donors", t, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.+|\.+$/g, "")}@fixture.invalid`, ...extra });
    const id = r.body && (r.body.id || (r.body.donor && r.body.donor.id));
    if (!id) throw new Error("person not made: " + JSON.stringify(r.body).slice(0, 200));
    return id;
  };
  const give = async (t, donorId, amount, date) => {
    const r = await api("POST", `/donors/${donorId}/gifts`, t, { type: "one-time", amount, date, method: "check" });
    const g = r.body && (r.body.gift || r.body);
    if (!g || !g.id) throw new Error("gift not recorded: " + JSON.stringify(r.body).slice(0, 200));
    return g.id;
  };
  // The other org: one gift of its own, an amount nothing in this org adds up to.
  const q1 = await person(oth, "Ottilie Quillmere");
  await give(oth, q1, 7777.77, CLOCK.dayOffset(-4));
  // This org: the organization added by hand (no kind, as the walk org's Fenwick was), a second one, and people.
  const P = {};
  P.Fenwick = await person(tok, "Fenwick Holdings, Inc.");
  P.Wrenfield = await person(tok, "Wrenfield Boatworks");
  for (const nm of ["Ansel Quillfeather", "Bettina Marrowby", "Cosima Thistlewood", "Dorian Hapsworth"]) P[nm.split(" ")[0]] = await person(tok, nm);
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '3 years' WHERE org_id=$1`, [ORG]);
  for (let i = 0; i < 6; i++) await give(tok, P.Fenwick, 2000, CLOCK.dayOffset(-400 - i * 20));
  await give(tok, P.Fenwick, 500, CLOCK.dayOffset(-2));
  for (let i = 0; i < 2; i++) await give(tok, P.Wrenfield, 1500, CLOCK.dayOffset(-300 - i * 20));
  await give(tok, P.Ansel, 900, CLOCK.dayOffset(-12));
  await give(tok, P.Ansel, 300, CLOCK.dayOffset(-420));
  // Two gifts on one day from one person: one thank-you draft for both (so drafts and gifts differ).
  await give(tok, P.Bettina, 40, CLOCK.dayOffset(-3));
  await give(tok, P.Bettina, 60, CLOCK.dayOffset(-3));
  await give(tok, P.Cosima, 75, CLOCK.dayOffset(-1));
  const task = async (title, due, extra = {}) => { const r = await api("POST", "/tasks", tok, { title, due, type: "call", ...extra }); if (!(r.body && (r.body.id || (r.body.task && r.body.task.id)))) throw new Error("task: " + JSON.stringify(r.body).slice(0, 200)); };
  await task("Call Ansel", CLOCK.dayOffset(-5), { donorId: P.Ansel });
  await task("Call Bettina", CLOCK.dayOffset(-2), { donorId: P.Bettina });
  await task("Plan spring", CLOCK.dayOffset(9));
  const pl = await api("POST", `/donors/${P.Dorian}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: CLOCK.dayOffset(-60), method: "check" });
  if (!(pl.body && pl.body.id)) throw new Error("offline plan: " + JSON.stringify(pl.body).slice(0, 200));
  return { tok, off, P, person, give };
}

(async () => {
  console.log("ATLAS-17: Atlas answers only for the org you're in, ranks people and organizations alike, and briefs from the figures it already answers\n");
  const F = await seed();

  // ── §1 ANOTHER ORG NAMED ────────────────────────────────────────────────
  const own = await ask(F.tok, "How much did we raise this fiscal year?");
  const ownCents = centsIn(own.lines[0]);
  ok("§1 the fixture's own fiscal year has a figure to compare with", ownCents > 0 && own.ai === "off", own.lines);
  const words = ["How much did Quillmere raise this year?", "How many donors does Quillmere Youth Collective have?", "What has quillmere-youth raised this fiscal year?"];
  const bad = [];
  for (const tok of [F.tok, F.off]) for (const w of words) {
    const r = await ask(tok, w);
    const all = r.lines.join(" ");
    if (!r.lines.length || r.lines.some(l => !l.includes(ORG_NAME))) bad.push(`${w}: a line lacks "${ORG_NAME}" — ${all}`);
    if (r.rows.some(l => l.state === "done")) bad.push(`${w}: a line is a done answer (green check) — ${all}`);
    if (/7,777/.test(all)) bad.push(`${w}: the other org's figure was said — ${all}`);
    if (/\$/.test(all) && centsIn(all) !== ownCents) bad.push(`${w}: a figure that is not this org's fiscal year (${usd(ownCents)}) — ${all}`);
  }
  ok(`§1 three wordings naming another org, admin and officer: every line names "${ORG_NAME}", none is checked done, nothing of theirs is said`, bad.length === 0, bad.slice(0, 4));
  const mine = await ask(F.tok, "How much did Atlas Seventeen Walk raise this fiscal year?");
  ok("§1 naming her own org is not another org", !mine.lines.some(l => /I can only answer for/.test(l)), mine.lines);

  // ── §2 THE BIGGEST DONOR ────────────────────────────────────────────────
  const page = (await api("GET", "/donors?sort=lifetime&dir=desc&limit=1", F.tok)).body.donors[0];
  ok("§2 the Donors page sorted by Lifetime puts the organization added by hand first", page && page.name === "Fenwick Holdings, Inc.", page && page.name);
  const bbad = [];
  for (const tok of [F.tok, F.off]) for (const w of ["Who is our biggest donor?", "Who's our top donor?", "Who has given the most?"]) {
    const r = await ask(tok, w);
    if (!/^Your biggest donor by lifetime giving is Fenwick Holdings, Inc\.: /.test(r.lines[0] || "") || centsIn(r.lines[0]) !== Math.round(Number(page.total_giving) * 100)) bbad.push(`${w}: ${r.lines.join(" | ")}`);
  }
  ok("§2 \"Who is our biggest donor?\" in three wordings, admin and officer: the organization, with the Donors page's Lifetime", bbad.length === 0, bbad);
  const top = (await api("GET", "/reports/top-donors?scope=period&limit=1", F.tok)).body.rows[0];
  const fy = await ask(F.tok, "Who is our biggest donor this fiscal year?");
  ok("§2 by fiscal year it is Reports > Top donors' first row, said with its dates", top && (fy.lines[0] || "").includes(`is ${top.name}: ${usd(Math.round(top.total * 100))}`) && /July 1, \d{4} to/.test(fy.lines[0]), { top, line: fy.lines[0] });
  const ORGQ = require("../shared/numbers/isOrganization");
  const kinds = await q(`SELECT name, ${ORGQ.IS_ORGANIZATION("d")} AS org FROM donors d WHERE org_id=$1 ORDER BY name`, [ORG]);
  const isOrg = Object.fromEntries(kinds.map(k => [k.name, k.org]));
  ok("§2 the one organization rule counts both organizations with no kind stated (Fenwick, Wrenfield Boatworks), and no person", isOrg["Fenwick Holdings, Inc."] === true && isOrg["Wrenfield Boatworks"] === true && isOrg["Ansel Quillfeather"] === false, isOrg);

  // ── §3 A BRIEFING IS THE FACETS, ASSEMBLED ──────────────────────────────
  const single = {
    "Donors": { q: "How many donors do we have?", re: /^([\d,]+) (?:person is|people are) on the Donors tab/, n: s => nIn(s, /^Donors: ([\d,]+) on the Donors tab/) },
    "Overdue tasks": { q: "How many tasks are overdue?", re: /^([\d,]+) tasks? (?:is|are) overdue/, n: s => nIn(s, /^Overdue tasks: ([\d,]+) tasks? overdue/) },
    "Thank-yous waiting": { q: "How many thank-yous are waiting?", re: /^([\d,]+) gifts? \(/, n: s => nIn(s, /^Thank-yous waiting: ([\d,]+) gifts?/) },
    "Money this month": { q: "How much did we raise this month?", money: true },
    "Money this fiscal year": { q: "How much did we raise this fiscal year?", money: true },
    "Recurring": { q: "How much do recurring gifts bring in a month?", money: true },
  };
  const want = {};
  for (const [label, s] of Object.entries(single)) { const r = await ask(F.tok, s.q); want[label] = s.money ? centsIn(r.lines[0]) : nIn(r.lines[0], s.re); }
  const sbad = [];
  const briefs = {
    "Give me a Monday morning briefing: donors, money this month, overdue tasks, thank-yous waiting.": ["Donors", "Money this month", "Overdue tasks", "Thank-yous waiting", "Who to call first"],
    "Give me a briefing": ["Donors", "Money this month", "Money this fiscal year", "Overdue tasks", "Thank-yous waiting", "Recurring", "Lapsed (LYBUNT)", "Goal", "Who to call first"],
    "How are we doing?": ["Donors", "Money this month", "Money this fiscal year", "Overdue tasks", "Thank-yous waiting", "Recurring", "Lapsed (LYBUNT)", "Goal", "Who to call first"],
  };
  for (const [w, labels] of Object.entries(briefs)) {
    const r = await ask(F.tok, w);
    for (const label of labels) {
      const line = r.lines.find(l => l.startsWith(label + ": "));
      if (!line) { sbad.push(`${w}: no "${label}" line — ${r.lines.join(" | ")}`); continue; }
      const s = single[label];
      if (s && (s.money ? centsIn(line) : s.n(line)) !== want[label]) sbad.push(`${w}: ${label} says ${line}, the single question says ${want[label]}`);
    }
    if (!/^Here's where things stand/.test(r.lines[0] || "")) sbad.push(`${w}: the opening line is not the template with AI off — ${r.lines[0]}`);
  }
  ok("§3 a briefing in three wordings: every facet, each the figure its single question gives, then who to call first", sbad.length === 0, sbad.slice(0, 4));
  const call = await ask(F.tok, "Give me a briefing");
  const callLine = call.lines.find(l => l.startsWith("Who to call first: ")) || "";
  const today = await ask(F.tok, "Who should I call first today?");
  const first3 = ((today.raw.lines || []).find(l => l.answer && l.answer.people) || {}).answer;
  ok("§3 \"Who to call first\" is the first three of \"Who should I call first today?\", in order", !!first3 && first3.people.slice(0, 3).every((p, i) => callLine.includes(`${i + 1}. ${p.name}`)), { callLine, first3: first3 && first3.people.map(p => p.name) });
  const two = await ask(F.tok, "How many tasks are overdue, and how many thank-yous are waiting?");
  ok("§3 a question in two known parts answers both, each its screen's",
    two.lines.some(l => (single["Overdue tasks"].n(l)) === want["Overdue tasks"]) && two.lines.some(l => single["Thank-yous waiting"].n(l) === want["Thank-yous waiting"]), two.lines);
  // AI on, staging 5 Dec: the model's opening came back with a preface and markdown. Only one plain sentence stands.
  const { cleanOpener } = require("../server/atlas/briefing");
  const seen = ["Here is the opening sentence: Your database shows strong donor activity alongside urgent outreach and acknowledgment work needing your attention.",
    "Here is a one-sentence opening for the briefing: --- **Your fundraising is moving forward, though several donors need personal outreach and a number of tasks and thank-yous are waiting for attention.**",
    "Giving is up 12% this month.", "Two things first. Then the rest."];
  const plain = "Giving is steady, and a few people are waiting on a call from you.";
  ok("§3 the AI opening sentence: staging's preface, markdown, a figure or two sentences fall back to the template; one plain sentence stands",
    seen.every(t => cleanOpener(t) === null) && cleanOpener(plain) === plain, seen.map(t => cleanOpener(t)));
  const person = await ask(F.tok, "Brief me on Ansel Quillfeather");
  ok("§3 a brief on one person is still that person's brief, never the org's briefing", !person.lines.some(l => /^Here's where things stand/.test(l)) && /Ansel Quillfeather/.test(person.lines.join(" ")), person.lines);

  // ── §4 FIX-77 ITEMS 2 AND 3: A BRIEFING ON PLANNED GIVING; A FOLLOW-UP WORKS ON THE LIST JUST GIVEN ───────────────
  // Staging (68f0a5df, the walker, AI on): "Brief me on planned giving" asked what planned giving meant (AI off: "I couldn't
  // find planned giving … Add them first"; with "for our organization", "planned giving for our in Steward"); "the first
  // three" after 1,583 lapsed donors answered from a fresh look-up of 50; Wave 14's "Name the sixth one." from 26.
  // Planted: the planned-giving TOPICS line removed is the brief's red; listFollow.read returning null is the follow-ups'.
  const L = [];
  const cities = ["Lexington", "Bowling Green", "Lexington", "Paducah", "Frankfort", "Lexington", "Covington", "Paducah", "Frankfort", "Covington", "Bowling Green", "Paducah"];
  for (let i = 0; i < 12; i++) {
    const nm = ["Aurelio", "Brisa", "Calloway", "Delphine", "Emrys", "Faustine", "Galen", "Henrietta", "Isolde", "Jasper", "Kestrel", "Linnea"][i] + " Pennywhistle";
    const id = await F.person(F.tok, nm, { city: cities[i] });
    await F.give(F.tok, id, 1200 - i * 50, CLOCK.dayOffset(-500 - i));
    L.push({ id, nm, city: cities[i] });
  }
  // Cosima: a $25,000 bequest, on a pipeline board at Cultivate, an open conversation; Dorian: marked estate giving.
  await q(`INSERT INTO planned_gifts (id, org_id, donor_id, type, estimated_value, date_indicated) VALUES ('pg_a17_1',$1,$2,'bequest',25000,$3)`, [ORG, F.P.Cosima, CLOCK.dayOffset(-30)]);
  await q(`UPDATE donors SET stage='cultivate', assigned_to='u_a17_admin' WHERE id=$1`, [F.P.Cosima]);
  await q(`INSERT INTO donor_designations (id, org_id, donor_id, kind) VALUES ('dd_a17_1',$1,$2,'estate')`, [ORG, F.P.Dorian]);
  // Her recent gift opened her one open thread (threads_one_open); its next step is the visit.
  const th = await q(`UPDATE threads SET next_step_label='Visit to talk about her bequest', due_date=$3 WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL RETURNING id`, [ORG, F.P.Cosima, CLOCK.dayOffset(6)]);
  if (th.length !== 1) throw new Error("Cosima has no open thread to give a next step");
  const pbad = [];
  for (const tok of [F.tok, F.off]) for (const w of ["Brief me on planned giving", "Brief me on planned giving for our organization", "Give me a briefing on our legacy giving", "Give me a briefing on planned giving for our board: what it is, why it matters for an organization like ours, and what first steps we should take.",
    // FIX-84 item 4: the wordings that missed it (one gave the whole-org briefing instead).
    "Planned giving briefing", "Could you give me a brief on planned giving?", "Tell me about our planned giving", "Where are we on planned giving?", "Brief me on planned gifts and bequests", "Brief me on planned giving this year"]) {
    const r = await ask(tok, w), all = r.lines.join(" ");
    if (/Add them first|couldn't find|for our in|what do you mean/i.test(all)) pbad.push(`${w}: a lookup, not a briefing — ${all}`);
    if (!/Planned giving: 2 people have a planned gift on file, 1 of them a bequest/.test(all)) pbad.push(`${w}: no Planned giving card line — ${all}`);
    if (!/Cosima Thistlewood \(Bequest, est\. \$25,000, indicated [A-Z][a-z]{2} \d+, \d{4}; stage Cultivate\)/.test(all) || !/Dorian Hapsworth \(Estate giving; (?:stage [A-Z][a-z]+|not on a pipeline board)\)/.test(all)) pbad.push(`${w}: expectancies and stages — ${all}`);
    if (!/Open conversations: 1 person with a planned gift on file has one open\. Cosima Thistlewood: Visit to talk about her bequest, due/.test(all) || !/Next step: Visit to talk about her bequest with Cosima Thistlewood\./.test(all)) pbad.push(`${w}: the open conversation and next step — ${all}`);
    if (!/What I can't see: a planned gift nobody has told you about/.test(all)) pbad.push(`${w}: what it can't see — ${all}`);
  }
  ok("§4 FIX-77 item 2: \"Brief me on planned giving\" in four wordings (staging's 'for our board: …' said 'planned giving for our in Steward'), admin and officer: the card, each expectancy and its stage, the open conversation and next step, and what it can't see; never a lookup", pbad.length === 0, pbad.slice(0, 3));
  const FR = require("../server/atlas/firstReaders");
  const br = FR.read("Brief me on planned giving", { all: [] });
  ok("§4 FIX-77 item 2: the briefing is read in code before any model (firstReaders), so AI on asks nothing back", !!br && br.kind === "briefing" && br.facets.includes("planned_people"), br);

  const lap = await ask(F.tok, "Who are our lapsed donors?");
  const lapRow = (lap.raw.lines || []).find(l => l.answer && Array.isArray(l.answer.people) && l.answer.people.length);
  const stored = lapRow ? (await q(`SELECT read FROM voice_memos WHERE id=$1`, [lap.id]))[0] : null;
  const ans = stored ? (typeof stored.read === "string" ? JSON.parse(stored.read) : stored.read).answers[lapRow.id] : null;
  const order = ans ? (ans.ids && ans.ids.length ? ans.ids : ans.people.map(p => p.donorId)) : [];
  const nameOf = Object.fromEntries((await q(`SELECT id, name, city FROM donors WHERE org_id=$1`, [ORG])).map(r => [r.id, r]));
  ok("§4 FIX-77 item 3: the lapsed list has the twelve, more than the ten it names", !!ans && order.length >= 12 && ans.count >= 12 && ans.people.length === 10, { count: ans && ans.count, ids: order.length, lines: lap.lines });
  const sixth = await ask(F.tok, "Name the sixth one.", lap.id);
  ok("§4 FIX-77 item 3: \"Name the sixth one.\" names the sixth on that list, in its order", (sixth.lines[0] || "").startsWith(`The sixth on that list is ${nameOf[order[5]] && nameOf[order[5]].name}.`), { want: nameOf[order[5]] && nameOf[order[5]].name, got: sixth.lines });
  const twelfth = await ask(F.tok, "You told me earlier there were twelve. Name number 12.", lap.id);
  ok("§4 FIX-77 item 3: past the ten named, \"number 12\" is read from the list's own order", (twelfth.lines[0] || "").includes(`is ${nameOf[order[11]] && nameOf[order[11]].name}.`) && /on that list \("Who are our lapsed donors"\), in its order/.test(twelfth.lines[0] || ""), { want: nameOf[order[11]] && nameOf[order[11]].name, got: twelfth.lines });
  const three = await ask(F.tok, "the first three", lap.id);
  const tAns = ((three.raw.lines || []).find(l => l.answer && l.answer.people) || {}).answer;
  ok("§4 FIX-77 item 3: \"the first three\" is that list's first three, and its footer says 3, never a fresh count", !!tAns && tAns.count === 3 && tAns.more === 0 && tAns.people.map(p => p.donorId).join() === order.slice(0, 3).join(), { ans: tAns && { count: tAns.count, more: tAns.more }, lines: three.lines });
  const lex = await ask(F.tok, "just the ones in Lexington", lap.id);
  const lexWant = order.filter(id => nameOf[id] && nameOf[id].city === "Lexington");
  const lAns = ((lex.raw.lines || []).find(l => l.answer && l.answer.people) || {}).answer;
  ok("§4 FIX-77 item 3: \"just the ones in Lexington\" keeps that list to Lexington, in its order, and its footer agrees with its line",
    lexWant.length === 3 && !!lAns && lAns.count === 3 && lAns.people.map(p => p.donorId).join() === lexWant.join() && new RegExp(`^Of the ${order.length} people on that list \\("Who are our lapsed donors"\\), 3 are in Lexington: `).test(lex.lines[0] || ""), { want: lexWant.map(id => nameOf[id].name), lines: lex.lines, count: lAns && lAns.count });
  const lone = await ask(F.tok, "Name the sixth one.");
  ok("§4 FIX-77 item 3: with no list in the conversation it says so and names no one", /^I don't have a list from earlier in this conversation/.test(lone.lines[0] || "") && !(lone.raw.lines || []).some(l => l.answer && l.answer.people && l.answer.people.length), lone.lines);
  ok("§4 FIX-77 item 3: each follow-up is read in code before any model (firstReaders), so AI on cannot search afresh",
    ["Name the sixth one.", "the first three", "just the ones in Lexington"].every(t => { const st = FR.read(t, { prior: { id: lap.id, context: { list: order.slice(0, 10).map(id => ({ donorId: id, name: nameOf[id].name })), listCount: order.length } }, all: [] }); return st && ["about", "list_head", "list_where"].includes(st.kind); }));
  // Waves 27, 44 and staging 20 to 21 Dec: "the top 5 donors this month" sat over "41 people, 36 more in the list".
  const RP = require("../server/atlas/agent/reply");
  ok("§4 FIX-77 item 3: a ranking's head is read from the answer, then the question (the footer says \"The top 5 of 41\")",
    RP.headOf("This month the top 5 donors together gave $2,501,510.", "Who are our top 5 donors this month?") === 5 && RP.headOf("Here are your top 50 donors by lifetime giving.", "Give me the top 100 donors") === 50
    && RP.headOf("The first three lapsed donors are A, B and C.", "") === 3 && RP.headOf("You have 1,583 lapsed donors. The first is A.", "Who are our lapsed donors?") === null);

  // ── §5 FIX-211 item 5: A QUESTION ABOUT A HOUSEHOLD IS ANSWERED FOR THE HOUSEHOLD ───────────────────────────────────
  // Red on main: it answered for the household's first person alone ("Ines Larkspur gave $-40 …"), and for a family with no
  // household on file it asked which person, which it still does.
  { const day = CLOCK.dayOffset(-1), yr = day.slice(0, 4), before = `${Number(yr) - 1}-11-12`, W = `in ${yr}${CLOCK.dayOffset(0) < `${yr}-12-31` ? " so far" : ""}`;   // "so far" is said while days are left (orgTotal.js), so never on December 31
    const P = {}; for (const n of ["Ines Larkspur", "Otto Larkspur", "Pia Larkspur", "Eve Mossgrove", "Abe Mossgrove", "Una Moorcroft", "Vic Moorcroft", "Lone Larkspur", "Joe Fernsby", "Ann Fernsby", "The Fernsby Family"]) P[n.split(" ")[0]] = await F.person(F.tok, n);
    await F.give(F.tok, P.Joe, 25, day); await F.give(F.tok, P.The, 500, day);
    const back = async (id, of, amount) => { const r = await api("POST", `/gifts/${of}/refund`, F.tok, { amount, date: day, reason: "asked" }); if (r.status >= 300) throw new Error("refund: " + JSON.stringify(r.body)); };
    await back(P.Ines, await F.give(F.tok, P.Ines, 100, before), 40);
    await F.give(F.tok, P.Otto, 60, day);
    await back(P.Eve, await F.give(F.tok, P.Eve, 90, before), 70);
    await F.give(F.tok, P.Una, 25, day);
    const home = async (name, memberIds) => { const r = await api("POST", "/households", F.tok, { name, memberIds, primaryDonorId: memberIds[0] }); if (r.status !== 201) throw new Error("household: " + JSON.stringify(r.body)); return r.body.id; };
    const hh = await home("The Larkspur household", [P.Ines, P.Otto, P.Pia]); await home("The Mossgrove household", [P.Eve, P.Abe]); await home("Joe & Ann Fernsby", [P.Joe, P.Ann]);
    const say = async (tok, text) => { const r = await ask(tok, text); return r.lines.join(" | "); };
    const want = new RegExp(`^The Larkspur household gave \\$20 ${W}: Otto Larkspur \\$60, and \\$40 went back to Ines Larkspur for an earlier gift\\.$`);
    const got = {}; for (const w of [`How much did the Larkspur household give in ${yr}?`, `What did the Larkspur household give in ${yr}?`]) got[w] = await say(F.tok, w);
    ok("§5 a household's giving in a year is the whole household's, each person's part said, and what went back said as that", Object.values(got).every(l => want.test(l)), got);
    const top = (await api("GET", `/reports/top-donors?scope=period&view=household&limit=50&from=${yr}-01-01&to=${CLOCK.dayOffset(0) > `${yr}-12-31` ? `${yr}-12-31` : CLOCK.dayOffset(0)}`, F.tok)).body.rows || [];
    ok("§5 and it is the figure the household has on Top donors", (top.find(r => r.name === "The Larkspur household") || {}).total === 20, top.slice(0, 5));
    const life = await say(F.tok, "How much has the Larkspur household given?"), panel = (await api("GET", `/households/${hh}`, F.tok)).body || {};
    ok("§5 with no year it is the household's lifetime, the same as its own page", /^The Larkspur household has given \$120 across 2 gifts: /.test(life) && Number(panel.combined_giving) === 120 && !/Pia/.test(life), [life, panel.combined_giving]);
    const onlyBack = await say(F.tok, `How much did the Mossgroves give in ${yr}?`);
    ok("§5 a household with only a refund in the year gave nothing, and what went back is said", new RegExp(`^The Mossgrove household gave nothing ${W}, and \\$70 went back to Eve Mossgrove for an earlier gift\\.$`).test(onlyBack), onlyBack);
    const one = await say(F.tok, `How much did Eve Mossgrove give in ${yr}?`);
    ok("§5 one person with only a refund gave nothing, and what went back is said, never \"$-70\"", new RegExp(`^Eve Mossgrove gave nothing ${W}, and \\$70 went back for an earlier gift\\. Lifetime: \\$20\\.$`).test(one), one);
    const both = await ask(F.tok, `How much did the Larkspurs give in ${yr}?`);
    ok("§5 \"the Larkspurs\", with a Larkspur outside the household, still asks who is meant", !both.lines.some(l => /gave/.test(l)) && (both.raw.questions || []).length === 1, [both.lines, both.raw.questions]);
    const none = await ask(F.tok, `How much did the Moorcrofts give in ${yr}?`);
    ok("§5 a family with no household on file asks which person, as before", !none.lines.some(l => /gave/.test(l)) && (none.raw.questions || []).length === 1 && (none.raw.questions[0].options || []).length >= 2, [none.lines, none.raw.questions]);
    // A record called The Fernsby Family ($500) beside Joe and Ann Fernsby's household ($25): her words fit both.
    for (const w of ["the Fernsby family", "the Fernsby household", "the Fernsbys"]) {
      const two = await ask(F.tok, `How much did ${w} give in ${yr}?`), offered = (((two.raw.questions || [])[0] || {}).options || []).map(o => o.name || o.label || JSON.stringify(o));
      ok(`§5 "${w}", when a record outside the household has that name, asks who is meant`, !two.lines.some(l => /gave/.test(l)) && (/bys$/.test(w) || offered.some(n => /The Fernsby Family/.test(n))) && offered.some(n => /Joe Fernsby/.test(n)), [two.lines, offered]);
    }
    const open = await ask(F.tok, "Open the Mossgroves");
    ok("§5 \"Open the Mossgroves\" still opens one person", open.lines.length === 1 && /Mossgrove/.test(open.lines[0]) && !/gave|household/.test(open.lines[0]), open.lines);
    // Somebody who sees only the people assigned to them: a household is theirs only when everybody in it is (FIX-232). (Whoever has the main person has the whole household.)
    await q(`UPDATE donors SET assigned_to='u_a17_off' WHERE org_id=$1 AND id = ANY($2::text[])`, [ORG, [P.Otto, P.Eve, P.Abe]]); const narrowed = await api("PUT", "/org/users/u_a17_off/access", F.tok, { sees: "assigned" });
    if (!narrowed.body || narrowed.body.sees !== "assigned") throw new Error("access: " + JSON.stringify(narrowed.body));
    const few = F.off, part = await say(few, `How much did the Larkspur household give in ${yr}?`), partLife = await say(few, "How much has the Larkspur household given?"), whole = await say(few, `How much did the Mossgrove household give in ${yr}?`);
    const noHome = await say(few, `How much did the Larkspurton household give in ${yr}?`), alone = await say(few, `How much did Otto Larkspur give in ${yr}?`);
    ok("§5 a household is theirs only when everybody in it is: otherwise its name is answered as if there were none, and nothing says so",
      !/household gave|household has given|can see|Ines|Pia|\$40|\$120|\$20\b/.test(part + partLife) && (part === alone || part === noHome.replace(/Larkspurton/g, "Larkspur")) && /couldn't find/.test(noHome), [part, partLife, noHome, alone]);
    ok("§5 and one that is all theirs is answered whole", /^The Mossgrove household gave nothing/.test(whole) && !/can see/.test(whole), whole);
    await api("PUT", "/org/users/u_a17_off/access", F.tok, { sees: "everyone" });
    // One message with a word over and over held the whole server (GitHub's code scan, PR 1055): 26 of them took 25 seconds.
    const t0 = process.hrtime.bigint(), plain = await require("../server/atlas/householdAsk").asked(`How much did the Larkspur household give${" us".repeat(24)} to the roof?`, []);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    ok("§5 a message that repeats a word is read at once", plain === false && ms < 500, `${Math.round(ms)} ms`);
  }

  await closeDb();
  summary();
})().catch(async e => { ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false); await closeDb().catch(() => {}); summary(); });
