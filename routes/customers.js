var express = require('express');
var store = require('../lib/store');
var ledger = require('../lib/ledger');

var router = express.Router();

router.get('/customers', function (req, res) {
  var db = store.read();
  res.json({
    customers: ledger.listCustomers(db),
    settlements: (db.settlements || []).slice(0, 25)
  });
});

router.post('/customers/:id/settle', function (req, res) {
  return store.withLock(function () { return recordSettlement(req, res); });
});

function recordSettlement(req, res) {
  var db = store.read();
  var body = req.body || {};
  var idempotencyKey = req.get ? req.get('Idempotency-Key') : (req.headers && req.headers['idempotency-key']);

  if (idempotencyKey) {
    var existing = (db.settlements || []).find(function (settlement) {
      return settlement.idempotencyKey === idempotencyKey;
    });
    if (existing) return res.status(200).json({ settlement: existing, customer: ledger.findCustomer(db, existing.customerId) });
  }

  // Pass amount directly from request payload
  var result = ledger.recordSettlement(
    db,
    req.params.id,
    body.amount,
    body.mode || 'upi',
    body.note || ''
  );

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }
  result.settlement.idempotencyKey = idempotencyKey;

  store.appendAudit(
    db,
    'KHATA_SETTLEMENT',
    result.customer.name + ' settled ₹' + body.amount + ' via ' + (body.mode || 'upi').toUpperCase()
  );
  store.write(db);

  res.status(201).json(result);
}

module.exports = router;
