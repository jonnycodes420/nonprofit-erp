// creates/createPerson.js - "Add or Update Person": add a supporter to Steward.
//
// POST /api/v1/people. If a person with that email is already on file, their
// blank fields are filled and nothing they have is replaced: posting the same
// supporter every night builds one record, not a thousand. `kept` names what
// was sent, was different, and was left alone. Needs the write:people permission.

const { send } = require('../lib/api');

const perform = async (z, bundle) => {
  const body = {
    name: bundle.inputData.name,
    email: bundle.inputData.email || null,
    phone: bundle.inputData.phone || null,
    city: bundle.inputData.city || null,
    state: bundle.inputData.state || null,
    zip: bundle.inputData.zip || null,
  };
  const { data = {}, created, kept = [] } = await send(z, bundle, 'POST', '/people', body);
  return { id: data.id, created, kept, ...data };
};

module.exports = {
  key: 'createPerson',
  noun: 'Person',
  display: {
    label: 'Add or Update Person',
    description: 'Adds a person to Steward. If that email is already on file, it fills in what is blank and never replaces what is there.',
  },
  operation: {
    perform,
    inputFields: [
      { key: 'name', label: 'Full Name', type: 'string', required: true, helpText: 'The person as they should be addressed.' },
      { key: 'email', label: 'Email', type: 'string', helpText: 'Used to find somebody already on file, so they are never added twice.' },
      { key: 'phone', label: 'Phone', type: 'string', required: false },
      { key: 'city', label: 'City', type: 'string', required: false },
      { key: 'state', label: 'State', type: 'string', required: false },
      { key: 'zip', label: 'ZIP', type: 'string', required: false },
    ],
    sample: {
      id: 'd_abc123',
      created: true,
      kept: [],
      name: 'Margaret Chen',
      email: 'margaret@example.org',
      phone: '859-555-0142',
      city: 'Lexington',
      state: 'KY',
      zip: '40502',
      stage: 'prospect',
    },
    outputFields: [
      { key: 'id', label: 'Person ID' },
      { key: 'created', type: 'boolean', label: 'Newly Created' },
      { key: 'kept', list: true, label: 'Fields Left As They Were' },
      { key: 'name', label: 'Name' },
      { key: 'email', label: 'Email' },
      { key: 'stage', label: 'Stage' },
    ],
  },
};
