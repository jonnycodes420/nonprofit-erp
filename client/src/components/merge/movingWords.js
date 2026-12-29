// client/src/components/merge/movingWords.js · FIX-192 item 6.
// What a merge moves, in the words staff use, from the counts the server sends
// by "table.column". One count per word, because a link points at a person from
// either end. Whatever has no word of its own is counted once, last, so a new
// table that points at a person is still said.

import { countLabel } from "../../../../shared/countWords.js";

// Steward's own scores and logs: they move too, and nobody needs them named.
// Nothing about money, mail or a person's wishes goes in this list.
const HIDDEN_TABLES = new Set(["donor_scores", "group_sweep_seen", "portal_audit_log",
  "person_signals", "donor_rhythm", "readout_events", "person_changes", "agent_writes", "custom_field_events", "import_file_rows", "group_crossings"]);
const TABLE_WORDS = {
  gifts: ["gift", "gifts"], interactions: ["note or conversation", "notes and conversations"], pledges: ["pledge", "pledges"],
  tasks: ["task", "tasks"], threads: ["next step", "next steps"], receipts: ["receipt", "receipts"],
  gift_soft_credits: ["soft credit", "soft credits"], memberships: ["membership", "memberships"],
  recurring_subscriptions: ["recurring gift", "recurring gifts"], group_members: ["group", "groups"],
  volunteer_shifts: ["volunteer shift", "volunteer shifts"], event_attendees: ["event registration", "event registrations"],
  survey_responses: ["survey answer", "survey answers"], interaction_attachments: ["file", "files"],
  sequence_enrollments: ["journey", "journeys"], auction_bidders: ["auction bidder record", "auction bidder records"],
  // POLISH-4: the rest of what a hand merge moves, named.
  donor_relationships: ["link to someone", "links to people"], email_messages: ["email", "emails"], email_sends: ["email sent", "emails sent"],
  campaign_recipients: ["campaign email", "campaign emails"], planned_gifts: ["planned gift", "planned gifts"], donor_materials: ["file", "files"],
  opportunities: ["ask", "asks"], thank_you_drafts: ["thank-you draft", "thank-you drafts"], grants: ["grant", "grants"], calendar_events: ["meeting", "meetings"],
  // A gift that points at this person without being theirs is not one of their gifts.
  "gifts.tribute_donor_id": ["tribute gift", "tribute gifts"], "gifts.match_employer_id": ["matched gift", "matched gifts"],
};

export function movingWords(moving) {
  const byWord = new Map();
  let rest = 0;
  for (const [key, n] of Object.entries(moving || {})) {
    const table = key.split(".")[0], word = TABLE_WORDS[key] || TABLE_WORDS[table];
    if (HIDDEN_TABLES.has(table) || !n) continue;
    if (!word) { rest += n; continue; }
    byWord.set(word[0], { word, n: (byWord.get(word[0])?.n || 0) + n });
  }
  const said = [...byWord.values()].map(({ word, n }) => countLabel(n, ...word));
  return rest ? [...said, countLabel(rest, "other linked record", "other linked records")] : said;
}
