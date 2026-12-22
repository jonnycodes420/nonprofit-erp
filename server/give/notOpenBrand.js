// server/give/notOpenBrand.js · FLOWS-13 item 2 (W-1114-Atlas-15). A PAGE THAT ISN'T OPEN IS STILL THEIRS.
//
// "The public giving page showed "Not open yet" with no logo or header." The
// not-open answers carried only the sentence, so a donor who followed the link
// saw a bare line with no sign of whose page it was. They now carry the same
// name and logo the open page draws (giveThemePayload: the giving page's logo,
// else the one saved under Settings, Organization), and the page draws its
// header above the sentence.
"use strict";

// `org` is a row selected with GIVE_THEME_COLS (give_logo, display_name).
function notOpenBrand(org, giveThemePayload) {
  const th = giveThemePayload(org) || {};
  return { brand: { name: th.displayName || (org && org.name) || "", logo: th.logo || null, primary: th.primary || null, primaryFg: th.primaryFg || null } };
}

// HONEST-2 item 2 (W-1126-Integrations-04): "a public page that is Not open yet shows a bare
// notice". It shows the org's name, its mission line and "Opens soon". The mission is read here when
// the caller's row didn't select it.
const OPENS_SOON = "Opens soon";
const missionLine = m => { const s = String(m || "").replace(/\s+/g, " ").trim(); if (!s) return null;
  const first = (s.match(/^.{20,240}?[.!?](?=\s|$)/) || [s.slice(0, 240)])[0]; return first.length < s.length && !/[.!?]$/.test(first) ? first.replace(/\s+\S*$/, "") + "…" : first; };
// FIX-82 item 1: the photo the org's own giving page opens on. Its header image (Design) when it has one, else Steward's
// own photo for its kind of work (server/org/brandUses.js stockPhotoFor, the one Home falls back to), at the API's full
// address (publicApiUrl): the API serves /stock-photos and the app's host doesn't proxy it, so a bare path 404s in the
// donor's browser. Null only when the org has no id to pick by.
async function donorPagePhoto(org) {
  const header = org && (org.give_header_image || org.header_image_url);
  if (header) return { url: String(header), alt: "" };
  if (!org || !org.id) return null;
  const p = await require("../org/brandUses").stockPhotoFor(org.id, require("../shared/publicUrl").publicApiUrl()).catch(() => null);
  return p ? { url: p.url + "?w=800", alt: p.alt || "" } : null;   // perf-giving: the 800 px cut (stockAt), never the original on a phone
}

async function notOpenBrandFull(query, org, giveThemePayload) {
  const out = notOpenBrand(org, giveThemePayload);
  let mission = org && org.mission;
  if (mission === undefined && org && org.id) mission = ((await query("SELECT mission FROM orgs WHERE id=?", [org.id]).catch(() => []))[0] || {}).mission;
  out.brand.mission = missionLine(mission);
  // HONEST-3 item 4: a page with no opening date doesn't promise one. "Opens soon" is gone.
  out.brand.heading = require("./examplePage").NOT_PUBLISHED;
  // FIX-82 item 1: a page a donor sees always carries a real photo: the org's header image, else Steward's own.
  out.brand.photo = await donorPagePhoto(org);
  return out;
}

module.exports = { notOpenBrand, notOpenBrandFull, donorPagePhoto, missionLine, OPENS_SOON };
