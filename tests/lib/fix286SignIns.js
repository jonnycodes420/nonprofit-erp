// tests/lib/fix286SignIns.js · FIX-286. A SIGN-IN THAT HAS ENDED STAYS ENDED. Run by sec1-two-factor.test.js §3.
//
// Every order is made certain with a lock this file holds in the database, never with a wait.
"use strict";
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const TOTP = require("../../server/auth/totp");
const { testNow } = require("../clock");

const A = "org_sec1_a", B = "org_sec1_b", PW = "loadtest1234", KEY = 2860286;

module.exports = async function signIns({ ok, api, q }) {
  const hash = bcrypt.hashSync(PW, 4);
  const holder = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });   // as tests/helpers.js
  await holder.connect();
  const triggers = [["user_sessions", "fix286_new"], ["user_sessions", "fix286_end"], ["support_sessions", "fix286_sup"], ["user_sessions", "fix286_fail"]];
  const untrigger = async () => { for (const [t, n] of triggers) await q(`DROP TRIGGER IF EXISTS ${n} ON ${t}`); };
  const wipe = async () => {
    await untrigger();
    const ids = (await q(`SELECT id FROM users WHERE org_id = ANY($1)`, [[A, B]])).map(r => r.id);
    for (const t of ["user_sessions", "support_sessions", "org_memberships", "mfa_recovery_codes", "mfa_email_codes", "mfa_trusted_browsers", "push_devices", "password_reset_tokens"]) await q(`DELETE FROM ${t} WHERE user_id = ANY($1)`, [ids]);
    for (const t of ["fin_audit_log", "invites", "users"]) await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [[A, B]]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id = ANY($1)`, [[A, B]]).catch(() => {});
  };
  // A write to the table stops here for as long as this file holds the lock.
  const stopAt = async (table, name, when) => { await untrigger(); await q(`CREATE TRIGGER ${name} BEFORE ${when} EXECUTE FUNCTION fix286_stop()`.replace("{t}", table)); };
  const waiting = async () => Number((await q(`SELECT COUNT(*)::int n FROM pg_locks WHERE locktype IN ('advisory','transactionid') AND NOT granted AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`))[0].n);
  const until = async f => { for (let i = 0; i < 400; i++) { if (await f()) return true; await new Promise(r => setTimeout(r, 15)); } return false; };
  // `first` stops inside its write; then `second` is sent, and goes as far as it can; then both go on.
  const inOrder = async (first, second) => {
    await holder.query("SELECT pg_advisory_lock($1)", [KEY]);
    let done = false, held = false;
    try {
      const a = first(); held = await until(async () => (await waiting()) >= 1);
      const b = second().then(r => { done = true; return r; });
      await until(async () => done || (await waiting()) >= 2);
      await holder.query("SELECT pg_advisory_unlock($1)", [KEY]);
      return { a: await a, b: await b, held };
    } finally { await holder.query("SELECT pg_advisory_unlock_all()"); }
  };
  let n = 0;
  const person = async (extra = {}) => {
    const id = `u_sec1x_${++n}`, email = `${id.replace(/_/g, "-")}@sec1.example.org`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,'Wren Tester',$5,$6)`, [id, A, email, hash, extra.role || "staff", !!extra.superAdmin]);
    if (!extra.alone) await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ($1,$2,$3,'staff','system:test/fix286','FIX-286 test')`, ["mem_" + id, id, B]);
    return { id, email };
  };
  const signIn = async p => { const b = (await api("POST", "/auth/login", null, { email: p.email, password: PW })).body; return b.token || b.setupToken; };
  const sidOf = t => JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sid;
  const alive = async t => (t ? (await api("GET", "/me", t)).status : "no sign-in");
  const switchTo = (t, org = B, more = {}) => api("POST", "/auth/switch-org", t, { orgId: org, ...more });
  const log = async id => (await q(`SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND user_id=$2 AND action ILIKE '%switched into%'`, [B, id])).length;
  const twoFactorOn = async t => { const s = await api("POST", "/me/mfa/setup", t, {}); return api("POST", "/me/mfa/enable", t, { code: TOTP.hotp(s.body.secret, Math.floor(testNow() / 30000)) }); };

  await wipe();
  await q(`CREATE OR REPLACE FUNCTION fix286_stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock_shared(${KEY}); RETURN NEW; END $$`);
  await q(`CREATE OR REPLACE FUNCTION fix286_break() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fix286: this write fails'; END $$`);
  for (const [id, name] of [[A, "Alder Sec Trust"], [B, "Birch Sec Fund"]])
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind) VALUES ($1,$2,$3,1,'active','team','customer')`, [id, name, id.replace(/_/g, "-")]);

  try {
    const boss = await person({ role: "admin" }), bossTok = await signIn(boss);
    // What ends every sign-in of a person (or every other one). `keeps`: the browser that pressed it goes on.
    const ends = {
      "a new password": { keeps: true, go: me => api("POST", "/me/password", me, { current: PW, next: "Another-long-77" }) },
      "two-factor turned on": { keeps: true, prep: async me => (await api("POST", "/me/mfa/setup", me, {})).body.secret, go: (me, p, secret) => api("POST", "/me/mfa/enable", me, { code: TOTP.hotp(secret, Math.floor(testNow() / 30000)) }) },
      "Sign out everywhere else": { keeps: true, go: me => api("POST", "/me/sessions/sign-out-others", me, {}) },
      "an admin's two-factor reset": { go: (me, p) => api("POST", `/org/users/${p.id}/mfa/reset`, bossTok, {}) },
      "an admin's sign out everywhere": { go: (me, p) => api("POST", `/org/users/${p.id}/sign-out-everywhere`, bossTok, {}) },
      "access turned off": { says: [401, "account_deactivated"], go: (me, p) => api("DELETE", `/users/${p.id}`, bossTok) },
    };
    for (const [name, e] of Object.entries(ends)) {
      for (const switchFirst of [true, false]) {
        const p = await person(), me = await signIn(p), other = await signIn(p), prep = e.prep ? await e.prep(me) : null;
        if (switchFirst) await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
        else await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by IS DISTINCT FROM 'system:switch-org')`);
        const sw = () => switchTo(other), end = () => e.go(me, p, prep);
        const r = switchFirst ? await inOrder(sw, end) : await inOrder(end, sw);
        const [moved, ended] = switchFirst ? [r.a, r.b] : [r.b, r.a];
        await untrigger();
        const after = { held: r.held, ended: ended.status, moved: moved.status, error: moved.body.error, newSignIn: await alive(moved.body.token), old: await alive(other) };
        const word = `§3 ${name}, ${switchFirst ? "a switch begun just before" : "a switch sent just after it began"}`;
        ok(`${word}: no other sign-in works afterwards`, r.held && ended.status < 300 && after.newSignIn !== 200 && after.old === 401, after);
        // One has a nearer reason to refuse her, asked first: her account is off.
        const [status, error] = e.says || [401, "session_revoked"];
        if (!switchFirst) ok(`${word}: refused, and no line says it happened`,
          moved.status === status && moved.body.error === error && (e.says || moved.body.message === "This session was signed out. Please sign in again.") && (await log(p.id)) === 0, { ...after, log: await log(p.id) });
        if (e.keeps) ok(`${word}: the browser that pressed it stays signed in`, (await alive(ended.body.token || me)) === 200, after);
      }
    }

    // The browser that changes its password while another of its own tabs switches.
    for (const [name, e] of Object.entries(ends).filter(([, x]) => x.keeps)) {
      const p = await person(), me = await signIn(p), prep = e.prep ? await e.prep(me) : null;
      await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
      const r = await inOrder(() => switchTo(me), () => e.go(me, p, prep));
      await untrigger();
      const left = (await q(`SELECT COUNT(*)::int n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]))[0].n;
      ok(`§3 ${name} while a second tab of the same browser switches: that browser is still signed in, once`, r.held && r.b.status === 200 && (await alive(r.b.body.token)) === 200 && left === 1, { held: r.held, b: r.b.status, left });
    }

    // One sign-in switching twice at once.
    {
      const p = await person(), t = await signIn(p);
      await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
      const r = await inOrder(() => switchTo(t), () => switchTo(t));
      await untrigger();
      const said = [r.a, r.b].map(x => x.status).sort();
      const live = (await q(`SELECT COUNT(*)::int n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]))[0].n;
      ok("§3 one sign-in switched twice at once: one new sign-in, one refusal, one line in Recent changes", r.held && said.join() === "200,401" && live === 1 && (await log(p.id)) === 1, { said, live, log: await log(p.id) });
    }
    // Making the new one fails: she is where she was.
    {
      const p = await person(), t = await signIn(p);
      await q(`CREATE TRIGGER fix286_fail BEFORE INSERT ON user_sessions FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}') EXECUTE FUNCTION fix286_break()`);
      const r = await switchTo(t);
      await untrigger();
      ok("§3 a switch that fails leaves the old sign-in working, and no line says it happened", r.status >= 500 && !r.body.token && (await alive(t)) === 200 && (await log(p.id)) === 0, { status: r.status, old: await alive(t) });
      const again = await switchTo(t);
      ok("§3 …and tried again it goes through, with its line", again.status === 200 && (await alive(again.body.token)) === 200 && (await alive(t)) === 401 && (await log(p.id)) === 1, again.status);
    }

    // What a sign-in that has ended was still asking for: nothing of it is kept, and nobody else is signed out by it.
    const crypto = require("crypto"), opens = async (p, pw) => (await api("POST", "/auth/login", null, { email: p.email, password: pw })).status === 200;
    const link = async p => { const t = crypto.randomBytes(20).toString("hex"); await q(`INSERT INTO password_reset_tokens (id,user_id,token,expires_at,used) VALUES ($1,$2,$3,NOW() + INTERVAL '1 hour',false)`, ["prt_" + p.id, p.id, t]); return t; };
    const HERS = "Her-own-choice-41", THEIRS = "Not-her-choice-52";
    const owner = {
      "a new password": { keeps: true, pw: HERS, go: me => api("POST", "/me/password", me, { current: PW, next: HERS }) },
      "Sign out everywhere else": { keeps: true, pw: PW, go: me => api("POST", "/me/sessions/sign-out-others", me, {}) },
      "a reset by email": { pw: HERS, prep: link, go: (me, p, t) => api("POST", "/auth/reset-password", null, { token: t, password: HERS }) },
      "an admin's two-factor reset": { pw: PW, go: (me, p) => api("POST", `/org/users/${p.id}/mfa/reset`, bossTok, {}) },
    };
    const asks = {
      "a password change": { go: t => api("POST", "/me/password", t, { current: PW, next: THEIRS }) },
      "setting up two-factor": { prep: async t => (await api("POST", "/me/mfa/setup", t, {})).body.secret, go: (t, secret) => api("POST", "/me/mfa/enable", t, { code: TOTP.hotp(secret, Math.floor(testNow() / 30000)) }) },
    };
    for (const [mine, o] of Object.entries(owner)) for (const [name, a] of Object.entries(asks)) {
      const p = await person(), me = await signIn(p), other = await signIn(p), kept = o.prep ? await o.prep(p) : null, had = a.prep ? await a.prep(other) : null;
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL)`);
      const r = await inOrder(() => o.go(me, p, kept), () => a.go(other, had));
      await untrigger();
      const [u] = await q(`SELECT mfa_enabled_at, (SELECT COUNT(*)::int FROM mfa_recovery_codes WHERE user_id=u.id) AS codes, password_hash FROM users u WHERE id=$1`, [p.id]);
      const got = { held: r.held, mine: r.a.status, asked: r.b.status, codes: u.codes, on: !!u.mfa_enabled_at, password: bcrypt.compareSync(o.pw, u.password_hash), still: o.keeps ? await alive(r.a.body.token || me) : "-" };
      ok(`§3 ${name} by a sign-in that ${mine} has ended: refused, nothing of it kept, and the one who ended it is left alone`,
        got.held && got.mine === 200 && got.asked === 401 && r.b.body.error === "session_revoked" && !r.b.body.recoveryCodes && !got.codes && !got.on && got.password && (!o.keeps || got.still === 200), got);
    }
    {
      const p = await person(), t = await link(p), other = await signIn(p);
      await q(`UPDATE users SET first_password_due=true WHERE id=$1`, [p.id]);
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL)`);
      const r = await inOrder(() => api("POST", "/auth/reset-password", null, { token: t, password: HERS }), () => api("POST", "/onboard/first-password", other, { password: THEIRS }));
      await untrigger();
      ok("§3 a first password from a sign-in that a reset by email has ended: refused, and hers is the password", r.held && r.a.status === 200 && r.b.status === 401 && (await opens(p, HERS)), { a: r.a.status, b: r.b.status });
    }
    // Somebody signing in with the password at the same moment: whichever is first, that sign-in doesn't outlast it.
    const byPassword = p => api("POST", "/auth/login", null, { email: p.email, password: PW });
    for (const [name, o] of Object.entries({ ...ends, "a reset by email": owner["a reset by email"] })) for (const inFirst of [true, false]) {
      const p = await person(), me = await signIn(p), other = await signIn(p), prep = o.prep ? await o.prep(name === "a reset by email" ? p : me) : null;
      if (inFirst) await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.user_id = '${p.id}')`);
      else await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL)`);
      const end = () => o.go(me, p, prep), r = inFirst ? await inOrder(() => byPassword(p), end) : await inOrder(end, () => byPassword(p));
      await untrigger();
      const [came, ended] = inFirst ? [r.a, r.b] : [r.b, r.a], after = { held: r.held, ended: ended.status, came: came.status, works: await alive(came.body.token) };
      ok(`§3 ${name}, a password sign-in ${inFirst ? "begun just before" : "sent while it is being saved"}: that sign-in doesn't work afterwards`, r.held && ended.status < 300 && after.works !== 200 && (inFirst || came.status >= 400), after);
      if (o.keeps) ok(`§3 ${name}, a password sign-in ${inFirst ? "begun just before" : "sent while it is being saved"}: the browser that pressed it stays signed in`, (await alive(ended.body.token || me)) === 200, after);
    }
    {
      const p = await person({ alone: true });
      await q(`UPDATE users SET mfa_must_setup=true WHERE id=$1`, [p.id]);
      const mine = await signIn(p), secret = (await api("POST", "/me/mfa/setup", mine, {})).body.secret;
      await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.user_id = '${p.id}')`);
      const r = await inOrder(() => ends["two-factor turned on"].go(mine, p, secret), () => byPassword(p));
      await untrigger();
      ok("§3 …nor one that would only open the two-factor set-up, while two-factor is being turned on", r.held && r.a.status === 200 && r.b.status === 401 && !r.b.body.token, { a: r.a.status, b: r.b.status });
    }
    // The other way round: the change was first, and the link still has the last word.
    {
      const p = await person(), other = await signIn(p), t = await link(p);
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.user_id = '${p.id}' AND NEW.revoked_at IS NOT NULL)`);
      await signIn(p);   // one for the change to end
      const r = await inOrder(() => api("POST", "/me/password", other, { current: PW, next: THEIRS }), () => api("POST", "/auth/reset-password", null, { token: t, password: HERS }));
      await untrigger();
      ok("§3 a reset by email just after a password change: hers is the password, and no sign-in is left", r.held && r.b.status === 200 && (await opens(p, HERS)) && (await alive(r.a.body.token || other)) === 401, { a: r.a.status, b: r.b.status });
    }
    // A reset whose clean-up fails has done nothing, and says so.
    {
      const p = await person(), other = await signIn(p), t = await link(p), reset = () => api("POST", "/auth/reset-password", null, { token: t, password: HERS });
      await q(`CREATE TRIGGER fix286_fail BEFORE UPDATE ON user_sessions FOR EACH ROW WHEN (NEW.user_id = '${p.id}' AND NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION fix286_break()`);
      const r = await reset();
      await untrigger();
      const same = await opens(p, PW), stands = await alive(other), again = await reset();
      ok("§3 a reset that can't end her sign-ins says it failed and changes nothing", r.status >= 500 && same && stands === 200, { status: r.status, same, stands });
      ok("§3 …and the same link works when it is pressed again", again.status === 200 && (await opens(p, HERS)) && (await alive(other)) === 401, again.status);
      ok("§3 …once", (await reset()).status === 400);
    }
    // A sign-in that only opens two-factor's set-up has ended once two-factor is on.
    {
      const p = await person({ alone: true });
      await q(`UPDATE users SET mfa_must_setup=true WHERE id=$1`, [p.id]);
      const mine = await signIn(p), other = await signIn(p), done = await twoFactorOn(mine), late = await api("POST", "/me/mfa/setup", other, {});
      ok("§3 a second sign-in that only opens the two-factor set-up ends when the first one finishes it", done.status === 200 && late.status === 401 && !late.body.secret && (await alive(done.body.token)) === 200, { done: done.status, late: late.status });
    }
    // One that moved stands as long as the one it moved to does.
    {
      const TF = require("../../server/auth/twoFactor"), p = await person(), t = await signIn(p), from = JSON.parse(Buffer.from(t.split(".")[1], "base64url"));
      const next = (await switchTo(t)).body.token, then = (await switchTo(next, A)).body.token, before = await TF.signInState(from);
      await api("POST", "/auth/logout", then, {});
      ok("§3 a sign-in that moved has ended when the one it moved to has", before === "moved" && (await TF.signInState(from)) === "ended", { before, after: await TF.signInState(from) });
    }
    // An invitation accepted with a sign-in that has ended isn't used up.
    {
      const p = await person({ alone: true }), me = await signIn(p), other = await signIn(p), t = "inv286" + p.id;
      await q(`INSERT INTO invites (id,org_id,email,token,role,expires_at) VALUES ($1,$2,$3,$4,'staff',NOW() + INTERVAL '1 day')`, ["inv_" + p.id, B, p.email, t]);
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL)`);
      const accept = s => api("POST", "/auth/invite/accept", s, { token: t });
      const r = await inOrder(() => api("POST", "/me/sessions/sign-out-others", me, {}), () => accept(other));
      await untrigger();
      const joined = (await q(`SELECT 1 FROM org_memberships WHERE user_id=$1`, [p.id])).length, [i] = await q(`SELECT accepted_at FROM invites WHERE token=$1`, [t]);
      ok("§3 an invitation accepted with a sign-in that has ended: refused, not joined, and not used up", r.held && r.b.status === 401 && !joined && !i.accepted_at, { b: r.b.status, joined, used: !!i.accepted_at });
      const again = await accept(r.a.body.token || me);
      ok("§3 …so it works from the one that stands", again.status === 201 && (await alive(again.body.token)) === 200, again.status);
    }

    // Steward's own support sign-in, by both doors.
    const doors = { "Switch organization": t => switchTo(t, B, { reason: "Ticket 286: a check" }), "Open as support": t => api("POST", `/admin/orgs/${B}/support/open`, t, {}) };
    for (const [door, open] of Object.entries(doors)) {
      const p = await person({ superAdmin: true, role: "admin", alone: true });
      const t = (await twoFactorOn(await signIn(p))).body.token;
      const s = await open(t);
      const before = await alive(s.body.token);
      const c = await api("POST", "/me/sessions/sign-out-others", t, {});
      const after = await alive(s.body.token);
      ok(`§3 a support sign-in opened by ${door} a moment before "Sign out everywhere else" ends with it`, s.status === 200 && before === 200 && c.status === 200 && after === 401 && (await alive(c.body.token)) === 200, { s: s.status, said: s.body.message, before, c: c.status, after });
      // Another browser's sign-in is ended while it is opening one.
      const other = c.body.token, [row] = await q(`SELECT id FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]);
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${row.id}' AND NEW.revoked_at IS NOT NULL)`);
      const r = await inOrder(() => api("POST", `/org/users/${p.id}/sign-out-everywhere`, bossTok, {}), () => open(other));
      await untrigger();
      const open_ = (await q(`SELECT COUNT(*)::int n FROM support_sessions WHERE user_id=$1 AND ended_at IS NULL`, [p.id]))[0].n;
      ok(`§3 …and one being opened by ${door} as that sign-in ends is refused, with none left open`, r.held && r.a.status === 200 && r.b.status === 401 && r.b.body.error === "session_revoked" && open_ === 0, { a: r.a.status, b: r.b.status, open: open_ });
    }
  } finally {
    await wipe().catch(e => console.error("fix286 clean-up:", e.message));
    await q("DROP FUNCTION IF EXISTS fix286_stop()"); await q("DROP FUNCTION IF EXISTS fix286_break()");
    await holder.end().catch(() => {});
  }
};
