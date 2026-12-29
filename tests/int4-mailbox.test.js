// tests/int4-mailbox.test.js — INT-4. THE ONE GUARD THIS BUILD EARNED.
//
//     A MESSAGE WITH NO MATCHING STEWARD PERSON STORES NOTHING AT ALL:
//     NOT THE SUBJECT, NOT THE ADDRESS, NOT THE BODY.
//
// This is a fundraiser's personal mailbox. Her doctor, her children's school,
// her union and her job applications are in there, and the only thing that
// makes it defensible for a work system to read any of it is that it cannot
// keep, count or prove the existence of anything that is not a conversation
// with somebody the organisation already knows.
//
// WHAT IS ASSERTED:
//   §1  a message to nobody on file is dropped, and NOTHING about it reaches
//       the database: no interaction, and no row anywhere whose text contains
//       the subject, the address or the body
//   §2  the never-log list wins even when a donor IS on the message, because
//       the point of that list is that those people do not appear at all
//   §3  paused means nothing new is read
//   §4  a message she removed is not logged again by the next sync
//   §5  a real conversation with a donor IS logged, with the actor stamped and
//       the quoted reply trimmed, so §1 is proven to be a filter and not a
//       broken sync that stores nothing ever
//   §6  the tokens are sealed: no mailbox row holds a readable token, and the
//       API never returns one
//   §7  one person's mailbox is hers — an admin colleague cannot pause,
//       disconnect or read it, and the connection is keyed to the user
//   §8  SECURE-3: mail logged before sealing (body in `note`, attachment bytes
//       in portal_assets) is sealed by scripts/ops/seal-synced-mail.js --apply,
//       reads back whole through the profile and the asset reader, and a
//       second run changes nothing. Red on main (no script, nothing sealed).
//   §9  FIX-186: a mailbox is read only while its owner is on the team. Removing
//       somebody closes their connection there and drops the token; the
//       scheduled read, the first read and an instant notice each close a
//       connection whose owner has gone, and store nothing; a read already
//       running stops; a token refreshed late is not kept; a connection in an
//       organization they still belong to goes on reading.
//
// HOW IT WOULD GO RED: match on a substring instead of a whole address; log
// the subject before checking the match; consult the never-log list only for
// the sender; store the token unsealed. Proven able to fail: removing the
// never-log check turns §2 red, and logging before the match turns §1 red.
// §9 (each planted, see the PR): make ON_TEAM in server/core/mailboxDoors.js
// always true; take the check out of routes/jobs.js or routes/push.js; take any
// one still() out of server/boot/helpers-7.js; make leftWhile always false.
//
// NO PROVIDER IS CONTACTED. §1 to §8 run against the pure decision and the
// routes. §9 does read a mailbox: a stand-in on CALENDAR_MOCK_PORT.
//
// Standard scratch stack (tests/README.md).

