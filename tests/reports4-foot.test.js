// REPORTS-4 · EVERY FIGURE FOOTS TO ITS ROWS.
// guards: INV-2 (docs/INVARIANTS.md)
//
// The one test this build earns, because these are the money figures a board
// and a bookkeeper read: every figure in docs/reports-4/figures.md that this
// build made open is walked here, and each one must
//   1. open rows (its source is a real one, its rows can be read), and
//   2. foot: the rows add up to the figure, to the cent and to the count
//      (figureSources.footCheck, the one footing rule), and
//   3. be the number on screen: the value the report or record hands the
//      screen is the source's value, to the cent.
// It also pins the one figure that was WRONG and not only bare: a profile's
// "household total" counted a deleted spouse's giving (fails before the fix).
//
// By default it builds its own small organisation shaped like Harborlight
// (three years of gifts, refunds, first-time givers, funds, a campaign, a
// giving page with a covered fee, a household, memberships, deleted people).
// FOOT_EMAIL / FOOT_PASSWORD walk any other account instead, which is how the
// build walks the demo locally; no suite names the demo.
//
// WHAT WOULD MAKE THIS FAIL (planted before it was trusted):
//   · the annual report shows its own SQL numbers again instead of the
//     sources' → "is the number on screen" goes red (retention to one decimal
//     against the source's whole percent);
//   · the `members` source forgets `d.deleted_at IS NULL` → the lapsed count on
//     Memberships no longer matches its rows;
//   · the relationships route adds total_giving itself again → the deleted
//     spouse is counted and "household total leaves out a deleted spouse" fails.
//
//   BASE=http://localhost:5601 node tests/reports4-foot.test.js
// gifts, events and years here are dated through this year, much of it ahead on January 1
const PIN = require("./lib/pinnedStack");
if (!PIN.runPinnedOrContinue(__filename, { at: () => PIN.nextCalendarNoon("11-17") })) return;
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, login, api } = require("./helpers");
const FS = require("../server/figures");
const { civilYear } = require("./clock");

const ORG = "org_r4foot";
const ADMIN = "director@r4foot.local";

async function clear(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}

const Y = civilYear();
const y = n => Y - n;   // y(1) is last year, the last complete one

