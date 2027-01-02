// scripts/ops/stagingWalkPeople.js · FIX-171. THE PEOPLE THE STAGING WALK CHECKS AS, MADE BY THE WALK ITSELF.
//
// Staging was meant to have a staff person since GATE-1, but making one waited for a second password nobody ever set, so
// the walk's role checks were skipped for weeks. Now the walk (scripts/ci/staging-walk.js, after every merge) and the seed
// (staging-seed.js, on a rebuild) both call this, signed in as an admin of the walk organization:
//   ensurePerson       one person with one role: STAFF ("Walk Officer") or COORDINATOR ("Walk Coordinator")
//   practiceVolunteer  one volunteer who also gives, so there is an amount a coordinator must not be shown
//   secondSeats        a second organization to switch to: the coordinator as coordinator, walker@ as staff (for the fleet)
//   longIdle           the walk organization signs an idle person out after 8 hours, not 1
//
// It goes through the app's own doors, as an admin would: an invitation, accepted. No SQL and no route of its own.
// Each function looks first and writes only what is missing or changed, so a second run writes nothing.
//
// IT REFUSES ANYWHERE BUT STAGING (`refusal`): before any write, /health must say env "staging", and the account it was
// given must be an admin, at home in the organization it is signed in to, with an address on DOMAIN. So it can't touch
// production, a customer, or the demo through the walker's look-only seat there.
//
// NOTHING SECRET IS SAID. The password, an invitation's link, its token and a session's token are in no sentence it
// returns: a failed step gives the status and the error's name (`said`), never the answer itself.
//
// A module, not a command: it writes only through the `api(method, path, token, body) → { status, body }` it is handed.
"use strict";

const DOMAIN = "@walk.staging.invalid";
const STAFF = { stem: "officer", role: "staff", name: "Walk Officer", what: "staff person" };
const COORDINATOR = { stem: "coordinator", role: "volunteer_coordinator", name: "Walk Coordinator", what: "volunteer coordinator" };
const SECOND = { org: "org_stagefixtures", email: "fixtures" + DOMAIN };   // made by the seed, with its own admin. Never the demo.
const WALKER = "walker" + DOMAIN;
const IDLE_MINUTES = 480;

// A removed account can't be invited again (Steward says 409, on purpose), so each person has eight spare addresses. Not many
// more: one that can't sign in costs a sign-in on every walk, and Steward allows 20 per 15 minutes from one place.
const addressesOf = who => ["", 2, 3, 4, 5, 6, 7, 8, 9].map(n => who.stem + (n && `-${n}`) + DOMAIN);
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// "409 already_user": the status, and the error only when it is a name. A sentence could hold anything, so it is left out.
const said = r => `${(r && r.status) || "no answer"}${r && r.body && /^[a-z][a-z0-9_]{0,39}$/.test(String(r.body.error || "")) ? ` ${r.body.error}` : ""}`;
const fail = why => ({ ok: false, why });
// A request that got no answer throws; its message can quote the request, so only its name is said.
const guarded = fn => async args => { try { return await fn(args); } catch (e) { return fail(`Steward didn't answer (${(e && e.name) || "Error"})`); } };

// Why this account may not write here, or null. `only` holds an account to one organization.
async function refusal({ api, token, only = null }) {
  const h = await api("GET", "/health");
  if (!h.body || h.body.env !== "staging") return "this server doesn't say it is staging, so nothing was written";
  const me = await api("GET", "/me", token), u = me.status === 200 && me.body && me.body.user;
  if (!u) return `the account it was given isn't signed in (${said(me)}), so nothing was written`;
  if (!String(u.email || "").toLowerCase().endsWith(DOMAIN)) return "the account it was given isn't one of the walk's own, so nothing was written";
  const o = await api("GET", "/me/orgs", token), list = (o.body && o.body.orgs) || [];
  const here = list.find(x => x.id === o.body.current);
  if (!here || here.home !== true || here.role !== "admin") return "the account it was given isn't an admin in its own organization, so nothing was written";
  if (only && here.id !== only) return "the account it was given belongs to another organization, so nothing was written";
  return null;
}

async function signIn(api, email, password) {
  const r = await api("POST", "/auth/login", null, { email, password });
  const b = r.body || {};
  // A session that only opens the two-step setup is not a sign-in.
  if (r.status === 200 && b.token && b.user && !b.mfaSetupRequired) return { token: b.token, user: b.user, org: b.org };
  // Told to wait, or no real answer: that says nothing about this account, so its address is not given up.
  return { refused: b.mfaSetupRequired ? "it must set up two-step sign-in" : said(r), wait: r.status === 429 || r.status >= 500 };
}

