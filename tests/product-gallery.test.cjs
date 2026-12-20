const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() { this.listeners = {}; this.attributes = {}; this.dataset = {}; this.textContent = ''; this.open = false; }
  addEventListener(type, fn, options) { (this.listeners[type] ||= []).push({fn, capture: options === true || options?.capture}); }
  fire(type, properties = {}) {
    const event = {type, detail: 1, timeStamp: 0, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...properties};
    const handlers = this.listeners[type] || [];
    for (const handler of [...handlers.filter(h => h.capture), ...handlers.filter(h => !h.capture)]) {
      handler.fn(event); if (event.stopped) break;
    }
    return event;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  querySelector(selector) { return (this.children ||= {})[selector] ||= new Element(); }
  showModal() { this.open = true; }
  close() { this.open = false; this.fire('close'); }
  focus() {}
}

function setup(count = 8) {
  let now = 1000;
  const elements = new Map();
  const get = selector => { if (!elements.has(selector)) elements.set(selector, new Element()); return elements.get(selector); };
  const thumbs = Array.from({length:count}, (_, i) => Object.assign(new Element(), {dataset: {
    full:`photo-${i+1}.webp`, caption:`Photo ${i+1}`, viewbox:'0 0 500 500', width:'500', height:'500', transform:''
  }}));
  const document = {querySelector:get, querySelectorAll:selector => selector === '.thumbnail-button' ? thumbs : [],
    body:{dataset:{productId:'coin-027'}}, addEventListener() {}};
  const window = new Element(); window.tpfShop = {ready:Promise.resolve(), product:() => undefined};
  vm.runInNewContext(fs.readFileSync('js/product.js','utf8'), {document, window,
    localStorage:{getItem:()=>'[]'}, Date:class extends Date {static now() { return now; }}});
  const main = get('#open-photo'), enlarged = get('#lightbox-photo'), dialog = get('#photo-lightbox');
  const point = (x=200,y=200,id=1) => ({clientX:x,clientY:y,identifier:id});
  function swipe(dx,dy=0,duration=180,surface=main) {
    const a=point(),b=point(200+dx,200+dy);
    const events=[surface.fire('touchstart',{touches:[a],timeStamp:100}),
      surface.fire('touchmove',{touches:[b],timeStamp:100+duration/2}),
      surface.fire('touchend',{touches:[],changedTouches:[b],timeStamp:100+duration})];
    return events;
  }
  return {get,thumbs,main,enlarged,dialog,point,swipe,advance:ms=>{now+=ms;},
    photo:()=>get('#main-photo').querySelector('image').attributes.href};
}

test('left/right swipes change one photo and wrap at both ends', () => {
  const s=setup(); s.swipe(-100); assert.equal(s.photo(),'photo-2.webp');
  s.swipe(100); assert.equal(s.photo(),'photo-1.webp');
  s.swipe(100); assert.equal(s.photo(),'photo-8.webp');
  s.swipe(-100); assert.equal(s.photo(),'photo-1.webp');
});

test('vertical scrolls, diagonal drags, small movement and long holds do not switch photos or block native gestures', () => {
  const s=setup();
  for (const args of [[5,120],[-80,100],[-20,0],[-100,0,1400]]) {
    const events=s.swipe(...args); assert.equal(s.photo(),'photo-1.webp');
    assert.ok(events.every(e=>!e.defaultPrevented));
  }
});

test('pinch/multitouch and cancelled gestures cannot advance the gallery', () => {
  const s=setup(),a=s.point(),b=s.point(300,200,2);
  s.main.fire('touchstart',{touches:[a],timeStamp:0});
  s.main.fire('touchstart',{touches:[a,b],timeStamp:20});
  s.main.fire('touchend',{touches:[a],changedTouches:[b],timeStamp:60});
  s.main.fire('touchend',{touches:[],changedTouches:[s.point(80)],timeStamp:90});
  assert.equal(s.photo(),'photo-1.webp');
  s.main.fire('touchstart',{touches:[a]});s.main.fire('touchcancel');
  s.main.fire('touchend',{touches:[],changedTouches:[s.point(80)],timeStamp:200});
  assert.equal(s.photo(),'photo-1.webp');
});

test('swipe suppresses its compatibility click, while a new tap still enlarges the image', () => {
  const s=setup();s.swipe(-100);const click=s.main.fire('click');
  assert.equal(click.defaultPrevented,true);assert.equal(s.dialog.open,false);
  s.swipe(0);s.main.fire('click');assert.equal(s.dialog.open,true);
});

test('keyboard activation and later mouse clicks remain available after a swipe', () => {
  const s=setup();s.swipe(-100);s.main.fire('click',{detail:0});assert.equal(s.dialog.open,true);
  s.dialog.close();s.advance(501);s.main.fire('click');assert.equal(s.dialog.open,true);
});

test('enlarged-photo swipes keep the main photo, caption, count and selected thumbnail synchronized', () => {
  const s=setup();s.main.fire('click');s.swipe(-100,0,180,s.enlarged);
  assert.equal(s.dialog.open,true);assert.equal(s.photo(),'photo-2.webp');
  assert.equal(s.enlarged.querySelector('image').attributes.href,'photo-2.webp');
  assert.equal(s.get('#photo-counter').textContent,'2 / 8');
  assert.equal(s.get('#lightbox-counter').textContent,'Photo 2 of 8');
  assert.equal(s.thumbs[1].attributes['aria-pressed'],'true');
  assert.equal(s.thumbs[0].attributes['aria-pressed'],'false');
});

test('existing thumbnails and keyboard photo navigation continue to work', () => {
  const s=setup();s.thumbs[3].fire('click');assert.equal(s.photo(),'photo-4.webp');
  s.dialog.fire('keydown',{key:'ArrowRight'});assert.equal(s.photo(),'photo-5.webp');
  s.dialog.fire('keydown',{key:'ArrowLeft'});assert.equal(s.photo(),'photo-4.webp');
});

test('a single-photo listing keeps tap-to-enlarge without installing swipe handlers', () => {
  const s=setup(1);assert.equal(s.main.listeners.touchstart,undefined);
  s.main.fire('click');assert.equal(s.dialog.open,true);assert.equal(s.photo(),'photo-1.webp');
});
