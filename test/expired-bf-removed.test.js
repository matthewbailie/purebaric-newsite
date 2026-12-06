// Defect (Method B, 2026-12-06): expired Black Friday 2026 offer still shipped
// on public /business, /pricing and /book. Assert it is gone site-wide and that
// booking/pricing math shows the regular rate. Fixtures only; no network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { activePromo } = require("../netlify/functions/_lib/promo");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const OFFER_MARKERS = [
  "Black Friday",
  "black-friday",
  "blackfriday",
  "PB_BF",
  "bfBanner",
  "bf-only",
  "bf-off",
  "bf-on",
  "bf-pill",
  "bf2026",
  "bfFirst",
  "bfRow",
  "bfFeeRow",
  "bfFine",
  "BF_OFF",
  "Secure your $200 off",
  "Book by Friday, Nov 27",
  "ends Friday, Nov 27",
  "ends Nov 27",
];

function listPublicFiles() {
  const skipDirs = new Set([
    "test",
    "node_modules",
    "_internal",
    ".git",
    "netlify",
    "scripts",
  ]);
  const out = [];
  function walk(dir, rel) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".")) continue;
      const r = rel ? rel + "/" + ent.name : ent.name;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (skipDirs.has(ent.name) && !rel) continue;
        walk(p, r);
        continue;
      }
      if (!/\.(html|js|css|json|toml)$/.test(ent.name)) continue;
      if (ent.name === "admin.html") continue; // historical promo pill on past bookings only
      out.push(r);
    }
  }
  walk(root, "");
  return out;
}

test("public pages, JS and config contain no Black Friday offer text or leftover promo gate", () => {
  const files = listPublicFiles();
  assert.ok(files.includes("book.html") && files.includes("pricing.html") && files.includes("business.html"));
  const hits = [];
  for (const f of files) {
    const s = read(f);
    for (const marker of OFFER_MARKERS) {
      if (s.includes(marker)) hits.push(`${f}: ${marker}`);
    }
  }
  assert.deepEqual(hits, [], "leftover Black Friday offer markers:\n" + hits.join("\n"));
});

test("checkout and booking prices shown are the regular rate, not a Black Friday discount", () => {
  const book = read("book.html");
  const pricing = read("pricing.html");

  // Default home summary on /book: 4 months at the regular $579 rate, $600 term savings, no -$200 row.
  assert.match(book, /id="bd">\$579 × 4 months<\/span><span id="sub">\$2,316<\/span>/);
  assert.match(book, /id="tot">\$600</);
  assert.doesNotMatch(book, /-\$200/);
  assert.doesNotMatch(book, /First month \$379/);
  assert.doesNotMatch(book, /data\.set\('promo','black-friday-2026'\)/);

  // "You save" is the term discount only (no BF_OFF / waived fee added in).
  assert.match(book, /document\.getElementById\('tot'\)\.textContent=money\(\(BASE-r\)\*m\);/);
  assert.match(book, /document\.getElementById\('tot'\)\.textContent=money\(\(BASE_BIZ-r\)\*m\);/);
  assert.doesNotMatch(book, /BF_OFF|BF\?BF_OFF|window\.PB_BF/);

  // Pricing calculator "You save" is already the regular term discount; no first-month promo line.
  assert.match(pricing, /document\.getElementById\('tot'\)\.textContent=money\(\(BASE-r\)\*m\);/);
  assert.doesNotMatch(pricing, /r-200|window\.PB_BF|bfFine/);
  assert.match(pricing, /id="pr">\$659<\/span>/);
  assert.match(pricing, /id="bd">\$659 × 3 months<\/span><span id="sub">\$1,977<\/span>/);
  assert.match(pricing, /id="tot">\$210</);
});

test("activePromo is off now and after the Nov 27, 2026 cut-off, so new bookings are not stamped", () => {
  assert.equal(activePromo(new Date("2026-11-28T07:00:00Z")), null);
  assert.equal(activePromo(new Date("2026-12-01T00:00:00Z")), null);
  assert.equal(activePromo(new Date("2026-12-06T18:38:00Z")), null);
  assert.equal(activePromo(), null);

  const submit = read("netlify/functions/booking-submit.js");
  // Server may still consult activePromo; with the promo expired it must not force a promo id.
  assert.match(submit, /promo: promo \? promo\.id : ""/);
});
