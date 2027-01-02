// server/outreach/made.js · COMMS-4. THE EMAILS A NONPROFIT HAS MADE, AND WHAT IS SENDING.
//
//   GET /communications/made        Everything you've made: the email cards (the pages are Money's, GET
//                                   /public-pages), and the next scheduled campaign for the decision line
//   GET /communications/sending     Sending's banner and "Sent for you, every time"
//   GET /communications/picture/:of/:id   the email itself, drawn by the one renderer, for its card.
//                                   of = template | campaign. Reading only: nothing is saved.
//
// Nothing here sends, and nothing here turns anything on. Whether an automatic email goes is the send
// gate's own state, read from GET /mail-types (routes/mailTypes.js typesFor) and never worked out twice;
// the switch on a card is the one switch, POST /mail-types/:key.
"use strict";
const express = require("express");
const { query } = require("../../db");
const { THANKS_FOR } = require("./pageThankYou");
const PEOPLE = require("./campaignPeople");   // FIX-181

const routers = { r1: express.Router() };

// The automatic emails that are an email she made or turned on, and the chips each sits under.
// Campaign emails and journey steps are switches over many emails, not one email, so they are not cards.
const AUTO_KINDS = { gift_receipt: ["receipts", "thanks"], year_end: ["receipts", "thanks"], recovered_thankyou: ["thanks"], event_ticket: ["events"] };
const NOT_ONE_EMAIL = ["campaign", "journey_steps"];
// What "Sent for you" always lists, on or off, so each can be asked for; the rest show once they are on.
const ALWAYS_LISTED = Object.keys(AUTO_KINDS);

let CK = null, LIB = null;
const campaignKind = async () => CK || (CK = await import("../../shared/campaignKind.js"));
const library = async () => LIB || (LIB = await import("../../shared/emailTemplateLibrary.js"));

// An automatic email's state is the gate's: on here and email on for the org is Live; on here while the
// org's email is off is Not open yet; off is a draft nobody has turned on.
function autoState(t, mailOn) {
  return !t.on ? "draft" : mailOn ? "live" : "waiting";
}

// An audience with no kind named is everyone, as the send reads it.
const segOf = c => { let s; try { s = typeof c.segment === "string" ? JSON.parse(c.segment || "{}") : c.segment; } catch { s = null; } return s && s.mode ? s : { ...(s || {}), mode: "all" }; };

// draft · scheduled · sent · waiting, for one campaign, from the one status table.
function campaignState(K, c) {
  const s = String(c.status || "").toLowerCase();
  if (c.stopped) return { state: "scheduled", words: "Stopped" };   // FIX-201: partway, until somebody sends the rest or ends it
  if (s === "scheduled" || s === "sending") return { state: "scheduled", words: K.statusWord(s) };
  if ((s === "sent" || c.sent_at) && K.reachedAnyone(c)) return { state: "sent", words: "Sent" };
  if (s === "failed" || K.wentOutToNobody(c)) return { state: "draft", words: "Not sent" };
  return { state: "draft", words: K.statusWord(s) };
}

async function emailCampaigns(orgId) {
  const K = await campaignKind();
  const rows = await query(
    `SELECT id, name, subject, body, status, segment, scheduled_at, sent_at, recipient_count, open_count, goal_amount, email_blocks, template_id, created_at
       FROM campaigns WHERE org_id = ? ORDER BY COALESCE(sent_at, scheduled_at, created_at) DESC, id`, [orgId]);
  const ways = await require("./campaignSend").wayOf(rows);
  return K.splitCampaigns(rows.map(c => ({ ...c, stopped: !!(ways.get(c.id) || {}).stopped }))).emails;
}

// Which chip a saved email sits under: its starter's section, or an appeal.
async function kindsOfTemplate(r) {
  const P = require("./pageThankYou");
  const key = String(r.starter_key || "");
  const L = await library(), person = L.personKindOf(key);
  const sec = person ? P.PERSON_SECTION[person] : P.STARTER_SECTION[key];
  return [sec || "appeals"];
}

