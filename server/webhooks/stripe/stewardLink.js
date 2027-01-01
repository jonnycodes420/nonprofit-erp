// server/webhooks/stripe/stewardLink.js · FIX-323. IS THIS PAYMENT ONE THAT CAME THROUGH A LINK STEWARD MADE?
//
// "Send a payment link" (a profile) and "Copy Donation Link" (a campaign) make a Stripe payment link (connect.js). A profile
// link says who it was made for on the link, which Stripe copies to the Checkout Session and never to the payment; a campaign
// link says whose it is on the payment. A link an organization made in Stripe's own screens says neither, and is left alone.
"use strict";
const said = v => String(v || "").trim();

// `session`: the Checkout Session. `paid`: the payment's own metadata. `orgId`: the organization whose Stripe account it is on.
const isStewards = (session, paid, orgId) => !!(session && session.payment_link)
  && (!!said(session.metadata && session.metadata.donor_email) || (!!orgId && said(paid && paid.org_id) === orgId));

// The same question of a link nobody may have paid yet: what it will put on its sessions and on its payments.
const madeBySteward = (link, orgId) => isStewards({ payment_link: link.id, metadata: link.metadata }, link.payment_intent_data && link.payment_intent_data.metadata, orgId);

module.exports = { isStewards, madeBySteward };
