// tests/erase3-records.test.js · ERASE-3. EVERY ERASURE LEAVES ONE PERMANENT RECORD WITH NO PERSONAL DETAILS, PRIVACY
// COUNTS THEM WITH FINANCE'S ERASED MONEY, AND THE CERTIFICATE FOOTS TO THE RECORD.
//
// Guards donor data (an erasure, and the proof of it). Jarvis, 19 to 20 Dec (Bug 18): "There is no erasure certificate, no
// erasure record list, no erased-people count, and no proof-of-erasure surface."
//
//   §1  an erasure writes exactly one record: the number, who erased (name and role), who asked, the counts; and no value
//       in the row holds the person's name, any word of it, or their email
//   §2  who asked is one of a fixed list: typed words (her name) are refused by the route and by the table
//   §3  the record can't be edited or deleted from an app connection
//   §4  Privacy's line: the people erased and their money equal Finance's erased line; one row per record; Trash reads it
//   §5  the certificate: the org, the number and day, what went and what stayed, the record's total to the cent, no name
//   §6  Atlas: "How many people have we erased?" is Privacy's count; "Show me the erasure for ER-…" reads the record
//   §7  scripts/ops/erase3-backfill.js: the dry run counts and writes nothing; --apply writes one "Recorded after the fact"
//       per erasure from before; twice finds nothing
//
// PLANTED (before this suite was trusted): server/erasure/records.js write() storing the erased person's stored-before name
// in asked_by (with the CHECK dropped) turns §1 red ("no value holds her name"); with the CHECK kept the erasure itself
// fails and §1 is red on "one record".
"use strict";
const { execFileSync } = require("child_process");
const { Client } = require("pg");
const { api, ok, q } = require("./helpers");
const { freshOrg, run, person, give } = require("./fleet/lib/org");

const ORG = "org_fleet_erase3";
const NAME = "Wrenna Quillfeather", EMAIL = "wrenna.quillfeather@fleet.invalid";
const NAMED = /wrenna|quillfeather/i;

