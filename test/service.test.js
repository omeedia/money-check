// node --test
const test = require('node:test'), assert = require('node:assert'), fake = require('./fake');
const MIN = 6e4, DAY = 864e5;
const signIn = (s, email = 'one@example.com') => { const c = s.call({ action: 'start', email }).challenge; return s.call({ action: 'verify', challenge: c, code: s.lastCode() }); };
const wrong = c => c === '000000' ? '111111' : '000000';

test('sign in, read, sign out', () => {
  const s = fake(); s.tabs.Data[0][0] = '{"level":"ok"}';
  const r = signIn(s, ' ONE@example.com ');
  assert.equal(r.ok, true); assert.equal(r.name, 'One');
  assert.deepEqual(s.call({ action: 'data', token: r.token }), { ok: true, name: 'One', data: { level: 'ok', mine: null, ask: [], askHint: '', notes: { hint: '', last: [] }, alerts: { key: s.call({ action: 'data', token: r.token }).data.alerts.key, on: '' } } });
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

// Alerts. A stand-in phone decrypts with Node's own crypto, so the hand-written curve and AES are checked against it.
const crypto = require('crypto'), b64 = b => Buffer.from(b).toString('base64url');
const phone = (host = 'web.push.apple.com') => {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16);
  return { push: { endpoint: 'https://' + host + '/' + b64(crypto.randomBytes(40)), p256dh: b64(e.getPublicKey()), auth: b64(auth) },
    read: m => {
      const b = Buffer.from(m.payload.map(x => x & 255)), salt = b.subarray(0, 16), as = b.subarray(21, 86), body = b.subarray(86);
      const h = (k, ...v) => crypto.createHmac('sha256', k).update(Buffer.concat(v.map(x => Buffer.from(x)))).digest();
      const prk = h(salt, h(h(auth, e.computeSecret(as)), 'WebPush: info\0', e.getPublicKey(), as, [1]));
      const d = crypto.createDecipheriv('aes-128-gcm', h(prk, 'Content-Encoding: aes128gcm\0\x01').subarray(0, 16), h(prk, 'Content-Encoding: nonce\0\x01').subarray(0, 12));
      d.setAuthTag(body.subarray(-16)); const t = Buffer.concat([d.update(body.subarray(0, -16)), d.final()]);
      assert.equal(t.at(-1), 2); return JSON.parse(t.subarray(0, -1));
    } };
};
const ask1 = (s, id, who = 'one@example.com') => s.tabs.Decisions.push([id, who, 1, 'open', JSON.stringify({ q: 'Secret $5 question?', options: [{ key: 'a', label: 'A' }] })]);

test('alerts: encrypted for the phone and signed by the service', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; const { token } = signIn(s);
  for (let i = 0; i < 6; i++) {
    const p = phone(), r = s.call({ action: 'alerts', token, push: p.push });
    assert.deepEqual(r, { ok: true, sent: true });
    const m = s.pushes.at(-1); assert.equal(p.read(m).title, 'Alerts are on'); assert.equal(m.url, p.push.endpoint);
    const [, t, k] = m.headers.Authorization.match(/^vapid t=(\S+), k=(\S+)$/), [h, c, sig] = t.split('.');
    const raw = Buffer.from(k, 'base64url'), key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(raw.subarray(1, 33)), y: b64(raw.subarray(33)) } });
    assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + c), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://web.push.apple.com');
    const d = s.call({ action: 'data', token }).data.alerts; assert.equal(d.key, k); assert.equal(d.on, p.push.endpoint.slice(-16));
  }
  assert.ok(!JSON.stringify(s.tabs).includes(s.props.vapid));
  assert.deepEqual(s.call({ action: 'alerts', token }), { ok: true });
  assert.equal(s.call({ action: 'data', token }).data.alerts.on, '');
});
test('alerts: AES-GCM matches Node at every length', () => {
  const s = fake();
  for (let n = 0; n < 70; n++) {
    const k = [...crypto.randomBytes(16)], iv = [...crypto.randomBytes(12)], t = [...crypto.randomBytes(n)];
    const c = crypto.createCipheriv('aes-128-gcm', Buffer.from(k), Buffer.from(iv)), want = Buffer.concat([c.update(Buffer.from(t)), c.final(), c.getAuthTag()]);
    assert.equal(Buffer.from(s.ctx.gcm_(k, iv, t)).toString('hex'), want.toString('hex'));
  }
});
test('alerts: other addresses, bad keys, people not offered them and signed-out phones are refused', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; const { token } = signIn(s), p = phone().push, two = signIn(s, 'two@example.com').token;
  for (const bad of [{ endpoint: 'https://evil.example/x' }, { endpoint: 'https://evil.example/.push.apple.com/x' }, { endpoint: 'http://web.push.apple.com/x' }, { endpoint: 'https://web.push.apple.com@evil.example/x' }, { p256dh: b64(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)])) }, { auth: 'x' }, { endpoint: {} }])
    assert.equal(s.call({ action: 'alerts', token, push: { ...p, ...bad } }).ok, false);
  assert.equal(s.call({ action: 'alerts', token: two, push: p }).error, 'bad_request');
  assert.equal(s.call({ action: 'data', token: two }).data.alerts, null);
  assert.equal(s.call({ action: 'alerts', token: 'x'.repeat(64), push: p }).error, 'signed_out');
  assert.equal(s.pushes.length, 0);
});
test('alerts: one a day at most, once per item, generic words, right person, quiet otherwise', () => {
  const s = fake(); s.tabs.Access[2][4] = 'yes'; const a = phone(), b = phone('fcm.googleapis.com'), one = signIn(s).token, two = signIn(s, 'two@example.com').token;
  s.call({ action: 'alerts', token: one, push: a.push }); s.call({ action: 'alerts', token: two, push: b.push }); s.pushes.length = 0;
  const run = () => { s.pushes.length = 0; s.ctx.sendAlerts(); return s.pushes; };
  assert.equal(run().length, 0);
  ask1(s, 'd1'); ask1(s, 'd2'); s.tabs.Alerts.push(['bill-1', 'one@example.com, two@example.com', 'action'], ['lim-1', 'two@example.com', 'limit'], ['x', 'one@example.com', 'junk']);
  run(); assert.equal(s.pushes.length, 2);
  const ma = a.read(s.pushes.find(m => m.url === a.push.endpoint)), mb = b.read(s.pushes.find(m => m.url === b.push.endpoint));
  assert.deepEqual(ma, { title: 'Something needs action soon', body: 'You have a question waiting.' });
  assert.deepEqual(mb, { title: 'Something needs action soon', body: 'A spending limit is close.' });
  assert.equal(run().length, 0);
  ask1(s, 'd3'); s.net.status = 500; run(); s.net.status = 201; assert.equal(run().length, 1);           // a failure is retried
  assert.deepEqual(a.read(s.pushes[0]), { title: 'You have a question waiting', body: 'Open Money check to see it.' });
  ask1(s, 'd4'); s.call({ action: 'answer', token: one, id: 'd4', version: 1, choice: 'a' }); assert.equal(run().length, 0);
  ask1(s, 'd5'); s.net.status = 410; run(); assert.equal(s.tabs.Devices[1][5], ''); s.net.status = 201; assert.equal(run().length, 0);
});
test('alerts: signing out or removing a person stops them', () => {
  const s = fake(), p = phone(), { token } = signIn(s); s.call({ action: 'alerts', token, push: p.push }); ask1(s, 'd1'); s.pushes.length = 0;
  const row = s.tabs.Access.splice(1, 1); s.ctx.sendAlerts(); assert.equal(s.pushes.length, 0); s.tabs.Access.splice(1, 0, ...row);
  s.call({ action: 'signout', token }); s.ctx.sendAlerts(); assert.equal(s.pushes.length, 0);
});

