var fs = require('fs');
var path = require('path');

var DB_FILE = path.join(__dirname, '..', 'data', 'db.json');
var LOCK_FILE = DB_FILE + '.lock';
var temporaryFileSequence = 0;

function ensureStructure(db) {
  if (!db.products) db.products = [];
  if (!db.orders) db.orders = [];
  if (!db.customers) db.customers = [];
  if (!db.settlements) db.settlements = [];
  if (!db.auditLog) db.auditLog = [];
  if (!db.nextOrderId) db.nextOrderId = 1001;
  if (!db.nextSettlementId) db.nextSettlementId = 501;
  return db;
}

exports.read = function () {
  var raw = fs.readFileSync(DB_FILE, 'utf8');
  var parsed = JSON.parse(raw);
  return ensureStructure(parsed);
};

exports.write = function (db) {
  ensureStructure(db);
  var temporaryFile = DB_FILE + '.' + process.pid + '.' + temporaryFileSequence++ + '.tmp.json';
  fs.writeFileSync(temporaryFile, JSON.stringify(db, null, 2));
  fs.renameSync(temporaryFile, DB_FILE);
};

exports.withLock = function (callback) {
  var lockDescriptor;
  var startedAt = Date.now();
  var pause = new Int32Array(new SharedArrayBuffer(4));

  while (lockDescriptor == null) {
    try {
      lockDescriptor = fs.openSync(LOCK_FILE, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(LOCK_FILE).mtimeMs > 30000) fs.unlinkSync(LOCK_FILE);
      } catch (statError) {
        if (statError.code !== 'ENOENT') throw statError;
      }
      if (Date.now() - startedAt > 5000) throw new Error('Timed out waiting for the ShopLedger data lock');
      Atomics.wait(pause, 0, 0, 10);
    }
  }

  try {
    return callback();
  } finally {
    fs.closeSync(lockDescriptor);
    fs.unlinkSync(LOCK_FILE);
  }
};

exports.appendAudit = function (db, action, details) {
  if (!db.auditLog) db.auditLog = [];
  db.auditLog.unshift({
    ts: new Date().toISOString(),
    action: action,
    details: details || ''
  });
  if (db.auditLog.length > 100) {
    db.auditLog = db.auditLog.slice(0, 100);
  }
};
