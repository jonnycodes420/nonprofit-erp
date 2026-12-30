// tests/migrate1-sheet.test.js · MIGRATE-1. THE SIGNED VERIFICATION SHEET IS RIGHT TO THE CENT, AND STAYS SIGNED.
// Guards donor data and money: an executive director signs this page.
//
//   §1 DonorPerfect and Bloomerang, an export and that system's own reports (tests/lib/migrateFiles.js, whose key is added
//      up from the rows it writes, never by Steward): the sheet prints the report's totals, Steward's side is the database's,
//      and each planted difference is on its own name: a duplicate, a refund, a future gift, and $12.34 as Not explained.
//   §2 the rows behind every number on the totals and every reason add up to that number (the figure's own route).
//   §3 PLANTED: leave one reason's rows out and Not explained grows by exactly that amount, on every line.
//   §4 sign: an admin, or a person an admin named; a sheet that moved is not signed unseen; the PDF holds the org, the files
//      and their SHA-256, the report, the signer and the build, and no donor's name; a signed row can't be changed.
//   §5 FIX-83: work done after the move moves no line and unsigns nothing. One gift edited, one deleted, one refunded, two people
//      merged, another file imported and undone: every line reads as it did, the sheet stays Signed, and each change is listed
//      under it and opens. The PDF's bytes are the same. A gift the import wrote with another amount still differs (planted).
//   §6 TYPES-1's generated files (every kind of row mixed): the file's side and Steward's foot with nothing unexplained.
//   §7 a person erased is erased from the rows the sheet keeps.
//   §8 an import is in one move only, and undoing one after signing shows.
//   §9 an import from before its rows were kept, with gifts deleted since: the sheet still ties, and lists them under it.
//   §10 FIX-71: a report that says less than the files hold: Not explained is never more than the difference, and the line that
//      can't foot is named. FIX-77: each line says whether it can be signed and what fixes it; What you imported foots to the
//      files; Sign off works, records who and when, names the lines not signed, and the sheet reads frozen as signed.
//
// RED WHEN: a reason is dropped from migrationSheet.js groupOf or a row kind from keepRows.js (§1, §3, §6); the sheet reads a gift as it
// stands now and not as it was brought over (§5, §9: red on main before FIX-83); giftState stops reading the amount (§5); the route's maySign is loosened (§4). Standard scratch stack. Sends nothing.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, BASE } = require("./helpers");
const F = require("./lib/migrateFiles");
const G = require("./fixtures/import/types1/gen.cjs");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const M = require("../server/imports/migrations/model");
const Sheet = require("../shared/numbers/migrationSheet");

