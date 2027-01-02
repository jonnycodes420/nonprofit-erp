// server/erasure/records.js · ERASE-3. EVERY ERASURE LEAVES A RECORD THE ORG CAN SHOW, AND THE RECORD NAMES NOBODY.
//
// ERASE-2 made an erased person appear nowhere. When a donor asks "did you do it?", the org had nothing to show: no list,
// no count, no certificate (Jarvis, 19 to 20 Dec, Bug 18). This file is the one home of that proof:
//
//   take()      inside erasePerson's transaction, BEFORE anything is deleted: what is about to go (notes, activity, tasks,
//               drafts, files, tags) and what they are being taken out of (mailings, journeys). Counts only.
//   write()     inside the same transaction, AFTER the record reads "Erased person": one erasure_records row, numbered
//               ER-<year>-<0001> per org and year, with the gifts kept counted by Finance's own erased rule
//               (allGifts.ERASED), who erased (staff name and role) and who asked (one of ASKED, never typed words).
//   list(), line(), one()   what Privacy, Trash, Atlas and the certificate read.
//
// What a record never holds: the person's name, email, address or any words typed about them. "Who asked" is a choice
// from ASKED, checked again by the table (a CHECK); the rest is numbers, dates and the staff member's own name. The table
// is append-only to the application (a trigger, server/db/ddl/builds/2026-12-20-erase3.js).
// Erasures from before this build: scripts/ops/erase3-backfill.js writes one each, "Recorded after the fact" (dry run first).
"use strict";

// Who asked, and how. The words are the record's; staff pick one, and nothing they type reaches the row.
const ASKED = {
  donor_email: "The person, by email",
  donor_phone: "The person, by phone",
  donor_letter: "The person, by letter",
  donor_in_person: "The person, in person",
  family_member: "A family member",
  representative: "Someone acting for them (a lawyer or representative)",
  not_recorded: "Not recorded",
};
const ASKED_KEYS = Object.keys(ASKED);
const askedWords = k => ASKED[k] || ASKED.not_recorded;

const ROLE_WORDS = { owner: "Owner", admin: "Admin", staff: "Staff", member: "Staff", viewer: "Viewer", bookkeeper: "Bookkeeper", support: "Steward support" };
const roleWords = r => ROLE_WORDS[String(r || "").toLowerCase()] || (r ? String(r).charAt(0).toUpperCase() + String(r).slice(1) : "");

const AFTER_THE_FACT = "Recorded after the fact";
const NEVER_SENT = "Steward never sends this certificate. Download it, or copy the text into your own email, and send it yourself.";

// The counts a record carries, in the order a row and a certificate say them.
const REMOVED = [["notes_removed", "note", "notes"], ["activity_removed", "logged email, call or meeting", "logged emails, calls and meetings"],
  ["tasks_removed", "task", "tasks"], ["drafts_removed", "draft", "drafts"], ["files_removed", "file", "files"], ["tags_removed", "tag", "tags"]];
