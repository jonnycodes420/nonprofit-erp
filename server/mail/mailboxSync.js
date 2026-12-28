// server/mail/mailboxSync.js · READING A CONNECTED MAILBOX: one read at a time, what it asked for, and what it kept.
// SPLIT-2: moved VERBATIM from server.js, by way of server/boot/helpers-7.js (FIX-173). Each "SPLIT-2 server.js piece N"
// block is server.js's own text; tests read the whole through readSource("server.js"). New code goes INSIDE a block.
const __boot = require("../boot/share");
const __share = __boot.share;
const SIG = require("../core/signals");   // SIGNALS-1
let AFTER, APIC, CLIENT_SAFE, GMAIL_BASE, GRAPH_BASE, GRAPH_DELTA_FULL_MS, MBF, SEALED_MAIL, SYNC_STALE_MS, backedOff, closeThreadStepForContact, fetchMailboxAttachments, gmailToMessage, graphDeltaStart, graphToMessage, mailboxSyncHealth, newId, orgToday, orgTz, processUnansweredMail, providerFetch, query, run, syncLockKey, withTryAdvisoryLock;
__boot.register(c => {
  if ("AFTER" in c) AFTER = c.AFTER;
  if ("APIC" in c) APIC = c.APIC;
  if ("CLIENT_SAFE" in c) CLIENT_SAFE = c.CLIENT_SAFE;
  if ("GMAIL_BASE" in c) GMAIL_BASE = c.GMAIL_BASE;
  if ("GRAPH_BASE" in c) GRAPH_BASE = c.GRAPH_BASE;
  if ("GRAPH_DELTA_FULL_MS" in c) GRAPH_DELTA_FULL_MS = c.GRAPH_DELTA_FULL_MS;
  if ("MBF" in c) MBF = c.MBF;
  if ("SEALED_MAIL" in c) SEALED_MAIL = c.SEALED_MAIL;
  if ("SYNC_STALE_MS" in c) SYNC_STALE_MS = c.SYNC_STALE_MS;
  if ("backedOff" in c) backedOff = c.backedOff;
  if ("closeThreadStepForContact" in c) closeThreadStepForContact = c.closeThreadStepForContact;
  if ("fetchMailboxAttachments" in c) fetchMailboxAttachments = c.fetchMailboxAttachments;
  if ("gmailToMessage" in c) gmailToMessage = c.gmailToMessage;
  if ("graphDeltaStart" in c) graphDeltaStart = c.graphDeltaStart;
  if ("graphToMessage" in c) graphToMessage = c.graphToMessage;
  if ("mailboxSyncHealth" in c) mailboxSyncHealth = c.mailboxSyncHealth;
  if ("newId" in c) newId = c.newId;
  if ("orgToday" in c) orgToday = c.orgToday;
  if ("orgTz" in c) orgTz = c.orgTz;
  if ("processUnansweredMail" in c) processUnansweredMail = c.processUnansweredMail;
  if ("providerFetch" in c) providerFetch = c.providerFetch;
  if ("query" in c) query = c.query;
  if ("run" in c) run = c.run;
  if ("syncLockKey" in c) syncLockKey = c.syncLockKey;
  if ("withTryAdvisoryLock" in c) withTryAdvisoryLock = c.withTryAdvisoryLock;
});

