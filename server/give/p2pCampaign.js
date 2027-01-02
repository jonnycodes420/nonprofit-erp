// server/give/p2pCampaign.js · MONEY-5 item 2. A PEER-TO-PEER CAMPAIGN IS A CAMPAIGN EVERYWHERE.
//
// Fleet (11 Dec): "P2P campaigns never appear in the goal campaigns list." The Peer-to-peer tab's
// "New peer-to-peer campaign" made a giving page and nothing else, so the campaign lived only on that
// tab: Fundraising's campaigns, the goal list, the gift form's Campaign picker and Reports never saw
// it. Now a giving page with peer-to-peer on is attached to a row in the one campaigns table (its
// name, goal and end date), made here when it has none. Gifts through the page carry that campaign
// (server/give/checkout.js takes the page's campaign first), so the campaign's raised and the page's
// are the same gifts.
//
// And the other half of the item: staff adding a fundraiser were refused "That campaign could not be
// found." for every campaign made from the tab, because a new giving page is born a Draft (SAFE-2) and
// the add-fundraiser route looked only for published pages. A Draft P2P page takes fundraisers; its
// public pages go live with it. An archived page is refused in its own sentence.
"use strict";

const CAMPAIGN_TYPE = "peer_to_peer";
// The page states staff may add a fundraiser to, and the sentence for the one they may not.
const TAKES_FUNDRAISERS = ["active", "draft"];
const ARCHIVED_SENTENCE = "That campaign is archived. Restore it before adding a fundraiser.";

// Give a peer-to-peer page its campaign row when it has none. Returns the campaign id (existing or new),
// or null when the page is not peer-to-peer. Idempotent: a page that already counts toward a campaign
// keeps it.
async function ensureP2pCampaign({ query, run, newId, actor }, orgId, pageId) {
  const [p] = await query(
    `SELECT id, title, goal_amount, campaign_id, p2p_enabled, to_char(ends_on,'YYYY-MM-DD') AS ends_on
       FROM giving_pages WHERE id = ? AND org_id = ?`, [pageId, orgId]);
  if (!p || p.p2p_enabled !== true) return null;
  if (p.campaign_id) return p.campaign_id;
  const id = newId("cmp");
  await run(
    `INSERT INTO campaigns (id, org_id, name, type, subject, body, status, segment, goal_amount, end_date, goal_category,
                            recipient_count, open_count, donor_facing_name, created_by, created_by_name)
     VALUES (?,?,?,?,'','','draft','{}',?,?::date,'project',0,0,?,?,?)   -- the goal-campaign shape /fundraising/campaigns writes`,
    [id, orgId, String(p.title).trim(), CAMPAIGN_TYPE, p.goal_amount, p.ends_on || null,
     String(p.title).trim(), actor.id, actor.name]);
  // Attached only if nobody attached one meanwhile; the loser's row is removed so no orphan is listed.
  const won = await query(`UPDATE giving_pages SET campaign_id = ?, updated_at = NOW() WHERE id = ? AND org_id = ? AND campaign_id IS NULL RETURNING id`,
    [id, pageId, orgId]);
  if (!won.length) {
    await run(`DELETE FROM campaigns WHERE id = ? AND org_id = ?`, [id, orgId]);
    const [again] = await query(`SELECT campaign_id FROM giving_pages WHERE id = ? AND org_id = ?`, [pageId, orgId]);
    return again ? again.campaign_id : null;
  }
  // FIX-124: the gifts that already say this name are its own, by its ID.
  await require("../db/query").inOneStep(() => require("../money/campaignByName").made({ query, run }, orgId, id, String(p.title).trim()));
  return id;
}

module.exports = { CAMPAIGN_TYPE, TAKES_FUNDRAISERS, ARCHIVED_SENTENCE, ensureP2pCampaign };
