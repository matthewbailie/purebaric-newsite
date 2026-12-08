// Black Friday 2026 ended Nov 27, 11:59 PM MT. Public pages no longer
// carry the offer; the server cut-off still refuses to stamp new bookings.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { BLACK_FRIDAY_2026, activePromo } = require("../netlify/functions/_lib/promo");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const CUTOFF = Date.UTC(2026, 10, 28, 7); // Nov 28, 2026 00:00 MST (UTC-7)

test("server cut-off is still end of Nov 27 11:59 PM MT, and the promo is off after that", () => {
  assert.equal(new Date(BLACK_FRIDAY_2026.endsAt).getTime(), CUTOFF);
  assert.equal(CUTOFF, Date.parse("2026-11-28T07:00:00Z"));
  assert.ok(Date.parse("2026-11-28T06:59:59Z") < CUTOFF);
  assert.ok(activePromo(new Date("2026-11-28T06:59:59Z")));
  assert.equal(activePromo(new Date("2026-11-28T07:00:00Z")), null);
  assert.equal(activePromo(), null);
});

test("public booking, pricing and business pages no longer contain the expired offer strings", () => {
  for (const f of ["book.html", "pricing.html", "business.html"]) {
    const s = read(f);
    for (const t of ["Black Friday", "bfBanner", "PB_BF", "bf-only", "bf-off", "bf2026", "Secure your $200 off", "Book by Friday, Nov 27"]) {
      assert.ok(!s.includes(t), `${f} still has ${t}`);
    }
  }
});

test("step-1 button is 'Save and continue →' and never swaps with a promo label", () => {
  const book = read("book.html");
  assert.match(book, /id="leadBtn">Save and continue →</);
  assert.doesNotMatch(book, /Secure my \$200 off/);
  assert.doesNotMatch(book, /leadBtn'\)\.textContent='Continue →'/);
  assert.match(book, /<h2 style="font-size:22px">Start your booking<\/h2>/);
});
