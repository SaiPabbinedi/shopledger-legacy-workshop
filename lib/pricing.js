var tax = require('./tax');
var coupons = require('./coupons');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

function grossPaise(item) {
  return Math.round(round2(Number(item.price) * Number(item.qty)) * 100);
}

exports.subtotal = function (items) {
  return items.reduce(function (sum, item) { return sum + grossPaise(item); }, 0) / 100;
};

exports.discount = function (subtotal, code) {
  return coupons.calculateDiscount(subtotal, code);
};

// Updated Jul 2021 (Vikram):
// 1. Apportion cart-level coupon discount across line items proportionally
// 2. Apply item-specific HSN GST slab (5%, 12%, 18%) on post-discount taxable value
exports.computeTotals = function (items, code) {
  var sub = exports.subtotal(items);
  var disc = exports.discount(sub, code);
  var discountRatio = sub > 0 ? disc / sub : 0;

  var totalTax = 0;
  var lineBreakdowns = [];
  var grossSoFar = 0;
  var discountSoFar = 0;

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var linePaise = grossPaise(it);
    var lineGross = linePaise / 100;
    grossSoFar += linePaise;
    // Round the cumulative share so the last line never absorbs excess rounding.
    var cumulativeDiscount = Math.round(grossSoFar * discountRatio + 1e-9);
    var lineDiscount = (cumulativeDiscount - discountSoFar) / 100;
    discountSoFar = cumulativeDiscount;
    var lineTaxable = round2(lineGross - lineDiscount);
    var rate = tax.getRateForItem(it);
    var lineTax = round2(lineTaxable * rate);

    totalTax = round2(totalTax + lineTax);
    lineBreakdowns.push({
      id: it.id,
      name: it.name,
      hsn: it.hsn || '',
      gstPercent: tax.toPercent(rate),
      gross: lineGross,
      discount: lineDiscount,
      taxable: lineTaxable,
      tax: lineTax,
      net: round2(lineTaxable + lineTax)
    });
  }

  var taxable = round2(sub - disc);
  var split = tax.splitCgstSgst(totalTax);

  return {
    subtotal: round2(sub),
    discount: round2(disc),
    taxable: taxable,
    tax: round2(totalTax),
    cgst: split.cgst,
    sgst: split.sgst,
    total: round2(taxable + totalTax),
    lines: lineBreakdowns
  };
};