async function buildFixture() {
  await clear(ORG);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Foot Harbour Youth','r4foot',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_r4_admin',$1,$2,$3,'Dana Footer','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_r4_gen',$1,'General',false), ('ff_r4_sch',$1,'Scholarships',true)`, [ORG]);
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount) VALUES ('c_r4_spring',$1,'Spring appeal','appeal','active',5000)`, [ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ('gp_r4',$1,'Summer studio','r4-summer','published')`, [ORG]);
  await q(`INSERT INTO households (id,org_id,name) VALUES ('hh_r4',$1,'The Okafor household')`, [ORG]);
  const person = (id, name, extra = {}) => q(
    `INSERT INTO donors (id,org_id,name,email,kind,stage,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','steward',$5,'system:test','test')`,
    [id, ORG, name, id + "@r4.test", extra.household || null]);
  const P = ["d_r4_ada", "d_r4_ben", "d_r4_cy", "d_r4_dee", "d_r4_eli", "d_r4_fay", "d_r4_gus", "d_r4_hal"];
  for (const [i, id] of P.entries()) await person(id, ["Ada Okafor", "Ben Okafor", "Cy Lund", "Dee Marsh", "Eli Novak", "Fay Quill", "Gus Reyes", "Hal Stone"][i], { household: i < 2 ? "hh_r4" : null });
  await person("d_r4_gone", "Gone Okafor", { household: "hh_r4" });
  let n = 0;
  const gift = (donor, amount, date, extra = {}) => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,campaign_id,giving_page_id,cover_fee_amount,stripe_payment_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [`g_r4_${++n}`, ORG, donor, amount, date, extra.type || "cash", extra.fund || null, extra.campaign || null, extra.page || null, extra.fee || 0, extra.stripe || null]);
  // Three years of giving, with refunds, first-time givers and a lapse.
  await gift("d_r4_ada", 250.10, `${y(3)}-03-01`, { fund: "ff_r4_gen" });
  await gift("d_r4_ada", 300.33, `${y(2)}-03-01`, { fund: "ff_r4_gen" });
  await gift("d_r4_ada", 410.07, `${y(1)}-03-01`, { fund: "ff_r4_sch", campaign: "c_r4_spring" });
  await gift("d_r4_ben", 99.99, `${y(2)}-05-05`);
  await gift("d_r4_ben", -99.99, `${y(2)}-05-20`);   // a refund
  await gift("d_r4_ben", 120.00, `${y(1)}-06-06`, { page: "gp_r4", fee: 3.80, stripe: "pi_r4_1" });
  await gift("d_r4_cy", 1000.00, `${y(2)}-09-09`, { fund: "ff_r4_sch" });   // gave, then lapsed
  await gift("d_r4_dee", 55.55, `${y(2)}-11-11`);
  await gift("d_r4_dee", 65.65, `${y(1)}-11-11`, { campaign: "c_r4_spring", stripe: "pi_r4_2" });
  await gift("d_r4_eli", 12.34, `${y(1)}-01-15`);   // first gift last year
  await gift("d_r4_eli", 12.34, `${y(1)}-02-15`);
  await gift("d_r4_fay", 5000.00, `${y(1)}-12-01`, { fund: "ff_r4_gen", type: "matching gift credit" });
  await gift("d_r4_gus", 75.25, `${y(3)}-07-07`);   // SYBUNT
  await gift("d_r4_hal", 33.33, `${y(0)}-01-02`);
  await gift("d_r4_gone", 777.77, `${y(1)}-04-04`, { page: "gp_r4" });
  for (const id of [...P, "d_r4_gone"]) {
    await q(`UPDATE donors d SET total_giving = COALESCE((SELECT SUM(amount) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),0),
                                 gift_count = (SELECT COUNT(*) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id),
                                 last_gift_date = (SELECT MAX(date) FROM gifts g WHERE g.org_id=d.org_id AND g.donor_id=d.id)
              WHERE id=$1`, [id]);
  }
  // A spouse link to someone who is then deleted: the household total must
  // leave them out.
  await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ('dr_r4_1',$1,'d_r4_ada','d_r4_ben','spouse'), ('dr_r4_2',$1,'d_r4_ada','d_r4_gone','spouse')`, [ORG]);
  // Memberships, one held by the person who is then deleted.
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ('ml_r4',$1,'Friend',50,'12_months')`, [ORG]);
  const mem = (id, donor, status, starts, expires) => q(
    `INSERT INTO memberships (id,org_id,donor_id,level_id,status,joined_on,starts_on,expires_on) VALUES ($1,$2,$3,'ml_r4',$4,$5,$5,$6)`,
    [id, ORG, donor, status, starts, expires]);
  await mem("m_r4_1", "d_r4_ada", "active", `${y(0)}-01-01`, `${y(-1)}-01-01`);
  await mem("m_r4_2", "d_r4_cy", "lapsed", `${y(2)}-01-01`, `${y(1)}-01-01`);
  await mem("m_r4_3", "d_r4_dee", "cancelled", `${y(1)}-01-01`, `${y(0)}-01-01`);
  await mem("m_r4_4", "d_r4_gone", "lapsed", `${y(2)}-01-01`, `${y(1)}-01-01`);
  // FIX-60: two events this year and one last year, with guests and gifts,
  // so the Events list's four numbers have rows to open.
  const ev = (id, name, date) => q(`INSERT INTO events (id,org_id,name,event_type,date,status,created_by,created_by_name) VALUES ($1,$2,$3,'gala',$4,'completed','system:test','test')`, [id, ORG, name, date]);
  await ev("ev_r4_a", "Spring dinner", `${y(0)}-01-03`);
  await ev("ev_r4_b", "Open studio", `${y(0)}-01-04`);
  await ev("ev_r4_old", "Last year's dinner", `${y(1)}-05-05`);
  const guest = (id, event, donor, status) => q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,$5,$6)`, [id, event, ORG, donor, donor || "Walk-in", status]);
  await guest("ea_r4_1", "ev_r4_a", "d_r4_ada", "attended");
  await guest("ea_r4_2", "ev_r4_a", "d_r4_ben", "attended");
  await guest("ea_r4_3", "ev_r4_a", "d_r4_cy", "registered");
  await guest("ea_r4_4", "ev_r4_a", "d_r4_dee", "declined");
  await guest("ea_r4_5", "ev_r4_b", "d_r4_ada", "attended");
  await guest("ea_r4_6", "ev_r4_b", "d_r4_eli", "confirmed");
  await guest("ea_r4_7", "ev_r4_old", "d_r4_hal", "attended");
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,event_id) VALUES ('g_r4_ev1',$1,'d_r4_dee',250.25,$2,'cash','ev_r4_a'), ('g_r4_ev2',$1,'d_r4_eli',99.99,$2,'cash','ev_r4_a'), ('g_r4_ev3',$1,'d_r4_gus',40.01,$3,'cash','ev_r4_b'), ('g_r4_ev4',$1,'d_r4_hal',500,$4,'cash','ev_r4_old')`,
    [ORG, `${y(0)}-01-03`, `${y(0)}-01-04`, `${y(1)}-05-05`]);
  await q(`UPDATE donors SET deleted_at = NOW() WHERE id = 'd_r4_gone'`);
}

