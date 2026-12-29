// test/auth-and-triggers.js - the one test for this app.
//
// Everything is mocked with nock: no real server, no real key, no prod data.
// It proves the security door (the auth check passes a key and reads the
// key's scopes), the money path (a Zap signs up for new gifts, and a gift is
// recorded once), and the donor-data path (each stage change has its own id, so
// the trigger fires exactly once per change). It also proves the API
// host cannot be pointed at an address inside Zapier's own network, and that
// the people and fund dropdowns say what to do when the key lacks the scope.

const should = require('should');
const nock = require('nock');
const zapier = require('zapier-platform-core');

const App = require('../index');
const { assertSafeHost, API_BASE_URL } = require('../lib/api');
const appTester = zapier.createAppTester(App);

// The host is fixed (no auth field), so the mocks sit on the real API host.
const BASE = API_BASE_URL;
const KEY = 'stw_test_not_a_real_key';

const bundle = () => ({ authData: { apiKey: KEY } });

describe('Steward Zapier app', () => {
  beforeEach(() => nock.cleanAll());

  it('checks the connection and reads the key scopes', async () => {
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/me')
      .reply(200, {
        organization: 'Harborlight',
        key: 'zapier',
        scopes: ['read:gifts', 'read:people', 'write:gifts'],
      });

    const result = await appTester(App.authentication.test, bundle());
    result.organization.should.equal('Harborlight');
    result.scopes.should.containEql('read:gifts');
  });

  it('lists new gifts newest-first with a stable id per gift, and no refund', async () => {
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/gifts')
      .query(true)
      .reply(200, {
        data: [
          { id: 'g_new', personId: 'd_1', amount: 250, date: '2026-10-01', type: 'cash', paymentMethod: 'card', fund: 'Annual Fund', campaign: 'Fall', createdAt: '2026-10-01T15:00:00.000Z' },
          { id: 'g_old', personId: 'd_2', amount: 100, date: '2026-09-30', type: 'check', paymentMethod: null, fund: null, campaign: null, createdAt: '2026-09-30T15:00:00.000Z' },
          { id: 'g_back', personId: 'd_2', amount: -100, date: '2026-09-30', type: 'refund', createdAt: '2026-09-30T14:00:00.000Z' },
        ],
        limit: 100, offset: 0,
      });

    const results = await appTester(App.triggers.newGift.operation.performList, bundle());
    results.should.have.length(2);
    results[0].id.should.equal('g_new');
    results[0].amount.should.equal(250);
    // The id Zapier dedupes on is the gift's own id, so a gift fires once.
    [...new Set(results.map(r => r.id))].should.have.length(2);
  });

  it('signs up when a Zap is turned on, reads what it is sent, and leaves when it is turned off', async () => {
    const op = App.triggers.newGift.operation;
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .post('/api/v1/webhooks', body => body.url === 'https://hooks.zapier.com/x' && body.events.join() === 'gift.created')
      .reply(201, { data: { id: 'whe_1', url: 'https://hooks.zapier.com/x', events: ['gift.created'], secret: 'whsec_x' } });
    const on = bundle();
    on.targetUrl = 'https://hooks.zapier.com/x';
    (await appTester(op.performSubscribe, on)).should.eql({ id: 'whe_1' });

    const heard = bundle();
    heard.cleanedRequest = { id: 'whd_1', type: 'gift.created', data: { giftId: 'g_1', personId: 'd_1', amount: 25, date: '2026-12-01' } };
    const [gift] = await appTester(op.perform, heard);
    gift.id.should.equal('g_1');
    gift.amount.should.equal(25);

    // Already gone is what was asked for.
    nock(BASE).delete('/api/v1/webhooks/whe_1').reply(404, { error: 'not_found', message: 'This key has no such webhook.' });
    const off = bundle();
    off.subscribeData = { id: 'whe_1' };
    await appTester(op.performUnsubscribe, off);
  });

  it('fires the stage trigger once per change', async () => {
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/stage-changes')
      .query(true)
      .reply(200, {
        data: [
          { id: 'mv_2', personId: 'd_1', name: 'Margaret Chen', fromStage: 'cultivate', stage: 'solicit', changedAt: '2026-10-02T15:00:00.000Z' },
          { id: 'mv_1', personId: 'd_1', name: 'Margaret Chen', fromStage: 'prospect', stage: 'cultivate', changedAt: '2026-10-01T15:00:00.000Z' },
        ],
        limit: 100, offset: 0,
      });

    const results = await appTester(App.triggers.stageChanged.operation.perform, bundle());
    results.map(r => r.id).should.eql(['mv_2', 'mv_1']);
    results[0].fromStage.should.equal('cultivate');
    results[0].stage.should.equal('solicit');
  });

  it('reads on until people it has seen, and takes 500 at most the first time', async () => {
    const day = 86400000;
    const at = ago => new Date(Date.now() - ago).toISOString();
    const page = (n, ago) => ({ data: Array.from({ length: 100 }, (_, i) => ({ id: `d_${n}_${i}`, name: 'P', createdAt: at(ago) })) });
    const serve = agos => agos.forEach((ago, n) => nock(BASE).get('/api/v1/people').query(q => Number(q.offset) === n * 100 && q.imported === 'false').reply(200, page(n, ago)));
    serve([0, 0, 30 * day]);
    (await appTester(App.triggers.newPerson.operation.perform, bundle())).should.have.length(300);
    serve([30 * day, 30 * day, 30 * day, 30 * day, 30 * day]);
    const first = bundle();
    first.meta = { isPopulatingDedupe: true };
    (await appTester(App.triggers.newPerson.operation.perform, first)).should.have.length(500);
  });

  const gift = more => { const b = bundle(); b.inputData = { personId: 'd_1', amount: 250, date: '2026-10-01', idempotencyKey: 'row-7', ...more }; return b; };
  const refused = async b => { try { await appTester(App.creates.recordGift.operation.perform, b); } catch (e) { return e; } throw new Error('it was not refused'); };

  it('records a gift with its reference, and nothing without one', async () => {
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .post('/api/v1/gifts', body => body.personId === 'd_1' && body.amount === 250 && body.idempotencyKey === 'row-7')
      .reply(201, { data: { id: 'g_3', personId: 'd_1', amount: 250, date: '2026-10-01' } });
    const result = await appTester(App.creates.recordGift.operation.perform, gift());
    result.id.should.equal('g_3');
    result.duplicate.should.equal(false);
    // No call is made: nock would refuse one, in other words.
    (await refused(gift({ idempotencyKey: ' ' }))).message.should.match(/This gift needs a reference/);
  });

  it('stops for good on a question, and says a refusal in the server\'s words', async () => {
    nock(BASE).post('/api/v1/gifts').reply(202, { question: true, message: 'This looks like a gift Steward already has.' });
    const asked = await refused(gift());
    asked.name.should.equal('HaltedError');
    asked.message.should.match(/looks like a gift Steward already has/);
    nock(BASE).post('/api/v1/gifts').reply(422, { error: 'invalid_request', message: 'A gift needs a date as YYYY-MM-DD.' });
    const no = await refused(gift());
    no.name.should.not.equal('HaltedError');
    // Zapier's own error carries a sentence, a code and a status, and shows the sentence.
    JSON.parse(no.message).message.should.equal('A gift needs a date as YYYY-MM-DD.');
  });

  it('leaves a bad key and a full minute to Zapier', async () => {
    nock(BASE).post('/api/v1/gifts').reply(401, { error: 'invalid_api_key', message: 'That API key is not valid.' });
    (await refused(gift())).name.should.equal('ResponseError');
    nock(BASE).post('/api/v1/gifts').reply(429, { error: 'rate_limited', message: 'Wait.' }, { 'Retry-After': '30' });
    (await refused(gift())).name.should.equal('ThrottledError');
  });

  it('refuses an API host that would send the key somewhere private', () => {
    // The host is the one field an outsider types, so these are the request
    // forgery cases: each must throw rather than be called.
    for (const host of [
      'http://steward.example.org',      // not https
      'https://localhost',
      'https://127.0.0.1',
      'https://10.0.0.5',
      'https://192.168.1.9',
      'https://169.254.169.254',         // cloud metadata
      'https://metadata.google.internal',
      'https://steward.local',
      'https://user:pw@steward.example.org',
      'not a url',
      '',
    ]) {
      should.throws(() => assertSafeHost(host), /.+/, `expected ${host} to be refused`);
    }

    // And a real one still works, trimmed to its origin.
    assertSafeHost('https://steward.example.org/api/').should.equal('https://steward.example.org');
    assertSafeHost('https://www.stewardapp.dev')
      .should.equal('https://www.stewardapp.dev');
  });

  it('tells a write-only key how to fix the people dropdown', async () => {
    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/people')
      .query(true)
      .reply(403, { error: 'insufficient_scope', message: 'That key cannot read people.' });

    const b = bundle();
    b.meta = { page: 0 };
    let message = '';
    try {
      await appTester(App.triggers.personList.operation.perform, b);
    } catch (e) {
      message = e.message;
    }
    // Not Zapier's opaque 403: the two ways out, named.
    message.should.match(/Read people/);
    message.should.match(/Custom/);
  });

  it('has no API host field: every call goes to the one production host', () => {
    App.authentication.fields.map(f => f.key).should.eql(['apiKey']);
    BASE.should.equal('https://www.stewardapp.dev');
  });

  it('lists funds for the Fund dropdown, and tells a key without read:funds how to fix it', async () => {
    App.creates.recordGift.operation.inputFields.find(f => f.key === 'fundId').dynamic.should.equal('fundList.id.name');

    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/funds')
      .query(true)
      .reply(200, { data: [{ id: 'fund_1', name: 'Annual Fund' }], limit: 100, offset: 0 });
    const b = bundle();
    b.meta = { page: 0 };
    const funds = await appTester(App.triggers.fundList.operation.perform, b);
    funds.should.eql([{ id: 'fund_1', name: 'Annual Fund' }]);

    nock(BASE, { reqheaders: { 'x-api-key': KEY } })
      .get('/api/v1/funds')
      .query(true)
      .reply(403, { error: 'insufficient_scope', required: 'read:funds' });
    let message = '';
    try {
      await appTester(App.triggers.fundList.operation.perform, b);
    } catch (e) {
      message = e.message;
    }
    message.should.match(/Read funds/);
    message.should.match(/Custom/);
  });
});
