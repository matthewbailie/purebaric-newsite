// Test exclusion, Phase C (Product Owner rulings of Dec 7, 2026, 9:47 PM MT on top of Phases A and B):
//  - the test-rule release time is stamped at build time and stays put on later deploys (R6)
//  - R8: GA4 keeps "(not set)" hosts but drops test_traffic=1 events from them
//  - S12: lead history lines "Marked as test" / "Marked as real"
//  - a contact-form message added to an existing lead carries the incoming test flag
//  - the promo count is a surface under the same rule (R4, R7)
//  - the phone menu opens on a cold load of Bookings, Waitlist and Leads
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IL = require("../netlify/functions/_lib/internal-lead");
const U = require("../admin-utils.js");
const L = require("../netlify/functions/_lib/leads");
const { memStorage, loadLeadHandlers, loadWithStubs, call } = require("./helpers/leads-mem");
const { findChrome, launch } = require("./helpers/cdp");

// ───────── Release time (R6) ─────────
const stamp = () => require("../scripts/stamp-test-rule-release.js");
const resp = (status, text = "") => ({ status, ok: status >= 200 && status < 300, text: async () => text });
const NOW = Date.parse("2026-12-08T19:00:00.000Z");

test("release time: first deploy stamps now plus a short margin; the live site has no file yet (404)", async () => {
  const S = stamp();
  const r = await S.resolveReleaseAt({ fetchFn: async () => resp(404), nowMs: NOW, context: "production" });
  assert.equal(r.source, "stamped");
  assert.equal(r.releaseAt, new Date(NOW + S.MARGIN_MINUTES * 60000).toISOString());
  assert.ok(S.MARGIN_MINUTES >= 10 && S.MARGIN_MINUTES <= 60, "margin covers the build-to-publish gap and no more");
});

test("release time: a later deploy keeps the value the live site already serves (it never moves forward)", async () => {
  const S = stamp();
  const live = S.render("2026-12-08T19:30:00.000Z");
  const seen = [];
  const r = await S.resolveReleaseAt({ fetchFn: async (u) => { seen.push(u); return resp(200, live); }, nowMs: Date.parse("2027-02-01T12:00:00Z"), context: "production" });
  assert.equal(r.source, "kept");
  assert.equal(r.releaseAt, "2026-12-08T19:30:00.000Z");
  assert.deepEqual(seen, ["https://purebaric.com/test-rule-release.js"], "read-only GET of the public file");
});

test("release time: an unreadable live file fails a production build (the old deploy stays live); other contexts stamp now", async () => {
  const S = stamp();
  const boom = async () => { throw new Error("network down"); };
  for (const fetchFn of [boom, async () => resp(503), async () => resp(200, "<html>not it</html>")]) {
    await assert.rejects(S.resolveReleaseAt({ fetchFn, nowMs: NOW, context: "production" }), /could not read the live release time/);
    const r = await S.resolveReleaseAt({ fetchFn, nowMs: NOW, context: "deploy-preview" });
    assert.equal(r.source, "stamped");
  }
});

test("release time: run() writes a file that browser and server both read; the committed placeholder is the only fallback", async () => {
  const S = stamp();
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pb-stamp-")), "test-rule-release.js");
  const r = await S.run({ fetchFn: async () => resp(404), nowMs: NOW, context: "production", file: out });
  const mod = require(out);
  assert.equal(mod.releaseAt, r.releaseAt);
  const win = { }; vm.runInNewContext(fs.readFileSync(out, "utf8"), { window: win, globalThis: win });
  assert.equal(win.PB_TEST_RULE_RELEASE_AT, r.releaseAt, "browser global");
  // Server rule and browser rule read the one shared file.
  const shared = require("../test-rule-release.js");
  assert.equal(IL.TEST_RULE_RELEASE_AT, shared.releaseAt);
  assert.equal(U.TEST_RULE_RELEASE_AT, shared.releaseAt);
  // The browser rule takes the stamped global when the page loads it first.
  const sandbox = { window: {}, PB_TEST_RULE_RELEASE_AT: r.releaseAt }; sandbox.globalThis = sandbox;
  vm.runInNewContext(read("admin-utils.js"), sandbox);
  assert.equal(sandbox.window.PurebaricAdminUtils.TEST_RULE_RELEASE_AT, r.releaseAt);
  // Wiring: the build stamps after the tests pass, and admin.html loads the stamp before admin-utils.js.
  assert.match(read("netlify.toml"), /command = "npm test && node scripts\/stamp-test-rule-release\.js"/);
  const html = read("admin.html");
  assert.ok(html.indexOf('<script src="/test-rule-release.js"></script>') > -1 && html.indexOf('/test-rule-release.js') < html.indexOf('/admin-utils.js'));
});

