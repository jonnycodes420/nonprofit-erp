// SCALE-3 · THE LOAD BAR FOR RETENTION, AND THE CAPACITY GAUGE ON /ops.
//
// Guards production's capacity decisions: the gauge is what tells Jonathan to
// add a web replica or give the worker more room (Railway settings that cost
// money), and the load bar is what the nightly holds every route to.
//
//   §1 the load bar (scripts/load/ten-orgs.js report): retention at 700 ms p95
//      passes; the planted slow retention (1,200 ms, and 850 ms against its own
//      800 ms bar) fails, by name.
//   §2 the gauge (server/perf/capacity.js summarize) on a fixture of samples:
//      each line's colour against its threshold, and the sentence:
//        three days of web lag over 100 ms   → "Add a second web replica"
//        three days of request p95 over 800  → the same
//        two days only                       → nothing to add
//        three nights of jobs waiting 15 min → "Give the worker more room"
//        both                                → both
//        no samples                          → says there are none
//   §3 /ops carries the card's answer, for a super-admin only (the door is
//      devboard1-ops's; this checks the field is there and has the sentence).
//
// PLANTED: the retention bar removed from report() turns §1's 850 ms case
// green (red here); summarize()'s three-in-a-row made two turns §2 red.
const { ok, summary, q, closeDb, api, login } = require("./helpers");
const { testNow } = require("./clock");
const TEN = require("../scripts/load/ten-orgs");
const CAP = require("../server/perf/capacity");

const route = (name, p95) => [name, Array.from({ length: 40 }, (_, i) => (i < 36 ? 100 : p95))];
const bar = (retentionP95) => TEN.report({
  stats: new Map([route("GET /donors", 300), route("GET /reports/retention", retentionP95)]),
  fivexx: new Map(), slowest: { ms: retentionP95, route: "GET /reports/retention" }, profileOpens: [400, 500], checkoutTimeouts: 0, USERS: 20, DURATION: 300000,
});

// Samples every five minutes for `days` days, ending at `now`.
function samples(now, days, f) {
  const out = [];
  for (let t = now - days * 864e5 + 3e5; t <= now; t += 3e5) out.push({ at: new Date(t).toISOString(), ...f(t) });
  return out;
}
const web = (o = {}) => ({ process: "web-a", role: "web", lagP95: 20, busyPct: 30, reqP95: 200, poolWaitP95: 5, poolSeconds: 300, poolFullSeconds: 3, queueOldestS: null, failedHour: null, ...o });
const wkr = (o = {}) => ({ process: "worker-a", role: "worker", lagP95: 10, busyPct: 20, reqP95: null, poolWaitP95: 2, poolSeconds: 300, poolFullSeconds: 0, queueOldestS: 30, failedHour: 0, ...o });
const nyHour = t => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date(t)));
const line = (c, key) => c.lines.find(l => l.key === key);