const TAKEN_OUT = [["mailings_left", "mailing", "mailings"], ["journeys_left", "journey", "journeys"]];

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${Number(k) === 1 ? one : many}`;
const usd = c => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDay = d => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : ""; };
const number = (year, seq) => `ER-${year}-${String(seq).padStart(4, "0")}`;

// A read inside the erasure's transaction that a table missing on this database cannot spoil.
async function read(client, sql, args) {
  await client.query("SAVEPOINT er3");
  try { const r = await client.query(sql, args); await client.query("RELEASE SAVEPOINT er3"); return r.rows[0] || {}; }
  catch (e) { await client.query("ROLLBACK TO SAVEPOINT er3"); if (e.code === "42P01") return {}; throw e; }
}
const num = v => Number(v) || 0;

// Before anything goes: what only Core's own tables can say (notes against other logged activity, the photo, the tags).
// `ids`: them, and the records merged into them. A merge copies tags and a photo across, so each is counted once.
async function take(client, orgId, ids) {
  const args = [orgId, [].concat(ids)];
  const i = await read(client, `SELECT COUNT(*) FILTER (WHERE type = 'note')::int AS notes, COUNT(*) FILTER (WHERE type IS DISTINCT FROM 'note')::int AS activity
                                   FROM interactions WHERE org_id=$1 AND donor_id = ANY($2::text[])`, args);
  const d = await read(client, `SELECT COUNT(DISTINCT photo_asset_id)::int AS photo, COUNT(DISTINCT t.tag)::int AS tags
                                  FROM donors LEFT JOIN LATERAL json_array_elements_text(CASE WHEN tags ~ '^\\s*\\[' THEN tags::json ELSE '[]'::json END) AS t(tag) ON TRUE
                                 WHERE org_id=$1 AND id = ANY($2::text[])`, args);
  const f = await read(client, `SELECT COUNT(*)::int AS files FROM interaction_attachments WHERE org_id=$1 AND donor_id = ANY($2::text[]) AND deleted_at IS NULL`, args);
  return { files: num(f.files), notes_removed: num(i.notes), activity_removed: num(i.activity), photo: num(d.photo), tags_removed: num(d.tags) };
}
// The rest is what the erasure's own deletes took (`gone`: rows deleted, by table), so a record says what went, not a
// second guess at it: tasks, drafts, files, the mailings and journeys they were on.
const sumOf = (gone, ts) => ts.reduce((a, t) => a + num(gone[t]), 0);
function counts(before, gone = {}) {
  return { notes_removed: before.notes_removed, activity_removed: before.activity_removed, tags_removed: before.tags_removed,
    tasks_removed: sumOf(gone, ["tasks"]), drafts_removed: sumOf(gone, ["thank_you_drafts", "milestone_drafts", "agent_drafts"]),
    files_removed: sumOf(gone, ["donor_materials"]) + num(before.photo) + num(before.files),
    mailings_left: sumOf(gone, ["campaign_recipients"]), journeys_left: sumOf(gone, ["sequence_enrollments"]) };
}

// The gifts kept, by the rule Finance's erased line uses (allGifts.erasedOf): read after the record is marked erased.
async function giftsKept(q, orgId, donorId) {
  const k = await require("../../shared/numbers/allGifts").erasedOf(q, orgId, donorId);
  return { gifts_kept: k.gifts, gifts_kept_cents: k.cents };
}

// The day and year of the erasure in the org's own zone, and the next number for that year. Two erasures in one org
// take turns on the advisory lock, so numbers never collide or skip.
const DAY_SQL = `to_char(($2::timestamptz) AT TIME ZONE COALESCE(NULLIF((SELECT timezone FROM orgs WHERE id = $1), ''), 'America/New_York'), 'YYYY-MM-DD')`;
async function nextNumber(client, orgId, at) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, ["erasure-number:" + orgId]);
  const { rows: [r] } = await client.query(`SELECT ${DAY_SQL} AS day,
      (SELECT COALESCE(MAX(seq), 0) + 1 FROM erasure_records WHERE org_id = $1 AND year = LEFT(${DAY_SQL}, 4)::int) AS seq`, [orgId, at]);
  const year = Number(String(r.day).slice(0, 4));
  return { day: r.day, year, seq: Number(r.seq), number: number(year, Number(r.seq)) };
}

// One row. `who` { id, name, role }; `asked` a key of ASKED; `before` from take(); `at` the erasure's own timestamp.
async function write(client, orgId, donorId, { ids = donorId, who = {}, asked = "not_recorded", before = {}, at = null, afterTheFact = false } = {}) {
  const key = ASKED_KEYS.includes(asked) ? asked : "not_recorded";
  const when = at || (await client.query(`SELECT erased_at FROM donors WHERE org_id=$1 AND id=$2`, [orgId, donorId])).rows[0].erased_at;
  const nb = await nextNumber(client, orgId, when);
  const kept = await giftsKept(async (sql, args) => { let i = 0; return (await client.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; }, orgId, ids);
  const id = require("../shared/newId").newId("er");
  const by = who.id || "system:erase-3";
  const c = k => (before[k] == null ? null : num(before[k]));   // null: not counted (an after-the-fact record)
  // One fixed column list, one fixed placeholder list (semgrep: no SQL text built from values).
  await client.query(
    `INSERT INTO erasure_records (id, org_id, person_id, number, year, seq, erased_at, erased_on, erased_by, erased_by_name,
       erased_by_role, asked_by, gifts_kept, gifts_kept_cents, notes_removed, activity_removed, tasks_removed, drafts_removed,
       files_removed, tags_removed, mailings_left, journeys_left, after_the_fact, created_by, created_by_name, plans_left)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)`,
    [id, orgId, donorId, nb.number, nb.year, nb.seq, when, nb.day, by, who.name || "Steward",
      roleWords(who.role) || null, key, kept.gifts_kept, kept.gifts_kept_cents, c("notes_removed"), c("activity_removed"), c("tasks_removed"), c("drafts_removed"),
      c("files_removed"), c("tags_removed"), c("mailings_left"), c("journeys_left"), !!afterTheFact, by, who.name || "Steward", c("plans_left")]);
  return { id, number: nb.number };
}

// ── what the screens read ────────────────────────────────────────────────────────────────────────────────────────────
const COLS = `id, number, erased_on, erased_by_name, erased_by_role, asked_by, gifts_kept, gifts_kept_cents, notes_removed, activity_removed,
  tasks_removed, drafts_removed, files_removed, tags_removed, mailings_left, journeys_left, plans_left, after_the_fact, created_at`;

// The words of one row's counts. A count a record from before ERASE-3 could not see is said as such, never as 0.
function removedWords(r) {
  const known = REMOVED.filter(([c]) => r[c] != null && num(r[c]) > 0).map(([c, one, many]) => n(r[c], one, many));
  if (REMOVED.every(([c]) => r[c] == null)) return "What else was removed was not counted (erased before records were kept).";
  return known.length ? `Removed: ${known.join(", ")}.` : "Nothing else was on the record to remove.";
}
function takenOutWords(r) {
  if (TAKEN_OUT.every(([c]) => r[c] == null)) return "";
  const k = TAKEN_OUT.filter(([c]) => num(r[c]) > 0).map(([c, one, many]) => n(r[c], one, many));
  return k.length ? `Taken out of ${k.join(" and ")}.` : "In no mailing or journey.";
}
// FIX-161: she erased them and left their plan. Said as a count, or not at all.
const plansWords = r => num(r.plans_left) ? `${n(r.plans_left, "recurring plan", "recurring plans")} left running.` : "";
const keptWords = r => num(r.gifts_kept_cents) || num(r.gifts_kept)
  ? `Kept: ${n(r.gifts_kept, "gift", "gifts")} (${usd(num(r.gifts_kept_cents))}) as ${num(r.gifts_kept) === 1 ? "an anonymous gift" : "anonymous gifts"}, for the organization's financial records.`
  : "No gifts were on file, so nothing was kept.";