// Invites `email` as `role` and hands the invitation's token to `accept`. An invitation left open by a run that stopped is
// withdrawn first, and one that isn't accepted is withdrawn after, so none is ever left lying about.
async function invite({ api, token, email, role, accept }) {
  const open = await api("GET", "/org/invites", token);
  if (open.status !== 200 || !open.body) return fail(`the open invitations couldn't be read (${said(open)})`);
  const withdraw = id => api("DELETE", `/org/invites/${encodeURIComponent(id)}`, token);
  for (const i of (open.body.invites || []).filter(x => same(x.email, email))) {
    const w = await withdraw(i.id);
    if (w.status !== 200) return fail(`an open invitation couldn't be withdrawn (${said(w)})`);
  }
  const r = await api("POST", "/auth/invite", token, { email, role });
  if (r.status !== 200 || !r.body || !r.body.inviteLink) return { ...fail(`the invitation was refused (${said(r)})`), taken: r.status === 409 };
  let a = null;
  try { a = await accept(String(r.body.inviteLink).split("/").pop()); }
  finally { if (!a || a.status !== 201) await withdraw(r.body.id).catch(() => {}); }
  // 401 sign_in_first: the address has an account in another organization, so it isn't ours to use either.
  return a.status === 201 ? { ok: true, body: a.body } : { ...fail(`the invitation wasn't accepted (${said(a)})`), taken: a.status === 401 || a.status === 409 };
}

const teamOf = async (api, token) => { const r = await api("GET", "/org/team", token); return { r, team: r.status === 200 && Array.isArray(r.body) ? r.body : null }; };

// Back to how an invitation leaves them, when a tester changed it: no Major Gifts, sees everyone, exports and scores as usual.
async function mend(api, token, m) {
  const id = encodeURIComponent(m.id);
  if (m.can_major_gifts) { const r = await api("PUT", `/org/users/${id}/major-gifts`, token, { on: false }); if (r.status !== 200) return `Major Gifts couldn't be switched back off (${said(r)})`; }
  if (m.sees !== "everyone" || m.can_export === false || m.can_wealth === false) {
    const r = await api("PUT", `/org/users/${id}/access`, token, { sees: "everyone" });
    if (r.status !== 200) return `who they see couldn't be put back (${said(r)})`;
  }
  return null;
}

// { ok, made, email, token, user, org, sentence } or { ok: false, why }. `who` is STAFF or COORDINATOR.
const ensurePerson = guarded(async ({ api, token, password, who }) => {
  const no = await refusal({ api, token });
  if (no) return fail(no);
  const { r, team } = await teamOf(api, token);
  if (!team) return fail(`the team couldn't be read (${said(r)})`);
  // Every address is looked for before any is invited, so a removed first one isn't asked for again on every merge, and
  // nobody is signed in who isn't there.
  const on = new Map(addressesOf(who).map(e => [e, team.find(m => same(m.email, e))]));
  const tried = [];
  for (const [email, m] of on) {
    if (!m) continue;
    if (m.role !== who.role || m.member) { tried.push(`${email} is ${m.role} now`); continue; }
    const s = await signIn(api, email, password);
    if (s.wait) return fail(`${email} couldn't sign in just now (${s.refused})`);
    if (!s.token) { tried.push(`${email} can't sign in (${s.refused})`); continue; }
    const why = await mend(api, token, m);
    return why ? fail(why) : { ok: true, made: false, email, token: s.token, user: s.user, org: s.org, sentence: `the ${who.what} is ${email}.` };
  }
  for (const [email, m] of on) {
    if (m) continue;
    const i = await invite({ api, token, email, role: who.role, accept: t => api("POST", "/auth/invite/accept", null, { token: t, name: who.name, password }) });
    if (i.ok) return { ok: true, made: true, email, token: i.body.token, user: i.body.user, org: i.body.org, sentence: `the ${who.what} is ${email}, just made.` };
    if (!i.taken) return fail(`${email}: ${i.why}`);
    tried.push(`${email} can't be used again`);
  }
  // The cure first: the commit's line keeps 140 characters, and only a rebuild gives the addresses back.
  return fail(`all ${on.size} addresses are used up. Run a full staging rebuild. (${tried.join("; ")})`);
});

// Somebody on the volunteer list who has given and has hours. { ok, id, made, sentence }
const practiceVolunteer = guarded(async ({ api, token }) => {
  const no = await refusal({ api, token });
  if (no) return fail(no);
  const roster = async () => { const r = await api("GET", "/volunteer-hub/roster", token); return { r, people: (r.body && r.body.people) || null }; };
  const gives = p => Number(p.lifetimeGiving) > 0, fits = p => gives(p) && Number(p.hundredths) > 0;
  const first = await roster();
  if (!first.people) return fail(`the volunteer list couldn't be read (${said(first.r)})`);
  const there = first.people.find(fits);
  if (there) return { ok: true, made: false, id: there.id, sentence: "somebody on the volunteer list also gives." };
  const list = await api("GET", "/donors?limit=100", token);
  const rows = Array.isArray(list.body) ? list.body : (list.body && (list.body.donors || list.body.rows)) || [];
  const byName = rows.filter(d => Number(d.total_giving) > 0).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const already = new Set(first.people.filter(gives).map(p => p.id));
  let last = `nobody has given (${said(list)})`;
  // The key names the person: one key for everybody would answer "already logged" for good once the first left the list.
  for (const d of [...byName.filter(x => already.has(x.id)), ...byName.filter(x => !already.has(x.id))].slice(0, 5)) {
    const s = await api("POST", `/donors/${encodeURIComponent(d.id)}/volunteer-hours`, token, { date: "2026-11-14", hours: 3, role: "Trail day", entryKey: `practice-${d.id}`.slice(0, 64) });
    last = said(s);
    if (s.status !== 200 && s.status !== 201) continue;   // the same shift is on file already: the next person
    const now = await roster();
    if (now.people && now.people.some(p => p.id === d.id && fits(p))) return { ok: true, made: true, id: d.id, sentence: "a 3 hour shift is logged for somebody who also gives." };
  }
  return fail(`no volunteer who also gives could be made (last answer: ${last})`);
});

