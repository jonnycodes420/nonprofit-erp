// BUILD-95 §5B — THE ONE WIDGET REGISTRY.
//
// A widget used to be declared in THREE places that nothing kept in step: the
// type list and validator in server.js, the switch in PortalWidgets.jsx, and
// the label/default tables in PortalEditor.jsx. Adding a widget to two of the
// three is a screen that renders nothing, or an editor offering something the
// server refuses — and no test could see it, because there was nothing for a
// test to compare the three against.
//
// This module is that something. It is the ONE place a widget exists, and
// `tests/page-widgets.test.js` walks all three consumers back to it. That is
// what makes "one builder, two surfaces" true rather than aspirational.
//
// THE SURFACE IS A FILTER, NOT A FORK. A widget declares which surfaces it
// belongs on and the editor offers it there; the renderer does not care, and
// there is exactly one of it. A second builder for giving pages would be two
// places to keep a widget, which is the problem this module just solved.

import { PAGE_BLOCKS } from "./pageBlockKinds.js";

// EMAIL-1: email is the third surface. The blocks a page and an email share
// are the same widgets (same keys, same fields, same editor options); the few
// only an email needs are listed below with surfaces ["email"].
// VOL-PAGE-1: the volunteer page is the fourth. It is a giving_pages row with
// page_kind 'volunteer', built in the same editor on the same brand, so it
// takes the page blocks that make sense to a volunteer plus its own below.
// PAGES-1: the membership page is the fifth, a giving_pages row of page_kind
// 'membership', built in the same editor from the same blocks, its form the
// org's membership levels.
export const SURFACES = ["portal", "give", "email", "volunteer", "membership"];
// The three donor-facing page kinds, which share PAGES-1's page blocks.
const PAGES = ["give", "volunteer", "membership"];