function shape(r) {
  const out = {
    id: r.id, number: r.number, day: r.erased_on, dayWords: longDay(r.erased_on),
    erasedBy: r.erased_by_name, erasedByRole: r.erased_by_role || "", asked: r.asked_by, askedWords: askedWords(r.asked_by),
    gifts: num(r.gifts_kept), cents: num(r.gifts_kept_cents), amount: num(r.gifts_kept_cents) / 100,
    afterTheFact: !!r.after_the_fact, afterTheFactWords: r.after_the_fact ? AFTER_THE_FACT : "",
    counts: Object.fromEntries([...REMOVED, ...TAKEN_OUT].map(([c]) => [c, r[c] == null ? null : num(r[c])])),
  };
  out.kept = keptWords(r); out.removed = removedWords(r); out.takenOut = [takenOutWords(r), plansWords(r)].filter(Boolean).join(" ");
  return out;
}

async function list(query, orgId) {
  return (await query(`SELECT ${COLS} FROM erasure_records WHERE org_id = ? ORDER BY year DESC, seq DESC`, [orgId])).map(shape);
}
// One record by its number ("ER-2026-0003", any case) or id.
async function one(query, orgId, ref) {
  const s = String(ref || "").trim();
  const [r] = await query(`SELECT ${COLS} FROM erasure_records WHERE org_id = ? AND (upper(number) = upper(?) OR id = ?)`, [orgId, s, s]);
  return r ? shape(r) : null;
}