// One seat in the second organization, for somebody at home in the walk organization. `admin()` signs that organization's
// admin in, and is asked only when a seat has to change. { ok, state: "in place" | "made" } or { ok: false, why, waits }
async function seat({ api, person, role, second, admin }) {
  const mine = await api("GET", "/me/orgs", person.token);
  if (mine.status !== 200 || !mine.body) return fail(`their organizations couldn't be read (${said(mine)})`);
  const has = (mine.body.orgs || []).find(o => o.id === second.org);
  if (has && has.role === role) return { ok: true, state: "in place" };
  if (role === COORDINATOR.role) {
    // A coordinator can't join or switch until FIX-172 lets them. Asked without writing: a switch to where they already are.
    const p = await api("POST", "/auth/switch-org", person.token, { orgId: mine.body.current });
    if (p.status === 403) return { ...fail("the coordinator's second seat waits for FIX-172"), waits: true };
    if (p.status !== 400) return fail(`whether a coordinator can switch couldn't be read (${said(p)})`);
  }
  const a = await admin();
  if (a.why) return fail(a.why);
  if (has) {   // the wrong role: this ends the seat, never the account, which is at home elsewhere
    if (has.home) return fail("that account is at home in the second organization");
    const gone = await api("DELETE", `/users/${encodeURIComponent(person.user.id)}`, a.token);
    if (gone.status !== 200) return fail(`the old seat couldn't be ended (${said(gone)})`);
  }
  const i = await invite({ api, token: a.token, email: person.email, role, accept: t => api("POST", "/auth/invite/accept", person.token, { token: t }) });
  return i.ok ? { ok: true, state: "made" } : i;
}

// Both seats. Only the fleet needs them, so nothing here may fail a walk: { lines, trouble } where each `trouble` is
// { name, why } for the caller to say as a skip.
async function secondSeats({ api, password, coordinator, second = SECOND, walker = WALKER }) {
  let known = null;
  const admin = async () => {
    if (known) return known;
    const s = await signIn(api, second.email, password);
    if (!s.token) return (known = { why: `the second organization's admin couldn't sign in (${s.refused})` });
    const no = await refusal({ api, token: s.token, only: second.org });
    return (known = no ? { why: no } : s);
  };
  const lines = [], trouble = [];
  const one = async (name, role, find) => {
    const out = await guarded(async () => {
      const h = await api("GET", "/health");
      if (!h.body || h.body.env !== "staging") return fail("this server doesn't say it is staging, so nothing was written");
      const person = await find();
      if (!person.token) return fail(`they couldn't sign in (${person.refused || person.why})`);
      if (!String(person.email || "").toLowerCase().endsWith(DOMAIN)) return fail("that account isn't one of the walk's own");
      return seat({ api, person, role, second, admin });
    })();
    if (out.ok) lines.push(`${name} is ${out.state}.`); else trouble.push({ name, why: out.why, waits: !!out.waits });
  };
  await one("the coordinator's second seat", COORDINATOR.role, async () => coordinator || { refused: "there is no coordinator" });
  await one("the walker's second seat", STAFF.role, async () => ({ email: walker, ...(await signIn(api, walker, password)) }));
  return { lines, trouble };
}

// The Walk Account kept signing out after an hour, and only a person can type its password. Nothing else is sent.
const longIdle = guarded(async ({ api, token }) => {
  const no = await refusal({ api, token });
  if (no) return fail(no);
  const now = await api("GET", "/me/mfa", token);
  if (now.status !== 200 || !now.body) return fail(`the idle time couldn't be read (${said(now)})`);
  if (Number(now.body.idleMinutes) === IDLE_MINUTES) return { ok: true, made: false, sentence: "idle sign-out is 8 hours." };
  const r = await api("PUT", "/org/security", token, { idleMinutes: IDLE_MINUTES });
  return r.status === 200 ? { ok: true, made: true, sentence: "idle sign-out is now 8 hours." } : fail(`idle sign-out wasn't changed (${said(r)})`);
});

module.exports = { DOMAIN, STAFF, COORDINATOR, SECOND, WALKER, addressesOf, said, refusal, guarded, ensurePerson, practiceVolunteer, secondSeats, longIdle };
