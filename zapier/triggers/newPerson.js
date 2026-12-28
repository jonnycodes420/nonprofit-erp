// triggers/newPerson.js - "New Person": a person record was added in Steward.
//
// Polls GET /api/v1/people, newest first, reading on until people it has already
// seen (lib/api.js). People an imported file added, and sample people, are left
// out: a file of two thousand would run the Zap two thousand times. Needs the
// read:people permission (a legacy read key works too).

const { readNewest } = require('../lib/api');

const perform = async (z, bundle) => {
  const people = await readNewest(z, bundle, '/people', { params: { imported: 'false' }, when: p => p.createdAt });
  return people.map(p => ({
    id: p.id,
    name: p.name,
    email: p.email,
    phone: p.phone,
    city: p.city,
    state: p.state,
    zip: p.zip,
    types: p.types,
    stage: p.stage,
    lifetimeGiving: p.lifetimeGiving,
    giftCount: p.giftCount,
    lastGiftDate: p.lastGiftDate,
    createdAt: p.createdAt,
  }));
};

module.exports = {
  key: 'newPerson',
  noun: 'Person',
  display: {
    label: 'New Person',
    description: 'Triggers when a new person record is created in Steward, by hand, by a giving page, or by the API. People from an imported file are left out.',
  },
  operation: {
    perform,
    type: 'polling',
    sample: {
      id: 'd_abc123',
      name: 'Margaret Chen',
      email: 'margaret@example.org',
      phone: '859-555-0142',
      city: 'Lexington',
      state: 'KY',
      zip: '40502',
      types: ['donor'],
      stage: 'prospect',
      lifetimeGiving: 0,
      giftCount: 0,
      lastGiftDate: null,
      createdAt: '2026-10-01T14:02:00.000Z',
    },
    outputFields: [
      { key: 'id', label: 'Person ID' },
      { key: 'name', label: 'Name' },
      { key: 'email', label: 'Email' },
      { key: 'phone', label: 'Phone' },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State' },
      { key: 'zip', label: 'ZIP' },
      { key: 'stage', label: 'Stage' },
      { key: 'lifetimeGiving', type: 'number', label: 'Lifetime Giving' },
      { key: 'giftCount', type: 'integer', label: 'Gift Count' },
      { key: 'lastGiftDate', type: 'datetime', label: 'Last Gift Date' },
      { key: 'createdAt', type: 'datetime', label: 'Added At' },
    ],
  },
};