// Every { source, displayed } pair a response hands the screen.
const PAIRS = { householdTotalSource: "householdTotal", combined_source: "combined_giving", raised_source: "raised_amount",
  campaign_raised_source: "campaign_raised" };
function collect(node, out, where) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((x, i) => collect(x, out, `${where}[${i}]`)); return out; }
  if (node.source && node.source.key) {
    const shown = "value" in node ? node.value : "total" in node ? node.total : "total_giving" in node ? node.total_giving : undefined;
    out.push({ where, source: node.source, shown });
  }
  for (const [k, field] of Object.entries(PAIRS)) {
    if (node[k] && node[k].key) out.push({ where: `${where}.${k}`, source: node[k], shown: node[field] });
  }
  // A response's `figures` map: each figure's displayed number is the field
  // of the same name beside the map (what the screen reads), when there is one.
  if (node.figures && typeof node.figures === "object" && !Array.isArray(node.figures)) {
    for (const [k, f] of Object.entries(node.figures)) {
      if (f && f.source && f.source.key) out.push({ where: `${where}.${k}`, source: f.source, shown: k in node ? node[k] : f.value });
    }
  }
  if (node.byStatusSource) for (const st of Object.keys(node.byStatusSource)) out.push({ where: `${where}.byStatus.${st}`, source: node.byStatusSource[st], shown: node.byStatus[st] });
  for (const [k, v] of Object.entries(node)) if (k !== "source" && k !== "figures" && !k.endsWith("Source") && !k.endsWith("_source")) collect(v, out, `${where}.${k}`);
  return out;
}
const same = (a, b) => a === b || (a !== null && b !== null && a !== undefined && b !== undefined && Math.round(Number(a) * 100) === Math.round(Number(b) * 100));

