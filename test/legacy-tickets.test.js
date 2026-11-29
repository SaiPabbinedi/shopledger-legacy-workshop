'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const inventory = require('../lib/inventory');
const orders = require('../lib/orders');
const ledger = require('../lib/ledger');
const pricing = require('../lib/pricing');
const config = require('../config');
const invoice = require('../lib/invoice');
const orderRouter = require('../routes/orders');
const customerRouter = require('../routes/customers');
const reportsRouter = require('../routes/reports');

function routeHandler(router, path) {
  const layer = router.stack.find(item => item.route && item.route.path === path && item.route.methods.post);
  return layer.route.stack[0].handle;
}

function call(handler, request) {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    sendStatus(code) { this.statusCode = code; return this; }
  };
  handler(request, response);
  return response;
}

function usingStore(data, callback) {
  const store = require('../lib/store');
  const originalRead = store.read;
  const originalWrite = store.write;
  const originalWithLock = store.withLock;
  store.read = () => structuredClone(data);
  store.write = () => {};
  store.withLock = callback => callback();
  try {
    return callback();
  } finally {
    store.read = originalRead;
    store.write = originalWrite;
    store.withLock = originalWithLock;
  }
}

function product(overrides = {}) {
  return { id: 1, name: 'Rice', sku: 'RICE-001', price: 100, hsn: '1006', stock: 10, reserved: 0, ...overrides };
}

function baseDb(overrides = {}) {
  return {
    products: [product()], orders: [], customers: [], settlements: [], auditLog: [],
    nextOrderId: 1, nextSettlementId: 1, ...overrides
  };
}

test('inventory allows a sale equal to sellable stock and aggregates duplicate item lines', () => {
  assert.deepEqual(inventory.check([product({ stock: 1 })], [{ id: 1, qty: 1 }]), { ok: true });
  assert.equal(inventory.check([product({ stock: 2 })], [{ id: 1, qty: 1 }, { id: 1, qty: 1 }]).ok, true);
  assert.equal(inventory.check([product({ stock: 2 })], [{ id: 1, qty: 2 }, { id: 1, qty: 1 }]).ok, false);
});

test('cancellation restores sold stock and cannot restore it twice', () => {
  const db = baseDb({
    products: [product({ stock: 9 })],
    orders: [{ id: 1, status: 'pending', items: [{ id: 1, qty: 1 }] }]
  });
  assert.equal(orders.cancel(db, 1).ok, true);
  assert.equal(db.products[0].stock, 10);
  assert.equal(orders.cancel(db, 1).ok, false);
  assert.equal(db.products[0].stock, 10);
});

test('completed orders cannot be cancelled and returned to stock', () => {
  const db = baseDb({
    products: [product({ stock: 9 })],
    orders: [{ id: 1, status: 'completed', items: [{ id: 1, qty: 1 }] }]
  });
  assert.equal(orders.cancel(db, 1).ok, false);
  assert.equal(db.orders[0].status, 'completed');
  assert.equal(db.products[0].stock, 9);
});

test('pending orders can be dispatched once', () => {
  const db = baseDb({ orders: [{ id: 1, status: 'pending', items: [{ id: 1, qty: 1 }] }] });
  assert.equal(orders.dispatch(db, 1).order.status, 'completed');
  assert.equal(orders.dispatch(db, 1).ok, false);
});

test('order history sorts dates and applies inclusive date ranges chronologically', () => {
  const db = baseDb({ orders: [
    { id: 1001, date: '28/12/2021' }, { id: 1002, date: '05/01/2022' },
    { id: 1003, date: '14/01/2022' }, { id: 1004, date: '30/01/2022' },
    { id: 1008, date: '15/03/2022' }
  ] });
  assert.deepEqual(orders.list(db).map(order => order.id), [1008, 1004, 1003, 1002, 1001]);
  assert.deepEqual(orders.list(db, { from: '2022-01-01', to: '2022-01-31' }).map(order => order.id), [1004, 1003, 1002]);
});

test('Khata settlements add numeric rupees and reject values smaller than one paisa', () => {
  const db = baseDb({ customers: [{ id: 1, name: 'Meera', totalSettled: 1200, totalBilled: 1982.01, openingBalance: 450 }] });
  assert.equal(ledger.recordSettlement(db, 1, '500').customer.totalSettled, 1700);
  assert.equal(ledger.recordSettlement(db, 1, 0.004).ok, false);
  assert.equal(db.settlements.length, 1);
});

test('checkout rejects zero quantities and cancelled initial status without changing stock', () => {
  const db = baseDb();
  usingStore(db, () => {
    const result = call(routeHandler(orderRouter, '/orders'), {
      body: { items: [{ id: 1, qty: 0 }], status: 'cancelled' }, headers: {}
    });
    assert.equal(result.statusCode, 400);
    assert.equal(db.products[0].stock, 10);
    const invalidStatus = call(routeHandler(orderRouter, '/orders'), {
      body: { items: [{ id: 1, qty: 1 }], status: 'cancelled' }, headers: {}
    });
    assert.equal(invalidStatus.statusCode, 400);
    assert.equal(db.products[0].stock, 10);
  });
});

