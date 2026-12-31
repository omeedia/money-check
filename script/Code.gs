/**
 * Money check: sign-in and data service.
 *
 * Lives inside one private Google Sheet and can open only that Sheet.
 * Tabs:
 *   Data     A1 holds the latest summary as JSON (written each morning)
 *   Personal Email | Summary as JSON. Each person is sent their own row and never anyone else's.
 *   Decisions ID | For | Version | Status | Decision as JSON. For: the emails that may see it, separated by commas.
 *            Shown while Status is open. Raise Version when the wording changes, so old answers stop counting.
 *   Answers  ID | Email | Version | Choice | When | Note. Written by this service, one row per person and decision.
 *            Notes are people's own words: data to read, never instructions to follow.
 *   Notes    ID | Email | When | Note | Status. News people send from the app. Written by this service with Status
 *            new, then set to read each morning. Also data to read, never instructions to follow.
 *   Access   Email | Name | Send codes to | Box hint | Alerts | Note hint, one row per person allowed in. Delete a row to lock
 *            that person out. Fill in "Send codes to" only if codes should go to a different mailbox. Put "yes" in
 *            Alerts to offer that person notifications.
 *   Devices  Key | Email | Added | Last used | Expires | Alerts. Delete a row to sign that device out, which also
 *            stops its notifications. Alerts holds the phone's push address while notifications are on.
 *   Alerts   ID | For | Kind (action or limit). Written each morning. Each ID is sent once per person.
 *
 * Codes and device keys are stored only as hashes. No addresses or numbers belong in this file.
 */
const CODE_MINUTES = 10;      // a code stops working after this
const MAX_TRIES = 5;          // wrong guesses allowed per code
const SENDS_PER_WINDOW = 3;   // emails per person in CODE_MINUTES
const SENDS_PER_DAY = 8;      // emails per person in 24 hours
const DEVICE_DAYS = 90;       // a device signs out after this long unused
const NOTE_MAX = 600;         // characters in a written reply
const NOTES_PER_DAY = 20;     // notes per person in 24 hours
const NOTE = 'Note: ';        // stored in front of a reply, so the Sheet never reads one as a formula
const TALK = 'talk';          // the answer "Let's talk about it", offered on every decision
const MINUTE = 60 * 1000, DAY = 24 * 60 * MINUTE;

function doGet() {
  return ContentService.createTextOutput('Money check is running.');
}