const PASSWORD = "loadtest1234", sha = t => crypto.createHash("sha256").update(t).digest("hex");
let R = null;
async function login(email) { const r = await api("POST", "/auth/login", null, { email, password: PASSWORD }); if (!r.body.token) throw new Error("login failed for " + email); return r.body.token; }
async function freshOrg(id) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,legal_name,org_slug,onboarding_complete,subscription_status,plan,receipt_address) VALUES ($1,'Fernhollow (test)','Fernhollow Library Friends, Inc.',$2,1,'active','team','1 Test Way, Testville, TS 00000')`, [id, id.replace(/_/g, "-")]);
  for (const [k, role] of [["a", "admin"], ["o", "staff"], ["v", "viewer"]]) await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [`u_${k}_${id}`, id, `${k}.${id}@test.local`, bcrypt.hashSync(PASSWORD, 4), `Test ${role}`, role]);
  return { id, a: await login(`a.${id}@test.local`), o: await login(`o.${id}@test.local`), v: await login(`v.${id}@test.local`), officer: `u_o_${id}` };
}
async function importFiles(O, files) {
  const body = { fileName: files.map(f => f.name).join(" + "), sheets: files.map(f => ({ name: f.name.replace(/\.csv$/, ""), grid: f.grid || R.gridFromText(f.text) })), answers: {} };
  const u = (await api("POST", "/sheet-import/understand", O.a, body)).body;
  const answers = {};
  const c = await api("POST", "/sheet-import/commit", O.a, { ...body, answers, fileKey: u.fileKey, files: files.map(f => ({ name: f.name, bytes: Buffer.byteLength(f.text || ""), sha256: sha(f.text || "") })) });
  return { u, c };
}
async function addReports(O, mig, f) {
  const batch = (await api("POST", "/old-reports/batches", O.a, {})).body.id, ids = [];
  for (const r of Object.values(f.reports)) {
    const file = { fileName: r.fileName, file: "data:text/csv;base64," + Buffer.from(r.text).toString("base64") }, read = (await api("POST", "/old-reports/read", O.a, file)).body;
    const s = await api("POST", `/old-reports/batches/${batch}/files`, O.a, { ...file, kind: read.kind, system: read.system, mapping: read.mapping });
    ids.push({ id: s.body.sheetId });
  }
  return api("PUT", `/migrations/${mig}/reports`, O.a, { reports: ids });
}
const lineOf = (s, key) => s.sections.flatMap(x => x.lines).find(l => l.key === key) || {};
const part = (l, key) => ((l.reasons || []).find(r => r.key === key) || { value: 0 }).value;
async function rowsOf(O, src) {
  const rows = []; let r;
  for (let page = 1; page < 20; page++) { r = await api("GET", `/figures/${src.key}/rows?${new URLSearchParams({ ...src.params, pageSize: "200", page })}`, O.a); rows.push(...((r.body && r.body.rows) || [])); if (((r.body && r.body.rows) || []).length < 200) break; }
  return { status: r.status, body: { ...r.body, rows } };
}
const held = async id => (await q(`SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS c, COUNT(*) FILTER (WHERE g.amount > 0 AND NOT COALESCE(g.refunded_in_full, FALSE))::int AS n FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.deleted_at IS NULL AND g.scheduled_on IS NULL`, [id]))[0];

// The truth check's import and sheet lines. Its lapsed and on-time lines differ on main too, for a person whose latest gift
// was refunded in full (docs/needs-jonathan/MIGRATE-1.md names it for the next brief), so they are printed and not graded here.
async function truth(O) {
  const said = await assertSurfacesAgree(O.id, { token: O.a, step: "MIGRATE-1" }).then(() => [], e => e.message.split("\n").slice(1));
  const mine = said.filter(l => /^\s*- (import |verification sheet)/.test(l));
  for (const l of said) if (!mine.includes(l)) console.log("  (also on main)" + l.slice(0, 160));
  return mine.join("\n");
}

async function system(k) {
  const f = F[k](), O = await freshOrg(`org_migrate1_${k.toLowerCase()}`);
  console.log(`\n§1 ${f.system}: ${f.gifts} gifts on its report, $${(f.total / 100).toFixed(2)}`);
  const { c } = await importFiles(O, f.files);
  ok(`§1 ${k}: the export imported`, c.status === 201, JSON.stringify(c.body).slice(0, 200));
  const list = (await api("GET", "/migrations", O.a)).body, s0 = (list.suggestions || [])[0] || { imports: [] };
  ok(`§1 ${k}: Steward suggests one move from ${f.system}, and has written none`, list.migrations.length === 0 && list.suggestions.length === 1 && s0.systemLabel === f.system && s0.imports.length === 1, list);
  const mig = (await api("POST", "/migrations", O.a, { system: s0.system, importIds: s0.imports.map(i => i.id) })).body.id;
  const file = (await api("GET", `/migrations/${mig}`, O.a)).body;
  ok(`§1 ${k}: with no report it says "your export file", never ${f.system}`, file.sections.every(s => s.from === "From your export file") && /export file's own totals/.test(file.cantSee[0]), file.sections.map(s => s.from));
  ok(`§1 ${k}: the file's side has nothing unexplained`, file.sections.flatMap(s => s.lines).every(l => !l.unexplained));
  ok(`§1 ${k}: the reports went on`, (await addReports(O, mig, f)).status === 200);
  const s = (await api("GET", `/migrations/${mig}`, O.a)).body, total = lineOf(s, "total"), db = await held(O.id);
  ok(`§1 ${k}: the old total is the report's, to the cent`, total.old === f.total, [total.old, f.total]);
  ok(`§1 ${k}: Steward's total and gifts are the database's`, total.steward === Number(db.c) && lineOf(s, "gifts").steward === db.n, [total.steward, db]);
  ok(`§1 ${k}: the report's gifts and donors are on the sheet`, lineOf(s, "gifts").old === f.gifts && lineOf(s, "donors").old === f.people, [lineOf(s, "gifts").old, lineOf(s, "donors").old, f.gifts, f.people]);
  ok(`§1 ${k}: the future gift is $750.00 under its name`, part(total, "future") === -F.FUTURE && part(lineOf(s, "y:2031"), "future") === -F.FUTURE, total.reasons);
  ok(`§1 ${k}: the duplicate is $325.00 under its name`, part(total, "dup") === -F.TWICE && part(lineOf(s, "y:2025"), "dup") === -F.TWICE, total.reasons);
  ok(`§1 ${k}: the refund is on its name and year`, part(lineOf(s, "y:2025"), "refund") === -F.REFUND && part(total, "refund") <= -F.REFUND, lineOf(s, "y:2025").reasons);
  ok(`§1 ${k}: $12.34 is Not explained, on the total and on 2025 and nowhere else`, total.unexplained === -F.UNEXPLAINED && lineOf(s, "y:2025").unexplained === -F.UNEXPLAINED
    && s.sections.flatMap(x => x.lines).filter(l => l.unexplained).length === 2, s.sections.flatMap(x => x.lines).filter(l => l.unexplained).map(l => [l.label, l.unexplained]));
  const imp = lineOf(s, "imported");
  ok(`§1 ${k}: FIX-77 What you imported is the files' own total, and Steward's side foots to it with nothing unexplained`, imp.old === s.runs.reduce((n, r) => n + r.moneyCents, 0) && imp.steward === total.steward && !imp.unexplained && !imp.wrong && imp.sign && imp.sign.ok, imp);
  ok(`§1 ${k}: FIX-77 every line says whether it can be signed`, s.sections.flatMap(x => x.lines).every(l => l.sign && typeof l.sign.ok === "boolean" && /^Can be signed|^Can't be signed/.test(l.sign.why)), s.sections.flatMap(x => x.lines).filter(l => !l.sign).map(l => l.label));
  ok(`§1 ${k}: ${f.system}'s top 25 donors are all there`, s.sections[3].lines.length === 25 && s.sections[3].from.includes("Top Donors"), s.sections[3].lines.length);
  ok(`§1 ${k}: it says what the report doesn't break out`, s.cantSee.includes("Your old system's report doesn't break out soft credits."), s.cantSee);

  const opens = s.sections.flatMap(x => (x.key === "totals" || x.key === "years" ? x.lines : x.lines.slice(0, 3))).flatMap(l => [["old", l.old, l.sources.old], ["steward", l.steward, l.sources.steward], ...[...l.reasons, { key: "unexplained", value: l.unexplained }].filter(r => r.value).map(r => [r.key, r.value, l.sources.reason[r.key]])].map(x => [l, ...x]));
  const wrong = [];
  for (const [l, p, v, src] of opens) { const r = await rowsOf(O, src), rows = r.body.rows || [], sum = Math.round(rows.reduce((n, x) => n + Number(x.amount), 0) * (l.kind === "money" ? 100 : 1)); if (r.status !== 200 || sum !== v || (v && !rows.length)) wrong.push([l.label, p, v, sum, r.status]); }
  ok(`§2 ${k}: all ${opens.length} numbers open rows that add up to them`, !wrong.length, wrong.slice(0, 5));

  const { query } = require("../db"), L = await M.loadMigration(query, O.id, mig), before = M.buildSheet(L);
  for (const [kind, drop, want] of [["the duplicate", r => r.kind === "aside" && r.cents === F.TWICE, F.TWICE], ["the future gift", r => r.cents === F.FUTURE, F.FUTURE]]) {
    const gone = new Set(L.ledger.rows.filter(drop).map(r => r.gift_id)), after = M.buildSheet({ ...L, ledger: { ...L.ledger, rows: L.ledger.rows.filter(r => !drop(r)), gifts: L.ledger.gifts.filter(g => !gone.has(g.id)) } });
    ok(`§3 ${k}: leave out ${kind} and Not explained moves by exactly that`, lineOf(before, "total").unexplained - lineOf(after, "total").unexplained === want, [lineOf(after, "total").unexplained, want]);
  }
  const bad = await truth(O);
  ok(`§1 ${k}: the truth check agrees`, !bad, bad && bad.slice(0, 600));
  return { O, mig, s, f };
}

async function signing({ O, mig, f }) {
  const at = `/migrations/${mig}`, s = (await api("GET", at, O.a)).body, who = { name: "Odessa Fennimore", title: "Executive Director", stateKey: s.stateKey };
  const officer = (await api("GET", at, O.o)).body;
  ok("§4 an officer reads the sheet and isn't offered the pen", officer.headline === s.headline && officer.canSign === false && (await api("POST", at + "/sign", O.o, who)).status === 403, officer.canSign);
  ok("§4 a viewer reads it and can change nothing", (await api("GET", at, O.v)).status === 200 && (await api("PUT", at + "/reports", O.v, { reports: [] })).status === 403 && (await api("POST", at + "/sign", O.v, who)).status === 403);
  ok("§4 an officer can't name herself", (await api("PUT", at + "/signers", O.o, { userIds: [O.officer] })).status === 403);
  ok("§4 a name and a title are both needed", (await api("POST", at + "/sign", O.a, { ...who, title: " " })).status === 400);
  ok("§4 a sheet that moved isn't signed unseen", (await api("POST", at + "/sign", O.a, { ...who, stateKey: "0".repeat(64) })).status === 409);
  await api("PUT", at + "/signers", O.a, { userIds: [O.officer] });
  const signed = await api("POST", at + "/sign", O.o, who), now = (await api("GET", at, O.a)).body;
  ok("§4 named, she signs, and the sheet reads Signed", signed.status === 201 && now.state === "signed" && now.stateWords === "Signed" && now.signatures.length === 1, [signed.status, signed.body, now.stateWords]);
  const pdf = async () => Buffer.from(await (await fetch(`${BASE}${at}/signatures/${signed.body.id}/pdf`, { headers: { Authorization: `Bearer ${O.a}` } })).arrayBuffer());
  const one = await pdf(), raw = one.toString("latin1"), words = [...raw.matchAll(/\[([^\]]*)\] TJ/g)].map(m => [...m[1].matchAll(/<([0-9a-f]+)>/g)].map(h => Buffer.from(h[1], "hex").toString("latin1")).join("")).join("\n"), flat = words.replace(/\s+/g, "");
  const has = t => flat.includes(String(t).replace(/\s+/g, ""));
  const build = (await api("GET", "/health")).body.buildSha || "not recorded";   // red on staging once: the stamp is a file, not an environment variable
  ok("§4 the PDF has the legal name, both files and their SHA-256", has("Fernhollow Library Friends, Inc.") && f.files.every(x => has(x.name) && has(sha(x.text))), words.slice(0, 300));
  ok("§4 … the report by name, the total, Not explained, the signer and the build", has(`${f.system} Giving Summary`) && has((f.total / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })) && has("Not explained") && has("$12.34") && has("Odessa Fennimore, Executive Director") && has(`Steward build ${build}.`), [build, words.slice(-500)]);
  const names = (await q(`SELECT name FROM donors WHERE org_id=$1 AND name IS NOT NULL`, [O.id])).map(r => r.name), leaked = names.filter(n => n.includes(" ") && has(n));
  ok("§4 … and no donor's name", !leaked.length, leaked.slice(0, 3));
  ok("§4 its hash is the one the page keeps", sha(one) === now.signatures[0].pdfSha256);
  const refused = await q(`UPDATE migration_signatures SET signer_name='x' WHERE org_id=$1`, [O.id]).then(() => "changed", e => e.message);
  ok("§4 a signed row can't be changed, even in the database", /never changed/.test(refused), refused);

  const [g] = await q(`SELECT g.id, g.amount FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id IS NOT NULL AND g.amount > 20 AND g.scheduled_on IS NULL AND g.refund_of IS NULL AND g.pledge_id IS NULL AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.refund_of = g.id) ORDER BY g.id LIMIT 1`, [O.id]);
  const edit = await api("PUT", `/gifts/${g.id}`, O.a, { amount: Number(g.amount) + 5 });
  const LINES = x => JSON.stringify(x.sections.flatMap(k => k.lines).map(l => [l.key, l.old, l.steward, l.unexplained, l.reasons.map(r => [r.key, r.value]), l.sign.ok]));
  const after = (await api("GET", at, O.a)).body, opened = after.changedSource ? await rowsOf(O, after.changedSource) : { body: {} };
  ok("§5 one gift edited", edit.status === 200, [edit.status, edit.body]);
  ok("§5 FIX-83 the sheet still reads Signed, and no line on it moved", after.state === "signed" && after.stateWords === "Signed" && !after.changed && LINES(after) === LINES(now), [after.stateWords, lineOf(after, "total")]);
  ok("§5 FIX-83 the edit is listed under it: 1 gift changed since the import, +$5.00", after.changedGifts === 1 && after.sinceImport && after.sinceImport.gifts === 1 && after.sinceImport.cents === 500 && /^1 gift changed in Steward since the import/.test(after.sinceImport.sentence), after.sinceImport);
  ok("§5 the changed gift opens", (opened.body.rows || []).length === 1 && opened.body.rows[0].id === g.id, opened.body.rows);
  // FIX-65 (fleet F3: "the sheet shows -$1 for a +$1 change"): every difference is In Steward minus your file, with its sign,
  // and the parts add up to it. A gift $1 higher in Steward reads +$1.00; a gift $1 higher in the file reads -$1.00.
  const one$ = (oldC, nowC) => Sheet.lineOf({ key: "t", label: "t", kind: "money", printed: oldC, cells: [{ r: { kind: "gift", gift: { live: true, money: true } }, old: { cents: oldC, n: 1 }, now: { cents: nowC, n: 1 } }] });
  const up = one$(10000, 10100), down = one$(10100, 10000);
  ok("§5 FIX-65: +$1 in Steward is a difference of +$1.00, and its part says +$1.00", up.diff === 100 && up.reasons[0].value === 100 && up.unexplained === 0, up);
  ok("§5 FIX-65: +$1 in the file is a difference of -$1.00", down.diff === -100 && down.reasons[0].value === -100, down);
  const W = require("../server/imports/migrations/words");
  ok("§5 FIX-65: the headline says the sign and which way round", /The difference, In Steward minus your old system, is [+-]\$/.test(after.headline) && W.signed(100, "money") === "+$1.00" && W.signed(-100, "money") === "-$1.00", after.headline);
  ok("§5 FIX-65: every line's difference is its named parts and Not explained", after.sections.flatMap(x => x.lines).filter(l => l.diff != null).every(l => l.diff === l.steward - l.old && l.diff === l.reasons.reduce((n, r) => n + r.value, 0) + l.unexplained));
  // the rest of a working week: a gift deleted, two people merged, and another file brought in and undone
  const others = await q(`SELECT g.id, g.donor_id, ROUND(g.amount*100)::int AS c FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id IS NOT NULL AND g.id <> $2 AND g.amount > 0 AND g.scheduled_on IS NULL AND g.refund_of IS NULL AND g.pledge_id IS NULL AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.refund_of = g.id) AND d.deleted_at IS NULL ORDER BY g.id`, [O.id, g.id]);
  const del = await api("DELETE", `/gifts/${others[0].id}`, O.a), keep = others[1].donor_id, drop = others.find(x => x.donor_id !== keep && x.id !== others[0].id).donor_id;
  const merge = await api("POST", "/data-health/merge", O.a, { keptId: keep, mergedId: drop, choices: {} });
  const extra = await importFiles(O, [{ name: "later-event.csv", text: "Name,Gift Date,Amount\nQuillon Farradale,2026-02-03,40.00\nQuillon Farradale,2026-02-04,41.00\n" }]);
  const busy = (await api("GET", at, O.a)).body;
  const undo = await api("POST", `/imports/${extra.c.body.importId}/reverse`, O.a, {});
  for (let i = 0; i < 60 && !(await q("SELECT reversed_at FROM imports WHERE id=$1", [extra.c.body.importId]))[0].reversed_at; i++) await new Promise(r => setTimeout(r, 250));
  const week = (await api("GET", at, O.a)).body;
  ok("§5 FIX-83 a gift deleted, two people merged, a file imported and undone", del.status === 200 && merge.status < 300 && extra.c.status === 201 && undo.status < 300, [del.status, merge.status, merge.body, extra.c.status, undo.status]);
  const T = x => JSON.stringify(x.sections.filter(k => k.key !== "donors").flatMap(k => k.lines).map(l => [l.key, l.old, l.steward, l.unexplained, l.reasons.map(r => [r.key, r.value]), l.sign.ok]));
  ok("§5 FIX-83 … no total, year or fund moved, and the sheet still reads Signed", T(busy) === T(now) && T(week) === T(now) && week.state === "signed", [week.stateWords, lineOf(now, "donors"), lineOf(week, "donors")]);
  const later = await rowsOf(O, week.sinceImport.source), laterSum = Math.round(later.body.rows.reduce((n, r) => n + Number(r.amount) * 100, 0));
  ok("§5 FIX-83 … the edit and the deletion are the 2 rows under it, and they add up", week.sinceImport.gifts === 2 && week.sinceImport.cents === 500 - others[0].c && laterSum === week.sinceImport.cents && later.body.rows.some(r => /deleted in Steward/.test(r.detail)), [week.sinceImport, later.body.rows]);
  // FIX-88 item 4 (FIX-83 F3): an edit that moves no amount, day or fund is listed under the sheet too, at $0.00, once, and moves no line.
  const wordsOnly = others.find(x => x.id !== others[0].id && x.id !== g.id), says = await api("PUT", `/gifts/${wordsOnly.id}`, O.a, { notes: "Asked to be thanked by phone" }), noted = (await api("GET", at, O.a)).body;
  const notedRows = (await rowsOf(O, noted.sinceImport.source)).body.rows.filter(r => /notes edited in Steward/.test(r.detail));   // a row's id here is the file row's
  ok("§5 FIX-88 a note added to a gift is a row under the sheet: edited in Steward, $0.00, and no line moved", says.status === 200 && noted.sinceImport.gifts === week.sinceImport.gifts + 1 && noted.sinceImport.cents === week.sinceImport.cents
    && notedRows.length === 1 && notedRows[0].donorId === wordsOnly.donor_id && Number(notedRows[0].amount) === 0 && T(noted) === T(week) && noted.state === "signed", [says.status, noted.sinceImport, notedRows]);
  ok("§5 FIX-88 … and the gift whose amount changed is still one row, not said twice", later.body.rows.filter(r => /when it came in, .* now/.test(r.detail)).length === 1 && !later.body.rows.some(r => /amount edited/.test(r.detail)), later.body.rows);
  // PLANTED: the import itself wrote another amount than the file's. That is no later change: the line still differs by it.
  const { query } = require("../db"), L = await M.loadMigration(query, O.id, mig), k = L.ledger.rows.findIndex(r => r.kind === "gift" && r.gift_id && r.was_cents === r.cents && r.date && r.date < "2026-12-01" && !r.reason);
  const bad = M.buildSheet({ ...L, ledger: { ...L.ledger, rows: L.ledger.rows.map((r, i) => (i === k ? { ...r, was_cents: r.was_cents + 700 } : r)) } });
  ok("§5 FIX-83 a gift the import wrote $7.00 wrong is still a $7.00 difference on the line", k >= 0 && lineOf(bad, "total").steward - lineOf(week, "total").steward === 700 && part(lineOf(bad, "total"), "written") === 700, lineOf(bad, "total"));
  ok("§5 the signed PDF is the same bytes", (await pdf()).equals(one));
  const fresh = await api("POST", at + "/sign", O.a, { ...who, stateKey: s.stateKey }), last = (await api("GET", at, O.a)).body;
  ok("§5 FIX-83 a sheet read before all that can still be signed", fresh.status === 201 && last.signatures.length === 2 && last.state === "signed", [fresh.status, fresh.body, last.stateWords]);
}

