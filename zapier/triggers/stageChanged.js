// triggers/stageChanged.js - "Stage Changed": somebody moved along the pipeline.
//
// Polls GET /api/v1/stage-changes, newest first. Each change has its own id, so
// one change runs the Zap once, however long the person has been on file, and
// somebody who moves back and forward runs it each time. A change an import
// made is not on the list. Neither are stages set for many people at once or
// on the person's edit form, because Steward keeps no history of those. Needs
// the read:people permission.

const { readNewest } = require('../lib/api');

const perform = async (z, bundle) => {
  const changes = await readNewest(z, bundle, '/stage-changes', { when: c => c.changedAt });
  return changes.map(c => ({
    id: c.id,
    personId: c.personId,
    name: c.name,
    fromStage: c.fromStage,
    stage: c.stage,
    changedAt: c.changedAt,
  }));
};

module.exports = {
  key: 'stageChanged',
  noun: 'Stage Change',
  display: {
    label: 'Stage Changed',
    description: 'Triggers when a person moves to a new stage in Steward, for example from prospect to cultivate. Changes made to many people at once are left out.',
  },
  operation: {
    perform,
    type: 'polling',
    sample: {
      id: 'mv_abc123',
      personId: 'd_abc123',
      name: 'Margaret Chen',
      fromStage: 'prospect',
      stage: 'cultivate',
      changedAt: '2026-10-01T14:02:00.000Z',
    },
    outputFields: [
      { key: 'id', label: 'Change ID' },
      { key: 'personId', label: 'Person ID' },
      { key: 'name', label: 'Name' },
      { key: 'fromStage', label: 'Previous Stage' },
      { key: 'stage', label: 'New Stage' },
      { key: 'changedAt', type: 'datetime', label: 'Changed At' },
    ],
  },
};
