// Runs the real Code.gs against stand-ins for Google's services.
const vm = require('vm'), fs = require('fs'), crypto = require('crypto'), path = require('path');
module.exports = () => {
  const props = {}, mail = [], pushes = [], net = { status: 201 }, tabs = {
    Data: [['']], Personal: [['Email', 'Summary']], Decisions: [['ID', 'For', 'Version', 'Status', 'Decision']], Answers: [['ID', 'Email', 'Version', 'Choice', 'When', 'Note']], Access: [['Email', 'Name', 'Send codes to', 'Box hint', 'Alerts'], ['One@Example.com', 'One', '', '', 'yes'], ['two@example.com', 'Two', '', '', '']], Alerts: [['ID', 'For', 'Kind']], Notes: [['ID', 'Email', 'When', 'Note', 'Status']],
    Devices: [['Key', 'Email', 'Added', 'Last used', 'Expires', 'Alerts']]
  };
  const clock = { shift: 0 }, RealDate = Date;
  class FakeDate extends RealDate { constructor(...a) { a.length ? super(...a) : super(RealDate.now() + clock.shift); } static now() { return RealDate.now() + clock.shift; } }
  const bytes = a => Buffer.from([...a].map(b => { if (b < -128 || b > 127) throw Error('unsigned'); return b & 255; }));
  let held = false;
  const sheet = n => tabs[n] && ({
    getLastRow: () => tabs[n].length,
    appendRow: r => tabs[n].push(r), deleteRow: i => tabs[n].splice(i - 1, 1),
    getRange: (r, c, h = 1, w = 1) => r === 'A1' ? { getValue: () => tabs[n][0][0] } : {
      getValues: () => tabs[n].slice(r - 1, r - 1 + h).map(x => Array.from({ length: w }, (_, i) => x[c - 1 + i] ?? '')),
      setValues: v => v.forEach((x, i) => x.forEach((y, j) => { tabs[n][r - 1 + i][c - 1 + j] = y; }))
    }
  });
  const ctx = {
    console: { error() {} }, Date: FakeDate, JSON, Math, Object, String, parseInt,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: sheet }), flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k in props ? props[k] : null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => ({ ...props }) }) },
    LockService: { getScriptLock: () => ({ waitLock() { if (held) throw Error('nested lock'); held = true; }, releaseLock() { held = false; } }) },
    MailApp: { sendEmail: m => mail.push(m) },
    Utilities: { getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, computeDigest: (_, t) => [...new Int8Array(crypto.createHash('sha256').update(typeof t === 'string' ? t : bytes(t)).digest())],
      computeHmacSha256Signature: (v, k) => [...new Int8Array(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest())],
      base64EncodeWebSafe: b => { const t = bytes(b).toString('base64url'); return t + '='.repeat((4 - t.length % 4) % 4); },
      base64DecodeWebSafe: t => { if (t.length % 4) throw Error('padding'); return [...new Int8Array(Buffer.from(t, 'base64url'))]; } },
    UrlFetchApp: { fetch: (url, o) => { if (o.payload.some(b => b < -128 || b > 127)) throw Error('unsigned'); pushes.push({ url, ...o }); return { getResponseCode: () => net.status }; } },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../script/Code.gs'), 'utf8'), ctx);
  const post = text => ctx.doPost({ postData: { contents: text } }).text;
  return { ctx, pushes, net, props, mail, tabs, clock, post, call: b => JSON.parse(post(JSON.stringify(b))), lastCode: () => mail[mail.length - 1].subject.slice(0, 6) };
};
