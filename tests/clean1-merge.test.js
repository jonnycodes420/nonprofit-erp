// tests/clean1-merge.test.js · CLEAN-1, Test 1. A MERGE MOVES EVERYTHING,
// guards: INV-24 (docs/INVARIANTS.md)
// FOOTS TO THE CENT, AND UNDOES EXACTLY.
// battery: parts CLEAN1_PART=merges,undos
//
// The July merge moved a hand-kept list of about twenty tables, and every
// table added since had to remember to join it. Most didn't. So this suite
// does not trust the list: it reads db.js, finds every column that points at
// a person (a REFERENCES donors(id), or a name like donor_id / person_id /
// *_donor_id / *_person_id), and
//
//   §1  every one of them is in MERGE_REFS or in NOT_MOVED with a reason, and
//       so is every foreign key to donors the live database actually has
//   §2  a row is planted in EVERY one of those tables pointing at the person
//       being merged away; after the merge none still points at them and every
//       one points at the kept person (the twins the kept person already had
//       are set aside, never lost)
//   §3  the kept person's lifetime giving equals the two before, to the cent
//   §4  undo puts back both people and every row in every table, byte for byte
//   §5  a merge that would leave one person with two current memberships is
//       refused, and refusing changes nothing
//   §6  ATLAS-24: two records holding one identical gift: Compare names it, says
//       Lifetime if it is one gift and the 30-day Undo; the merge keeps both
//   §7  FIX-249 (lib/fix249Checks.js): refunds, edits, deletions and their undos, during a merge, its Undo, and after
//   §8  FIX-251 (lib/fix251Checks.js): every door that adds to, or changes, somebody merged away or in the Trash
//   §9 to §15  FIX-275 and FIX-282 part 2 (lib/fix275Checks.js): merges undone in any order, what was changed since, and what a gift started
//
// HOW IT WOULD GO RED. Add a table with a donor_id to db.js and leave it out
// of MERGE_REFS (§1). Drop a table from MERGE_REFS (§2: its planted row still
// points at the merged person). Lose a gift in the move, or sum in floats
// (§3). Restore one of the donor rows from a JS Date instead of the stored
// text, or forget a set-aside row (§4: microseconds and the row differ).
// Planted: removing "volunteer_magic_links" from MERGE_REFS turned §1
// red; skipping the set-aside re-insert turned §4 red. WIRE-1: removing
// "calendar_events.person_ids" from MERGE_REFS turned §1 red (the widened
// pattern now sees TEXT[] person_ids and entity_id) and §2's two-person
// meeting red; restored, green.
//
// Standard scratch stack (tests/README.md). It plants rows with foreign-key
// checks off in ITS OWN session only (session_replication_role), so a table's
// other required columns can hold placeholders; the server's own work runs
// with every check on.
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { BASE, ok, summary, q, api, login: signIn, closeDb, drainQueue, STRIPE_MOCK_PORT } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");   // HARDEN-1
async function surfacesAgree(label, orgId, token) {
  const r = await assertSurfacesAgree(orgId, { token, soft: true, label });
  ok(`every surface agrees ${label} (${r.ms}ms)`, r.ok, r.diffs.slice(0, 6));
  for (const d of r.diffs) console.log("        " + d);
}

const { MERGE_REFS, NOT_MOVED, KEY_COLS, refMatch } = require("../routes/dataHealth");

const ORG = "org_clean1m";
const A = "dn_c1m_kept", B = "dn_c1m_gone", C = "dn_c1m_other", D = "dn_c1m_d", E = "dn_c1m_e";
const ME = "u_c1m";

