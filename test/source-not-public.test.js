// /netlify/functions/_data/metrics-config.json (OKR targets) was publicly readable because the site
// publishes the repo root. The whole /netlify/ source folder is now a forced 404 at the edge; the
// functions still read their data files through require(), which is bundled at build time.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
const redirects = toml.split("[[redirects]]").slice(1).map((block) => {
  const get = (k) => { const m = block.match(new RegExp(`^\\s*${k}\\s*=\\s*("?)([^"\\n]*)\\1`, "m")); return m ? m[2] : undefined; };
  return { from: get("from"), to: get("to"), status: Number(get("status")), force: get("force") === "true" };
});
// Netlify's first matching rule wins; a splat matches any path under the prefix.
const firstMatch = (p) => redirects.find((r) => (r.from.endsWith("/*") ? p.startsWith(r.from.slice(0, -1)) : p === r.from));

test("metrics-config.json and the rest of /netlify/ are a forced 404, not served", () => {
  for (const p of ["/netlify/functions/_data/metrics-config.json", "/netlify/functions/_data/routes_utah.json", "/netlify/functions/_lib/stripe-sync.js", "/netlify/functions/stripe-webhook.js"]) {
    const r = firstMatch(p);
    assert.ok(r, `${p} has a rule`);
    assert.equal(r.from, "/netlify/*", p);
    assert.equal(r.status, 404, p);
    assert.equal(r.force, true, `${p}: force so the existing file isn't served`);
  }
});

test("the rule does not touch the functions endpoint or the public API", () => {
  for (const p of ["/.netlify/functions/pricing-public", "/api/pricing", "/api/admin/metrics"]) {
    const r = firstMatch(p);
    assert.ok(!r || r.from !== "/netlify/*", p);
  }
});

test("the functions that read metrics-config.json still load it", () => {
  const C = require("../netlify/functions/_lib/constellation.js");
  assert.ok(fs.existsSync(path.join(root, "netlify/functions/_data/metrics-config.json")));
  const cfg = require("../netlify/functions/_data/metrics-config.json");
  assert.equal(typeof cfg, "object");
  assert.ok(Object.keys(C).length > 0);
});
