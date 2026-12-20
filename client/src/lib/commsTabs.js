// lib/commsTabs.js · COMMS-4. WHERE EVERY COMMUNICATIONS ADDRESS LANDS, SAID ONCE.
//
// One rail item, Communications, with four tabs. The old Public pages addresses
// (/app/publicpages, ?view=templates, ?view=brand) and every old Communications
// tab (?subtab=…) land on one of them: the address parser (appUrls.js), App's
// navigateTo, the rail and the shell (communications/CommsHome.jsx) all read this
// table, so a bookmark, an Atlas link and a click can't disagree. JSX-free.
export const COMMS_TABS = [
  { id: "made", label: "Everything you've made", short: "Everything" },
  { id: "templates", label: "Templates", short: "Templates" },
  { id: "sending", label: "Sending", short: "Sending" },
  { id: "brand", label: "Brand and photos", short: "Brand" },
];

// Every other subtab → its tab, and what opens there. `panel` is a part of the old
// Communications drawn under that tab (its own code, unchanged); `kind` is a chip on
// Everything; `section` is a part of Sending to scroll to.
export const OLD_SUBTABS = {
  hub: { tab: "made" },
  campaigns: { tab: "sending" },
  milestones: { tab: "sending", section: "drafts" },
  letters: { tab: "made", kind: "letters" },
  emailtemplates: { tab: "templates" }, "email-templates": { tab: "templates" }, email_templates: { tab: "templates" },
  saved: { tab: "templates", panel: "templates" },
  audience: { tab: "sending", panel: "audience" },
  overview: { tab: "sending", panel: "hub" },
  analytics: { tab: "sending", panel: "analytics" },
  sequences: { tab: "sending", panel: "sequences" },
  emailtool: { tab: "sending", panel: "emailtool" },
  surveys: { tab: "sending", panel: "surveys" },
};

// Old tabs with no place of their own on the four: kept whole, linked from the foot of Sending.
export const MORE_PANELS = [
  { subtab: "analytics", label: "Analytics", line: "Opens across every campaign, month by month." },
  { subtab: "sequences", label: "Sequences", line: "Emails that follow one another over days." },
  { subtab: "surveys", label: "Surveys", line: "Ask donors and volunteers, and read the answers." },
  { subtab: "emailtool", label: "Your email tool", line: "What you sent from Mailchimp or Constant Contact." },
  { subtab: "overview", label: "Audiences and recent sends", line: "Everyone you can reach, by kind." },
];

const isTab = id => COMMS_TABS.some(t => t.id === id);

// { tab, panel, kind, section } for a subtab and the rest of the address's intent.
// A template (or a starter to open as one) opens the email editor, under Templates.
export function commsPlace(subtab, { templateId, startKey, audienceId, campaignId, highlightDraftId } = {}) {
  if (templateId || startKey) return { tab: "templates", panel: "templates" };
  if (audienceId) return { tab: "sending", panel: "campaigns" };
  if (highlightDraftId) return { tab: "sending", section: "drafts" };
  if (campaignId && (!subtab || subtab === "hub")) return { tab: "sending" };
  if (isTab(subtab)) return { tab: subtab };
  return (subtab && Object.prototype.hasOwnProperty.call(OLD_SUBTABS, subtab) && OLD_SUBTABS[subtab]) || { tab: "made" };
}

// The old Public pages address, as Communications' own. `?view=templates&page=<id>` (the page
// editor's "Change look") keeps its page.
export function fromPublicPages(view, page) {
  const tab = view === "templates" ? "templates" : view === "brand" ? "brand" : "made";
  return { subtab: tab, ...(page ? { page } : {}) };
}
// The panel an inner move of the old Communications belongs to (it moves from a template to a
// campaign, or from the letters to the drafts), so the tab above it stays the right one.
export function tabOfPanel(nav) {
  return nav === "templates" ? "templates" : "sending";
}
