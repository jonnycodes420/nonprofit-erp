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
const centsIn = s => { const m = /\$([\d,]+(?:\.\d{2})?)/.exec(String(s || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };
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
  return { tok, off, P };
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

  await closeDb();
  summary();
})().catch(async e => { ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false); await closeDb().catch(() => {}); summary(); });
