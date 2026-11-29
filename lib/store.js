var fs = require('fs');
var path = require('path');

var DB_FILE = path.join(__dirname, '..', 'data', 'db.json');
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

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

function removeOwner(lock, owner) {
  try {
    fs.unlinkSync(path.join(lock, owner));
    fs.rmdirSync(lock);
  } catch (error) {
    // Another writer may have removed the old marker and installed its own.
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

function recoverLock(lock) {
  var owner;
  try {
    owner = fs.readdirSync(lock)[0];
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
    throw error;
  }
  var match = owner && /^owner-(\d+)-/.exec(owner);
  if (match && !processIsAlive(Number(match[1]))) removeOwner(lock, owner);
  if (!owner) {
    try {
      fs.rmdirSync(lock);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  }
}

function withLock(lock, callback) {
  var startedAt = Date.now();
  var pause = new Int32Array(new SharedArrayBuffer(4));
  var candidate = fs.mkdtempSync(lock + '.');
  var owner = 'owner-' + process.pid + '-' + path.basename(candidate);
  var acquired = false;
  try {
    fs.writeFileSync(path.join(candidate, owner), '');
    while (!acquired) {
      try {
        // Install a nonempty directory in one step. Rename cannot replace an active lock.
        fs.renameSync(candidate, lock);
        acquired = true;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR'].includes(error.code)) throw error;
        recoverLock(lock);
        if (Date.now() - startedAt >= 5000) {
          var busy = new Error('ShopLedger is busy. Please retry the same request.');
          busy.status = 503;
          throw busy;
        }
        Atomics.wait(pause, 0, 0, 10);
      }
    }
    return callback();
  } finally {
    if (acquired) removeOwner(lock, owner);
    else fs.rmSync(candidate, { recursive: true, force: true });
  }
}

function open(dbFile) {
  return {
    read: function () {
      return ensureStructure(JSON.parse(fs.readFileSync(dbFile, 'utf8')));
    },
    write: function (db) {
      var temporaryFile = dbFile + '.' + process.pid + '.' + temporaryFileSequence++ + '.tmp.json';
      try {
        fs.writeFileSync(temporaryFile, JSON.stringify(ensureStructure(db), null, 2));
        fs.renameSync(temporaryFile, dbFile);
      } finally {
        fs.rmSync(temporaryFile, { force: true });
      }
    },
    withLock: function (callback) { return withLock(dbFile + '.lock', callback); }
  };
}

Object.assign(exports, open(DB_FILE));
exports.open = open;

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
