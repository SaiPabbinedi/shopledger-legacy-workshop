var express = require('express');
var config = require('../config');
var store = require('../lib/store');
var reports = require('../lib/reports');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');

var router = express.Router();

router.get('/reports/dashboard', function (req, res) {
  var db = store.read();
  res.json({
    shop: config.shop,
    summary: reports.getDashboardSummary(db),
    recentAudit: (db.auditLog || []).slice(0, 12)
  });
});

router.get('/reports/gst-reconciliation', function (req, res) {
  var db = store.read();
  res.json(reports.getGstReconciliation(db));
});

// Cart live preview calculation for the POS drawer
router.post('/pricing/preview', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var rawItems = body.items || [];
  var resolved = [];

  if (!Array.isArray(rawItems)) return res.status(400).json({ error: 'Items must be a list' });

  for (var i = 0; i < rawItems.length; i++) {
    var quantity = Number(rawItems[i] && rawItems[i].qty);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Each item must have a positive whole-number quantity' });
    }
    var p = null;
    for (var j = 0; j < db.products.length; j++) {
      if (db.products[j].id == rawItems[i].id) {
        p = db.products[j];
        break;
      }
    }
    if (!p) return res.status(400).json({ error: 'Product not found' });
    var line = {
      id: p.id,
      name: p.name,
      hsn: p.hsn,
      price: p.price,
      qty: quantity
    };
    if (typeof p.gstRate === 'number') line.gstRate = p.gstRate;
    resolved.push(line);
  }

  var sub = pricing.subtotal(resolved);
  var code = coupons.normalizeCode(body.coupon);
  var couponStatus = coupons.validate(code, sub);
  var totals = pricing.computeTotals(resolved, couponStatus.valid ? code : '');

  res.json({
    totals: totals,
    couponStatus: couponStatus
  });
});

router.get('/admin/export', function (req, res) {
  if (req.query.key != config.adminKey) return res.sendStatus(403);
  res.json(store.read());
});

module.exports = router;