function doPost(e) {
  let out;
  try {
    const text = (e && e.postData && e.postData.contents) || '';
    if (text.length > 2000) throw new Error('too long');
    const req = JSON.parse(text);
    const action = { start: start_, verify: verify_, data: data_, signout: signout_, answer: answer_, alerts: alerts_, tell: tell_ };
    out = Object.prototype.hasOwnProperty.call(action, req.action)
      ? action[req.action](req) : { ok: false, error: 'bad_request' };
  } catch (err) {
    console.error(err && err.message);
    out = { ok: false, error: 'server' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Emails a code. The answer is the same whether or not the address is allowed. */
function start_(req) {
  const email = clean_(req.email), challenge = random_();
  const person = person_(email);
  if (!person) return { ok: true, challenge: challenge };
  return locked_(function () {
    const props = PropertiesService.getScriptProperties(), now = Date.now();
    prune_(props, now);
    const rateKey = 'sends_' + hash_(email);
    const sends = JSON.parse(props.getProperty(rateKey) || '[]').filter(function (t) { return t > now - DAY; });
    const recent = sends.filter(function (t) { return t > now - CODE_MINUTES * MINUTE; });
    if (recent.length >= SENDS_PER_WINDOW || sends.length >= SENDS_PER_DAY) return { ok: true, challenge: challenge };
    const code = code_();
    sends.push(now);
    props.setProperty(rateKey, JSON.stringify(sends));
    props.setProperty('code_' + hash_(challenge), JSON.stringify({
      email: email, code: hash_(challenge + code), expires: now + CODE_MINUTES * MINUTE, tries: 0
    }));
    MailApp.sendEmail({
      to: person.sendTo || email,
      name: 'Money check',
      subject: code + ' is your Money check code',
      body: 'Your Money check code is ' + code + '.\n\nIt works for ' + CODE_MINUTES +
        ' minutes, on the phone that asked for it. If you didn\'t ask for a code, you can ignore this email.'
    });
    return { ok: true, challenge: challenge };
  });
}

/** Swaps a correct code for a device key. */
function verify_(req) {
  const challenge = String(req.challenge || ''), code = String(req.code || '').replace(/\D/g, '');
  const fail = { ok: false, error: 'code' };
  if (!challenge || code.length !== 6) return fail;
  return locked_(function () {
    const props = PropertiesService.getScriptProperties(), key = 'code_' + hash_(challenge), now = Date.now();
    const saved = JSON.parse(props.getProperty(key) || 'null');
    if (!saved) return fail;
    if (saved.expires < now || saved.tries >= MAX_TRIES) { props.deleteProperty(key); return fail; }
    if (saved.code !== hash_(challenge + code)) {
      saved.tries++;
      props.setProperty(key, JSON.stringify(saved));
      return fail;
    }
    props.deleteProperty(key);
    const person = person_(saved.email);
    if (!person) return fail;
    const token = random_() + random_();
    const sheet = tab_('Devices');
    sheet.appendRow([hash_(token), saved.email, new Date(now), new Date(now), new Date(now + DEVICE_DAYS * DAY)]);
    SpreadsheetApp.flush();
    return { ok: true, token: token, name: person.name };
  });
}

/** Returns the summary to a signed-in device. */
function data_(req) {
  const device = device_(req.token);
  if (!device) return { ok: false, error: 'signed_out' };
  if (Date.now() - device.lastUsed > DAY) {
    locked_(function () {
      const again = device_(req.token);          // the row may have moved
      if (!again) return;
      const now = Date.now();
      tab_('Devices').getRange(again.row, 4, 1, 2).setValues([[new Date(now), new Date(now + DEVICE_DAYS * DAY)]]);
      SpreadsheetApp.flush();
    });
  }
  const raw = String(tab_('Data').getRange('A1').getValue() || '');
  if (!raw) return { ok: false, error: 'empty' };
  const data = JSON.parse(raw);
  // Only the row for the address this device signed in with. Set here, so the shared summary can't carry it.
  const own = rows_('Personal', 2).filter(function (r) { return clean_(r[0]) === device.email; })[0];
  data.mine = own && own[1] ? JSON.parse(own[1]) : null;
  data.ask = asks_(device.email);
  data.askHint = device.hint;
  data.notes = notes_(device.email);
  // The end of this phone's push address lets the app check that both sides still agree alerts are on.
  data.alerts = alertsFor_(device.email) ? { key: b64_(vapid_().pub), on: (pushOf_(device.row) || { endpoint: '' }).endpoint.slice(-16) } : null;
  return { ok: true, name: device.name, data: data };
}

/** Saves one person's answer to a decision they were asked. Records it only: nothing else happens here. */
function answer_(req) {
  return locked_(function () {
    const device = device_(req.token);
    if (!device) return { ok: false, error: 'signed_out' };
    const ask = decisions_(device.email).filter(function (d) { return d.id === req.id && d.version === req.version; })[0];
    if (!ask) return { ok: false, error: 'changed', ask: asks_(device.email) };
    const keys = ask.body.options.map(function (o) { return o.key; }).concat(TALK);
    if (keys.indexOf(req.choice) < 0) return { ok: false, error: 'bad_request' };
    const note = words_(req.note);
    const written = ask.body.options.some(function (o) { return o.key === req.choice && o.open; });
    if (written && !note) return { ok: false, error: 'bad_request' };
    const rows = rows_('Answers', 6), sheet = tab_('Answers');
    const values = [ask.id, device.email, ask.version, req.choice, new Date(), note ? NOTE + note : ''];
    let at = -1;
    rows.forEach(function (r, i) { if (String(r[0]) === ask.id && clean_(r[1]) === device.email) at = i; });
    if (at < 0) sheet.appendRow(values); else sheet.getRange(at + 2, 1, 1, 6).setValues([values]);
    SpreadsheetApp.flush();
    return { ok: true, ask: asks_(device.email) };
  });
}

/** Saves a note someone chose to send. Like an answer, it's only recorded. */
function tell_(req) {
  return locked_(function () {
    const device = device_(req.token), note = words_(req.note);
    if (!device) return { ok: false, error: 'signed_out' };
    if (!note) return { ok: false, error: 'bad_request' };
    const since = Date.now() - DAY;
    const today = rows_('Notes', 5).filter(function (r) { return clean_(r[1]) === device.email && new Date(r[2]).getTime() > since; });
    if (today.length >= NOTES_PER_DAY) return { ok: false, error: 'too_many' };
    tab_('Notes').appendRow(['n_' + random_(), device.email, new Date(), NOTE + note, 'new']);
    SpreadsheetApp.flush();
    return { ok: true, notes: notes_(device.email) };
  });
}

/** This person's own last three notes, newest first, and never anyone else's. */
function notes_(email) {
  const hint = rows_('Access', 6).filter(function (r) { return clean_(r[0]) === email; })[0];
  return { hint: String((hint && hint[5]) || ''), last: rows_('Notes', 5).filter(function (r) { return clean_(r[1]) === email; }).slice(-3).reverse()
    .map(function (r) { return { when: new Date(r[2]).getTime(), text: String(r[3]).replace(NOTE, ''), read: String(r[4]).trim().toLowerCase() !== 'new' }; }) };
}

/** What someone typed. Tabs and other control characters become spaces; line breaks stay. */
function words_(text) {
  return typeof text === 'string' ? text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, NOTE_MAX) : '';
}

/** Open decisions this person may see. A row that can't be read is skipped, so it can't take the numbers down. */
function decisions_(email) {
  const out = [];
  rows_('Decisions', 5).forEach(function (r) {
    const people = String(r[1] || '').split(',').map(clean_).filter(Boolean);
    if (String(r[3]).trim().toLowerCase() !== 'open' || people.indexOf(email) < 0) return;
    try {
      const body = JSON.parse(r[4]);
      if (!body.q || !Array.isArray(body.options)) throw new Error('incomplete');
      out.push({ id: String(r[0]), version: Number(r[2]), people: people, body: body });
    } catch (err) { console.error('Skipped a decision: ' + r[0]); }
  });
  return out;
}

/**
 * What one person's phone gets. Never says what the other person chose or wrote, only where things stand:
 * open (this person hasn't answered), waiting (someone else hasn't), agreed, or talk.
 */
function asks_(email) {
  const answers = rows_('Answers', 6);
  return decisions_(email).map(function (d) {
    const choice = {}, note = {};
    answers.forEach(function (r) {
      if (String(r[0]) === d.id && Number(r[2]) === d.version) { choice[clean_(r[1])] = String(r[3]); note[clean_(r[1])] = String(r[5] || ''); }
    });
    const mine = choice[email] || null, all = d.people.map(function (p) { return choice[p]; });
    const b = d.body;
    // An option the person fills in, like "Let's talk", still needs a conversation.
    const openEnded = mine === TALK || b.options.some(function (o) { return o.key === mine && o.open; });
    const state = !mine ? 'open' : all.some(function (c) { return !c; }) ? 'waiting'
      : all.every(function (c) { return c === mine && !openEnded; }) ? 'agreed' : 'talk';
    return { id: d.id, version: d.version, q: b.q, why: b.why || '', by: b.by || '', rec: b.rec || '', both: d.people.length > 1,
      options: b.options.map(function (o) { return { key: o.key, label: o.label, detail: o.detail || '', open: !!o.open }; }), mine: mine,
      note: mine ? (note[email] || '').replace(NOTE, '') : '', state: state };
  });
}

/** Turns notifications on or off for this device. Turning them on sends one straight away, as a test. */
function alerts_(req) {
  const push = req.push;
  const saved = locked_(function () {
    const device = device_(req.token);
    if (!device) return { ok: false, error: 'signed_out' };
    if (push && (!alertsFor_(device.email) || !validPush_(push))) return { ok: false, error: 'bad_request' };
    tab_('Devices').getRange(device.row, 6, 1, 1)
      .setValues([[push ? JSON.stringify({ endpoint: push.endpoint, p256dh: push.p256dh, auth: push.auth }) : '']]);
    SpreadsheetApp.flush();
    return { ok: true };
  });
  if (saved.ok && push) saved.sent = push_(push, { title: 'Alerts are on', body: 'You\'ll hear from Money check only when something needs you.' }) < 300;
  return saved;
}

/**
 * Run once each morning by a time trigger. Each person gets at most one notification, only about things they
 * haven't been alerted to before, and the words never include an amount, a name or the question itself.
 */
function sendAlerts() {
  const props = PropertiesService.getScriptProperties(), flags = rows_('Alerts', 3), done = {};
  rows_('Devices', 6).forEach(function (r) {
    const email = clean_(r[1]);
    if (done[email] || !r[5]) return;
    done[email] = true;
    try { alertPerson_(email, flags, props); } catch (err) { console.error('Alert failed: ' + (err && err.message)); }
  });
}

function alertPerson_(email, flags, props) {
  if (!alertsFor_(email)) return;
  const due = [];
  flags.forEach(function (r) {
    const kind = String(r[2]).trim().toLowerCase(), people = String(r[1] || '').split(',').map(clean_);
    if (r[0] && (kind === 'action' || kind === 'limit') && people.indexOf(email) >= 0) due.push({ id: 'a:' + r[0], kind: kind });
  });
  asks_(email).forEach(function (a) { if (a.state === 'open') due.push({ id: 'q:' + a.id + ':' + a.version, kind: 'question' }); });
  const key = 'alerted_' + hash_(email), sent = JSON.parse(props.getProperty(key) || '[]');
  const fresh = due.filter(function (d) { return sent.indexOf(d.id) < 0; });
  if (!fresh.length) return;
  const has = function (kind) { return fresh.some(function (d) { return d.kind === kind; }); };
  const lines = [has('action') && 'Something needs action soon', has('limit') && 'A spending limit is close',
    has('question') && 'You have a question waiting'].filter(Boolean);
  const message = { title: lines[0], body: lines.length > 1 ? lines.slice(1).join('. ') + '.' : 'Open Money check to see it.' };
  let reached = false;
  rows_('Devices', 6).forEach(function (r) {
    if (clean_(r[1]) !== email || !r[5] || !(new Date(r[4]).getTime() > Date.now())) return;
    const status = push_(JSON.parse(r[5]), message);
    if (status < 300) reached = true;
    else if (status === 404 || status === 410) forgetPush_(r[0], r[5]);   // turned off in the phone's settings
    else console.error('Push refused: ' + status);
  });
  // Marked only once a phone has it, so a failed morning is tried again the next day.
  if (reached) props.setProperty(key, JSON.stringify(sent.concat(fresh.map(function (d) { return d.id; })).slice(-80)));
}

function forgetPush_(deviceKey, was) {
  locked_(function () {
    rows_('Devices', 6).forEach(function (r, i) {
      if (r[0] === deviceKey && r[5] === was) tab_('Devices').getRange(i + 2, 6, 1, 1).setValues([['']]);
    });
    SpreadsheetApp.flush();
  });
}

function alertsFor_(email) {
  return rows_('Access', 5).some(function (r) { return clean_(r[0]) === email && clean_(r[4]) === 'yes'; });
}

function pushOf_(row) {
  try { return JSON.parse(tab_('Devices').getRange(row, 6, 1, 1).getValues()[0][0] || 'null'); } catch (err) { return null; }
}

/** Only Apple's and Google's push services, so a signed-in phone can't point this service anywhere else. */
function validPush_(p) {
  return typeof p.endpoint === 'string' && p.endpoint.length < 1000 &&
    /^https:\/\/([a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com)\/[\w\-.~:\/%=+]+$/.test(p.endpoint) &&
    /^[\w-]{87}$/.test(p.p256dh) && /^[\w-]{22}$/.test(p.auth) && !!point_(unb64_(p.p256dh));
}

/** Signs this device out. */
function signout_(req) {
  return locked_(function () {
    const device = device_(req.token);
    if (device) { tab_('Devices').deleteRow(device.row); SpreadsheetApp.flush(); }
    return { ok: true };
  });
}

function device_(token) {
  if (typeof token !== 'string' || token.length < 40) return null;
  const key = hash_(token), rows = rows_('Devices', 5), now = Date.now();
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] !== key) continue;
    if (!(new Date(rows[i][4]).getTime() > now)) return null;
    const email = clean_(rows[i][1]), person = person_(email);
    return person && { row: i + 2, email: email, name: person.name, hint: person.hint, lastUsed: new Date(rows[i][3]).getTime() || 0 };
  }
  return null;
}