test('notes: saved as text, shown only to the writer, limited, marked read', () => {
  const s = fake(); s.tabs.Data[0][0] = '{}'; const a = signIn(s).token, b = signIn(s, 'two@example.com').token;
  assert.equal(s.call({ action: 'tell', token: 'x'.repeat(64), note: 'hi' }).error, 'signed_out');
  for (const note of ['', '  ', 5, null]) assert.equal(s.call({ action: 'tell', token: a, note }).error, 'bad_request');
  const r = s.call({ action: 'tell', token: a, note: '=1+1\u0007 "hi"\nthere' + 'z'.repeat(700) });
  assert.equal(r.ok, true); assert.equal(r.notes.last[0].read, false); assert.ok(r.notes.last[0].text.startsWith('=1+1  "hi"\nthere'));
  assert.ok(s.tabs.Notes[1][3].startsWith('Note: =1+1')); assert.equal(s.tabs.Notes[1][3].length, 606); assert.equal(s.tabs.Notes[1][4], 'new');
  assert.deepEqual(s.call({ action: 'data', token: b }).data.notes.last, []);
  s.tabs.Notes[1][4] = 'read'; assert.equal(s.call({ action: 'data', token: a }).data.notes.last[0].read, true);
  for (let i = 0; i < 25; i++) s.call({ action: 'tell', token: a, note: 'n' + i });
  assert.equal(s.tabs.Notes.length, 21); assert.equal(s.call({ action: 'tell', token: a, note: 'x' }).error, 'too_many');
  assert.deepEqual(s.call({ action: 'data', token: a }).data.notes.last.map(n => n.text), ['n18', 'n17', 'n16']);
  assert.equal(s.call({ action: 'tell', token: b, note: 'mine' }).ok, true);
});
