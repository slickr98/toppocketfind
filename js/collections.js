/* Collection membership is separate from saleable products and live stock. */
(() => {
  'use strict';
  const money = cents => '$' + (cents / 100).toLocaleString('en-CA', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
  function summarize(collection, lookup, stock) {
    if (stock?.failed) return {state: 'failed', label: 'Prices unavailable', products: []};
    if (!stock || stock.checking || !stock.paymentMode) {
      return {state: 'checking', label: 'Checking prices…', products: []};
    }
    const products = collection.productIds.map(lookup).filter(product => product &&
      product.purchasable !== false && product.status !== 'coming-soon' &&
      Number.isSafeInteger(product.quantityAvailable) && product.quantityAvailable > 0 &&
      Number.isSafeInteger(product.priceCents) && product.priceCents > 0);
    if (!products.length) return {state: 'sold-out', label: 'Sold Out', products};
    const prices = products.map(product => product.priceCents);
    const low = Math.min(...prices), high = Math.max(...prices);
    return {state: 'available', products, low, high,
      label: (low === high ? money(low) : money(low) + ' – ' + money(high)) + ' CAD'};
  }
  function validate(data) {
    if (!Array.isArray(data.collections) || !Array.isArray(data.packagingTypes)) throw new Error('Invalid collection data');
    const ids = new Set(), members = new Set();
    for (const collection of data.collections) {
      if (!collection.id || ids.has(collection.id) || !Array.isArray(collection.productIds) ||
        !data.packagingTypes.some(type => type.id === collection.packagingType)) throw new Error('Invalid collection');
      ids.add(collection.id);
      for (const id of collection.productIds) {
        if (members.has(id)) throw new Error('Product belongs to more than one packaging collection');
        members.add(id);
      }
    }
    return data;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {summarize, validate};
    return;
  }
  let collections = new Map();
  const ready = fetch('/api/collections.json', {cache: 'no-store'}).then(response => {
    if (!response.ok) throw new Error('Unable to load collections');
    return response.json();
  }).then(validate).then(data => {
    collections = new Map(data.collections.map(collection => [collection.id, collection]));
  });
  window.tpfCollections = {ready, summarize, get: id => collections.get(id)};
})();