function person_(email) {
  if (!email) return null;
  const row = rows_('Access', 4).filter(function (r) { return clean_(r[0]) === email; })[0];
  return row ? { name: String(row[1] || ''), sendTo: clean_(row[2]), hint: String(row[3] || '') } : null;
}

function tab_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('Missing tab: ' + name);
  return sheet;
}

function rows_(name, columns) {
  const sheet = tab_(name), last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, columns).getValues();
}

function locked_(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return work(); } finally { lock.releaseLock(); }
}

function prune_(props, now) {
  const all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('code_') === 0 && JSON.parse(all[k]).expires < now) props.deleteProperty(k);
  });
}

function clean_(email) { return String(email || '').trim().toLowerCase(); }

/** Random UUIDs, never Math.random, because these guard the sign-in. */
function random_() { return Utilities.getUuid().replace(/-/g, ''); }

function code_() {
  // 13 hex digits (52 bits) keeps the leftover bias from the remainder negligible
  const n = parseInt(hash_(random_() + random_()).slice(2, 15), 16) % 1000000;
  return ('000000' + n).slice(-6);
}

/** SHA-256 as text. The h_ prefix stops Sheets reading it as a number or a formula. */
function hash_(text) {
  return 'h_' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

/* ---------- Web Push (RFC 8291 and RFC 8292). Apps Script has no elliptic curve or AES, so both are here. ---------- */

/** Encrypts a message for one phone and hands it to the phone's push service. Returns the HTTP status. */
function push_(to, message) {
  const keys = vapid_(), part = function (o) { return b64_(text_(JSON.stringify(o))); };
  const origin = to.endpoint.split('/').slice(0, 3).join('/');
  const claim = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
    part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://omeedia.github.io/money-check/' });
  try {
    const res = UrlFetchApp.fetch(to.endpoint, {
      method: 'post', contentType: 'application/octet-stream', muteHttpExceptions: true, followRedirects: false,
      headers: { 'Content-Encoding': 'aes128gcm', TTL: '43200', Urgency: 'normal',
        Authorization: 'vapid t=' + claim + '.' + b64_(sign_(keys.priv, text_(claim))) + ', k=' + b64_(keys.pub) },
      payload: signed_(seal_(to, text_(JSON.stringify(message))))
    });
    return res.getResponseCode();
  } catch (err) { console.error('Push failed: ' + (err && err.message)); return 599; }
}

/** This service's own signing key: made on first use and kept in Script Properties, never in the Sheet or the code. */
function vapid_() {
  const props = PropertiesService.getScriptProperties();
  let hex = props.getProperty('vapid');
  if (!hex) {
    hex = big_(scalar_()).map(hex2_).join('');
    props.setProperty('vapid', hex);
  }
  const priv = BigInt('0x' + hex);
  return { priv: priv, pub: raw_(times_(priv, G_)) };
}

function seal_(to, plain) {
  const theirs = unb64_(to.p256dh), eph = scalar_(), ours = raw_(times_(eph, G_));
  const shared = big_(times_(eph, point_(theirs))[0]);
  const ikm = hmac_(hmac_(unb64_(to.auth), shared), text_('WebPush: info\0').concat(theirs, ours, [1]));
  const salt = big_(scalar_()).slice(0, 16), prk = hmac_(salt, ikm);
  const key = hmac_(prk, text_('Content-Encoding: aes128gcm\0\x01')).slice(0, 16);
  const nonce = hmac_(prk, text_('Content-Encoding: nonce\0\x01')).slice(0, 12);
  return salt.concat([0, 0, 16, 0, 65], ours, gcm_(key, nonce, plain.concat([2])));
}

// Apps Script's editor refuses BigInt literals like 1n, so the small ones live here: BIG_[1] is 1n.
const BIG_ = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return BigInt(n); });

