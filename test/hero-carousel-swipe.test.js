// Home hero carousel and "View all photos" lightbox: swipe on a phone must
// move through the slides, including swipe from the room photo to Charity's video
// and from the video (slide 2) to the next photo. The swipe handlers ignore the video control bar.
// The handlers live in the inline script on index.html.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function classListOf(node) {
  const read = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
  const write = (set) => {
    node.className = [...set].join(" ");
  };
  return {
    add(c) {
      const set = read();
      set.add(c);
      write(set);
    },
    remove(c) {
      const set = read();
      set.delete(c);
      write(set);
    },
    toggle(c, force) {
      const set = read();
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c);
      else set.delete(c);
      write(set);
      return on;
    },
    contains(c) {
      return read().has(c);
    },
  };
}

function matches(node, sel) {
  if (sel.startsWith(".")) return String(node.className || "").split(/\s+/).includes(sel.slice(1));
  if (sel.startsWith("#")) return node.id === sel.slice(1);
  if (sel.includes(".")) {
    const [tag, cls] = sel.split(".");
    return node.tagName === tag.toUpperCase() && String(node.className || "").split(/\s+/).includes(cls);
  }
  return node.tagName === sel.toUpperCase();
}

function walk(node, acc = []) {
  acc.push(node);
  for (const c of node.children || []) walk(c, acc);
  return acc;
}

function queryAll(root, sel, includeSelf = false) {
  const parts = sel.trim().split(/\s+/);
  if (parts.length > 1) {
    let set = queryAll(root, parts[0], includeSelf);
    for (const part of parts.slice(1)) set = set.flatMap((n) => queryAll(n, part, false));
    return set;
  }
  const nodes = includeSelf ? walk(root) : walk(root).slice(1);
  return nodes.filter((n) => matches(n, sel));
}

function el(tag, attrs = {}) {
  const node = {
    tagName: String(tag).toUpperCase(),
    id: attrs.id || "",
    className: attrs.className || attrs.class || "",
    parentElement: null,
    children: [],
    style: {},
    attrs: { ...attrs },
    _listeners: {},
    _rect: attrs.rect || { top: 0, bottom: 250, left: 0, right: 390, width: 390, height: 250, x: 0, y: 0 },
    textContent: attrs.textContent || "",
    hidden: !!attrs.hidden,
    type: attrs.type,
    src: attrs.src || "",
    currentTime: 0,
    muted: true,
    paused: true,
    controls: true,
  };
  Object.defineProperty(node, "classList", {
    get() {
      return classListOf(node);
    },
  });
  node.setAttribute = (k, v) => {
    node.attrs[k] = v;
    if (k === "id") node.id = v;
    if (k === "class") node.className = v;
  };
  node.getAttribute = (k) => (k === "id" ? node.id : k === "class" ? node.className : node.attrs[k]);
  node.addEventListener = (t, fn) => {
    (node._listeners[t] = node._listeners[t] || []).push(fn);
  };
  node.appendChild = (c) => {
    c.parentElement = node;
    node.children.push(c);
    return c;
  };
  node.querySelectorAll = (sel) => queryAll(node, sel, false);
  node.querySelector = (sel) => node.querySelectorAll(sel)[0] || null;
  node.getBoundingClientRect = () => node._rect;
  node.play = () => Promise.resolve();
  node.pause = () => {
    node.paused = true;
  };
  return node;
}

function dispatch(from, type, init) {
  const ev = {
    type,
    target: init.target || from,
    currentTarget: from,
    changedTouches: init.changedTouches || [],
    stopPropagation() {
      ev._stopped = true;
    },
    preventDefault() {},
    key: init.key,
  };
  let n = from;
  while (n && !ev._stopped) {
    ev.currentTarget = n;
    for (const fn of n._listeners[type] || []) fn(ev);
    n = n.parentElement;
  }
  return ev;
}

function swipe(target, x1, y1, x2, y2) {
  const touch = (x, y) => ({ changedTouches: [{ clientX: x, clientY: y }], target });
  dispatch(target, "touchstart", touch(x1, y1));
  dispatch(target, "touchend", touch(x2, y2));
}