(async () => {
  console.log("reports4-foot");
  const own = !process.env.FOOT_EMAIL;
  if (own) await buildFixture();
  const tok = await login(process.env.FOOT_EMAIL || ADMIN, process.env.FOOT_PASSWORD || "loadtest1234");
  const me = await api("GET", "/org", tok);
  const orgId = own ? ORG : (me.body && (me.body.id || (me.body.org && me.body.org.id)));
  const yr = own ? y(1) : Number(process.env.FOOT_YEAR || y(1));
  const from = `${yr}-01-01`, to = `${yr}-12-31`;

  // The screens, as the screens ask for them.
  const asks = [
    ["giving summary", `/reports/giving-summary?from=${from}&to=${to}`],
    ["by fund", `/reports/by-group?groupBy=funds&from=${from}&to=${to}`],
    ["by campaign", `/reports/by-group?groupBy=campaigns&from=${from}&to=${to}`],
    ["by giving page", `/reports/by-group?groupBy=giving_pages&from=${from}&to=${to}`],
    ["LYBUNT", `/reports/lybunt?year=${yr}&yearMode=calendar`],
    ["SYBUNT", `/reports/sybunt?year=${yr}&yearMode=calendar`],
    ["retention", `/reports/retention?yearMode=calendar`],
    ["top donors, period", `/reports/top-donors?scope=period&from=${from}&to=${to}&limit=5`],
    ["top donors, lifetime", `/reports/top-donors?scope=lifetime&limit=5`],
    ["three-year", `/reports/three-year?year=${yr}&yearMode=calendar`],
    ["annual", `/reports/annual?year=${yr}&yearMode=calendar`],
    ["bookkeeper", `/reports/bookkeeper?from=${from}&to=${to}`],
    ["giving pages", `/giving-pages`],
    ["memberships", `/memberships`],
    // REPORTS-8: the answer a report opens on. Every figure in its sentence, its chart and its next
    // step is a { value, source } pair, so each one is walked here like any other figure.
    ["open: giving summary", `/reports/open?id=giving-summary&from=${from}&to=${to}`],
    ["open: gave last year, not this year", `/reports/open?id=lybunt&year=${yr}&yearMode=calendar`],
    ["open: gifts by fund", `/reports/open?id=by-group&groupBy=funds&from=${from}&to=${to}`],
  ];
  if (own) {
    asks.push(["household", `/households/hh_r4`], ["household total", `/donors/d_r4_ada/relationships`]);
  } else if (process.env.FOOT_DONOR) {
    asks.push(["household total", `/donors/${process.env.FOOT_DONOR}/relationships`]);
  }

  let figures = 0;
  for (const [name, path] of asks) {
    const r = await api("GET", path, tok);
    if (r.status !== 200) { ok(`${name} answers`, false, { status: r.status, body: r.body }); continue; }
    const pairs = collect(r.body, [], name);
    ok(`${name}: has figures that open`, pairs.length > 0, Object.keys(r.body || {}));
    for (const pr of pairs) {
      figures++;
      let f;
      try { f = await FS.footCheck(orgId, pr.source); } catch (e) { f = { error: e.message }; }
      const label = `${pr.where} (${pr.source.key})`;
      if (!f || f.error) { ok(`${label} opens rows`, false, f); continue; }
      ok(`${label} foots: ${f.measure} ${f.value} = rows ${f.rowsFoot}`, f.foots, f);
      if (pr.shown !== undefined) ok(`${label} is the number on screen (${pr.shown})`, same(pr.shown, f.value), { shown: pr.shown, figure: f.value });
    }
  }
  ok(`walked at least 40 figures (${figures})`, figures >= 40, figures);

  // The line under a percentage names its halves the way they are counted: a
  // dollar half as dollars and cents (the walk found "1,623,328 of 1,593,572.75").
  const { ratioFootLine } = await import("../client/src/lib/figureFoot.js");
  ok("a dollar percentage's halves read as money", ratioFootLine("share", { measure: "sum", value: 1623328 }, { measure: "sum", value: 1593572.75 }) === "$1,623,328 of $1,593,572.75",
    ratioFootLine("share", { measure: "sum", value: 1623328 }, { measure: "sum", value: 1593572.75 }));
  ok("a people percentage's halves read as counts", ratioFootLine("share", { measure: "count", value: 1204 }, { measure: "count", value: 2410 }) === "1,204 of 2,410");

  // SWEEP-5 · "Your top 50 donors gave $50 this period." Top donors' total is
  // money, the sum of the rows it lists, never how many people there are. The
  // `givers` source ignored measure "sum", so the figure footed (a count is a
  // count) and was still the wrong number. Red on main: value 5, not dollars.
  {
    const td = await api("GET", `/reports/top-donors?scope=period&from=${from}&to=${to}&limit=5`, tok);
    const rowsSum = Math.round((td.body.rows || []).reduce((n, r) => n + Number(r.total) * 100, 0));
    const tt = (td.body.figures || {}).topTotal || {};
    ok(`§sweep5 Top donors' total is the dollars its rows gave (${rowsSum / 100}), not the head count`,
       (td.body.rows || []).length > 0 && Math.round(Number(tt.value) * 100) === rowsSum, { figure: tt.value, rows: rowsSum / 100 });
    // The bookkeeper's screen reads each money column from its own cents: a
    // fee column that read the gross showed a $400 fee on a $400 gift.
    const { bookkeeperCell } = await import("../client/src/lib/bookkeeperCell.js");
    const row = { cents: 40000, feeCents: 1190, netCents: 38810, amount: "400.00", fee: "11.90", net: "388.10" };
    ok("§sweep5 the bookkeeper's screen: fee and net are their own columns, not the gross",
       bookkeeperCell({ key: "amount", money: true }, row) === 400 && bookkeeperCell({ key: "fee", money: true }, row) === 11.9 && bookkeeperCell({ key: "net", money: true }, row) === 388.1,
       ["amount", "fee", "net"].map(k => bookkeeperCell({ key: k, money: true }, row)));
  }

  // FIX-60 · THE EVENTS LIST'S FOUR NUMBERS OPEN, AND FOOT. Each events-year-*
  // source foots to its rows, and each is what the events' own pages add up
  // to (the /events list carries every event's came, registered and received).
  // HOW IT GOES RED: on main (2b4951a) there is no events-year-* source, so
  // none of the four opens.
  {
    const efrom = `${Y}-01-01`, eto = `${Y}-12-31`;
    const list = (await api("GET", "/events", tok)).body || [];
    const mine = list.filter(e => String(e.date || "").slice(0, 4) === String(Y));
    const add = f => mine.reduce((n, e) => n + f(e), 0);
    const want = { events: mine.length, came: add(e => Number(e.attendee_count) || 0), registered: add(e => Number(e.registered_count) || 0),
      received: Math.round(add(e => Math.round(Number(e.money ? e.money.received : 0) * 100))) / 100 };
    want.rate = want.registered ? Math.round(want.came / want.registered * 100) : null;
    for (const k of ["events", "came", "registered", "received", "rate"]) {
      const src = { key: "events-year-" + k, params: { from: efrom, to: eto } };
      let f;
      try { f = await FS.footCheck(orgId, src); } catch (e) { f = { error: e.message }; }
      if (!f || f.error) { ok(`§fix60 events-year-${k} opens rows`, false, f); continue; }
      ok(`§fix60 events-year-${k} foots: ${f.measure} ${f.value} = rows ${f.rowsFoot}`, f.foots, f);
      ok(`§fix60 events-year-${k} is what the events' own pages add up to (${want[k]})`, same(f.value, want[k]), { source: f.value, pages: want[k] });
    }
    // EVENTS-3: by party. Ada and Ben Okafor are one household and came to the
    // Spring dinner together: one party. So the dinner is 1 came of 2 registered
    // (the Okafors, Cy), the open studio 1 of 2 (Ada, Eli): 2 of 4, 50%.
    if (own) ok("§fix60 …and on the fixture that is 2 events, 2 parties came of 4 registered (50%), $390.25 received",
      want.events === 2 && want.came === 2 && want.registered === 4 && want.rate === 50 && want.received === 390.25, want);
    const shown = await api("GET", `/figures/events-year-received/rows?from=${efrom}&to=${eto}&pageSize=1`, tok);
    ok("§fix60 the endpoint the Events list reads hands it the same value", shown.status === 200 && same(shown.body.value, want.received), { status: shown.status, value: shown.body && shown.body.value });
  }

  if (own) {
    // The wrong figure: a deleted spouse's giving was in the household total.
    const rel = await api("GET", "/donors/d_r4_ada/relationships", tok);
    ok("household total leaves out a deleted spouse (Ada + Ben only)", same(rel.body.householdTotal, 960.50 + 120.00), rel.body.householdTotal);
    // Memberships: the deleted person's lapsed membership is not counted.
    const m = await api("GET", "/memberships", tok);
    ok("lapsed members leave out a deleted person", m.body.byStatus.lapsed === 1, m.body.byStatus);
    // The kept rows: a CSV of the rows, and the people for a Group.
    const src = encodeURIComponent;
    const csv = await fetch(`${process.env.BASE || "http://localhost:5601"}/figures/gifts/export.csv?from=${src(from)}&to=${src(to)}`, { headers: { authorization: "Bearer " + tok } });
    const body = await csv.text();
    const fc = await FS.footCheck(ORG, { key: "gifts", params: { from, to, measure: "count" } });
    ok("the CSV holds every row behind the figure", csv.status === 200 && body.trim().split(/\r?\n/).length - 1 === fc.value, { status: csv.status, lines: body.trim().split(/\r?\n/).length - 1, rows: fc.value });
    const ppl = await api("GET", `/figures/givers/people?from=${from}&to=${to}`, tok);
    const giv = await FS.footCheck(ORG, { key: "givers", params: { from, to } });
    ok("the people behind a figure are the people it counts", ppl.status === 200 && ppl.body.donorIds.length === giv.value, { people: ppl.body, givers: giv.value });

    // FIX-60 · EQUAL SPANS. In October the 3-year comparison set four months
    // of this year against three whole years ("a change of -69% year over
    // year") and the annual report did the same against all of last year.
    // While the year runs, every year counts the same days, and says which.
    // Red on main: the columns' sources run to Dec 31 and there is no span.
    {
      const today = require("./helpers").civilToday();
      const md = today.slice(5);
      const running = md !== "12-31";
      const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      // The same number of days from Jan 1 in each year (the Board's one
      // window); across a Feb 29 a column ends a day off, and the page says so.
      const dayN = (Date.parse(today) - Date.parse(`${Y}-01-01`)) / 86400000;
      const endOf = k => running ? new Date(Date.parse(`${Y - k}-01-01`) + dayN * 86400000).toISOString().slice(0, 10) : `${Y - k}-12-31`;
      const mdOf = d => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8)}`;
      const offs = [1, 2].filter(k => endOf(k).slice(5) !== endOf(0).slice(5));
      const sentence = `Jan 1 to ${mdOf(endOf(0))}, each year` + (offs.length ? ` (${offs.map(k => `to ${mdOf(endOf(k))} in ${Y - k}`).join(", ")}, the same number of days across a February 29)` : "");
      const ty = await api("GET", `/reports/three-year?year=${Y}&yearMode=calendar`, tok);
      const cols = (ty.body.years || []).slice().reverse();   // newest first
      ok(`§fix60 3-year: every column counts Jan 1 to ${endOf(0).slice(5)} of its year`,
         cols.length === 3 && cols.every((c, k) => c.source && c.source.params.from === `${Y - k}-01-01` && c.source.params.to === endOf(k)),
         cols.map(c => c.source && c.source.params));
      ok("§fix60 3-year: the change compares the same days", ty.body.figures?.growth?.source?.params?.prevTo === endOf(1), ty.body.figures?.growth?.source?.params);
      ok(`§fix60 3-year: the page names the span ("${sentence}")`, ty.body.span && ty.body.span.sentence === sentence && ty.body.span.cut === running, ty.body.span);
      // A matching or soft credit is not money (FIX-49): Fay's $5,000 matching
      // credit, dated Dec 1 last year, is inside the window from Dec 1 on, and
      // no column has ever counted it.
      const [lastYearSameDays] = await q(`SELECT COALESCE(SUM(g.amount),0)::numeric AS s FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.deleted_at IS NULL AND g.date >= $2 AND g.date <= $3 AND LOWER(COALESCE(g.type,'')) !~ '(soft|match)'`,
        [ORG, `${Y - 1}-01-01`, endOf(1)]);
      ok(`§fix60 3-year: last year's column is the same days' gifts (${lastYearSameDays.s})`, same(cols[1] && cols[1].total, lastYearSameDays.s), { column: cols[1] && cols[1].total });
      const rowsY1 = Math.round((ty.body.rows || []).reduce((n, r) => n + Number(r.y1) * 100, 0));
      ok("§fix60 3-year: the donor rows foot to last year's column", same(rowsY1 / 100, cols[1] && cols[1].total), { rows: rowsY1 / 100 });
      const an = await api("GET", `/reports/annual?year=${Y}&yearMode=calendar`, tok);
      const gp = an.body.figures?.growthPct?.source?.params || {};
      ok("§fix60 annual: this year so far against the same days of last year", gp.to === endOf(0) && gp.prevFrom === `${Y - 1}-01-01` && gp.prevTo === endOf(1), gp);
      ok("§fix60 annual: the page names the span", an.body.span && an.body.span.sentence && an.body.span.sentence.startsWith(`Jan 1 to ${mdOf(endOf(0))}, each year`), an.body.span);
      for (const k of ["growthPct", "priorTotal"]) {
        const f = an.body.figures?.[k];
        const fc = f && f.source ? await FS.footCheck(ORG, f.source) : null;
        ok(`§fix60 annual: ${k} opens rows and foots`, !!(fc && fc.foots) && same(fc.value, f.value), { f, fc });
      }
      ok("§fix60 annual: last year's figure is the same days' gifts", same(an.body.priorTotal, lastYearSameDays.s), { priorTotal: an.body.priorTotal });
    }

    // FIX-67 item 1 (F1) · SYBUNT HOLDS NOBODY WHO GAVE LAST YEAR, AND ITS COUNT IS ITS SENTENCE'S.
    // For this calendar year: Ada (gave y-3, y-2, y-1) and Ben (y-2, y-1) are LYBUNT; Cy (y-2 only) is
    // the one SYBUNT person. HOW IT GOES RED: on main SYBUNT is "gave before this year, not in it",
    // so Ada and Ben are on it too (3 rows, a LYBUNT person counted) while its words say "not last year".
    {
      const ly = (await api("GET", `/reports/lybunt?year=${Y}&yearMode=calendar`, tok)).body || {};
      const sy = (await api("GET", `/reports/sybunt?year=${Y}&yearMode=calendar`, tok)).body || {};
      const lyIds = new Set((ly.rows || []).map(r => r.id)), syIds = (sy.rows || []).map(r => r.id);
      ok("§fix67 F1 SYBUNT lists nobody who is on LYBUNT", syIds.length > 0 && syIds.every(id => !lyIds.has(id)), { sybunt: syIds, lybunt: [...lyIds] });
      ok("§fix67 F1 SYBUNT is Cy alone (gave before last year, nothing last year or this)", JSON.stringify(syIds) === JSON.stringify(["d_r4_cy"]), syIds);
      const ppl = sy.figures && sy.figures.people;
      ok("§fix67 F1 SYBUNT's header count is its rows", ppl && Number(ppl.value) === syIds.length, { header: ppl && ppl.value, rows: syIds.length });
      const fc = ppl && ppl.source ? await FS.footCheck(ORG, ppl.source) : null;
      const said = ppl && ppl.source ? (await FS.figure(ORG, ppl.source, {}, { rows: false })).sentence : "";
      ok("§fix67 F1 SYBUNT's sentence says before last year and not last year, and its count foots", !!fc && fc.foots && said.includes(`before Jan 1, ${Y - 1}`) && said.includes("LYBUNT"),
        { sentence: said, foots: fc && fc.foots });
      const PW = await import("../shared/populationWords.js");
      ok("§fix67 F2 LYBUNT's definition in calendar years says calendar years, and never fiscal",
        /calendar year/.test(PW.populationSentence("lybunt", "calendar")) && !/fiscal/.test(PW.populationSentence("lybunt", "calendar")) && /fiscal year/.test(PW.populationSentence("lybunt", "fiscal")));
    }

    // FIX-67 item 2 (F3) · RETENTION THIS FISCAL YEAR IS ONE FIGURE WITH ONE SENTENCE. Hal gives today, so
    // one of last fiscal year's givers has come back. The Board's tile, the Fundraising dashboard's fiscal
    // choice and Home's rate are the same number from the same source, with the same sentence.
    // HOW IT GOES RED: on main the fiscal choice reads `retention-window` over a window it builds itself,
    // with a sentence of its own, so the source and the words differ.
    {
      const today = require("./helpers").civilToday();
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('g_r4_fix67',$1,'d_r4_hal',20,$2,'cash')`, [ORG, today]);
      const RW = await import("../shared/retentionWords.js");
      const board = (await api("GET", "/dashboards/board", tok)).body || {};
      const fund = (await api("GET", "/dashboards/fundraising", tok)).body || {};
      const home = (await api("GET", "/metrics/stewardship-summary?scope=all", tok)).body || {};
      const bm = (board.metrics || []).find(m => m.key === "retentionRate") || {};
      const choice = (fund.metrics || []).find(m => m.key === "retentionChoice") || {};
      const fis = (Array.isArray(choice.value) ? choice.value : []).find(o => o.key === "fiscal") || {};
      const R = require("../shared/numbers/retention");
      const [org] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
      const win = R.fiscalSoFar(today, require("../shared/numbers/orgTime").orgFiscalStartMonth(org));
      const once = await R.count((sql, args) => q(sql.replace(/\?/g, (() => { let i = 0; return () => `$${++i}`; })()), args), ORG, win);
      ok(`§fix67 F3 the shared count has someone to measure (${once.kept} of ${once.prior})`, once.prior > 0 && once.kept > 0, once);
      ok("§fix67 F3 the Fundraising dashboard's fiscal retention is the Board's figure (one source)", fis.source && fis.source.key === "retention" && bm.source && bm.source.key === "retention", { fiscal: fis.source, board: bm.source });
      // A file this small is under the history floor, so every surface shows the rate blank alike; the
      // halves it is made of are what each surface carries, and they must be the shared count's.
      const half = (also, k) => { const x = (also || []).find(a => a.key === k); return x ? Number(x.value) : undefined; };
      const hr = home.retentionRate || {};
      const sides = { board: [half(bm.also, "retained"), half(bm.also, "prior"), bm.value], fundraising: [half(fis.also, "kept"), half(fis.also, "prior"), fis.value],
        home: [hr.retained, hr.prevYearCount, hr.thinData ? null : hr.current], shared: [once.kept, once.prior, hr.thinData ? null : once.rate] };
      ok(`§fix67 F3 Board, Fundraising and Home read one retention (${once.kept} of ${once.prior})`,
        Object.values(sides).every(v => JSON.stringify(v) === JSON.stringify(sides.shared)), sides);
      const yd = (await api("GET", "/your-dashboard", tok)).body || {};
      const yt = ((yd.tiles || []).find(t => t.key === "retention") || { figures: [] }).figures[0] || {};
      ok("§fix67 F3 Your dashboard's Retention tile is the Board's figure, this fiscal year so far (main: the report's last whole year)",
        yt.source && yt.source.key === "retention" && yt.value === bm.value && yt.definition === RW.RETENTION_WORDS, { tile: yt, board: bm.value });
      ok("§fix67 F3 …with one sentence", fis.definition === RW.RETENTION_WORDS && String(bm.definition || "").startsWith(RW.RETENTION_WORDS) && home.retentionRate.definition === RW.RETENTION_WORDS,
        { board: bm.definition, fundraising: fis.definition, home: home.retentionRate && home.retentionRate.definition });
    }
    await clear(ORG);
  }
  await closeDb();
  summary("reports4-foot");
})().catch(async e => { console.error(e); ok("the suite ran to the end", false, e.message); await closeDb().catch(() => {}); summary("reports4-foot"); });
