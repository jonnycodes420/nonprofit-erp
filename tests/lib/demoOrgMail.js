// tests/lib/demoOrgMail.js · FIX-252. A demonstration organization sends nothing outside itself, and its screens say so.
// Run by tests/mail-suppression.test.js §9c on its demonstration organization, against its stand-in mailbox.
//
// What turns it red: the rule taken out of the gate, out of inviteMail.js (the sentence goes wrong), or out of portal.js.
const SAYS = "Nothing was sent: this is the demonstration organization. In a real organization, ";
const LINK_SAYS = SAYS + "a sign-in link would go to that address if it is on file.";
const REAL_LINK_SAYS = "If we have this address on file, a sign-in link is on its way.";

async function demoOrgMail({ ok, api, q, BASE, uniq, settle, state, sentTo, dmTok, dmOrg }) {
  const post = (path, body) => api("POST", path, null, body);
  const sends = async (org, email) => (await q("SELECT COUNT(*)::int n FROM invite_sends WHERE org_id=$1 AND email=$2", [org, email]))[0].n;
  const links = async (org, email) => (await q("SELECT COUNT(*)::int n FROM portal_magic_links WHERE org_id=$1 AND email=$2", [org, email]))[0].n;
  const last = email => state.captured.filter(m => [m.to].flat().includes(email)).pop() || {};
  const portalOn = async org => {
    await q("INSERT INTO portal_settings (org_id,enabled,display_name) VALUES ($1,true,'Willow Creek') ON CONFLICT (org_id) DO UPDATE SET enabled=true", [org]);
    return (await q("SELECT org_slug FROM orgs WHERE id=$1", [org]))[0].org_slug;
  };
  const setupInvite = async (org, name, email) => {
    const run = "sr_" + uniq(), id = "si_" + uniq();
    await q("INSERT INTO setup_runs (id,org_id,status,created_by) VALUES ($1,$2,'done','system:test')", [run, org]);
    await q("INSERT INTO setup_invites (id,org_id,run_id,name,email,role,status,created_by) VALUES ($1,$2,$3,$4,$5,'staff','prepared','system:test')", [id, org, run, name, email]);
    return id;
  };
  const setupLine = async (tok, id) => (((await api("GET", "/setup/current", tok)).body.run || {}).invites || []).find(i => i.id === id) || {};

  // ── an invitation, from each of its doors
  const out = `f252-out-${uniq()}@example.org`, kim = `f252-kim-${uniq()}@example.org`;
  const inv = await api("POST", "/auth/invite", dmTok, { email: out, role: "staff" });
  const again = await api("POST", `/org/invites/${inv.body.id}/resend`, dmTok, {});
  const sid = await setupInvite(dmOrg, "Kim", kim);
  const plan = await api("POST", `/setup/invites/${sid}/send`, dmTok, {});
  await settle();
  ok("§9c a demonstration organization sends nothing outside itself, and says so (1)", sentTo(out) === 0 && sentTo(kim) === 0, { out: sentTo(out), kim: sentTo(kim) });
  ok("§9c a demonstration organization sends nothing outside itself, and says so (2)", inv.status === 200 && /\/invite\//.test(inv.body.inviteLink || "") && inv.body.emailSent === false, inv.body);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (3)",
    inv.body.emailMessage === `${SAYS}an invitation would have gone to ${out}.` && again.body.message === inv.body.emailMessage && again.body.emailSent === false
    && plan.body.emailSent === false && plan.body.sentence === `${SAYS}an invitation would have gone to ${kim}.`, { inv: inv.body.emailMessage, again: again.body, plan: plan.body });
  const line = await setupLine(dmTok, sid);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (4)", line.sentence === plan.body.sentence && !line.sent_at, line);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (5)", await sends(dmOrg, out) === 0 && await sends(dmOrg, kim) === 0, null);

  // ── the donor page's link
  const slug = await portalOn(dmOrg), on = `f252-on-${uniq()}@example.org`, off = `f252-off-${uniq()}@example.org`;
  await api("POST", "/donors", dmTok, { name: "Pat On File", email: on });
  await api("POST", "/donors", dmTok, { name: "Out Sider", email: out });
  const joined = await post("/auth/invite/accept", { token: inv.body.inviteLink.split("/").pop(), name: "Out Sider", password: "loadtest1234" });
  const asks = [];
  for (const email of [on, off, out]) for (const returnTo of [undefined, `/give/${slug}?memberships`]) asks.push(await post(`/portal/${slug}/request-link`, { email, returnTo }));
  await settle(1200);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (6)",
    joined.status < 300 && [on, off, out].every(e => sentTo(e) === 0), { joined: joined.status, on: sentTo(on), off: sentTo(off), out: sentTo(out) });
  ok("§9c a demonstration organization sends nothing outside itself, and says so (7)",
    asks.every(a => a.status === 200 && a.body.message === LINK_SAYS && JSON.stringify(a.body) === JSON.stringify(asks[0].body)), asks.map(a => a.body));
  ok("§9c a demonstration organization sends nothing outside itself, and says so (8)", (await links(dmOrg, on)) + (await links(dmOrg, out)) === 0, null);

  // ── Steward's own address still gets both
  const us = `jonathan+f252${uniq()}@stewardapp.dev`;
  const ours = await api("POST", "/auth/invite", dmTok, { email: us, role: "staff" });
  await api("POST", "/donors", dmTok, { name: "Renee Example", email: us });
  const oursLink = await post(`/portal/${slug}/request-link`, { email: us });
  await settle(1200);
  ok("§9c Steward's own address still gets the invitation and the link", ours.body.emailSent === true && oursLink.body.message === REAL_LINK_SAYS && sentTo(us) === 2, { ours: ours.body, link: oursLink.body, n: sentTo(us) });

  // ── the gate holds by itself. It remembers an organization's Kind for five seconds, so for those seconds inviteMail.js, which
  // reads it fresh, lets this one through and only the gate still answers for a demonstration organization.
  await settle(5100);
  const prime = await api("POST", "/auth/invite", dmTok, { email: `jonathan+f252${uniq()}@stewardapp.dev`, role: "staff" });
  await q("UPDATE orgs SET org_kind='customer' WHERE id=$1", [dmOrg]);
  const late = `f252-late-${uniq()}@example.org`, byGate = await api("POST", "/auth/invite", dmTok, { email: late, role: "staff" });
  await q("UPDATE orgs SET org_kind='demo' WHERE id=$1", [dmOrg]);
  await settle(300);
  ok("§9c a demonstration organization sends nothing outside itself: the one gate holds by itself",
    prime.body.emailSent === true && byGate.status === 200 && byGate.body.emailSent === false && sentTo(late) === 0, { prime: prime.body, byGate: byGate.body, n: sentTo(late) });

  // ── the rule, for a kind of account mail added later
  const MP = require("../../server/mail/mailPolicy");
  const demo = { id: "x", org_kind: "demo" }, may = (kind, to) => MP.orgMailDecision(demo, "account", kind, to).send;
  ok("§9c a demonstration organization sends nothing outside itself, and says so (9)",
    !may("a_new_kind", "a@example.org") && !may("team_invite", undefined) && !may("team_invite", []) && may("password_reset", "a@example.org") && may("two_factor", "a@example.org"), null);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (10)",
    ["to", "cc", "bcc"].every(f => !may("team_invite", MP.recipientsOf({ to: us, [f]: [us, "a@example.org"] }))) && may("team_invite", MP.recipientsOf({ to: [us], cc: `Us <${us}>` })), null);
  ok("§9c a demonstration organization sends nothing outside itself, and says so (11)",
    [`${us}@example.org`, `${us},a@example.org`, `a@example.org,${us}`, `a@example.org, Us <${us}>`, `Us <${us}>, a@example.org`, `a@example.org <${us}`, "a@notstewardapp.dev"].every(a => !may("team_invite", a)), null);
  ok("§9c the Email panel, which asks for no one kind, still reads sign-in mail as on", MP.orgMailDecision(demo, "account").send === true, null);

  // ── a real organization with donor mail OFF: both go exactly as before
  // Its own organization, born with donor mail off: the gate remembers a switch for five seconds, so none is flipped here.
  const real = await post("/auth/register-org", { orgName: "Mail Off " + uniq(), userName: "Real Admin", email: `f252-admin-${uniq()}@test.local`, password: "loadtest1234" });
  const realTok = real.body.token, realOrg = real.body.org.id;
  const [sw] = await q("SELECT emails_enabled, org_kind FROM orgs WHERE id=$1", [realOrg]);
  try {
    const rslug = await portalOn(realOrg), who = `f252-real-${uniq()}@example.org`, lee = `f252-lee-${uniq()}@example.org`, max = `f252-max-${uniq()}@example.org`;
    const r = await api("POST", "/auth/invite", realTok, { email: who, role: "staff" });
    await settle(300);
    const m = last(who);
    ok("§9c in a real organization with donor mail off the invitation goes, from Steward, with no reply address",
      sw.emails_enabled === false && sw.org_kind !== "demo" && r.body.emailSent === true && /^Sent to /.test(r.body.emailMessage) && sentTo(who) === 1 && m.from === (process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev") && !m.reply_to && await sends(realOrg, who) === 1, { sw, r: r.body, from: m.from, reply: m.reply_to });
    await api("POST", "/donors", realTok, { name: "Lee Real", email: lee });
    const l = await post(`/portal/${rslug}/request-link`, { email: lee });
    await settle(1200);
    const lm = last(lee);
    ok("§9c …and so does the sign-in link, from the organization's name, with no reply address",
      l.body.message === REAL_LINK_SAYS && !("demo" in l.body) && sentTo(lee) === 1 && / <noreply@stewardapp\.dev>$/.test(lm.from || "") && !lm.reply_to, { l: l.body, from: lm.from, reply: lm.reply_to });
    // the mail service says no: the setup plan says the invitation wasn't emailed, until Resend emails it
    const rid = await setupInvite(realOrg, "Max", max);
    state.mode = "refuse";
    const no = await api("POST", `/setup/invites/${rid}/send`, realTok, {});
    state.mode = "ok";
    const made = "Invitation made for Max, but not emailed. Copy its link from Settings, Team.";
    const before = await setupLine(realTok, rid);
    ok("§9c a refused setup invitation says it was made but not emailed", no.body.emailSent === false && no.body.sentence === made && before.sentence === made && !before.sent_at, { no: no.body, before });
    const [{ invite_id }] = await q("SELECT invite_id FROM setup_invites WHERE id=$1", [rid]);
    await api("POST", `/org/invites/${invite_id}/resend`, realTok, {});
    ok("§9c …and says it was sent once Resend has emailed it", (await setupLine(realTok, rid)).sentence === "Invitation sent to Max." && sentTo(max) === 1, { n: sentTo(max) });

    // ── the donor page's own form, when the request failed: it says so, and says the same for an address on file and one that isn't
    const net = global.fetch;   // the form is pressed with a stand-in fetch, so the real one is kept here
    const press = require("./portalAsk").form(BASE), ghost = `f252-ghost-${uniq()}@example.org`, BUTTON = "Email me a sign-in link";
    const go = (to, headers = {}) => (url, opts) => net(`${BASE}/portal/${to}/request-link`, { ...opts, headers: { ...opts.headers, ...headers } });
    const both = async how => {
      const out = [];
      for (const email of [lee, ghost]) {
        let got = null;
        const shows = await press(email, async (url, opts) => { const r = await how(email)(url, opts); got = [r.status, await r.clone().text()]; return r; });
        out.push({ got, says: shows.says, asksAgain: shows.form && shows.email === email && shows.button === BUTTON && !shows.off });
      }
      return out;
    };
    const failed = ([a, b], status, says) => (a.got ? a.got[0] : 0) === status && a.says === says && a.asksAgain && JSON.stringify(a) === JSON.stringify(b);
    const limits = email => ({ "x-test-enforce-limits": "1", "x-test-limit-bucket": "f252-" + email });
    for (const email of [lee, ghost]) for (let i = 0; i < 6; i++) await go(rslug, limits(email))("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
    const busy = await both(email => go(rslug, limits(email)));
    ok("§9c the donor page says to wait after too many tries, whoever asks", failed(busy, 429, "Too many tries from here. Wait 15 minutes, then ask again."), busy);
    const give = require("./portalAsk").form(BASE, require("./portalAsk").GIVE), gave = [];
    for (const email of [lee, ghost]) gave.push(await give(email, go(rslug, limits(email))));
    ok("§9c …and so does the giving page's own sign-in", gave.every(g => g.says === "Too many tries from here. Wait 15 minutes, then ask again." && g.form && g.button === "Send link" && !g.off), gave);
    const broken = await both(() => go(rslug + "%00"));   // a page address the database refuses: a real 500, before any address is looked up
    ok("§9c …says a server error did not go through, whoever asks", failed(broken, 500, "That did not go through. Please try again in a minute."), broken);
    const lost = await both(() => async () => { throw new TypeError("Failed to fetch"); });
    ok("§9c …and a lost connection, with the button on again", failed(lost, 0, "That did not go through. Please try again in a minute."), lost);
    await q("UPDATE portal_settings SET enabled=false WHERE org_id=$1", [realOrg]);
    const shut = await both(() => go(rslug));
    await q("UPDATE portal_settings SET enabled=true WHERE org_id=$1", [realOrg]);
    ok("§9c …and a donor page that is switched off", failed(shut, 404, "This organization's donor page is switched off. Please contact them directly."), shut);
    // The email itself failing comes after the lookup, so the page must not say so. It is counted with the other failed account mail.
    await settle(1200);
    const waiting = async email => (await q("SELECT COUNT(*)::int n FROM notification_failures WHERE recipient_email=$1 AND event_key LIKE 'magic_link:%'", [email]))[0].n;
    const had = await waiting(lee);
    state.mode = "fail";
    const quiet = await both(() => go(rslug));
    await settle(1500);
    state.mode = "ok";
    ok("§9c …but not that the email itself failed, which would tell a stranger who is on file; that is counted on Steward's side",
      quiet[0].got[0] === 200 && /^If we have this address on file, a sign-in link is on its way/.test(quiet[0].says) && JSON.stringify(quiet[0]) === JSON.stringify(quiet[1])
      && await waiting(lee) === had + 1 && await waiting(ghost) === 0, { quiet, had, now: await waiting(lee) });
    await q("DELETE FROM notification_failures WHERE recipient_email=$1", [lee]);
  } finally { state.mode = "ok"; }

  // ── what the two setup screens say (StepsTeam.jsx, WelcomePage.jsx)
  const W = await import("../../shared/inviteWords.js").catch(() => null);
  const sent = email => ({ email, emailSent: true }), not = (email, emailReason = "provider_error") => ({ email, emailSent: false, emailReason });
  ok("§9c the setup screens count only what was emailed, and say what wasn't", !!W
    && W.invitesSentence([sent("a@x.org"), sent("b@x.org")]) === "Sent 2 invitations."
    && W.invitesSentence([sent("a@x.org"), not("b@x.org")]) === "Sent 1 invitation. 1 invitation was made but not emailed. Copy its link from Settings, Team."
    && W.invitesSentence([not("a@x.org"), not("b@x.org")]) === "2 invitations were made but not emailed. Copy their links from Settings, Team."
    && W.invitesSentence([not("a@x.org", "demo_org")]) === `${SAYS}an invitation would have gone to a@x.org.`
    && W.invitesSentence([not("a@x.org", "demo_org"), not("b@x.org", "demo_org")]) === `${SAYS}invitations would have gone to a@x.org and b@x.org.`, W && Object.keys(W));
}
module.exports = { demoOrgMail };
