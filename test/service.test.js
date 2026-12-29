// node --test
const test = require('node:test'), assert = require('node:assert'), fake = require('./fake');
const MIN = 6e4, DAY = 864e5;
const signIn = (s, email = 'one@example.com') => { const c = s.call({ action: 'start', email }).challenge; return s.call({ action: 'verify', challenge: c, code: s.lastCode() }); };
const wrong = c => c === '000000' ? '111111' : '000000';

test('sign in, read, sign out', () => {
  const s = fake(); s.tabs.Data[0][0] = '{"level":"ok"}';
  const r = signIn(s, ' ONE@example.com ');
  assert.equal(r.ok, true); assert.equal(r.name, 'One');
  assert.deepEqual(s.call({ action: 'data', token: r.token }), { ok: true, name: 'One', data: { level: 'ok', mine: null, ask: [], askHint: '' } });
  assert.equal(s.call({ action: 'signout', token: r.token }).ok, true);
  assert.equal(s.call({ action: 'data', token: r.token }).error, 'signed_out');
});
test('unknown address: same answer, no email', () => {
  const s = fake(), a = s.call({ action: 'start', email: 'x@example.com' }), b = s.call({ action: 'start', email: 'one@example.com' });
  assert.deepEqual(Object.keys(a), Object.keys(b)); assert.equal(a.challenge.length, b.challenge.length);
  assert.equal(s.mail.length, 1); assert.equal(s.mail[0].to, 'one@example.com');
  assert.equal(s.call({ action: 'verify', challenge: a.challenge, code: s.lastCode() }).ok, false);
});
test('five wrong guesses kill the code', () => {
  const s = fake(), c = s.call({ action: 'start', email: 'one@example.com' }).challenge, code = s.lastCode();
  for (let i = 0; i < 5; i++) assert.equal(s.call({ action: 'verify', challenge: c, code: wrong(code) }).ok, false);
  assert.equal(s.call({ action: 'verify', challenge: c, code }).ok, false);
});
test('a code works once, for 10 minutes, and only for its own request', () => {
  const s = fake(), c = s.call({ action: 'start', email: 'one@example.com' }).challenge, code = s.lastCode();
  assert.equal(s.call({ action: 'verify', challenge: 'other', code }).ok, false);
  assert.equal(s.call({ action: 'verify', challenge: c, code }).ok, true);
  assert.equal(s.call({ action: 'verify', challenge: c, code }).ok, false);
  const d = s.call({ action: 'start', email: 'one@example.com' }).challenge; s.clock.shift = 11 * MIN;
  assert.equal(s.call({ action: 'verify', challenge: d, code: s.lastCode() }).ok, false);
});
test('email limits: 3 per 10 minutes, 8 per day, per person', () => {
  const s = fake(), go = e => s.call({ action: 'start', email: e });
  for (let i = 0; i < 6; i++) go('one@example.com');
  assert.equal(s.mail.length, 3);
  go('two@example.com'); assert.equal(s.mail.length, 4);
  for (let i = 1; i < 12; i++) { s.clock.shift = i * 11 * MIN; go('one@example.com'); }
  assert.equal(s.mail.filter(m => m.to === 'one@example.com').length, 8);
  s.clock.shift = 2 * DAY; go('one@example.com');
  assert.equal(s.mail.filter(m => m.to === 'one@example.com').length, 9);
});
test('a device expires after 90 unused days, and use extends it', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; const { token } = signIn(s);
  s.clock.shift = 80 * DAY; assert.equal(s.call({ action: 'data', token }).ok, true);
  s.clock.shift = 160 * DAY; assert.equal(s.call({ action: 'data', token }).ok, true);
  s.clock.shift = 251 * DAY; assert.equal(s.call({ action: 'data', token }).error, 'signed_out');
});
test('removing a person locks out all their devices, not the other person', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; const a = signIn(s), b = signIn(s, 'two@example.com');
  s.tabs.Access.splice(1, 1);
  assert.equal(s.call({ action: 'data', token: a.token }).error, 'signed_out');
  assert.equal(s.call({ action: 'data', token: b.token }).ok, true);
});
test('nothing stored reveals a code or key; junk requests are refused', () => {
  const s = fake(); s.call({ action: 'start', email: 'one@example.com' });
  assert.ok(!JSON.stringify(s.props).includes('"' + s.lastCode() + '"'));
  const { token } = signIn(s); assert.ok(!JSON.stringify([s.props, s.tabs]).includes(token));
  for (const t of ['', 'x', 'null', '{"action":"constructor"}', '{"action":"toString"}', '{"action":"data"}', '{"action":"data","token":{}}', 'a'.repeat(3000)])
    assert.equal(JSON.parse(s.post(t)).ok, false);
  assert.equal(signIn(s).ok, true, 'lock is released after errors');
});
test('codes can go to a different mailbox', () => {
  const s = fake(); s.tabs.Access[2][2] = 'other@example.net'; s.tabs.Data[0][0] = '{}';
  const r = signIn(s, 'two@example.com');
  assert.equal(s.mail[0].to, 'other@example.net'); assert.equal(r.name, 'Two');
  assert.equal(s.call({ action: 'start', email: 'other@example.net' }).ok, true); assert.equal(s.mail.length, 1);
});
test('each person gets only their own personal section', () => {
  const s = fake(); s.tabs.Data[0][0] = '{"mine":{"head":"leaked"}}';
  s.tabs.Personal.push(['ONE@example.com', '{"head":"for one"}']);
  const a = signIn(s), b = signIn(s, 'two@example.com');
  assert.equal(s.call({ action: 'data', token: a.token }).data.mine.head, 'for one');
  const r = s.call({ action: 'data', token: b.token, email: 'one@example.com' });
  assert.equal(r.data.mine, null); assert.ok(!JSON.stringify(r).includes('for one'));
  s.tabs.Personal.push(['two@example.com', '{"head":"for two"}']);
  assert.ok(!JSON.stringify(s.call({ action: 'data', token: a.token })).includes('for two'));
});