test("release time: no portal number moves on deploy day, wherever the stamp lands", () => {
  const rows = [
    { id: "r1", firstName: "Real", lastName: "Person", email: "real@example.com", createdAt: "2026-12-05T17:00:00.000Z" },
    { id: "r2", firstName: "TEST", lastName: "Old", email: "x@example.com", createdAt: "2026-12-06T17:00:00.000Z" }, // old rule: test
    { id: "r3", firstName: "Jo", lastName: "K", email: "test.me@example.com", createdAt: "2026-12-07T23:59:00.000Z" }, // old rule: test
  ];
  const lastBeforeDeploy = Date.parse("2026-12-07T23:59:00.000Z");
  const before = rows.filter((r) => !IL.legacyInternalMatch({ name: "", firstName: r.firstName, lastName: r.lastName, email: r.email })).map((r) => r.id);
  for (const releaseAt of [new Date(lastBeforeDeploy + 60000).toISOString(), "2026-12-08T19:30:00.000Z", "2026-12-20T00:00:00.000Z"]) {
    const after = rows.filter((r) => !IL.isStoredInternalLead(r, { releaseAt })).map((r) => r.id);
    assert.deepEqual(after, before, "release " + releaseAt);
    assert.deepEqual(rows.filter((r) => !U.isStoredInternalLead(r, { releaseAt })).map((r) => r.id), before, "browser, release " + releaseAt);
  }
  // After the stamp a row with no flag is real (the new code flags every record it writes).
  assert.equal(IL.isStoredInternalLead({ firstName: "TEST", createdAt: "2026-12-09T10:00:00.000Z" }, { releaseAt: "2026-12-08T19:30:00.000Z" }), false);
});

// ───────── R8: "(not set)" hosts stay, test_traffic=1 events leave ─────────
test("GA4 filter keeps (not set) hosts but drops their test_traffic=1 events; pbtest page URLs and preview hosts leave; ad cost is untouched", () => {
  const ga = require("../netlify/functions/_lib/ga-traffic");
  const f = ga.withTestExclusion({ metrics: [{ name: "sessions" }], dimensions: [{ name: "date" }] }).dimensionFilter;
  const evalExpr = (e, ev) => {
    if (e.andGroup) return e.andGroup.expressions.every((x) => evalExpr(x, ev));
    if (e.notExpression) return !evalExpr(e.notExpression, ev);
    const { fieldName, inListFilter, stringFilter } = e.filter;
    const v = ev[fieldName];
    if (inListFilter) return inListFilter.values.includes(v);
    if (stringFilter.matchType === "EXACT") return v === stringFilter.value;
    if (stringFilter.matchType === "CONTAINS") return String(v || "").includes(stringFilter.value);
    throw new Error("unmodelled " + stringFilter.matchType);
  };
  const keep = (ev) => evalExpr(f, { hostName: "purebaric.com", "customEvent:test_traffic": undefined, pagePathPlusQueryString: "/book", ...ev });
  assert.equal(keep({}), true, "plain production event");
  assert.equal(keep({ hostName: "www.purebaric.com" }), true);
  assert.equal(keep({ hostName: "(not set)" }), true, "server-side event with no page_location stays");
  assert.equal(keep({ hostName: "(not set)", "customEvent:test_traffic": "1" }), false, "...unless it is a test event");
  assert.equal(keep({ hostName: "purebaric.com", "customEvent:test_traffic": "1" }), false);
  assert.equal(keep({ hostName: "(not set)", "customEvent:test_traffic": "0" }), true);
  assert.equal(keep({ pagePathPlusQueryString: "/book?pbtest=1" }), false, "old pbtest page views never had test_traffic");
  assert.equal(keep({ hostName: "deploy-preview-9--purebaric.netlify.app" }), false);
  assert.equal(keep({ hostName: "localhost" }), false);
  // The test_traffic exclusion is its own AND term, never nested inside the host list.
  const terms = f.andGroup.expressions;
  assert.ok(terms.some((t) => t.notExpression && t.notExpression.filter.fieldName === "customEvent:test_traffic"));
  assert.ok(!JSON.stringify(terms[0]).includes("test_traffic"));
  const cost = { metrics: [{ name: "advertiserAdCost" }], dimensions: [{ name: "date" }] };
  assert.deepEqual(ga.withTestExclusion(cost), cost, "ad cost stays unfiltered");
});