function boot() {
  const photo = el("img", { className: "slide active", src: "/images/real-lying-home-hero.webp" });
  const video = el("video", { id: "heroVideo", className: "slide" });
  const photos = [
    photo,
    el("img", { className: "slide", src: "/images/real-lying-hero-woman-machines.webp" }),
    el("img", { className: "slide", src: "/images/chamber-homegym.webp" }),
  ];
  const dots = el("div", { id: "heroDots", className: "hero-dots" });
  const pill = el("button", { className: "gallery-pill" });
  const hero = el("div", { className: "hero" });
  for (const n of [photo, video, photos[1], photos[2], dots, pill]) hero.appendChild(n);

  const lbImg = el("img", { id: "lbImg", className: "lb-img" });
  const lbCount = el("div", { id: "lbCount", className: "lb-count" });
  const lbPrev = el("button", { className: "lb-nav lb-prev" });
  const lbNext = el("button", { className: "lb-nav lb-next" });
  const lbX = el("button", { className: "lb-x" });
  const lb = el("div", { id: "lb", className: "lb", hidden: true });
  for (const n of [lbX, lbPrev, lbImg, lbNext, lbCount]) lb.appendChild(n);

  const root = el("body");
  root.appendChild(hero);
  root.appendChild(lb);

  const byId = {};
  for (const n of walk(root)) if (n.id) byId[n.id] = n;

  const docListeners = {};
  const document = {
    getElementById: (id) => byId[id] || null,
    querySelector: (sel) => queryAll(root, sel, true)[0] || null,
    querySelectorAll: (sel) => queryAll(root, sel, true),
    createElement: (tag) => el(tag),
    addEventListener: (t, fn) => {
      (docListeners[t] = docListeners[t] || []).push(fn);
    },
    body: root,
  };

  const timers = {};
  let timerSeq = 0;
  const setInterval = (fn) => {
    timerSeq += 1;
    timers[timerSeq] = fn;
    return timerSeq;
  };
  const clearInterval = (id) => {
    delete timers[id];
  };

  const window = {
    matchMedia: (q) => ({ matches: /prefers-reduced-motion:\s*reduce/.test(q), media: q, addListener() {}, addEventListener() {} }),
    document,
    setInterval,
    clearInterval,
  };

  const lightboxSrc = html.match(/\/\* photo lightbox \*\/[\s\S]*?(?=\/\* hero carousel)/);
  const heroSrc = html.match(/\/\* hero carousel[\s\S]*?\}\)\(\);/);
  assert.ok(lightboxSrc, "photo lightbox script is in index.html");
  assert.ok(heroSrc, "hero carousel script is in index.html");

  const ctx = { document, window, console, LBI: undefined, lbi: undefined, lbShow: undefined, lbOpen: undefined, lbClose: undefined, lbGo: undefined, lbBackdrop: undefined, setInterval, clearInterval };
  vm.createContext(ctx);
  vm.runInContext(lightboxSrc[0] + "\n" + heroSrc[0], ctx);
  assert.ok(dots.children.length >= 4, "hero IIFE should create a dot for each slide");
  return { video, photos, hero, dots, lb, lbImg, lbCount, ctx, document };
}

function activeIndex(hero) {
  return hero.children.filter((n) => n.classList.contains("slide")).findIndex((n) => n.classList.contains("active"));
}

test("hero carousel starts on the room photo, then Charity's video, then the remaining photos", () => {
  const { video, photos, hero } = boot();
  assert.equal(hero.children[0].tagName, "IMG");
  assert.equal(hero.children[0].src, "/images/real-lying-home-hero.webp");
  assert.equal(hero.children[1], video);
  assert.equal(hero.children[2].src, "/images/real-lying-hero-woman-machines.webp");
  assert.equal(activeIndex(hero), 0, "first slide is the room photo");
  assert.ok(photos[0].classList.contains("active"));
  assert.ok(!video.classList.contains("active"));
});

test("hero carousel swipe left on the room photo (slide 0) advances to Charity's video (slide 1)", () => {
  const { photos, video, hero } = boot();
  assert.equal(activeIndex(hero), 0);
  swipe(photos[0], 260, 120, 100, 120);
  assert.equal(activeIndex(hero), 1, "swipe left on the photo must show the video");
  assert.ok(video.classList.contains("active"));
});

test("hero carousel swipe left on Charity's video at slide 1 advances to the next photo (slide 2)", () => {
  const { video, hero, dots } = boot();
  dispatch(dots.children[1], "click", { target: dots.children[1] });
  assert.equal(activeIndex(hero), 1, "video is slide 1");
  assert.equal(hero.children[1].tagName, "VIDEO");
  // a clear horizontal swipe across the middle of the video, well above the control bar
  swipe(video, 260, 120, 100, 120);
  assert.equal(activeIndex(hero), 2, "swipe left on the video must show the next photo");
  assert.match(hero.children[2].src, /real-lying-hero-woman-machines\.webp$/);
});

test("hero carousel swipe left on a later photo slide advances to the next photo", () => {
  const { photos, hero, dots } = boot();
  dispatch(dots.children[2], "click", { target: dots.children[2] });
  assert.equal(activeIndex(hero), 2);
  swipe(photos[1], 260, 120, 100, 120);
  assert.equal(activeIndex(hero), 3);
});

test("hero carousel vertical swipe on the video does not change slides", () => {
  const { video, hero, dots } = boot();
  dispatch(dots.children[1], "click", { target: dots.children[1] });
  assert.equal(activeIndex(hero), 1);
  swipe(video, 200, 80, 200, 200);
  assert.equal(activeIndex(hero), 1);
});

test("hero carousel swipe on the video control bar does not change slides", () => {
  const { video, hero, dots } = boot();
  dispatch(dots.children[1], "click", { target: dots.children[1] });
  assert.equal(activeIndex(hero), 1);
  // default mock video is 250 px tall; the native control bar is the bottom 56 px
  swipe(video, 260, 220, 100, 220);
  assert.equal(activeIndex(hero), 1);
});

test("lightbox swipe left shows the next photo in LBI", () => {
  const { ctx, lb, lbImg, lbCount } = boot();
  ctx.lbOpen(0);
  assert.equal(lb.hidden, false);
  assert.match(lbImg.src, /real-lying-home-hero\.webp$/);
  assert.equal(lbCount.textContent, "1 / 7");
  swipe(lbImg, 260, 400, 100, 400);
  assert.match(lbImg.src, /real-lying-hero-woman-machines\.webp$/);
  assert.equal(lbCount.textContent, "2 / 7");
});
