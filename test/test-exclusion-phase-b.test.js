// Test exclusion, Phase B (spec product/test-exclusion/spec.md R9, R10, R11 UI, S1-S11; screens in
// product/test-exclusion/screens/). Server: mark / unmark on bookings, waitlist, contacts, reviews.
// Portal: test rows hidden by default behind "Show test records (N)", "Possible test" tags, Mark as test /
// Not a test in every detail, S9 on convert. Browser checks run the real admin.html on a local fixture
// with fake data (test/helpers/test-exclusion-fixture.js) and skip when Chrome is not installed.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IL = require("../netlify/functions/_lib/internal-lead");
const U = require("../admin-utils.js");
const LX = require("../admin-leads.js");
const L = require("../netlify/functions/_lib/leads");
const { memStorage, adminStub, loadWithStubs, loadLeadHandlers, call } = require("./helpers/leads-mem");
const { findChrome, launch } = require("./helpers/cdp");

const SPEC_STRINGS = {
  S1: ["Possible test"],
  S2: ["The name or email looks like a test. It still counts until you mark it."],
  S3: ["Mark as test"],
  S4: ["Not a test"],
  S5: ["Mark as test?", "It will be left out of every count. You can undo this.", "Mark as test", "Cancel"],
  S6: ["Count this one?", "It will count in your leads, requests and goals again.", "Count it", "Cancel"],
  S7: ["Show test records (N)", "Hide test records"],
  S8: ["No test records."],
  S9: ["This is marked as a test, so it can't become a rental. Tap Not a test first if it's real."],
  S10: ["Test records", "Possible tests"],
  S11: ["Marked as test.", "Counting again.", "Couldn't save that. Try again."],
  S12: ["Marked as test", "Marked as real"],
};

// In-memory store for the bookings / waitlist / reviews handlers.
function blobStore(rows) {
  const db = new Map(rows.map((r) => [r.id, JSON.parse(JSON.stringify(r))]));
  const put = async (r) => { db.set(r.id, JSON.parse(JSON.stringify(r))); return r; };
  const upd = async (id, patch) => { const e = db.get(id); if (!e) return null; const u = { ...e, ...patch, id }; db.set(id, u); return u; };
  return {
    db,
    api: {
      STORES: { waitlist: "waitlist", chambers: "chambers", rentals: "rentals", bookings: "bookings" },
      store: () => ({ get: async (id) => db.get(id) || null, setJSON: async (id, v) => db.set(id, v), list: async () => ({ blobs: [] }) }),
      listBookings: async () => [...db.values()], listRentals: async () => [], getRental: async () => null,
      getBooking: async (id) => db.get(id) || null, createBooking: put, updateBooking: upd,
      listWaitlist: async () => [...db.values()], updateWaitlistEntry: upd, createWaitlistEntry: put, deleteWaitlistEntry: async () => true,
      listReviews: async () => [...db.values()], updateReview: upd, nowIso: () => new Date().toISOString(),
      listChambers: async () => [], createRental: put, updateRental: upd, putOne: put,
    },
  };
}
const patchEv = (p, body) => ({ httpMethod: "PATCH", path: p, body: JSON.stringify(body), headers: {}, queryStringParameters: {} });

