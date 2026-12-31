// server/give/reconnectNote.js · SENDS-2. ONE RECONNECT-YOUR-GIFT NOTE, AND ITS SEND PLAN.
//
// BUILD-77's reconnect note goes to an imported sustainer whose card could not
// move with them. Recurring giving's "Send" picked several people and the route
// looped, minting a staff confirm per person. Now one person is one press
// (POST /recurring/unlinked/send-reconnect, routes/give.js), and more than one
// is a send plan (kind "reconnect", server/mail/sendPlan.js): every name first.
// Moved out of routes/give.js (over 1,500 lines) with the words unchanged.
//
// FIX-159 item 4: the note asks for a new commitment, so every mark stops it (do not ask, do not contact,
// unsubscribed): when the list is made, when it is sent, and inside sendOne, which every send passes.
const SEND_PLAN = require("../mail/sendPlan"); const ASK = require("../shared/askRule");

function mount(deps) {
  const { query, run, actor, newId, escapeHtml, publicAppUrl, signReconnectToken,
    brandEmailHeaderHtml, donorFromAddress, sendDonorLifecycleEmail, donorFacingOrgName, dunningOwner } = deps;
  // The single press and a committed send plan (kind "reconnect") both send through sendOne.
  const WHO = `SELECT id, name, email, imported_sustainer_amount::float AS amount, imported_sustainer_last_gift AS last_gift
         FROM donors WHERE org_id=? AND deleted_at IS NULL AND imported_sustainer IS TRUE AND id = ANY(?)`;
  async function orgOf(orgId) {
    const [org] = await query("SELECT id, name, org_slug FROM orgs WHERE id=?", [orgId]);
    return { org, dfName: await donorFacingOrgName(orgId, org.name).catch(() => org.name) };
  }
  // { ok } or { ok: false, refused }: refused is askRule's answer, { reason, sentence, why }.
  async function sendOne(req, org, dfName, d) {
    const orgId = org.id;
    const refused = await ASK.askRefusal(query, orgId, "reconnect", d);
    if (refused) return { ok: false, refused };
    const freq = "monthly";
    const token = signReconnectToken(d.id, orgId);
    const params = new URLSearchParams({ reconnect: token, frequency: freq });
    if (d.amount != null) params.set("amount", Number(d.amount).toFixed(2));
    const link = `${publicAppUrl()}/give/${org.org_slug}?${params.toString()}`;
    const amtStr = d.amount != null ? "$" + Number(d.amount).toLocaleString("en-US", { maximumFractionDigits: 0 }) + "/month" : "your monthly gift";
    const html = await brandEmailHeaderHtml(orgId)
      + `<p>${escapeHtml((await import("../../shared/greeting.js")).greetingLine(d, { word: "Hi" }))}</p>
         <p>Thank you for being a faithful monthly supporter of <strong>${escapeHtml(dfName)}</strong>. We've moved to a new giving system, and because card details can't transfer between systems, we need you to reconnect your ${escapeHtml(amtStr)} gift.</p>
         <p>It takes about a minute, your amount is already filled in:</p>
         <p><a href="${link}" style="display:inline-block;background:#c9a84c;color:#0f1a12;text-decoration:none;font-weight:700;padding:11px 22px;border-radius:8px">Reconnect my monthly gift</a></p>
         <p style="color:#6b6560;font-size:13px">If you'd rather not continue your monthly gift, no action is needed, and thank you for everything you've already given.</p>`;
    const from = await donorFromAddress(orgId).catch(() => undefined);
    // SEND-GATE-2: she pressed Send for this person; SENDS-2: for more than one, on the list she was shown.
    const confirm = await require("../mail/sendGate").recordStaffConfirm({ orgId, to: d.email, what: "Reconnect-your-gift note", by: actor(req), about: `reconnect:${d.id}` });
    const told = {}, ok = await sendDonorLifecycleEmail("reconnect", d.email, `Reconnect your monthly gift to ${dfName}`, html, from, orgId, confirm, told, d.id).finally(() => require("../core/oneSend").letGo(confirm));
    if (ok) {
      await run(
        `INSERT INTO reconnect_sends (id, org_id, donor_id, historical_amount, historical_interval, sent_by)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT (org_id, donor_id) DO UPDATE SET sent_at=NOW(), historical_amount=EXCLUDED.historical_amount, sent_by=EXCLUDED.sent_by`,
        [newId("rcs"), orgId, d.id, d.amount, "month", actor(req).id]
      );
    }
    return { ok: !!ok, unsure: !ok && require("../core/whyNotSent").mayHaveGone(told.error) };   // FIX-190: it may have gone
  }
  SEND_PLAN.register("reconnect", {
    admin: true,
    noun: () => ["reconnect link", "reconnect links"],
    async build(req, ids) {
      const own = await dunningOwner(req.user.orgId);
      const rows = await query(WHO, [req.user.orgId, ids]);
      const marked = await ASK.askRefusals(query, req.user.orgId, "reconnect", rows);
      const items = [], refused = [];
      for (const d of rows) {
        const who = { ref: d.id, name: d.name, email: d.email || null };
        if (own.engine === "provider") refused.push({ ...who, why: own.sentence });
        else if (!d.email) refused.push({ ...who, why: "There is no email address on this record." });
        else if (marked.has(d.id)) refused.push({ ...who, why: marked.get(d.id).why });
        else items.push({ ...who, donorId: d.id, subject: "Reconnect your monthly gift", fp: SEND_PLAN.fingerprint(d.email, d.amount) });
      }
      return { items, refused };
    },
    async changed(req, items) {
      const own = await dunningOwner(req.user.orgId);
      const by = new Map((await query(WHO, [req.user.orgId, items.map(i => i.ref)])).map(d => [d.id, d]));
      const marked = await ASK.askRefusals(query, req.user.orgId, "reconnect", [...by.values()]);
      const out = new Map();
      for (const i of items) {
        const d = by.get(i.ref);
        if (own.engine === "provider") out.set(i.ref, own.sentence);
        else if (!d || !d.email) out.set(i.ref, "they are no longer an imported sustainer with an address.");
        else if (SEND_PLAN.fingerprint(d.email, d.amount) !== i.fp) out.set(i.ref, "their address or amount changed after you looked.");
        else if (marked.has(i.ref)) out.set(i.ref, marked.get(i.ref).why.replace(/\.$/, ""));
      }
      return out;
    },
    async send(req, item) {
      const [d] = await query(WHO, [req.user.orgId, [item.ref]]);
      if (!d || !d.email) return { ok: false, error: "No address on file." };
      const { org, dfName } = await orgOf(req.user.orgId);
      const r = await sendOne(req, org, dfName, d);
      return r.ok ? { ok: true } : { ok: false, error: r.refused ? r.refused.why.replace(/\.$/, "") : r.unsure ? "The email service didn't confirm it, so it may have gone. Ask them before you send it again." : "The email provider did not accept it." };
    },
  });
  return { WHO, orgOf, sendOne };
}

module.exports = { mount };
