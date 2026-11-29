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
    setRequestHeader() {}
    send(body) { this.body = body; requests.push(this); }
  }
  const context = vm.createContext({ document, window: {}, XMLHttpRequest });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/app.js'), 'utf8'), context);
  return { context, elements, requests };
}

function respond(request, total) {
  request.status = 200;
  request.responseText = JSON.stringify({ totals: { subtotal: total, discount: 0, tax: 0, total } });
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
