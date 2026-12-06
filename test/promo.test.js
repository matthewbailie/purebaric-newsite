// Black Friday 2026: the cut-off, the note written on a booking, and the pages that carry the promo.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { BLACK_FRIDAY_2026, activePromo, promoNote, withPromoNote } = require("../netlify/functions/_lib/promo");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("promo is on through the end of Friday Nov 27 Mountain time, then off", () => {
  assert.equal(activePromo(new Date("2026-11-05T18:00:00Z")).id, "black-friday-2026");
  assert.equal(activePromo(new Date("2026-11-28T06:59:59Z")).id, "black-friday-2026"); // 11:59 pm MST on the 27th
  assert.equal(activePromo(new Date("2026-11-28T07:00:00Z")), null);                   // midnight MST
  assert.equal(activePromo(new Date("2026-12-01T00:00:00Z")), null);
});

test("booking note: home gets $200 off, business also gets the fee waived, and it is added once", () => {
  const p = BLACK_FRIDAY_2026;
  assert.equal(promoNote(p, "residential"), "Black Friday 2026: $200 off the first month.");
  assert.match(promoNote(p, "business"), /\$200 off the first month; one-time \$200 training and supplies fee waived\.$/);
  assert.equal(withPromoNote("Need it by the 12th", p, "residential"), "Need it by the 12th\nBlack Friday 2026: $200 off the first month.");
  assert.equal(withPromoNote("", p, "residential"), "Black Friday 2026: $200 off the first month.");
  const already = "Selected plan. Black Friday 2026: $200 off the first month.";
  assert.equal(withPromoNote(already, p, "residential"), already);
  assert.equal(withPromoNote("  notes  ", null, "residential"), "notes");
});

test("no public HTML page carries a Black Friday banner; admin still labels past promo bookings", () => {
  const pages = fs.readdirSync(root).filter((f) => f.endsWith(".html"));
  for (const f of pages) {
    const s = read(f);
    assert.ok(!s.includes("bfBanner"), f + " has no banner");
    if (f === "admin.html") continue;
    assert.ok(!s.includes("Black Friday"), f + " has no offer copy");
    assert.ok(!s.includes("PB_BF"), f + " has no PB_BF gate");
  }
  assert.match(read("admin.html"), /b\.promo === 'black-friday-2026'/);
});

test("booking page no longer shows or posts the expired discount; the server still consults activePromo (now off)", () => {
  const book = read("book.html");
  assert.doesNotMatch(book, /id="bfRow"/);
  assert.doesNotMatch(book, /id="bfFeeRow"/);
  assert.doesNotMatch(book, /data\.set\('promo','black-friday-2026'\)/);
  const submit = read("netlify/functions/booking-submit.js");
  assert.match(submit, /withPromoNote\(body\.reason \|\| body\.notes, promo, rentalType\)/);
  assert.match(submit, /promo: promo \? promo\.id : ""/);
  assert.equal(activePromo(), null);
  assert.match(read("admin.html"), /b\.promo === 'black-friday-2026'/);
});
