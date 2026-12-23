const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const products = JSON.parse(fs.readFileSync('api/coins.json')).products;
const metadataFor = product => JSON.parse(fs.readFileSync(product.url, 'utf8')
  .match(/<script id="search-metadata" type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

async function setup(product = products[0]) {
  const element = {textContent: JSON.stringify(metadataFor(product))};
  const window = new EventTarget();
  let current = {...product};
  let status = {checking: true, failed: false, paymentMode: null};
  let ready = true;
  window.tpfShop = {ready: Promise.resolve(), product: () => current,
    stockStatus: () => status, checkoutReady: () => ready};
  const context = {window, document: {getElementById: () => element,
    body: {dataset: {productId: product.id}}}};
  vm.runInNewContext(fs.readFileSync('js/search-metadata.js', 'utf8'), context);
  await window.tpfShop.ready;
  return {element, current, status, setReady: value => { ready = value; },
    update: () => window.dispatchEvent(new Event('tpf:stock')),
    offer: () => JSON.parse(element.textContent)['@graph'].find(p => p['@type'] === 'Product').offers};
}

test('all static offers match checkout prices, represent actual photographs and avoid seed-stock claims', () => {
  for (const product of products) {
    const data = metadataFor(product);
    if (!product.purchasable || product.priceCents === null) {
      assert.equal(data['@graph'].some(p => p['@type'] === 'Product' || p.offers), false);
      assert.equal(data['@graph'].some(p => p['@type'] === 'WebPage'), true);
      continue;
    }
    const item = data['@graph'].find(p => p['@type'] === 'Product');
    assert.equal(item.sku, product.id);
    assert.equal(item.offers.price, (product.priceCents / 100).toFixed(2));
    assert.equal(item.offers.priceCurrency, 'CAD');
    assert.equal(item.offers.availability, undefined);
    assert.equal(item.offers.inventoryLevel, undefined);
    assert.equal(item.aggregateRating, undefined);
    assert.equal(item.gtin, undefined);
    const actual = product.images.filter(p => !['packaging', 'presentation'].includes(p.kind)).map(p => p.src);
    assert.ok(item.image.length > 0);
    for (const image of item.image) {
      assert.ok(actual.includes(new URL(image.contentUrl).pathname.slice(1)));
      assert.equal(image.url, image.contentUrl);
      assert.ok(image.caption.startsWith(product.title));
    }
    assert.equal(item.offers.shippingDetails.shippingRate.value, 0);
    assert.equal(item.offers.shippingDetails.shippingDestination.addressCountry, 'CA');
    const returns = item.offers.hasMerchantReturnPolicy;
    assert.equal(returns.merchantReturnDays, 14);
    assert.equal(returns.returnFees, 'https://schema.org/ReturnFeesCustomerResponsibility');
    assert.equal(returns.itemDefectReturnFees, 'https://schema.org/FreeReturn');
  }
});

test('stock updates cover available, sold out, retries, failures and recovery without fetching again', async () => {
  const s = await setup();
  assert.equal(s.offer().availability, undefined);
  Object.assign(s.status, {checking: false, paymentMode: 'live'}); s.update();
  assert.equal(s.offer().availability, 'https://schema.org/InStock');
  s.current.quantityAvailable = 0; s.update();
  assert.equal(s.offer().availability, 'https://schema.org/OutOfStock');
  s.status.checking = true; s.update();
  assert.equal(s.offer().availability, undefined);
  Object.assign(s.status, {checking: false, failed: true}); s.update();
  assert.equal(s.offer().availability, undefined);
  s.current.quantityAvailable = 1; s.status.failed = false; s.update();
  assert.equal(s.offer().availability, 'https://schema.org/InStock');
});

test('test-mode or disabled checkout does not advertise live stock, while catalog price changes propagate', async () => {
  const s = await setup();
  Object.assign(s.status, {checking: false, paymentMode: 'test'}); s.update();
  assert.equal(s.offer().availability, undefined);
  s.status.paymentMode = 'live'; s.setReady(false); s.update();
  assert.equal(s.offer().availability, undefined);
  s.setReady(true); s.current.priceCents = 3750; s.update();
  assert.equal(s.offer().price, '37.50');
  assert.equal(s.offer().availability, 'https://schema.org/InStock');
  s.current.purchasable = false; s.update();
  assert.equal(s.offer().availability, 'https://schema.org/OutOfStock');
});

test('the Canoe offer describes one complete three-coin lot at the lot price', async () => {
  const lot = products.find(p => p.id === 'coin-006');
  const item = metadataFor(lot)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.offers.price, '99.95');
  assert.match(item.description, /Three .*one shared presentation folder/);
  assert.equal(item.additionalProperty.find(p => p.name === 'Coins per purchase quantity').value, 3);
  assert.ok(item.image[0].contentUrl.endsWith('01-three-coins-photo.jpg'));
});


test('Gretzky metadata preserves manufacturer, serial, alloy and medallion classification', () => {
  const p = products.find(p => p.id === 'coin-021');
  const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.category, 'Collectible medallions');
  assert.equal(item.brand.name, 'The Highland Mint');
  assert.equal(item.serialNumber, '08468');
  assert.equal(item.offers.price, '34.95');
  assert.equal(item.additionalProperty.find(p => p.name === 'Composition').value, 'Solid nickel silver');
  assert.equal(item.additionalProperty.find(p => p.name === 'Medallions per purchase quantity').value, 1);
});