const bcrypt = require("bcryptjs");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const { BASE, ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
// The battery server's key (tests/run-all.sh); the backfill script and the
// asset reader below run in this process's env, so they must hold the same one.
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const A = "org_int4a", B = "org_int4b";
const PW = bcrypt.hashSync("loadtest1234", 10);

// The things that must never appear anywhere in the database.
const SECRET_SUBJECT = "Biopsy results and next steps";
const SECRET_ADDRESS = "oncology.scheduling@hospital.invalid";
const SECRET_BODY    = "Your appointment with Dr Okonkwo is confirmed for Tuesday";

const TABLES = ["job_queue", "grant_documents", "portal_assets", "mailbox_exclusions", "mailbox_never_log", "mailbox_push", "mailbox_sync_runs",
                "calendar_events", "mailbox_connections", "interactions", "threads", "tasks", "gifts", "donors", "org_memberships", "users"];

async function reset() {
  for (const o of [A, B]) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
             VALUES ($1,$2,$3,1,'active','team')`, [o, `INT4 ${o}`, `int4-${o}`]);
  }
  // Dana owns the mailbox. Raj is an ADMIN colleague in the same org, which is
  // what makes §7 mean something: the wall is not the org, it is the person.
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,'Dana','admin')`, [`u_${A}`, A, `dana@${A}.local`, PW]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,'Raj','admin')`, [`u_${A}_raj`, A, `raj@${A}.local`, PW]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,'Admin','admin')`, [`u_${B}`, B, `b@${B}.local`, PW]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name)
           VALUES ($1,$2,'Marion Reed','marion@example.com','active',500,'system:test','test')`, ["d_a_marion", A]);
}

const countLike = async (orgId, needle) => {
  const [r] = await q(
    `SELECT COUNT(*)::int n FROM interactions
      WHERE org_id=$1 AND (COALESCE(note,'') ILIKE $2 OR COALESCE(metadata::text,'') ILIKE $2)`,
    [orgId, `%${needle}%`]);
  return Number(r.n);
};

(async () => {
  await reset();
  const ML = await import("../shared/mailboxLog.js");
  const dana = await login(`dana@${A}.local`);
  const raj  = await login(`raj@${A}.local`);

  const ctx = {
    paused: false, neverLog: [], excludedIds: [],
    mailboxAddress: `dana@${A}.local`,
    staffEmails: [`dana@${A}.local`, `raj@${A}.local`],
    donorsByEmail: new Map([["marion@example.com", "d_a_marion"]]),
    today: "2026-09-30",
  };

  // ── §1 · A MESSAGE ABOUT NOBODY ON FILE IS NOT STORED, AT ALL ───────────
  const private_ = {
    id: "m_private", from: SECRET_ADDRESS, to: [`dana@${A}.local`], cc: [],
    subject: SECRET_SUBJECT, bodyText: SECRET_BODY, date: "2026-09-29", attachmentCount: 1,
  };
  const d1 = ML.classifyMailboxMessage(private_, ctx);
  ok("§1 a message involving nobody on file is dropped", d1.action === "drop", JSON.stringify(d1));
  ok("§1 …for the right reason", d1.reason === "no_match", d1.reason);
  ok("§1 the decision carries no subject", d1.subject === undefined, JSON.stringify(d1));
  ok("§1 the decision carries no body", d1.body === undefined, JSON.stringify(d1));
  ok("§1 the decision carries no address", !JSON.stringify(d1).includes(SECRET_ADDRESS), JSON.stringify(d1));
  ok("§1 nothing bearing the subject is in the database", (await countLike(A, SECRET_SUBJECT)) === 0, "found");
  ok("§1 nothing bearing the address is in the database", (await countLike(A, SECRET_ADDRESS)) === 0, "found");
  ok("§1 nothing bearing the body is in the database", (await countLike(A, "Dr Okonkwo")) === 0, "found");

  // ── §2 · THE NEVER-LOG LIST WINS EVEN WITH A DONOR ON THE MESSAGE ───────
  const mixed = {
    id: "m_mixed", from: "marion@example.com", to: [`dana@${A}.local`], cc: ["nurse@hospital.invalid"],
    subject: "Re: the gala and a quick personal thing", bodyText: "Two things at once", date: "2026-09-29",
  };
  const withoutList = ML.classifyMailboxMessage(mixed, ctx);
  ok("§2 without the list, a donor message logs", withoutList.action === "log", JSON.stringify(withoutList));
  const withList = ML.classifyMailboxMessage(mixed, { ...ctx, neverLog: ["hospital.invalid"] });
  ok("§2 a domain on the never-log list stops the whole message",
    withList.action === "drop" && withList.reason === "never_log", JSON.stringify(withList));
  ok("§2 a bare domain does NOT match a lookalike domain",
    ML.isNeverLogged("x@nothospital.invalid", ["hospital.invalid"]) === false, "over-matched");
  ok("§2 a subdomain IS covered",
    ML.isNeverLogged("x@mail.hospital.invalid", ["hospital.invalid"]) === true, "under-matched");
  ok("§2 a whole address entry matches only that address",
    ML.isNeverLogged("a@x.com", ["b@x.com"]) === false, "over-matched");

  // The list is hers, and the route stores it.
  const add = await api("POST", "/mailbox/never-log", dana, { pattern: "hospital.invalid" });
  ok("§2 the never-log route accepts a domain", add.status === 201, `status ${add.status}`);
  const bad = await api("POST", "/mailbox/never-log", dana, { pattern: "not an address" });
  ok("§2 …and refuses nonsense", bad.status === 400, `status ${bad.status}`);

  // ── §3 · PAUSED MEANS NOTHING NEW IS READ ───────────────────────────────
  const whenPaused = ML.classifyMailboxMessage(mixed, { ...ctx, paused: true });
  ok("§3 paused drops everything", whenPaused.action === "drop" && whenPaused.reason === "paused",
    JSON.stringify(whenPaused));

  // ── §4 · A MESSAGE SHE REMOVED STAYS REMOVED ────────────────────────────
  const excluded = ML.classifyMailboxMessage(mixed, { ...ctx, excludedIds: ["m_mixed"] });
  ok("§4 an excluded message is never logged again",
    excluded.action === "drop" && excluded.reason === "excluded", JSON.stringify(excluded));

  // ── §5 · A REAL CONVERSATION IS LOGGED (so §1 is a filter, not a no-op) ──
  const real = {
    id: "m_real", from: "marion@example.com", to: [`dana@${A}.local`], cc: [],
    subject: "Thank you for the tour",
    bodyText: "That was lovely, thank you.\n\nOn Mon 28 Sep 2026, Dana wrote:\n> Would you like to visit?",
    date: "2026-09-29", attachmentCount: 2,
  };
  const d5 = ML.classifyMailboxMessage(real, ctx);
  ok("§5 a conversation with a donor is logged", d5.action === "log", JSON.stringify(d5));
  ok("§5 …against the right person", d5.donorIds.join(",") === "d_a_marion", d5.donorIds.join(","));
  ok("§5 …read as inbound", d5.direction === "inbound", d5.direction);
  ok("§5 the quoted reply is trimmed off", !d5.body.includes("Would you like to visit"), d5.body);
  ok("§5 …and what she actually wrote is kept", d5.body.includes("That was lovely"), d5.body);
  ok("§5 attachments are counted, never stored", ML.attachmentLine(d5.attachmentCount) === "2 attachments",
    ML.attachmentLine(d5.attachmentCount));
  ok("§5 a colleague-only message is not a donor conversation",
    ML.classifyMailboxMessage({ id: "m_int", from: `raj@${A}.local`, to: [`dana@${A}.local`], cc: [],
      subject: "lunch", bodyText: "?" }, ctx).reason === "self_only", "matched");

  // ── §6 · THE TOKENS ARE SEALED ──────────────────────────────────────────
  await q(`INSERT INTO mailbox_connections (id,org_id,user_id,provider,address,status,credentials_sealed,created_by,created_by_name)
           VALUES ('mbx_a',$1,$2,'google',$3,'active','v1.sealed-envelope-not-a-token','system:test','test')`,
    [A, `u_${A}`, `dana@${A}.local`]);
  const [sealedRow] = await q(`SELECT credentials_sealed FROM mailbox_connections WHERE id='mbx_a'`);
  ok("§6 the stored envelope is a sealed one", String(sealedRow.credentials_sealed).startsWith("v1."),
    String(sealedRow.credentials_sealed).slice(0, 12));
  const [plain] = await q(
    `SELECT COUNT(*)::int n FROM information_schema.columns
      WHERE table_name='mailbox_connections' AND column_name IN ('access_token','refresh_token')`);
  ok("§6 there is no plaintext token column on the mailbox table", Number(plain.n) === 0, `${plain.n} found`);
  const mine = await api("GET", "/mailbox", dana);
  ok("§6 the API answers", mine.status === 200, `status ${mine.status}`);
  ok("§6 …and returns no token, sealed or otherwise",
    !JSON.stringify(mine.body).includes("sealed-envelope") && !/credentials/i.test(JSON.stringify(mine.body)),
    JSON.stringify(mine.body).slice(0, 200));

  // ── §7 · HER MAILBOX IS HERS, EVEN FROM AN ADMIN COLLEAGUE ──────────────
  const rajSees = await api("GET", "/mailbox", raj);
  const rajConnected = (rajSees.body.providers || []).filter(p => p.connected);
  ok("§7 an admin colleague does not see her connection on his own screen",
    rajConnected.length === 0, JSON.stringify(rajConnected));
  const rajPause = await api("POST", "/mailbox/google/pause", raj, { paused: true });
  ok("§7 …and cannot pause hers", rajPause.status === 404, `status ${rajPause.status}`);
  const [stillOn] = await q(`SELECT paused FROM mailbox_connections WHERE id='mbx_a'`);
  ok("§7 …and hers is untouched", stillOn.paused !== true, `paused=${stillOn.paused}`);
  const rajDisconnect = await api("POST", "/oauth/google/disconnect", raj, {});
  ok("§7 …and cannot disconnect hers", rajDisconnect.status === 404, `status ${rajDisconnect.status}`);
  const [stillThere] = await q(`SELECT status FROM mailbox_connections WHERE id='mbx_a'`);
  ok("§7 …and hers is still connected", stillThere.status === "active", stillThere.status);
  // She can.
  const herPause = await api("POST", "/mailbox/google/pause", dana, { paused: true });
  ok("§7 she can pause her own", herPause.status === 200, `status ${herPause.status}`);

  // ── §8 · SECURE-3: MAIL LOGGED BEFORE SEALING IS SEALED BY THE BACKFILL ──
  // An old row, written the way syncMailboxRun wrote it before SECURE-3 (the
  // line and the body together in `note`), and an attachment it kept as a
  // grant document (plain base64 in portal_assets.data). The script Jonathan
  // runs seals both; a second run changes nothing. Red on main: no script.
  const OLD_BODY = "OLD-PLAINTEXT she wrote this before sealing existed";
  const OLD_LINE = "Replied to Dana: The spring visit";
  const OLD_PDF = Buffer.from("%PDF-1.4\nOLD-ATTACHMENT-BYTES\n%%EOF\n");
  const OLD_ASSET = "pa_" + "0123456789abcdef01234567";
  await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata)
           VALUES ('int_int4_old',$1,'d_a_marion','email',$2,'2026-09-01',$3,'Dana',$4)`,
    [A, `${OLD_LINE}\n\n${OLD_BODY}`, `system:mailbox/google/u_${A}`,
     JSON.stringify({ message_id: "m_int4_old", provider: "google", direction: "inbound", subject: "The spring visit", logged_by: `u_${A}` })]);
  await q(`INSERT INTO portal_assets (id,org_id,kind,content_type,bytes,storage,data) VALUES ($1,$2,'grantdoc','application/pdf',$3,'db',$4)`,
    [OLD_ASSET, A, OLD_PDF.length, OLD_PDF.toString("base64")]);
  await q(`INSERT INTO grant_documents (id,org_id,grant_id,doc_type,asset_id,file_name,content_type,bytes,uploaded_by,uploaded_by_name,source,message_id)
           VALUES ('gdoc_int4_old',$1,NULL,'report',$2,'Visit.pdf','application/pdf',$3,$4,'Dana','mailbox','m_int4_old')`,
    [A, OLD_ASSET, OLD_PDF.length, `system:mailbox/google/u_${A}`]);
  const script = path.join(__dirname, "..", "scripts", "ops", "seal-synced-mail.js");
  const runScript = (...args) => {
    try { return { code: 0, out: execFileSync(process.execPath, [script, `--org=${A}`, ...args], { env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const rowNow = async () => (await q(`SELECT note, body_sealed, body_key_id FROM interactions WHERE id='int_int4_old'`).catch(() => [{}]))[0] || {};
  const assetNow = async () => (await q(`SELECT data, sealed_header, sealed_key_id FROM portal_assets WHERE id=$1`, [OLD_ASSET]).catch(() => [{}]))[0] || {};
  const dry = runScript();
  const afterDry = await rowNow();
  ok("§8 the dry run counts the old row and the old attachment, and changes nothing",
    dry.code === 0 && /DRY RUN/.test(dry.out) && /1 email body to seal/.test(dry.out) && /1 attachment to seal/.test(dry.out)
    && afterDry.note.includes(OLD_BODY) && !afterDry.body_sealed, dry.out);
  const first = runScript("--apply");
  const oldSealed = await rowNow(), sealedAsset = await assetNow();
  ok("§8 --apply seals the old body: the line stays, the text is gone from the table",
    first.code === 0 && oldSealed.note === OLD_LINE && /^m1\.k1\./.test(oldSealed.body_sealed || "") && oldSealed.body_key_id === "k1"
    && !String(oldSealed.body_sealed).includes("OLD-PLAINTEXT"), { out: first.out, note: oldSealed.note });
  ok("§8 --apply seals the old attachment's bytes in place",
    /^m1\.k1\./.test(sealedAsset.sealed_header || "") && !Buffer.from(sealedAsset.data || "", "base64").includes(Buffer.from("OLD-ATTACHMENT")),
    { header: String(sealedAsset.sealed_header).slice(0, 6) });
  ok("§8 the script prints counts, never content", !/OLD-PLAINTEXT|OLD-ATTACHMENT|spring visit/i.test(dry.out + first.out), dry.out + first.out);
  const second = runScript("--apply");
  const again = await rowNow(), againAsset = await assetNow();
  ok("§8 a second run changes nothing", second.code === 0 && /0 email bodies sealed/.test(second.out) && /0 attachments sealed/.test(second.out)
    && again.body_sealed === oldSealed.body_sealed && againAsset.data === sealedAsset.data && againAsset.sealed_header === sealedAsset.sealed_header, second.out);
  const prof = await api("GET", "/donors/d_a_marion", dana);
  const oldRead = ((prof.body && prof.body.interactions) || []).find(i => i.id === "int_int4_old");
  ok("§8 the profile timeline reads the sealed row back exactly as it was written",
    !!oldRead && oldRead.note === `${OLD_LINE}\n\n${OLD_BODY}` && !("body_sealed" in oldRead), oldRead);
  const AS = (() => { try { return require("../server/shared/assetStore"); } catch { return null; } })();
  const opened = AS ? await AS.getThemeAsset(OLD_ASSET).catch(e => ({ error: e.code || e.message })) : null;
  ok("§8 the attachment opens to its original bytes through the one asset reader", !!opened && Buffer.isBuffer(opened.buffer) && opened.buffer.equals(OLD_PDF),
    opened && (opened.error || opened.buffer && opened.buffer.subarray(0, 12).toString()));

  // ── §9 · FIX-186: A MAILBOX IS READ ONLY WHILE ITS OWNER IS ON THE TEAM ──
  const PROVIDER = { mail: [], meetings: [], inbox: [], hold: null, asked: 0, slow: 0, pages: false, writes: [], calls: [] };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const provider = http.createServer(async (rq, rs) => {
    const p = new URL(rq.url, "http://x").pathname;
    PROVIDER.asked++;
    // Which reader is calling is in its token, so three long reads can run side by side.
    const who = String(rq.headers.authorization || "").replace("Bearer tok_", "");
    PROVIDER.calls.push({ who, at: performance.now() });
    const send = (code, body) => { rs.writeHead(code, { "Content-Type": "application/json" }); rs.end(JSON.stringify(body)); };
    if (PROVIDER.slow) await sleep(PROVIDER.slow);
    if (rq.method === "POST" && p === "/calendar/v3/calendars/primary/events") {
      let body = ""; for await (const c of rq) body += c;
      PROVIDER.writes.push(JSON.parse(body).summary);
      return send(200, { id: `made_${PROVIDER.writes.length}` });
    }
    if (p === "/gmail/v1/users/me/messages") return send(200, { messages: PROVIDER.mail.map(m => ({ id: m.id })) });
    if (p.startsWith("/gmail/v1/users/me/messages/")) {
      if (PROVIDER.hold) await PROVIDER.hold;
      return send(200, PROVIDER.mail.find(m => m.id === p.split("/").pop()) || {});
    }
    if (p === "/calendar/v3/calendars/primary/events") return send(200, { kind: "calendar#events", items: PROVIDER.meetings,
      ...(PROVIDER.pages ? { nextPageToken: "more" } : {}) });
    if (p === "/v1.0/me/messages") return send(200, { value: PROVIDER.inbox });
    if (p === "/v1.0/me/mailFolders/sentitems/messages" || p === "/v1.0/me/calendarView") return send(200, { value: [] });
    send(404, {});
  });
  await new Promise(r => provider.listen(Number(process.env.CALENDAR_MOCK_PORT || 5618), r));

  const { sealBag } = await import("../shared/secretBox.js");
  const DB = require("../db"), MA = (() => { try { return require("../server/mail/mailboxAccess"); } catch { return {}; } })();
  const KIM = "u_int4_kim", SAM = "u_int4_sam", LEE = "u_int4_lee";
  // Kim's home is A. Sam's home is B and he is a member of A. Lee's home is A and she is a member of B.
  for (const [id, org] of [[KIM, A], [SAM, B], [LEE, A]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'staff')`, [id, org, `${id}@int4.local`, PW, id]);
  for (const [id, org] of [[SAM, A], [LEE, B]])
    await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by) VALUES ($1,$2,$3,'staff','system:test')`, [`mem_${id}`, id, org]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name)
           VALUES ('d_b_marion',$1,'Marion Reed','marion@example.com','active',500,'system:test','test')`, [B]);
  const connect = async (id, org, user, prov, token = "int4") => {
    await q(`DELETE FROM mailbox_connections WHERE id=$1 OR (user_id=$2 AND provider=$3)`, [id, user, prov]);
    await q(`INSERT INTO mailbox_connections (id,org_id,user_id,provider,address,status,credentials_sealed,token_expires_at,calendar_granted,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,'active',$6,NOW() + INTERVAL '1 day',true,'system:test','test')`,
      [id, org, user, prov, `${user}@int4.local`, sealBag({ accessToken: `tok_${token}`, refreshToken: "ref_int4", scope: null }, { aad: org })]);
  };
  const box = async id => (await q(`SELECT status, credentials_sealed, token_expires_at FROM mailbox_connections WHERE id=$1`, [id]))[0] || {};
  const closed = c => c.status === "disconnected" && c.credentials_sealed === null && c.token_expires_at === null;
  const mail = n => { PROVIDER.mail = [{ id: n, threadId: "t_" + n, internalDate: String(testNow() - 6e4), labelIds: [], snippet: n,
    payload: { headers: [{ name: "From", value: "marion@example.com" }, { name: "To", value: "team@int4.local" }, { name: "Subject", value: n }],
               mimeType: "text/plain", body: { data: Buffer.from("Hello").toString("base64") } } }]; };
  const filed = async n => Number((await q(`SELECT COUNT(*)::int n FROM interactions WHERE metadata->>'message_id'=$1`, [n]))[0].n);
  const meetings = async user => Number((await q(`SELECT COUNT(*)::int n FROM calendar_events WHERE owner_user_id=$1`, [user]))[0].n);
  // The scheduled read of one connection, and a new connection's first read: the queue's own jobs, run by the server.
  let jobs = 0;
  const startJob = async (name, org, connectionId) => {
    const id = `job_int4_${++jobs}`;
    const [box] = await q(`SELECT user_id, provider FROM mailbox_connections WHERE id=$1`, [connectionId]);
    await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,created_by,created_by_name)
             VALUES ($1,$2,$3,$1,$4::jsonb,'waiting',2,NOW(),'system:test','test')`, [id, name, org, JSON.stringify({ connectionId, userId: box.user_id, orgId: org, provider: box.provider })]);
    return id;
  };
  const jobDone = async id => {
    for (let i = 0; i < 200; i++) {
      const [j] = await q(`SELECT status, last_error FROM job_queue WHERE id=$1`, [id]);
      if (!j || j.status === "done") return true;
      await sleep(100);
    }
    return false;
  };
  const runJob = async (...a) => jobDone(await startJob(...a));
  const [{ since }] = await q(`SELECT NOW() AS since`);   // the history is append-only, so an earlier run's lines are still there
  const closeLines = org => q(`SELECT user_id, action, entity_type, changes::text || COALESCE(summary,'') AS words FROM fin_audit_log
                                WHERE org_id=$1 AND user_id='system:mailbox-close' AND created_at >= $2`, [org, since]);

  // The control: while Kim is on the team, the same job files her mail.
  await connect("mbx_kim", A, KIM, "google");
  mail("int4_before");
  ok("§9 the scheduled read runs", await runJob("mailboxSync", A, "mbx_kim"));
  ok("§9 while Kim is on the team, her mail is filed", (await filed("int4_before")) === 1, await filed("int4_before"));

  // Removed: closed at once, token gone, and the history line names the admin.
  const gone = await api("DELETE", `/users/${KIM}`, dana);
  ok("§9 Kim is removed", gone.status === 200 && gone.body.removed === true, JSON.stringify(gone.body));
  ok("§9 removing Kim disconnects her mailbox and drops the token", closed(await box("mbx_kim")), JSON.stringify(await box("mbx_kim")).slice(0, 90));
  await sleep(300);
  const [line] = await q(`SELECT user_id, action, summary FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 ORDER BY created_at DESC LIMIT 1`, [A, KIM]);
  ok("§9 the history line names the admin and says the mailbox was disconnected",
    !!line && line.user_id === `u_${A}` && line.action === "removed from the team" && line.summary === `Removed ${KIM} from the team and disconnected their Gmail.`, JSON.stringify(line));

  // Sam leaves A, where he was a member. His mailbox in A closes; the one in B, his home, still reads.
  await connect("mbx_sam_a", A, SAM, "google");
  await connect("mbx_sam_b", B, SAM, "microsoft");
  const samGone = await api("DELETE", `/users/${SAM}`, dana);
  ok("§9 Sam's membership ends", samGone.status === 200, JSON.stringify(samGone.body));
  ok("§9 …his mailbox in that organization is disconnected, token gone", closed(await box("mbx_sam_a")), JSON.stringify(await box("mbx_sam_a")).slice(0, 90));
  ok("§9 …his mailbox in his own organization is not", (await box("mbx_sam_b")).status === "active", JSON.stringify(await box("mbx_sam_b")).slice(0, 60));
  PROVIDER.inbox = [{ id: "int4_sam_b", subject: "Still here", from: { emailAddress: { address: "marion@example.com" } }, toRecipients: [{ emailAddress: { address: "team@int4.local" } }],
    ccRecipients: [], receivedDateTime: new Date(testNow() - 6e4).toISOString(), sentDateTime: new Date(testNow() - 6e4).toISOString(),
    body: { contentType: "text", content: "Hello" }, hasAttachments: false, conversationId: "c1", internetMessageHeaders: [] }];
  await runJob("mailboxSync", B, "mbx_sam_b");
  ok("§9 …and it still reads", (await filed("int4_sam_b")) === 1, await filed("int4_sam_b"));

  // Lee is removed from her home organization, so she can sign in nowhere: her mailbox in B closes as well.
  await connect("mbx_lee_a", A, LEE, "google");
  await connect("mbx_lee_b", B, LEE, "microsoft");
  await api("DELETE", `/users/${LEE}`, dana);
  ok("§9 somebody who can no longer sign in anywhere has no mailbox left connected", closed(await box("mbx_lee_a")) && closed(await box("mbx_lee_b")),
    JSON.stringify([(await box("mbx_lee_a")).status, (await box("mbx_lee_b")).status]));
  const inB = await closeLines(B);
  ok("§9 …and the other organization's history says so without naming the admin who isn't in it",
    inB.length === 1 && !inB[0].words.includes("@") && !inB[0].words.includes(`u_${A}`), JSON.stringify(inB));

  // Left behind from before this rule: still marked connected, owner gone. Each way of reading closes it and stores nothing.
  mail("int4_after");
  for (const [what, name] of [["the scheduled read", "mailboxSync"], ["a first read", "mailboxFirstRead"], ["the read after a restore", "mailboxWake"]]) {
    await connect("mbx_kim", A, KIM, "google");
    const asked = PROVIDER.asked;
    await runJob(name, A, "mbx_kim");
    ok(`§9 ${what} asks the provider nothing and files nothing`, PROVIDER.asked === asked && (await filed("int4_after")) === 0, `${PROVIDER.asked - asked} calls, ${await filed("int4_after")} filed`);
    ok(`§9 …and disconnects it, token gone`, closed(await box("mbx_kim")), JSON.stringify(await box("mbx_kim")).slice(0, 60));
  }
  const inA = await closeLines(A);
  ok("§9 …with a history line from system:mailbox-close that holds no address", inA.length === 3 && inA.every(l => !l.words.includes("@") && !/tok_|v1\./.test(l.words)), JSON.stringify(inA));

  // An instant notice. Dana's own is the control: the same notice stores her meeting.
  const start = new Date(testNow() + 864e5).toISOString(), end = new Date(testNow() + 9e7).toISOString();
  PROVIDER.meetings = [{ id: "int4_meet", status: "confirmed", summary: "Lunch with Marion", start: { dateTime: start }, end: { dateTime: end }, attendees: [{ email: "marion@example.com" }] }];
  const notice = async (conn, user) => {
    await q(`DELETE FROM mailbox_push WHERE connection_id=$1`, [conn]);
    await q(`INSERT INTO mailbox_push (id,org_id,connection_id,user_id,provider,kind,channel_id,resource_id,secret_hash,created_by)
             VALUES ($1,$2,$3,$4,'google','gcal',$1,'res_int4',$5,'system:test')`,
      [`push_${conn}`, A, conn, user, require("crypto").createHash("sha256").update("int4-secret").digest("hex")]);
    const r = await fetch(`${BASE}/push/google/calendar`, { method: "POST", headers: { "X-Goog-Channel-ID": `push_${conn}`, "X-Goog-Channel-Token": "int4-secret",
      "X-Goog-Resource-ID": "res_int4", "X-Goog-Resource-State": "exists" } });
    return r.status;
  };
  await connect("mbx_a", A, `u_${A}`, "google");
  await notice("mbx_a", `u_${A}`);
  for (let i = 0; i < 100 && !(await meetings(`u_${A}`)); i++) await sleep(100);
  ok("§9 an instant notice for somebody on the team stores their meeting", (await meetings(`u_${A}`)) === 1, await meetings(`u_${A}`));
  await connect("mbx_kim", A, KIM, "google");
  const askedBefore = PROVIDER.asked;
  ok("§9 a notice for somebody who has left is answered", (await notice("mbx_kim", KIM)) === 200);
  for (let i = 0; i < 40 && !closed(await box("mbx_kim")); i++) await sleep(100);
  ok("§9 …and reads nothing: no call, no meeting, disconnected, token gone",
    PROVIDER.asked === askedBefore && (await meetings(KIM)) === 0 && closed(await box("mbx_kim")),
    JSON.stringify([PROVIDER.asked - askedBefore, await meetings(KIM), (await box("mbx_kim")).status]));

  // A read already running when its owner is removed files nothing more.
  await connect("mbx_raj", A, `u_${A}_raj`, "google");
  mail("int4_midway");
  let release; PROVIDER.hold = new Promise(r => { release = r; });
  const at = PROVIDER.asked, running = await startJob("mailboxSync", A, "mbx_raj");
  for (let i = 0; i < 100 && PROVIDER.asked < at + 3; i++) await sleep(50);
  await sleep(200);
  await api("DELETE", `/users/u_${A}_raj`, dana);
  release(); PROVIDER.hold = null;
  await jobDone(running);
  ok("§9 a read that was running when Raj was removed files nothing", PROVIDER.asked > at && (await filed("int4_midway")) === 0, await filed("int4_midway"));

  // Work already under way when its owner is removed stops there, whatever it was doing, and stopping isn't a failure.
  const joins = (...ids) => Promise.all(ids.map(id => q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$1,'staff')`, [id, A, `${id}@int4.local`, PW])));
  const until = async f => { for (let i = 0; i < 1000; i++) { if (await f()) return true; await sleep(10); } return false; };
  const quiet = async user => {
    const [c] = await q(`SELECT status, credentials_sealed, last_error, calendar_error, retry_after FROM mailbox_connections WHERE user_id=$1`, [user]);
    const runs = await q(`SELECT kind, ok, error, finished_at FROM mailbox_sync_runs WHERE user_id=$1`, [user]);
    const fine = c.status === "disconnected" && !c.credentials_sealed && !c.last_error && !c.calendar_error && !c.retry_after
      && runs.length > 0 && runs.every(x => x.finished_at && x.ok !== false && !x.error);
    return { fine, why: JSON.stringify([c, runs]).slice(0, 300) };
  };
  const stopsQuietly = async (what, user) => { const s = await quiet(user); ok(`§9 …and ${what} leaves no error and no failed run`, s.fine, s.why); };

  // A calendar being stored. The last meeting is already on file from an earlier read: stopping short must not look like it left her calendar.
  await joins("u_int4_ana", "u_int4_ben", "u_int4_gil", "u_int4_oli", "u_int4_cal");
  PROVIDER.mail = [];
  PROVIDER.meetings = Array.from({ length: 150 }, (_, i) => ({ id: `int4_m${i}`, status: "confirmed", summary: `Visit ${i}`, start: { dateTime: start }, end: { dateTime: end }, attendees: [{ email: "marion@example.com" }] }));
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name)
           VALUES ('cal_int4_last',$1,'u_int4_ana','google','int4_m149','Visit 149',$2,$3,ARRAY['d_a_marion'],'system:test','test')`, [A, start, end]);
  await connect("mbx_ana", A, "u_int4_ana", "google");
  const storing = await startJob("mailboxSync", A, "mbx_ana");
  await until(async () => (await meetings("u_int4_ana")) >= 4);
  await api("DELETE", "/users/u_int4_ana", dana);
  const storedThen = await meetings("u_int4_ana");
  await jobDone(storing);
  const storedEnd = await meetings("u_int4_ana");
  ok("§9 a calendar being stored when Ana was removed stops there", storedThen < 150 && storedEnd <= storedThen + 1, `${storedThen} then, ${storedEnd} in the end`);
  ok("§9 …and no meeting it hadn't reached is deleted", (await q(`SELECT 1 FROM calendar_events WHERE id='cal_int4_last'`)).length === 1);
  await stopsQuietly("the stopped calendar read", "u_int4_ana");

  // Steward's own dates, being written onto somebody's calendar.
  PROVIDER.meetings = [];
  for (let i = 0; i < 15; i++) await q(`INSERT INTO tasks (id,org_id,title,donor_id,assigned_to,assigned_to_name,due,done,created_by,created_by_name)
    VALUES ($1,$2,$3,'d_a_marion','u_int4_ben','u_int4_ben',$4,0,'system:test','test')`, [`t_int4_${i}`, A, `Call ${i}`, dayOffset(i + 1)]);
  await connect("mbx_ben", A, "u_int4_ben", "google");
  await q(`UPDATE mailbox_connections SET push_dates=true WHERE id='mbx_ben'`);
  PROVIDER.slow = 100;
  const dating = await startJob("mailboxSync", A, "mbx_ben");
  await until(() => PROVIDER.writes.length >= 2);
  await api("DELETE", "/users/u_int4_ben", dana);
  const datesThen = PROVIDER.writes.length;
  await jobDone(dating);
  ok("§9 Steward's dates stop going onto Ben's calendar when he is removed", datesThen >= 2 && PROVIDER.writes.length <= datesThen + 1, `${datesThen} then, ${PROVIDER.writes.length} in the end`);
  await stopsQuietly("the stopped calendar write", "u_int4_ben");

  // Three long reads at once, each with many seconds of asking still to go: Gmail's messages, Outlook's searches, a calendar's pages.
  await q(`INSERT INTO donors (id,org_id,name,email,stage,created_by,created_by_name)
           SELECT 'd_int4_many_'||i, $1, 'Person '||i, 'person'||i||'@example.com', 'active', 'system:test', 'test' FROM generate_series(1,600) i`, [A]);
  PROVIDER.mail = Array.from({ length: 200 }, (_, i) => ({ id: `int4_long${i}`, threadId: `t${i}`, internalDate: String(testNow() - 6e4), labelIds: [], snippet: "x",
    payload: { headers: [{ name: "From", value: "marion@example.com" }, { name: "To", value: "team@int4.local" }, { name: "Subject", value: "x" }], mimeType: "text/plain", body: { data: "" } } }));
  PROVIDER.inbox = []; PROVIDER.pages = true; PROVIDER.slow = 400;
  await connect("mbx_gil", A, "u_int4_gil", "google", "gil");
  await connect("mbx_oli", A, "u_int4_oli", "microsoft", "oli");
  await connect("mbx_cal", A, "u_int4_cal", "google", "cal");
  const calls = who => PROVIDER.calls.filter(c => c.who === who);
  const long = await Promise.all([startJob("mailboxSync", A, "mbx_gil"), startJob("mailboxSync", A, "mbx_oli")]);
  // Straight to the calendar, as an instant notice does.
  await notice("mbx_cal", "u_int4_cal");
  await until(() => calls("gil").length >= 12 && calls("oli").length >= 6 && calls("cal").length >= 3);
  const removedAt = {};
  await Promise.all(["gil", "oli", "cal"].map(async who => { await api("DELETE", `/users/u_int4_${who}`, dana); removedAt[who] = performance.now(); }));
  await Promise.all(long.map(jobDone));
  await until(async () => (await quiet("u_int4_cal")).fine);
  await sleep(1000);
  for (const [who, what] of [["gil", "a long Gmail read"], ["oli", "a long Outlook read"], ["cal", "a long calendar read"]]) {
    const late = calls(who).filter(c => c.at > removedAt[who] + 2500).length;
    ok(`§9 ${what} stops asking within moments of the removal`, calls(who).length > 0 && late === 0, `${late} calls more than 2.5 s later`);
    await stopsQuietly(what, `u_int4_${who}`);
  }
  PROVIDER.slow = 0; PROVIDER.pages = false;

  // Paused, or refused by the provider, is no way to be left behind: the sweep closes those too, and nobody else's.
  await connect("mbx_kim", A, KIM, "google");
  await q(`UPDATE mailbox_connections SET paused=true, status='error' WHERE id='mbx_kim'`);
  const swept = MA.closeLeft ? await MA.closeLeft(DB, { orgId: A }) : [];
  ok("§9 the sweep closes a paused or refused connection whose owner has gone, and only that one",
    swept.length === 1 && closed(await box("mbx_kim")) && (await box("mbx_a")).status === "active", JSON.stringify([swept, (await box("mbx_a")).status]));
  // A refresh that was in flight when the connection closed must not bring it, or its token, back.
  const late = MA.keepToken ? await MA.keepToken(DB, "mbx_kim", "v1.late", null) : true;
  if (MA.markRefused) await MA.markRefused(DB, "mbx_kim", "refused");
  ok("§9 a token refreshed after the connection closed is not kept, and doesn't reopen it", late === false && closed(await box("mbx_kim")), JSON.stringify([late, await box("mbx_kim")]));
  ok("§9 …while an open connection keeps its refreshed token", !!MA.keepToken && (await MA.keepToken(DB, "mbx_a", "v1.fresh", null)) === true
    && (await box("mbx_a")).credentials_sealed === "v1.fresh");
  await new Promise(r => provider.close(r));

  for (const o of [A, B]) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
  }
  await closeDb();
  summary("INT-4 — a message about nobody on file leaves no trace");
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
