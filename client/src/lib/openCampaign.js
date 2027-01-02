// lib/openCampaign.js · COMMS-4. "Edit" on a campaign's card opens that campaign in its editor. The card names
// it here, then goes to Sending, which opens it once (as openEventPage.js does for an event's page).
// FIX-134: the bell's Review too. It opens only where it was asked for (the address names it): if she stays with work she
// hasn't saved, it doesn't open by itself on her next visit.
import { urlParam } from "./appUrls";
// FIX-322: "Use this" on Templates says two more things: `toTemplates`, so Back goes there, and `said`, the line the editor opens with.
let want = null;
export const askCampaign = (id, more = {}) => { want = { ...more, id }; };
export function takeCampaign() { const w = want; want = null; return w && w.id && urlParam("communications", "campaign") === String(w.id) ? w : null; }