// The one line Privacy and Trash print, and Atlas says: how many people were erased (every erased record that is not in
// the trash, the people count's own rule) and the money they gave, which is Finance's erased line, from its one function.
async function line(query, orgId) {
  const AG = require("../../shared/numbers/allGifts");
  const [[p], all, [rc]] = await Promise.all([
    query(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id = ? AND erased_at IS NOT NULL AND deleted_at IS NULL`, [orgId]),
    AG.allGifts(query, orgId),
    query(`SELECT COUNT(*)::int AS n FROM erasure_records WHERE org_id = ?`, [orgId]),
  ]);
  const people = num(p && p.n), e = all.erased, fin = AG.erasedLine(all, "finance");
  const lead = people ? `${n(people, "person", "people")} erased.` : "Nobody has been erased.";
  const who = e.people === people ? "they gave" : `that ${n(e.people, "of them", "of them")} gave`;
  const rest = people && e.cents ? `${who} stays on file with no name, on Finance's erased line and in no total.` : people === 1 ? "They had no gifts on file." : people ? "None of them had gifts on file." : "";   // FIX-77: one person is not "none of them"
  return {
    people, givers: e.people, gifts: e.gifts, cents: e.cents, amount: e.cents / 100, records: num(rc && rc.n),
    lead, rest, money: !!(people && e.cents),
    sentence: people && e.cents ? `${lead} ${usd(e.cents)} ${rest}` : [lead, rest].filter(Boolean).join(" "),
    finance: fin ? fin.sentence : null,
    unrecorded: Math.max(0, people - num(rc && rc.n)),
  };
}

// ── the certificate ──────────────────────────────────────────────────────────────────────────────────────────────────
const DEFINES = "The amount is the sum of the gifts kept on this record, by the rule Finance uses for its erased line.";
// The words, as one plain text for an email and as the PDF's paragraphs. `org` { legal, name }.
function certificate(rec, org) {
  const who = [rec.erasedBy, rec.erasedByRole].filter(Boolean).join(", ");
  const paras = [
    `At their request, this person's personal information was erased from Steward on ${rec.dayWords}.`,
    `Removed: their name, contact details and every other detail that could identify them. ${rec.removed.replace(/^Removed: /, "This included ")}${rec.takenOut ? " " + rec.takenOut : ""}`,
    "Steward can't read names inside scans or photos, and doesn't look in files attached to other people's emails. One of those may still name this person.",
    rec.kept + (rec.cents ? " A gift record keeps its amount, date and fund, and no name." : ""),
    `Erased by: ${who || "Steward"}. Requested by: ${rec.askedWords}.`,
    `${org.legal} can confirm this record in Steward under Settings, Privacy, "Erased at a person's request", record ${rec.number}.`,
  ];
  if (rec.afterTheFact) paras.push(`${AFTER_THE_FACT}: this erasure happened before Steward kept erasure records, so this record was written from what the erasure left, and who asked was not recorded.`);
  const title = "Certificate of erasure";
  const text = [org.legal, title, `Record ${rec.number} · ${rec.dayWords}`, "", ...paras].join("\n");
  return { title, paras, text, defines: DEFINES };
}

// One page, in the org's band colour and logo (as its receipts are), with no personal details. Returns a Buffer.
async function certificatePdf(rec, org, { band = null, bandFg = null, logo = null } = {}) {
  const PDFDocument = require("../shared/pdfDoc");
  const words = certificate(rec, org);
  const doc = new PDFDocument({ size: "LETTER", margin: 54, info: { Title: `${words.title} ${rec.number}` } });
  const out = []; doc.on("data", b => out.push(b));
  const done = new Promise(r => doc.on("end", () => r(Buffer.concat(out))));
  const PW = doc.page.width, BAND = 96, fg = bandFg || "#ffffff";
  doc.rect(0, 0, PW, BAND).fill(band || "#0D5C3A");
  let img = null;
  if (logo && /^data:image\/(png|jpe?g);base64,/.test(logo)) { try { img = doc.openImage(Buffer.from(logo.split(",")[1], "base64")); } catch { img = null; } }
  if (img) require("../shared/pdfLogo").drawLogoRight(doc, img, { right: PW - 54, y: 18, nameRight: 54 + 300, maxH: 54, least: 54 });
  doc.font("Helvetica").fontSize(9).fillColor(fg, 0.85).text("C E R T I F I C A T E   O F   E R A S U R E", 54, 24);
  doc.font("Helvetica-Bold").fontSize(org.legal.length > 40 ? 15 : 19).fillColor(fg, 1).text(org.legal, 54, 42, { width: img ? PW - 230 : PW - 108, height: 44, ellipsis: true });
  doc.fillColor("#0F1A12", 1);
  let y = BAND + 30;
  doc.font("Helvetica-Bold").fontSize(13).text(`Record ${rec.number}`, 54, y); y += 18;
  doc.font("Helvetica").fontSize(10.5).fillColor("#0F1A12", 0.7).text(rec.dayWords, 54, y); y += 30;
  doc.fillColor("#0F1A12", 1);
  for (const p of words.paras) { doc.font("Helvetica").fontSize(11.5).text(p, 54, y, { width: PW - 108, lineGap: 3 }); y = doc.y + 12; }
  // The figure, by itself, so it can be checked against the row: the gifts kept and their total.
  y += 6; doc.moveTo(54, y).lineTo(PW - 54, y).lineWidth(0.5).strokeColor("#C9A84C").stroke(); y += 12;
  doc.font("Helvetica-Bold").fontSize(11).text(`Gifts kept as anonymous: ${n(rec.gifts, "gift", "gifts")}, ${usd(rec.cents)}`, 54, y); y = doc.y + 4;
  doc.font("Helvetica").fontSize(9).fillColor("#0F1A12", 0.7).text(DEFINES, 54, y, { width: PW - 108 });
  doc.font("Helvetica").fontSize(8.5).fillColor("#0F1A12", 0.6).text(`This certificate holds no personal details. It was sent by ${org.legal}; Steward does not send certificates.`, 54, doc.page.height - 80, { width: PW - 108 });
  doc.end();
  return done;
}

module.exports = { ASKED, ASKED_KEYS, askedWords, roleWords, AFTER_THE_FACT, NEVER_SENT, take, counts, write, giftsKept, list, one, line, certificate, certificatePdf, number, longDay, usd };
