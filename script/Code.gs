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
 *   Access   Email | Name | Send codes to | Box hint, one row per person allowed in. Delete a row to lock that
 *            person out. Fill in "Send codes to" only if codes should go to a different mailbox.
 *   Devices  Key | Email | Added | Last used | Expires. Delete a row to sign that device out.
 *
 * Codes and device keys are stored only as hashes. No addresses or numbers belong in this file.
 */
const CODE_MINUTES = 10;      // a code stops working after this
const MAX_TRIES = 5;          // wrong guesses allowed per code
const SENDS_PER_WINDOW = 3;   // emails per person in CODE_MINUTES
const SENDS_PER_DAY = 8;      // emails per person in 24 hours
const DEVICE_DAYS = 90;       // a device signs out after this long unused
const NOTE_MAX = 600;         // characters in a written reply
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
    const action = { start: start_, verify: verify_, data: data_, signout: signout_, answer: answer_ };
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
    // Tabs and other control characters become spaces; line breaks stay.
    const note = typeof req.note === 'string' ? req.note.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, NOTE_MAX) : '';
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