test('Second Gretzky metadata preserves manufacturer, serial, alloy and medallion classification', () => {
  const p = products.find(p => p.id === 'coin-022');
  const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.category, 'Collectible medallions');
  assert.equal(item.brand.name, 'The Highland Mint');
  assert.equal(item.serialNumber, '28819');
  assert.equal(item.offers.price, '34.95');
  assert.equal(item.additionalProperty.find(p => p.name === 'Composition').value, 'Solid nickel silver');
  assert.equal(item.additionalProperty.find(p => p.name === 'Medallions per purchase quantity').value, 1);
});


test('Washington offer omits unknown maker and year and preserves capsule-only inclusion', () => {
  const p = products.find(p => p.id === 'coin-023');
  const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.brand, undefined);
  assert.equal(item.serialNumber, undefined);
  assert.equal(item.additionalProperty.some(p => p.name === 'Year'), false);
  assert.equal(item.offers.price, '14.95');
  assert.equal(item.category, 'Collectible medallions');
  assert.match(item.description, /no presentation box included/i);
  assert.match(item.additionalProperty.find(p => p.name === 'Composition').value, /unverified/);
});


test('Olympic stamp set metadata preserves issuer, serial, complete-set price and classification', () => {
  const p = products.find(p => p.id === 'coin-025');
  const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.category, 'Silver Collectibles'); assert.equal(item.brand.name, 'Canada Post');
  assert.equal(item.serialNumber, '001497'); assert.equal(item.offers.price, '179.95');
  assert.equal(item.additionalProperty.find(p => p.name === 'Silver stamp replicas per purchase quantity').value, 3);
  assert.equal(item.additionalProperty.find(p => p.name === 'Composition').value, '.999 fine silver');
  assert.match(item.description, /complete set of three/i);
});


test('Newfoundland medal metadata retains unverified metal and historical classification', () => {
  const p = products.find(p => p.id === 'coin-026');
  const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
  assert.equal(item.category, 'Historical Collectibles'); assert.equal(item.offers.price, '89.95');
  assert.match(item.additionalProperty.find(p => p.name === 'Composition').value, /unverified/);
  assert.match(item.description, /dark green ribbon and metal pin/);
  assert.equal(item.brand, undefined); assert.equal(item.serialNumber, undefined);
});


test('PEI presentation set metadata describes six coins plus medallion and excludes stand', () => {
 const p = products.find(p => p.id === 'coin-027');
 const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
 assert.equal(item.category,'Coin Sets'); assert.equal(item.offers.price,'29.95');
 assert.equal(item.additionalProperty.find(p => p.name === 'Coins and medallions per purchase quantity').value,7);
 assert.match(item.description,/Display stand not included/);
 assert.equal(item.brand,undefined); assert.equal(item.serialNumber,undefined);
});


test('Montgomery metadata uses actual coin photos and preserves individual trade-dollar classification', () => {
 const p = products.find(p => p.id === 'coin-028');
 const item = metadataFor(p)['@graph'].find(p => p['@type'] === 'Product');
 assert.equal(item.category,'Historical Collectibles'); assert.equal(item.offers.price,'32.50');
 assert.equal(item.brand.name,'Sherritt Mint'); assert.equal(item.serialNumber,undefined);
 assert.equal(item.additionalProperty.find(p => p.name === 'Trade dollars per purchase quantity').value,1);
 assert.equal(item.additionalProperty.find(p => p.name === 'Composition').value,'Nickel-bonded steel');
 assert.match(item.description,/original presentation case and historical information card/);
 assert.equal(item.image.length,2);
 assert.ok(item.image[0].contentUrl.endsWith('03-montgomery-school-coin.webp'));
 assert.ok(item.image.every(im => !/presentation-artwork|information-card/.test(im.contentUrl)));
});