(async () => {
  // §1 the load bar
  const fine = bar(700), slow = bar(1200), tight = bar(850);
  ok("§1 retention at 700 ms p95 is inside the bar", fine.pass === true, JSON.stringify(fine.misses));
  ok("§1 the planted slow retention (1,200 ms) fails the run", slow.pass === false && slow.misses.some(m => /GET \/reports\/retention p95 1200 ms/.test(m)), JSON.stringify(slow.misses));
  ok("§1 retention has its own 800 ms bar (850 ms fails, by name)", tight.pass === false && tight.misses.some(m => /retention p95 850 ms \(its bar is 800 ms\)/.test(m)), JSON.stringify(tight.misses));
  ok("§1 another route at 850 ms is still inside the 1 s bar", !tight.misses.some(m => /GET \/donors/.test(m)));

  // SPEED-5: the four budgets, at the walk org's size and at 30,000. Planted: the budget line taken out of report() → red.
  const budgeted = (over) => TEN.report({ stats: new Map(), fivexx: new Map(), slowest: { ms: 0 }, profileOpens: [], checkoutTimeouts: 0, USERS: 2, DURATION: 0,
    budgets: [2500, 30000].flatMap(donors => Object.entries(TEN.BUDGETS).map(([name, budget]) => ({ donors, route: name, count: 30, p50: 100, p95: over === name && donors === 30000 ? budget + 212 : budget - 1, max: 900, budget, bad: 0 }))) });
  const inside = budgeted(null), each = Object.keys(TEN.BUDGETS).map(name => [name, budgeted(name)]);
  // SPEED-6: a fifth, Donors sorted by Room to give (800 ms), held at 30,000 only (TEN.ROOM_SIZES)
  ok("§1 five budgets (SPEED-6 added Room to give at 30,000), and a run inside all of them passes", each.length === 5 && TEN.BUDGETS["GET /donors (Room to give)"] === 800 && inside.pass === true, inside.misses);
  ok("§1 each one over its budget fails the run, and the miss names it, its size and by how much",
    each.every(([name, r]) => r.pass === false && r.misses.length === 1 && r.misses[0].startsWith(`${name} at 30,000 donors`) && r.misses[0].includes("212 ms over")), each.map(([, r]) => r.misses));

  // FIX-96: a red night's issue can be read on its own, and forty people follow the budgets' rule (a warning the first night,
  // red the second). Planted: miss() handed twoNights=false in the forty-person run → the first night is red.
  const fs = require("fs"), path = require("path"), dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "load-"));
  const night = (forty, p95, prev, opens = 400) => {
    const file = n => path.join(dir, n);
    for (const k of ["PREVIOUS", "PREVIOUS_FORTY"]) delete process.env[k];
    for (const [k, v] of Object.entries(prev || {})) { fs.writeFileSync(file(k), JSON.stringify(v)); process.env[k] = file(k); }
    const r = TEN.report({ stats: new Map([route("GET /donors/:id/profile", p95)]), fivexx: new Map(), slowest: { ms: p95 }, profileOpens: Array(30).fill(opens), checkoutTimeouts: 0, USERS: forty ? 40 : 20, DURATION: 180000,
      budgets: forty ? [] : [{ donors: 30000, route: "GET /donors/counts", count: 30, p50: 1, p95: 480, max: 1, budget: 500, bad: 0 }], forty, machine: { ms: 300, node: 200, postgres: 100, usual: 200, nights: [200, 300] } });
    for (const k of ["PREVIOUS", "PREVIOUS_FORTY"]) delete process.env[k];
    return r;
  };
  const twenty = night(false, 300), one = night(true, 1240, { PREVIOUS: twenty }), two40 = night(true, 1300, { PREVIOUS: twenty, PREVIOUS_FORTY: one }), after = night(true, 1240, { PREVIOUS: twenty, PREVIOUS_FORTY: night(true, 300, { PREVIOUS: twenty }) });
  ok("§1 FIX-96: forty people over a limit is a warning the first night, and red the second", one.pass && one.firstNight.length === 1 && !two40.pass && two40.misses.length === 1, [one.firstNight, one.misses, two40.misses]);
  ok("§1 FIX-96: over tonight and under it last night is a warning again; with no night before to read it is red", after.pass && after.firstNight.length === 1 && !night(true, 1240).pass, [after.firstNight, after.misses]);
  ok("§1 FIX-96: a whole profile open of 1,500 ms is over for forty people as it is for twenty", night(true, 300, { PREVIOUS: twenty, PREVIOUS_FORTY: night(true, 300, null, 1500) }, 1500).misses.length === 1 && !night(false, 300, null, 1500).pass);
  // FIX-303: with forty people, work that follows a gift and starts late is over the limit. Insights' own wait is never judged, and
  // under ten jobs of a kind nothing is. Planted: the loop in report() taken out → the first line is red.
  const late = (name, p95, n = 30, forty = true) => TEN.report({ stats: new Map(), fivexx: new Map(), slowest: { ms: 0 }, profileOpens: [], checkoutTimeouts: 0, USERS: 40, DURATION: 60000, forty,
    background: { busyMs: 30000, ofMs: 60000, jobs: [{ name, n, waiting: 0, p95, max: p95 }] } });
  const L = TEN.AFTER_A_GIFT_MS;
  ok("§1 FIX-303: what follows a gift starting late fails the forty, by name", TEN.AFTER_A_GIFT.length === 3 && L <= 8000 && TEN.AFTER_A_GIFT.every(k => late(k, L - 1).pass && !late(k, L).pass && late(k, L).misses[0].startsWith(`${k} started ${L} ms late`)), late("handler:scores", L).misses);
  ok("§1 FIX-303: Insights' own wait has no limit, nor have nine jobs, nor the twenty-person run", late("handler:insights", 60000).pass && late("handler:scores", 60000, 9).pass && late("handler:scores", 60000, 30, false).pass);
  const dear = (ms, bad = 0) => TEN.report({ stats: new Map(), fivexx: new Map(), slowest: { ms: 0 }, profileOpens: [], checkoutTimeouts: 0, USERS: 40, DURATION: 60000, forty: true,
    openCost: { donors: 5000, n: 100, rounds: [ms, ms], ms, bad } });
  const C = TEN.OPEN_COST_MS;
  ok("§1 FIX-304: a donor's page that costs the server too much fails the night, and so does one that was refused", C > 0 && C <= 84 && dear(C - 1).pass && !dear(C).pass && /^one donor's page costs the web server 84 ms/.test(dear(C).misses[0]) && !dear(C - 1, 1).pass, dear(C).misses);
  const said = TEN.issueLines(two40).join("\n");
  ok("§1 FIX-96: the issue says which answer, how slow, its limit and the night before", /GET \/donors\/:id\/profile p95 1300 ms \(limit 1000 ms\), n=40, the night before 1240 ms/.test(said), said);
  ok("§1 FIX-96: a machine half as fast again as usual is said, and excuses nothing", /took 300 ms .*Usual: 200 ms, so it is 50% slower than usual\. No limit moves with it\./.test(said) && !two40.pass, said);
  fs.rmSync(dir, { recursive: true });

  // §2 the gauge
  const now = testNow();
  const pass = { ok: true, level: "ok", detail: "last run 3h ago · slowest GET /donors p95 640 ms" };
  const quiet = CAP.summarize([...samples(now, 7, () => web()), ...samples(now, 7, () => wkr())], pass, now);
  ok("§2 a quiet week: nothing to add", quiet.advice === "none" && quiet.sentence === CAP.SAY.none, quiet.sentence);
  ok("§2 every line green, with its threshold beside it", quiet.lines.filter(l => l.key !== "load").every(l => l.dayColour === "green" && l.weekColour === "green" && /amber at .* red at /.test(l.threshold)),
    JSON.stringify(quiet.lines.map(l => [l.key, l.dayColour, l.weekColour])));
  ok("§2 the nightly load result is a line, green when it passed", line(quiet, "load").dayColour === "green" && /slowest GET \/donors/.test(line(quiet, "load").day));
  ok("§2 a failed nightly is red", line(CAP.summarize([web({ at: new Date(now).toISOString() })], { ok: true, level: "red", detail: "misses: retention" }, now), "load").dayColour === "red");

  const amber = CAP.summarize(samples(now, 1, () => web({ lagP95: 70, busyPct: 70, reqP95: 600, poolWaitP95: 100, poolFullSeconds: 45 })), pass, now);
  ok("§2 lag 70 ms, busy 70%, requests 600 ms, wait 100 ms, every connection in use 15% of the time: amber each",
    ["lagP95", "busyPct", "reqP95", "poolWaitP95", "poolFullPct"].every(k => line(amber, k).dayColour === "amber"), JSON.stringify(amber.lines.map(l => [l.key, l.day, l.dayColour])));
  const lag3 = CAP.summarize(samples(now, 3, () => web({ lagP95: 150 })), pass, now);
  ok("§2 three days of web lag over 100 ms: add a second web replica", lag3.advice === "replica" && /^Add a second web replica/.test(lag3.sentence), lag3.sentence);
  ok("§2 and the lag line is red", line(lag3, "lagP95").dayColour === "red" && line(lag3, "lagP95").day === 150);
  const req3 = CAP.summarize(samples(now, 3, () => web({ reqP95: 950 })), pass, now);
  ok("§2 three days of request p95 over 800 ms: add a second web replica", req3.advice === "replica", req3.sentence);
  const two = CAP.summarize([...samples(now - 864e5 * 1, 2, () => web({ lagP95: 150 })), ...samples(now, 1, () => web())], pass, now);
  ok("§2 two bad days and a good one: nothing to add yet", two.advice === "none", `${two.advice} ${two.days}`);
  const nyDay = t => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(t));
  const lastTwo = new Set([nyDay(now), nyDay(now - 864e5)]);
  const onlyTwo = CAP.summarize(samples(now, 3, () => web({ lagP95: 150 })).filter(r => lastTwo.has(nyDay(r.at))), pass, now);
  ok("§2 only two days of samples, both bad: not three in a row yet, and it says the web is over today", onlyTwo.advice === "watch" && onlyTwo.sentence === CAP.SAY.watch, `${onlyTwo.advice} ${onlyTwo.days}`);
  const nights = CAP.summarize([...samples(now, 3, () => web()), ...samples(now, 3, t => wkr({ queueOldestS: nyHour(t) < 6 ? 900 : 30 }))], pass, now);
  ok("§2 three nights of jobs waiting 15 minutes: give the worker more room", nights.advice === "worker" && /^Give the worker more room/.test(nights.sentence), nights.sentence);
  ok("§2 the oldest-job line is red at 900 s", line(nights, "queueOldestS").weekColour === "red" && line(nights, "queueOldestS").week === 900);
  const days = CAP.summarize([...samples(now, 3, () => web()), ...samples(now, 3, t => wkr({ queueOldestS: nyHour(t) >= 12 && nyHour(t) < 13 ? 900 : 30 }))], pass, now);
  ok("§2 a long wait in the afternoon is not a night: nothing to add", days.advice === "none", days.advice);
  const both = CAP.summarize([...samples(now, 3, () => web({ lagP95: 150 })), ...samples(now, 3, t => wkr({ queueOldestS: nyHour(t) < 6 ? 900 : 30 }))], pass, now);
  ok("§2 both at once: both steps", both.advice === "both" && both.sentence === CAP.SAY.both);
  const two2 = CAP.summarize([...samples(now, 7, () => web({ process: "web-a" })), ...samples(now, 7, () => web({ process: "web-b", lagP95: 130 }))], pass, now);
  ok("§2 one line per web replica", two2.lines.filter(l => l.key === "lagP95").length === 2
    && two2.lines.find(l => l.key === "lagP95" && /web-b/.test(l.label)).dayColour === "red");
  const failed = CAP.summarize(samples(now, 1, () => wkr({ failedHour: 7 })), pass, now);
  ok("§2 seven jobs failed in an hour is red", line(failed, "failedHour").dayColour === "red");
  const empty = CAP.summarize([], null, now);
  ok("§2 no samples: says so, and no colour", empty.advice === "empty" && empty.lines.every(l => l.dayColour === null), empty.sentence);
  // FIX-303: the share of time every connection was in use, never the busiest second. Planted: valueOf answering the most of
  // one sample turns the day with one full second red; a missing count read as 0 turns the last two red.
  const row = (o = {}) => CAP.fromRow({ at: new Date(now), process: "p", role: "web", lag_p95: 12.5, busy_pct: 40, req_p95: 300, pool_wait_p95: 1, pool_seconds: 300, pool_full_seconds: 90, queue_oldest_s: null, failed_hour: null, ...o });
  ok("§2 a stored row reads back as a sample (its seconds looked at and its seconds full)", row().poolSeconds === 300 && row().poolFullSeconds === 90 && row({ pool_seconds: null, pool_full_seconds: null }).poolSeconds === null);
  const pool = f => line(CAP.summarize([...samples(now, 1, (t) => web(f(t))), ...samples(now, 1, () => wkr())], pass, now), "poolFullPct");
  const t0 = samples(now, 1, () => ({}))[9].at;
  const oneSecond = pool(t => ({ poolFullSeconds: new Date(t).toISOString() === t0 ? 1 : 0 })), third = pool(() => ({ poolFullSeconds: 100 }));
  ok("§2 one full second in a day is green", oneSecond.day === 0 && oneSecond.dayColour === "green", oneSecond);
  ok("§2 full a third of the time is red, though the worker beside it was quiet", third.day === 33 && third.dayColour === "red", third);
  const before = CAP.summarize(samples(now, 1, () => web({ poolSeconds: null, poolFullSeconds: null })), pass, now), mixed = pool(t => (t < now - 3600e3 ? { poolSeconds: null, poolFullSeconds: null } : { poolFullSeconds: 60 }));
  ok("§2 rows from before the count say not enough yet, with no color, and are never read as 0", line(before, "poolFullPct").day === "not enough yet" && line(before, "poolFullPct").dayColour === null && mixed.day === 20 && mixed.dayColour === "amber", [line(before, "poolFullPct"), mixed]);

  // §3 /ops carries it (its own super-admin; the door itself is devboard1-ops's)
  const ORG = "org_scale3cap", SUPER = "super@scale3cap.local";
  await q(`DELETE FROM users WHERE org_id = $1`, [ORG]);
  await q(`DELETE FROM orgs WHERE id = $1`, [ORG]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind) VALUES ($1,'Scale Three HQ','scale3cap',1,'active','team','internal_test')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_scale3cap',$1,$2,$3,'Scale Three','admin',true)`,
    [ORG, SUPER, require("bcryptjs").hashSync("loadtest1234", 8)]);
  const tok = await login(SUPER);
  const r = await api("GET", "/ops", tok);
  const c = r && r.body && r.body.capacity;
  ok("§3 /ops answers the capacity card with its sentence and lines", r.status === 200 && !!c && typeof c.sentence === "string" && c.sentence.length > 10
    && Array.isArray(c.lines) && c.lines.some(l => l.key === "load") && c.lines.some(l => l.key === "lagP95"), `${r.status} ${JSON.stringify(c).slice(0, 300)}`);
  await q(`DELETE FROM users WHERE org_id = $1`, [ORG]);
  await q(`DELETE FROM orgs WHERE id = $1`, [ORG]);
})().catch(e => ok("suite ran without throwing", false, e.stack))
  .finally(async () => { await closeDb().catch(() => {}); summary(); });