// A row that never matched anyone keeps the name the file had; erasing that person takes it out there too.
async function erased({ O }) {
  // Never one §5 merged into somebody else: that record is erased with the one it went into (FIX-241), so it is refused here.
  const [d] = await q(`SELECT id, name FROM donors WHERE org_id=$1 AND name LIKE '% %' AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id=donors.id)
    AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id=donors.org_id AND m.merged_id=donors.id AND m.undone_at IS NULL) ORDER BY id LIMIT 1`, [O.id]);
  const [i] = await q(`SELECT import_id FROM import_file_rows WHERE org_id=$1 LIMIT 1`, [O.id]);
  await q(`INSERT INTO import_file_rows (org_id, import_id, n, kind, reason, words, who, cents) VALUES ($1,$2,99999,'aside','other','a row for this test',$3,0)`, [O.id, i.import_id, d.name]);
  const r = await require("./helpers").api("POST", `/donors/${d.id}/erase`, O.a, { confirm: "ERASE" });
  const [left] = await q(`SELECT who FROM import_file_rows WHERE org_id=$1 AND n=99999`, [O.id]);
  ok("§7 a person erased is erased from the file's rows", r.status === 200 && left.who === null, [r.status, r.body, left]);
}

// An import from before Steward kept a file's rows, with gifts deleted since: named as changed, never "Not explained".
async function before() {
  const O = await freshOrg("org_migrate1_before"), f = F.donorPerfect();
  await importFiles(O, f.files);
  const sug = (await api("GET", "/migrations", O.a)).body.suggestions, mig = (await api("POST", "/migrations", O.a, { system: "donorperfect", importIds: sug[0].imports.map(i => i.id) })).body.id;
  await q(`DELETE FROM import_file_rows WHERE org_id=$1`, [O.id]);
  const a = (await api("GET", `/migrations/${mig}`, O.a)).body;
  ok("§9 an older import, untouched, has nothing unexplained and nothing changed", a.sections.flatMap(x => x.lines).every(l => !l.unexplained) && !a.sinceImport, [lineOf(a, "total"), a.sinceImport]);
  const gone = await q(`SELECT id, ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND amount > 0 AND pledge_id IS NULL AND scheduled_on IS NULL AND NOT COALESCE(refunded_in_full, FALSE) AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.refund_of=gifts.id) ORDER BY id LIMIT 3`, [O.id]);
  // FIX-88: an import from before the file's rows were kept lists an edit too
  const [ed] = await q(`SELECT id, donor_id FROM gifts WHERE org_id=$1 AND amount > 0 AND pledge_id IS NULL AND NOT (id = ANY($2)) ORDER BY id LIMIT 1`, [O.id, gone.map(g => g.id)]);
  await api("PUT", `/gifts/${ed.id}`, O.a, { notes: "Came with a card" });
  const e = (await api("GET", `/migrations/${mig}`, O.a)).body, er = e.sinceImport ? (await rowsOf(O, e.sinceImport.source)).body.rows : [];
  ok("§9 FIX-88 an edit on an older import is listed under its sheet", !!e.sinceImport && e.sinceImport.gifts === 1 && e.sinceImport.cents === 0 && er.length === 1 && er[0].donorId === ed.donor_id && /notes edited in Steward/.test(er[0].detail), [e.sinceImport, er]);
  await q(`DELETE FROM interactions WHERE org_id=$1 AND metadata->>'gift_id'=$2`, [O.id, ed.id]);   // the rest of this part reads the deletions alone
  for (const g of gone) await api("DELETE", `/gifts/${g.id}`, O.a);
  const b = (await api("GET", `/migrations/${mig}`, O.a)).body, t = lineOf(b, "total"), cents = gone.reduce((n, g) => n + g.c, 0);
  ok("§9 FIX-83 three gifts deleted since move no total, and are listed under it to the cent", t.steward === lineOf(a, "total").steward && !t.unexplained && lineOf(b, "gifts").steward === lineOf(a, "gifts").steward && b.sinceImport.gifts === 3 && b.sinceImport.cents === -cents, [cents, t, b.sinceImport]);
  const open = await rowsOf(O, b.sinceImport.source);
  ok("§9 … and it opens a row that says so", open.body.rows.length === 1 && Math.round(open.body.rows[0].amount * 100) === -cents && /3 of the gifts this import brought in are no longer in Steward/.test(open.body.rows[0].detail), open.body.rows);
}