// ───────── S12 ─────────
test("S12 history lines are the spec bytes, from one source, and replace 'Marked not a test'", async () => {
  assert.deepEqual([U.TEST_STRINGS.historyMarked, U.TEST_STRINGS.historyReal], ["Marked as test", "Marked as real"]);
  assert.deepEqual([IL.HISTORY_MARKED_TEST, IL.HISTORY_MARKED_REAL], [U.TEST_STRINGS.historyMarked, U.TEST_STRINGS.historyReal], "server and portal agree");
  assert.doesNotMatch(read("netlify/functions/admin-contacts.js"), /Marked not a test/);
  assert.match(read("netlify/functions/admin-contacts.js"), /HISTORY_MARKED_REAL/);
  const mem = memStorage({ contacts: [{ id: "ld-x", name: "TEST", createdAt: "2026-12-06T17:00:00.000Z", internal: false, internalSource: "" }] });
  const { contacts } = loadLeadHandlers(mem);
  await call(contacts.handler, "PATCH", "/api/admin/contacts/ld-x", { internal: true });
  await call(contacts.handler, "PATCH", "/api/admin/contacts/ld-x", { internal: false });
  assert.deepEqual(mem.db.history.filter((h) => h.leadId === "ld-x").map((h) => h.text), ["Marked as test", "Marked as real"]);
});

// ───────── Contact-form message on an existing lead carries the test flag ─────────
const D = (s) => new Date(Date.parse(s)).toISOString();
test("a contact message added to an existing lead carries the incoming test flag (never the other way round)", () => {
  const at = Date.parse("2026-12-09T15:00:00Z");
  const mk = (over) => ({ id: "ld1", name: "Jo Q", email: "jo@example.com", createdAt: D("2026-12-01T10:00:00Z"), status: "active", messages: [], internal: false, internalSource: "", ...over });
  const inc = (over) => ({ name: "Jo Q", email: "jo@example.com", message: "again", internal: false, internalSource: "", ...over });
  const run = (lead, incoming) => L.applyFormMessage([lead], incoming, { nowMs: at }).lead;

  let l = run(mk(), inc({ internal: true, internalSource: "pbtest" }));
  assert.equal(l.internal, true); assert.equal(l.internalSource, "pbtest");
  assert.equal(L.normalizeLead(l).internal, true, "the lead leaves the real counts");

  l = run(mk(), inc({ internal: true, internalSource: "host" }));
  assert.deepEqual([l.internal, l.internalSource], [true, "host"]);

  l = run(mk({ internal: true, internalSource: "pbtest" }), inc());
  assert.deepEqual([l.internal, l.internalSource], [true, "pbtest"], "a real message never un-flags a test lead");

  l = run(mk(), inc());
  assert.deepEqual([l.internal, l.internalSource], [false, ""], "real on real stays real");

  l = run(mk({ internal: false, internalSource: "admin", internalMarkedAt: D("2026-12-02T10:00:00Z") }), inc({ internal: true, internalSource: "pbtest" }));
  assert.deepEqual([l.internal, l.internalSource], [false, "admin"], "Matthew's own Not a test choice stands");

  l = run(mk({ status: "archived" }), inc({ internal: true, internalSource: "internal_flag" }));
  assert.deepEqual([l.status, l.internal], ["active", true], "unarchive and flag together");
  assert.equal(l.messages.length, 1);
});

