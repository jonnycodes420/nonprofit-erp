// creates/recordGift.js - "Record Gift": put a gift on somebody's record.
//
// POST /api/v1/gifts. This is the one gift path: the gift is written by the
// same recordGift function the app uses, so funds, rollups, receipts and
// thank-you follow-ups behave exactly as they would inside Steward.
//
// ONE REFERENCE, ONE GIFT. The reference is required and it is never made up
// here: a random one was new on every run, so a step that ran twice recorded two
// gifts. A gift that looks like one Steward already has stops the run
// (lib/api.js) and waits for a person. Needs the write:gifts permission.

const { send } = require('../lib/api');

const perform = async (z, bundle) => {
  const idempotencyKey = String(bundle.inputData.idempotencyKey == null ? '' : bundle.inputData.idempotencyKey).trim();
  if (!idempotencyKey) {
    throw new z.errors.Error('This gift needs a reference, so it is never recorded twice. Map the ID of the payment or row that started this Zap.', 'MissingReference', 400);
  }
  const body = {
    personId: bundle.inputData.personId,
    amount: bundle.inputData.amount,   // as it came: Steward reads it, and says so when it can't
    date: bundle.inputData.date,
    type: bundle.inputData.type || 'cash',
    campaign: bundle.inputData.campaign || '',
    notes: bundle.inputData.notes || '',
    fundId: bundle.inputData.fundId || null,
    paymentMethod: bundle.inputData.paymentMethod || null,
    idempotencyKey,
  };
  const { data = {}, duplicate } = await send(z, bundle, 'POST', '/gifts', body);
  return { id: data.id, duplicate: !!duplicate, idempotencyKey, ...data };
};

module.exports = {
  key: 'recordGift',
  noun: 'Gift',
  display: {
    label: 'Record Gift',
    description: 'Writes down a gift that has already happened, on a person\'s record in Steward. It does not take a payment.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'personId', label: 'Person', type: 'string', required: true,
        dynamic: 'personList.id.name',
        helpText: 'Pick the person, or switch to Custom and map a Person ID from an earlier step. Listing people needs the "Read people" permission on your API key; mapping an id does not.',
      },
      { key: 'amount', label: 'Amount', type: 'number', required: true, helpText: 'Dollars and cents, for example 250.00.' },
      {
        key: 'date', label: 'Gift Date', type: 'string', required: true,
        helpText: 'The day the gift was made, as YYYY-MM-DD. Map it from the step that started this Zap.',
      },
      { key: 'type', label: 'Type', type: 'string', required: false, default: 'cash', helpText: 'cash, check, card, stock, and so on.' },
      { key: 'campaign', label: 'Campaign', type: 'string', required: false },
      {
        key: 'fundId', label: 'Fund', type: 'string', required: false,
        dynamic: 'fundList.id.name',
        helpText: 'The fund the gift goes to, if it is restricted to one. Pick it, or switch to Custom and map a Fund ID from an earlier step. Listing funds needs the "Read funds" permission on your API key; mapping an id does not.',
      },
      { key: 'paymentMethod', label: 'Payment Method', type: 'string', required: false },
      { key: 'notes', label: 'Notes', type: 'text', required: false },
      {
        key: 'idempotencyKey', label: 'Reference', type: 'string', required: true,
        helpText: 'Map the ID of the payment or row that started this Zap. Steward uses it to record the gift once, even if this step runs again.',
      },
    ],
    sample: {
      id: 'g_abc123',
      personId: 'd_xyz789',
      amount: 250,
      date: '2026-10-01',
      duplicate: false,
    },
    outputFields: [
      { key: 'id', label: 'Gift ID' },
      { key: 'personId', label: 'Person ID' },
      { key: 'amount', type: 'number', label: 'Amount' },
      { key: 'date', label: 'Gift Date' },
      { key: 'duplicate', type: 'boolean', label: 'Already Recorded' },
    ],
  },
};
