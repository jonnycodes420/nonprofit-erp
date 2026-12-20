// lib/openCampaign.js · COMMS-4. "Edit" on a campaign's card opens that campaign in its editor. The card names
// it here, then goes to Sending, which opens it once (as openEventPage.js does for an event's page).
let want = null;
export const askCampaign = id => { want = id; };
export function takeCampaign() { const id = want; want = null; return id; }
