const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {summarize, validate} = require('../js/collections.js');
const config = JSON.parse(fs.readFileSync('api/collections.json'));
const collection = config.collections[0];
const products = JSON.parse(fs.readFileSync('api/coins.json')).products;
const live = {checking:false,failed:false,paymentMode:'live'};
const lookup = rows => id => rows.find(product => product.id === id);

test('collection covers exactly the ten individual case-and-sleeve silver dollars', () => {
  validate(config);
  assert.deepEqual(collection.productIds, Array.from({length:10}, (_, i) => `coin-${String(i+7).padStart(3,'0')}`));
  const summary = summarize(collection, lookup(products), live);
  assert.equal(summary.label, '$35.00 – $65.00 CAD');
  assert.equal(summary.products.length,10);
  assert.equal(summary.products.reduce((sum,p)=>sum+p.quantityAvailable,0),21);
  for (const product of summary.products) {
    assert.match(product.includes,/protective case with original sleeve/);
    assert.equal(product.coinCount,1);
    assert.ok(fs.existsSync(product.url));
  }
});
test('sold-out minimum and maximum prices are excluded, then all-sold-out is explicit', () => {
  const rows = products.map(p => ({...p}));
  for (const p of rows) if (p.priceCents===3500 || p.priceCents===6500) p.quantityAvailable=0;
  assert.equal(summarize(collection,lookup(rows),live).label,'$37.50 – $42.50 CAD');
  rows.forEach(p=>p.quantityAvailable=0);
  const summary=summarize(collection,lookup(rows),live);
  assert.equal(summary.label,'Sold Out'); assert.equal(summary.products.length,0);
});
test('one remaining price or many equal prices render a single price', () => {
  const rows=products.map(p=>({...p,quantityAvailable:p.id==='coin-007'?1:0}));
  assert.equal(summarize(collection,lookup(rows),live).label,'$42.50 CAD');
  rows.forEach(p=>{p.quantityAvailable=1;p.priceCents=3995});
  assert.equal(summarize(collection,lookup(rows),live).label,'$39.95 CAD');
});
test('a later price or stock change recalculates from current products', () => {
  const rows=products.map(p=>({...p}));
  rows.find(p=>p.id==='coin-010').priceCents=2995;
  assert.equal(summarize(collection,lookup(rows),live).label,'$29.95 – $65.00 CAD');
  rows.find(p=>p.id==='coin-010').quantityAvailable=0;
  assert.equal(summarize(collection,lookup(rows),live).label,'$35.00 – $65.00 CAD');
});
test('future raw and case-only collections calculate independently', () => {
  const rows=[...products,{id:'raw-test',priceCents:2000,quantityAvailable:2,purchasable:true},
    {id:'case-test',priceCents:3000,quantityAvailable:1,purchasable:true}];
  assert.equal(summarize({productIds:['raw-test']},lookup(rows),live).label,'$20.00 CAD');
  assert.equal(summarize({productIds:['case-test']},lookup(rows),live).label,'$30.00 CAD');
  assert.equal(summarize(collection,lookup(rows),live).label,'$35.00 – $65.00 CAD');
  assert.deepEqual(config.packagingTypes.map(p=>p.id),['case-and-sleeve','case-only','raw']);
});
test('pending or failed inventory never advertises seed prices or a false sold-out state', () => {
  assert.equal(summarize(collection,lookup(products),null).state,'checking');
  assert.equal(summarize(collection,lookup(products),{...live,checking:true}).label,'Checking prices…');
  assert.equal(summarize(collection,lookup(products),{...live,failed:true}).label,'Prices unavailable');
});
test('unavailable previews, unknown products and invalid price or quantity cannot set the range', () => {
  const rows=[{id:'coming',priceCents:1,quantityAvailable:1,status:'coming-soon'},
    {id:'disabled',priceCents:2,quantityAvailable:1,purchasable:false},
    {id:'null',priceCents:null,quantityAvailable:1},{id:'negative',priceCents:-1,quantityAvailable:1},
    {id:'bad-stock',priceCents:1,quantityAvailable:-1}];
  assert.equal(summarize({productIds:[...rows.map(p=>p.id),'missing']},lookup(rows),live).state,'sold-out');
});
test('invalid membership and duplicate packaging assignments are rejected', () => {
  assert.throws(()=>validate({}),/Invalid collection data/);
  assert.throws(()=>validate({...config,collections:[collection,collection]}),/Invalid collection/);
  assert.throws(()=>validate({...config,collections:[collection,{...collection,id:'raw',packagingType:'raw'}]}),/more than one/);
});
test('collection metadata links existing products and does not sell the illustrative artwork', () => {
  const html=fs.readFileSync(collection.url,'utf8');
  const graph=JSON.parse(html.match(/<script id="search-metadata" type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  assert.equal(graph.some(p=>p['@type']==='Product'||p['@type']==='AggregateOffer'||p.offers),false);
  const list=graph.find(p=>p['@type']==='ItemList'); assert.equal(list.numberOfItems,10);
  assert.deepEqual(list.itemListElement.map(p=>p.url),collection.productIds.map(id=>'https://www.toppocketfind.ca/'+lookup(products)(id).url));
  for(const item of list.itemListElement) assert.ok(fs.readFileSync('sitemap.xml','utf8').includes(item.url));
});