async function types1() {
  const O = await freshOrg("org_migrate1_types1");
  let key = 0, n = 0;
  for (const seed of [3, 11, 42, 97, 256]) {
    const f = G.genFile(seed), { decodeSpreadsheetBytesDetailed } = await import("../shared/importShape/readText.js");
    const { c } = await importFiles(O, [{ name: f.name, grid: R.gridFromText(decodeSpreadsheetBytesDetailed(new Uint8Array(f.bytes)).text) }]);
    if (c.status === 201) { key += f.key.moneyCents; n++; } else console.log("  seed", seed, JSON.stringify(c.body).slice(0, 200));
  }
  ok("§6 the generated files imported", n === 5, n);
  const sug = (await api("GET", "/migrations", O.a)).body.suggestions;
  const mig = (await api("POST", "/migrations", O.a, { system: "spreadsheet", importIds: sug.flatMap(s => s.imports.map(i => i.id)) })).body.id, s = (await api("GET", `/migrations/${mig}`, O.a)).body, t = lineOf(s, "total");
  ok("§6 five files are one suggested move", sug.length === 1 && sug[0].imports.length === 5, sug);
  ok("§6 Steward's side is the generator's money", t.steward === key, [t.steward, key]);
  ok("§6 nothing on the file's side is unexplained, on any line", s.sections.flatMap(x => x.lines).every(l => !l.unexplained), s.sections.flatMap(x => x.lines).filter(l => l.unexplained));
  const bad = await truth(O);
  ok("§6 the truth check agrees", !bad, bad && bad.slice(0, 600));
  // §8: an import undone after its sheet was signed
  const at = `/migrations/${mig}`, one = sug[0].imports[0].id;
  const again = await api("POST", "/migrations", O.a, { system: "spreadsheet", importIds: [one] });
  ok("§8 an import is in one move only", again.status >= 400 && /another move/.test(JSON.stringify(again.body)), again.body);
  const signed = await api("POST", at + "/sign", O.a, { name: "Mabel Thornquist", title: "Director", stateKey: s.stateKey });
  const undo = await api("POST", `/imports/${one}/reverse`, O.a, {});
  for (let i = 0; i < 60 && !(await q("SELECT reversed_at FROM imports WHERE id=$1", [one]))[0].reversed_at; i++) await new Promise(r => setTimeout(r, 250));
  const after = (await api("GET", at, O.a)).body;
  ok("§8 an import undone after signing reads Changed since signed, and leaves the sheet", signed.status === 201 && /^Changed since signed/.test(after.stateWords) && /was undone after it was signed/.test(after.changedSentence) && after.runs.length === 4 && after.signatures.length === 1, [signed.status, undo.status, undo.body, after.stateWords, after.runs.length]);
  ok("§8 … and the file's rows go with it", !(await q("SELECT 1 FROM import_file_rows WHERE import_id=$1 LIMIT 1", [one])).length);
  ok("§8 … and what is left still adds up", after.sections.flatMap(x => x.lines).every(l => !l.unexplained) && lineOf(after, "total").diff === lineOf(after, "total").reasons.reduce((n, r) => n + r.value, 0), lineOf(after, "total"));
}

