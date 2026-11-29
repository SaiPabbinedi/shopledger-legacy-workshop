'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadUi() {
  const elements = new Map();
  const requests = [];
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { value: '', textContent: '', innerHTML: '', className: '', style: {}, disabled: false });
      return elements.get(id);
    },
    querySelector() { return { innerHTML: '' }; },
    querySelectorAll() { return []; }
  };
  class XMLHttpRequest {
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { (this.headers ||= {})[name] = value; }
    send(body) { this.body = body; requests.push(this); }
  }
  const context = vm.createContext({ document, window: {}, XMLHttpRequest });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/app.js'), 'utf8'), context);
  return { context, elements, requests };
}

function respond(request, total) {
  reply(request, 200, { totals: { subtotal: total, discount: 0, tax: 0, total } });
}

function reply(request, status, body) {
  request.status = status;
  request.responseText = JSON.stringify(body);
  request.onload();
}

test('cart preview ignores stale replies and does not restore totals after clearing', () => {
  const { context, elements, requests } = loadUi();
  context.allProducts = [{ id: 1, name: 'Rice', price: 100 }];
  context.window.stepQty(1, 1);
  const olderRequest = requests[requests.length - 1];
  context.window.stepQty(1, 1);
  const currentRequest = requests[requests.length - 1];

  respond(currentRequest, 200);
  respond(olderRequest, 100);
  assert.equal(elements.get('preview-total').textContent, '₹200.00');

  context.cartQuantities = {};
  context.updateCartPreview();
  respond(currentRequest, 200);
  assert.equal(elements.get('preview-total').textContent, '₹0.00');
});

test('browser request helpers report network failures and coupon shortcuts are keyboard buttons', () => {
  const { context, requests } = loadUi();
  let result;
  context.post('/api/orders', {}, (status, body) => { result = { status, body }; });
  requests[requests.length - 1].onerror();
  assert.equal(result.status, 0);
  assert.match(result.body.error, /Network error/);

  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  assert.equal((html.match(/<button type="button" class="promo-chip"/g) || []).length, 4);
});

test('failed previews clear previous prices and fractional quantities cannot reach checkout', () => {
  const { context, elements, requests } = loadUi();
  context.allProducts = [{ id: 1, name: 'Rice', price: 100 }];
  context.window.stepQty(1, 1);
  respond(requests.at(-1), 105);
  context.window.stepQty(1, 1);
  requests.at(-1).onerror();
  assert.doesNotMatch(elements.get('preview-total').textContent, /105/);
  assert.match(elements.get('preview-status').textContent, /Could not update/);
  context.window.onQtyInput(1, '1.5');
  assert.doesNotMatch(elements.get('cart-count').textContent, /1 unit/);
  const count = requests.length;
  elements.get('place').onclick();
  assert.equal(requests.length, count);
  assert.match(elements.get('msg').textContent, /whole numbers/);
});

test('checkout confirmation retries the original cart and preserves edits', () => {
  const { context, elements, requests } = loadUi();
  context.allProducts = [{ id: 1, name: 'Rice', price: 100 }];
  context.window.stepQty(1, 1);
  respond(requests.at(-1), 105);
  elements.get('place').onclick();
  const original = requests.at(-1);
  original.onerror();
  context.window.stepQty(1, 1);
  respond(requests.at(-1), 210);
  const count = requests.length;
  elements.get('place').onclick();
  assert.equal(requests.length, count);
  elements.get('confirm-order').onclick();
  const retry = requests.at(-1);
  assert.equal(retry.headers['Idempotency-Key'], original.headers['Idempotency-Key']);
  assert.equal(retry.body, original.body);
  reply(retry, 200, { id: 1, total: 105 });
  assert.equal(context.cartQuantities[1], 2);
});

test('settlement confirmation retries the original transaction and preserves edited amount', () => {
  const { context, elements, requests } = loadUi();
  context.document.getElementById('settle-customer').value = '1';
  context.document.getElementById('settle-amount').value = '10';
  elements.get('btn-record-settlement').onclick();
  const original = requests.at(-1);
  original.onerror();
  elements.get('settle-amount').value = '20';
  const count = requests.length;
  elements.get('btn-record-settlement').onclick();
  assert.equal(requests.length, count);
  elements.get('confirm-settlement').onclick();
  const retry = requests.at(-1);
  assert.equal(retry.headers['Idempotency-Key'], original.headers['Idempotency-Key']);
  assert.equal(retry.body, original.body);
  reply(retry, 200, { customer: { name: 'Meera', balance: 90 }, settlement: { amount: 10 } });
  assert.equal(elements.get('settle-amount').value, '20');
});
