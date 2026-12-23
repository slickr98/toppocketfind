const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const coin = JSON.parse(fs.readFileSync('api/coins.json')).products[0];
async function setup(initial = '[]', products = [coin]) {
  const values = new Map([['tpf_cart', initial]]);
  const window = new EventTarget();
  const document = new EventTarget(); document.hidden = true;
  const context = {window, document, localStorage: {getItem: k => values.get(k) || null, setItem: (k,v) => values.set(k,v)},
    Event, AbortSignal, setInterval: () => {}, fetch: async url => ({ok: true, json: async () => url === '/api/coins.json' ? {products} : {products:products.map(p=>({id:p.id,quantityAvailable:p.quantityAvailable})),checkoutReady:false}})};
  vm.runInNewContext(fs.readFileSync('js/shop.js','utf8'), context);
  await window.tpfShop.ready;
  await window.tpfShop.refreshStock();
  return {shop: window.tpfShop, context, values};
}
test('quantity accumulates to stock cap, totals in cents, remove frees bag space', async () => {
  const {shop} = await setup();
  shop.add('coin-001', 1); shop.add('coin-001', 2);
  assert.equal(shop.get()[0].qty, 3);
  assert.equal(shop.get()[0].priceCents * shop.get()[0].qty, 12750);
  assert.throws(() => shop.add('coin-001', 1));
  shop.setQuantity('coin-001', 2); shop.add('coin-001', 1);
  assert.equal(shop.get()[0].qty, 3);
  shop.setQuantity('coin-001', 0); assert.equal(shop.get().length, 0);
});
test('bad local data and manipulated prices are normalized', async () => {
  for (const text of ('[null]|{}|invalid').split('|')) {
    const {shop} = await setup(text); assert.equal(shop.get().length, 0);
  }
  const {shop} = await setup(JSON.stringify([{id:'coin-001',qty:999,priceCents:1,title:'fake',maxQty:999}]));
  assert.equal(shop.get()[0].qty, 3); assert.equal(shop.get()[0].priceCents, 4250);
  assert.equal(shop.get()[0].title, coin.title);
});
test('live stock refresh clamps existing bag and handles sold out', async () => {
  const {shop,context} = await setup(); shop.add('coin-001', 3);
  context.fetch = async url => ({ok:true,json:async()=>url === '/api/coins.json' ? {products:[coin]} : ({products:[{id:'coin-001',quantityAvailable:1}],checkoutReady:true,paymentMode:'live'})});
  await shop.refreshStock(); assert.equal(shop.get()[0].qty,1); assert.equal(shop.checkoutReady(),true);
  context.fetch = async url => ({ok:true,json:async()=>url === '/api/coins.json' ? {products:[coin]} : ({products:[{id:'coin-001',quantityAvailable:0}],checkoutReady:true,paymentMode:'live'})});
  await shop.refreshStock(); assert.equal(shop.get().length,0); assert.throws(()=>shop.add('coin-001',1));
});
test('slow stock requests are shared, disable checkout while pending, and recover', async () => {
  const {shop,context} = await setup();
  await shop.refreshStock();
  let finish, requests = 0;
  context.fetch = url => { if (url === '/api/coins.json') return Promise.resolve({ok:true,json:async()=>({products:[coin]})}); requests++; return new Promise(resolve => { finish = resolve; }); };
  const first = shop.refreshStock();
  const second = shop.refreshStock();
  assert.equal(requests, 1);
  assert.equal(shop.stockStatus().checking, true);
  assert.equal(shop.checkoutReady(), false);
  finish({ok:true,json:async()=>({products:[{id:'coin-001',quantityAvailable:3}],checkoutReady:true,paymentMode:'test'})});
  await Promise.all([first,second]);
  assert.equal(shop.stockStatus().checking, false);
  assert.equal(shop.stockStatus().paymentMode, 'test');
  assert.equal(shop.checkoutReady(), true);
});
test('unavailable backend never claims checkout is ready', async () => {
  const {shop,context} = await setup(); context.fetch = async()=>{throw new Error('offline')};
  await shop.refreshStock(); assert.equal(shop.checkoutReady(),false);
  shop.add('coin-001',1); assert.equal(shop.get()[0].qty,1);
});