run(async () => {
  const tok = await freshOrg(ORG, "Erase Three (test)");
  await q(`UPDATE orgs SET legal_name = 'Erase Three Community Trust, Inc.' WHERE id = $1`, [ORG]);
  const wrenna = await person(tok, NAME, { email: EMAIL, tags: ["Gala 2025", "Board prospect"] });
  const other = await person(tok, "Orrin Talbot");
  await give(tok, wrenna, { amount: 100, date: "2026-03-02" });
  await give(tok, wrenna, { amount: 33.5, date: "2026-06-14" });
  await give(tok, other, { amount: 40, date: "2026-06-14" });
  await q(`INSERT INTO interactions (id, org_id, donor_id, type, date, note, created_by) VALUES
             ('in_er3_a', $1, $2, 'note', '2026-06-15', 'Wrenna asked about the hospice wing', 'u_${ORG}'),
             ('in_er3_b', $1, $2, 'email', '2026-06-16', 'Re: the gala', 'u_${ORG}')`, [ORG, wrenna]);
  await q(`INSERT INTO tasks (id, org_id, donor_id, title, created_by, created_by_name) VALUES ('tk_er3_a', $1, $2, 'Call Wrenna Quillfeather', 'u_${ORG}', 'Fenna Fleetwood')`, [ORG, wrenna]);
  await q(`INSERT INTO donor_materials (id, org_id, donor_id, file_name, file_type) VALUES ('dm_er3_a', $1, $2, 'wrenna-letter.pdf', 'application/pdf')`, [ORG, wrenna]);

  // §2 first, so the person is still there: typed words are refused before anything is erased
  const typed = await api("POST", `/donors/${wrenna}/erase`, tok, { confirm: "ERASE", asked: NAME });
  ok("§2 who asked as typed words (her name) is refused, and nothing is erased", typed.status === 400
    && (await q(`SELECT erased_at FROM donors WHERE id=$1`, [wrenna]))[0].erased_at === null, typed.status);

  // §1 · what is on her record just before, counted here by hand (a gift also opens its own thank-you task, draft and line)
  const c1 = async (sql) => (await q(sql, [ORG, wrenna]))[0].n;
  const want = {
    notes_removed: await c1(`SELECT COUNT(*)::int n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='note'`),
    activity_removed: await c1(`SELECT COUNT(*)::int n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type IS DISTINCT FROM 'note'`),
    tasks_removed: await c1(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND donor_id=$2`),
    drafts_removed: await c1(`SELECT ((SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2) + (SELECT COUNT(*) FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2)
                               + (SELECT COUNT(*) FROM agent_drafts WHERE org_id=$1 AND donor_id=$2))::int n`),
    files_removed: 1, tags_removed: 2,
  };
  const er = await api("POST", `/donors/${wrenna}/erase`, tok, { confirm: "ERASE", asked: "donor_email" });
  const recs = await q(`SELECT * FROM erasure_records WHERE org_id=$1`, [ORG]);
  ok("§1 the erasure writes exactly one record", er.status === 200 && recs.length === 1, { status: er.status, body: er.body, n: recs.length });
  const r = recs[0] || {};
  const year = String(r.erased_on || "").slice(0, 4);
  ok("§1 its number is the org's first of the year, and the answer names it", r.number === `ER-${year}-0001` && er.body.record === r.number, [r.number, er.body.record]);
  ok("§1 who erased is the staff member, with their role; who asked is the choice", r.erased_by === `u_${ORG}` && r.erased_by_name === "Fenna Fleetwood"
    && r.erased_by_role === "Admin" && r.asked_by === "donor_email", r);
  ok("§1 the gifts kept: 2 gifts, $133.50", Number(r.gifts_kept) === 2 && Number(r.gifts_kept_cents) === 13350, [r.gifts_kept, r.gifts_kept_cents]);
  ok("§1 what went is what was on her record: notes, activity, tasks, drafts, the file and the two tags", want.notes_removed === 1 && want.tasks_removed >= 1
    && Object.entries(want).every(([k, v]) => r[k] === v), { want, got: Object.fromEntries(Object.keys(want).map(k => [k, r[k]])) });
  const leaked = Object.entries(r).filter(([, v]) => v != null && (NAMED.test(String(v)) || String(v).toLowerCase().includes(EMAIL)));
  ok("§1 no value in the record holds her name, a word of it, or her email", recs.length === 1 && leaked.length === 0, leaked);
  ok("§1 the record is not after the fact", r.after_the_fact === false);
  // The profile left open re-reads its next move right after the erasure; it was a 500 (nextMoveOf answers missing for an erased person).
  const ins = await api("GET", `/insights/donor/${wrenna}`, tok);
  ok("§1 the open profile's next-move read answers 404 after the erasure, never a 5xx", ins.status === 404, { status: ins.status, body: ins.body });
  // Staging fleet F3, 21 Dec: the open profile's room-to-give read was a 500 (roomToGive leaves the erased out, the route read .word of nothing).
  // Its prospect reads answer 404 for an erased person, as for one who isn't there; the writes keep SAFE-7's 410 (middleware/erasedGuard.js).
  const prospect = [["GET", "room-to-give"], ["GET", "public-filing"], ["POST", "public-filing/refresh"], ["POST", "prospect-brief"], ["DELETE", "screening"]];
  const pr = []; for (const [m, p] of prospect) pr.push([m, p, (await api(m, `/donors/${wrenna}/${p}`, tok, m === "GET" ? undefined : {})).status]);
  ok("§1 the profile's prospect reads answer 404 for an erased person and its writes 410, never a 5xx or the person's facts", pr.every(x => x[2] === (x[0] === "GET" ? 404 : 410)), pr);

  // §2, the table: even a write that skipped the route can't store words in "who asked"
  let refused = null;
  try { await q(`INSERT INTO erasure_records (id, org_id, person_id, number, year, seq, erased_at, erased_on, erased_by, erased_by_name, asked_by, created_by)
                 VALUES ('er_planted', $1, 'dn_none', 'ER-1999-0001', 1999, 1, NOW(), '1999-01-01', 'x', 'x', $2, 'x')`, [ORG, NAME]); }
  catch (e) { refused = e.code; }
  ok("§2 the table refuses who-asked words that are not on the list", refused === "23514", refused);

  // §3
  const app = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", options: "-c steward.app_connection=on",
    ssl: process.env.DB_SSL === "disable" || /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "localhost") ? false : { rejectUnauthorized: false } });
  await app.connect();
  for (const [what, sql] of [["edited", `UPDATE erasure_records SET asked_by='not_recorded' WHERE id=$1`], ["deleted", `DELETE FROM erasure_records WHERE id=$1`]]) {
    let code = null;
    try { await app.query(sql, [r.id]); } catch (e) { code = e.code; }
    ok(`§3 the record can't be ${what} from the application`, code === "23514", code);
  }
  await app.end();
  ok("§3 …and it is still as written", (await q(`SELECT asked_by FROM erasure_records WHERE id=$1`, [r.id]))[0].asked_by === "donor_email");

  // §4
  const priv = (await api("GET", "/privacy/erasures", tok)).body || {};
  const fin = (((await api("GET", "/finance/summary", tok)).body || {}).ledgerStatus || {}).foot || {};
  const [{ n: erasedPeople }] = await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND erased_at IS NOT NULL AND deleted_at IS NULL`, [ORG]);
  const L = priv.line || {};
  ok("§4 Privacy's people erased is the org's erased people (1)", L.people === erasedPeople && L.people === 1, L);
  ok("§4 Privacy's money equals Finance's erased line to the cent", fin.erased && Math.round(fin.erased.amount * 100) === L.cents && L.cents === 13350, { fin: fin.erased, privacy: L.cents });
  ok("§4 the line reads as one sentence: the count, then the amount", L.sentence === "1 person erased. $133.50 they gave stays on file with no name, on Finance's erased line and in no total.", L.sentence);
  ok("§4 one row per record, numbered, footing to the record", (priv.rows || []).length === 1 && priv.rows[0].number === r.number && priv.rows[0].cents === 13350
    && /by email/.test(priv.rows[0].askedWords) && !NAMED.test(JSON.stringify(priv)), priv.rows);
  ok("§4 the screen says Steward never sends the certificate", /never sends/.test(priv.neverSent || ""), priv.neverSent);

  // §5
  const cert = (await api("GET", `/privacy/erasures/${encodeURIComponent(r.number)}/certificate`, tok)).body || {};
  const t = cert.text || "";
  ok("§5 the certificate names the org's legal name, the number and the day", t.startsWith("Erase Three Community Trust, Inc.") && t.includes(`Record ${r.number}`)
    && /At their request, this person's personal information was erased from Steward on [A-Z][a-z]+ \d{1,2}, \d{4}\./.test(t), t.slice(0, 300));
  ok("§5 …what went and what stayed, with the record's total to the cent", t.includes("Kept: 2 gifts ($133.50) as anonymous gifts") && t.includes("1 note,") && t.includes(`${want.tasks_removed} task`) && t.includes("2 tags")
    && cert.cents === Number(r.gifts_kept_cents) && cert.gifts === Number(r.gifts_kept), t);
  ok("§5 …who did it and who asked, and no personal detail", t.includes("Erased by: Fenna Fleetwood, Admin") && t.includes("Requested by: The person, by email")
    && !NAMED.test(t) && !t.includes("@"), t);
  ok("§5 …and what Steward can't look in, which may still name them", /scans or photos/.test(t) && /attached to other people's emails/.test(t), t);
  const pdf = await fetch(`${require("./helpers").BASE}/privacy/erasures/${encodeURIComponent(r.number)}/certificate.pdf`, { headers: { Authorization: "Bearer " + tok } });
  const bytes = Buffer.from(await pdf.arrayBuffer());
  ok("§5 the PDF downloads as one PDF", pdf.status === 200 && /application\/pdf/.test(pdf.headers.get("content-type") || "") && bytes.slice(0, 5).toString() === "%PDF-"
    && (bytes.toString("latin1").match(/\/Type \/Page\b/g) || []).length === 1, [pdf.status, bytes.length]);
  const missing = await api("GET", `/privacy/erasures/ER-1999-0042/certificate`, tok);
  ok("§5 a number that is not the org's is not found", missing.status === 404, missing.status);

  // §6
  const askCount = await api("POST", "/atlas", tok, { text: "How many people have we erased?", source: "typed" });
  const said = (((askCount.body || {}).request || {}).lines || []).map(l => l.line).join(" ");
  ok("§6 Atlas's count of erased people is Privacy's", said.startsWith(`${L.people} person erased.`) && said.includes("$133.50"), said);
  const askOne = await api("POST", "/atlas", tok, { text: `Show me the erasure for ${r.number}`, source: "typed" });
  const one = (((askOne.body || {}).request || {}).lines || []).map(l => l.line).join(" ");
  ok("§6 Atlas reads one record by its number", one.includes(r.number) && one.includes("$133.50") && !NAMED.test(one), one);

  // §7 an erasure from before ERASE-3: a person marked erased with no record
  await q(`UPDATE donors SET name='Erased person', email=NULL, erased_at = NOW() - INTERVAL '3 days' WHERE id=$1`, [other]);
  const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" };
  const dry = execFileSync("node", ["scripts/ops/erase3-backfill.js", `--org=${ORG}`], { env, encoding: "utf8" });
  ok("§7 the dry run finds the one erasure with no record and writes nothing", /dry run: 1 erased people/.test(dry)
    && (await q(`SELECT COUNT(*)::int n FROM erasure_records WHERE org_id=$1`, [ORG]))[0].n === 1, dry);
  const wet = execFileSync("node", ["scripts/ops/erase3-backfill.js", `--org=${ORG}`, "--apply"], { env, encoding: "utf8" });
  const late = await q(`SELECT * FROM erasure_records WHERE org_id=$1 AND person_id=$2`, [ORG, other]);
  ok("§7 --apply writes one record, after the fact, with the gifts it can still see and the rest unknown", /applied: 1 records/.test(wet) && late.length === 1
    && late[0].after_the_fact === true && late[0].asked_by === "not_recorded" && Number(late[0].gifts_kept_cents) === 4000 && late[0].notes_removed === null, late[0] || wet);
  const again = execFileSync("node", ["scripts/ops/erase3-backfill.js", `--org=${ORG}`], { env, encoding: "utf8" });
  ok("§7 run twice, it finds nothing", /dry run: 0 erased people/.test(again), again);
  const after = (await api("GET", "/privacy/erasures", tok)).body || {};
  const fin2 = (((await api("GET", "/finance/summary", tok)).body || {}).ledgerStatus || {}).foot || {};
  ok("§7 Privacy now lists both and still foots to Finance", after.rows.length === 2 && after.line.people === 2 && after.line.cents === 17350
    && Math.round(fin2.erased.amount * 100) === after.line.cents && after.rows.some(x => x.afterTheFact && /Recorded after the fact/.test(x.afterTheFactWords)), after.line);
});