// `full` = spans both grid tracks on a wide screen: a page block's is in pageBlockKinds.js, which a public page can read without this file.
// `defaults` = what the editor inserts. Both were separate literals before.
export const WIDGETS = [
  { key: "hero",     label: "Hero",             hint: "Big photo + headline",        surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.hero,
    defaults: { heading: "", sub: "", image: null, alt: "", size: "standard" } },
  { key: "richtext", label: "Rich text",        hint: "Paragraphs, headings, lists", surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.richtext,
    defaults: { blocks: [{ type: "p", text: "Write something in your own words." }] } },
  { key: "image",    label: "Image + caption",  hint: "One photo",                   surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.image,
    defaults: { image: null, alt: "", caption: "" } },
  { key: "gallery",  label: "Gallery",          hint: "Up to 8 photos",              surfaces: ["portal", "give", "volunteer", "membership"], full: PAGE_BLOCKS.gallery,
    defaults: { images: [] } },
  { key: "stats",    label: "Stats",            hint: "Your own numbers",            surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.stats,
    defaults: { items: [{ value: "", label: "" }] } },
  { key: "funds",    label: "Programs & funds", hint: "Cards from your real funds",  surfaces: ["portal", "give"], full: PAGE_BLOCKS.funds,
    defaults: { heading: "Where you can give", fundIds: [] } },
  { key: "campaign", label: "Campaign",         hint: "A campaign's story + goal",   surfaces: ["portal", "give"], full: PAGE_BLOCKS.campaign,
    defaults: { campaignId: "" } },
  { key: "impact",   label: "Impact feed",      hint: "Your impact updates",         surfaces: ["portal", "give"], full: PAGE_BLOCKS.impact,
    defaults: { heading: "What your giving made possible" } },
  { key: "quote",    label: "Quote",            hint: "A voice from your community", surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.quote,
    defaults: { text: "", attribution: "" } },
  { key: "staff",    label: "People & contact", hint: "Faces + a way to reach you",  surfaces: ["portal", "give", "volunteer", "membership"], full: PAGE_BLOCKS.staff,
    defaults: { members: [{ name: "", role: "", photo: null }], contactEmail: "" } },
  { key: "faq",      label: "FAQ",              hint: "Questions donors ask",        surfaces: ["portal", "give", "volunteer", "membership"], full: PAGE_BLOCKS.faq,
    defaults: { items: [{ q: "", a: "" }] } },
  { key: "video",    label: "Video",            hint: "YouTube or Vimeo link",       surfaces: ["portal", "give", "email", "volunteer", "membership"], full: PAGE_BLOCKS.video,
    defaults: { url: "", caption: "" } },

  // ── EMAIL-1 · WHAT ONLY AN EMAIL NEEDS ───────────────────────────────────
  // The header and footer are the org's brand and the MAIL-1 footer (address
  // and unsubscribe), filled at render time, never typed. A video in email is
  // its thumbnail with a play button, linking to the video's page, because no
  // inbox plays video.
  { key: "header",     label: "Header with logo", hint: "Your logo and name, from your brand", surfaces: ["email"], full: true,
    defaults: {} },
  { key: "photos2",    label: "Two photos",       hint: "Side by side",                surfaces: ["email"], full: true,
    defaults: { images: [{ src: null, alt: "" }, { src: null, alt: "" }] } },
  { key: "button",     label: "Button",           hint: "Give, RSVP, volunteer or read more", surfaces: ["email"], full: true,
    defaults: { action: "give", label: "Give today", url: "" } },
  { key: "event",      label: "Event card",       hint: "One of your events",          surfaces: ["email"], full: true,
    defaults: { eventId: "" } },
  { key: "givingpage", label: "Giving page card", hint: "One of your giving pages",    surfaces: ["email"], full: true,
    defaults: { givingPageId: "" } },
  // EDITOR-1: a line between parts, and the person's own gift (amount, date and
  // fund, filled for each person; nothing is shown to somebody with no gift).
  { key: "divider",    label: "Divider",          hint: "A thin line between parts",  surfaces: ["email"], full: true,
    defaults: {} },
  { key: "giftsummary", label: "Gift summary",    hint: "Their gift: amount, date and fund", surfaces: ["email"], full: true,
    defaults: { heading: "Your gift" } },
  { key: "signature",  label: "Signature",        hint: "A name, a title and a photo", surfaces: ["email"], full: true,
    defaults: { name: "", title: "", photo: null } },
  { key: "footer",     label: "Footer",           hint: "Your address and unsubscribe (always included)", surfaces: ["email"], full: true,
    defaults: {} },
  // BUILDER-2A: the full builder's layout blocks (shared/emailMoreBlocks.js),
  // in the editor since BUILDER-2B. `roles` is who may add one: a Code block
  // is admins' only (the Elements tile and the Edit tab enforce it).
  { key: "columns",    label: "Columns",          hint: "Two or three side by side; they stack on phones", surfaces: ["email"], full: true,
    defaults: { count: 2, stack: true, gap: 16, valign: "top", columns: [
      { items: [{ type: "text", heading: "", text: "Write something in your own words." }] },
      { items: [{ type: "text", heading: "", text: "Write something in your own words." }] }] } },
  { key: "box",        label: "Box",              hint: "A colored section that holds other blocks", surfaces: ["email"], full: true,
    defaults: { style: { bg: "cream", pad: [24, 32, 24, 32] }, children: [{ type: "richtext", blocks: [{ type: "p", text: "Write something in your own words." }] }] } },
  { key: "social",     label: "Social",           hint: "Your social links, from your brand", surfaces: ["email"], full: true,
    defaults: { size: 32, color: "dark" } },
  { key: "code",       label: "Code",             hint: "A small piece of your own HTML", surfaces: ["email"], full: true, roles: ["admin"],
    defaults: { html: "" } },

  // ── CAMPAIGN-2 · THE THREE A CAMPAIGN PAGE NEEDS ─────────────────────────
  // GIVE-ONLY, each for a reason the portal cannot satisfy: a countdown and a
  // matching challenge are about ONE campaign with a deadline, and a portal is
  // a donor's permanent home with neither.
  //
  // RECENT GIFTS is the one that carries a rule rather than a setting. A name
  // appears only when that donor chose to show it, gift by gift, and the
  // default is off — the BUILD-103 rule (`show_name_to_fundraiser`) applied to
  // a public page, for the same reason: a gift to an organisation is not a
  // public act unless the person giving it says so. AMOUNTS are off by default
  // too, and that is the org's setting rather than the donor's, because the
  // size of a gift beside a name is a second disclosure.
  { key: "recentgifts", label: "Recent gifts",  hint: "Who has given, as each donor chose", surfaces: ["give"], full: PAGE_BLOCKS.recentgifts,
    defaults: { count: 8, showAmounts: false, heading: "Recent gifts" } },
  // A countdown reads the CAMPAIGN's end date. It has no date of its own, so
  // there is one answer to "when does this close" and the page cannot contradict
  // the record.
  { key: "countdown",  label: "Countdown",      hint: "Days left, from the campaign's end date", surfaces: ["give"], full: PAGE_BLOCKS.countdown,
    defaults: { heading: "" } },
  // The matching challenge, which renders NOTHING until the organisation has
  // entered one on the campaign. A match on a page that nobody has funded is a
  // claim about somebody else's money.
  { key: "matchchallenge", label: "Matching challenge", hint: "Shown only when you have entered one", surfaces: ["give"], full: PAGE_BLOCKS.matchchallenge,
    defaults: {} },

  // ── VOL-PAGE-1 · WHAT ONLY A VOLUNTEER PAGE NEEDS ────────────────────────
  // Every number and every place on these blocks is read from the volunteer
  // programme when the page is opened: roles, shifts, spots, hours and the
  // roster are never typed in, so the page cannot contradict Volunteers.
  { key: "opportunities", label: "Opportunities", hint: "A card for each role, with Sign up", surfaces: ["volunteer"], full: PAGE_BLOCKS.opportunities,
    defaults: { heading: "Ways to help", opportunityIds: [] } },
  { key: "shiftpicker", label: "Shift picker", hint: "Upcoming shifts with open spots", surfaces: ["volunteer"], full: PAGE_BLOCKS.shiftpicker,
    defaults: { heading: "Pick a shift", opportunityIds: [] } },
  // The sign-up form creates or matches ONE person (WIRE-1 rule 1) through
  // the same path as VOL-1's sign-up, and the org adds its own questions.
  { key: "volsignup", label: "Sign-up form", hint: "Name, email, phone, availability, interests", surfaces: ["volunteer"], full: PAGE_BLOCKS.volsignup,
    defaults: { heading: "Sign up to help", askPhone: true, askAvailability: true, askInterests: true, questions: [] } },
  // What VOL-1 already asks before a first shift, read from each role.
  { key: "volwaiver", label: "Waiver and background check", hint: "What each role asks for first", surfaces: ["volunteer"], full: PAGE_BLOCKS.volwaiver,
    defaults: { heading: "Before your first shift" } },
  { key: "volimpact", label: "Impact numbers", hint: "Hours served and volunteers, from your records", surfaces: ["volunteer"], full: PAGE_BLOCKS.volimpact,
    defaults: { heading: "What our volunteers did this year" } },
  // A quote shows only with the volunteer's permission ticked. Templates carry
  // none: words in a volunteer's mouth are theirs to give.
  { key: "volquote", label: "Volunteer quote", hint: "A real volunteer's words, with permission", surfaces: ["volunteer"], full: PAGE_BLOCKS.volquote,
    defaults: { text: "", name: "", permission: false } },
  { key: "groupsignup", label: "Group sign-up", hint: "For churches, schools and companies", surfaces: ["volunteer"], full: PAGE_BLOCKS.groupsignup,
    defaults: { heading: "Bringing a group?", text: "Churches, schools and companies are welcome. Tell us about your group and we will be in touch to plan the day together." } },

  // ── PAGES-1 · ONE PAGE SYSTEM FOR EVERY DONOR-FACING PAGE ────────────────
  // The header and footer of a volunteer or membership page are the org's
  // brand and its own facts, filled when the page is opened (a giving page
  // draws its own, fixed, around the form). The goal bar reads records, never
  // a typed number: a giving page's gifts toward its goal, a volunteer page's
  // spots filled on its upcoming shifts, a membership page's members of the
  // number it is aiming for. The levels block is the membership page's form.
  { key: "pageheader", label: "Header with logo", hint: "Your logo and name, from your brand", surfaces: ["volunteer", "membership"], full: PAGE_BLOCKS.pageheader,
    defaults: {} },
  { key: "goalbar",    label: "Goal bar",         hint: "Progress from your records", surfaces: ["volunteer", "membership"], full: PAGE_BLOCKS.goalbar,
    defaults: { heading: "", target: null } },
  { key: "memberlevels", label: "Membership levels", hint: "Each level with Join: the page's form", surfaces: ["membership"], full: PAGE_BLOCKS.memberlevels,
    defaults: { heading: "Become a member" } },
  { key: "pagefooter", label: "Footer",           hint: "Your name, contact and EIN, from your records", surfaces: ["volunteer", "membership"], full: PAGE_BLOCKS.pagefooter,
    defaults: {} },

  // PORTAL ONLY, and each for a reason a giving page cannot satisfy.
  //
  // `give` sends somebody TO a giving page; on the giving page they are already
  // there, and the form is on the screen. A button that scrolls to the thing
  // under it is the software admiring itself.
  { key: "give",     label: "Give button",      hint: "A clear way to give",         surfaces: ["portal"], full: PAGE_BLOCKS.give,
    defaults: { heading: "Make a new gift", buttonLabel: "Give" } },
  // `mygiving` is a donor's own history, which needs a donor session. A giving
  // page is opened by a stranger from a QR code on a flyer.
  { key: "mygiving", label: "My Giving",        hint: "The donor's own history",     surfaces: ["portal"], full: PAGE_BLOCKS.mygiving,
    defaults: {} },
];