test("admin can mark and unmark; explicit flag survives a later save; 401 without session", async () => {
  // bookings, waitlist, reviews: PATCH internal true|false writes internal, internalSource "admin", internalMarkedAt.
  const cases = [
    ["admin-bookings.js", "bookings", { id: "b1", firstName: "TEST", lastName: "", status: "new", internal: false, internalSource: "" }, { adminNotes: "called" }],
    ["admin-waitlist.js", "waitlist", { id: "w1", name: "TEST", status: "queued", internal: false, internalSource: "" }, { adminNotes: "called" }],
    ["admin-reviews.js", "reviews", { id: "r1", firstName: "Jo", status: "pending", internal: false, internalSource: "" }, { text: "Great" }],
  ];
  for (const [file, seg, row, laterSave] of cases) {
    const mem = blobStore([row]);
    const stubs = { "_lib/storage": mem.api, "_lib/admin": adminStub(true), "_lib/analytics": { sendRentalConfirmed: async () => ({ sent: false }) }, "_lib/email": { notifyArchivedBulk: async () => {} } };
    const h = loadWithStubs(file, stubs).handler;
    let r = await h(patchEv(`/api/admin/${seg}/${row.id}`, { internal: true }), {});
    assert.equal(r.statusCode, 200, file);
    let s = mem.db.get(row.id);
    assert.equal(s.internal, true, file); assert.equal(s.internalSource, "admin", file);
    assert.ok(Number.isFinite(Date.parse(s.internalMarkedAt)), file + " internalMarkedAt");
    r = await h(patchEv(`/api/admin/${seg}/${row.id}`, laterSave), {});
    assert.equal(r.statusCode, 200, file);
    assert.equal(mem.db.get(row.id).internal, true, file + ": a later save keeps the explicit flag");
    r = await h(patchEv(`/api/admin/${seg}/${row.id}`, { internal: false }), {});
    s = mem.db.get(row.id);
    assert.equal(s.internal, false, file); assert.equal(s.internalSource, "admin", file);
    assert.equal(IL.isPossibleTest(s), false, file + ": Not a test clears the Possible test tag");
    assert.equal(IL.isStoredInternalLead(s), false, file);
    // a non-boolean never changes the flag
    await h(patchEv(`/api/admin/${seg}/${row.id}`, { internal: "yes" }), {});
    assert.equal(mem.db.get(row.id).internal, false, file);
    // 401 without a session, nothing written
    const h401 = loadWithStubs(file, { ...stubs, "_lib/admin": adminStub(false) }).handler;
    r = await h401(patchEv(`/api/admin/${seg}/${row.id}`, { internal: true }), {});
    assert.equal(r.statusCode, 401, file);
    assert.equal(mem.db.get(row.id).internal, false, file);
  }

  // contacts (Leads): same fields plus a history line.
  const mem = memStorage({ contacts: [{ id: "ld-c", name: "TEST", createdAt: "2026-12-06T17:00:00.000Z", internal: false, internalSource: "" }] });
  const { contacts } = loadLeadHandlers(mem);
  let r = await call(contacts.handler, "PATCH", "/api/admin/contacts/ld-c", { internal: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.lead.internal, true);
  assert.equal(mem.db.contacts.get("ld-c").internalSource, "admin");
  assert.ok(mem.db.history.some((h) => h.leadId === "ld-c" && h.text === "Marked as test"));
  r = await call(contacts.handler, "PATCH", "/api/admin/contacts/ld-c", { followUpOn: "2026-12-20" });
  assert.equal(mem.db.contacts.get("ld-c").internal, true, "a later edit keeps the flag");
  r = await call(contacts.handler, "PATCH", "/api/admin/contacts/ld-c", { internal: false });
  assert.equal(r.body.lead.internal, false);
  assert.equal(r.body.lead.possibleTest, false, "Not a test: no Possible test tag");
  assert.ok(mem.db.history.some((h) => h.leadId === "ld-c" && h.text === "Marked as real"));
  const { contacts: c401 } = loadLeadHandlers(mem, { authorized: false });
  r = await call(c401.handler, "PATCH", "/api/admin/contacts/ld-c", { internal: true });
  assert.equal(r.status, 401);
  assert.equal(mem.db.contacts.get("ld-c").internal, false);

  // A later /book step-2 submit never undoes his choice.
  const { keepAttribution } = require("../netlify/functions/booking-submit.js");
  const marked = { internal: true, internalSource: "admin", internalMarkedAt: "2026-12-07T20:00:00.000Z" };
  assert.equal(keepAttribution(marked, { internal: false, internalSource: "" }).internal, true);
  const cleared = { internal: false, internalSource: "admin", internalMarkedAt: "2026-12-07T20:00:00.000Z" };
  const kept = keepAttribution(cleared, { internal: false, internalSource: "" });
  assert.equal(kept.internal, false); assert.equal(kept.internalSource, "admin");
  assert.equal(keepAttribution(cleared, { internal: true, internalSource: "pbtest" }).internal, true, "a real test run still flags");
});

test("default list hides flagged rows; toggle shows them with the Test tag; possible-test rows are listed and counted", () => {
  const rows = [
    { id: "a", firstName: "A.", lastName: "Q.", status: "new", internal: false },
    { id: "d", firstName: "TEST", lastName: "", status: "new", internal: false, internalSource: "" },
    { id: "e", firstName: "TEST", lastName: "Weekly", status: "new", internal: true, internalSource: "pbtest" },
  ];
  let v = U.testListView(rows, {});
  assert.deepEqual(v.rows.map((r) => r.id), ["a", "d"]);
  assert.equal(v.testCount, 1); assert.equal(v.shown, false);
  assert.equal(U.isPossibleTestRow(rows[1]), true);
  assert.equal(U.isPossibleTestRow(rows[2]), false, "a flagged row is a test, not a possible test");
  assert.match(U.testToggleHtml(v), /aria-pressed="false"[^>]*>Show test records \(1\)</);
  v = U.testListView(rows, { show: true });
  assert.deepEqual(v.rows.map((r) => r.id), ["a", "d", "e"]);
  assert.match(U.testToggleHtml(v), /aria-pressed="true"[^>]*>Hide test records</);
  // Status filter: Test records / Possible tests
  assert.deepEqual(U.testListView(rows, { filter: U.TEST_FILTER }).rows.map((r) => r.id), ["e"]);
  assert.equal(U.testListView(rows, { filter: U.TEST_FILTER }).shown, true);
  assert.deepEqual(U.testListView(rows, { filter: U.POSSIBLE_FILTER }).rows.map((r) => r.id), ["d"]);
  assert.equal(U.testListView(rows.slice(0, 2), { filter: U.TEST_FILTER }).empty, "No test records.");
  // The toggle shows (0) only after a first test exists anywhere.
  assert.equal(U.testToggleHtml(U.testListView(rows.slice(0, 2), {})), "");
  assert.match(U.testToggleHtml(U.testListView(rows.slice(0, 2), {}), { anyTest: true }), /Show test records \(0\)/);
  assert.match(U.possibleTagHtml(rows[1]), /<span class="tx-tag tx-possible">Possible test<\/span>/);
  assert.equal(U.possibleTagHtml(rows[0]), "");
  // Possible tests still count; tests never do.
  assert.equal(U.homeCounts({ bookings: rows }).newBookings, 2);

  // Leads: the same rule on the real normalized rows.
  const leads = [
    { id: "ld-a", name: "B. L.", createdAt: "2026-12-04T17:00:00.000Z", internal: false },
    { id: "ld-c", name: "TEST", createdAt: "2026-12-06T17:00:00.000Z", internal: false, internalSource: "" },
    { id: "ld-d", name: "TEST Lead", origin: "manual", createdAt: "2026-12-06T18:00:00.000Z", internal: true, internalSource: "pbtest" },
  ].map(L.normalizeLead);
  assert.deepEqual(leads.map((l) => [l.internal, l.possibleTest]), [[false, false], [false, true], [true, false]]);
  assert.equal(L.viewCounts(leads).active, 2, "the possible test counts, the test does not");
  const st = { status: "ready", leads, view: "active", today: "2026-12-07" };
  let html = LX.renderLeadsPanel(st);
  assert.ok(!html.includes('data-lead-id="ld-d"'), "test lead hidden by default");
  assert.ok(html.includes('data-lead-id="ld-c"'));
  assert.match(html, /data-lead-act="tests"[^>]*>Show test records \(1\)</);
  assert.match(html, /<span class="tx-tag tx-possible">Possible test<\/span>/);
  // the toggle sits under the search box
  assert.ok(html.indexOf('id="leadSearch"') < html.indexOf("tx-toggle-row") && html.indexOf("tx-toggle-row") < html.indexOf('id="leadSort"'));
  html = LX.renderLeadsPanel({ ...st, showTests: true });
  assert.ok(html.includes('data-lead-id="ld-d"'));
  assert.match(html, /Hide test records/);
  assert.match(html, /<span class="tag">Test or internal<\/span>/, "existing tag kept on the shown test row");
  for (const s of ["loading", "error"]) assert.ok(!LX.renderLeadsPanel({ ...st, status: s }).includes("tx-toggle"), s + ": no toggle, no count");

  // admin.html wiring
  const admin = read("admin.html");
  assert.match(admin, /<option value="test-records">Test records<\/option>/);
  assert.match(admin, /<option value="possible-tests">Possible tests<\/option>/);
  const bk = admin.slice(admin.indexOf('data-panel="bookings"'), admin.indexOf('id="bookingsList"'));
  assert.ok(bk.indexOf('id="bookingStatusFilter"') < bk.indexOf('id="bookingsTestToggle"') && bk.indexOf('id="bookingsTestToggle"') < bk.indexOf('id="archivedEmailForm"'), "Rental requests: toggle under the status filter row");
  const wl = admin.slice(admin.indexOf('data-panel="waitlist"'), admin.indexOf('id="waitlistFormAnchor"'));
  assert.ok(wl.indexOf('id="waitlistSearch"') < wl.indexOf('id="waitlistTestToggle"'), "Waitlist: toggle under search");
  assert.match(admin, /PurebaricAdminUtils\.testListView\(/);
});

test("a test record's detail disables convert and shows S9; every detail offers Mark as test or Not a test", () => {
  const S = U.TEST_STRINGS;
  const test = L.normalizeLead({ id: "ld-d", name: "TEST Lead", origin: "manual", createdAt: "2026-12-06T18:00:00.000Z", internal: true, internalSource: "pbtest" });
  let html = LX.renderDetail(test, { today: "2026-12-07" });
  assert.ok(html.includes(S.convertBlock));
  assert.match(html, /data-lead-act="convert"[^>]*disabled aria-disabled="true"/);
  assert.match(html, /class="btn btn-ghost btn-sm tx-btn"[^>]*data-lead-act="unmark-test"[^>]*>Not a test</);
  const possible = L.normalizeLead({ id: "ld-c", name: "TEST", createdAt: "2026-12-06T17:00:00.000Z", internal: false, internalSource: "" });
  html = LX.renderDetail(possible, { today: "2026-12-07" });
  assert.ok(html.includes(S.possibleNote)); assert.ok(!html.includes(S.convertBlock));
  assert.match(html, /data-lead-act="mark-test"[^>]*>Mark as test</);
  assert.doesNotMatch(html, /data-lead-act="convert"[^>]*disabled/);
  const real = L.normalizeLead({ id: "ld-a", name: "B. L.", createdAt: "2026-12-04T17:00:00.000Z", internal: false });
  html = LX.renderDetail(real, { today: "2026-12-07" });
  assert.match(html, /data-lead-act="mark-test"/); assert.ok(!html.includes(S.possibleNote));

  // Booking / waitlist sheets (admin.html) use the shared block.
  const t = U.testDetailHtml({ firstName: "TEST", lastName: "Weekly", internal: true });
  assert.ok(t.includes(">Not a test</button>") && t.includes(`<div class="tx-block" role="status">${U.escapeHtml(S.convertBlock)}</div>`));
  const p = U.testDetailHtml({ firstName: "TEST", internal: false, internalSource: "" });
  assert.ok(p.includes(U.escapeHtml(S.possibleNote)) && p.includes(">Mark as test</button>"));
  assert.ok(U.testDetailHtml({ firstName: "Jane", internal: false }).includes(">Mark as test</button>"));
  const admin = read("admin.html");
  for (const fn of ["viewBookingDetails", "viewWaitlistDetails"]) {
    const body = admin.slice(admin.indexOf(`function ${fn}(`), admin.indexOf("openModal(", admin.indexOf(`function ${fn}(`)));
    assert.match(body, /testDetailHtml\(/, fn);
    assert.match(body, /convertDisabledAttr\(/, fn + ": Convert disabled on a test record");
  }
  for (const fn of ["convertBookingToRental", "convertWaitlistToRental"]) {
    const body = admin.slice(admin.indexOf(`function ${fn}(`), admin.indexOf(`function ${fn}(`) + 400);
    assert.match(body, /isStoredInternalLead\([bw]\)\) \{ toast\(TEST_RECORD_MESSAGE, true\); return; \}/, fn);
  }
  // 44px buttons (spec change 2): the Leads drawer button uses the tall tx-btn style.
  const css = read("admin.html") + read("admin-leads.css");
  assert.match(css, /\.lx \.btn-sm\.tx-btn, \.btn\.tx-btn\{min-height:44px;/);
});

test("S1-S12 strings are byte for byte the spec table, from one source", () => {
  const S = U.TEST_STRINGS;
  const got = {
    S1: [S.possibleTag], S2: [S.possibleNote], S3: [S.markBtn], S4: [S.unmarkBtn],
    S5: [S.markConfirm.title, S.markConfirm.body, S.markConfirm.ok, S.markConfirm.cancel],
    S6: [S.countConfirm.title, S.countConfirm.body, S.countConfirm.ok, S.countConfirm.cancel],
    S7: [S.show("N"), S.hide], S8: [S.empty], S9: [S.convertBlock], S10: [S.filterTests, S.filterPossible],
    S11: [S.toastMarked, S.toastCounting, S.toastFailed],
    S12: [S.historyMarked, S.historyReal],
  };
  assert.deepEqual(got, SPEC_STRINGS);
  assert.equal(S.convertBlock, IL.TEST_RECORD_MESSAGE, "server 409 message = S9");
  // admin-leads reads the same object (no second copy).
  assert.equal(LX.TEST_STRINGS, S);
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("bookings that fail to load still show the Some data couldn't load banner (no script error)", { skip: SKIP }, async (t) => {
  if (down) return t.skip(down);
  for (const mode of [{ bookingsError: true }, { bookingsEmptyBody: true }]) {
    const pg = await page(390, "#bookings", mode);
    await pg.waitFor("document.getElementById('loadError') && !document.getElementById('loadError').hidden", 8000);
    const r = await pg.eval("return { errs: window.__errs, text: document.getElementById('loadError').innerText, toggle: !!document.querySelector('#bookingsTestToggle .tx-toggle') }");
    assert.deepEqual(r.errs, [], JSON.stringify(mode));
    assert.match(r.text, /Some data couldn't load \(.+\)\. This is usually temporary\.\s*Retry/, JSON.stringify(mode));
    assert.doesNotMatch(r.text, /Cannot read|undefined/, "a plain reason, not a script error");
    assert.equal(r.toggle, false, "no toggle (no count) when the list failed");
    await pg.close();
  }
});

test("mark as test from a booking sheet: confirm, toast, row leaves the list; Not a test brings it back", { skip: SKIP }, async (t) => {
  if (down) return t.skip(down);
  const pg = await page(390, "#bookings");
  await pg.waitFor("document.querySelector('#bookingsList tr') && document.querySelector('#bookingsTestToggle .tx-toggle')", 8000);
  let s = await pg.eval("return { toggle: document.querySelector('#bookingsTestToggle .tx-toggle').innerText, rows: [...document.querySelectorAll('#bookingsList tbody tr')].map(r => r.innerText.includes('TEST Weekly') ? 'e' : r.innerText.includes('TEST') ? 'd' : 'x') }");
  assert.equal(s.toggle, "Show test records (1)");
  assert.ok(!s.rows.includes("e") && s.rows.includes("d"));
  await pg.eval("viewBookingDetails('bk-d')");
  await pg.waitFor("document.querySelector('#modalBody [data-tx-act=\"mark\"]')", 3000);
  const h = await pg.eval("return document.querySelector('#modalBody [data-tx-act=\"mark\"]').getBoundingClientRect().height");
  assert.ok(h >= 44, "Mark as test is at least 44px tall (" + h + ")");
  await pg.eval("document.querySelector('#modalBody [data-tx-act=\"mark\"]').click()");
  await pg.waitFor("document.querySelector('.tx-confirm')", 3000);
  assert.equal(await pg.eval("return document.querySelector('.tx-confirm h3').innerText"), "Mark as test?");
  await pg.eval("document.querySelector('.tx-confirm [data-tx-confirm=\"ok\"]').click()");
  await pg.waitFor("document.querySelector('.tx-toast')", 4000);
  assert.equal(await pg.eval("return document.querySelector('.tx-toast').innerText.trim()"), "Marked as test.");
  await pg.waitFor("document.querySelector('#bookingsTestToggle .tx-toggle') && document.querySelector('#bookingsTestToggle .tx-toggle').innerText === 'Show test records (2)'", 4000);
  s = await pg.eval("return { sheetS9: document.getElementById('modalBody').innerText.includes(\"can't become a rental\"), convertDisabled: [...document.querySelectorAll('#modalBody button')].some(b => /Convert/.test(b.innerText) && b.disabled), listHasD: [...document.querySelectorAll('#bookingsList tbody tr')].some(r => /^TEST\\b/m.test(r.cells[1] ? r.cells[1].innerText : '') && !/Weekly/.test(r.innerText)) }");
  assert.equal(s.sheetS9, true); assert.equal(s.convertDisabled, true);
  assert.equal(s.listHasD, false, "the list behind the sheet follows R10");
  await pg.eval("document.querySelector('#modalBody [data-tx-act=\"unmark\"]').click()");
  await pg.waitFor("document.querySelector('.tx-confirm')", 3000);
  assert.equal(await pg.eval("return document.querySelector('.tx-confirm h3').innerText"), "Count this one?");
  await pg.eval("document.querySelector('.tx-confirm [data-tx-confirm=\"ok\"]').click()");
  await pg.waitFor("document.querySelector('.tx-toast') && document.querySelector('.tx-toast').innerText.trim() === 'Counting again.'", 4000);
  assert.equal(fx.db.bookings.find((b) => b.id === "bk-d").internalSource, "admin");
  assert.deepEqual(await pg.eval("return window.__errs"), []);
  await pg.close();
});

test("Leads drawer: Mark as test / Not a test is 44px tall at 390 and a failed save shows the S11 error toast", { skip: SKIP }, async (t) => {
  if (down) return t.skip(down);
  const pg = await page(390, "#contacts", { failWrites: true });
  await pg.waitFor("document.querySelector('[data-lead-id=\"ld-c\"]')", 8000);
  await pg.eval("document.querySelector('.lead-card[data-lead-id=\"ld-c\"] .card-open').click()");
  await pg.waitFor("document.querySelector('#leadDrawer [data-lead-act=\"mark-test\"]')", 5000);
  const h = await pg.eval("return document.querySelector('#leadDrawer [data-lead-act=\"mark-test\"]').getBoundingClientRect().height");
  assert.ok(h >= 44, "drawer button " + h + "px");
  await pg.eval("document.querySelector('#leadDrawer [data-lead-act=\"mark-test\"]').click()");
  await pg.waitFor("document.querySelector('.tx-confirm')", 3000);
  await pg.eval("document.querySelector('.tx-confirm [data-tx-confirm=\"ok\"]').click()");
  await pg.waitFor("document.querySelector('.tx-toast.err')", 4000);
  assert.equal(await pg.eval("return document.querySelector('.tx-toast.err').innerText.trim()"), "Couldn't save that. Try again.");
  assert.deepEqual(await pg.eval("return window.__errs"), []);
  await pg.close();
});
