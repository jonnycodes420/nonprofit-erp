// tests/lib/fix322Checks.js · FIX-322. WHO MAY SAY YES IS A SETTING, AND SEND CAN TURN CAMPAIGN EMAILS ON.
// Run by tests/fix135-admin-yes.test.js, whose own organization has the setting on for every check before these.
//   §30 off (how every organization starts): staff send and schedule, once each; the people who never may, still may not
//   §31 the setting: an admin's alone, sends nothing either way, and one that waited goes when somebody presses Send
//   §32 Campaign emails off: an admin reads who would get it and what else would go, reading changes nothing, and the
//       press sends that email only
//
// HOW IT GOES RED: on main §30 (staff are refused) and §32 (the count is 0). Planted, each seen red: mayYes without its
// portfolio line, or without NEVER (§30), and `turnsOn` for staff (§32).
"use strict";
const jwt = require("jsonwebtoken");

module.exports.server = async ({ ok, api, q, wait, MAIL, mk, post, put, act, row, due, goes, jobs, user, ORG, D, T, T2, ONE, run, tokens }) => {
  const { admin, staff, support, staffHere } = tokens;
  const setting = (tok, on) => api("POST", "/mail-types/campaign/approval", tok, { on });
  const first = async () => (await q("SELECT campaign_approval_first f FROM orgs WHERE id=$1", [ORG]))[0].f;
  const ends = async id => { for (let i = 0; i < 80 && !["sent", "failed"].includes((await row(id)).status); i++) await wait(50); await wait(60); };
  const gone = from => MAIL.slice(from).map(m => `${m.to.split("-")[0]}:${m.subject}`).sort().join();
  await q("UPDATE campaigns SET status='failed' WHERE org_id=$1 AND status IN ('scheduled','awaiting_approval')", [ORG]);

  console.log("\n§31 FIX-322: the setting");
  const [{ f: born }] = await q("INSERT INTO orgs (id,name) VALUES ($1,'born') RETURNING campaign_approval_first f", [`org_f322_${run}`]);
  await q("DELETE FROM orgs WHERE id=$1", [`org_f322_${run}`]);
  ok("§31 a new organization starts with approval off", born === false);
  const waiting = await post(staff, mk("waited", { segment: ONE })); await act(staff, waiting.id, "request-approval");
  const held = await act(staff, waiting.id, "send");
  ok("§31 on: staff can't send one that waits", held.status === 403 && (await row(waiting.id)).status === "awaiting_approval", held.body);
  for (const [who, tok] of [["staff", staff], ["an admin elsewhere who is staff here", staffHere], ["Steward support", support]]) {
    const r = await setting(tok, false); ok(`§31 ${who} can't change it`, r.status === 403 && (await first()) === true, r.body); }
  const from31 = MAIL.length, turned = await setting(admin, false);
  await jobs.processScheduledCampaigns(); await wait(60);
  ok("§31 an admin turns it off: nothing is sent, and what waited waits", turned.status === 200 && turned.body.campaignApprovalFirst === false && (await first()) === false
    && MAIL.length === from31 && (await row(waiting.id)).status === "awaiting_approval", turned.body && turned.body.error);
  const now = await act(staff, waiting.id, "send"); await ends(waiting.id);
  ok("§31 then staff press Send on it, and it goes, once", now.status === 200 && gone(from31) === "ada:waited", [now.body, gone(from31)]);

  console.log("\n§30 FIX-322: approval off");
  const viewer = await user("vera", "viewer"), coordinator = await user("cole", "volunteer_coordinator"), limited = await user("lim", "staff");
  await q("UPDATE users SET sees='assigned' WHERE id=$1", ["lim" + run]);
  { const from = MAIL.length, c = await post(staff, mk("by staff", { segment: ONE })), who = (await api("GET", `/campaigns/${c.id}/who`, staff)).body;
    const two = await Promise.all([act(staff, c.id, "send", { expect: who }), act(staff, c.id, "send", { expect: who })]); await ends(c.id);
    ok("§30 staff press Send twice: it goes once", two.map(r => r.status).sort().join() === "200,409" && gone(from) === "ada:by staff", [two.map(r => r.body), gone(from)]);
    let h; for (let i = 0; i < 30; i++) { h = (await api("GET", `/campaigns/${c.id}/history`, admin)).body.versions; if (h.some(v => v.what === "Sent")) break; await wait(100); }
    ok("§30 History says who sent it, by name", h.some(v => v.what === "Sent" && v.byName === "nat"), h); }
  const s = await post(staff, mk("staff schedule", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  await put(staff, s.id, mk("staff schedule", { segment: ONE, scheduledAt: T2, status: "scheduled" }));
  await goes("§30 staff schedule one, then change its time", s.id, "ada");
  const a = await post(admin, mk("an admin's", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  const taken = await api("PUT", `/campaigns/${a.id}`, staff, mk("an admin's", { segment: ONE, status: "draft" })), again = await put(staff, a.id, mk("an admin's", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  ok("§30 staff take one off the schedule and put it back", taken.status === 200 && again.status === "scheduled", [taken.body, again.status]);
  for (const [who, tok] of [["view-only", viewer], ["a volunteer coordinator", coordinator], ["staff who see only their own people", limited]]) {
    const d = await post(admin, mk(`for ${who}`, { segment: ONE })), from = MAIL.length, said = [];
    for (const [id, what] of [[d.id, "send"], [d.id, "approve"], [a.id, "unapprove"], [a.id, "send"]]) said.push((await act(tok, id, what)).status);
    said.push((await api("PUT", `/campaigns/${d.id}`, tok, mk(`for ${who}`, { segment: ONE, scheduledAt: T, status: "scheduled" }))).status);
    said.push((await api("DELETE", `/campaigns/${a.id}`, tok)).status);
    const made = await api("POST", "/campaigns", tok, mk(`by ${who}`, { segment: ONE, scheduledAt: T, status: "scheduled" }));
    await wait(100);
    ok(`§30 ${who} can't send, approve, schedule, unschedule or delete`, said.every(x => [403, 404].includes(x)) && [403, 404].includes(made.status) && MAIL.length === from
      && (await row(d.id)).status === "draft" && (await row(a.id)).status === "scheduled", [said, made.status]);
    // The one question behind all of them, asked alone: a door left open somewhere still gets a no.
    const { userId, orgId, role } = jwt.decode(tok);
    ok(`§30 and ${who} may never say yes`, (await require("../../server/outreach/campaignYes").mayYes({ user: { userId, orgId, role } })) === false);
  }

  console.log("\n§32 FIX-322: Send turns Campaign emails on");
  const type = () => q("SELECT is_on, audience FROM org_mail_types WHERE org_id=$1 AND type_key='campaign'", [ORG]);
  await api("POST", "/mail-types/campaign", admin, { on: false });
  await q("UPDATE org_mail_types SET audience='chosen' WHERE org_id=$1 AND type_key='campaign'", [ORG]);
  await q("UPDATE donors SET auto_email=true WHERE id=$1", [D("ada")]);
  const p = await post(admin, mk("pressed", { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] } })), was = JSON.stringify([await type(), await row(p.id)]);
  const seg = { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, campaignId: p.id };
  const w = (await api("GET", `/campaigns/${p.id}/who`, admin)).body, ws = (await api("GET", `/campaigns/${p.id}/who`, staff)).body, wu = (await api("GET", `/campaigns/${p.id}/who`, support)).body;
  const pre = (await api("POST", "/campaigns/segment-preview", admin, seg)).body, preS = (await api("POST", "/campaigns/segment-preview", staff, seg)).body;
  ok("§32 an admin reads who would get it, by the choice that was kept", w.count === 1 && w.turnsOn && w.turnsOn.audience === "chosen" && pre.audience.sendable === 0 && pre.ifOn.audience.sendable === 1, [w, pre.ifOn && pre.ifOn.audience.line]);
  ok("§32 and the other email that would then go, with its time", [w.turnsOn, pre.ifOn.turnsOn].every(x => x.others.length === 1 && x.others[0].name === "an admin's" && !!x.others[0].at), w.turnsOn);
  ok("§32 staff and Steward support are told nobody gets it yet", [ws, wu].every(x => x.count === 0 && !x.turnsOn) && !preS.ifOn && /ask an admin/i.test(JSON.stringify(preS.audience.turnOn)), [ws, wu, preS.audience.turnOn]);
  ok("§32 reading it changes nothing", JSON.stringify([await type(), await row(p.id)]) === was);
  const no = await api("POST", "/mail-types/campaign", staff, { on: true, audience: "everyone", confirm: true });
  ok("§32 staff can't turn them on", no.status === 403 && (await type())[0].is_on === false, no.body);
  const from = MAIL.length;
  await api("POST", "/mail-types/campaign", admin, { on: true, audience: w.turnsOn.audience, confirm: true, from: "send" });
  const sent = await act(admin, p.id, "send", { expect: w }); await ends(p.id);
  await jobs.processScheduledCampaigns(); await wait(60);
  ok("§32 the press sends that email, to who the box said, and nothing else", sent.status === 200 && gone(from) === "ada:pressed" && (await row(a.id)).status === "scheduled", [sent.body, gone(from)]);
  await setting(admin, true);
};
