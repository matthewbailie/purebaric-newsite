// Removal of the expired Black Friday 2026 code (bf2026 block, PB_BF, bf-on / bf-only / bf-off).
// Fixtures only; no network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const html = read("index.html");

test("index.html: no Black Friday code or strings are left", () => {
  for (const s of ["Black Friday", "black-friday", "PB_BF", "bf-on", "bf-only", "bf-off", "bfBanner", "bf-pill", "bf2026", "Nov 27"]) assert.ok(!html.includes(s), s);
});

test("index.html: the eyebrow still reads exactly '● Now delivering across Utah'", () => {
  assert.match(html, /<span class="eyebrow2">● Now delivering across Utah<\/span>\n/);
});

test("index.html: the promo band copy is still visible, with no class or CSS that can hide it", () => {
  const m = html.match(/<div class="promo-card">\s*<div>\s*([\s\S]*?)\s*<\/div>\s*<form/);
  assert.ok(m);
  assert.equal(m[1].trim(), '<h2>Occasional promotions from Purebaric</h2>\n      <p>Leave your email and we will let you know when we run a promotion on chamber rentals. No spam, unsubscribe anytime.</p>');
  assert.match(html, /data\.set\('source','homepage'\)/);
  assert.match(html, /trackPurebaricEvent\?\.\('promo_signup',\{source:'homepage'\}\)/);
});

test("other pages: the inert bf2026 block is gone except where booking or price logic still reads it", () => {
  const keep = new Set(["book.html", "pricing.html", "business.html"]);
  // admin.html labels past Black Friday bookings (b.promo) and is not a public page; it stays.
  const skip = new Set(["admin.html"]);
  const pages = fs.readdirSync(root).filter((f) => f.endsWith(".html")).concat(fs.readdirSync(path.join(root, "hyperbaric-chamber-rental")).filter((f) => f.endsWith(".html")).map((f) => "hyperbaric-chamber-rental/" + f));
  for (const f of pages) {
    const s = read(f);
    if (skip.has(f)) continue;
    if (keep.has(f)) { assert.ok(s.includes('id="bfBanner"'), f + " left as is (follow-up)"); continue; }
    for (const t of ["bfBanner", "PB_BF", "bf-only", "bf-on", "bf2026", "Black Friday"]) assert.ok(!s.includes(t), `${f}: ${t}`);
  }
});
