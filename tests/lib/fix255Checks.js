// tests/lib/fix255Checks.js · FIX-255. A BANK DEPOSIT IS RECORDED WHOLE OR NOT AT ALL, AND PRESSING RECORD AGAIN NEVER RECORDS IT
// TWICE. Run by tests/fix86-deposit-on-file.test.js.
//
// One slip of 7 lines, $530: five new gifts ($360), one of them a pledge payment and two of them from new people; a $150 check typed
// three days before; a $20 bookstore payment. A server of its own dies, or has one statement fail, at each place the save goes through
// (killAtCommit.js). What is left is read from the rows, never from an answer.
//
// Seen red: on main, 47 of the suite's first 93 checks. With one thing taken out: the transaction, 28; the sheet's id, 12; the question, 4;
// the line in depositKnown.js, 2.
// The colleague's merge and the Trash (review, round 1) were seen red at b1b3df8f: a deadlock, and two gifts on somebody who was gone.
"use strict";
const { spawn } = require("child_process");
const fs = require("fs"), net = require("net"), os = require("os"), path = require("path");
const H = require("../helpers"), { api, q, ok } = H;
const { freshOrg, person, give, PASSWORD } = require("../fleet/lib/org");
const { dayOffset } = require("../clock");
const { assertSurfacesAgree } = require("./surfacesAgree");

const ROOT = path.join(__dirname, "../..");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const NOT_SAVED = "Steward couldn't record this deposit, so nothing from it was saved. Press Record again.";
const day = dayOffset(-1), short = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const LINES = [["Ana Birch", "50.00"], ["Cora Newell", "60.00"], ["Ana Birch", "100.00"], ["Ben Cole", "150.00"], ["Ana Birch", "20.00"], ["Dov Marsh", "70.00"], ["Ben Cole", "80.00"]];