// Where the first link in an email points, when it is one of this org's own pages (/give/<org>/<page>).
function givePath(blocks, body) {
  const m = JSON.stringify(blocks || "").match(/\/(?:give|e|volunteer-page|membership-page)\/[^"'\\\s?#]+(?:\/[^"'\\\s?#]+)?/) || String(body || "").match(/\/give\/[^"'\s?#<]+/);
  return m ? m[0] : null;
}

// EVERY EMAIL CARD, for the screen and for "on N pages and emails" (server/org/brandUses.js): one list.
async function emailsMade(orgId, { typesFor }) {
  const K = await campaignKind();
  const [types, saved, campaigns, mail, pages] = await Promise.all([
    typesFor(orgId),
    query(`SELECT id, name, starter_key, updated_at FROM email_templates WHERE org_id = ? AND archived_at IS NULL ORDER BY updated_at DESC, id`, [orgId]),
    emailCampaigns(orgId),
    require("./sendsOff").master(orgId).then(m => !!m.on).catch(() => false),
    require("./pageThankYou").pageThankYou(orgId),
  ]);
  const out = [];
  for (const t of types) {
    if (NOT_ONE_EMAIL.includes(t.key) || !(AUTO_KINDS[t.key] || t.on)) continue;
    const state = autoState(t, mail);
    out.push({ id: `auto:${t.key}`, medium: "email", source: "auto", typeKey: t.key, kinds: AUTO_KINDS[t.key] || [], title: t.name, status: state,
      line: state === "live" ? t.sentence : state === "waiting" ? "Turned on here. It starts when email is on for your organization." : "Off. It goes only once you turn it on.",
      rank: t.key === "year_end" ? 3 : 2 });
  }
  const inUse = new Set(Object.values(pages).map(p => p.templateId).filter(Boolean));
  for (const r of saved) {
    const kinds = await kindsOfTemplate(r), live = inUse.has(r.id);
    out.push({ id: `template:${r.id}`, medium: "email", source: "template", templateId: r.id, kinds, title: r.name, status: live ? "live" : "draft",
      line: live ? "In use. You send each one yourself." : "Saved. It goes nowhere until you send it.", savedAt: live ? null : r.updated_at, rank: 1 });
  }
  // With no thank-you of her own yet, the one Steward starts her with, as a draft.
  if (!pages.giving || !pages.giving.on) {
    const L = await library(), key = THANKS_FOR.giving[0];
    const name = (await require("./pageThankYou").emailStarterEntries()).find(e => e.starterKey === key);
    if (L.personKindOf(key)) out.push({ id: `starter:${key}`, medium: "email", source: "starter", starterKey: key, kinds: ["thanks"], title: (name && name.name) || "Thank-you email", status: "draft",
      line: "Steward's starting words. Open it and make it yours.", rank: 1 });
  }
  for (const c of campaigns) {
    const s = campaignState(K, c), when = c.sent_at || c.scheduled_at;
    out.push({ id: `campaign:${c.id}`, medium: "email", source: "campaign", campaignId: c.id, kinds: ["appeals"], title: c.name || c.subject || "Untitled email", status: s.state, words: s.words,
      segment: segOf(c), when: when || null,
      rank: 4 });
  }
  return out;
}

// One number: the figure source's own value, so the card and the rows it opens are one computation.
// A source that can't be read for this email (an old audience kind) is no number, never a broken screen.
async function figure(orgId, source) {
  const F = require("../figures"), v = await F.figureValue(orgId, source).catch(e => { if (e instanceof F.FigureParamError) return null; throw e; });
  return v && { value: Number(v.value) || 0, source };
}
// The numbers on the cards. Not read for "on N pages and emails", which needs only the list.
async function decorate(orgId, emails) {
  const ids = emails.filter(e => e.source === "campaign" && e.status === "sent").map(e => e.campaignId);
  const opens = new Map((ids.length ? await query(`SELECT campaign_id, opened FROM (${require("../../shared/numbers/campaignOpens").OPENS_SQL}) o`, [orgId, ids]) : []).map(r => [r.campaign_id, Number(r.opened)]));
  for (let i = 0; i < emails.length; i += 6) {
    await Promise.all(emails.slice(i, i + 6).map(async e => {
      if (e.source === "auto" && e.status === "live") e.sent = await figure(orgId, { key: "auto-mail-sent", params: { type: e.typeKey } });
      if (e.source === "campaign" && e.status === "sent") {
        e.people = await figure(orgId, { key: "emails-sent", params: { campaign: e.campaignId } });
        e.openRate = e.people && e.people.value ? Math.round(((opens.get(e.campaignId) || 0) / e.people.value) * 100) : null;
      }
      if (e.source === "campaign" && e.status === "scheduled") e.people = await figure(orgId, { key: "campaign-audience", params: { campaign: e.campaignId, part: "reach" } });
    }));
  }
}

function mount(ctx) {
  const { requireAuth, wrap } = ctx;
  const app = routers.r1;
  const typesFor = orgId => require("../../routes/mailTypes").typesFor(orgId);

  app.get("/communications/made", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const emails = await emailsMade(orgId, { typesFor });
    const next = (await query(`SELECT id, name, scheduled_at, email_blocks, body, segment FROM campaigns
        WHERE org_id = ? AND status = 'scheduled' AND scheduled_at > NOW() ORDER BY scheduled_at, id LIMIT 1`, [orgId]))[0] || null;
    await decorate(orgId, emails);
    const people = next ? await figure(orgId, { key: "campaign-audience", params: { campaign: next.id, part: "reach" } }) : null;
    const letters = await query(`SELECT id, name, source_name FROM ack_letter_templates WHERE org_id = ? AND layout IS NOT NULL ORDER BY created_at DESC, id LIMIT 100`, [orgId]).catch(() => []);
    res.json({ emails, letters: letters.map(l => ({ id: `letter:${l.id}`, medium: "letter", source: "letter", title: l.name || l.source_name || "Letter", kinds: ["letters"], status: "draft", line: "Your own letter from Word. Print it for everyone who gave." })),
      next: next ? { id: next.id, name: next.name, when: next.scheduled_at, people, givePath: givePath(next.email_blocks, next.body) } : null });
  }));

  app.get("/communications/sending", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [types, emails] = await Promise.all([typesFor(orgId), emailCampaigns(orgId)]);
    const K = await campaignKind();
    const last = emails.filter(c => c.sent_at && K.reachedAnyone(c)).sort((a, b) => new Date(b.sent_at) - new Date(a.sent_at))[0] || null;
    let banner = null;
    if (last) {
      // What it raised and who gave are "How did it do?"'s own figures; who has not heard since is this module's source.
      const val = s => figure(orgId, s);
      const [gave, raised, quiet] = await Promise.all([
        val({ key: "appeal-why", params: { campaign: last.id, part: "donorsThis" } }), val({ key: "appeal-why", params: { campaign: last.id, part: "this" } }),
        val({ key: "not-heard-since", params: { campaign: last.id } })]);
      banner = { id: last.id, name: last.name, when: last.sent_at, segment: segOf(last), gave, raised, quiet };
    }
    const tz = await ctx.orgTz(orgId);   // ORG_TZ_SEAM_OK: "this month" is the org's month, as the switches' page says it
    const from = require("../../shared/numbers/orgTime").orgPeriodBounds(tz, "month", 0).start;
    const shown = types.filter(t => !NOT_ONE_EMAIL.includes(t.key) ? t.on || ALWAYS_LISTED.includes(t.key) : t.key === "journey_steps" && t.on);
    const auto = await Promise.all(shown.map(async t => {
      const source = { key: "auto-mail-sent", params: { type: t.key, from } };
      return { key: t.key, count: await figure(orgId, source) };
    }));
    res.json({ banner, auto, results: await resultsFor(orgId, emails) });
  }));

  // Each campaign's numbers, every one its figure source's own: who it goes to (or went to), who gave and what.
  async function resultsFor(orgId, emails) {
    const out = {}, gone = c => !!c.sent_at || c.status === "sending";
    const list = [...emails.filter(gone).slice(0, 40), ...emails.filter(c => !gone(c)).filter((c, i) => i < 20 || c.status === "awaiting_approval")];   // every one that waits can be approved here
    for (let i = 0; i < list.length; i += 6) {
      await Promise.all(list.slice(i, i + 6).map(async c => {
        const p = { campaign: c.id };
        // FIX-181: with one that waits, the mark of who it goes to, read before the number: Approve gives it back.
        const mark = c.status === "awaiting_approval" ? PEOPLE.markOf(await PEOPLE.says(query, orgId, c.segment)) : undefined;
        if (!gone(c)) { out[c.id] = { mark, people: await figure(orgId, { key: "campaign-audience", params: { campaign: c.id, part: "reach" } }) }; return; }
        const [people, gave, raised] = await Promise.all([figure(orgId, { key: "emails-sent", params: p }),
          figure(orgId, { key: "appeal-why", params: { ...p, part: "donorsThis" } }), figure(orgId, { key: "appeal-why", params: { ...p, part: "this" } })]);
        out[c.id] = { people, gave, raised };
      }));
    }
    return out;
  }

  app.get("/communications/picture/:of/:id", requireAuth, wrap(async (req, res) => {
    // Each statement written out: no part of either comes from the address.
    const ofCampaign = req.params.of === "campaign";
    const gone = () => res.status(404).json({ error: "not_found", sentence: "That email isn't here any more." });
    if (!ofCampaign && req.params.of !== "template") return gone();
    const key = [req.params.id, req.user.orgId];
    const [row] = ofCampaign ? await query(`SELECT * FROM campaigns WHERE id = ? AND org_id = ?`, key)
      : await query(`SELECT * FROM email_templates WHERE id = ? AND org_id = ?`, key);
    if (!row) return gone();
    let blocks = row.blocks;
    if (ofCampaign) {
      const L = await library();
      blocks = Array.isArray(row.email_blocks) && row.email_blocks.length ? row.email_blocks : L.campaignBlocksFromHtml("", String(row.body || ""));
    }
    const pic = await require("../../routes/emailTemplates").pictureHtml(req, { starter_key: row.starter_key || null, name: row.name, subject: row.subject, preheader: row.preheader, blocks });
    res.json(pic);
  }));
}

module.exports = { routers, mount, emailsMade, AUTO_KINDS };