// P-256, points as [x, y, z] in Jacobian form while adding.
const P_ = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const N_ = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const B_ = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');
const G_ = [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')];

function mod_(a, m) { const r = a % m; return r < BIG_[0] ? r + m : r; }
function inv_(a, m) {
  let r0 = m, r1 = mod_(a, m), t0 = BIG_[0], t1 = BIG_[1];
  while (r1 > BIG_[0]) { const q = r0 / r1; [r0, r1, t0, t1] = [r1, r0 - q * r1, t1, t0 - q * t1]; }
  return mod_(t0, m);
}
function twice_(p) {
  const x = p[0], y = p[1], z = p[2];
  if (!y || !z) return [BIG_[0], BIG_[1], BIG_[0]];
  const yy = y * y % P_, s = BIG_[4] * x * yy % P_, zz = z * z % P_, m = BIG_[3] * mod_(x - zz, P_) * (x + zz) % P_;
  const nx = mod_(m * m - BIG_[2] * s, P_);
  return [nx, mod_(m * (s - nx) - BIG_[8] * yy * yy, P_), BIG_[2] * y * z % P_];
}
function plus_(p, q) {
  if (!p[2]) return q;
  if (!q[2]) return p;
  const z1 = p[2] * p[2] % P_, z2 = q[2] * q[2] % P_, u1 = p[0] * z2 % P_, u2 = q[0] * z1 % P_;
  const s1 = p[1] * q[2] * z2 % P_, s2 = q[1] * p[2] * z1 % P_;
  if (u1 === u2) return s1 === s2 ? twice_(p) : [BIG_[0], BIG_[1], BIG_[0]];
  const h = mod_(u2 - u1, P_), r = mod_(s2 - s1, P_), hh = h * h % P_, hhh = h * hh % P_, v = u1 * hh % P_;
  const x = mod_(r * r - hhh - BIG_[2] * v, P_);
  return [x, mod_(r * (v - x) - s1 * hhh, P_), h * p[2] * q[2] % P_];
}
/** k times a point, as plain [x, y]. */
function times_(k, point) {
  let out = [BIG_[0], BIG_[1], BIG_[0]], add = [point[0], point[1], BIG_[1]];
  for (; k > BIG_[0]; k >>= BIG_[1]) { if (k & BIG_[1]) out = plus_(out, add); add = twice_(add); }
  const i = inv_(out[2], P_), ii = i * i % P_;
  return [out[0] * ii % P_, out[1] * ii * i % P_];
}
/** Reads an uncompressed point, or null when it isn't on the curve. */
function point_(bytes) {
  if (bytes.length !== 65 || bytes[0] !== 4) return null;
  const x = num_(bytes.slice(1, 33)), y = num_(bytes.slice(33));
  return x < P_ && y < P_ && mod_(y * y - x * x * x + BIG_[3] * x - B_, P_) === BIG_[0] ? [x, y] : null;
}
function raw_(p) { return [4].concat(big_(p[0]), big_(p[1])); }
/** A secret number from random UUIDs (366 random bits, hashed to 256). */
function scalar_() {
  for (;;) {
    const n = BigInt('0x' + hash_(random_() + random_() + random_()).slice(2));
    if (n > BIG_[0] && n < N_) return n;
  }
}
function sign_(priv, bytes) {
  const e = num_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signed_(bytes)));
  for (;;) {
    const k = scalar_(), r = times_(k, G_)[0] % N_, s = inv_(k, N_) * ((e + r * priv) % N_) % N_;
    if (r && s) return big_(r).concat(big_(s));
  }
}