test("contact-submit: a pbtest message from an existing lead's email flags that lead in storage; the lead count does not move", async () => {
  const mem = memStorage({ contacts: [{ id: "ld9", name: "Pat R", email: "pat@example.com", createdAt: D("2026-12-01T10:00:00Z"), status: "active", messages: [], internal: false, internalSource: "" }] });
  const { submit } = loadLeadHandlers(mem);
  const countsBefore = L.viewCounts([...mem.db.contacts.values()].map((r) => L.normalizeLead(r)));
  assert.equal(countsBefore.active, 1);
  const r = await call(submit.handler, "POST", "/api/contact-submit", { name: "Pat R", email: "pat@example.com", message: "test run", pb_test: "1", pb_internal: "1" });
  assert.equal(r.status, 200);
  const row = mem.db.contacts.get("ld9");
  assert.equal(row.internal, true); assert.equal(row.internalSource, "pbtest");
  assert.equal(row.messages.length, 1, "appended to the same lead, not a second row");
  assert.equal(mem.db.contacts.size, 1);
  const countsAfter = L.viewCounts([...mem.db.contacts.values()].map((r) => L.normalizeLead(r)));
  assert.equal(countsAfter.active, 0, "a flagged lead is not a real lead");
});

// ───────── Promo count (R4, R7) ─────────
test("promo count surface: a test sign-up changes no promo count or copied email list; the surface is registered and gated", async () => {
  const real = [
    { id: "a@example.com", email: "a@example.com", createdAt: D("2026-12-03T10:00:00Z"), internal: false, internalSource: "" },
    { id: "b@example.com", email: "b@example.com", createdAt: D("2026-12-05T10:00:00Z"), internal: false, internalSource: "" },
  ];
  // A test sign-up made through the real promo-join handler.
  const saved = [];
  const promoJoin = loadWithStubs("promo-join.js", { "_lib/storage": { normalizePromoEmail: (e) => String(e || "").trim().toLowerCase(), addPromoSubscriber: async (d) => { const rec = { id: d.email, createdAt: D("2026-12-10T10:00:00Z"), ...d }; saved.push(rec); return rec; } } }).handler;
  const ev = (body, host = "purebaric.com") => ({ httpMethod: "POST", headers: { "content-type": "application/x-www-form-urlencoded", host }, body: new URLSearchParams(body).toString() });
  assert.equal((await promoJoin(ev({ email: "visitor@example.com", source: "homepage", pb_test: "1", pb_internal: "1" }))).statusCode, 200);
  assert.equal((await promoJoin(ev({ email: "owner+x@gmail.com".replace("owner", "matthewbailie"), source: "homepage" }))).statusCode, 200);
  assert.equal((await promoJoin(ev({ email: "prev@example.com", source: "homepage" }, "deploy-preview-9--purebaric.netlify.app"))).statusCode, 200);
  assert.equal(saved.length, 3);
  assert.ok(saved.every((s) => s.internal === true), JSON.stringify(saved));

  assert.equal(U.promoCount(real), 2);
  assert.equal(U.promoCount([...real, ...saved]), 2, "three test sign-ups: still 2");
  assert.deepEqual(U.realPromoSubscribers([...real, ...saved]).map((p) => p.email), ["a@example.com", "b@example.com"], "Copy all emails never copies a test address");
  // A real visitor still counts.
  assert.equal(U.promoCount([...real, { id: "c@example.com", email: "c@example.com", createdAt: D("2026-12-11T10:00:00Z"), internal: false }]), 3);

  // Registered as a metric surface and read through the helper, not a raw length.
  const { METRIC_SURFACES } = require("../netlify/functions/_lib/metric-surfaces");
  const html = read("admin.html");
  const entry = METRIC_SURFACES.find((m) => m.file === "admin.html");
  assert.ok(entry.fns.some((f) => /promo/i.test(f) && /promoCount|realPromoSubscribers/.test(f)), "admin.html lists the promo count");
  assert.ok(METRIC_SURFACES.some((m) => m.file === "admin-utils.js" && m.fns.includes("promoCount")));
  assert.match(html, /PurebaricAdminUtils\.realPromoSubscribers\(/);
  assert.doesNotMatch(html, /_promo = r\.subscribers \|\| \[\];/, "no raw list feeding the count");
  assert.doesNotMatch(html, /const n = _promo\.length;/);
});

// ───────── browser checks (real admin.html, local fixture, fake data) ─────────
const CHROME = findChrome();
const SKIP = CHROME ? false : "Chrome not installed (set CHROME_PATH); browser checks need a real browser";
let browser = null; let fx = null; let down = null;
before(async () => {
  if (SKIP) return;
  const { startFixture } = require("./helpers/test-exclusion-fixture");
  fx = await startFixture();
  try { browser = await launch(); } catch (err) { down = String(err && err.message); }
});
after(async () => { if (browser) await browser.close(); if (fx) await fx.close(); });
async function page(width, hash, mode = {}) {
  fx.reset(); fx.mode = mode;
  const pg = await browser.newPage({ width, height: width < 900 ? 844 : 900, onRequest: fx.onRequest, initScript: fx.initScript });
  await pg.goto(fx.url + hash);
  return pg;
}

test("Promotions list in the portal counts and copies real sign-ups only", { skip: SKIP }, async (t) => {
  if (down) return t.skip(down);
  const pg = await page(390, "#outreach");
  await pg.eval("setOutreachSub('promo')");
  await pg.waitFor("document.getElementById('promoSummary') && /people on the promotions list/.test(document.getElementById('promoSummary').innerText)", 8000);
  const r = await pg.eval("return { summary: document.getElementById('promoSummary').innerText, rows: document.querySelectorAll('#promoRows tr').length, text: document.getElementById('promoRows').innerText, errs: window.__errs }");
  assert.match(r.summary, /^2 people on the promotions list/);
  assert.equal(r.rows, 2);
  assert.doesNotMatch(r.text, /tester@example\.com/);
  assert.deepEqual(r.errs, []);
  await pg.close();
});

test("the phone menu opens on a cold load of Bookings, Waitlist and Leads, loaded, loading and with test records shown", { skip: SKIP }, async (t) => {
  if (down) return t.skip(down);
  const cases = [["#bookings", {}], ["#bookings", { bookingsLoading: true }], ["#waitlist", {}], ["#contacts", {}], ["#contacts", { leadsLoading: true }]];
  for (const [hash, mode] of cases) {
    for (const showTests of [false, true]) {
      if (showTests && Object.keys(mode).length) continue;
      const label = `${hash} ${JSON.stringify(mode)} tests:${showTests}`;
      const pg = await page(390, hash, mode);
      await pg.waitFor("document.getElementById('adminShell').classList.contains('authed')", 8000); // signed in; the list may still be loading
      if (!Object.keys(mode).length) await pg.waitFor("document.querySelector('.tx-toggle')", 8000);
      if (showTests) await pg.eval("document.querySelector('.tx-toggle').click()");
      const box = await pg.eval("const b=document.querySelector('.nav-toggle-btn'); const r=b.getBoundingClientRect(); const hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height, hitIsMenu: hit===b || b.contains(hit) }");
      assert.equal(box.hitIsMenu, true, "nothing sits on top of the menu button: " + label);
      assert.ok(box.w >= 24 && box.h >= 24, "menu button target: " + label);
      await pg.tap(box.x, box.y);
      await pg.waitFor("document.getElementById('adminShell').classList.contains('nav-open')", 3000).catch(() => { throw new Error("the menu did not open: " + label); });
      await pg.waitFor("document.getElementById('adminSidebar').getBoundingClientRect().left >= 0", 3000).catch(() => {});
      const side = await pg.eval("const s=document.getElementById('adminSidebar'); const r=s.getBoundingClientRect(); return { left:r.left, w:r.width, items: s.querySelectorAll('.tab-btn').length, errs: window.__errs }");
      assert.ok(side.left >= 0 && side.w > 150 && side.items >= 5, "sidebar is on screen with its tabs: " + label + " " + JSON.stringify(side));
      assert.deepEqual(side.errs, [], label);
      const close = await pg.eval("const c=document.querySelector('.sidebar-close'); const r=c.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }");
      await pg.tap(close.x, close.y);
      await pg.waitFor("!document.getElementById('adminShell').classList.contains('nav-open')", 3000).catch(() => { throw new Error("the menu did not close: " + label); });
      await pg.close();
    }
  }
});

// ───────── Promo sign-ups follow the old-rows rule (PO ruling Dec 7, 10:10 PM MT; spec R6) ─────────
// Today every promo row counts (main admin.html:6197): promo rows from before the release have no
// marker, so an unflagged pre-release row keeps counting even when the name or email looks like a
// test. The only exception is the owner's own email (any Gmail dot/+tag form). After the release:
// explicit flag; "Possible test" never changes a count.
const PROMO_RELEASE = "2026-12-08T07:00:00.000Z";
const promoRow = (email, createdAt, over = {}) => ({ id: email, email, name: "", source: "homepage", createdAt: D(createdAt), ...over });
const PRE = "2026-12-05T17:00:00Z"; const POST = "2026-12-10T17:00:00Z";
const emails = (rows) => U.realPromoSubscribers(rows, { releaseAt: PROMO_RELEASE }).map((p) => p.email);

test("promo (a): a pre-release unflagged promo with a test-looking name/email still counts and is in Copy all emails", () => {
  const rows = [
    promoRow("a@example.com", PRE),
    promoRow("tester@example.com", PRE, { name: "TEST Weekly" }),
    promoRow("test.me@example.com", PRE),
    { id: "n", email: "no.date@example.com", name: "Test Person" }, // no readable date: grandfathered like a pre-release row
  ];
  assert.equal(U.promoCount(rows, { releaseAt: PROMO_RELEASE }), 4);
  assert.deepEqual(emails(rows), ["a@example.com", "tester@example.com", "test.me@example.com", "no.date@example.com"]);
});

test("promo (b): a pre-release owner-email promo row is excluded from count, rows and Copy all emails", () => {
  const rows = [
    promoRow("a@example.com", PRE),
    promoRow("matthewbailie@gmail.com", PRE),
    promoRow("Matthew.Bailie+promo@gmail.com", PRE),
    promoRow("testa@example.com", PRE),
  ];
  assert.equal(U.promoCount(rows, { releaseAt: PROMO_RELEASE }), 2);
  assert.deepEqual(emails(rows), ["a@example.com", "testa@example.com"]);
});

test("promo (c): a post-release flagged test promo is excluded; a post-release unflagged test-looking promo still counts", () => {
  const rows = [
    promoRow("a@example.com", PRE),
    promoRow("pbtest@example.com", POST, { internal: true, internalSource: "pbtest" }),
    promoRow("preview@example.com", POST, { internal: true, internalSource: "host" }),
    promoRow("looks-like@test-site.com", POST, { name: "TEST", internal: false, internalSource: "" }),
    promoRow("post-owner@example.com", POST, { internal: false, internalSource: "" }),
  ];
  assert.equal(U.promoCount(rows, { releaseAt: PROMO_RELEASE }), 3);
  assert.deepEqual(emails(rows), ["a@example.com", "looks-like@test-site.com", "post-owner@example.com"]);
  // A post-release owner-email sign-up is written with an explicit flag, so it is excluded.
  const flaggedOwner = promoRow("matthewbailie@gmail.com", POST, { internal: true, internalSource: "owner_email" });
  assert.equal(U.promoCount([...rows, flaggedOwner], { releaseAt: PROMO_RELEASE }), 3);
});

test("promo design QA: an old unflagged test.x@example.com still counts, an old unflagged owner-email row drops, a row with internal:false counts", () => {
  const old = "2026-11-20T17:00:00Z";
  const testX = promoRow("test.x@example.com", old);
  const owner = promoRow("matthewbailie@gmail.com", old);
  const cleared = promoRow("cleared@example.com", POST, { internal: false, internalSource: "admin" });
  const flagged = promoRow("flagged@example.com", POST, { internal: true, internalSource: "pbtest" });
  const list = U.realPromoSubscribers([testX, owner, cleared, flagged]).map((p) => p.email); // rows and Copy all emails read this list
  assert.deepEqual(list, ["test.x@example.com", "cleared@example.com"]);
  assert.equal(U.promoCount([testX, owner, cleared, flagged]), 2);
  assert.equal(U.promoCount([testX]), 1, "old unflagged test.x@example.com still counts");
  assert.equal(U.promoCount([owner]), 0, "old unflagged owner-email row drops");
  assert.equal(U.promoCount([cleared]), 1, "internal:false counts");
});