test('coming-soon coins stay out of carts even when stock service reports stock', async () => {
  const catalogUpcoming = JSON.parse(fs.readFileSync('api/coins.json')).products.filter(row => row.status === 'coming-soon');
  assert.deepEqual(catalogUpcoming.map(row => row.id), []);
  const upcoming = [...catalogUpcoming, {...coin, id: 'preview-test', status: 'coming-soon', purchasable: false, quantityAvailable: 0, priceCents: null}];
  for (const row of upcoming) {
    assert.equal(row.purchasable, false);
    assert.equal(row.quantityAvailable, 0);
  }
  const initial = JSON.stringify(upcoming.map(row => ({id: row.id, qty: 1, priceCents: 1})));
  const {shop, context} = await setup(initial, [coin, ...upcoming]);
  assert.equal(shop.get().length, 0);
  for (const row of upcoming) assert.throws(() => shop.add(row.id, 1), /coming soon/);
  context.fetch = async url => ({ok: true, json: async () => url === '/api/coins.json' ? {products:[coin,...upcoming]} : ({products: [coin,...upcoming].map(row => ({id: row.id, quantityAvailable: 3})), checkoutReady: true, paymentMode: 'live'})});
  await shop.refreshStock();
  for (const row of upcoming) {
    assert.equal(shop.product(row.id).quantityAvailable, 0);
    assert.throws(() => shop.add(row.id, 1), /coming soon/);
  }
  shop.add(coin.id, 1);
  assert.equal(shop.get()[0].id, coin.id);
});

test('Millennium collection sells as one twelve-quarter unit at CAD24.95', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === 'coin-017');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.coinCount, 12);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].qty, 1);
  assert.equal(shop.get()[0].priceCents, 2495);
  assert.throws(() => shop.add(product.id, 1));
});


for (const [id, cents, stock] of [['coin-007', 4250, 2], ['coin-008', 3750, 2], ['coin-009', 3750, 2], ['coin-010', 3500, 2], ['coin-011', 3500, 2], ['coin-012', 3750, 2], ['coin-013', 3750, 2], ['coin-014', 6500, 3], ['coin-015', 6500, 3], ['coin-016', 6500, 1]]) {
  test(`${id} sells individually at its approved price with a ${stock}-coin stock limit`, async () => {
    const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === id);
    const {shop} = await setup('[]', [product]);
    shop.add(product.id, stock);
    assert.equal(shop.get()[0].qty, stock);
    assert.equal(shop.get()[0].priceCents, cents);
    assert.equal(shop.get()[0].priceCents * shop.get()[0].qty, cents * stock);
    assert.throws(() => shop.add(product.id, 1));
  });
}


test('Volunteers coin with folder sells at CAD24.95 with a one-item limit', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === 'coin-018');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.coinCount, 1);
  assert.match(product.includes, /Display stand not included/);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].qty, 1);
  assert.equal(shop.get()[0].priceCents, 2495);
  assert.throws(() => shop.add(product.id, 1));
});


test('Juan Pérez silver dollar sells at CAD84.95 with a one-item cap', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === 'coin-019');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.coinCount, 1);
  assert.match(product.includes, /Display stand not included/);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].qty, 1);
  assert.equal(shop.get()[0].priceCents, 8495);
  assert.throws(() => shop.add(product.id, 1));
});


test('Royal Visit medals sell individually at CAD69.95 with a two-medal cap', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === 'coin-020');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.coinCount, 1);
  assert.equal(product.itemType, 'Commemorative medal');
  assert.throws(() => shop.add(product.id, 3));
  shop.add(product.id, 1); shop.add(product.id, 1);
  assert.equal(shop.get()[0].qty, 2);
  assert.equal(shop.get()[0].priceCents, 6995);
  assert.equal(shop.get()[0].qty * shop.get()[0].priceCents, 13990);
  assert.throws(() => shop.add(product.id, 1));
});


test('Gretzky 08468 is one separately numbered medallion at CAD34.95', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(row => row.id === 'coin-021');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.serialNumber, '08468');
  assert.equal(product.composition, 'Solid nickel silver');
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].qty, 1);
  assert.equal(shop.get()[0].priceCents, 3495);
  assert.throws(() => shop.add(product.id, 1));
});