// A server of this file's own on the same database, which does what the file `arm` says.
// Between being found free and being taken, a port can go to another suite's server, which then answers /ready and records the deposits as
// usual. So it is ours only once our own server says it runs there, and a port that was lost is picked again.
async function breakable(tag, mail, tries = 4) {
  const arm = path.join(os.tmpdir(), `f255-${process.pid}-${tag}`), port = await freePort(), dead = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", DB_SSL: "disable",
    PORT: String(port), STEWARD_PROCESS: "web", TEST_MODE: "1", DISABLE_RATE_LIMIT: "1", DISABLE_BACKGROUND_TICKS: "1", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret",
    STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", RESEND_API_KEY: "re_dummy_local", FOUNDER_EMAIL: "ops@fleet.test", RESEND_BASE_URL: mail || `http://localhost:${dead}`, SENTRY_DSN: "",
    KILL_AT_COMMIT: arm, NODE_OPTIONS: `-r ${path.join(__dirname, "killAtCommit.js")}` } });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const gone = new Promise(r => child.once("exit", r)), base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (log.includes("[port] not ours") && tries > 1) { if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL"); await gone; return breakable(tag, mail, tries - 1); }
    if (log.includes(`running on port ${port}`) && (await fetch(`${base}/ready`).catch(() => null))?.status === 200) break;
    if (child.exitCode !== null || i > 480) throw new Error(`the server did not start: ${log.slice(-800)}`);
    await sleep(250);
  }
  const post = async (p, body, tok) => { try { const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; } catch { return { status: "no answer", body: {} }; } };
  return { log: () => log, arm: a => fs.writeFileSync(arm, JSON.stringify(a)), died: async () => { await Promise.race([gone, sleep(10000)]); return child.signalCode === "SIGKILL"; }, fired: () => !fs.existsSync(arm),
    post, press: async (o, body) => post("/deposits/commit", body, (await post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body.token),
    end: async () => { if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL"); await gone; fs.rmSync(arm, { force: true }); } };
}

let ids = 0;
const newId = () => `imp_f255${(++ids).toString(16).padStart(4, "0")}${process.pid.toString(16).padStart(6, "0")}`;
async function set(tag) {
  const id = `org_fleet_f255${tag}`, tok = await freshOrg(id, "FIX-255 deposits (test)"), fund = `ff_f255${tag}`;
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [fund, id]);
  const ana = await person(tok, "Ana Birch"), ben = await person(tok, "Ben Cole");
  const old = await give(tok, ben, { amount: 150, date: dayOffset(-4), paymentMethod: "Check", fundId: fund });
  await q("INSERT INTO pledges (id,org_id,donor_id,amount,status) VALUES ($1,$2,$3,200,'open')", [`p_${tag}`, id, ana]);
  await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,100),($5,$2,$3,2,$6,100)", [`pi1_${tag}`, id, `p_${tag}`, dayOffset(-2), `pi2_${tag}`, dayOffset(60)]);
  const j = await api("POST", "/journeys", tok, { name: "First gift", trigger: "first_gift", steps: [{ type: "follow_up", label: "Call", offsetDays: 0 }], priority: 50, enabled: true });
  if (j.status >= 300) throw new Error("journey: " + j.text);
  await H.drainQueue({ orgId: id });
  const o = { id, tok, fund, old };
  o.start = await left(o);
  o.slip = (x = {}) => ({ paste: LINES.map(l => l.join("\t") + "\tGeneral").join("\n"), depositDate: day, slipTotal: "530.00", lines: [], confirmFarOutsideLines: [1, 2, 3, 4, 5, 6, 7], depositId: newId(),
    resolutions: { ...Object.fromEntries(LINES.map((_, i) => [i + 1, { fundId: fund }])), 5: { notAGift: true } }, ...x });
  return o;
}
// Everything a deposit writes, and what follows it. `loose`: anything that names a deposit no list shows.
async function left(o) {
  await H.drainQueue({ orgId: o.id });
  const [r] = await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT ROUND(SUM(amount)*100) FROM gifts WHERE org_id=$1)::int AS cents, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int AS people,
      (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND type='payment')::int AS payments, (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND type='gift')::int AS lines,
      (SELECT COUNT(*) FROM fin_transactions WHERE org_id=$1 AND gift_id IS NOT NULL)::int AS books, (SELECT COUNT(*) FROM pledge_installments WHERE org_id=$1 AND paid_gift_id IS NOT NULL)::int AS paid,
      (SELECT status FROM pledges WHERE org_id=$1) AS pledge, (SELECT COUNT(*) FROM imports WHERE org_id=$1 AND reversed_at IS NULL)::int AS deposits, (SELECT COUNT(*) FROM deposit_marks WHERE org_id=$1 AND undone_at IS NULL)::int AS marks,
      (SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1)::int AS thanks, (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1)::int AS journeys,
      (SELECT COUNT(*) FROM gifts g WHERE org_id=$1 AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.reversed_at IS NULL AND i.id IN (g.import_id, SUBSTR(g.deposit_ref, 13))) AND (import_id IS NOT NULL OR deposit_ref IS NOT NULL))::int AS loose,
      (SELECT COUNT(*) FROM events_outbox WHERE org_id=$1 AND relayed_at IS NULL)::int AS untold,
      (SELECT COUNT(*) FROM donors d CROSS JOIN LATERAL (SELECT ROUND(COALESCE(SUM(amount),0)*100) AS c, COUNT(*) AS n FROM gifts g WHERE g.donor_id=d.id) t
        WHERE d.org_id=$1 AND d.deleted_at IS NULL AND (ROUND(COALESCE(d.total_giving,0)::numeric*100) <> t.c OR COALESCE(d.gift_count,0) <> t.n))::int AS off`, [o.id]);
  r.open = (((await api("GET", "/finance/deposits/open", o.tok)).body || {}).gifts || []).map(g => g.cents).join();
  return r;
}
// The whole slip, on top of what was there: 5 gifts, their books and timeline lines, 2 people, 1 payment, 1 installment, 1 deposit
// that also holds the check, one thank-you a person, and a first-gift journey for each of the three who hadn't given.
const WHOLE = { gifts: 6, cents: 51000, people: 4, payments: 1, lines: 6, books: 6, paid: 1, pledge: "open", deposits: 1, marks: 1, thanks: 5, journeys: 3, loose: 0, untold: 0, off: 0, open: "" };
const alike = (what, got, want) => { const off = Object.keys(want).filter(k => got[k] !== want[k]).map(k => `${k}: ${got[k]}, not ${want[k]}`); ok(what, !off.length, off); };
const press = (o, body) => api("POST", "/deposits/commit", o.tok, body);
const undo = (o, id) => api("POST", `/imports/${id}/reverse`, o.tok, {});
const said = r => (r.body && (r.body.sentence || r.body.message || r.body.error)) || null;
// What Undo must leave is what was there before, with the first-gift journeys its gifts started out too (FIX-270).
const after = async (o, id, tag) => {
  const u = await undo(o, id);
  alike(`${tag}: Undo takes back every row, and the $150 check waits for a deposit again`, { u: u.status, ...await left(o) }, { u: 200, ...o.start });
  const r = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: tag });
  ok(`${tag}: every screen agrees on the money`, r.ok, r.diffs.slice(0, 4));
};

async function fix255Checks() {
  const only = process.env.FIX255_ONLY;   // one part, by its first words, while working on it
  const PLACES = [
    ["stopped after the check on file goes on", { at: "UPDATE gifts SET deposited_on" }],
    ["stopped after a new person", { at: "INSERT INTO donors" }],
    ["stopped in the middle of the pledge payment", { at: "INSERT INTO gifts", n: 3 }],   // the slip's third line, which is a third gift
    ["stopped after the 4th gift", { at: "INSERT INTO gifts", n: 4 }],
    ["stopped at the deposit's own row", { at: "INSERT INTO imports" }],
    ["stopped as it is being saved", { before: "INSERT INTO imports" }],
    ["the 4th gift fails", { fail: "INSERT INTO gifts", n: 4 }],
    ["a gift's line in the books fails", { fail: "INSERT INTO fin_transactions", n: 2 }],
    ["the pledge can't be worked out", { fail: "UPDATE pledges SET" }],
    ["the people's totals can't be worked out", { fail: "UPDATE donors d" }],
  ];
  const broken = async ([what, arm], i) => {
    const o = await set("s" + i), w = await breakable("s" + i), body = o.slip();
    try {
      w.arm({ only: o.id, ...arm });
      const r = await w.press(o, body);
      if (arm.fail) ok(`${what}: she is told that nothing was saved, and to press Record again`, w.fired() && r.status === 503 && said(r) === NOT_SAVED, [w.fired(), r.status, said(r), w.log().slice(-600)]);
      else ok(`${what}: the server was stopped there`, r.status === "no answer" && await w.died(), [r, w.log().slice(-300)]);
    } finally { await w.end(); }
    alike(`${what}: nothing is saved, nothing is started, and the $150 check still waits for a deposit`, await left(o), o.start);
    const again = await press(o, body);
    alike(`${what}: Record pressed again records the slip, whole`, { status: again.status, ...await left(o) }, { status: 201, ...WHOLE });
    await after(o, again.body.id, what);
  };

  // The save is in, and what comes after it goes wrong. Told that it is in, because it is.
  const late = async ([what, arm], i) => {
    const o = await set("l" + i), w = await breakable("l" + i), body = o.slip();
    try {
      w.arm({ only: o.id, ...arm });
      const r = await w.press(o, body);
      ok(`${what}: she is told the deposit is in`, w.fired() && r.status === 201 && r.body.depositCents === 51000 && r.body.depositGifts === 6, [w.fired(), r.status, said(r)]);
    } finally { await w.end(); }
    await q("UPDATE events_outbox SET created_at = NOW() - INTERVAL '1 hour' WHERE org_id=$1 AND relayed_at IS NULL", [o.id]);   // the sweep finds what was left
    if (arm.fail && /relayed/.test(arm.fail)) return ok(`${what}: its gifts' events are kept for the sweep`, (await q("SELECT COUNT(*)::int AS n FROM events_outbox WHERE org_id=$1 AND type='gift.recorded' AND ready", [o.id]))[0].n === 6);
    alike(`${what}: and all of it is`, await left(o), WHOLE);
  };

  const again = async () => {
    const o = await set("again"), two = await set("other"), body = o.slip(), r = await press(o, body);
    alike("recorded once, the slip is whole", { status: r.status, ...await left(o) }, { status: 201, ...WHOLE });
    const order = (await q("SELECT ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND import_id=$2 ORDER BY created_at", [o.id, r.body.id])).map(g => g.c).join(" ");
    ok("its gifts stand in the order of the slip", order === "5000 6000 10000 7000 8000", order);
    const t = await press(o, body);
    alike("the same press again is told what is in, and nothing is written", { status: t.status, already: t.body.already, id: t.body.id, held: `${t.body.depositGifts} ${t.body.depositCents}`, ...await left(o) }, { status: 200, already: true, id: r.body.id, held: "6 51000", ...WHOLE });
    const CHANGED = "This slip was already recorded, before your last change. Undo that deposit first, then record it again.";
    const six = LINES.map((l, i) => (i === 6 ? ["Ben Cole", "90.00"] : l)).map(l => l.join("\t") + "\tGeneral").join("\n");
    for (const [what, x] of [["the date", { depositDate: dayOffset(-2) }], ["a line and the total", { paste: six, slipTotal: "540.00" }], ["a name", { paste: body.paste.replace("Dov Marsh", "Dov Marshall") }], ["an answer", { resolutions: { ...body.resolutions, 7: { notAGift: true } } }],
      ["who a new person is", { lines: [{ line: 2, person: { phone: "555-010-2000" } }] }]]) {
      const c = await press(o, { ...body, ...x });
      ok(`she changed ${what} and pressed again: told so, and nothing is written`, c.status === 409 && said(c) === CHANGED, [c.status, said(c)]);
    }
    // Another organization that sends this id learns nothing, and its own slip is recorded once.
    const mine = { ...two.slip(), depositId: body.depositId }, a = await press(two, mine), b = await press(two, mine);
    alike("another organization's press under this id records its own slip, once", { a: a.status, b: b.status, already: b.body.already, same: a.body.id === r.body.id, ...await left(two) }, { a: 201, b: 200, already: true, same: false, ...WHOLE });
    alike("…and this one's is as it was", await left(o), WHOLE);

    // The same slip entered fresh: the check typed days before is known too, and she is asked before anything is written.
    const plan = (await api("POST", "/deposits/plan", o.tok, o.slip())).body, st = plan.lines.map(l => `${l.state}${l.goesOn ? "+" : ""}`).join(" ");
    ok("entered fresh, every gift on it reads as already on file, the older check too", st === "on_file on_file on_file on_file not_a_gift on_file on_file" && /already on a deposit/.test(plan.lines[3].onFileWhere || ""), st);
    const anyway = { ...o.slip(), confirmFarOutsideLines: [1, 2, 3, 4, 5, 6, 7] }; anyway.resolutions[7] = { ...anyway.resolutions[7], recordAnyway: true };
    const ask = await press(o, anyway);
    ok("…and she is asked if it is a second deposit", ask.status === 409 && ask.body.code === "second_deposit" && said(ask) === `A deposit of $530.00 for ${short(day)} is already recorded, by Fenna Fleetwood. If this is the same slip, go back.`, ask.body);
    alike("…going back writes nothing", await left(o), WHOLE);
    const yes = await press(o, { ...anyway, confirmSecondDeposit: true });
    alike("…saying yes writes one more", { status: yes.status, ...await left(o) }, { status: 201, ...WHOLE, gifts: 7, cents: 59000, lines: 7, books: 7, payments: 2, deposits: 2 });
    ok("another total on the same day is never asked about", (await press(o, { ...o.slip(), paste: "Ben Cole\t12.00\tGeneral", slipTotal: "12.00", resolutions: { 1: { fundId: o.fund } } })).status === 201);
    const later = (await api("POST", "/deposits/plan", o.tok, { ...o.slip(), depositDate: dayOffset(0) })).body.lines[3];
    ok("a second $150 check on another day's slip is a new gift", later.state === "placed", later);

    await undo(o, r.body.id);
    const gone = await press(o, body);
    ok("once it is undone, the old press doesn't bring it back", gone.status === 409 && said(gone) === "That deposit was undone. Read the slip again to record it.", gone.body);
  };
  const atOnce = async () => {
    const o = await set("same"), body = o.slip(), [a, b] = await Promise.all([press(o, body), sleep(60).then(() => press(o, body))]);
    alike("two presses of one sheet, 60 ms apart, record it once", { told: [a.status, b.status].sort().join(), ...await left(o) }, { told: "200,201", ...WHOLE });
    await after(o, a.body.id, "two presses of one sheet");
    const p = await set("tabs"), [c, d] = await Promise.all([press(p, p.slip()), sleep(60).then(() => press(p, p.slip()))]);
    alike("two tabs with the same slip record it once, and the second is asked", { told: [c.status, d.status].sort().join(), ...await left(p) }, { told: "201,409", ...WHOLE });
  };

  // A colleague merges somebody on the slip, or puts them in the Trash, while it is being saved. `hold` is where the save stands
  // still meanwhile: until the colleague's change is done, or for a second and a half where their change has to wait for the save (`fits`).
  // On a slow machine a second and a half alone ran out before the colleague was done, and the slip was rightly saved first.
  const GONE = "Somebody on this slip was merged or moved to the Trash since you read it, so nothing was recorded. Read the slip again.";
  const meanwhile = async ([what, hold, who, how, fits], i) => {
    const o = await set("m" + i), w = await breakable("m" + i), body = o.slip(), kept = await person(o.tok, "Bea Hart");
    const [{ id }] = await q("SELECT id FROM donors WHERE org_id=$1 AND name=$2", [o.id, who]), start = await left(o), done = path.join(os.tmpdir(), `f255-${process.pid}-done${i}`);
    try {
      w.arm({ only: o.id, hold, ...(fits ? { ms: 1500 } : { ms: 60000, until: done }) });
      const slip = w.press(o, body);
      for (let n = 0; !w.fired() && n < 400; n++) await sleep(25);
      const theirs = how === "merge" ? await api("POST", "/data-health/merge", o.tok, { keptId: kept, mergedId: id, choices: {} }) : await api("DELETE", `/donors/${id}`, o.tok);
      fs.writeFileSync(done, "");
      const r = await slip;
      const [{ lost }] = await q("SELECT COUNT(*)::int AS lost FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id IS NOT NULL AND d.deleted_at IS NOT NULL", [o.id]);
      ok(`${what}: the colleague's change goes through`, theirs.status < 300, [theirs.status, said(theirs)]);
      ok(`${what}: no gift of the slip is on somebody who is gone`, lost === 0, lost);
      // Thank-yous are left out of this one comparison: a draft is written after the save, for the person named when the gift was saved
      // (outreach/handlers/thankYouDraft.js). Somebody merged away before that gets none, so 4 or 5 is only timing. On main too, for any
      // typed gift; a build of its own.
      if (fits) alike(`${what}: the slip is saved first, whole`, { status: r.status, ...await left(o), thanks: null }, { status: 201, ...WHOLE, thanks: null });
      else {
        ok(`${what}: she is told why, and to read the slip again`, r.status === 409 && said(r) === GONE, [r.status, said(r)]);
        const l = await left(o);
        alike(`${what}: nothing of the slip is saved`, { gifts: l.gifts, deposits: l.deposits, marks: l.marks, payments: l.payments, paid: l.paid }, { gifts: start.gifts, deposits: 0, marks: 0, payments: 0, paid: 0 });
      }
      const s = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: what });
      ok(`${what}: every screen agrees on the money`, s.ok, s.diffs.slice(0, 4));
    } finally { await w.end(); fs.rmSync(done, { force: true }); }
  };
  const ON = "UPDATE gifts SET deposited_on", READ = "SELECT actor_user_name AS who FROM imports";   // the check has gone on; the slip has just been read again
  const RACES = [
    ["the older check's person is merged as the check goes on", ON, "Ben Cole", "merge", true],
    ["a person on the slip is merged once it has been read", READ, "Ana Birch", "merge", false],
    ["the older check's person goes to the Trash once it has been read", READ, "Ben Cole", "trash", false],
  ];
  const early = async () => {
    const o = await set("early"), w = await breakable("early"), body = o.slip();
    try {
      w.arm({ only: body.depositId, fail: "SELECT \\* FROM imports WHERE id" });
      const r = await w.press(o, body);
      ok("the look for this sheet's deposit fails: she is never told what isn't known", w.fired() && r.status === 503 && /^Steward lost the connection before it heard back\. Press Record again\./.test(said(r) || ""), [w.fired(), r.status, said(r)]);
    } finally { await w.end(); }
    alike("the look for this sheet's deposit fails: nothing is saved", await left(o), o.start);
  };
  // Every failed deposit counts toward the alert for a burst of server errors (25 in ten minutes): 20 fail before the save, 5 inside it.
  const burst = async () => {
    const o = await set("burst"), w = await breakable("burst"), { token } = (await w.post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body;
    try {
      await q("DELETE FROM ops_alert_marks WHERE hour_key LIKE '5xx_burst:%'");
      const told = {};
      for (let n = 0; n < 25; n++) {
        const body = o.slip();
        w.arm(n < 20 ? { only: body.depositId, fail: "SELECT \\* FROM imports WHERE id" } : { only: o.id, fail: "INSERT INTO imports" });
        const r = await w.post("/deposits/commit", body, token); told[r.status] = (told[r.status] || 0) + 1;
        if (n === 23) ok("24 failed deposits are not a burst yet", !/\[ops-alert\] 5xx_burst/.test(w.log()));
      }
      await sleep(300);
      ok("the 25th failed deposit in ten minutes raises the alert", told[503] === 25 && /\[ops-alert\] 5xx_burst/.test(w.log()), [told, w.log().slice(-300)]);
    } finally { await w.end(); }
  };
  if (only === "burst") return void await burst();
  if (only === "races") return void await Promise.all([early(), ...RACES.map(meanwhile)]);
  if (only === "again") return void await Promise.all([again(), atOnce()]);
  if (only) return void await Promise.all(PLACES.filter(p => p[0].startsWith(only)).map((p, i) => broken(p, i)));
  await Promise.all([again(), atOnce(),
    ...[["the answer to the save itself is lost", { cut: "INSERT INTO imports" }], ["starting what follows its gifts fails", { fail: "SET relayed_at = NOW.. WHERE id = ANY", only: "" }], ["the audit entry fails", { fail: "SELECT id, name, source_filename, donors_created" }]].map(late)]);
  await Promise.all([early(), burst(), ...RACES.map(meanwhile)]);
  for (let i = 0; i < PLACES.length; i += 5) await Promise.all(PLACES.slice(i, i + 5).map((p, k) => broken(p, i + k)));
}
module.exports = { fix255Checks, breakable, sleep };