// FIX-71 item 5 (fleet: a DonorPerfect sheet read "Not explained $6,372,395.31" on a difference of +$2,192,856.78).
async function contradicts({ O, mig, f }) {
  const sums = l => l.reasons.reduce((n, r) => n + r.value, 0);
  const brief = Sheet.foot({ diff: 219285678, gap: 637239531, parts: [{ key: "aside", value: -400000000 }, { key: "dup", value: -17953853 }] });
  ok("§10 the fleet's own numbers: Not explained is the difference, not three times it, and the line is called wrong", brief.unexplained === 219285678 && !brief.reasons.length && brief.wrong === "contradicts", brief);
  const some = Sheet.foot({ diff: 1000, gap: 5000, parts: [{ key: "changed", value: 1000 }, { key: "dup", value: -5000 }] });
  ok("§10 a part that makes the difference is still named when the rest can't be", some.reasons.length === 1 && some.unexplained === 0 && some.wrong === null, some);
  for (let i = 0; i < 3000; i++) {   // any parts at all: they foot, and Not explained is never more than the difference
    const n = () => Math.round((Math.random() - 0.5) * 1e6), parts = [1, 2, 3].map(k => ({ key: "p" + k, value: n() })), gap = i % 3 ? n() : 0, diff = parts.reduce((t, x) => t + x.value, 0) + gap, f = Sheet.foot({ diff, gap, parts });
    if (f.reasons.reduce((t, x) => t + x.value, 0) + f.unexplained !== diff || Math.abs(f.unexplained) > Math.abs(diff)) { ok("§10 every line foots, whatever its parts", false, { diff, gap, parts, f }); return; }
  }
  ok("§10 every line foots, whatever its parts (3,000 made up)", true);
  const at = `/migrations/${mig}`, now = lineOf((await api("GET", at, O.a)).body, "total").steward, less = now - 50000;
  const text = f.reports.summary.text.replace(/(Grand Total,[^,]+,[^,]+),.*/, `$1,${(less / 100).toFixed(2)}`);   // its own years, a smaller total
  await addReports(O, mig, { reports: { summary: { fileName: "Short Giving Summary.csv", text } } });
  const s = (await api("GET", at, O.a)).body, t = lineOf(s, "total"), lines = s.sections.flatMap(x => x.lines).filter(l => l.diff != null);
  ok("§10 on a real sheet Steward holds $500 more, and Not explained is at most that", t.diff === 50000 && Math.abs(t.unexplained) <= 50000, t);
  ok("§10 … every line foots and none is more unexplained than its difference", lines.every(l => sums(l) + l.unexplained === l.diff && Math.abs(l.unexplained) <= Math.abs(l.diff)), lines.filter(l => Math.abs(l.unexplained) > Math.abs(l.diff)));
  ok("§10 … the line says why it can't be right", /Your files hold \$[\d,.]+ more here than .+ says/.test(t.wrong || ""), t.wrong);
  ok("§10 FIX-77 … that line can't be signed, and says what fixes it", t.sign && t.sign.ok === false && t.sign.why === t.wrong && /take it off the sheet/.test(t.sign.fix || ""), t.sign);
  const imp = lineOf(s, "imported");
  ok("§10 FIX-77 … What you imported still foots to the files, and can be signed", imp.sign && imp.sign.ok && !imp.unexplained && !imp.wrong, imp);
  ok("§10 FIX-77 … the sheet names the lines it can't sign, and nothing blocks Sign off", !s.signBlocked && s.notSigned.some(l => l.key === "total") && s.notSigned.length === lines.filter(l => l.wrong).length, [s.signBlocked, s.notSigned]);
  const sign = await api("POST", at + "/sign", O.a, { name: "Odessa Fennimore", title: "Executive Director", stateKey: s.stateKey }), done = (await api("GET", at, O.a)).body;
  ok("§10 FIX-77 Sign off works", sign.status === 201, [sign.status, sign.body]);
  ok("§10 FIX-77 … it records who and when, and the lines not signed", done.signedOff && done.signedOff.id === sign.body.id && done.signedOff.name === "Odessa Fennimore" && done.signedOff.by === "Test admin" && !!done.signedOff.stamp
    && done.signedOff.notSigned.length === s.notSigned.length && done.signedOff.notSigned.some(l => l.key === "total"), done.signedOff);
  ok("§10 FIX-77 … and the sheet reads frozen as signed", done.state === "signed" && done.frozen === true && !done.changed, [done.state, done.frozen, done.stateWords]);
  const kept = ((await q(`SELECT sheet FROM migration_signatures WHERE id=$1`, [sign.body.id]))[0] || {}).sheet || {};
  ok("§10 FIX-77 … the signed copy names the lines not signed", (kept.notSigned || []).some(l => l.key === "total" && l.why), kept.notSigned);
  const open = await rowsOf(O, t.sources.reason.unexplained);
  ok("§10 … Not explained still opens, at its own amount", Math.round(open.body.rows.reduce((n, r) => n + Number(r.amount), 0) * 100) === t.unexplained, open.body.rows);
  const moved = await api("PUT", at + "/reports", O.a, { reports: [] }), after = (await api("GET", at, O.a)).body;
  ok("§10 FIX-77 a report taken off after signing shows as changed, never as still signed", moved.status === 200 && after.changed && after.state !== "signed" && after.frozen === false, [after.state, after.stateWords]);
}

(async () => {
  R = await import("../shared/sheetRead.js");
  ok("every reason has a name", Object.values(Sheet.GROUPS).every(Boolean));
  const dp = await system("donorPerfect");
  const bl = await system("bloomerang");
  await signing(dp);
  await erased(dp);
  await before();
  await contradicts(bl);
  await types1();
  summary();
  await closeDb(); process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
