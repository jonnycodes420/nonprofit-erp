// server/give/pageVersion.js · FIX-165. WHICH VERSION OF A PAGE A SAVE STARTED FROM.
//
// The page editor saves by itself, so a tab left open could put an old fund, goal or headline back over a newer one, and
// Publish could send gifts to no fund with nothing changed in it. Now every answer that opens or saves a page carries its
// marks; a save sends back the ones it started from (`from`), and is asked under the row's own lock whether they are still
// what is saved. If not, nothing is written, and she is told who saved it and what is different.
//
// A page has two marks, because the editor saves its settings and its blocks apart: with one, a tab would refuse its own
// next save. Each is one short mark per thing she can change, joined by dots, so two of them also say WHICH things differ
// (as server/outreach/campaignVersion.js does for an email). Both are of the draft where there is one, so a Publish that
// changes nothing moves neither. A save's answer carries only the mark it checked.
//
// ANY NEW WAY TO SAVE A PAGE checks here too. A save that sends no marks (a page opened before this shipped, the looks
// list, a new fundraiser) is taken as it always was. Reading only.
"use strict";
const crypto = require("crypto");
const GPE = require("./givingPageEdit");
const { plain } = require("../core/plainShape");
const { storedCents } = require("../money/cents");
const { lastChange } = require("../core/lastChange");

const mark = v => crypto.createHash("sha256").update(JSON.stringify(plain(JSON.parse(JSON.stringify(v === undefined ? null : v))))).digest("hex").slice(0, 10);

const PARTS = {
  settings: ["title", "story", "photo", "goal", "goalBar", "fund", "campaign", "form", "design"],
  blocks: ["blocks", "place"],
  org: ["onetime", "monthly"],
};
const join = (kind, m) => PARTS[kind].map(p => m[p]).join(".");
function differing(kind, a, b) {
  const x = String(a || "").split("."), y = String(b || "").split(".");
  return x.length === PARTS[kind].length ? PARTS[kind].filter((p, i) => x[i] !== y[i]) : PARTS[kind].slice();
}

// ── THE MARKS ───────────────────────────────────────────────────────────────
// `st` is GPE.currentSettings(row). Publish fills in a design's empty choices and the database keeps its own order for
// keys, so both sides are filled in and sorted first. `ids` is orgIdsFor's answer (pages.js).
function settingsMark(st, ids) {
  const { designation, ...form } = st.form || {};
  const design = ids.L.withLook(ids.D.normalizeDesign(st.design), st.design || {});
  return join("settings", {
    title: mark(st.title || ""), story: mark(st.story || ""), photo: mark([st.imageUrl || "", GPE.readImageMeta(st.imageMeta)]),
    goal: mark(storedCents(st.goalAmount)), goalBar: mark(st.showGoal !== false),
    // A page's fund is kept in two places (pageDraft.js), and checkout follows the form's.
    fund: mark([st.fundId || null, designation || null]), campaign: mark(st.campaignId || null), form: mark(form),
    design: mark({ ...design, layers: ids.normalizeLayers(design.layers) }),
  });
}
// A block's id is given by whichever screen or save came first, and isn't something she changed.
const blocksMark = (widgets, place) => join("blocks", { blocks: mark((Array.isArray(widgets) ? widgets : []).map(({ id, ...w }) => w)), place: mark(place) });   // eslint-disable-line no-unused-vars
const orgMark = st => join("org", { onetime: mark(st.onetimeAmounts), monthly: mark(st.monthlyAmounts) });

const has = (o, k) => o && o[k] !== undefined;
// The parts a settings save sends, whatever it says about them.
function sentParts(patch) {
  const p = patch || {}, form = Object.keys(p.form || {});
  return PARTS.settings.filter(k => ({ title: has(p, "title"), story: has(p, "story"), photo: has(p, "imageUrl") || has(p, "imageMeta"), goal: has(p, "goalAmount"),
    goalBar: has(p, "showGoal"), fund: has(p, "fundId") || form.includes("designation"), campaign: has(p, "campaignId"), form: form.some(x => x !== "designation"), design: has(p, "design") })[k]);
}

