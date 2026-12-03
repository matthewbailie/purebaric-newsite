// Rows D1 and D2 (business revenue examples): "2 sessions a day" comes out of the /business
// example table and out of the outbound business email's hero tile. The 4 and 6 sessions a day
// rows and the "4 sessions a day at the recommended rate" line stay. N.netLight is left in place
// (now unused) on purpose.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const tpl = require("../netlify/functions/_lib/outreach-template");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

test("D1: /business example table has no '2 sessions a day' row; the 4 and 6 rows are unchanged", () => {
  const html = read("business.html");
  assert.ok(!/2 sessions a day/i.test(html));
  assert.ok(!html.includes("$2,853"));
  assert.ok(html.includes('<tr><td>4 sessions a day</td><td class="n">104</td><td class="n b">$6,686</td></tr>'));
  assert.ok(html.includes('<tr><td>6 sessions a day</td><td class="n">156</td><td class="n b">$10,518</td></tr>'));
  assert.ok(html.includes('<tr><th>Usage</th><th class="n">Sessions a month</th><th class="n">Left after rental and supplies</th></tr>'));
  assert.ok(html.includes("Example prices assume $75 a session. All figures are estimates, not guarantees."));
});

test("D2: the standard outreach hero tile lists only '4 sessions a day at the recommended rate'", () => {
  assert.deepEqual(tpl.STANDARD_TILES.hero.p, ["4 sessions a day at the recommended rate"]);
  assert.equal(tpl.STANDARD_TILES.hero.note, "Estimates, not guarantees.");
  assert.ok(!/2 sessions a day/i.test(read("netlify/functions/_lib/outreach-template.js")));
  assert.equal(typeof tpl.N.netLight, "string", "N.netLight is left alone");
});
