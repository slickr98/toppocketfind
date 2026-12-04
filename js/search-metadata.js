/* Keep optional search availability aligned with the shop's existing stock check. */
(() => {
  'use strict';
  const element = document.getElementById('search-metadata');
  const shop = window.tpfShop;
  if (!element || !shop) return;
  let metadata;
  try { metadata = JSON.parse(element.textContent); } catch { return; }
  const product = metadata['@graph']?.find(node => node['@type'] === 'Product');
  if (!product) return;
  const schema = 'https://schema.org/';
  function update() {
    const current = shop.product(document.body.dataset.productId);
    if (!current || !product.offers) return;
    const offer = product.offers;
    if (Number.isSafeInteger(current.priceCents) && current.priceCents >= 0) {
      offer.price = (current.priceCents / 100).toFixed(2);
      offer.priceCurrency = current.currency;
    }
    const status = shop.stockStatus();
    // Never publish catalog seed quantities as live availability. Omit the
    // optional field while checking, offline, or using test-mode checkout.
    delete offer.availability;
    if (!status.checking && !status.failed && status.paymentMode === 'live' && shop.checkoutReady()) {
      offer.availability = schema + (current.purchasable !== false && current.status !== 'coming-soon' && current.quantityAvailable > 0 ? 'InStock' : 'OutOfStock');
    }
    element.textContent = JSON.stringify(metadata).replace(/</g, '\\u003c');
  }
  shop.ready.then(update).catch(() => {});
  window.addEventListener('tpf:stock', update);
})();