test('an explicit zero credit limit is shown and enforced', () => {
  const db = baseDb({
    products: [product({ price: 6000 })],
    customers: [{ id: 1, name: 'No credit', creditLimit: 0, totalBilled: 0, totalSettled: 0 }]
  });
  assert.equal(ledger.listCustomers(db)[0].creditLimit, 0);
  assert.equal(ledger.chargeOrderToKhata(db, 1, 6000).ok, false);
});

test('repeated checkout with the same idempotency key creates one order and one stock deduction', () => {
  let db = baseDb();
  usingStore(db, () => {
    const store = require('../lib/store');
    store.read = () => structuredClone(db);
    store.write = next => { db = structuredClone(next); };
    const handler = routeHandler(orderRouter, '/orders');
    const request = { body: { items: [{ id: 1, qty: 1 }] }, headers: { 'idempotency-key': 'same-checkout' } };
    assert.equal(call(handler, request).statusCode, 201);
    assert.equal(call(handler, request).statusCode, 200);
    const changed = { ...request, body: { items: [{ id: 1, qty: 2 }] } };
    assert.equal(call(handler, changed).statusCode, 409);
    assert.equal(db.orders.length, 1);
    assert.equal(db.products[0].stock, 9);
  });
});

test('checkout preserves an explicit GST rate and line discounts sum to the cart discount', () => {
  const explicitRateDb = baseDb({ products: [product({ gstRate: 12 })] });
  usingStore(explicitRateDb, () => {
    const result = call(routeHandler(orderRouter, '/orders'), { body: { items: [{ id: 1, qty: 1 }] }, headers: {} });
    assert.equal(result.body.items[0].gstRate, 12);
    assert.equal(result.body.tax, 12);
    assert.equal(require('../lib/invoice').computeInvoiceFigures(result.body).tax, 12);
  });

  const totals = pricing.computeTotals([
    { id: 1, price: 50.05, qty: 1, hsn: '1006' },
    { id: 2, price: 50.05, qty: 1, hsn: '1006' }
  ], 'WELCOME');
  assert.equal(totals.discount, 5.01);
  assert.equal(totals.lines.reduce((sum, line) => sum + line.discount, 0), 5.01);
});

test('invoices retain the original fractional GST and coupon amounts after config changes', () => {
  usingStore(baseDb({ products: [product({ gstRate: 0.01 })] }), () => {
    const result = call(routeHandler(orderRouter, '/orders'), {
      body: { items: [{ id: 1, qty: 1 }], coupon: 'WELCOME' }, headers: {}
    });
    assert.equal(result.body.tax, 0.95);
    const original = config.coupons.WELCOME.value;
    try {
      config.coupons.WELCOME.value = 10;
      const figures = invoice.computeInvoiceFigures(result.body);
      assert.equal(figures.rows[0].gstPercent, 1);
      assert.equal(figures.rows[0].lineTax, 0.95);
      assert.equal(figures.discount, 5);
      assert.equal(figures.total, 95.95);
    } finally {
      config.coupons.WELCOME.value = original;
    }
  });
});

test('coupon rounding distributes all paise without making a small line negative', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ id: i, price: 0.09, qty: 1 }))
    .concat({ id: 99, price: 0.01, qty: 1 });
  const totals = pricing.computeTotals(items, 'WELCOME');
  assert.equal(totals.discount, 0.05);
  assert.equal(Math.round(totals.lines.reduce((sum, line) => sum + line.discount, 0) * 100), 5);
  assert.ok(totals.lines.every(line => line.taxable >= 0 && line.discount <= line.gross));
});

test('cart preview rejects invalid quantities and unknown products like checkout', () => {
  const db = baseDb();
  usingStore(db, () => {
    const handler = routeHandler(reportsRouter, '/pricing/preview');
    const zeroQuantity = call(handler, { body: { items: [{ id: 1, qty: 0 }] } });
    assert.equal(zeroQuantity.statusCode, 400);
    const unknownProduct = call(handler, { body: { items: [{ id: 999, qty: 1 }] } });
    assert.equal(unknownProduct.statusCode, 400);
    const valid = call(handler, { body: { items: [{ id: 1, qty: 1 }] } });
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.body.totals.subtotal, 100);
  });
});

test('repeated customer settlement with the same key is recorded once', () => {
  let db = baseDb({ customers: [{ id: 1, name: 'Customer', totalSettled: 0, totalBilled: 100, openingBalance: 0 }] });
  usingStore(db, () => {
    const store = require('../lib/store');
    store.read = () => structuredClone(db);
    store.write = next => { db = structuredClone(next); };
    const handler = routeHandler(customerRouter, '/customers/:id/settle');
    const request = { params: { id: '1' }, body: { amount: '50' }, headers: { 'idempotency-key': 'same-settlement' } };
    assert.equal(call(handler, request).statusCode, 201);
    assert.equal(call(handler, request).statusCode, 200);
    assert.equal(call(handler, { ...request, body: { amount: '60' } }).statusCode, 409);
    assert.equal(call(handler, { ...request, params: { id: '2' } }).statusCode, 409);
    assert.equal(db.settlements.length, 1);
    assert.equal(db.customers[0].totalSettled, 50);
  });
});
