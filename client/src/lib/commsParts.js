// client/src/lib/commsParts.js · COMMS-4. WHAT THE COMMUNICATIONS SCREEN SHOWS THAT ISN'T OUTREACH'S.
//
// Templates is one library of pages and emails, and the page half (the looks, the folders) is Money's.
// Like pageEditorParts.js, this file only hands it over (docs/architecture/products.json "wiring").
// Atlas's drafts are counted with the thank-yous on the Sending tab.
export { agentDraftsIn } from "../components/AgentDraftReview";
export const loadTemplates = () => import("../components/publicPages/TemplatesView");