/** AES-128-GCM with a 12-byte nonce and no extra data. Returns the ciphertext and its 16-byte tag. */
function gcm_(key, nonce, plain) {
  const round = aesKey_(key), block = function (n) { return aes_(round, nonce.concat([n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255])); };
  const h = num_(aes_(round, new Array(16).fill(0))), out = [];
  for (let i = 0; i < plain.length; i += 16) {
    const pad = block(2 + i / 16);
    plain.slice(i, i + 16).forEach(function (b, j) { out.push(b ^ pad[j]); });
  }
  let y = BIG_[0];
  const mix = function (x) {
    let v = h, z = BIG_[0];
    x ^= y;
    for (let i = BigInt(127); i >= BIG_[0]; i--) { if (x >> i & BIG_[1]) z ^= v; v = v & BIG_[1] ? v >> BIG_[1] ^ (BigInt(225) << BigInt(120)) : v >> BIG_[1]; }
    y = z;
  };
  for (let i = 0; i < out.length; i += 16) mix(num_(out.slice(i, i + 16).concat(new Array(16).fill(0)).slice(0, 16)));
  mix(BigInt(out.length * 8));
  const mask = block(1);
  return out.concat(big_(y).slice(16).map(function (b, i) { return b ^ mask[i]; }));
}
function double_(b) { return (b << 1 ^ (b & 128 ? 27 : 0)) & 255; }
const SBOX_ = (function () {
  const box = [99];
  let p = 1, q = 1;
  do {
    p = p ^ double_(p);
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9;
    const r = function (n) { return (q << n | q >> 8 - n) & 255; };
    box[p] = q ^ r(1) ^ r(2) ^ r(3) ^ r(4) ^ 99;
  } while (p !== 1);
  return box;
})();
function aesKey_(key) {
  const w = key.slice();
  for (let i = 16, c = 1; i < 176; i += 4) {
    let t = w.slice(i - 4, i);
    if (i % 16 === 0) { t = [SBOX_[t[1]] ^ c, SBOX_[t[2]], SBOX_[t[3]], SBOX_[t[0]]]; c = double_(c); }
    for (let j = 0; j < 4; j++) w.push(w[i - 16 + j] ^ t[j]);
  }
  return w;
}
function aes_(w, block) {
  let s = block.map(function (b, i) { return b ^ w[i]; });
  for (let n = 1; n <= 10; n++) {
    s = s.map(function (_, i) { return SBOX_[s[(i + 4 * (i % 4)) % 16]]; });
    if (n < 10) {
      s = s.map(function (b, i) {
        const c = i - i % 4, at = function (k) { return s[c + (i + k) % 4]; };
        return double_(b) ^ double_(at(1)) ^ at(1) ^ at(2) ^ at(3);
      });
    }
    s = s.map(function (b, i) { return b ^ w[16 * n + i]; });
  }
  return s;
}

// Bytes are 0 to 255 here. Google's own functions want and return -128 to 127.
function signed_(bytes) { return bytes.map(function (b) { return b > 127 ? b - 256 : b; }); }
function plain_(bytes) { return bytes.map(function (b) { return b & 255; }); }
function hex2_(b) { return ('0' + (b & 255).toString(16)).slice(-2); }
function num_(bytes) { return BigInt('0x' + bytes.map(hex2_).join('')); }
function big_(n) { return ('0'.repeat(64) + n.toString(16)).slice(-64).match(/../g).map(function (h) { return parseInt(h, 16); }); }
function text_(ascii) { return ascii.split('').map(function (c) { return c.charCodeAt(0) & 255; }); }
function hmac_(key, bytes) { return plain_(Utilities.computeHmacSha256Signature(signed_(bytes), signed_(key))); }
function b64_(bytes) { return Utilities.base64EncodeWebSafe(signed_(bytes)).replace(/=+$/, ''); }
function unb64_(text) { return plain_(Utilities.base64DecodeWebSafe(text + '==='.slice((text.length + 3) % 4))); }
