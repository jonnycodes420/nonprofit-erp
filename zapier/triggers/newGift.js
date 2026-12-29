// triggers/newGift.js - "New Gift": a gift was recorded in Steward.
//
// INSTANT. Turning a Zap on adds its address to Steward (POST /api/v1/webhooks)
// and turning it off takes it away. Steward then posts each new gift as it is
// recorded, whichever way it came in. Gifts from an imported file are not sent.
//
// performList is what Zapier shows as samples while somebody builds the Zap. It
// gives the same fields in the same shape. Needs the read:gifts permission (a
// legacy read key works too); the donor's name and email come only when the key
// may also read people.

const { baseUrl, headers, send } = require('../lib/api');

// One shape for both: a message calls the gift's id giftId, the list calls it id.
const shape = g => ({
  id: g.giftId || g.id,
  personId: g.personId,
  personName: g.personName,
  personEmail: g.personEmail,
  amount: g.amount,
  date: g.date,
  type: g.type,
  paymentMethod: g.paymentMethod,
  fund: g.fund,
  campaign: g.campaign,
  anonymous: g.anonymous,
  createdAt: g.createdAt,
});

const performSubscribe = async (z, bundle) => {
  const answer = await send(z, bundle, 'POST', '/webhooks', {
    url: bundle.targetUrl, events: ['gift.created'], description: 'Zapier: New Gift',
  });
  return { id: answer.data.id };
};

// Already gone is what was asked for.
const performUnsubscribe = async (z, bundle) => {
  await send(z, bundle, 'DELETE', `/webhooks/${encodeURIComponent(bundle.subscribeData.id)}`, undefined, { gone: [404] });
  return {};
};

const perform = async (z, bundle) => [shape(bundle.cleanedRequest.data)];

const performList = async (z, bundle) => {
  const response = await z.request({
    url: `${baseUrl(bundle)}/api/v1/gifts`,
    headers: headers(bundle),
    params: { limit: 100, imported: 'false' },
  });
  response.throwForStatus();
  // A refund is on the list as a gift below zero. It is not a new gift.
  return (response.json.data || []).filter(g => !(g.amount < 0)).map(shape);
};

module.exports = {
  key: 'newGift',
  noun: 'Gift',
  display: {
    label: 'New Gift',
    description: 'Triggers when a gift is recorded in Steward, however it arrived: online, a check, by hand, or the API. Gifts from an imported file are left out.',
  },
  operation: {
    type: 'hook',
    performSubscribe,
    performUnsubscribe,
    perform,
    performList,
    sample: {
      id: 'g_abc123',
      personId: 'd_xyz789',
      personName: 'Margaret Chen',
      personEmail: 'margaret@example.org',
      amount: 250,
      date: '2026-10-01',
      type: 'cash',
      paymentMethod: 'card',
      fund: 'Annual Fund',
      campaign: 'Fall Appeal',
      anonymous: false,
      createdAt: '2026-10-01T14:02:00.000Z',
    },
    outputFields: [
      { key: 'id', label: 'Gift ID' },
      { key: 'personId', label: 'Person ID' },
      { key: 'personName', label: 'Donor Name' },
      { key: 'personEmail', label: 'Donor Email' },
      { key: 'amount', type: 'number', label: 'Amount' },
      { key: 'date', type: 'datetime', label: 'Gift Date' },
      { key: 'type', label: 'Type' },
      { key: 'paymentMethod', label: 'Payment Method' },
      { key: 'fund', label: 'Fund' },
      { key: 'campaign', label: 'Campaign' },
      { key: 'anonymous', type: 'boolean', label: 'Anonymous' },
      { key: 'createdAt', type: 'datetime', label: 'Recorded At' },
    ],
  },
};