// SPLIT-2 server.js piece 618
// Refreshed after every mail read and on the 15-minute tick. A stale
// connection is also one ERROR line, which is what puts it in the daily
// error digest (HARDEN-1's error-digest.yml reads the Railway error lines).
// BGWORK-1: live orgs only, the same set the mail read runs for (server/mail/staleMailboxes.js).
async function refreshMailboxSyncHealth({ log = false } = {}) {
  const got = await require("./staleMailboxes").staleMailboxes(query, { staleMs: SYNC_STALE_MS }).catch(() => null);
  if (!got) return mailboxSyncHealth;
  const { rows, stale } = got;
  if (log) for (const r of stale)
    console.error(`[mailbox-stale] ${r.provider} connection ${r.id} has not read successfully since ${r.last_ok ? new Date(r.last_ok).toISOString() : "it was connected"}${r.status === "error" ? " (permission refused)" : ""}`);
  // FIX-47: each stale connection by provider and when it last read, so the
  // status script can say which one needs a reconnect. Never an address:
  // /health is public.
  mailboxSyncHealth = { connections: rows.length, stale: stale.length, checkedAt: new Date().toISOString(),
    staleList: stale.slice(0, 10).map(r => ({ provider: r.provider, lastReadAt: r.last_ok ? new Date(r.last_ok).toISOString() : null, refused: r.status === "error" })) }; __share({ mailboxSyncHealth });
  return mailboxSyncHealth;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 619
async function startSyncRun(conn, kind, trigger) {
  const runId = newId("msr");
  await run(`INSERT INTO mailbox_sync_runs (id,org_id,user_id,provider,kind,trigger) VALUES (?,?,?,?,?,?)`,
    [runId, conn.org_id, conn.user_id, conn.provider, kind, trigger || "tick"]).catch(() => {});
  return runId;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 620
async function finishSyncRun(runId, { ok, found = null, logged = null, error = null }) {
  await run(`UPDATE mailbox_sync_runs SET finished_at=NOW(), ok=?, found=?, logged=?, error=? WHERE id=?`,
    [!!ok, found, logged, error ? String(error).slice(0, 300) : null, runId]).catch(() => {});
}
// SPLIT-2 end
// SPLIT-2 server.js piece 621
// The sentence a person reads. Never a status code, never a stack.
// FIX-34: "did not answer" is said ONLY for a timeout; a refusal says it was
// refused and why (apiCheck.js holds the wording).
function syncErrorSentence(providerKey, what, e) {
  const label = providerKey === "google" ? (what === "calendar" ? "Google Calendar" : "Gmail") : "Outlook";
  if (e && e.code === "token_refused") return `${label} refused Steward's permission. Reconnect to keep it working.`;
  if (e && e.sentence) return e.sentence;
  return `Steward could not finish reading your ${what}. It tries again in 5 minutes.`;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 628
async function noteRetryAfter(conn, e) {
  if (e && e.retryAfter) await run(`UPDATE mailbox_connections SET retry_after=? WHERE id=?`, [e.retryAfter.toISOString(), conn.id]).catch(() => {});
}
// SPLIT-2 end
// SPLIT-2 server.js piece 631

async function syncMailbox(userId, orgId, providerKey, { trigger = "tick" } = {}) {
  const [conn] = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
    [userId, orgId, providerKey]);
  if (!conn) return { logged: 0, reason: "not_connected" };
  if (conn.paused === true) return { logged: 0, reason: "paused" };
  if (backedOff(conn)) return { logged: 0, reason: "backed_off" };
  const locked = await withTryAdvisoryLock(syncLockKey("mail", conn), () => syncMailboxLocked(conn, userId, orgId, providerKey, trigger));
  return locked && locked.skipped ? { logged: 0, reason: "running" } : locked;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 632
async function syncMailboxLocked(conn, userId, orgId, providerKey, trigger) {
  const runId = await startSyncRun(conn, "mail", trigger);
  await run(`UPDATE mailbox_connections SET last_tried_at=NOW() WHERE id=?`, [conn.id]).catch(() => {});
  try {
    const out = await syncMailboxRun(conn, userId, orgId, providerKey, { progress: trigger === "connect" });
    await finishSyncRun(runId, { ok: true, found: out.found ?? null, logged: out.logged || 0 });
    await refreshMailboxSyncHealth().catch(() => {});
    return out;
  } catch (e) {
    const sentence = syncErrorSentence(providerKey, "mail", e);
    await noteRetryAfter(conn, e);
    console.error(`[mailbox] ${providerKey} sync for ${conn.id} failed:`, e.message);
    await finishSyncRun(runId, { ok: false, error: sentence });
    await run(`UPDATE mailbox_connections SET last_error=?, last_error_at=NOW() WHERE id=?`, [sentence, conn.id]).catch(() => {});
    await refreshMailboxSyncHealth().catch(() => {});
    return { logged: 0, reason: "failed", error: sentence };
  }
}
// SPLIT-2 end
// SPLIT-2 server.js piece 633

// FIX-34 · A GMAIL RUN WITH NOTHING NEW IS ONE SMALL CALL. Gmail's history
// list from the last read's history id says whether anything arrived, was sent
// or was deleted since; if nothing, the run stops there. An expired or unknown
// id (404) falls back to the full read, which stores a fresh id.
async function gmailHistoryNow(token) {
  const r = await providerFetch(`${GMAIL_BASE()}/gmail/v1/users/me/profile`, { headers: { Authorization: "Bearer " + token } }).catch(() => null);
  const b = r && r.ok ? await r.json().catch(() => null) : null;
  return b && b.historyId ? String(b.historyId) : null;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 634
async function gmailUnchanged(conn, token) {
  if (!conn.gmail_history_id) return null;
  const r = await providerFetch(`${GMAIL_BASE()}/gmail/v1/users/me/history?` + new URLSearchParams({ startHistoryId: conn.gmail_history_id, maxResults: "1" }),
    { headers: { Authorization: "Bearer " + token } }).catch(() => null);
  if (!r) return null;
  if (!r.ok) {
    if (r.status === 429) throw APIC.providerError("google", "mail", 429, await r.json().catch(() => null),
      APIC.retryAfterDate(r.headers.get("retry-after")) || new Date(Date.now() + 5 * 60e3));
    return null;
  }
  const b = await r.json().catch(() => null);
  // Only a real history answer (it always carries the mailbox's historyId) can say "nothing new".
  // PUSH-1: and only a real answer with history in it says "something changed".
  if (!b || !b.historyId) return null;
  return b.history && b.history.length ? { changed: true } : { unchanged: true, historyId: String(b.historyId) };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 635

async function syncMailboxRun(conn, userId, orgId, providerKey, { progress = false } = {}) {
  const ML = await import("../../shared/mailboxLog.js");
  const token = await mailboxAccessToken(conn, orgId, providerKey);
  if (!token) throw Object.assign(new Error("token refused"), { code: "token_refused" });
  let historyId = null;
  // PUSH-1 · true only when the incremental check itself (history id, delta
  // link) said something changed: the tick uses it to notice a push that
  // stopped arriving. A first read, or a check that failed, is never one.
  let gatedChange = false;
  if (providerKey === "google") {
    const same = await gmailUnchanged(conn, token);
    gatedChange = !!(same && same.changed);
    if (same && same.unchanged) {
      await run(`UPDATE mailbox_connections SET last_synced_at=NOW(), last_tried_at=NOW(), last_logged_count=0, gmail_history_id=?,
                        last_error=NULL, last_error_at=NULL, retry_after=NULL, updated_at=NOW() WHERE id=?`, [same.historyId, conn.id]);
      return { logged: 0, found: 0, unchanged: true };
    }
    historyId = await gmailHistoryNow(token);   // taken BEFORE the read, so nothing that lands during it is skipped next time
  }
  // FIX-34 · OUTLOOK MAIL THROUGH GRAPH DELTA: one small call per folder
  // (Inbox, Sent Items) when nothing changed. Any change, a lost link (410) or
  // a link older than 6 hours means the full read below, as before.
  let graphLinks = null;
  if (providerKey === "microsoft") {
    const [inbox, sent] = [await graphDeltaGate(conn, "inbox", token), await graphDeltaGate(conn, "sent", token)];
    graphLinks = { inbox, sent };
    gatedChange = (inbox.gated && !inbox.unchanged) || (sent.gated && !sent.unchanged);
    if (inbox.unchanged && sent.unchanged) {
      await saveGraphDelta(conn, graphLinks);
      await run(`UPDATE mailbox_connections SET last_synced_at=NOW(), last_tried_at=NOW(), last_logged_count=0,
                        last_error=NULL, last_error_at=NULL, retry_after=NULL, updated_at=NOW() WHERE id=?`, [conn.id]);
      return { logged: 0, found: 0, unchanged: true };
    }
  }

  const donors = await query(
    `SELECT id, email FROM donors WHERE org_id=? AND email IS NOT NULL AND email <> '' AND deleted_at IS NULL`,
    [orgId]);
  if (!donors.length) {
    // Nobody on file with an email is a finished read, not a silent one.
    if (graphLinks) await saveGraphDelta(conn, graphLinks);
    await run(`UPDATE mailbox_connections SET last_synced_at=NOW(), last_logged_count=0, last_error=NULL, last_error_at=NULL,
                      updated_at=NOW() WHERE id=?`, [conn.id]);
    return { logged: 0, found: 0, reason: "no_people", gatedChange };
  }
  // CLIENT-SAFE-1: with privacy mode on, a person marked as a client is not
  // searched for, a message with one on it is never fetched, and anything that
  // still names one is dropped like a never-log address.
  const privacy = await CLIENT_SAFE.privacyFor(orgId);
  const donorsByEmail = new Map();
  for (const d of donors) if (!privacy.clientIds.has(d.id)) donorsByEmail.set(String(d.email).trim().toLowerCase(), d.id);

  const staffRows = await query(`SELECT email FROM users WHERE org_id=?`, [orgId]);
  const staffEmails = staffRows.map(r => String(r.email || "").trim().toLowerCase()).filter(Boolean);
  const neverRows = await query(`SELECT pattern FROM mailbox_never_log WHERE user_id=?`, [userId]);
  const neverLog = [...neverRows.map(r => r.pattern), ...privacy.clientEmails];
  // Both exclusion tables, so anything removed under the old integration stays
  // removed under this one.
  const exRows = await query(
    `SELECT message_id FROM mailbox_exclusions WHERE org_id=? AND provider=?
     UNION ALL SELECT gmail_message_id FROM gmail_sync_exclusions WHERE org_id=?`,
    [orgId, providerKey, orgId]);
  const excludedIds = exRows.map(r => r.message_id).filter(Boolean);

  // SCALE-2 · THE FIRST READ SAYS HOW FAR IT HAS GOT. Only the read a new
  // connection starts (routes/jobs.js mailboxFirstRead) writes it, at most
  // once a second, for the Connections card's "Reading your mailbox: 40%".
  let lastPct = -1, lastAt = 0;
  const onProgress = !progress ? null : async (done, total) => {
    const pct = Math.min(99, Math.floor(done * 100 / Math.max(1, total)));
    if (pct <= lastPct || Date.now() - lastAt < 1000) return;
    lastPct = pct; lastAt = Date.now();
    await run(`UPDATE mailbox_connections SET read_progress=? WHERE id=?`, [pct, conn.id]).catch(() => {});
  };
  const fetched = await fetchMailboxMessages(providerKey, token, [...donorsByEmail.keys()], { onProgress, clients: privacy.clientEmails });
  // Every request the provider refused, and none it answered: that is a
  // failed read, said so, never "nothing new".
  if (fetched.asked && fetched.refused === fetched.asked)
    throw APIC.providerError(providerKey, "mail", fetched.lastStatus, fetched.lastBody);
  const messages = fetched.messages;
  // FIX-14 Part 1 — an email is filed under the day it arrived IN THE ORG's
  // zone. The normalizers sliced the UTC day, so mail after 8pm in New York
  // landed on tomorrow.
  { const tzOrg = await orgTz(orgId);
    for (const m of messages) if (m && m.receivedAt && !isNaN(new Date(m.receivedAt).getTime())) m.date = orgToday(tzOrg, new Date(m.receivedAt)); }   // ORG_TZ_SEAM_OK
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const actorId = `system:mailbox/${providerKey}/${userId}`;
  const [me] = await query(`SELECT name FROM users WHERE id=?`, [userId]);
  const staffName = me?.name || null;

  let logged = 0;
  const dropped = {};
  for (const m of messages) {
    const decision = ML.classifyMailboxMessage(m, {
      paused: false, neverLog, excludedIds, mailboxAddress: conn.address,
      staffEmails, donorsByEmail, today,
    });
    if (decision.action !== "log") { dropped[decision.reason] = (dropped[decision.reason] || 0) + 1; continue; }

    // Idempotent on the provider's own message id, per org.
    const seen = await query(
      `SELECT id FROM interactions WHERE org_id=? AND metadata->>'message_id'=? LIMIT 1`, [orgId, String(m.id)]);
    if (seen.length) continue;

    // CLIENT-SAFE-1: health sentences are replaced before anything is
    // written; with AI off only the date, direction, people and subject stay.
    const screened = await CLIENT_SAFE.screenForStore(orgId, { subject: decision.subject, body: decision.body }, privacy);
    decision.subject = screened.subject; decision.body = screened.body;
    const note = ML.conversationNote(decision, { staffName });
    // SECURE-3: `note` is the one line; the body is sealed with this row's id
    // (server/mail/sealedMail.js). No key throws, and the run fails loudly.
    for (const donorId of decision.donorIds) {
      const intId = newId("int");
      const sealedCols = SEALED_MAIL.sealedEmailColumns(orgId, intId, note, decision.body);
      await SIG.together(async () => { await run(
        `INSERT INTO interactions (id, org_id, donor_id, type, note, body_sealed, body_key_id, date, created_at, created_by, logged_by_name, metadata)
         VALUES (?,?,?,'email',?,?,?,?,?,?,?,?)`,
        [intId, orgId, donorId, sealedCols.note, sealedCols.body_sealed, sealedCols.body_key_id, decision.date,
         m.receivedAt || new Date().toISOString(), actorId, staffName,
         JSON.stringify({ message_id: String(m.id), provider: providerKey, direction: decision.direction,
                          subject: decision.subject, attachments: decision.attachmentCount,
                          // THREAD-3: what kind of mail it is, so only a person's
                          // email can become a reply step (processUnansweredMail).
                          ...(decision.direction === "inbound" ? { mail_kind: ML.mailKind(m) } : {}),
                          ...(m.threadKey ? { thread_key: String(m.threadKey) } : {}),
                          ...(decision.attachmentCount && m.webLink ? { web_link: m.webLink } : {}),
                          ...(screened.held ? { held_back: "health" } : {}),
                          ...(screened.metadataOnly ? { metadata_only: true } : {}),
                          logged_by: userId })]);
        await SIG.tell(orgId, "mail.synced", intId, { id: actorId, name: staffName }); });   // SIGNALS-1
      if (screened.held) await CLIENT_SAFE.recordHold(orgId, { donorIds: [donorId], interactionId: intId, source: "mailbox", actorId });
      logged++;
      // A CONVERSATION IS A TOUCH, AND NOTHING MORE. It can close a Thread
      // step that asked for exactly this contact. It does not move giving,
      // drift, LYBUNT, SYBUNT or the stage, and there is no code below that
      // could: the only write is to `interactions` and to an open thread step.
      await closeThreadStepForContact(orgId, donorId, decision.date, intId).catch(() => {});
      // LIVE-1 — the after-change step, once per sync for everyone it logged.
      AFTER.afterChangeSoon(orgId, [donorId], { door: "mail_calendar_sync", recalc: false });
    }

    // GRANTS-1 · A MESSAGE TO OR FROM A FUNDER CONTACT ALSO LANDS ON THE
    // FUNDER AND ITS GRANT, attachments included (routes/grantMail.js holds
    // the one rule, shared with the BCC path). Anybody else: nothing on any grant.
    await require("../../routes/grantMail").routeToFunderGrant({
      orgId, source: "mailbox", provider: providerKey, actorId, actorName: staffName,
      ownerAddress: conn.address, staffEmails, note, body: decision.body, sealAttachments: true, attachmentCount: m.attachmentCount,
      message: { id: String(m.id), from: m.from, to: m.to, cc: m.cc, subject: decision.subject,
                 sentOn: decision.date, receivedAt: m.receivedAt },
      loadAttachments: () => fetchMailboxAttachments(providerKey, token, m),
    }).catch(e => console.error("[mailbox] grant routing:", e.message));

    // CAPTURE-1 · A PLEDGE FORM OR A DAF LETTER FROM A PERSON STEWARD KNOWS
    // becomes a card in To confirm. Only a message logged to exactly one
    // person reaches here; its PDF and image attachments are read, and kept
    // only if they become a card (capture.js fromMailboxMessage).
    await require("../money/capture").fromMailboxMessage(orgId, {
      donorIds: decision.donorIds, direction: decision.direction, attachmentCount: decision.attachmentCount,
      provider: providerKey, messageId: String(m.id), receivedAt: m.receivedAt, actorId, actorName: staffName,
      loadAttachments: () => fetchMailboxAttachments(providerKey, token, m),
    }).catch(e => console.error("[mailbox] capture:", e.message));
  }

  await run(
    `UPDATE mailbox_connections SET last_synced_at=NOW(), last_tried_at=NOW(), last_logged_count=?,
            last_error=NULL, last_error_at=NULL, retry_after=NULL, gmail_history_id=COALESCE(?, gmail_history_id), updated_at=NOW() WHERE id=?`,
    [logged, historyId, conn.id]);
  if (graphLinks) await saveGraphDelta(conn, graphLinks);
  // THREAD-3: an email from a donor nobody has answered becomes a step.
  const replies = await processUnansweredMail(orgId).catch(e => { console.error("[mailbox] needs reply:", e.message); return null; });
  return { logged, found: messages.length, dropped, replySteps: replies ? replies.opened + replies.tasks : 0, gatedChange };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 648
async function graphDeltaWalk(url, token, pages, what = "mail") {
  let changed = 0;
  for (let i = 0; i < pages && url; i++) {
    const r = await providerFetch(url, { headers: { Authorization: "Bearer " + token, Prefer: "odata.maxpagesize=50" } }).catch(() => null);
    if (!r) return null;
    if (!r.ok) {
      if (r.status === 429) throw APIC.providerError("microsoft", what, 429, await r.json().catch(() => null),
        APIC.retryAfterDate(r.headers.get("retry-after")) || new Date(Date.now() + 5 * 60e3));
      return null;                                   // 410 and the rest: no link, full read
    }
    const b = await r.json().catch(() => null);
    if (!b) return null;
    changed += (b.value || []).length;
    if (b["@odata.deltaLink"]) return { link: b["@odata.deltaLink"], changed };
    url = b["@odata.nextLink"] || null;
  }
  return null;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 649
async function graphDeltaGate(conn, key, token) {
  const stored = (conn.graph_delta || {})[key];
  if (stored && stored.link && Date.now() - new Date(stored.at).getTime() < GRAPH_DELTA_FULL_MS) {
    const what = key === "calendar" ? "calendar" : "mail";
    const w = await graphDeltaWalk(stored.link, token, 20, what);
    if (w) return { unchanged: w.changed === 0, gated: true, link: w.link, at: stored.at };
  }
  // No usable link: make one now (before the full read, so nothing that lands during it is missed).
  const fresh = await graphDeltaWalk(graphDeltaStart(key), token, 40, key === "calendar" ? "calendar" : "mail");
  return { unchanged: false, link: fresh ? fresh.link : null, at: new Date().toISOString() };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 650
async function saveGraphDelta(conn, parts) {
  const cur = { ...(conn.graph_delta || {}) };
  for (const [k, v] of Object.entries(parts)) cur[k] = v && v.link ? { link: v.link, at: v.at } : null;
  conn.graph_delta = cur;
  await run(`UPDATE mailbox_connections SET graph_delta=? WHERE id=?`, [JSON.stringify(cur), conn.id]).catch(() => {});
}
// SPLIT-2 end
// SPLIT-2 server.js piece 654

// A mailbox token, refreshed through the same seam every other connection
// uses. Returns null rather than throwing so one broken mailbox never stops
// the tick for everybody else.
async function mailboxAccessToken(conn, orgId, providerKey) {
  try {
    const { openBag } = await import("../../shared/secretBox.js");
    const O = await import("../../shared/oauth.js");
    const bag = openBag(conn.credentials_sealed, { aad: orgId });
    const stale = O.needsRefresh(conn.token_expires_at ? new Date(conn.token_expires_at).toISOString() : null,
                                 new Date().toISOString());
    if (!stale) return bag.accessToken;
    if (!bag.refreshToken) throw new Error("no refresh token");
    const { values } = (() => {
      const names = O.ENV_VARS[providerKey] || {};
      const out = {};
      for (const [k, n] of Object.entries(names)) out[k] = process.env[n] || null;
      return { values: out };
    })();
    const spec = O.tokenRequest(providerKey, { refreshToken: bag.refreshToken,
      clientId: values.clientId, clientSecret: values.clientSecret });
    const r = await fetch(spec.url, { method: "POST",
      headers: { ...spec.headers, ...(spec.basic ? { Authorization: "Basic " + Buffer.from(spec.basic).toString("base64") } : {}) },
      body: spec.body });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`token endpoint ${r.status}: ${O.providerErrorText(body, { secrets: [values.clientSecret, values.clientId] })}`);
    const fresh = O.readTokens(body);
    if (!fresh) throw new Error("no access token");
    const { sealBag } = await import("../../shared/secretBox.js");
    const sealed = sealBag({ accessToken: fresh.accessToken,
      refreshToken: fresh.refreshToken || bag.refreshToken, scope: fresh.scope || null }, { aad: orgId });
    await run(`UPDATE mailbox_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE id=?`,
      [sealed, fresh.expiresInSeconds ? new Date(Date.now() + fresh.expiresInSeconds * 1000).toISOString() : null, conn.id]);
    return fresh.accessToken;
  } catch (e) {
    console.error(`[mailbox] ${providerKey} token for ${conn.id}:`, e.message);
    await run(`UPDATE mailbox_connections SET status='error', last_error=?, last_error_at=NOW() WHERE id=?`,
      ["That mailbox needs connecting again. Steward's permission was withdrawn or expired.", conn.id]).catch(() => {});
    return null;
  }
}
// SPLIT-2 end
// SPLIT-2 server.js piece 657
async function fetchMailboxMessages(providerKey, token, donorEmails, { onProgress = null, clients = null } = {}) {
  const out = [];
  const seen = new Set();
  const CHUNK = 15, CAP = 120;
  let asked = 0, refused = 0, lastStatus = null, lastBody = null;
  const auth = { headers: { Authorization: "Bearer " + token } };
  // One request, counted: a refusal is a number the caller can act on, not a
  // null that reads as an empty mailbox.
  const ask = async (url, { soft = false } = {}) => {
    asked++;
    try {
      const r = await providerFetch(url, auth);
      // SCALE-2: a search Gmail found too long is split and asked again
      // (mailboxFetch.js), so it is neither an answer nor a refusal.
      if (soft && !r.ok && MBF.TOO_LONG.has(r.status)) { asked--; return { tooLong: true }; }
      if (!r.ok) {
        refused++; lastStatus = r.status; lastBody = await r.json().catch(() => null);
        console.error(`[mailbox] ${providerKey} answered ${r.status}`);
        // FIX-34: a 429 stops the run and the connection waits as long as it was told.
        if (r.status === 429) throw APIC.providerError(providerKey, "mail", 429, lastBody,
          APIC.retryAfterDate(r.headers.get("retry-after")) || new Date(Date.now() + 5 * 60e3));
        return null;
      }
      return await r.json();
    } catch (e) {
      if (e && e.reason) throw e;
      refused++; lastStatus = null; console.error(`[mailbox] ${providerKey} fetch:`, e.message); return null;
    }
  };
  const keep = m => { if (m && m.id && !seen.has(String(m.id)) && out.length < CAP) { seen.add(String(m.id)); out.push(m); } };
  const privacyGuard = !!(clients && clients.size);
  const addrIn = v => { const m = String(v || "").match(/<([^>]+)>/); return (m ? m[1] : String(v || "")).trim().toLowerCase(); };
  const involves = addrs => addrs.some(a => clients.has(addrIn(a)));
  const GRAPH_SELECT = "id,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,body,hasAttachments,webLink,conversationId,internetMessageHeaders";
  if (providerKey === "google") {
    // Gmail's search covers every folder, so mail she SENT to a donor is in
    // this answer too; the SENT label is what marks it hers. SCALE-2: as many
    // addresses per search as Gmail will run, searches four ahead and message
    // fetches eight at a time, kept in the old order (mailboxFetch.js).
    // CLIENT-SAFE-1: with people marked as clients, each message's addresses
    // are read first and a message involving a client is never fetched.
    const allow = privacyGuard ? async id => {
      const h = await ask(`${GMAIL_BASE()}/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&fields=id,payload/headers`);
      if (!h) return false;
      return !involves((h.payload?.headers || []).filter(x => /^(from|to|cc)$/i.test(String(x.name || ""))).flatMap(x => String(x.value || "").split(",").map(addrIn)));
    } : null;
    for (const m of await MBF.readGmail({ ask, base: GMAIL_BASE(), emails: donorEmails, toMessage: gmailToMessage, cap: CAP, onProgress, allow })) keep(m);
    return { messages: out, asked, refused, lastStatus, lastBody };
  }
  // CLIENT-SAFE-1: Outlook lists addresses only, and the message itself is
  // fetched only when nobody on it is a client.
  const ADDR_SELECT = "id,from,toRecipients,ccRecipients";
  const listed = async (url, sent) => {
    const list = await ask(url.replace(`$select=${GRAPH_SELECT}`, `$select=${privacyGuard ? ADDR_SELECT : GRAPH_SELECT}`));
    for (const m of (list?.value || [])) {
      if (!privacyGuard) { keep(sent ? { ...graphToMessage(m), sent: true } : graphToMessage(m)); continue; }
      const addrs = [m.from?.emailAddress?.address, ...(m.toRecipients || []).map(r => r.emailAddress?.address), ...(m.ccRecipients || []).map(r => r.emailAddress?.address)].map(addrIn);
      if (involves(addrs) || out.length >= CAP || seen.has(String(m.id))) continue;
      const full = await ask(`${GRAPH_BASE()}/v1.0/me/messages/${encodeURIComponent(m.id)}?$select=${GRAPH_SELECT}`);
      if (full) keep(sent ? { ...graphToMessage(full), sent: true } : graphToMessage(full));
    }
  };
  for (let i = 0; i < donorEmails.length && out.length < CAP; i += CHUNK) {
    const chunk = donorEmails.slice(i, i + CHUNK);
    if (onProgress) await onProgress(i, donorEmails.length);
    {
      // FIX-33 · SENT MAIL LOGS TOO. Outlook was asked only for mail FROM a
      // person on file, so an email she sent a donor from Outlook was never
      // logged (GRANTS-1 found it). Sent Items is asked separately, by
      // RECIPIENT, so the provider still returns only messages that involve
      // somebody on file.
      const filter = chunk.map(e => `from/emailAddress/address eq '${e.replace(/'/g, "''")}'`).join(" or ");
      await listed(`${GRAPH_BASE()}/v1.0/me/messages?$top=40&$select=${GRAPH_SELECT}&$filter=${encodeURIComponent(filter)}`, false);
      const search = `"${chunk.map(e => `to:${e.replace(/"/g, "")}`).join(" OR ")}"`;
      await listed(`${GRAPH_BASE()}/v1.0/me/mailFolders/sentitems/messages?$top=40&$select=${GRAPH_SELECT}&$search=${encodeURIComponent(search)}`, true);
    }
  }
  return { messages: out, asked, refused, lastStatus, lastBody };
}
// SPLIT-2 end

__share({ refreshMailboxSyncHealth, startSyncRun, finishSyncRun, syncErrorSentence, noteRetryAfter, syncMailbox, syncMailboxLocked, gmailHistoryNow, gmailUnchanged, syncMailboxRun, graphDeltaWalk, graphDeltaGate, saveGraphDelta, mailboxAccessToken, fetchMailboxMessages });
