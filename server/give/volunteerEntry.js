// server/give/volunteerEntry.js · DONOR-2 item 6 (F10). THE VOLUNTEERS SCREEN'S TWO PAGES, AND ITS DECISION.
//
// GET /public-pages/volunteers answers the two cards at the top of Volunteers:
//   signup   the org's volunteer sign-up page (a giving_pages row, page_kind
//            'volunteer'): the newest live one, else the newest; its thumbnail,
//            Live or Draft by the rule Public pages uses, Edit page, its link,
//            and the shifts it offers (open places, a figure that opens its rows)
//   hours    the hours page (the same page's Log hours tab, reached from every
//            shift reminder by a personal link, so it has no public link of its
//            own): hours logged this year (a figure), Edit page on the hours tab,
//            and the confirmation email, on or off (Outreach's reader)
//   decision (WHY-1) the soonest shift with open places that people who served
//            it before have not signed up for: the places and the people are
//            figures that open their rows, and the step drafts a text with their
//            names and mobiles to copy. Steward sends no texts: nothing goes out.
//
// Programs' facts and Outreach's email come through ctx.publicPagesReaders,
// so this Money module names neither product's tables.
"use strict";
const express = require("express");

const routers = { r1: express.Router() };

function mount(ctx) {
const { query, wrap, requireAuth, publicAppUrl, orgToday, orgTz } = ctx;
const readers = () => (typeof ctx.publicPagesReaders === "function" ? ctx.publicPagesReaders() : {});
const app = routers.r1;
const FS = () => require("../figures");
const P = require("../donors/peopleByIds");   // Core: who a person is
const PF = require("../shared/publicFacts");   // Core: the org record

async function figureOf(orgId, source, label, measure) {
  const v = await FS().figureValue(orgId, source).catch(() => ({ value: 0 }));
  return { label, value: Number(v.value) || 0, measure, source };
}
const thumbOf = r => {
  const meta = r.image_meta && typeof r.image_meta === "object" ? r.image_meta : {};
  return r.image_url && meta.stock !== true ? { url: r.image_url, fx: meta.fx ?? 0.5, fy: meta.fy ?? 0.5 } : null;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const back = encodeURIComponent("/app/volunteers");

function dayWords(iso, today) {
  const t = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  const days = Math.round((t - new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)))) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  const wd = t.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return days < 7 ? wd : t.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

app.get("/public-pages/volunteers", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK: whether a page has ended is the org's own day
  const R = readers();
  const keep = async ids => {   // Core's marks: never anyone who may not be asked
    const marks = await P.marksByIds(query, orgId, ids, req);
    return ids.filter(id => marks.has(id) && !marks.get(id).some(m => ["deceased", "do not contact", "do not call"].includes(m)));
  };
  const [org, words, pages, facts, thanks] = await Promise.all([
    PF.orgPayState(orgId), PF.orgPageWords(orgId),
    query(`SELECT id, slug, title, status, published_at, image_url, image_meta, to_char(ends_on,'YYYY-MM-DD') AS ends_on
             FROM giving_pages WHERE org_id = ? AND page_kind = 'volunteer' AND status <> 'archived'
            ORDER BY created_at DESC, id LIMIT 50`, [orgId]),
    R.volunteers ? R.volunteers(orgId, { keep }).catch(() => null) : null,
    R.thankYou ? R.thankYou(orgId).catch(() => ({})) : {},
  ]);
  const site = publicAppUrl();
  const live = r => r.status === "active" && !!r.published_at && !(r.ends_on && r.ends_on < today);
  const page = pages.find(live) || pages[0] || null;
  const isLive = !!page && live(page);
  const path = page ? `/volunteer-page/${encodeURIComponent((org && org.org_slug) || "")}/${encodeURIComponent(page.slug)}` : null;
  const year = today.slice(0, 4);
  const hoursSource = { key: "volunteer-hours", params: { from: `${year}-01-01`, to: today } };
  const [openFig, signupsFig, hoursFig] = await Promise.all([
    figureOf(orgId, { key: "volunteer-open-places", params: {} }, "open places", "count"),
    page ? figureOf(orgId, { key: "volpage-signups", params: { vpage: page.id } }, "sign-ups from this page", "count") : null,
    figureOf(orgId, hoursSource, `hours logged in ${year}`, "hours"),
  ]);
  const signup = page ? {
    id: page.id, title: page.title, status: isLive ? "live" : "draft", statusWords: isLive ? "Live" : "Draft",
    thumb: thumbOf(page), edit: `/portal-editor?page=${encodeURIComponent(page.id)}&back=${back}`,
    preview: path, link: isLive ? site + path : null,
    shifts: facts ? facts.shifts : 0, open: openFig, signups: signupsFig,
    note: isLive ? null : "Not published yet. Open it, check it, then publish it.",
  } : null;
  const hours = {
    figure: hoursFig,
    edit: page ? `/portal-editor?page=${encodeURIComponent(page.id)}&tab=hours&back=${back}` : null,
    note: "Linked from every shift reminder. No password.",
    confirmation: (thanks && thanks.volunteers) || null,
  };

  // The decision: a name, a reason with its figures, and one step.
  const parts = [], say = text => parts.push({ text });
  let step = null;
  const pick = facts && facts.pick;
  if (pick) {
    const s = pick.shift;
    const placesFig = await figureOf(orgId, { key: "volunteer-open-places", params: { slot: s.slotId } }, `Open places · ${s.oppName}`, "count");
    const askFig = await figureOf(orgId, { key: "volunteer-asked-before", params: { slot: s.slotId } }, `Served this before · ${s.oppName}`, "count");
    const people = await P.textablesByIds(query, orgId, pick.people.slice(0, 25), req);
    const n = askFig.value;
    const when = dayWords(s.date, today);
    say(`${s.oppName} ${/^(today|tomorrow)$/.test(when) ? when : "on " + when} has `); parts.push({ figure: placesFig });
    say(` open ${placesFig.value === 1 ? "place" : "places"}; `); parts.push({ figure: askFig });
    say(` ${n === 1 ? "person who" : "people who"} served it before ${n === 1 ? "hasn't" : "haven't"} signed up. `);
    say(n > 25 ? "Text the 25 who served most recently." : `Text ${n === 1 ? "them" : `the ${n}`}.`);
    const link = isLive ? site + path : null;
    step = { kind: "text", label: n === 1 ? "Text them" : `Text the ${Math.min(n, 25)}`,
      draft: {
        words: `Hi, it's ${(words && words.name) || "us"}. ${s.oppName}, ${s.label}, has ${plural(placesFig.value, "place", "places")} open and we'd love to have you back.${link ? ` Sign up here: ${link}` : " Reply to this text and we'll put you down."}`,
        people: people.map(p => ({ id: p.id, name: p.name, mobile: p.mobile || null, phone: p.mobile ? null : (p.phone || null) })),
        note: "Steward doesn't send texts. Copy the words and the numbers into your phone.",
      } };
  } else if (!page) {
    say(facts && facts.shifts ? `You have ${plural(facts.shifts, "shift", "shifts")} coming up and no sign-up page for them. Make the page, and people can pick a shift themselves.`
      : "You have no volunteer sign-up page yet, and no shifts coming up. Make the page, then add the shifts it offers.");
    step = { kind: "make", label: "Make the sign-up page" };
  } else if (!facts || !facts.shifts) {
    say("Your sign-up page has no shifts to offer in the next 90 days. Add one, and it shows on the page.");
    step = { kind: "shift", label: "Add a shift" };
  } else if (facts.soonestOpen) {
    const s = facts.soonestOpen;
    const placesFig = await figureOf(orgId, { key: "volunteer-open-places", params: { slot: s.slotId } }, `Open places · ${s.oppName}`, "count");
    const when = dayWords(s.date, today);
    say(`${s.oppName} ${/^(today|tomorrow)$/.test(when) ? when : "on " + when} has `); parts.push({ figure: placesFig });
    say(` open ${placesFig.value === 1 ? "place" : "places"}, and nobody who served it before is free to ask. `);
    if (isLive) { say("Share the sign-up page's link."); step = { kind: "copy", label: "Copy its link", link: site + path }; }
    else { say("Publish the sign-up page so people can take them."); step = { kind: "edit", label: "Edit page", href: signup.edit }; }
  } else {
    say(`Every shift in the next 90 days that has a limit is full. Nothing to do here today.`);
  }

  res.json({ signup, hours, decision: { parts, step } });
}));
}

module.exports = { mount, routers };
