// Matthew, Dec 3, 8:43 AM MT: "get rid of skip to the numbers. It's covering the menu."
// The live Site OKRs & Analytics tree (admin-okr-tree.js) injected a skip link that was
// position:absolute; top:-40px inside a mid-page position:relative .tab-panel, so it sat
// on the mobile hamburger. The tree (and that link) are removed in this PR. This file
// keeps them gone and checks the menu button is clear at 390.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { startFixture } = require("./helpers/leads-fixture");
const { findChrome, launch } = require("./helpers/cdp");

const ROOT = path.join(__dirname, "..");
const FORBIDDEN = "Skip to the numbers";

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === ".git") continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (/\.(html|js|css|json)$/.test(ent.name)) out.push(p);
  }
  return out;
}

test("no admin page or template contains “Skip to the numbers”", () => {
  const files = [
    path.join(ROOT, "admin.html"),
    ...fs.readdirSync(ROOT).filter((n) => /^admin-.*\.(js|css|html)$/.test(n)).map((n) => path.join(ROOT, n)),
    ...walk(path.join(ROOT, "netlify", "functions")),
  ];
  const hits = [];
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, "utf8");
    if (text.includes(FORBIDDEN)) hits.push(path.relative(ROOT, f));
  }
  assert.deepEqual(hits, [], "remove the skip link from: " + hits.join(", "));
});

const CHROME = findChrome();
const SKIP = CHROME ? false : "Chrome not installed (set CHROME_PATH); the 390 menu-clear check needs a real browser";
let browser = null;
let fx = null;
let browserDown = null;

before(async () => {
  if (SKIP) return;
  fx = await startFixture("full");
  try { browser = await launch(); } catch (err) {
    browserDown = err.message;
    process.emitWarning(`Skip-link menu check skipped: Chrome did not start (${err.message})`);
  }
});
after(async () => {
  if (browser) await browser.close();
  if (fx) await fx.close();
});

test("the hamburger is not covered at 390 on Site OKRs & Analytics / Goals", { skip: SKIP }, async () => {
  if (browserDown) return;
  const pg = await browser.newPage({ width: 390, height: 844, onRequest: fx.onRequest, initScript: fx.initScript });
  try {
    await pg.goto(fx.url + "#okrs");
    await pg.waitFor("document.querySelector('.admin-shell.authed') && document.querySelector('.nav-toggle-btn')", 8000);
    await pg.eval(`(document.querySelector('.tab-btn[data-tab="analytics"]') || { click(){} }).click();`);
    await pg.waitFor("document.querySelector('[data-panel=\"analytics\"].active') && document.querySelector('.nav-toggle-btn')", 8000);
    const info = await pg.eval(`
      const btn = document.querySelector('.nav-toggle-btn');
      const br = btn.getBoundingClientRect();
      const style = getComputedStyle(btn);
      const skip = [...document.querySelectorAll('a, button, [role="link"]')].filter((el) => /skip to the numbers/i.test((el.textContent || '')));
      const visible = skip.filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width && r.height && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
      });
      function overlap(a, b) { return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom); }
      return {
        text: document.body.innerText,
        btn: { x: br.x, y: br.y, w: br.width, h: br.height, visible: !!(br.width && br.height) && style.visibility !== 'hidden' && style.display !== 'none' },
        skipCount: skip.length,
        covered: visible.some((el) => overlap(br, el.getBoundingClientRect())),
      };
    `);
    assert.equal(info.skipCount, 0);
    assert.ok(!/Skip to the numbers/.test(info.text), "page text still has the skip link");
    assert.equal(info.covered, false);
    assert.ok(info.btn.visible, "menu button is not visible");
    assert.ok(info.btn.w >= 24 && info.btn.h >= 24, "menu button is too small to use");
  } finally {
    await pg.close();
  }
});
