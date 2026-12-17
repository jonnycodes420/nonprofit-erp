// tests/core-contract.test.js · LANES-1. WHAT EVERY PRODUCT RELIES ON CORE FOR.
//
// A change inside one product runs that product's suites and this, not the battery
// (docs/decisions/tests-and-ci.md, "The product lanes"). It holds the parts of Core the six products stand on,
// on one small org shaped like the demo (a household, two fiscal years of gifts, an event with guests, a
// pledge, a grant, a group by rule), in under five minutes:
//   §1 recordGift writes one gift, stamped with who, once into the books, and the person foots to their rows
//   §2 the after-change step ran: its event was handled, and a group by rule took the giver in
//   §3 a person is one row with one timeline, whatever kinds of person they are
//   §4 the figure functions agree: every surface gives one answer (assertSurfacesAgree)
//   §5 org scoping holds on a sample of each product's routes: another org's record is never served
//   §6 signals: a call logged is one signal with its facts, read back through Core, and no other org's
//
// HOW IT GOES RED (each planted and watched, then put back): recordGift writing the amount twice (§1);
// the after-change handler returning early (§2); `AND org_id` off GET /events/:id (§5).
//
// Standard scratch stack (tests/README.md). Made-up people. Sends nothing.
"use strict";
if (!require("./lib/pinnedStack").runPinnedOrContinue(__filename)) return;
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, drainQueue } = require("./helpers");
const { civilDay, dayOffset } = require("./clock");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const A = "org_corecontract_a", B = "org_corecontract_b", PW = "loadtest1234";
const BY = ["system:test", "test"];
const cents = v => Math.round(Number(v || 0) * 100);

async function wipe(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) return;
  }
}

async function seed(org, tag) {
  await wipe(org);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')`, [org, `Contract ${tag}`, org.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'admin')`, ["u_" + org, org, `${org}@test.local`, bcrypt.hashSync(PW, 4), `Admin ${tag}`]);
  const tok = await login(`${org}@test.local`, PW);
  const D = i => `d_${org}_${i}`;
  await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5)`, [`hh_${org}`, org, `${tag} household`, ...BY]);
  for (let i = 1; i <= 8; i++)
    await q(`INSERT INTO donors (id,org_id,name,email,stage,household_id,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'steward',$5,$6,$7,$8)`,
      [D(i), org, `${tag} Person${i}`, `${tag.toLowerCase()}${i}@example.org`, i <= 2 ? `hh_${org}` : null, i === 1 ? '["donor","volunteer"]' : '["donor"]', ...BY]);
  // Two fiscal years of giving, through the one gift path.
  for (let i = 1; i <= 6; i++) for (const back of [400, 20]) {
    const r = await api("POST", `/donors/${D(i)}/gifts`, tok, { amount: 40 * i + (back === 20 ? 5.25 : 0), date: dayOffset(-back - i), type: "cash", payment_method: "check" });
    if (r.status !== 201) throw new Error(`seed gift: ${r.status} ${r.text.slice(0, 160)}`);
  }
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,created_by,created_by_name) VALUES ($1,$2,$3,'gala',$4,'upcoming',$5,$6)`, [`ev_${org}`, org, `${tag} Supper`, dayOffset(30), ...BY]);
  for (const i of [1, 2, 3]) await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,$5,'registered')`, [`ea_${org}_${i}`, `ev_${org}`, org, D(i), `${tag} Person${i}`]);
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ($1,$2,$3,600,$4,'open',$5,$6)`, [`pl_${org}`, org, D(3), dayOffset(90), ...BY]);
  await q(`INSERT INTO grants (id,org_id,funder,program,amount,status) VALUES ($1,$2,$3,'Reading',5000,'prospecting')`, [`gr_${org}`, org, `${tag} Foundation`]);
  await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [`t_${org}`, org, D(1), `${tag} call`, dayOffset(1), ...BY]);
  await q(`INSERT INTO campaigns (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5)`, [`c_${org}`, org, `${tag} Appeal`, ...BY]);
  const g = await api("POST", "/groups", tok, { name: `${tag} givers`, kind: "dynamic", rules: { given: "ever" } });
  if (g.status !== 201) throw new Error(`seed group: ${g.status} ${g.text.slice(0, 160)}`);
  await drainQueue();
  return { tok, D, group: g.body.id, tag };
}

