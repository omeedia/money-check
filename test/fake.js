// Runs the real Code.gs against stand-ins for Google's services.
const vm = require('vm'), fs = require('fs'), crypto = require('crypto'), path = require('path');
module.exports = () => {
  const props = {}, mail = [], tabs = {
    Data: [['']], Personal: [['Email', 'Summary']], Decisions: [['ID', 'For', 'Version', 'Status', 'Decision']], Answers: [['ID', 'Email', 'Version', 'Choice', 'When', 'Amount']], Access: [['Email', 'Name', 'Send codes to'], ['One@Example.com', 'One', ''], ['two@example.com', 'Two', '']],
    Devices: [['Key', 'Email', 'Added', 'Last used', 'Expires']]
  };
  const clock = { shift: 0 }, RealDate = Date;
  class FakeDate extends RealDate { constructor(...a) { a.length ? super(...a) : super(RealDate.now() + clock.shift); } static now() { return RealDate.now() + clock.shift; } }
  let held = false;
  const sheet = n => tabs[n] && ({
    getLastRow: () => tabs[n].length,
    appendRow: r => tabs[n].push(r), deleteRow: i => tabs[n].splice(i - 1, 1),
    getRange: (r, c, h = 1, w = 1) => r === 'A1' ? { getValue: () => tabs[n][0][0] } : {
      getValues: () => tabs[n].slice(r - 1, r - 1 + h).map(x => x.slice(c - 1, c - 1 + w)),
      setValues: v => v.forEach((x, i) => x.forEach((y, j) => { tabs[n][r - 1 + i][c - 1 + j] = y; }))
    }
  });
  const ctx = {
    console: { error() {} }, Date: FakeDate, JSON, Math, Object, String, parseInt,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: sheet }), flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k in props ? props[k] : null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => ({ ...props }) }) },
    LockService: { getScriptLock: () => ({ waitLock() { if (held) throw Error('nested lock'); held = true; }, releaseLock() { held = false; } }) },
    MailApp: { sendEmail: m => mail.push(m) },
    Utilities: { getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, computeDigest: (_, t) => [...new Int8Array(crypto.createHash('sha256').update(t).digest())] },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../script/Code.gs'), 'utf8'), ctx);
  const post = text => ctx.doPost({ postData: { contents: text } }).text;
  return { props, mail, tabs, clock, post, call: b => JSON.parse(post(JSON.stringify(b))), lastCode: () => mail[mail.length - 1].subject.slice(0, 6) };
};
