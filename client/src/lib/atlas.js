// lib/atlas.js · AGENT-5. Atlas's name, and where each of its lines leads.
//
// The name is one value on the server (ATLAS_NAME), read once per page load
// from /atlas/status, so renaming Atlas is a variable change, never a build.
// "Atlas" shows until the answer arrives.
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { editPageHref, donorHref } from "./appUrls";
import { askCampaign } from "./openCampaign";

let statusPromise = null;
let known = { name: "Atlas", ai: "on", rules: [], aiOffLine: null };
export function atlasStatus() {
  if (!statusPromise) statusPromise = apiFetch("/atlas/status").then(s => { known = { ...known, ...s }; return known; }).catch(() => known);
  return statusPromise;
}
export const atlasName = () => known.name;

// A line's link -> navigateTo(tab, opts). Every line opens where it happened.
export { SUGGESTED_QUESTIONS } from "../../../shared/atlas.js";   // ATLAS-15 item 4

export function linkTarget(link) {
  if (!link || !link.tab) return null;
  switch (link.tab) {
    case "donor": return ["donors", { selectDonorId: link.donorId }];
    case "events": return ["events", { eventId: link.eventId }];
    case "journeys": return ["journeys", { journeyId: link.journeyId }];
    case "groups": return ["groups", link.groupId ? { groupId: link.groupId } : {}];
    // SENDS-3 item 4: Open list, the People list narrowed to one answer's people (nothing made).
    case "people": return ["donors", { people: link.people || "everyone", ...(link.actionId ? { fromAtlas: link.actionId } : {}) }];
    // ATLAS-15 item 1: a count opens the view it matches (Tasks' Overdue, a report for its year).
    case "tasks": return ["tasks", link.view ? { view: link.view, ...(link.scope ? { scope: link.scope } : {}) } : {}];
    case "reports": return ["reports", link.report ? { report: link.report, year: link.year, yearMode: link.yearMode } : {}];
    case "communications": return ["communications", { subtab: "milestones", highlightDraftId: link.draftId }];
    case "imports": return ["settings", { section: "imports", importId: link.importId }];
    case "settings": return ["settings", link.section ? { section: link.section } : {}];   // FIX-75 item 6: where the Top 100 is turned on   // FIX-71: a big import or undo that ended
    case "data-health": return ["donors", { view: "health" }];
    // TOP100-1: the list, and a person's plan of care with Atlas's proposal waiting on it.
    case "top100": return ["fundraising", { frSection: "top100" }];
    case "careplan": return ["donors", { selectDonorId: link.donorId }];
    // ATLAS-8: a Home figure Atlas answered from (the goal bar, the stopped monthly cards).
    case "fundraising": return ["fundraising", link.section ? { frSection: link.section, ...(link.campaignId ? { campaignId: link.campaignId } : {}) } : {}];
    // BUILDER-3: a comment that mentions her opens the email it is on (followLink goes by its address).
    case "template": return ["communications", { subtab: "templates" }];
    // FIX-61: "open Finance yourself" opens Finance (these were named on lines and opened nothing).
    case "finance": return ["finance", link.subtab ? { subtab: link.subtab, ...(link.fundId ? { fundId: link.fundId } : {}) } : {}];   // ATLAS-29: a fund's card
    case "volunteers": case "grants": return [link.tab, {}];
    case "campaign": return ["communications", { subtab: "campaigns", campaignId: link.campaignId }];   // FIX-134: followLink opens it in its editor
    case "givingpage": return ["communications", {}];   // followLink opens its editor
    default: return null;
  }
}

// Following a line (a press, never a render): a plan-of-care proposal waits on
// the person's plan of care for her to confirm (TOP100-1).
export function followLink(link) {
  // BUILDER-3: the email a comment is on opens by its address (Communications reads ?template=).
  if (link && link.tab === "template" && /^et_[a-f0-9]+$/.test(String(link.templateId || ""))) {
    window.location.assign(`/app/communications?subtab=templates&template=${encodeURIComponent(link.templateId)}`);
    return null;
  }
  if (link && link.tab === "campaign") askCampaign(link.campaignId);   // FIX-134: an email that waits opens in its editor
  // ATLAS-29: a giving page's goal is set in its editor.
  if (link && link.tab === "givingpage" && /^[\w-]+$/.test(String(link.pageId || ""))) {
    window.location.assign(editPageHref(`page=${encodeURIComponent(link.pageId)}`));
    return null;
  }
  // FIX-77 item 4: a money notice opens its row on the person's page (#gift-, #plan-), which scrolls to it and marks it.
  if (link && link.tab === "donor" && link.donorId && /^(gift|plan)-[\w-]+$/.test(String(link.anchor || ""))) {
    window.location.assign(`${donorHref(link.donorId)}#${encodeURIComponent(link.anchor)}`);
    return null;
  }
  if (link && link.tab === "careplan") {
    try { sessionStorage.setItem("steward.careProposal", JSON.stringify({ donorId: link.donorId, templateId: link.templateId })); } catch { /* the panel still opens */ }
  }
  return linkTarget(link);
}

// The name, as a React value that updates when /atlas/status answers.
export function useAtlasName() {
  const [n, setN] = useState(known.name);
  useEffect(() => { let live = true; atlasStatus().then(s => { if (live) setN(s.name); }); return () => { live = false; }; }, []);
  return n;
}