// What a save from `from` may do, `now` being the mark under the lock and `next` the one it would leave.
//   "save"   nothing newer, or no mark was sent
//   "newer"  refuse it: write nothing
//   "same"   it changes nothing. Its own lost save landed (every newer thing is one it sends), so it may have the new mark
//   "older"  it changes nothing, but something it doesn't mention is newer: answered, and her marks stay where they were
function verdict(kind, from, now, next, sent = PARTS[kind]) {
  if (typeof from !== "string" || !from || from === now) return "save";
  if (next !== now) return "newer";
  return differing(kind, from, now).every(p => sent.includes(p)) ? "same" : "older";
}
// Publish, a starter, Discard and Restore act on the whole page, so any difference is one to look at first.
const anyNewer = (from, marks) => !!from && typeof from === "object" && Object.keys(marks).some(k => typeof from[k] === "string" && from[k] && from[k] !== marks[k]);

// ── WHAT SHE IS TOLD ────────────────────────────────────────────────────────
const money = n => "$" + Number(n).toLocaleString("en-US", Number.isInteger(Number(n)) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const and = xs => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
const WORD = { title: "headline", story: "story", photo: "photo", campaign: "campaign", form: "form", design: "design", blocks: "blocks", place: "form's place", onetime: "one-time amounts", monthly: "monthly amounts" };

function whatChanged(parts, st, funds) {
  const out = [], did = p => parts.includes(p);
  if (did("fund")) {
    const d = (st.form && st.form.designation) || {}, id = d.mode === "fixed" ? d.fundId : st.fundId, f = id && funds.find(x => String(x.id) === String(id));
    out.push(d.mode === "choice" ? "Donors now choose the fund." : f ? `Gifts now go to ${f.name}.` : "Gifts now go to no fund.");
  }
  if (did("goal")) out.push(st.goalAmount != null ? `The goal is ${money(st.goalAmount)} now.` : "It has no goal now.");
  if (did("goalBar")) out.push(st.showGoal !== false ? "The goal bar shows now." : "The goal bar is hidden now.");
  const rest = parts.filter(p => WORD[p]).map(p => WORD[p]);
  if (rest.length) out.push(`The ${and(rest)} changed.`);
  return out.join(" ");
}

// ── WHO SAVED THE ONE SHE HASN'T SEEN ───────────────────────────────────────
const parsed = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
const FIELDS = { settings: ["draft_settings", "title", "story", "image_url", "image_meta", "show_goal", "goal_amount", "fund_id", "campaign_id", "form_config", "design"], blocks: ["draft", "form_position"] };
const WHOLE = /\/page\/(publish|revert|starter|history\/[^/]+\/restore)$/;
const whoSaved = (query, { orgId, id, updatedAt, userId, kinds }) => lastChange(query, {
  orgId, id, updatedAt, userId,
  touches: r => {
    const path = String(r.request_path || "").split("?")[0];
    if (WHOLE.test(path) || kinds.includes("org")) return true;
    if (r.request_method === "POST") return false;
    // A save that changed nothing keeps the whole record on both sides, so a field counts only when its two sides differ.
    const was = parsed(r.before_fields) || {}, now = parsed(r.after_fields) || {};
    return kinds.some(k => FIELDS[k].some(f => JSON.stringify(plain(was[f])) !== JSON.stringify(plain(now[f]))));
  },
  also: r => ({ published: /\/(publish|restore)$/.test(String(r.request_path || "").split("?")[0]) }),
});

// Answers the request. Call it after the transaction: the trail is given a moment, and nobody should wait on the lock.
// `newer`: { from, marks, st, funds, id, updatedAt }, read under the lock.
async function refuseOlder(req, res, query, { from, marks, st, funds = [], id, updatedAt }) {
  if (req.audit && req.audit.skip) req.audit.skip("a save from an older version changes nothing");
  const kinds = Object.keys(marks).filter(k => typeof from[k] === "string" && from[k] !== marks[k]);
  const changed = kinds.flatMap(k => differing(id === "org_form" ? "org" : k, from[k], marks[k]));
  return res.status(409).json({
    error: "changed_elsewhere", message: "A newer version of this page was saved, so nothing was changed.",
    changed, said: whatChanged(changed, st, funds),
    by: await whoSaved(query, { orgId: req.user.orgId, id, updatedAt, userId: req.user.userId, kinds: id === "org_form" ? ["org"] : kinds }),
  });
}

module.exports = { settingsMark, blocksMark, orgMark, sentParts, verdict, anyNewer, refuseOlder };