test('Gretzky 28819 has its own one-unit stock independent of 08468', async () => {
  const products = JSON.parse(fs.readFileSync('api/coins.json')).products;
  const first = products.find(p => p.id === 'coin-021');
  const second = products.find(p => p.id === 'coin-022');
  const {shop} = await setup('[]', [first, second]);
  assert.equal(second.serialNumber, '28819');
  assert.equal(second.priceCents, 3495);
  assert.throws(() => shop.add(second.id, 2));
  shop.add(first.id, 1); shop.add(second.id, 1);
  assert.equal(shop.get().length, 2);
  assert.throws(() => shop.add(second.id, 1));
  shop.setQuantity(second.id, 0);
  assert.equal(shop.get().length, 1);
  assert.equal(shop.get()[0].id, first.id);
  assert.equal(shop.get()[0].qty, 1);
});


test('Washington medallion sells at CAD14.95 with one available and capsule only', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(p => p.id === 'coin-023');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.priceCents, 1495);
  assert.match(product.includes, /no presentation box included/i);
  assert.equal(product.mint, null); assert.equal(product.year, null);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].priceCents, 1495);
  assert.throws(() => shop.add(product.id, 1));
});


test('refresh updates prices with verified inventory and never restores stock from catalog seeds', async () => {
  const {shop,context} = await setup(); shop.add(coin.id,1);
  const changed={...coin,priceCents:4500,quantityAvailable:999};
  context.fetch = async url => ({ok:true,json:async()=>url === '/api/coins.json' ? {products:[changed]} : {products:[{id:coin.id,quantityAvailable:1}],checkoutReady:true,paymentMode:'live'}});
  await shop.refreshStock();
  assert.equal(shop.get()[0].priceCents,4500);
  assert.equal(shop.product(coin.id).quantityAvailable,1);
  context.fetch = async url => ({ok:true,json:async()=>url === '/api/coins.json' ? {products:[changed]} : {products:[],checkoutReady:true,paymentMode:'live'}});
  await shop.refreshStock();
  assert.equal(shop.product(coin.id).quantityAvailable,0);
  assert.equal(shop.get().length,0);
});


test('Olympic silver stamp set is one CAD179.95 sale unit containing three matching pieces', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(p => p.id === 'coin-025');
  const {shop} = await setup('[]', [product]);
  assert.equal(product.coinCount, 3); assert.equal(product.serialNumber, '001497');
  assert.match(product.includes, /complete set of three/i);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].priceCents, 17995); assert.equal(shop.get()[0].qty, 1);
  assert.throws(() => shop.add(product.id, 1));
});


test('Newfoundland medal cart uses CAD89.95 and enforces one medal with ribbon and pin', async () => {
  const product = JSON.parse(fs.readFileSync('api/coins.json')).products.find(p => p.id === 'coin-026');
  const {shop} = await setup('[]', [product]);
  assert.throws(() => shop.add(product.id, 2));
  shop.add(product.id, 1);
  assert.equal(shop.get()[0].priceCents, 8995); assert.equal(shop.get()[0].qty, 1);
  assert.throws(() => shop.add(product.id, 1));
});


test('PEI centennial set sells seven pieces as one CAD29.95 purchase with a one-set cap', async () => {
 const p = JSON.parse(fs.readFileSync('api/coins.json')).products.find(p => p.id === 'coin-027');
 const {shop} = await setup('[]', [p]);
 assert.equal(p.coinCount,7); assert.match(p.includes,/six 1985 Canadian coins/i);
 assert.throws(() => shop.add(p.id,2)); shop.add(p.id,1);
 assert.equal(shop.get()[0].priceCents,2995); assert.equal(shop.get()[0].qty,1);
 assert.throws(() => shop.add(p.id,1));
});


test('Montgomery trade dollars sell individually at CAD32.50 with a three-coin cap', async () => {
 const p = JSON.parse(fs.readFileSync('api/coins.json')).products.find(p => p.id === 'coin-028');
 const {shop} = await setup('[]', [p]);
 assert.equal(p.coinCount,1); assert.match(p.includes,/original presentation case and historical information card/);
 assert.throws(() => shop.add(p.id,4));
 shop.add(p.id,1); shop.add(p.id,1); shop.add(p.id,1);
 assert.equal(shop.get()[0].qty,3); assert.equal(shop.get()[0].priceCents,3250);
 assert.equal(shop.get()[0].qty*shop.get()[0].priceCents,9750);
 assert.throws(() => shop.add(p.id,1));
});