(async () => {
  console.log("core-contract");
  const a = await seed(A, "Fennimore"), b = await seed(B, "Ottoline");

  // ── §1 recordGift writes and foots ────────────────────────────────────────
  const P = a.D(7);
  const add = await api("POST", `/donors/${P}/gifts`, a.tok, { amount: 123.45, date: civilDay(), type: "cash", payment_method: "check" });
  const G = add.body && add.body.gift && add.body.gift.id;
  ok("§1 a gift is recorded through the one gift path", add.status === 201 && !!G, add.status);
  const rows = await q(`SELECT id, ROUND(amount*100)::bigint AS c, created_by FROM gifts WHERE org_id=$1 AND donor_id=$2`, [A, P]);
  ok("§1 one row, $123.45, stamped with the person who recorded it", rows.length === 1 && Number(rows[0].c) === 12345 && rows[0].created_by === "u_" + A, rows);
  const led = await q(`SELECT ROUND(SUM(amount)*100)::bigint AS c, COUNT(*)::int AS n FROM fin_transactions WHERE org_id=$1 AND gift_id=$2`, [A, G]);
  ok("§1 the books hold it once, for the same amount", led[0].n === 1 && Number(led[0].c) === 12345, led);
  for (const i of [1, 6, 7]) {
    const [d] = await q(`SELECT total_giving, gift_count FROM donors WHERE id=$1`, [a.D(i)]);
    const [s] = await q(`SELECT COALESCE(SUM(amount),0) AS t, COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [A, a.D(i)]);
    const rec = await api("GET", `/donors/${a.D(i)}`, a.tok);
    ok(`§1 Person${i}'s Lifetime, stored and on the profile, is the sum of their gifts to the cent`, cents(d.total_giving) === cents(s.t) && Number(d.gift_count) === s.n && Number(rec.body.figures.lifetime.cents) === cents(s.t),
      { stored: d, rows: s, profile: rec.body.figures && rec.body.figures.lifetime });
  }

  // ── §2 the after-change step ──────────────────────────────────────────────
  const ev = await q(`SELECT type, relayed_at FROM events_outbox WHERE org_id=$1 AND $2 = ANY(donor_ids)`, [A, P]);
  ok("§2 the gift left one gift.recorded event, and it was handled", ev.filter(e => e.type === "gift.recorded").length === 1 && ev.every(e => e.relayed_at), ev);
  const [live] = await q(`SELECT last_gift_date FROM donors WHERE id=$1`, [P]).catch(e => [{ error: e.message }]);
  ok("§2 the person's last gift is today", String(live.last_gift_date || "").slice(0, 10) === civilDay(), live);
  const swept = await q(`SELECT 1 FROM group_sweep_seen WHERE org_id=$1 AND group_id=$2 AND donor_id=$3`, [A, a.group, P]);
  ok("§2 the group by rule heard about the giver", swept.length === 1, swept.length);
  const grp = await api("GET", "/groups", a.tok);
  ok("§2 …and counts 7 people, the six who gave and this one", ((grp.body.groups || []).find(g => g.id === a.group) || {}).count === 7, (grp.body.groups || []).map(g => [g.name, g.count]));

  // ── §3 one row, one timeline ──────────────────────────────────────────────
  const one = await q(`SELECT id FROM donors WHERE org_id=$1 AND email=$2`, [A, "fennimore1@example.org"]);
  ok("§3 a donor who volunteers is one row", one.length === 1 && one[0].id === a.D(1), one);
  const note = await api("POST", `/donors/${a.D(1)}/interactions`, a.tok, { type: "call", note: "Asked about the reading room.", date: civilDay() });
  ok("§3 a conversation is logged on them", note.status < 300, [note.status, note.text.slice(0, 120)]);
  const tl = await q(`SELECT donor_id, created_by FROM interactions WHERE org_id=$1 AND note LIKE '%reading room%'`, [A]);
  ok("§3 …as one line, on that one row", tl.length === 1 && tl[0].donor_id === a.D(1), tl);
  const vol = await api("GET", `/volunteer-hub/person/${a.D(1)}`, a.tok), don = await api("GET", `/donors/${a.D(1)}`, a.tok);
  ok("§3 the volunteer's page and the donor's page are the same person", vol.status === 200 && don.status === 200 && vol.text.includes("Fennimore Person1") && don.text.includes("Fennimore Person1"), [vol.status, don.status]);

  // ── §4 the figure functions agree ─────────────────────────────────────────
  // §3 logged a conversation, which rescores the person after a short wait: read the surfaces once that has run,
  // or the Directory answers from the old score and the profile from the new one.
  const scored = await drainQueue({ orgId: A, scores: true });
  ok("§4 the scores that follow the changes above have run", scored.drained, scored);
  const r = await assertSurfacesAgree(A, { soft: true, token: a.tok, label: "core contract", skip: ["atlas", "ask"], people: [P] });
  ok("§4 every surface gives one answer", r.ok, (r.diffs || []).slice(0, 6));

  // ── §5 org scoping, a sample of each product's routes ─────────────────────
  // B's own record by its id, asked for by B (it is there) and by A (it never is). Only A's answer may not name B.
  const SAMPLE = {
    core: [`/donors/${b.D(1)}`, `/groups/${b.group}`],
    money: [`/donors/${b.D(3)}/pledges`, `/donors/${b.D(3)}/by-year`],
    programs: [`/events/ev_${B}`, `/grants/gr_${B}`, `/volunteer-hub/person/${b.D(1)}`],
    outreach: [`/tasks/t_${B}`, `/campaigns/c_${B}`, `/donors/${b.D(1)}/journeys`],
    imports: [`/donors/${b.D(1)}/export-data`],
    atlas: [`/donors/${b.D(1)}/brief-rows`],
  };
  for (const [product, paths] of Object.entries(SAMPLE)) for (const p of paths) {
    const mine = await api("GET", p, b.tok), theirs = await api("GET", p, a.tok), shape = p.replace(/(?:d|ev|gr|t|c)_org_\w+|\/groups\/[^/]+/g, m => (m.startsWith("/") ? "/groups/:id" : ":id"));
    ok(`§5 ${product}: GET ${shape} serves its own org`, mine.status === 200, [mine.status, mine.text.slice(0, 100)]);
    ok(`§5 ${product}: …and gives another org nothing of it`, theirs.status !== 500 && !/ottoline/i.test(theirs.text) && (theirs.status >= 400 || theirs.text !== mine.text), [theirs.status, theirs.text.slice(0, 160)]);
  }
  for (const [product, p] of [["core", "/donors"], ["programs", "/events"], ["programs", "/grants"], ["outreach", "/tasks"], ["outreach", "/campaigns"], ["atlas", "/atlas/activity"], ["money", "/finance/transactions"], ["imports", "/imports"]]) {
    const l = await api("GET", p, a.tok);
    ok(`§5 ${product}: the ${p} list names no other org's record`, l.status === 200 && !/ottoline/i.test(l.text), [l.status, (l.text.match(/.{20}ottoline.{20}/i) || [])[0]]);
  }

  // ── §6 signals ────────────────────────────────────────────────────────────
  // Through a door, as a product would: a call logged on somebody's page. Then read back the one way Core reads them.
  const who = (await q("SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [A]))[0].id;
  const call = await api("POST", `/donors/${who}/interactions`, a.tok, { type: "call", note: "Asked about the marigold bed", date: dayOffset(0) });
  const told = await q("SELECT person_id, source_id, created_by, facts FROM person_signals WHERE org_id=$1 AND kind='touch.logged' AND source_id=$2", [A, (call.body.interaction || call.body).id]);
  ok("§6 a call logged is one signal, stamped with who, and none of what was typed", call.status === 201 && told.length === 1 && told[0].person_id === who && !!told[0].created_by && !/marigold/i.test(JSON.stringify(told[0].facts)), [call.status, told]);
  require("../server/boot/signalReaders");
  const SIG = require("../server/core/signals");
  const back = (await SIG.signalsFor(who, { kinds: ["touch.logged"] })).filter(s => told[0] && s.sourceId === told[0].source_id);
  ok("§6 …read back through signalsFor, with the row it came from", back.length === 1 && back[0].personId === who, back);
  const elsewhere = await SIG.recentSignals(B, { kinds: ["touch.logged"] });
  ok("§6 …and another org's signals hold none of it", !elsewhere.some(s => s.personId === who), elsewhere.length);

  for (const org of [A, B]) await wipe(org);
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
