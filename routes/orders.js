var express = require('express');
var crypto = require('node:crypto');
var store = require('../lib/store');
var inventory = require('../lib/inventory');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');

var router = express.Router();

router.get('/orders', function (req, res) {
  var db = store.read();
  var filters = {
    status: req.query.status || 'all',
    search: req.query.search || '',
    from: req.query.from || '',
    to: req.query.to || ''
  };
  res.json(orders.list(db, filters));
});

router.get('/orders/:id', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json(o);
});

router.post('/orders', function (req, res) {
  return store.withLock(function () { return createOrder(req, res); });
});

function createOrder(req, res) {
  var db = store.read();
  var body = req.body || {};
  var items = [];
  var idempotencyKey = req.get ? req.get('Idempotency-Key') : (req.headers && req.headers['idempotency-key']);
  var rawCoupon = coupons.normalizeCode(body.coupon);
  var paymentMode = String(body.paymentMode || 'cash').toLowerCase();
  var status = body.status || 'completed';
  var customerName = String(body.customer || '').trim() || 'Walk-in';
  var customerId = body.customerId ? Number(body.customerId) : null;
  var requestFingerprint;

  if (idempotencyKey) {
    var intent = {
      items: Array.isArray(body.items) && body.items.map(function (item) {
        return item && [String(item.id), Number(item.qty)];
      }),
      coupon: rawCoupon,
      paymentMode: paymentMode,
      status: status,
      customer: customerName,
      customerId: customerId
    };
    requestFingerprint = crypto.createHash('sha256').update(JSON.stringify(intent)).digest('hex');
    var existing = db.orders.find(function (order) { return order.idempotencyKey === idempotencyKey; });
    if (existing) {
      if (existing.requestFingerprint === requestFingerprint) return res.status(200).json(existing);
      return res.status(409).json({ error: 'This checkout key was already used. Check Order History before placing another order.' });
    }
  }

  if (!Array.isArray(body.items) || !body.items.length) {
    return res.status(400).json({ error: 'Pick at least one item to place an order' });
  }

  for (var i = 0; i < body.items.length; i++) {
    var item = body.items[i];
    if (!item) return res.status(400).json({ error: 'Order items must include a product and quantity' });
    var p = inventory.find(db.products, item.id);
    if (!p) {
      return res.status(400).json({ error: 'Unknown product ID ' + item.id });
    }
    var q = Number(item.qty);
    if (!Number.isSafeInteger(q) || q < 1) {
      return res.status(400).json({ error: 'Order quantities must be positive whole numbers' });
    }

    // Note: hsn is stored on line items; tax slab is resolved via lib/tax.js
    items.push({
      id: p.id,
      sku: p.sku,
      name: p.name,
      hsn: p.hsn,
      gstRate: p.gstRate,
      price: p.price,
      qty: q
    });
  }

  var stock = inventory.check(db.products, items);
  if (!stock.ok) {
    return res.status(409).json({ error: stock.msg });
  }

  var sub = pricing.subtotal(items);
  if (rawCoupon) {
    var checkCoupon = coupons.validate(rawCoupon, sub);
    if (!checkCoupon.valid) {
      return res.status(400).json({ error: checkCoupon.error });
    }
  }

  var totals = pricing.computeTotals(items, rawCoupon);
  for (var lineIndex = 0; lineIndex < items.length; lineIndex++) {
    var line = totals.lines[lineIndex];
    items[lineIndex].gstRate = line.gstPercent;
    items[lineIndex].billing = {
      gstPercent: line.gstPercent,
      gross: line.gross,
      discount: line.discount,
      taxable: line.taxable,
      tax: line.tax
    };
  }
  if (status !== 'completed' && status !== 'pending') {
    return res.status(400).json({ error: 'Initial order status must be completed or pending' });
  }

  if (customerId) {
    var custObj = ledger.findCustomer(db, customerId);
    if (custObj) {
      customerName = custObj.name;
    }
  }

  if (paymentMode === 'khata') {
    if (!customerId) {
      return res.status(400).json({ error: 'Select a registered Khata customer account for credit billing' });
    }
    var khataRes = ledger.chargeOrderToKhata(db, customerId, totals.total);
    if (!khataRes.ok) {
      return res.status(409).json({ error: khataRes.error });
    }
  }

  inventory.reserve(db.products, items);

  var order = orders.add(db, {
    customer: customerName,
    customerId: customerId,
    paymentMode: paymentMode,
    status: status,
    idempotencyKey: idempotencyKey,
    requestFingerprint: requestFingerprint,
    items: items,
    coupon: rawCoupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  });

  store.appendAudit(db, 'ORDER_CREATED', 'Order #' + order.id + ' (' + customerName + ') ₹' + order.total.toFixed(2));
  store.write(db);

  res.status(201).json(order);
}

router.post('/orders/:id/dispatch', function (req, res) {
  return store.withLock(function () {
    var db = store.read();
    var result = orders.dispatch(db, req.params.id);
    if (!result.ok) return res.status(400).json({ error: result.error });
    store.appendAudit(db, 'ORDER_DISPATCHED', 'Order #' + result.order.id + ' dispatched');
    store.write(db);
    return res.json(result.order);
  });
});

router.post('/orders/:id/cancel', function (req, res) {
  return store.withLock(function () {
    var db = store.read();
    var reason = (req.body && req.body.reason) ? req.body.reason : 'Cancelled from order desk';
    var result = orders.cancel(db, req.params.id, reason);
    if (!result.ok) return res.status(400).json({ error: result.error });
    store.appendAudit(db, 'ORDER_CANCELLED', 'Order #' + result.order.id + ' cancelled');
    store.write(db);
    return res.json(result.order);
  });
});

module.exports = router;