export const WIDGET_TYPES = WIDGETS.map(w => w.key);
const BY_KEY = new Map(WIDGETS.map(w => [w.key, w]));

export function isPageSurface(surface) { return PAGES.includes(surface); }
// What a goal bar is called on each kind of page.
export const GOAL_WORDS = { give: "Goal", volunteer: "Spots filled", membership: "Members" };
export function widgetsForSurface(surface) { return WIDGETS.filter(w => w.surfaces.includes(surface)); }
export function typesForSurface(surface) { return widgetsForSurface(surface).map(w => w.key); }
export function defaultWidget(key) {
  const d = BY_KEY.get(key);
  return d ? { type: key, ...JSON.parse(JSON.stringify(d.defaults)) } : null;
}

// THE FORM IS FIXED, AND SHE CHOOSES WHICH SIDE OF THE PAGE IT LEADS.
//
// It is not a widget, because a giving page whose whole job is taking a gift
// must not be able to lose the form — that is a page that silently stopped
// working, and nothing on the screen would say so. She arranges everything
// around it and picks whether it opens the page or follows the story.
export const FORM_POSITIONS = ["top", "bottom"];
export const DEFAULT_FORM_POSITION = "top";
export function normalizeFormPosition(v) {
  return FORM_POSITIONS.includes(v) ? v : DEFAULT_FORM_POSITION;
}
