var config = require('../config');

function find(products, id) {
  for (var i = 0; i < products.length; i++) {
    if (products[i].id == id) return products[i];
  }
  return null;
}

exports.find = find;

// Vikram (2021-06): sellable stock excludes units held for wholesale quotes
function getSellableStock(product) {
  if (!product) return 0;
  var reserved = Number(product.reserved || 0);
  return Math.max(0, Number(product.stock || 0) - reserved);
}

exports.getSellableStock = getSellableStock;

// returns {ok: true} or {ok: false, msg: '...'}
exports.check = function (products, items) {
  var quantities = {};
  for (var i = 0; i < items.length; i++) {
    var p = find(products, items[i].id);
    if (!p) return { ok: false, msg: 'Unknown product ' + items[i].id };
    quantities[p.id] = (quantities[p.id] || 0) + Number(items[i].qty);
  }

  for (var j = 0; j < products.length; j++) {
    var product = products[j];
    var requested = quantities[product.id] || 0;
    var sellable = getSellableStock(product);
    if (requested > sellable) {
      return {
        ok: false,
        msg: product.name + ' is out of stock (' + sellable + ' sellable available)'
      };
    }
  }
  return { ok: true };
};

// Deducts committed order quantities from physical stock
exports.reserve = function (products, items) {
  var quantities = {};
  for (var i = 0; i < items.length; i++) {
    quantities[items[i].id] = (quantities[items[i].id] || 0) + Number(items[i].qty);
  }
  for (var j = 0; j < products.length; j++) {
    if (quantities[products[j].id]) products[j].stock -= quantities[products[j].id];
  }
};

// Releases held units back to inventory
exports.release = function (products, items) {
  var quantities = {};
  for (var i = 0; i < items.length; i++) {
    quantities[items[i].id] = (quantities[items[i].id] || 0) + Number(items[i].qty);
  }
  for (var j = 0; j < products.length; j++) {
    if (quantities[products[j].id]) products[j].stock = Number(products[j].stock || 0) + quantities[products[j].id];
  }
};

exports.summarize = function (products) {
  var totalSkus = products.length;
  var outOfStockCount = 0;
  var lowStockCount = 0;
  var totalValuation = 0;

  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    var sellable = getSellableStock(p);
    var reorder = p.reorderLevel || config.inventory.defaultReorderLevel;

    totalValuation += Number(p.stock || 0) * Number(p.price || 0);
    if (sellable === 0) {
      outOfStockCount++;
    } else if (sellable <= reorder) {
      lowStockCount++;
    }
  }

  return {
    totalSkus: totalSkus,
    outOfStockCount: outOfStockCount,
    lowStockCount: lowStockCount,
    totalValuation: Math.round(totalValuation * 100) / 100
  };
};