// ── §1 source: every person pointer in db.js ────────────────────────────────
function personColumnsInDbJs() {
  // RULES-1: and every build's own DDL file (server/db/ddl/builds/), the folder boot runs after part7.
  const src = require("../scripts/lib/readSource").readSource("db.js")   // SPLIT-2: db.js is split under server/db/
    + "\n" + require("../server/db/ddl/builds").files().map(f => fs.readFileSync(f, "utf8")).join("\n")
    + "\n" + require("../server/db/changeRecord").files().map(c => fs.readFileSync(c.file, "utf8")).join("\n");   // FIX-100: and every change since.
  const out = new Set();
  let cur = null;
  // WIRE-1: an array of people (person_ids TEXT[]) and a generic entity_id
  // are pointers too. The old pattern saw neither, so a merge left meetings,
  // the Agent's undo ledger and custom field history on the merged-away id.
  const isPointer = (col, rest) => /REFERENCES donors\(id\)/i.test(rest) || /^(donor_id|person_id|donor_id_[ab]|match_employer_id|entity_id)$/.test(col)
    || /_(donor|person)_id$/.test(col) || /^(donor|person)_ids$/.test(col) || /_(donor|person)_ids$/.test(col)
    // FIX-33: the people an unsure calendar event might be with.
    || col === "candidate_ids";
  for (const line of src.split("\n")) {
    const m = line.match(/CREATE TABLE IF NOT EXISTS\s+(\w+)/i);
    if (m) cur = m[1];
    const alt = line.match(/ALTER TABLE\s+(\w+)\s+ADD COLUMN IF NOT EXISTS\s+(\w+)\s+([^`]*)/i);
    if (alt) { if (isPointer(alt[2], alt[3])) out.add(`${alt[1]}.${alt[2]}`); continue; }
    if (cur) {
      const c = line.match(/^\s+(\w+)\s+(TEXT|VARCHAR)\b(.*)$/i);
      if (c && isPointer(c[1], c[3])) out.add(`${cur}.${c[1]}`);
      if (/^\s*\)\s*;?\s*`?\s*\)?\s*;?\s*$/.test(line) || /`\s*\)\s*;/.test(line)) cur = null;
    }
  }
  return [...out].sort();
}

// A pointer that means a person only on one kind of row is planted as that kind.
const PLANT_AS = { "agent_writes.entity_id": { entity_table: "donors" }, "custom_field_events.entity_id": { entity: "donor" } };

// A dedicated connection for planting, with FK checks off for this session.
const planter = new Pool({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false, max: 1 });

async function colsOf(table) {
  return q(`SELECT column_name, data_type, udt_name, is_nullable, column_default, is_generated
              FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [table]);
}
const PERSON_COL = c => /^(donor_id|person_id|donor_id_[ab])$/.test(c) || /_(donor|person)_id$/.test(c);
function placeholder(c, n) {
  const t = c.udt_name;
  if (c.column_name === "id") return `c1m_${n}_${Math.random().toString(36).slice(2, 10)}`;
  if (/^int|numeric|float/.test(t)) return 1;
  if (t === "bool") return false;
  if (t === "jsonb" || t === "json") return "{}";
  if (t === "date") return "2026-01-15";
  if (/^timestamp/.test(t)) return "2026-01-15T12:00:00Z";
  if (t.startsWith("_")) return "{}";
  // A TEXT column named like a date holds a date: other code casts these
  // across every org (the demo seed does), and a word there breaks it.
  if (/(^|_)(date|day|month|on)$|_date_|^due|_at$/.test(c.column_name)) return "2026-01-15";
  return `c1m_${n}_${Math.random().toString(36).slice(2, 8)}`;
}
// One row in `table` with `col` = B. Required columns get placeholders; a
// CHECK that refuses a placeholder is read and its first allowed value used.
async function plant(client, table, col, n, overrides = {}) {
  const cols = await colsOf(table);
  const row = {};
  for (const c of cols) {
    if (c.is_generated === "ALWAYS") continue;
    if (c.column_name === col) row[c.column_name] = c.udt_name.startsWith("_") ? [B] : B;
    else if (c.column_name === "org_id") row.org_id = ORG;
    else if (PERSON_COL(c.column_name) && c.is_nullable === "NO") row[c.column_name] = C;
    else if (c.column_name === "id" || (c.is_nullable === "NO" && c.column_default == null)) row[c.column_name] = placeholder(c, n);
  }
  Object.assign(row, overrides);
  for (let attempt = 0; attempt < 8; attempt++) {
    const keys = Object.keys(row);
    try {
      await client.query("SAVEPOINT p");
      await client.query(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})`, keys.map(k => row[k]));
      await client.query("RELEASE SAVEPOINT p");
      return true;
    } catch (e) {
      await client.query("ROLLBACK TO SAVEPOINT p");
      if (e.code !== "23514" || !e.constraint) throw new Error(`${table}.${col}: ${e.message}`);
      const [{ def }] = (await client.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname=$1 AND conrelid=$2::regclass`, [e.constraint, table])).rows;
      const m = def.match(/\(?(\w+)\)?\s*(?:=\s*ANY\s*\(\s*\(?ARRAY\[|IN\s*\()'([^']*)'/i);
      if (!m) throw new Error(`${table}.${col}: cannot satisfy ${def}`);
      row[m[1]] = m[2];
    }
  }
  throw new Error(`${table}.${col}: gave up`);
}

// Every row of every table the merge touches, for this org, as stored text.
async function snapshot() {
  const tables = [...new Set(MERGE_REFS.map(([t]) => t)), "donors"];
  const out = {};
  for (const t of tables) {
    const rows = await q(`SELECT to_jsonb(x.*)::text AS j FROM ${t} x WHERE org_id=$1`, [ORG]);
    out[t] = rows.map(r => r.j).sort();
  }
  return out;
}
const centsOf = async id => Number((await q(`SELECT round(total_giving*100)::bigint AS c FROM donors WHERE id=$1`, [id]))[0].c);
const giftCents = async id => Number((await q(`SELECT COALESCE(SUM(round(amount*100)),0)::bigint AS c FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0].c);

async function wipe(c0) {
  const c = c0 || await planter.connect();
  try {
    await c.query("SET session_replication_role = replica");
    const tables = [...new Set(MERGE_REFS.map(([t]) => t)), "donor_merges", "data_health_dismissals", "data_health_runs",
      "ncoa_batches", "audiences", "custom_fields", "donor_gift_summary", "donors"];   // the triggers that keep the summary are off in here
    for (const t of tables) await c.query(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    await c.query("SET session_replication_role = origin");
  } finally { if (!c0) c.release(); }
}
async function reset() {
  const c = await planter.connect();
  try {
    await wipe(c);
    // The org and its admin are reused, never deleted: the audit log that
    // points at them is append-only.
    await c.query(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Clean One Merge Trust','clean1-merge',1,'active','growth')
                   ON CONFLICT (id) DO NOTHING`, [ORG]);
    await c.query(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,'c1m@test.local',$3,'Merge Admin','admin')
                   ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash, role='admin'`, [ME, ORG, bcrypt.hashSync("loadtest1234", 10)]);
    const person = (id, name, email, extra = "") => c.query(
      `INSERT INTO donors (id,org_id,name,email,phone,employer,tags,created_at,updated_at${extra ? "," + extra.split("=")[0] : ""})
       VALUES ($1,$2,$3,$4,$5,'Harbor Supply','["board"]',NOW() - INTERVAL '400 days', NOW() - INTERVAL '3 days'${extra ? ",'" + extra.split("=")[1] + "'" : ""})`,
      [id, ORG, name, email, "207-555-0101"]);
    await person(A, "Margaret Chen", "margaret@example.org");
    await person(B, "Margaret A. Chen", "mchen@example.org", "funder_ein=12-3456789");
    await person(C, "Someone Else", "else@example.org");
    await person(D, "Dana Ruiz", "dana@example.org");
    await person(E, "Dana Ruiz", "dana.ruiz@example.org");
  } finally { c.release(); }
}

// In two parts: what FIX-275 checks (undone in any order) has organizations of its own, and together they outgrew the five minutes a suite has.
const PART = process.env.CLEAN1_PART || "";
const undos = () => require("./lib/fix275Checks")({ api, q, ok, login: signIn, surfacesAgree });

(async () => {
  if (PART === "undos") { await undos(); await planter.end(); await closeDb(); summary(); return; }
  console.log("CLEAN-1 Test 1: a merge moves every row, foots to the cent, and undoes exactly\n");

  // §1 ─────────────────────────────────────────────────────────────────────
  const inDb = personColumnsInDbJs();
  const covered = new Set(MERGE_REFS.map(([t, c]) => `${t}.${c}`));
  const missing = inDb.filter(k => !covered.has(k) && !NOT_MOVED[k]);
  ok(`db.js names ${inDb.length} person pointers, and every one is moved or named as not moved`, missing.length === 0, missing.join(", "));
  ok("the list found the tables July's merge never moved (a sanity floor, not a count to chase)", inDb.length >= 60, inDb.length);
  const stale = [...covered].filter(k => !inDb.includes(k));
  ok("MERGE_REFS names nothing db.js does not have", stale.length === 0, stale.join(", "));
  // FIX-137: and every true-or-false column on donors. Two marks added to the table after the merge's list was typed were
  // dropped by every merge. A new one is carried, follows its phone, email or address, or is named with the reason it isn't.
  const M = require("../server/dataHealth/mergeMarks");
  const said = [...M.OR_FLAGS, ...Object.keys(M.FOLLOWS), ...Object.keys(M.CHOICE), ...Object.keys(M.NOT_CARRIED)];
  const flags = (await q("SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='donors' AND data_type='boolean'")).map(r => r.c);
  ok("every true-or-false column on donors says what a merge does with it, once", flags.length > 10 && new Set(said).size === said.length && flags.every(c => said.includes(c)) && said.every(c => flags.includes(c))
    && Object.values({ ...M.CHOICE, ...M.NOT_CARRIED }).every(w => w.length > 20), { unsaid: flags.filter(c => !said.includes(c)), gone: said.filter(c => !flags.includes(c)) });
  const fks = await q(`SELECT c.conrelid::regclass::text AS t, a.attname AS col
                         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum = ANY(c.conkey)
                        WHERE c.contype='f' AND c.confrelid='donors'::regclass`);
  const fkMissing = fks.map(r => `${r.t}.${r.col}`).filter(k => !covered.has(k) && !NOT_MOVED[k]);
  ok(`the live database's ${fks.length} foreign keys to donors are all covered`, fkMissing.length === 0, fkMissing.join(", "));

  // §2 ─────────────────────────────────────────────────────────────────────
  await reset();
  const c = await planter.connect();
  let planted = 0;
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    let n = 0;
    for (const [t, col] of MERGE_REFS) {
      if (t === "gifts" && col === "donor_id") continue;      // real gifts below
      await plant(c, t, col, ++n, PLANT_AS[`${t}.${col}`] || {}); planted++;
    }
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); ok("every table takes a planted row", false, e.message); }
  finally { c.release(); }
  // Real money, in cents that a float sum gets wrong.
  const gift = (id, donor, amt) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,'2026-03-02','cash')`, [id, ORG, donor, amt]);
  await gift("g_c1m_a1", A, "100.10"); await gift("g_c1m_a2", A, "0.20");
  await gift("g_c1m_b1", B, "50.05"); await gift("g_c1m_b2", B, "1234.67"); await gift("g_c1m_b3", B, "0.01");
  // Twins the kept person already has: a static group both are in, and a
  // relationship and a soft credit that would point a person at themselves.
  await q(`INSERT INTO audiences (id,org_id,name,kind,segment) VALUES ('aud_c1m',$1,'Board circle','static','{}')`, [ORG]).catch(e => ok("a real group for the twin row", false, e.message));
  await q(`INSERT INTO group_members (group_id,org_id,donor_id,added_by) VALUES ('aud_c1m',$1,$2,'u_c1m'),('aud_c1m',$1,$3,'u_c1m')`, [ORG, A, B]).catch(e => ok("both in one group", false, e.message));
  await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ('rel_c1m',$1,$2,$3,'spouse')`, [ORG, B, A]).catch(e => ok("a relationship between the two", false, e.message));
  await q(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount) VALUES ('sc_c1m',$1,'g_c1m_a1',$2,100.10)`, [ORG, B]).catch(e => ok("a soft credit for B on A's gift", false, e.message));
  // A meeting with both people on it: after the merge the kept person is on it
  // once, and undo puts the array back exactly, order and all.
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by)
           VALUES ('ce_c1m_both',$1,'u_c1m','google','ev_c1m_both','Coffee','2026-03-02T15:00:00Z','2026-03-02T16:00:00Z',$2,'u_c1m')`, [ORG, [B, C, A]])
    .catch(e => ok("a meeting with both people", false, e.message));
  // FIX-31: every thread has its task, written by a trigger the planter's
  // session turned off. Touch the planted thread with triggers on, so the
  // fixture is in the state every real org is in before the merge.
  await q(`UPDATE threads SET due_date = due_date WHERE org_id=$1`, [ORG]);
  // NUMBERS-1: the whole summary, by the server's one statement, so the
  // fixture's stored count and last gift agree with its gifts too.
  for (const id of [A, B]) await q(require("../server/donors/donorSummary").DONOR_SUMMARY_UPDATE("AND d.id = $2"), [ORG, id]);
  ok(`a row is planted in every one of the ${MERGE_REFS.length - 1} other pointer columns`, planted === MERGE_REFS.length - 1, planted);

  const before = await snapshot();
  const keptCents = await centsOf(A), goneCents = await centsOf(B);
  ok("the two lifetimes are $100.30 and $1,284.73 before", keptCents === 10030 && goneCents === 128473, `${keptCents} ${goneCents}`);

  const login = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "c1m@test.local", password: "loadtest1234" }) }).then(r => r.json());
  const H = { "Content-Type": "application/json", Authorization: "Bearer " + login.token };
  const merge = await fetch(BASE + "/data-health/merge", { method: "POST", headers: H, body: JSON.stringify({ keptId: A, mergedId: B }) });
  const mj = await merge.json().catch(() => ({}));
  ok("the merge succeeds", merge.status === 201, `${merge.status} ${JSON.stringify(mj).slice(0, 300)}`);

  const stillB = [];
  for (const [t, col] of MERGE_REFS) {
    const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM ${t} WHERE org_id=$1 AND ${refMatch(t, col).sql.replace("?", "$2")}`, [ORG, B]);
    if (n) stillB.push(`${t}.${col}=${n}`);
  }
  ok("no row in any table still points at the merged person", stillB.length === 0, stillB.join(", "));
  const notMoved = [];
  for (const [t, col] of MERGE_REFS) {
    const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM ${t} WHERE org_id=$1 AND ${refMatch(t, col).sql.replace("?", "$2")}`, [ORG, A]);
    if (!n) notMoved.push(`${t}.${col}`);
  }
  ok("every table now has a row pointing at the kept person", notMoved.length === 0, notMoved.join(", "));
  const [both] = await q(`SELECT person_ids FROM calendar_events WHERE id='ce_c1m_both'`);
  ok("a meeting with both people names the kept person once, the merged one not at all",
    JSON.stringify(both?.person_ids) === JSON.stringify([C, A]), JSON.stringify(both?.person_ids));
  const m = (await q(`SELECT * FROM donor_merges WHERE org_id=$1`, [ORG]))[0];
  const asideTables = (m?.set_aside || []).map(s => s.table).sort();
  ok("the twins are set aside, not lost: the group row, the self-relationship and the self-credit",
    JSON.stringify(asideTables) === JSON.stringify(["donor_relationships", "gift_soft_credits", "group_members"]), asideTables.join(","));
  const [kept] = await q(`SELECT * FROM donors WHERE id=$1`, [A]);
  const [gone] = await q(`SELECT * FROM donors WHERE id=$1`, [B]);
  ok("the merged record is soft-deleted, not destroyed", !!gone.deleted_at);
  ok("both emails are kept, the other one as the second email", kept.email && kept.email2 && new Set([kept.email, kept.email2]).size === 2, `${kept.email} / ${kept.email2}`);
  ok("the EIN came across to the kept record", kept.funder_ein === "12-3456789" && gone.funder_ein == null);

  // §3 ─────────────────────────────────────────────────────────────────────
  ok("the kept person's lifetime giving is $1,385.03, the two before to the cent", await centsOf(A) === keptCents + goneCents, await centsOf(A));
  ok("and the gifts behind it foot to the same cent", await giftCents(A) === keptCents + goneCents);
  ok("the route reports the same footing", mj.lifetime && mj.lifetime.keptAfterCents === 138503 && mj.lifetime.keptBeforeCents + mj.lifetime.mergedBeforeCents === 138503, JSON.stringify(mj.lifetime));
  await surfacesAgree("after the merge", ORG, login.token);

  // §4 ─────────────────────────────────────────────────────────────────────
  const undo = await fetch(BASE + `/data-health/merges/${mj.mergeId}/undo`, { method: "POST", headers: H, body: "{}" });
  ok("undo succeeds", undo.status === 200, `${undo.status} ${(await undo.text()).slice(0, 300)}`);
  const after = await snapshot();
  // FIX-71: History keeps the merge's line and the undo's, as the audit log does; every line from before is as it was
  const diff = Object.keys(before).filter(t => (t === "person_changes" ? before[t].some(x => !after[t].includes(x)) : JSON.stringify(before[t]) !== JSON.stringify(after[t])));
  ok("every row in every table, both people included, is exactly as it was", diff.length === 0, diff.map(t => {
    const b = new Set(before[t]), a = new Set(after[t]);
    return `${t}: -${[...b].filter(x => !a.has(x)).join(" ").slice(0, 3000)} +${[...a].filter(x => !b.has(x)).join(" ").slice(0, 3000)}`;
  }).join(" | "));
  const again = await fetch(BASE + `/data-health/merges/${mj.mergeId}/undo`, { method: "POST", headers: H, body: "{}" });
  ok("a second undo is refused", again.status === 409);
  await surfacesAgree("after the merge's undo", ORG, login.token);

  // §4c FIX-48 (numbers1-foot, 10-run CI): merge, shrink the gift whose soft
  // credit was set aside, then undo. The credit comes back no bigger than its
  // gift now is (the rule every edit already keeps).
  const rc = await fetch(BASE + "/data-health/merge", { method: "POST", headers: H, body: JSON.stringify({ keptId: A, mergedId: B }) });
  const rcj = await rc.json().catch(() => ({}));
  const shrink = await fetch(BASE + "/gifts/g_c1m_a1", { method: "PUT", headers: H, body: JSON.stringify({ amount: 40 }) });
  const undo3 = await fetch(BASE + `/data-health/merges/${rcj.mergeId}/undo`, { method: "POST", headers: H, body: "{}" });
  const [sc3] = await q(`SELECT sc.amount::text AS a, g.amount::text AS g FROM gift_soft_credits sc JOIN gifts g ON g.id=sc.gift_id WHERE sc.id='sc_c1m'`);
  ok("a merge, its set-aside credit's gift cut to $40, then Undo: the credit is back at no more than $40",
    rc.status === 201 && shrink.status === 200 && undo3.status === 200 && !!sc3 && Number(sc3.a) <= Number(sc3.g), { status: [rc.status, shrink.status, undo3.status], sc3 });

  // §4b FIX-48 (numbers1-foot's CI 500): merge again, delete the gift whose
  // soft credit was set aside, then undo. The credit went with its gift, so
  // it stays gone, and the Undo still answers 200.
  const re = await fetch(BASE + "/data-health/merge", { method: "POST", headers: H, body: JSON.stringify({ keptId: A, mergedId: B }) });
  const rej = await re.json().catch(() => ({}));
  const del = await fetch(BASE + "/gifts/g_c1m_a1", { method: "DELETE", headers: H });
  const undo2 = await fetch(BASE + `/data-health/merges/${rej.mergeId}/undo`, { method: "POST", headers: H, body: "{}" });
  ok("a merge, then its set-aside credit's gift deleted, then Undo: 200", re.status === 201 && del.status === 200 && undo2.status === 200, `${re.status} ${del.status} ${undo2.status} ${(await undo2.text()).slice(0, 200)}`);
  const [{ n: credits }] = await q(`SELECT COUNT(*)::int AS n FROM gift_soft_credits WHERE org_id=$1 AND gift_id='g_c1m_a1'`, [ORG]);
  const [{ n: back }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE id=$1 AND deleted_at IS NULL`, [B]);
  ok("...the deleted gift's credit stays gone and the merged person is back", credits === 0 && back === 1, { credits, back });
  await surfacesAgree("after a merge, a gift deleted, and the undo", ORG, login.token);

  // §5 ─────────────────────────────────────────────────────────────────────
  for (const [id, who] of [["mem_c1m_d", D], ["mem_c1m_e", E]]) {
    const cc = await planter.connect();
    try { await cc.query("BEGIN"); await cc.query("SET LOCAL session_replication_role = replica");
      await plant(cc, "memberships", "donor_id", id, { id, donor_id: who, status: "active" }); await cc.query("COMMIT"); }
    catch (e) { await cc.query("ROLLBACK"); ok("two current memberships planted", false, e.message); }
    finally { cc.release(); }
  }
  // SIGNAL-1: §4's merge, delete and undo (raw fetches) leave queue work that
  // lands between the two snapshots; drain it first so "nothing changed" is true.
  await drainQueue({ orgId: ORG, scores: true, timeout: 20000 }).catch(() => null);
  const beforeRefuse = await snapshot();
  const refused = await fetch(BASE + "/data-health/merge", { method: "POST", headers: H, body: JSON.stringify({ keptId: D, mergedId: E }) });
  const rj = await refused.json().catch(() => ({}));
  ok("two current memberships: the merge is refused with a sentence", refused.status === 409 && /membership/i.test(rj.sentence || ""), `${refused.status} ${JSON.stringify(rj)}`);
  const afterRefuse = await snapshot();
  ok("and refusing changed nothing", JSON.stringify(beforeRefuse) === JSON.stringify(afterRefuse));

  // §6 ATLAS-24 item 5 ─────────────────────────────────────────────────────
  // Jarvis (13 to 14 Dec): "The merge dialog promises $5,372.40 by doubling two identical $2,686.20 Ledger gifts".
  // Two records, one $2,686.20 gift each on one day: Compare names the gift both hold, says Lifetime if it is one
  // gift entered twice, and says the Undo; the merge itself still keeps every gift (it foots), and a record is never
  // compared with itself.
  const F2 = "dn_c1m_ledger1", G2 = "dn_c1m_ledger2";
  await q(`INSERT INTO donors (id,org_id,name,email,created_at,updated_at) VALUES ($1,$3,'Ledger Twofold','ledger.twofold@example.org',NOW() - INTERVAL '30 days',NOW()),
             ($2,$3,'Ledger Twofold','ledger.twofold@example.org',NOW() - INTERVAL '20 days',NOW())`, [F2, G2, ORG]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('g_c1m_l1',$1,$2,2686.20,'2026-11-29','cash'),('g_c1m_l2',$1,$3,2686.20,'2026-11-29','cash')`, [ORG, F2, G2]);
  await q(`UPDATE donors SET total_giving=2686.20, gift_count=1 WHERE id = ANY($1::text[])`, [[F2, G2]]);
  const pr = await (await fetch(BASE + `/data-health/pair?a=${F2}&b=${G2}`, { headers: H })).json().catch(() => ({}));
  ok("§6 Compare names the gift both records hold ($2,686.20 on 2026-11-29), Lifetime if it is one gift ($2,686.20), and the 30-day Undo",
    (pr.sameGifts || []).length === 1 && pr.sameGifts[0].cents === 268620 && pr.sameGifts[0].date === "2026-11-29" && pr.ifOneCents === 268620 && pr.undoDays === 30, { same: pr.sameGifts, ifOne: pr.ifOneCents, undo: pr.undoDays });
  const prOther = await (await fetch(BASE + `/data-health/pair?a=${A}&b=${C}`, { headers: H })).json().catch(() => ({}));
  ok("§6 two records with no gift in common name none", Array.isArray(prOther.sameGifts) && prOther.sameGifts.length === 0 && prOther.ifOneCents == null, { same: prOther.sameGifts });
  const selfCmp = await fetch(BASE + `/data-health/pair?a=${F2}&b=${F2}`, { headers: H });
  ok("§6 a record is never compared with itself (400, \"Choose two different people.\")", selfCmp.status === 400, selfCmp.status);
  const lm = await fetch(BASE + "/data-health/merge", { method: "POST", headers: H, body: JSON.stringify({ keptId: F2, mergedId: G2 }) });
  const lmj = await lm.json().catch(() => ({}));
  ok("§6 the merge keeps both gifts (nothing is dropped on a guess): $5,372.40 on file, footed", lm.status === 201 && await giftCents(F2) === 537240 && lmj.lifetime && lmj.lifetime.keptAfterCents === 537240, { status: lm.status, lifetime: lmj.lifetime });
  const lu = await fetch(BASE + `/data-health/merges/${lmj.mergeId}/undo`, { method: "POST", headers: H, body: "{}" });
  ok("§6 and it undoes", lu.status === 200 && await giftCents(F2) === 268620 && await giftCents(G2) === 268620, lu.status);

  // §7 FIX-249: a gift changed while two people are being merged, or after. §8 FIX-251: what is saved for somebody merged away,
  // or in the Trash. Each in an organization of its own, so the two run side by side.
  await Promise.all([
    require("./lib/fix249Checks").fix249({ api, q, ok, login: signIn, BASE, STRIPE_MOCK_PORT, surfacesAgree }),
    require("./lib/fix251Checks")({ api, q, ok, login: signIn, surfacesAgree }),
    PART ? null : undos(),
  ]);

  // Leave nothing behind for the next suite or the demo seed to trip on.
  await wipe();
  await planter.end();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await planter.end(); await closeDb(); } catch {} process.exit(1); });
