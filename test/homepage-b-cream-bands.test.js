// Homepage design B (alternating cream bands) + homepage comparison card swap.
// Approved Dec 22, 2026: mockup /workspace/purebaric-design-2026-12-22/html/variant-b-cream-bands.html
// (its <style id="mockup-variant"> block) and "Purebaric at home" on the left of the homepage
// comparison. Homepage only: /pricing keeps its current colors and card order.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// The approved variant B rules, exactly as in the mockup's <style id="mockup-variant"> block.
const VARIANT_B_RULES = [
  "body{background:#ffffff}",
  "header{background:rgba(255,255,255,.92)}",
  ".mobile-menu{background:#ffffff}",
  ".col section,.reviews-band,.biz-band,.promo-band{position:relative}",
  ".col section::before,.reviews-band::before,.biz-band::before,.promo-band::before{content:\"\";position:absolute;top:0;bottom:0;left:50%;width:100vw;transform:translateX(-50%);z-index:-1}",
  "@media(min-width:821px){.col section::before{left:calc((100vw - 1072px) / -2);transform:none}}",
  ".col{position:relative;z-index:0}",
  ".col section:nth-of-type(odd)::before{background:var(--cream)}",
  ".promo-band::before{background:var(--cream)}",
  ".articles-band{background:var(--cream2)}",
];

function variantBlock(html) {
  const m = html.match(/<style id="mockup-variant">([\s\S]*?)<\/style>/);
  return m ? m[1] : null;
}

test("homepage carries the approved variant B cream-band CSS", () => {
  const home = read("index.html");
  const block = variantBlock(home);
  assert.ok(block, "index.html has no <style id=\"mockup-variant\"> block");
  for (const rule of VARIANT_B_RULES) {
    assert.ok(block.includes(rule), "variant B rule missing: " + rule);
  }
  // The block sits in <head>, after the base styles, so it overrides the cream page background.
  const headEnd = home.indexOf("</head>");
  assert.ok(home.indexOf('<style id="mockup-variant">') < headEnd, "variant block must be in <head>");
  assert.ok(home.indexOf('<style id="mockup-variant">') > home.indexOf("body{font-family:Inter"), "variant block must come after the base CSS");
  // Color tokens the bands rely on are unchanged.
  assert.ok(home.includes("--cream:#f7f2ea") && home.includes("--cream2:#efe7db") && home.includes("--card:#fffdf9"), "color tokens changed");
});

test("variant B CSS is homepage only: absent from pricing.html", () => {
  const pricing = read("pricing.html");
  assert.ok(!pricing.includes('id="mockup-variant"'), "pricing.html must not carry the homepage variant block");
  assert.ok(!pricing.includes("body{background:#ffffff}"), "pricing.html page background changed");
});

function mathSides(html) {
  const start = html.indexOf('<div class="math">');
  assert.ok(start >= 0, "no .math comparison found");
  const end = html.indexOf("</section>", start);
  const block = html.slice(start, end);
  const sides = [...block.matchAll(/<div class="side( win)?">/g)].map((m) => ({
    win: !!m[1],
    at: m.index,
  }));
  return { block, sides };
}

test("homepage comparison: the Purebaric (.side win) card comes before the clinic card", () => {
  const { block, sides } = mathSides(read("index.html"));
  assert.equal(sides.length, 2, "expected exactly two comparison cards");
  assert.ok(sides[0].win, "first card should be the Purebaric .side.win card");
  assert.ok(!sides[1].win, "second card should be the clinic .side card");
  const win = block.indexOf('<div class="tag">Purebaric at home</div>');
  const clinic = block.indexOf('<div class="tag">Salt Lake Area Hyperbaric Clinics</div>');
  assert.ok(win >= 0 && clinic >= 0, "both card labels present");
  assert.ok(win < clinic, "Purebaric at home must come before Salt Lake Area Hyperbaric Clinics");
  assert.ok(win > sides[0].at && win < sides[1].at, "Purebaric label belongs to the first card");
  assert.ok(clinic > sides[1].at, "clinic label belongs to the second card");
  // Annual total still wired to the same id, exactly once.
  assert.equal(block.split('id="cmpAnnual"').length - 1, 1, "cmpAnnual id");
});

test("homepage on mobile: .math is one column, so the first (Purebaric) card is on top", () => {
  const home = read("index.html");
  assert.match(home, /@media\(max-width:820px\)\{[\s\S]*?\.math,\.articles\{grid-template-columns:1fr\}/);
});

test("pricing comparison keeps its current order: clinic card first, Purebaric card second", () => {
  const { block, sides } = mathSides(read("pricing.html"));
  assert.equal(sides.length, 2, "expected exactly two comparison cards");
  assert.ok(!sides[0].win && sides[1].win, "pricing.html card order changed");
  const win = block.indexOf('<div class="tag">Purebaric at home</div>');
  const clinic = block.indexOf('<div class="tag">Salt Lake Area Hyperbaric Clinics</div>');
  assert.ok(clinic >= 0 && win >= 0 && clinic < win, "pricing.html: clinic card should stay first");
});
