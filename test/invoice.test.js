'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const config = require('../config');

test('invoice matches checkout GST and totals for a mixed HSN order with a capped coupon', () => {
  const items = [{
    id: 1,
    name: 'Indrayani Basmati Rice 5kg',
    sku: 'GRN-001',
    hsn: '1006',
    price: 640,
    qty: 1
  }, {
    id: 4,
    name: 'Cold-Pressed Sunflower Oil 1L',
    sku: 'OIL-001',
    hsn: '1512',
    price: 190,
    qty: 2
  }];

  const invoiceFigures = invoice.computeInvoiceFigures({ items, coupon: 'SAVE10' });
  const checkoutFigures = pricing.computeTotals(items, 'SAVE10');

  assert.equal(invoiceFigures.subtotal, 1020);
  assert.equal(invoiceFigures.discount, 102);
  assert.equal(invoiceFigures.tax, 45.9);
  assert.equal(invoiceFigures.total, 963.9);
  assert.deepEqual(invoiceFigures.rows.map(row => ({
    gstPercent: row.gstPercent,
    lineDiscount: row.discount,
    taxable: row.taxable,
    lineTax: row.lineTax
  })), checkoutFigures.lines.map(line => ({
    gstPercent: line.gstPercent,
    lineDiscount: line.discount,
    taxable: line.taxable,
    lineTax: line.tax
  })));
});

test('invoice applies discounts before GST for an HSN-rated item', () => {
  const items = [{
    id: 1,
    name: 'Rice',
    sku: 'RICE-001',
    hsn: '1006',
    price: 100,
    qty: 1
  }];

  const invoiceFigures = invoice.computeInvoiceFigures({ items, coupon: 'WELCOME' });
  const checkoutFigures = pricing.computeTotals(items, 'WELCOME');

  assert.equal(invoiceFigures.discount, 5);
  assert.equal(invoiceFigures.tax, 4.75);
  assert.equal(invoiceFigures.total, 99.75);
  assert.equal(checkoutFigures.discount, 5);
  assert.equal(checkoutFigures.tax, 4.75);
  assert.equal(checkoutFigures.total, 99.75);
});

test('invoice applies the configured coupon maximum before calculating GST', () => {
  const items = [{
    id: 1,
    name: 'Packaged tea',
    sku: 'TEA-001',
    hsn: '0902',
    price: 2000,
    qty: 1
  }];

  const invoiceFigures = invoice.computeInvoiceFigures({ items, coupon: 'SAVE10' });
  const checkoutFigures = pricing.computeTotals(items, 'SAVE10');

  assert.equal(invoiceFigures.discount, 150);
  assert.equal(invoiceFigures.tax, 333);
  assert.equal(invoiceFigures.total, 2183);
  assert.equal(checkoutFigures.discount, 150);
  assert.equal(checkoutFigures.tax, 333);
  assert.equal(checkoutFigures.total, 2183);
});

test('invoice prints each line discount, taxable amount, and GST', () => {
  const html = invoice.render({
    id: 1002,
    date: '05/01/2022',
    customer: 'Test Customer',
    paymentMode: 'cash',
    coupon: 'WELCOME',
    total: 99.75,
    items: [{
      id: 1,
      name: 'Rice',
      sku: 'RICE-001',
      hsn: '1006',
      price: 100,
      qty: 1
    }]
  });

  assert.match(html, /Line Discount/);
  assert.match(html, /Taxable Amount/);
  assert.match(html, /GST Amt/);
  assert.match(html, /Invoice Total/);
  assert.doesNotMatch(html, /Order Ledger recorded total/);
});

test('legacy invoice keeps the recorded GST and total if current rates change', () => {
  const order = {
    id: 1002, subtotal: 1020, discount: 102, tax: 45.9, total: 963.9, coupon: 'SAVE10',
    items: [{ price: 640, qty: 1, hsn: '1006' }, { price: 190, qty: 2, hsn: '1512' }]
  };
  assert.equal(invoice.computeInvoiceFigures(order).rows[0].gstPercent, 5);
  const originalRate = config.tax.hsnSlabs['1006'];
  try {
    config.tax.hsnSlabs['1006'] = 18;
    const figures = invoice.computeInvoiceFigures(order);
    assert.equal(figures.tax, 45.9);
    assert.equal(figures.total, 963.9);
    assert.equal(figures.rows[0].lineTax, null);
    assert.match(invoice.render(order), /Original line discounts and GST were not saved/);
  } finally {
    config.tax.hsnSlabs['1006'] = originalRate;
  }
});