const ask = (s, id, who, version = 1, status = 'open', extra = {}) => s.tabs.Decisions.push([id, who, version, status, JSON.stringify({ q: 'Q ' + id, options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], rec: 'a', ...extra })]);
const both = 'One@example.com, two@example.com';
const list = (s, token) => s.call({ action: 'data', token }).data.ask;
test('decisions reach only the people they are for, and only while open', () => {
  const s = fake(); s.tabs.Data[0][0] = '{"ask":[{"q":"leaked"}]}';
  ask(s, 'd1', 'one@example.com', 1, 'open', { secret: 'internal' }); ask(s, 'd2', both); ask(s, 'd3', both, 1, 'closed'); ask(s, 'd4', '');
  s.tabs.Decisions.push(['d5', both, 1, 'open', 'not json']);
  const a = signIn(s), b = signIn(s, 'two@example.com');
  assert.deepEqual(list(s, a.token).map(d => d.id), ['d1', 'd2']);
  const r = s.call({ action: 'data', token: b.token });
  assert.deepEqual(r.data.ask.map(d => d.id), ['d2']); assert.ok(!/d1|leaked/.test(JSON.stringify(r)));
  assert.ok(!JSON.stringify(list(s, a.token)).includes('internal'));
  assert.equal(s.call({ action: 'answer', token: b.token, id: 'd1', version: 1, choice: 'a' }).error, 'changed');
  assert.equal(s.call({ action: 'answer', token: b.token, id: 'd3', version: 1, choice: 'a' }).error, 'changed');
  assert.equal(s.tabs.Answers.length, 1);
});
test('two people: waiting, agreed, talk, and never the other choice', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; ask(s, 'd1', both);
  const a = signIn(s), b = signIn(s, 'two@example.com'), say = (t, choice) => s.call({ action: 'answer', token: t, id: 'd1', version: 1, choice });
  assert.equal(say(a.token, 'b').ask[0].state, 'waiting');
  const seen = list(s, b.token)[0]; assert.equal(seen.state, 'open'); assert.equal(seen.mine, null);
  assert.equal(say(b.token, 'a').ask[0].state, 'talk'); assert.equal(list(s, a.token)[0].mine, 'b');
  assert.equal(say(b.token, 'b').ask[0].state, 'agreed'); assert.equal(s.tabs.Answers.length, 3, 'a changed answer replaces the old one');
  say(a.token, 'talk'); assert.equal(say(b.token, 'talk').ask[0].state, 'talk', 'both wanting to talk is not an agreement');
});
test('answers: one person is enough alone, bad ones are refused, new wording asks again', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; ask(s, 'd1', 'one@example.com'); const { token } = signIn(s);
  const say = o => s.call({ action: 'answer', token, id: 'd1', version: 1, choice: 'a', ...o });
  for (const o of [{ choice: 'z' }, { choice: null }, { choice: ['a'] }, { version: 2 }, { id: 'nope' }, { token: 'x'.repeat(64) }]) assert.equal(say(o).ok, false);
  assert.equal(s.tabs.Answers.length, 1); assert.equal(say({}).ask[0].state, 'agreed');
  s.tabs.Decisions[1][2] = 2; assert.equal(list(s, token)[0].state, 'open'); assert.equal(say({}).error, 'changed');
});
test('written replies: kept as text, private, limited, and never a formula', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; s.tabs.Access[1][3] = 'Two can read this.';
  ask(s, 'd1', both, 1, 'open', { options: [{ key: 'a', label: 'A' }, { key: 'own', label: 'Mine', open: true }] });
  const a = signIn(s), b = signIn(s, 'two@example.com'), say = (t, choice, note) => s.call({ action: 'answer', token: t, id: 'd1', version: 1, choice, note });
  for (const x of [undefined, null, 5, {}, '   ']) assert.equal(say(a.token, 'own', x).ok, false);
  assert.equal(say(a.token, 'talk', '=IMPORTXML("x")').ask[0].note, '=IMPORTXML("x")');
  assert.ok(!/^[=+\-@]/.test(s.tabs.Answers[1][5]));
  assert.ok(!JSON.stringify(s.call({ action: 'data', token: b.token })).includes('IMPORTXML'));
  assert.equal(say(a.token, 'a', 'x'.repeat(900)).ask[0].note.length, 600);
  assert.equal(say(a.token, 'own', 'one\ntwo\u0000').ask[0].note, 'one\ntwo');
  assert.equal(say(b.token, 'own', 'other').ask[0].state, 'talk');
  assert.equal(say(b.token, 'a').ask[0].note, '');
  assert.equal(s.call({ action: 'data', token: a.token }).data.askHint, 'Two can read this.');
});
