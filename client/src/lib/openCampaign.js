// lib/openCampaign.js · COMMS-4. "Edit" on a campaign's card opens that campaign in its editor. The card names
// it here, then goes to Sending, which opens it once (as openEventPage.js does for an event's page).
// FIX-134: the bell's Review too. It opens only where it was asked for (the address names it): if she stays with work she
// hasn't saved, it doesn't open by itself on her next visit.
import { urlParam } from "./appUrls";
let want = null;
export const askCampaign = id => { want = id; };
export function takeCampaign() { const id = want; want = null; return id && urlParam("communications", "campaign") === String(id) ? id : null; }
